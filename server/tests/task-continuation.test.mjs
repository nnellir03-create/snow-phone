import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {accountClient} from '../dist/core/account-page.js';
import {taskInbox} from '../dist/core/task-inbox.js';

test('a lost take response is recovered after the lease without another page event',async t=>{
  const {AccountTasks}=await import('../dist/core/account-tasks.js');
  const tasks=new AccountTasks(),id=randomUUID();
  t.after(()=>tasks.close());
  const job=tasks.start('a','s',id,'/api/v1/b2/account-wake',{});
  job.detach();
  job.finish(200,'application/json',Buffer.from('{}'));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage(),actions=[];
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body>'});
    const cmd=req.postDataJSON();
    actions.push(cmd.action);
    const result=tasks.control('a','s',cmd);
    if(actions.length===1)return route.abort();
    return route.fulfill({json:result});
  });
  await page.goto('https://phone.example/');
  await page.clock.install();
  await page.evaluate(()=>{
    globalThis.snowTaskSupport=true;
    globalThis.saved=[];
    globalThis.snowRecoverTask=async task=>{globalThis.saved.push(task.id);return true;};
  });
  await page.addScriptTag({content:accountClient});
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('snow-tasks-ready')));
  await page.waitForLoadState('networkidle');
  assert.deepEqual(actions,['take']);
  const then=Date.now();
  t.mock.method(Date,'now',()=>then+65000);
  await page.clock.fastForward(65000);
  await page.waitForFunction(()=>globalThis.saved.length===1,null,{timeout:3000});
  await page.waitForLoadState('networkidle');
  assert.deepEqual(await page.evaluate(()=>globalThis.saved),[id]);
  assert.equal(actions.filter(action=>action==='ack').length,1);
  assert.equal(tasks.hasWork('a','s'),false);
});

test('contact replies wait for save while empty decisions release immediately',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage(),actions=[];
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body>'});
    if(req.url().endsWith('/tasks'))actions.push(req.postDataJSON().action);
    return route.fulfill({json:req.postDataJSON().empty?{}:{message:{id:randomUUID(),text:'ready'}}});
  });
  await page.goto('https://phone.example/');
  await page.evaluate(()=>{globalThis.snowTaskSupport=true;});
  await page.addScriptTag({content:accountClient});
  const [first]=await page.evaluate(async()=>{
    const ids=[];
    for(const route of ['account-wake','sense-contact','account-wake']){
      const result=await fetch('/api/v1/b2/'+route,{method:'POST',body:JSON.stringify({empty:ids.length===2})});
      ids.push((await result.json()).message?.id);
    }
    return ids;
  });
  await page.waitForLoadState('networkidle');
  assert.deepEqual(actions,['ack']);
  const posted=action=>page.waitForResponse(r=>r.url().endsWith('/tasks')&&r.request().postDataJSON().action===action);
  const ack=posted('ack');
  await page.evaluate(id=>globalThis.snowAccount.confirmTurn(id),first);
  await ack;
  await page.waitForLoadState('networkidle');
  assert.deepEqual(actions,['ack','ack']);
  const detach=posted('detach');
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('pagehide')));
  await detach;
  await page.waitForLoadState('networkidle');
  assert.deepEqual(actions,['ack','ack','detach']);
});

test('a frozen reader drops the displayed result after another page confirms it',async t=>{
  const {AccountTasks}=await import('../dist/core/account-tasks.js');
  const tasks=new AccountTasks(),id=randomUUID();
  t.after(()=>tasks.close());
  const job=tasks.start('a','s',id,'/api/v1/b2/account-wake',{});
  job.detach();
  job.finish(200,'application/json',Buffer.from('{"message":{"text":"Synthetic"}}'));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  let renewals=0;
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body>'});
    const cmd=req.postDataJSON();
    if(cmd.action==='renew')renewals++;
    return route.fulfill({json:tasks.control('a','s',cmd)});
  });
  await page.goto('https://phone.example/');
  await page.clock.install();
  await page.evaluate(()=>{globalThis.snowTaskSupport=true;globalThis.snowRecoverTask=async()=>false;});
  await page.addScriptTag({content:accountClient+taskInbox});
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('snow-tasks-ready')));
  await page.locator('[data-inbox-open]').click();
  await page.locator('[data-inbox-item]').click();
  const then=Date.now();
  t.mock.method(Date,'now',()=>then+61000);
  const reader=randomUUID();
  assert.equal(tasks.control('a','s',{action:'take',reader}).task.id,id);
  tasks.control('a','s',{action:'ack',reader,id});
  assert.equal(tasks.hasWork('a','s'),false);
  const renewed=page.waitForResponse(r=>r.url().endsWith('/tasks')&&r.request().postDataJSON().action==='renew');
  await page.clock.fastForward(21000);
  await renewed;
  await page.locator('[data-inbox-open]').waitFor({state:'detached'});
  await page.waitForLoadState('networkidle');
  assert.equal(renewals,1);
  assert.equal(await page.locator('[data-inbox-open]').count(),0);
  await page.clock.fastForward(21000);
  await page.waitForLoadState('networkidle');
  assert.equal(renewals,1);
});

test('account diagnostics detach independently of model slots and settings changes',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage(),managed=[];
  await page.route('**/*',route=>{
    const request=route.request();
    if(request.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body>'});
    if(request.headers()['x-sp-task'])managed.push(new URL(request.url()).pathname);
    return route.fulfill({json:{}});
  });
  await page.goto('https://phone.example/');
  await page.evaluate(()=>{globalThis.snowTaskSupport=true;});
  await page.addScriptTag({content:accountClient});
  const paths=['probe','draft-models','voice/stt/test','voice/catalog','image/catalog'].map(name=>'/api/v1/b2/'+name);
  await page.evaluate(async urls=>{
    for(const url of urls)await fetch(url,{method:'POST',body:'{}'});
  },[...paths,'/api/v1/b2/settings','/api/v1/b2/timed-work']);
  assert.deepEqual(managed,paths);
});

test('the account client detaches an accepted task and a new document collects it without posting again',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext();
  const sent=[],controls=[];
  let key;
  await context.route('**/*',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body></body>'});
    if(path==='/api/accounts/tasks'){
      const data=req.postDataJSON();
      controls.push(data.action);
      assert.equal(req.headers()['x-sp-account'],'owner');
      return route.fulfill({json:data.action==='take'&&key?{task:{id:key,path:'/api/v1/b2/private-chat',status:200,type:'application/json',body:'{"answer":"ready"}'}}:{}});
    }
    sent.push(path);
    key=req.headers()['x-sp-task'];
    return route.abort();
  });
  async function open(){
    const p=await context.newPage();
    await p.goto('https://phone.example/');
    await p.evaluate(()=>{globalThis.snowTaskSupport=true;globalThis.snowRecoverTask=async task=>{globalThis.received=task;return true;};});
    await p.addScriptTag({content:accountClient});
    await p.evaluate(()=>globalThis.dispatchEvent(new Event('snow-tasks-ready')));
    return p;
  }
  const first=await open();
  await first.evaluate(()=>fetch('/api/v1/b2/private-chat',{method:'POST',body:'{}'}).catch(()=>{}));
  assert.match(key??'',/^[a-f0-9-]{36}$/);
  await first.close();
  const second=await open();
  await second.waitForFunction(()=>globalThis.received?.body==='{"answer":"ready"}',null,{timeout:5000});
  await second.waitForLoadState('networkidle');
  assert.deepEqual(sent,['/api/v1/b2/private-chat']);
  assert.equal(controls.filter(x=>x==='ack').length,1);
});

test('a completed chat remains recoverable until the business save is confirmed',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage(),actions=[];
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body>'});
    if(req.url().endsWith('/tasks'))actions.push(req.postDataJSON().action);
    return route.fulfill({json:{reply:{bubbles:['Synthetic answer']}}});
  });
  await page.goto('https://phone.example/');
  await page.evaluate(()=>{globalThis.snowTaskSupport=true;});
  await page.addScriptTag({content:accountClient});
  const turn=()=>page.evaluate(async()=>{
    const attemptId=crypto.randomUUID();
    const reply=await fetch('/api/v1/b2/private-chat',{method:'POST',body:JSON.stringify({attemptId})});
    await reply.json();
    return attemptId;
  });
  const first=await turn();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(actions,[]);
  const posted=action=>page.waitForResponse(r=>r.url().endsWith('/tasks')&&r.request().postDataJSON().action===action);
  const ack=posted('ack');
  await page.evaluate(id=>globalThis.snowAccount.confirmTurn(id),first);
  await ack;
  await turn();
  const detach=posted('detach');
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('pagehide')));
  await detach;
  await page.waitForLoadState('networkidle');
  assert.deepEqual(actions,['ack','detach']);
});

test('automatic media and timed writing keep their results until the original app confirms storage',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().isNavigationRequest()?
    route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body>'}):route.fulfill({json:{ok:true}}));
  await page.goto('https://phone.example/');
  await page.evaluate(()=>{
    globalThis.snowTaskSupport=true;
    globalThis.actions=[];
    const send=globalThis.fetch.bind(globalThis);
    globalThis.fetch=(path,init)=>{
      if(path==='/api/accounts/tasks')globalThis.actions.push(JSON.parse(init.body).action);
      return send(path,init);
    };
  });
  await page.addScriptTag({content:accountClient});
  const actions=await page.evaluate(async()=>{
    for(const [path,purpose] of [['image/generate','private-chat-auto-image'],['voice/tts','private-chat-auto-voice'],
      ['language/forum-reply','forum-reply'],['language/book-discussion','book-discussion'],
      ['image/generate','image-preview'],['voice/tts','voice-preview'],['voice/stt','voice-call-stt'],
      ['language/desktop-note-plan','desktop-note-plan'],['language/together-invite-generate','together-invite-generate']]){
      const attemptId=crypto.randomUUID();
      const response=await fetch('/api/v1/b2/'+path,{method:'POST',headers:{'X-SP-Bill-Purpose':purpose},body:JSON.stringify({attemptId})});
      await response.json();
    }
    globalThis.dispatchEvent(new Event('pagehide'));
    return globalThis.actions;
  });
  assert.deepEqual(actions,Array(9).fill('detach'));
});

test('in-app navigation detaches a running preview while the explicit stop button cancels it',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="owner"><body>'}));
  await page.goto('https://phone.example/');
  await page.evaluate(()=>{
    globalThis.snowTaskSupport=true;
    globalThis.actions=[];
    globalThis.fetch=async(path,init)=>{
      if(path==='/api/accounts/tasks'){
        globalThis.actions.push(JSON.parse(init.body).action);
        return Response.json({});
      }
      return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason)));
    };
  });
  await page.addScriptTag({content:accountClient});
  assert.deepEqual(await page.evaluate(async()=>{
    for(const leave of [true,false]){
      const controller=new AbortController();
      const request=fetch('/api/v1/b2/image/generate',{method:'POST',signal:controller.signal,body:'{}'}).catch(()=>{});
      controller.abort(leave?new DOMException('page_detached','AbortError'):undefined);
      await request;
    }
    return globalThis.actions;
  }),['detach','cancel']);
});

test('a page lost after the last byte but before save cannot strand the unacknowledged reply',async t=>{
  const {AccountTasks}=await import('../dist/core/account-tasks.js');
  t.mock.timers.enable({apis:['Date'],now:1700000000000});
  const tasks=new AccountTasks(),first=randomUUID(),reader=randomUUID(),id=randomUUID();
  t.after(()=>tasks.close());
  const job=tasks.start('owner','session',id,'/api/v1/b2/private-chat',{},first);
  const take=()=>tasks.control('owner','session',{action:'take',reader});
  job.finish(200,'application/json',Buffer.from('{"reply":"ready"}'));
  assert.deepEqual(take(),{pending:true});
  t.mock.timers.tick(59999);
  assert.deepEqual(take(),{pending:true});
  t.mock.timers.tick(1);
  assert.equal(take().task.id,id);
  tasks.control('owner','session',{action:'cancel',reader:first,id});
  t.mock.timers.tick(60000);
  assert.equal(take().task.id,id);
  tasks.control('owner','session',{action:'ack',reader,id});
  assert.deepEqual(take(),{pending:false});
});

test('a late finish between sweeps cannot extend a timed out task into a fresh result',async t=>{
  const {AccountTasks}=await import('../dist/core/account-tasks.js');
  t.mock.timers.enable({apis:['Date'],now:1700000000000});
  const tasks=new AccountTasks(),reader=randomUUID();
  t.after(()=>tasks.close());
  const start=()=>tasks.start('owner','session',randomUUID(),'/api/v1/b2/private-chat',{});
  const late=start(),onTime=start();
  late.detach();
  onTime.detach();
  t.mock.timers.tick(30*60000-1);
  onTime.finish(200,'text/plain',Buffer.from('on time'));
  t.mock.timers.tick(1);
  late.finish(200,'text/plain',Buffer.from('late'));
  const take=()=>tasks.control('owner','session',{action:'take',reader});
  assert.equal(take().task.body,'on time');
  assert.equal(late.signal.aborted,true);
  t.mock.timers.tick(60*60000-1);
  assert.deepEqual(take(),{pending:false});
  assert.equal(tasks.hasWork('owner','session'),false);
});

test('pending results have a single reader, are session scoped and honour cancellation',async()=>{
  const {AccountTasks}=await import('../dist/core/account-tasks.js');
  const tasks=new AccountTasks();
  const id=randomUUID(),reader=randomUUID(),other=randomUUID();
  const job=tasks.start('owner','session',id,'/api/v1/b2/private-chat',{});
  assert.ok(job);
  assert.equal(tasks.start('owner','session',id,'/api/v1/b2/private-chat',{}),undefined);
  job.detach();
  assert.equal(job.signal.aborted,false);
  job.finish(200,'application/json',Buffer.from('{"ok":true}'));
  const take={action:'take',reader};
  assert.equal(tasks.control('owner','other',take).task,undefined);
  assert.equal(tasks.control('other','session',take).task,undefined);
  assert.equal(tasks.control('owner','session',take).task.body,'{"ok":true}');
  tasks.control('owner','session',{action:'ack',reader:other,id});
  assert.equal(tasks.control('owner','session',{...take,reader:other}).task,undefined);
  tasks.control('owner','session',{action:'ack',reader,id});
  assert.equal(tasks.control('owner','session',take).task,undefined);
  const next=tasks.start('owner','session',randomUUID(),'/api/v1/b2/account-wake',{});
  tasks.clear('owner');
  assert.equal(next.signal.aborted,true);
  tasks.close();
});
