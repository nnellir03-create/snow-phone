import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {accountClient} from '../dist/core/account-page.js';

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
    await p.evaluate(()=>{window.snowTaskSupport=true;window.snowRecoverTask=async task=>{window.received=task;return true;};});
    await p.addScriptTag({content:accountClient});
    await p.evaluate(()=>window.dispatchEvent(new Event('snow-tasks-ready')));
    return p;
  }
  const first=await open();
  await first.evaluate(()=>fetch('/api/v1/b2/private-chat',{method:'POST',body:'{}'}).catch(()=>{}));
  assert.match(key??'',/^[a-f0-9-]{36}$/);
  await first.close();
  const second=await open();
  await second.waitForFunction(()=>window.received?.body==='{"answer":"ready"}',null,{timeout:5000});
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
  await page.evaluate(()=>{window.snowTaskSupport=true;});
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
  await page.evaluate(id=>window.snowAccount.confirmTurn(id),first);
  await ack;
  await turn();
  const detach=posted('detach');
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await detach;
  await page.waitForLoadState('networkidle');
  assert.deepEqual(actions,['ack','detach']);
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
