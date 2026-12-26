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

const role={id:'a',name:'云桥',personality:'总会先聊看见的光影，再慢慢说自己的想法。',
  prompt:'声音轻快，用短句。',bs:'住在海岛旧灯塔旁，白天给渔船修无线电。',permissions:{}};
const characterText='修完天线出门，灯塔刚好亮了。';
const visitors=Array.from({length:4},(_,i)=>({name:'行人'+i,handle:'walker_'+i,bio:'散步爱好者',
  text:'图书馆外的长椅 '+i,comments:['小路也很安静。']}));
let browser;
test.after(()=>browser?.close());

async function fixture(t,mode){
  const dir=await mkdtemp(join(tmpdir(),'synthetic-x-feed-'));
  let context,app;
  t.after(async()=>{
    await context?.close();await app?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  const now=Date.now(),state={
    user:{name:'小雨',persona:'PRIVATE_USER_PERSONA'},roles:[mode==='long'?{...role,bs:role.bs+'沿海修理铺的一天。'.repeat(1000)}:role,
      {id:'b',name:'南原',bs:'UNRELATED_ROLE_CONTEXT',permissions:{}}],
    messages:[],notes:[],
    desktopNotes:[{id:'today',roleId:'a',author:role.name,text:'早安。',createdAt:now}],
    settings:{behavior4:mode!=='disabled',toggle0:false,toggle1:false,systemLanguage:'zh-CN',language:'简体中文'},
    forum:{people:{},profile:{name:'小雨',handle:'xiaoyu'},following:[],likes:{},reposts:{},
      preferences:{posts:0,comments:0,countries:[],images:false,dm:false},
      posts:[{id:'older',author:'self',at:now-60000,text:'一条旧帖。',views:8}]}
  };
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  const seed=new ProfileRepository(join(dir,'seed'),join(dir,'media'));
  const base=join(dir,'base'),live=join(dir,'live');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,dir));
  const authority=await openAuthority(live),repo=authority.repo,grants=repo.appGrants();
  if(mode==='denied')grants.allow('a','moments.publish');
  else if(mode!=='touch')grants.allow('a','forum.use');
  if(mode==='rotate')grants.allow('b','forum.use');
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();await new Promise(resolve=>socket.close(resolve));
  const models=new ConfigRepository(':memory:'),url='https://forum.example.test/v1/';
  models.approve(url,0);
  const id=models.save({base:url,key:'fixture-only',label:'Synthetic',model:'forum-model',protocol:'openai-compatible',parameters:{}},1);
  models.activate(id,2);
  const scenes=[],guest=[],character=[],background=[],errors=[];
  const offline=async()=>{background.push('blocked');throw Error('Unreserved request');};
  const online=async(_url,request)=>{
    const packet=JSON.parse(request.body);
    const visitor=JSON.stringify(packet.messages).includes('Generate the requested fictional forum posts.');
    (visitor?guest:character).push(packet);
    if(!visitor&&mode==='revoke')grants.remove('a','forum.use');
    if(!visitor&&mode==='failure')throw Error('Fixture character provider unavailable');
    const content=visitor?JSON.stringify(visitors):characterText;
    return Response.json({choices:[{message:{content,tool_calls:[]},finish_reason:'stop'}]});
  };
  app=createB2({port,bootstrap:randomUUID(),repository:models,transport:offline,core:{businessProfiles:true,register(host,access,headers){
    const policy=registerAppToolPolicy(host,access,false,undefined,undefined,undefined,false,false,undefined,false,undefined,grants);
    const bridge=new BrowserToolBridge(policy,false,55000);
    host.addHook('onRequest',async req=>{
      authority.guard();
      if(req.method!=='GET'&&req.routeOptions.url?.startsWith('/api/v1/business/'))
        assert.equal(req.headers['x-snow-phone-generation'],authority.generation);
    });
    registerPageRoutes(host,access,repo,bridge);
    registerBusinessProfiles(host,access,repo,policy,bridge);
    registerBrowserToolBridge(host,access,bridge);
    registerPrivateChat(host,access,models,offline,headers,undefined,bridge,...Array(13).fill(undefined),online,repo.conversations);
    host.post('/api/v1/b2/settings-session',(req,reply)=>access.openFromSettings(req,reply));
    registerPhoneAssets(host);
    for(const url of ['/','/ai/sqlite-page.js','/ai/core-client.js','/storage/legacy-store.js','/storage/snapshot.js']){
      host.get(url,async(_req,reply)=>{
        let content=await readFile(new URL('../../'+(url==='/'?'小手机.html':url.slice(1)),import.meta.url),'utf8');
        if(url==='/'){
          const marker='const legacyStore=SnowPhoneLegacyStore.createStore();';
          const pos=content.lastIndexOf('<script>',content.indexOf(marker));
          assert.ok(pos>=0&&content.includes(marker));
          content=content.slice(0,pos)+'<script src="/ai/sqlite-page.js"></script><script type="module">'+
            'SnowPhoneModelClient.ownerBudget=true;SnowPhoneModelClient.wakeManaged=true;'+
            content.slice(pos+8).replace(marker,'const legacyStore=await globalThis.openSnowPhonePage("'+authority.generation+'");');
        }
        return reply.removeHeader('Content-Security-Policy').type((url==='/'?'text/html':'text/javascript')+'; charset=utf-8').send(content);
      });
    }
  }}});
  const origin=await app.listen({host:'127.0.0.1',port});
  browser??=await chromium.launch();
  context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Asia/Hong_Kong'});
  const page=await context.newPage();
  page.setDefaultTimeout(7000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(req.url().includes('/b2/language/'))scenes.push(req.url().split('/').at(-1));});
  const tap=selector=>page.locator(selector).first().tap();
  const ready=async()=>{
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.locator('#dock [data-go=messages]').waitFor();
  };
  if(mode==='touch'){
    await ready();
    await tap('#dock [data-go=messages]');
    await tap('[data-role="a"][data-go=chat]');
    await tap('.chat-identity[data-go=profileFromChat]');
    await page.locator('details').filter({has:page.locator('[data-app-permission]')}).locator('summary').first().tap();
    const toggle=page.locator('[data-app-permission="forum.use"]');
    assert.equal(await toggle.isChecked(),false);
    const [allowed]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/permissions')&&r.request().method()==='PUT'),toggle.tap()]);
    assert.equal(allowed.status(),200);
    assert.ok(grants.read('a').includes('forum.use'));
  }
  const open=async()=>{
    await ready();
    const entry=page.locator('[data-desktop-app="X 论坛"]');
    for(let i=1;i<=3&&!await entry.count();i++)await tap('[data-desktop-page="'+i+'"]');
    await entry.tap();
    await page.locator('[data-forum=refresh]').waitFor();
  };
  const read=()=>repo.social.read('a','forum').forum.value;
  await open();
  const old=read().posts.find(p=>p.id==='older');
  const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/language/forum-generate')),tap('[data-forum=refresh]')]);
  assert.equal(result.status(),200,(await result.json()).error?.code);
  await page.getByText(visitors[0].text,{exact:true}).waitFor();
  await page.locator('[data-forum=refresh]:enabled:not([aria-busy=true])').waitFor();
  await page.waitForFunction(()=>!/(正在|Generating)/.test(globalThis.document.querySelector('.forum-status')?.textContent||''));
  assert.deepEqual(read().posts.find(p=>p.id==='older'),old);
  assert.equal(guest.length,1);
  const raw=JSON.stringify(guest[0].messages);
  for(const fragment of [role.name,role.bs,role.personality,role.prompt,'PRIVATE_USER_PERSONA','UNRELATED_ROLE_CONTEXT'])
    assert.ok(!raw.includes(fragment),'the stranger request must not contain character or user data');
  const posts=read().posts.filter(p=>!p.parent&&p.id!=='older');
  const strangers=posts.filter(p=>!p.author.startsWith('char:'));
  assert.ok(strangers.length>=3&&strangers.length<=4);
  for(const post of strangers)assert.ok(Object.hasOwn(read().people,post.author));
  assert.deepEqual(background,[]);
  assert.deepEqual(errors,[]);
  return {open,page,read,scenes,character,posts,strangers,grants,background,errors,repo};
}

function checkAuthor(snapshot){
  const authored=snapshot.posts.filter(p=>p.author.startsWith('char:'));
  assert.equal(authored.length,1,'expected an independent authorized character post');
  assert.equal(authored[0].author,'char:a');
  assert.equal(authored[0].text,characterText);
  assert.equal(authored[0].parent,undefined);
  assert.ok(!Object.hasOwn(snapshot.people,'char:a'));
  return authored[0];
}
const card=(page,id)=>page.locator('article[data-forum-post="'+id+'"]');
const count=async locator=>Number((await locator.innerText()).trim());
function verifyStats(post){
  const stats=post.engagement;
  assert.ok(stats,'generated post missing saved engagement');
  for(const key of ['likes','reposts','comments','views']){
    assert.ok(Number.isSafeInteger(stats[key])&&stats[key]>=0,'invalid engagement '+key);
  }
}
test('PRIVATE X refresh uses the chosen role profile in one separate post and restores it after reload',async t=>{
  const {open,page,read,scenes,character,posts,background,errors}=await fixture(t,'touch');
  const post=checkAuthor(read());
  assert.equal(character.length,1);
  const text=JSON.stringify(character[0].messages);
  for(const field of [role.personality,role.bs])assert.ok(text.includes(field),'role field changed or missing');
  assert.ok(!text.includes(role.prompt),'image generation settings must stay out of public posts');
  assert.doesNotMatch(text,/PRIVATE_USER_PERSONA|UNRELATED_ROLE_CONTEXT/);
  assert.equal(character[0].model,'forum-model');
  assert.equal(character[0].tools,undefined);
  for(const item of posts)verifyStats(item);
  const profile=card(page,post.id).locator('.forum-author');
  assert.equal(await profile.innerText(),role.name);
  const saved=read();
  await open();
  await card(page,post.id).waitFor();
  assert.equal(await profile.innerText(),role.name);
  assert.deepEqual(read(),saved);
  checkAuthor(read());
  assert.deepEqual(scenes.sort(),['forum-character-post','forum-generate']);
  assert.deepEqual(background,[]);
  assert.deepEqual(errors,[]);
});

test('PRIVATE X long backgrounds keep the original setting, author and personality in the character request',async t=>{
  const {character,read}=await fixture(t,'long');
  checkAuthor(read());
  assert.equal(character.length,1);
  const fields=character[0].messages.find(row=>row.content.startsWith('Persona\n'));
  assert.ok(fields,'long profiles must not lose the entire persona');
  const persona=JSON.parse(fields.content.slice('Persona\n'.length));
  assert.equal(persona.name,role.name);
  assert.equal(persona.personality,role.personality);
  const setting=persona.background??persona.backgroundExcerpt;
  assert.ok(setting?.startsWith(role.bs));
  assert.ok((role.bs+'沿海修理铺的一天。'.repeat(1000)).startsWith(setting));
  assert.ok(!Object.hasOwn(persona,'prompt'));
  assert.ok(character[0].messages.some(row=>row.content.includes('Application context\n')));
});
test('PRIVATE X stranger counts survive reload and support like, unlike, repost, undo and a real view',async t=>{
  const {open,page,read,scenes,character,strangers,errors}=await fixture(t,'denied');
  assert.equal(character.length,0);
  assert.equal(read().posts.filter(p=>p.author.startsWith('char:')).length,0);
  for(const item of strangers)verifyStats(item);
  const first=strangers[0],post=card(page,first.id),stats=first.engagement;
  const like=post.locator('[data-forum=like]'),repost=post.locator('[data-forum=repost]');
  const comments=read().posts.filter(p=>p.parent===first.id).length;
  const validate=async views=>{
    assert.equal(await count(like),stats.likes);
    assert.equal(await count(repost),stats.reposts);
    assert.equal(await count(post.locator('[data-forum=reply]')),stats.comments+comments);
    assert.equal(await count(post.locator('.forum-views')),stats.views+views);
    assert.deepEqual(read().posts.find(p=>p.id===first.id).engagement,stats);
  };
  const change=async control=>{
    const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT'),control.tap()]);
    assert.equal(saved.status(),200);
  };
  await validate(0);
  await change(like);
  assert.equal(await count(like),stats.likes+1);
  await open();
  assert.equal(await count(like),stats.likes+1);
  await change(like);
  await validate(0);
  await change(repost);
  assert.equal(await count(repost),stats.reposts+1);
  await change(repost);
  await validate(0);
  await change(post.locator('[data-forum=thread]'));
  await open();
  await validate(1);
  assert.deepEqual(scenes,['forum-generate']);
  assert.deepEqual(errors,[]);
});

test('PRIVATE X each refresh rotates eligible authors without mixing their personas or resetting old counts',async t=>{
  const {page,read,scenes,character}=await fixture(t,'rotate');
  const first=read().posts.find(p=>p.author.startsWith('char:'));
  assert.ok(first);
  const before=first.engagement;
  const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/language/forum-character-post')),page.locator('[data-forum=refresh]').tap()]);
  assert.equal(result.status(),200);
  await page.locator('[data-forum=refresh]:enabled:not([aria-busy=true])').waitFor();
  await page.waitForFunction(()=>!/(正在|Generating)/.test(globalThis.document.querySelector('.forum-status')?.textContent||''));
  const posts=read().posts.filter(p=>p.author.startsWith('char:'));
  assert.equal(posts.length,2);
  assert.notEqual(posts[0].author,first.author);
  assert.deepEqual(posts[1].engagement,before);
  assert.equal(character.length,2);
  for(const [i,p] of posts.toReversed().entries()){
    const text=JSON.stringify(character[i].messages);
    assert.equal(text.includes(role.bs),p.author==='char:a');
    assert.equal(text.includes('UNRELATED_ROLE_CONTEXT'),p.author==='char:b');
    assert.ok(!text.includes('PRIVATE_USER_PERSONA'));
  }
  assert.deepEqual(scenes,['forum-generate','forum-character-post','forum-generate','forum-character-post']);
});

test('PRIVATE X atomic insert rejects a stale author even if simulated counts are omitted',async t=>{
  const {repo,grants,read}=await fixture(t,'touch');
  const saved=read();
  grants.remove('a','forum.use');
  for(const extra of [{},{engagement:{likes:2}}]){
    const {revision,value}=repo.social.read('a','forum').forum;
    value.posts.unshift({id:randomUUID(),author:'char:a',text:'测试发帖。',at:Date.now(),...extra});
    assert.throws(()=>repo.social.saveForum(randomUUID(),{expectedRevision:revision,value}),/app_tool_permission_denied/);
    assert.deepEqual(read(),saved);
  }
});

for(const mode of ['disabled','revoke','failure']){
  test('PRIVATE X refresh preserves the public batch with character condition '+mode,async t=>{
    const {open,page,read,scenes,character,strangers,grants,background,errors}=await fixture(t,mode);
    const shouldRequest=mode!=='disabled';
    assert.equal(character.length,Number(shouldRequest),'unexpected number of character calls');
    if(mode==='revoke')assert.ok(!grants.read('a').includes('forum.use'));
    const saved=read();
    assert.ok(saved.posts.every(post=>!post.author.startsWith('char:')&&post.text!==characterText));
    await open();
    await card(page,strangers[0].id).waitFor();
    assert.deepEqual(read(),saved);
    assert.deepEqual(scenes.sort(),shouldRequest?['forum-character-post','forum-generate']:['forum-generate']);
    assert.deepEqual(background,[]);
    assert.deepEqual(errors,[]);
  });
}
