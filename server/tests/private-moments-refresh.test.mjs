import {registerPhoneAssets} from './phone-assets.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {registerAppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge,registerBrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {registerBusinessProfiles} from '../dist/business/profile-routes.js';
import {registerPageRoutes} from '../dist/business/page-routes.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {auditCandidate,importCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

// The PRIVATE owner host uses independent dispatchers. Only managed work has a reservation.
function split(port,bootstrap,business){
  const repository=new ConfigRepository(':memory:');
  const base='https://fixture.example.test/v1/';
  repository.approve(base,0);
  const id=repository.save({base,key:'synthetic',label:'Synthetic',model:'test-model',protocol:'openai-compatible',parameters:{}},1);
  repository.activate(id,2);
  const foreground=[],background=[];
  const offline=async(_url,request)=>{
    background.push(Boolean(request.beforeSend));
    throw Error('Unreserved request');
  };
  const online=async(_url,request)=>{
    const body=JSON.parse(request.body);
    foreground.push(body);
    if(foreground.length===3)throw Error('Synthetic connection failure');
    const content=body.messages[0].content.includes('imageDescription')
      ?JSON.stringify({text:'雨后画室的窗边很亮。',imageDescription:''}):'这幅画很快就好。';
    return Response.json({choices:[{message:{content,tool_calls:[]},finish_reason:'stop'}]});
  };
  const app=createB2({port,bootstrap,repository,transport:offline,core:{businessProfiles:!!business,register(host,access,headers){
    const bridge=business?.(host,access);
    // Pass the same optional pilot slots as createCore, leaving all pilots off.
    registerPrivateChat(host,access,repository,offline,headers,undefined,bridge,...Array(13).fill(undefined),online);
    host.post('/api/v1/b2/settings-session',(req,reply)=>access.openFromSettings(req,reply));
  }}});
  return {app,foreground,background};
}

test('PRIVATE replies to Moments comments use the foreground connection without expanding background access',async t=>{
  const port=8765,bootstrap=randomUUID();
  const {app,foreground,background}=split(port,bootstrap);
  t.after(()=>app.close());
  const host='127.0.0.1:'+port,origin='http://'+host;
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200);
  const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  const send=(scene,extra={})=>app.inject({method:'POST',url:'/api/v1/b2/language/'+scene,headers:{...headers,...extra},
    payload:{turnId:randomUUID(),attemptId:randomUUID(),stream:false,context:{},input:{current:{text:'画好了吗？'},history:[]}}});
  assert.equal((await send('moment-reply',{'x-snow-csrf':'invalid'})).statusCode,403);
  assert.equal((await send('moment-update-with-image',{origin:'https://other.example.test'})).statusCode,403);
  assert.deepEqual([foreground.length,background.length],[0,0]);
  const response=await send('moment-reply');
  assert.equal(response.statusCode,200,response.json().error?.code);
  assert.equal(response.json().text,'这幅画很快就好。');
  assert.equal(foreground.length,1);
  assert.deepEqual(background,[]);
  const reserved=await send('habit-wake-up');
  assert.equal(reserved.statusCode,502);
  assert.deepEqual(background,[false]);
  for(const scene of ['character-schedule','character-diary','desktop-note-plan','together-invite-generate','moment-update']){
    const refused=await send(scene);
    assert.equal(refused.statusCode,502,scene);
    assert.equal(refused.json().error.code,'upstream_connection_failed',scene);
  }
  assert.deepEqual(background,[false,false,false,false,false,false]);
  assert.equal(foreground.length,1);
});

async function mobile(t,books=[]){
  const dir=await mkdtemp(join(tmpdir(),'synthetic-moments-'));
  let browser,app;
  t.after(async()=>{await browser?.close();await app?.close();await rm(dir,{recursive:true,force:true,maxRetries:3});});
  const state={roles:[{id:'a',name:'青禾',personality:'喜爱绘画。',relationship:'CANARY',background:'CANARY',permissions:{}}],user:{name:'小雨',persona:'CANARY'},notes:[],messages:[],
    settings:{toggle0:false,toggle1:false,momentsImages:false,systemLanguage:'en'},
    desktopNotes:[{id:'today',roleId:'a',author:'青禾',text:'早安',createdAt:Date.now()}]};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>books},'synthetic');
  const seed=new ProfileRepository(join(dir,'seed'),join(dir,'media'));
  const base=join(dir,'base'),live=join(dir,'live');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,dir));
  const authority=await openAuthority(live),repo=authority.repo;
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const fixture=split(port,randomUUID(),(host,access)=>{
    const policy=registerAppToolPolicy(host,access,false,undefined,undefined,undefined,false,false,undefined,false,undefined,repo.appGrants());
    const bridge=new BrowserToolBridge(policy,false,55000);
    registerPageRoutes(host,access,repo,bridge);
    registerBusinessProfiles(host,access,repo,policy,bridge);
    registerBrowserToolBridge(host,access,bridge);
    host.addHook('onRequest',async req=>{
      authority.guard();
      if(req.method!=='GET'&&req.routeOptions.url?.startsWith('/api/v1/business/'))
        assert.equal(req.headers['x-snow-phone-generation'],authority.generation);
    });
    registerPhoneAssets(host);
    for(const url of ['/','/ai/sqlite-page.js','/ai/core-client.js','/storage/legacy-store.js','/storage/snapshot.js']){
      host.get(url,async(_req,reply)=>{
        let content=await readFile(new URL('../../'+(url==='/'?'小手机.html':url.slice(1)),import.meta.url),'utf8');
        if(url==='/'){
          const marker='const legacyStore=SnowPhoneLegacyStore.createStore();';
          const pos=content.lastIndexOf('<script>',content.indexOf(marker));
          assert.ok(pos>=0&&content.includes(marker));
          content=content.slice(0,pos)+'<script src="/ai/sqlite-page.js"></script><script type="module">'+
            content.slice(pos+8).replace(marker,'const legacyStore=await globalThis.openSnowPhonePage("'+authority.generation+'");');
        }
        return reply.removeHeader('Content-Security-Policy').type((url==='/'?'text/html':'text/javascript')+'; charset=utf-8').send(content);
      });
    }
    return bridge;
  });
  app=fixture.app;
  const {foreground,background}=fixture;
  const origin=await app.listen({host:'127.0.0.1',port});
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,timezoneId:'Asia/Hong_Kong'});
  page.setDefaultTimeout(7000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  return {page,origin,errors,foreground,background};
}

test('PRIVATE mobile Moments refresh and reply persist through SQLite reload with no offline reservation or duplicate request',async t=>{
  const {page,origin,errors,foreground,background}=await mobile(t);
  const open=async()=>{
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.locator('#dock [data-go=messages]').tap();
    await page.locator('#dock [data-go=feed]').tap();
  };
  const refresh=page.locator('[data-action=refreshMoments]');
  const post=page.locator('.moments-post').filter({hasText:'雨后画室的窗边很亮。'});
  const reply=post.locator('.comment-target').filter({hasText:'这幅画很快就好。'});
  const request=scene=>page.waitForResponse(r=>r.url().endsWith('/language/'+scene));
  await open();
  const [generated]=await Promise.all([request('moment-update-with-image'),refresh.tap()]);
  assert.equal(generated.status(),200,(await generated.json()).error?.code);
  await post.waitFor();
  assert.equal(await post.locator('.moment-name').innerText(),'青禾');
  assert.equal(foreground.length,1);
  assert.equal(foreground[0].model,'test-model');
  assert.match(JSON.stringify(foreground[0].messages),/喜爱绘画。/);
  assert.equal(foreground[0].tools,undefined);
  await post.locator('.moment-icon[data-comment-open]').tap();
  await post.locator('[name=comment]').fill('画好了吗？');
  const [answered]=await Promise.all([request('moment-reply'),post.locator('[type=submit]').tap()]);
  assert.equal(answered.status(),200);
  for(const response of [generated,answered]){
    const {input}=response.request().postDataJSON();
    assert.deepEqual(input.history,[]);
    assert.doesNotMatch(JSON.stringify(input),/CANARY/);
    assert.equal(input.userAvatar,undefined);
  }
  assert.doesNotMatch(JSON.stringify(foreground),/CANARY/);
  await reply.waitFor();
  await open();
  await reply.waitFor();
  assert.equal(await post.count(),1);
  assert.equal(await post.locator('.comment-target').count(),2);
  assert.equal(foreground.length,2);
  assert.deepEqual(background,[]);
  // A real foreground error must still be visible and must not cause retries or extra posts.
  const [failed]=await Promise.all([request('moment-update-with-image'),refresh.tap()]);
  assert.equal(failed.status(),502);
  assert.equal((await failed.json()).error.code,'upstream_connection_failed');
  await page.locator('#coverStatus').filter({hasText:'Could not connect to the model service.'}).waitFor();
  assert.equal(await refresh.isEnabled(),true);
  assert.equal(foreground.length,3);
  assert.equal(await post.count(),1);
  assert.deepEqual(background,[]);
  assert.deepEqual(errors,[]);
});

test('PRIVATE in-book discussion uses foreground dispatch and reopens the saved passage and reply',async t=>{
  const {page,origin,errors,foreground,background}=await mobile(t,[
    {id:'first',format:'txt',title:'窗边的画',text:'明天再画最后一笔。',chapters:[{title:'傍晚',offset:0}]},
    {id:'progress:first',readingState:{charId:'a',anchor:0,openedAt:Date.now()-1000,progress:0.1,discussion:[]}}
  ]);
  const open=async()=>{
    await page.goto(origin,{waitUntil:'networkidle'});
    const books=page.locator('[data-desktop-app="阅读"]');
    if(!await books.count())await page.locator('[data-desktop-page="1"]').tap();
    await books.tap();
    await page.locator('[data-book=open][data-book-id=first]').tap();
    await page.locator('[data-book=char]').tap();
    await page.locator('.book-chat-form input').waitFor();
  };
  await open();
  await page.locator('.book-chat-form input').fill('画好了吗？');
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/language/book-discussion')),
    page.locator('.book-chat-form button').tap()
  ]);
  assert.equal(response.status(),200,(await response.json()).error?.code);
  const row=page.locator('[data-reading-anchor="0"]').filter({hasText:'这幅画很快就好。'});
  await row.waitFor();
  await open();
  await row.waitFor();
  assert.match(await row.innerText(),/青禾/);
  assert.equal(await row.count(),1);
  assert.equal(foreground.length,1);
  assert.match(JSON.stringify(foreground[0].messages),/明天再画最后一笔。/);
  assert.equal(foreground[0].tools,undefined);
  assert.deepEqual(background,[]);
  assert.deepEqual(errors,[]);
});

test('PRIVATE invitation answers and a single shared photo reach the foreground model',async t=>{
  const port=8765,bootstrap=randomUUID(),host='127.0.0.1:'+port,origin='http://'+host;
  const {app,foreground,background}=split(port,bootstrap);
  t.after(()=>app.close());
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200);
  const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  const base64=Buffer.from([255,216,255,...Array(20).fill(0),255,217]).toString('base64');
  for(const kind of ['answer','photo']){
    const response=await app.inject({method:'POST',url:'/api/v1/b2/language/together-invite',headers,
      payload:{turnId:randomUUID(),attemptId:randomUUID(),stream:false,context:{},
        ...(kind==='photo'&&{chatImages:[{kind:'photo',base64}]}),
        input:{current:{text:kind==='photo'?'The user shared a photo.':'My painting.'},history:[],
          app:{invitationKind:kind,question:'What did you create today?'}}}});
    assert.equal(response.statusCode,200,response.body);
    assert.equal(JSON.stringify(foreground.at(-1).messages).includes(base64),kind==='photo');
  }
  assert.equal(foreground.length,2);
  assert.deepEqual(background,[]);
});
