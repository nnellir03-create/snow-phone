import {probePhone} from '../../tests/phone-fixture.cjs';
import {routeGateway} from './gateway-route.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Agent,request} from 'node:http';
import {chromium} from 'playwright';
import {accountGateway} from '../dist/core/account-gateway.js';

test('account calls ring once, wait for consent and retain incoming call outcomes after reload',async t=>{
  const root=mkdtempSync(join(tmpdir(),'sp-call-')),origin='https://phone.example',host='phone.example';
  let code;
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const app=await accountGateway({root,deliver:async(_,__,value)=>{code=value;},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  await app.listen({path:socketPath});
  const pool=new Agent({keepAlive:true,maxSockets:3});
  let context,browser;
  let disposeRoute;
  t.after(async()=>{
    await disposeRoute?.();await browser?.close();pool.destroy();await app.close();
    rmSync(root,{recursive:true,force:true});
  });
  const signup=async(path,payload)=>{
    const result=await app.inject({method:'POST',url:'/api/accounts/'+path,headers:{origin,host},payload});
    assert.equal(result.statusCode,200,path);
    return result;
  };
  const email='calls@example.org',username='synthetic',password='synthetic call test';
  await signup('code',{email,purpose:'register'});
  await signup('register',{email,username,password,code});
  const login=await signup('login',{username,password});
  browser=await chromium.launch();
  context=await browser.newContext({viewport:{width:390,height:844},isMobile:true});
  await context.addCookies(login.cookies.map(({name,value})=>({name,value,url:origin})));
  const errors=[],voice=[];
  disposeRoute=await routeGateway(context,async route=>{
    const info=route.request(),url=new URL(info.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname.includes('/voice/'))voice.push(url.pathname);
    const headers=await info.allHeaders();
    if(url.pathname.endsWith('/settings-session')&&headers.origin===origin&&info.resourceType()==='fetch'){
      Object.assign(headers,{'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty'});
    }
    delete headers['accept-encoding'];
    const result=await new Promise((resolve,reject)=>{
      const req=request({socketPath,agent:pool,path:url.pathname+url.search,method:info.method(),headers:{...headers,host}},res=>{
        const parts=[];res.on('data',data=>parts.push(data));
        res.on('end',()=>resolve({statusCode:res.statusCode,headers:res.headers,rawPayload:Buffer.concat(parts)}));
      });
      req.on('error',reject);req.end(info.postDataBuffer());
    });
    if(result.statusCode>=400)errors.push([url.pathname,result.statusCode]);
    const responseHeaders={...result.headers};
    for(const h of ['connection','transfer-encoding','content-length'])delete responseHeaders[h];
    const body=info.isNavigationRequest()?probePhone(result.rawPayload.toString(),`
      globalThis.callsTest={state,save,
        // Avoid scheduling an unrelated model request while the seeded note is being committed.
        saveFixture:async()=>{
          const previous=probe.desktopPlanBusy;
          probe.desktopPlanBusy=true;
          try{return await save()}finally{probe.desktopPlanBusy=previous}
        },
        ready:id=>probe.canReceiveAgentCall(id),canOffer:id=>mayOfferAgentCall(id),show:(...args)=>showAgentVoiceCall(...args),
        saved:()=>!probe.walletSalaryPending&&!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave,bubbles:()=>state.messages.filter(m=>m.kind==='voiceCall').map(renderBubble)};
      `):result.rawPayload;
    await route.fulfill({status:result.statusCode,headers:responseHeaders,body});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    globalThis.micRequests=0;
    navigator.mediaDevices.getUserMedia=async()=>{globalThis.micRequests++;throw Error('unexpected microphone request');};
    globalThis.ringers=[];
    globalThis.AudioContext=class extends globalThis.AudioContext{
      constructor(){super();globalThis.ringers.push(this);}
    };
  });
  const load=async()=>{
    await page.goto(origin);
    // Finish the initial wallet transaction before seeding the call fixture.
    await page.waitForFunction(()=>globalThis.callsTest?.saved()&&!!globalThis.callsTest.state.wallet).catch(error=>{assert.deepEqual(errors,[]);throw error;});
  };
  await load();
  assert.equal(await page.evaluate(async()=>{
    const {state,saveFixture}=globalThis.callsTest;
    state.roles.push({id:'a',name:'合成甲',permissions:{}},{id:'b',name:'合成乙',permissions:{}});
    state.settings.systemLanguage='zh-CN';
    state.desktopNotes=[{roleId:'a',author:'synthetic',text:'sample',createdAt:Date.now()}];
    return saveFixture();
  }),true);
  const show=(id,event)=>page.evaluate(args=>globalThis.callsTest.show(...args),[id,event]);
  const ready=id=>page.evaluate(id=>globalThis.callsTest.ready(id),id);
  const flushed=()=>page.waitForFunction(()=>globalThis.callsTest.saved());
  const call=page.locator('.voice-call');
  assert.equal(await ready('missing'),false);
  assert.equal(await ready('a'),true);
  await show('a','decline');
  assert.equal(await ready('b'),false);
  await show('b','busy');
  assert.equal(await call.count(),1);
  assert.equal(await call.locator('h2').textContent(),'合成甲');
  await call.getByRole('button',{name:'拒接'}).click();
  await flushed();
  await show('a','decline');
  assert.equal(await call.count(),0);
  assert.equal(await page.evaluate(()=>globalThis.callsTest.canOffer('a')),false);
  assert.equal(await page.evaluate(()=>globalThis.callsTest.canOffer('b')),true);
  assert.deepEqual(await page.evaluate(()=>globalThis.ringers.map(audio=>audio.state)),['closed']);
  await page.clock.install();
  await show('b','miss');
  await page.clock.fastForward(31000);
  await flushed();
  assert.equal(await call.count(),0);
  assert.equal(await page.evaluate(()=>globalThis.micRequests),0);
  assert.deepEqual(voice,[]);
  await page.evaluate(()=>{globalThis.callsTest.state.settings.systemLanguage='en';});
  await show('a','answer');
  // Ending a call aborts its settings fetch. Let the routed response finish before advancing time.
  const [settings]=await Promise.all([
    page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/voice/settings')),
    call.getByRole('button',{name:'Answer',exact:true}).click()
  ]);
  assert.equal(await settings.finished(),null);
  assert.equal(await call.locator('[data-talk]').getAttribute('aria-pressed'),'false');
  await page.clock.fastForward(32000);
  assert.equal(await page.evaluate(()=>globalThis.micRequests),0);
  assert.deepEqual(await page.evaluate(()=>globalThis.ringers.map(audio=>audio.state)),['closed','closed','closed']);
  await call.locator('[data-end]').click();
  await flushed();
  assert.deepEqual(voice.map(path=>path.split('/').at(-1)),['settings']);
  await load();
  await show('a','answer');
  assert.equal(await call.count(),0);
  assert.deepEqual(await page.evaluate(()=>globalThis.callsTest.state.messages.filter(m=>m.kind==='voiceCall')
    .map(m=>[m.role,m.author,m.callEventId,m.callStatus,m.durationSeconds>=32]).sort()),[
    ['a','char','answer','answered',true],['a','char','decline','declined',false],['b','char','miss','missed',false]]);
  const bubbles=(await page.evaluate(()=>globalThis.callsTest.bubbles())).join('');
  assert.match(bubbles,/Declined/);
  assert.match(bubbles,/Missed/);
  assert.doesNotMatch(bubbles,/bubble mine/);
  assert.deepEqual(errors,[]);
});
