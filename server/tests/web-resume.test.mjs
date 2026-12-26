import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {accountPage,accountScript,accountClient,modelPath} from '../src/core/account-page.ts';
const core=readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8');
const phone=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const origin='http://127.0.0.1:8765';
async function fixture(t,body){
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/account.js')return route.fulfill({contentType:'text/javascript',body:accountScript});
    if(path!=='/')return route.abort();
    return route.fulfill({contentType:'text/html',body});
  });
  return page;
}
for(const valid of [false,true])test('login stays hidden during the initial same-origin probe, valid='+valid,async t=>{
  const page=await fixture(t,accountPage);
  let finish;
  const result=new Promise(resolve=>{finish=resolve});
  await page.route('**/api/accounts/state',async route=>{
    await result;
    await route.fulfill({status:valid?200:401,json:{}});
  });
  await page.goto(origin);
  const visible=await page.locator('form').isVisible();
  if(valid)await page.route(origin+'/',route=>route.fulfill({contentType:'text/html',body:'<strong>Restored</strong>'}));
  finish();
  if(valid)await page.getByText('Restored').waitFor();
  else await page.getByRole('button',{name:'登录',exact:true}).waitFor();
  assert.equal(visible,false);
});
test('a long heartbeat gap and a cached return resync without navigation',async t=>{
  const page=await fixture(t,'<!doctype html><body>Activity</body>');
  await page.goto(origin);
  await page.addScriptTag({content:core});
  await page.evaluate(()=>{
    const w=globalThis;
    w.events=[];
    w.fetch=async (url,init)=>{
      if(url.endsWith('/session'))return Response.json({csrf:'test'});
      const body=JSON.parse(init.body);
      w.events.push(body.type);
      return body.type==='sync'?Response.json({id:body.id,seq:body.seq}):new Response(null,{status:204});
    };
    w.SnowPhoneModelClient.watchPage(crypto.randomUUID());
    const now=Date.now();
    Date.now=()=>now+310000;
    w.document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(()=>globalThis.events?.includes('sync'));
  await page.evaluate(()=>{
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true}));
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pageshow',{persisted:true}));
  });
  await page.waitForFunction(()=>globalThis.events?.filter(x=>x==='sync').length>=2&&globalThis.events.at(-1)==='beat');
});
test('cached account page checks the owner before revealing the same document',async t=>{
  const page=await fixture(t,'<!doctype html><meta name="snow-account" content="test"><body>Inbox</body>');
  await page.goto(origin);
  await page.evaluate(()=>{
    globalThis.fetch=async (url,options)=>{
      if(globalThis.offline)throw Error('offline');
      globalThis.probe=[url,options.headers['X-SP-Account']];
      return globalThis.changed?new Response(null,{status:409}):Response.json({id:'test'});
    };
  });
  await page.addScriptTag({content:accountClient});
  const masked=await page.evaluate(()=>{
    const w=globalThis;
    w.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true}));
    const hidden=w.document.documentElement.hidden;
    w.dispatchEvent(new globalThis.PageTransitionEvent('pageshow',{persisted:true}));
    return hidden;
  });
  assert.equal(masked,true);
  await page.waitForFunction(()=>globalThis.probe&&!globalThis.document.documentElement.hidden);
  assert.deepEqual(await page.evaluate(()=>globalThis.probe),['/api/accounts/state','test']);
  await page.evaluate(()=>{
    globalThis.offline=true;
    for(const name of ['pagehide','pageshow'])globalThis.dispatchEvent(new globalThis.PageTransitionEvent(name,{persisted:true}));
  });
  await page.getByText('暂时无法恢复，请点此重试').waitFor();
  assert.equal(await page.getByText('Inbox').isVisible(),false);
  await page.evaluate(()=>{globalThis.offline=false;globalThis.dispatchEvent(new Event('online'));});
  await page.getByText('Inbox').waitFor();
  await page.evaluate(()=>{globalThis.changed=true});
  await Promise.all([page.waitForEvent('load'),page.evaluate(()=>{
    for(const name of ['pagehide','pageshow'])globalThis.dispatchEvent(new globalThis.PageTransitionEvent(name,{persisted:true}));
  })]);
  assert.equal(await page.evaluate(()=>globalThis.probe),undefined);
});
test('going online after leaving an offline retry screen cannot restart account work',async t=>{
  const page=await fixture(t,'<!doctype html><meta name="snow-account" content="test"><body>Inbox</body>');
  await page.goto(origin);
  await page.evaluate(()=>{
    const w=globalThis;
    w.probes=0;
    w.fetch=async()=>{
      if(++w.probes===1)throw Error('offline');
      return Response.json({id:'test'});
    };
  });
  await page.addScriptTag({content:accountClient});
  const transition=name=>page.evaluate(name=>globalThis.dispatchEvent(
    new globalThis.PageTransitionEvent(name,{persisted:true})),name);
  await transition('pagehide');
  await transition('pageshow');
  await page.getByRole('button',{name:'暂时无法恢复，请点此重试'}).waitFor();
  await transition('pagehide');
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
  assert.deepEqual(await page.evaluate(()=>[globalThis.probes,globalThis.snowAccount.signal.aborted]),[1,true]);
  await transition('pageshow');
  await page.getByText('Inbox').waitFor();
  assert.deepEqual(await page.evaluate(()=>[globalThis.probes,globalThis.snowAccount.signal.aborted]),[2,false]);
});
test('voice configuration and diagnostics stay outside the account model queue',()=>{
  for(const path of ['voice/settings','voice/catalog','voice/stt/test','probe'])
    assert.equal(modelPath.test('/api/v1/b2/'+path),false,path);
});
test('account model calls survive hiding but stop on page exit until the owner is verified',async t=>{
  const page=await fixture(t,'<!doctype html><meta name="snow-account" content="test"><body>Model</body>');
  await page.goto(origin);
  await page.evaluate(()=>{
    const w=globalThis;
    w.calls=[];
    w.fetch=async (url,init)=>{
      if(url==='/api/accounts/state')return new Promise(resolve=>{
        w.confirmOwner=()=>resolve(Response.json({id:'test'}));
      });
      init.signal?.throwIfAborted();
      w.calls.push(init.signal);
      return Response.json({});
    };
  });
  await page.addScriptTag({content:accountClient});
  const before=await page.evaluate(async()=>{
    const w=globalThis;
    w.generate=(path='language/character-schedule')=>w.fetch('/api/v1/b2/'+path,{method:'POST',body:'{}',
      signal:new AbortController().signal}).then(()=>true,()=>false);
    await w.generate();
    Object.defineProperty(w.document,'hidden',{value:true,configurable:true});
    w.document.dispatchEvent(new Event('visibilitychange'));
    await w.generate();
    await w.generate('voice/tts');
    await w.generate('voice/stt');
    const hidden=w.calls.map(signal=>signal.aborted);
    w.dispatchEvent(new w.PageTransitionEvent('pagehide',{persisted:true}));
    const afterExit=w.calls.map(signal=>signal.aborted);
    w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}));
    return {hidden,afterExit,whileRestoring:await w.generate()};
  });
  assert.deepEqual(before,{hidden:[false,false,false,false],afterExit:[true,true,true,true],whileRestoring:false});
  await page.evaluate(()=>globalThis.confirmOwner());
  await page.waitForFunction(()=>!globalThis.document.documentElement.hidden);
  assert.equal(await page.evaluate(()=>globalThis.generate()),true);
  assert.deepEqual(await page.evaluate(async()=>{
    globalThis.dispatchEvent(new Event('snow-account-closed'));
    return [await globalThis.generate(),globalThis.calls.length];
  }),[false,5]);
});
test('account chat keeps streaming across a tab switch while no tool is executing',async t=>{
  const page=await fixture(t,'<!doctype html><meta name="snow-account" content="test"><body>Chat</body>');
  await page.goto(origin);
  await page.evaluate(()=>{
    globalThis.fetch=async (url,{signal})=>{
      if(url.endsWith('/session'))return Response.json({csrf:'test'});
      if(url.endsWith('/connections'))return Response.json({connectionId:'test'});
      if(url.endsWith('/cancel'))return Response.json({});
      if(!url.endsWith('/private-chat'))throw Error('Unexpected request');
      Object.defineProperty(globalThis.document,'visibilityState',{value:'hidden'});
      globalThis.document.dispatchEvent(new Event('visibilitychange'));
      signal.throwIfAborted();
      return new Response('event: done\ndata: {"text":"reply"}\n\n');
    };
  });
  await page.addScriptTag({content:accountClient});
  await page.addScriptTag({content:core});
  const result=await page.evaluate(()=>globalThis.SnowPhoneModelClient.privateChatWithTools(
    {},{roleRef:'test'},new AbortController().signal,new Map()));
  assert.deepEqual(result,{text:'reply'});
});
for(const leave of [false,true])test('managed tool chat keeps the pending receipt on '+(leave?'in-app departure':'stream completion'),async t=>{
  const page=await fixture(t,'<!doctype html><meta name="snow-account" content="test"><body>Chat</body>');
  await page.goto(origin);
  await page.evaluate(leave=>{
    const w=globalThis;
    w.snowTaskSupport=true;
    w.stopChat=new AbortController();
    w.commands=[];
    w.fetch=async (url,{body,signal})=>{
      if(url.endsWith('/session'))return Response.json({csrf:'test'});
      if(url.endsWith('/connections'))return Response.json({connectionId:'test'});
      if(url.endsWith('/tasks'))w.commands.push(JSON.parse(body).action);
      if(url.endsWith('/cancel')&&leave)w.commands.push('bridge-cancel');
      if(!url.endsWith('/private-chat'))return Response.json({});
      if(leave){
        w.stopChat.abort(new DOMException('page_detached','AbortError'));
        signal.throwIfAborted();
      }
      return new Response('event: done\ndata: {"text":"reply"}\n\n');
    };
  },leave);
  await page.addScriptTag({content:accountClient});
  await page.addScriptTag({content:core});
  const result=await page.evaluate(async()=>{
    const w=globalThis,attemptId=crypto.randomUUID();
    const reply=await w.SnowPhoneModelClient.privateChatWithTools({attemptId},{roleRef:'test'},
      w.stopChat.signal,new Map()).catch(error=>error.message);
    await new Promise(resolve=>setTimeout(resolve,0));
    const before=w.commands.slice();
    w.snowAccount.confirmTurn(attemptId);
    return {reply,before,after:w.commands};
  });
  assert.deepEqual(result,leave?{reply:'page_detached',before:['detach'],after:['detach']}:
    {reply:{text:'reply'},before:[],after:['ack']});
});

test('music controls follow the active player and a reload restores only this account and track',async t=>{
  const page=await fixture(t,'<!doctype html><meta name="snow-account" content="a"><body>Music</body>');
  const setup=async owner=>{
    await page.goto(origin);
    await page.evaluate(owner=>{
      globalThis.document.querySelector('meta').content=owner;
      globalThis.controls={};
      Object.defineProperty(globalThis.navigator,'mediaSession',{value:{setActionHandler(k,f){globalThis.controls[k]=f}}});
    },owner);
    await page.addScriptTag({content:`
      let musicAudio=null,musicRequest=0,musicMode=0,musicStatus='',musicModes=[{}],musicApp={record(){}};
      function updateMusic(){} function cancelMusicCard(){} function musicAction(){} function updateMusicStatus(){}
      ${phone.slice(phone.indexOf('function stopMusic(){'),phone.indexOf('function updateMusic(){'))}
      ${phone.slice(phone.indexOf('function attachMusicAudio('),phone.indexOf('async function performMusicAction('))}
      globalThis.attach=id=>{
        const a=Object.assign(new EventTarget(),{duration:180,currentTime:0,paused:false,ended:false,
          pause(){this.paused=true},async play(){this.paused=false}});
        globalThis.audio=a;
        attachMusicAudio(a,{originalId:id,title:'Sample',artist:'Artist'},[]);
        a.dispatchEvent(new Event('loadedmetadata'));a.dispatchEvent(new Event('playing'));
        return a.currentTime;
      };`});
  };
  await setup('a');
  const controls=await page.evaluate(()=>{
    const w=globalThis;w.attach('42');
    w.audio.currentTime=47;w.audio.dispatchEvent(new Event('timeupdate'));
    w.controls.pause?.();const paused=w.audio.paused;
    w.controls.play?.();return [paused,w.audio.paused];
  });
  assert.deepEqual(controls,[true,false]);
  await setup('a');
  assert.equal(await page.evaluate(()=>globalThis.attach('42')),47);
  assert.equal(await page.evaluate(()=>globalThis.attach('43')),0);
  await setup('b');
  assert.equal(await page.evaluate(()=>globalThis.attach('42')),0);
  assert.equal(await page.evaluate(()=>{globalThis.stopMusic();return !!globalThis.controls.play}),false);
});
