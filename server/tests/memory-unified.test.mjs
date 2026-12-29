import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';
import {MemoryPulse} from '../dist/core/memory-pulse.js';
import {MemoryScheduler} from '../dist/memory/jobs.js';

async function team(t){
  const packets=[];
  const f=memoryFixture(t,{account:true,extractor:{async extract(messages,scope){
    scope.check();
    packets.push({role:scope.role,ids:messages.map(m=>m.id),background:scope.background,related:scope.related});
    await f.pause?.(scope);
    scope.check();
    return [];
  }}});
  f.db.exec("INSERT INTO profiles VALUES('char','C',2,1,'{}')");
  f.writer.initialize();
  f.configure({organize:true,review:true,retry:true,read:true,retrieve:true});
  f.db.exec("UPDATE memory_settings SET value=(SELECT value FROM memory_settings WHERE role_id='A')");
  const space=(await f.action({action:'spaceCreate',name:'Team'})).spaces.choices[0].id;
  for(const role of ['A','B','C'])f.db.prepare('INSERT INTO memory_bindings VALUES(?,?)').run(role,space);
  function pair(role,i){
    const turn=f.add(role+' journey '+i,{role,hours:0});
    f.add(role+' answer '+i,{role,turn,author:'char',hours:0});
    return turn;
  }
  const due=()=>f.db.prepare('UPDATE memory_space_clock SET due=0 WHERE space=?').run(space);
  const tick=(allowed=()=>true)=>new MemoryScheduler(f.writer).tick(allowed);
  return Object.assign(f,{space,packets,pair,due,tick});
}
test('one persistent clock counts 2+2+1, excludes revoked members, isolates each chat and reschedules once',async t=>{
  const f=await team(t);
  const expected=['A','B','C'].map(role=>({role,ids:role==='C'?[f.pair(role,1)]:[f.pair(role,1),f.pair(role,2)]}));
  await f.tick();
  const view=await f.action({action:'view',section:'organizer'});
  assert.equal(view.queued,2);
  assert.equal(view.spaceQueued,5);
  assert.equal(view.checkInterval,5);
  assert.ok(view.selectable.every(m=>m.preview.startsWith('A ')));
  const clock=()=>f.db.prepare('SELECT due FROM memory_space_clock WHERE space=?').all(f.space);
  assert.equal(clock().length,1);
  assert.ok(clock()[0].due>Date.now()+290000);
  f.due();await f.tick(r=>r!=='C');assert.equal(f.packets.length,0);
  await f.tick();assert.equal(f.packets.length,0);
  f.due();await f.tick();
  assert.deepEqual(f.packets.map(({role,ids})=>({role,ids})),expected);
  for(const p of f.packets)assert.ok(p.background.every(m=>m.text.startsWith(p.role)));
  assert.equal(clock().length,1);
  await f.action({action:'spacePolicy',space:f.space,revision:0,interval:17});
  assert.ok(clock()[0].due>Date.now()+1010000);
  f.due();await f.tick();assert.equal(f.packets.length,3);
});

test('minute scan works with no page, defers offline, authenticates dispatch, and cannot be replayed',async t=>{
  const {EventEmitter}=await import('node:events');
  const f=await team(t);
  for(let i=0;i<5;i++)f.pair('A',i);
  const routes=new Map(),hooks=new Map();
  let live=true,key=false,scan;
  const driver=new MemoryPulse();
  t.after(()=>driver.close());
  t.mock.timers.enable({apis:['setInterval']});
  f.service.register({addHook:(name,fn)=>hooks.set(name,fn),post:(path,...args)=>routes.set(path,args.at(-1))},
    {authorize:()=>true},{registerScan:fn=>{scan=fn},dispatch:id=>driver.take('owner',id),
      ready:()=>live&&key,allowed:()=>true});
  driver.start(()=>live?['owner']:[],async()=>scan(),assert.fail);
  const post=(path,body)=>routes.get('/api/v1/b2/'+path)({body,raw:{}},{raw:new EventEmitter()});
  const pulse=async()=>{t.mock.timers.tick(60000);await new Promise(resolve=>setImmediate(resolve))};
  await pulse();f.due();live=false;await pulse();
  assert.equal(f.db.prepare('SELECT due FROM memory_space_clock').get().due,0);
  live=true;await pulse();
  const wait=async()=>({dispatch:await driver.wait('owner',AbortSignal.timeout(500))});
  const offer=await wait();
  assert.equal(driver.take('another-owner',offer.dispatch),undefined);
  assert.deepEqual(Object.keys(offer),['dispatch']);
  assert.match(offer.dispatch,/^[a-f0-9-]{36}$/);
  await post('account-organize',offer);
  assert.equal(f.writer.candidatesFor('A',true).length,5);
  key=true;
  await post('account-organize',{openedAt:Date.now(),after:0});
  assert.equal(f.packets.length,0);
  await Promise.all([post('account-organize',offer),post('account-organize',offer)]);
  assert.equal(f.packets.length,1);
  for(let i=0;i<5;i++)f.pair('A',i+10);
  f.due();await pulse();
  const next=await wait();
  live=false;
  await post('account-organize',next);
  live=true;
  await hooks.get('preClose')();
  driver.close();
  await pulse();
  await post('account-organize',next);
  assert.equal(f.packets.length,1);
  assert.equal(f.writer.candidatesFor('A',true).length,5);
});

test('a failed pair joins three new sources, respects backoff, and cannot be double claimed',async t=>{
  const f=await team(t);
  for(const role of ['A','A','B','B','C'])f.pair(role,1);
  f.pause=scope=>{if(scope.role==='A')throw Error('synthetic failure')};
  await f.tick();f.due();await f.tick();
  assert.equal(f.packets.length,3);
  for(const role of ['B','C','C'])f.pair(role,2);
  f.due();await f.tick();
  assert.equal(f.packets.length,3);
  f.db.exec("UPDATE memory_jobs SET retry_at=0 WHERE state='failed'");
  const start=Promise.withResolvers(),release=Promise.withResolvers();
  f.pause=async scope=>{if(scope.role==='A'){start.resolve();await release.promise}};
  f.due();
  const run=f.tick();
  await Promise.race([start.promise,run]);
  assert.equal(f.packets.length,4);
  await f.tick();
  await f.writer.checkSpace('B',false,()=>true);
  assert.equal(f.packets.length,4);
  release.resolve();await run;
  assert.equal(f.packets.length,6);
  assert.deepEqual(f.packets[0].ids,f.packets[3].ids);
  assert.equal(f.db.prepare("SELECT attempts FROM memory_jobs WHERE role_id='A'").get().attempts,2);
});

test('manual space check recovers a durable claim and pauses a switched conversation until return',async t=>{
  const f=await team(t);
  for(const role of ['A','A','B','B','C'])f.pair(role,1);
  assert.equal(f.writer.claimSpace('A',false).length,3);
  f.db.exec("DELETE FROM memory_bindings WHERE role_id='C'");
  await f.action({action:'spaceCheck',space:f.space});
  assert.equal(f.packets.length,0);
  f.db.prepare("INSERT INTO memory_bindings VALUES('C',?)").run(f.space);
  await f.action({action:'spaceCheck',space:f.space});
  assert.deepEqual(f.packets.map(p=>p.role),['A','B','C']);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_jobs').get().n,3);
});

test('in-flight revocation leaves claims recoverable and blocks subsequent roles',async t=>{
  const f=await team(t);
  for(const role of ['A','A','B','B','C'])f.pair(role,1);
  let active=true;
  f.pause=()=>{active=false};
  await f.tick();f.due();await f.tick(()=>active);
  assert.equal(f.packets.length,1);
  assert.equal(f.db.prepare("SELECT count(*) n FROM memory_jobs WHERE state='pending'").get().n,3);
  f.pause=undefined;active=true;f.due();await f.tick(()=>active);
  assert.equal(f.packets.length,4);
});

test('private interval is role scoped and cannot mutate another schedule',async t=>{
  const f=await team(t);
  await f.action({action:'spaceBind',target:'private'});
  const op={action:'privateInterval',space:'private:A',revision:0,interval:11};
  const view=await f.action(op);
  assert.equal(view.spaces.schedule.interval,11);
  assert.ok(view.spaces.due>Date.now()+650000);
  await assert.rejects(f.action(op),/memory_stale/);
  await assert.rejects(f.action({...op,space:'private:B'}),/memory_stale/);
});

test('legacy deadlines stay unchanged and cannot set the current clock',async t=>{
  const f=await team(t),now=Date.now();
  f.repo.enableMemory(false);
  const insert=f.db.prepare('INSERT INTO memory_space_clock VALUES(?,?,?)');
  insert.run(f.space,'A',now+10000);insert.run(f.space,'B',now+20000);insert.run(f.space,'D',now+90000);
  const view=async()=> (await f.action({action:'view',section:'manage'})).spaces;
  assert.equal((await view()).due,undefined);
  await f.action({action:'spacePolicy',space:f.space,revision:0,interval:1});
  const due=(await view()).due;
  assert.ok(due>=now+60000&&due<now+90000);
  assert.equal(f.db.prepare("SELECT due FROM memory_space_clock WHERE role_id='A'").get().due,now+10000);
  await f.action({action:'spaceBind',target:'private'});
  f.db.prepare("INSERT INTO memory_schedule VALUES(?,'A',?)").run(f.writer.activeSpace('A'),now+30000);
  assert.equal((await view()).due,undefined);
  await f.action({action:'privateInterval',space:'private:A',revision:0,interval:7});
  assert.ok((await view()).due>=now+420000);
  assert.equal(f.db.prepare('SELECT due FROM memory_schedule').get().due,now+30000);
});

test('a failed batch spanning the oldest twenty is split without losing attempts or starving earlier sources',async t=>{
  const f=await team(t);
  f.configure({write:true,review:false});
  const older=Array.from({length:4},(_,i)=>f.add('Selected '+i,{hours:2}));
  const ids=Array.from({length:20},(_,i)=>f.pair('A',i));
  f.pause=()=>{throw Error('synthetic failure')};
  await f.tick();f.due();await f.tick();
  f.db.exec('UPDATE memory_jobs SET retry_at=0');
  f.writer.queueSelected('A',older.map(id=>({id,revision:1})));
  f.pause=undefined;f.due();await f.tick();
  assert.deepEqual(f.packets.slice(1).map(p=>p.ids),[older,ids.slice(0,16)]);
  assert.equal(f.db.prepare("SELECT attempts FROM memory_jobs WHERE state='failed'").get().attempts,1);
  const last=f.pair('A',21);
  f.due();await f.tick();
  assert.deepEqual(f.packets.slice(3).flatMap(p=>p.ids),[...ids.slice(16),last]);
  assert.equal(f.db.prepare("SELECT count(*) n FROM memory_jobs WHERE attempts=2 AND state='done'").get().n,2);
});

test('device notification waits without keys and supplies only the organizer for a live dispatch',async()=>{
  const vm=await import('node:vm');
  const {accountClient}=await import('../dist/core/account-page.js');
  const {randomUUID}=await import('node:crypto');
  const origin='https://phone.example.test',dispatch=randomUUID(),calls=[];
  const vault={active:['chat'],memoryModels:{organize:'facts',summary:'summary'}};
  for(const id of ['chat','facts','summary'])vault[id]={id,key:'synthetic-'+id};
  let watch;
  const window={addEventListener(){},fetch:async(path,init)=>{
    const headers=new Headers(init.headers);
    calls.push({path,account:headers.get('X-SP-Account'),keys:headers.get('X-SP-Device'),body:init.body});
    return Response.json(path==='/api/accounts/memory-due'?{dispatch}:{ok:true});
  },SnowPhoneModelClient:{memoryEnabled:true,modelSettings:(path,init)=>window.fetch('/api/v1/b2'+path,
    {...init,body:JSON.stringify(init.body)})}};
  vm.runInNewContext(accountClient,{window,URL,Headers,Response,AbortSignal,AbortController,atob,btoa,
    document:{querySelector:()=>({content:'owner',dataset:{openedAt:'10',memoryAfter:'0'}}),addEventListener(){}},
    location:{origin,href:origin+'/'},navigator:{onLine:true},localStorage:{getItem:()=>JSON.stringify(vault)},
    setInterval(){},setTimeout(fn,ms){if(ms===9000)watch=fn}});
  await watch();
  assert.deepEqual(calls[0],{path:'/api/accounts/memory-due',account:'owner',keys:null,body:'{}'});
  assert.equal(calls.length,2);
  assert.equal(calls[1].path,'/api/v1/b2/account-organize');
  assert.deepEqual(JSON.parse(calls[1].body),{dispatch});
  assert.deepEqual(JSON.parse(atob(calls[1].keys)),[vault.facts]);
});

test('the notification route checks account identity, origin and logout again after waiting',async t=>{
  const {default:Fastify}=await import('fastify');
  const {registerAccounts}=await import('../dist/core/accounts.js');
  const {mkdtempDisposableSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const root=mkdtempDisposableSync(join(tmpdir(),'pulse-'));
  const app=Fastify(),origin='https://phone.example',headers={origin,host:'phone.example'};
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  let code;
  const accounts=registerAccounts(app,{file:join(root.path,'identity.db'),origin,deliver:async(_,__,c)=>{code=c},
    memoryPulse:{wait:async owner=>{started.resolve(owner);await finish.promise;return 'withheld'}}});
  t.after(async()=>{finish.resolve();await app.close();root.remove()});
  const post=(action,payload={},extra={})=>app.inject({method:'POST',url:'/api/accounts/'+action,headers:{...headers,...extra},payload});
  const email='queue@example.test',credentials={username:'queue',password:'synthetic passphrase'};
  assert.equal((await post('code',{email,purpose:'register'})).statusCode,200);
  assert.equal((await post('register',{...credentials,email,code})).statusCode,200);
  headers.cookie=(await post('login',credentials)).headers['set-cookie'].split(';')[0];
  const [id]=accounts.onlineOwners();
  assert.ok(id);
  assert.equal((await post('memory-due')).statusCode,403);
  headers['x-sp-account']=id;
  assert.equal((await post('memory-due',{}, {origin:'https://foreign.example'})).statusCode,403);
  assert.equal((await post('memory-due',{}, {'x-sp-account':'other'})).statusCode,409);
  const wait=post('memory-due');
  assert.equal(await started.promise,id);
  assert.equal((await post('logout')).statusCode,200);
  finish.resolve();
  assert.equal((await wait).statusCode,401);
  assert.deepEqual(accounts.onlineOwners(),[]);
});

test('space check processes another member’s five candidates without sweeping unrelated raw history',async t=>{
  const f=await team(t);
  f.add('Unqueued history');
  const ids=Array.from({length:5},(_,i)=>f.pair('B',i));
  await assert.rejects(f.action({action:'run'}),/memory_forbidden/);
  await f.action({action:'spaceCheck',space:f.space});
  assert.deepEqual(f.packets.map(p=>[p.role,p.ids]),[['B',ids]]);
});
test('withdrawn retry sources do not count or block the other eligible versions',async t=>{
  const f=await team(t);
  const ids=Array.from({length:5},(_,i)=>f.pair('A',i));
  f.pause=()=>{throw Error('synthetic failure')};
  await f.tick();f.due();await f.tick();
  f.pause=undefined;
  f.db.exec("UPDATE memory_jobs SET retry_at=0 WHERE state='failed'");
  f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(ids[0]);
  f.due();await f.tick();assert.equal(f.packets.length,1);
  const another=f.pair('B',1);
  f.due();await f.tick();
  assert.deepEqual(f.packets.slice(1).map(p=>p.ids),[ids.slice(1),[another]]);
  assert.equal(f.db.prepare("SELECT attempts FROM memory_jobs WHERE role_id='A' AND state='review'").get().attempts,2);
});

test('restart reopens the SQLite claims and clock, then executes each source once',async t=>{
  const {ProfileRepository}=await import('../dist/business/profile-repository.js');
  const {MemoryWriter}=await import('../dist/memory/jobs.js');
  const {mkdtempDisposableSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const f=await team(t);
  const ids=['A','A','B','B','C'].map((role,i)=>f.pair(role,i));
  await f.tick();f.due();
  const claimed=f.writer.claimSpace('A');
  assert.equal(claimed.length,3);
  const dir=mkdtempDisposableSync(join(tmpdir(),'memory-reopen-'));
  const path=join(dir.path,'claims.db');
  f.db.prepare('VACUUM INTO ?').run(path);
  const repo=new ProfileRepository(path),seen=[];
  const writer=new MemoryWriter(repo,{},{async extract(messages,scope){
    scope.check();seen.push(...messages.map(m=>m.id));return [];
  }},undefined,true);
  t.after(async()=>{await writer.shutdown();repo.close();dir.remove()});
  assert.equal(writer.account,true);
  const scheduler=new MemoryScheduler(writer);
  await scheduler.tick(()=>true);
  assert.deepEqual(seen,[]);
  for(let i=0;i<2;i++){
    writer.db.exec('UPDATE memory_space_clock SET due=0');
    await scheduler.tick(()=>true);
  }
  assert.deepEqual(seen,ids);
  assert.deepEqual(writer.db.prepare('SELECT id FROM memory_jobs ORDER BY rowid').all().map(j=>j.id),claimed.map(j=>j.job));
});

test('expired failed work cannot contribute to the threshold on a later minute',async t=>{
  const f=await team(t);
  for(let i=0;i<5;i++)f.pair('A',i);
  f.pause=()=>{throw Error('synthetic failure')};
  await f.tick();f.due();await f.tick();
  f.db.prepare("UPDATE memory_jobs SET retry_at=0,created=? WHERE state='failed'").run(Date.now()-26*3600000);
  f.pause=undefined;f.pair('B',1);
  f.due();await f.tick();
  assert.equal(f.packets.length,1);
  assert.equal(f.writer.candidatesFor('B',true).length,1);
});

function withdrawReply(f,turn){
  f.db.exec("INSERT OR IGNORE INTO imports(digest,summary,conversation_summary) VALUES('queue','{}','{}')");
  const target=f.db.prepare("SELECT id,revision FROM messages WHERE turn_id=? AND author='char'").get(turn);
  f.repo.conversations.saveMessages('A',crypto.randomUUID(),{action:'delete',target});
  assert.equal(f.db.prepare('SELECT deleted FROM messages WHERE id=?').get(target.id).deleted,1);
}

for(const state of ['pending','failed'])test('withdrawn reply excludes its source from '+state+' counts, claims and background',async t=>{
  const f=await team(t),ids=Array.from({length:5},(_,i)=>f.pair('A',i));
  await f.tick();
  if(state==='pending')f.writer.claimSpace('A',false);
  else{
    f.pause=()=>{throw Error('synthetic failure')};
    f.due();await f.tick();f.pause=undefined;f.packets.length=0;
    f.db.exec('UPDATE memory_jobs SET retry_at=0');
  }
  withdrawReply(f,ids[0]);
  assert.equal(f.writer.spaceProgress('A',()=>true),4);
  f.due();await f.tick();assert.deepEqual(f.packets,[]);
  const last=f.pair('A',6);
  f.due();await f.tick();
  assert.deepEqual(f.packets.flatMap(p=>p.ids),[...ids.slice(1),last]);
  assert.ok(f.packets.every(p=>!p.background.some(m=>m.text==='A journey 0')));
});

test('withdrawal while waiting for storage suppresses dispatch and preserves the remaining claim',async t=>{
  const f=await team(t),ids=Array.from({length:5},(_,i)=>f.pair('A',i));
  const run=f.writer.run.bind(f.writer);
  f.writer.run=(role,id,fn)=>run(role,id,async()=>{withdrawReply(f,ids[0]);return fn()});
  await f.tick();f.due();await f.tick();
  assert.deepEqual(f.packets,[]);
  assert.equal(f.writer.spaceProgress('A',()=>true),4);
});

test('a hand selection without a reply remains eligible after a durable claim',async t=>{
  const f=await team(t),ids=Array.from({length:5},(_,i)=>f.add('Selected '+i));
  f.writer.queueSelected('A',ids.map(id=>({id,revision:1})));
  assert.equal(f.writer.claimSpace('A',false).length,1);
  await f.tick();f.due();await f.tick();
  assert.deepEqual(f.packets.map(p=>p.ids),[ids]);
  assert.deepEqual(f.packets[0].background,[]);
});

for(const point of ['earlier member','storage'])test('retry expires during '+point+' wait without spending a try or blocking explicit retry',async t=>{
  const f=await team(t);
  for(let i=0;i<5;i++)f.pair('A',i);
  f.pause=()=>{throw Error('synthetic failure')};
  await f.tick();f.due();await f.tick();f.pause=undefined;f.packets.length=0;
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const created=Date.now()-86400000+60000;
  f.db.prepare("UPDATE memory_jobs SET retry_at=0,created=? WHERE state='failed'").run(created);
  const prior=()=>f.db.prepare("SELECT id,created,state,attempts,retry_at FROM memory_jobs WHERE role_id='A'").get();
  const original=prior();
  if(point==='earlier member'){
    f.pair('B',9);
    const dispatch=f.writer.execute.bind(f.writer);
    f.writer.execute=async(...args)=>{
      if(args[0]==='A')t.mock.timers.tick(120000);
      return dispatch(...args);
    };
  }else{
    const run=f.writer.run.bind(f.writer);
    f.writer.run=(role,id,fn)=>run(role,id,async()=>{if(id===original.id)t.mock.timers.tick(120000);return fn()});
  }
  f.due();await f.tick();
  assert.ok(!f.packets.some(p=>p.role==='A'));
  assert.deepEqual(prior(),original);
  await f.action({action:'retry',job:original.id});
  assert.equal(f.packets.filter(p=>p.role==='A').length,1);
  assert.equal(prior().created,created);
});

test('explicit retry cannot send an automatic source after its only reply is deleted',async t=>{
  const f=await team(t),ids=Array.from({length:5},(_,i)=>f.pair('A',i));
  f.pause=()=>{throw Error('synthetic failure')};
  await f.tick();f.due();await f.tick();
  f.pause=undefined;f.packets.length=0;
  const job=f.db.prepare("SELECT id FROM memory_jobs WHERE state='failed'").get().id;
  withdrawReply(f,ids[0]);
  await assert.rejects(f.action({action:'retry',job}));
  assert.deepEqual(f.packets,[]);
});

test('a replaced reply cannot expose the invalidated user line as background',async t=>{
  const f=await team(t);
  const id=f.pair('A','withdrawn');
  f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.kind','image') WHERE turn_id=? AND author='char'").run(id);
  for(let i=0;i<5;i++)f.pair('A',i);
  await f.tick();f.due();await f.tick();
  assert.equal(f.packets.length,1);
  assert.ok(!f.packets[0].background.some(m=>m.text==='A journey withdrawn'));
});

for(const change of ['none','expiry','source','context','permission','resend','unmetered','cancel']){
  test('account extraction validates every secure send before billing: '+change,async t=>{
    const {MemoryExtractor}=await import('../dist/memory/jobs.js');
    const {ConfigRepository}=await import('../dist/b2/repository.js');
    const f=await team(t),models=new ConfigRepository(':memory:');
    t.after(()=>models.close());
    const config={base:'https://queue.example.test/v1/',protocol:'openai-compatible',key:'synthetic-only',
      model:'synthetic',label:'synthetic',parameters:{}};
    models.approve(config.base,models.read().revision);
    const id=models.save(config,models.read().revision);
    models.activate(id,models.read().revision);
    const bill=change==='unmetered'?undefined:models.enableBill(()=>'Synthetic');
    f.configure({organize:false});
    const context=f.pair('A','context');
    f.configure({organize:true});
    const ids=Array.from({length:5},(_,i)=>f.pair('A',i));
    await f.tick();
    if(change==='expiry'){
      f.pause=()=>{throw Error('synthetic failure')};
      f.due();await f.tick();f.pause=undefined;
      t.mock.timers.enable({apis:['Date'],now:Date.now()});
      f.db.prepare("UPDATE memory_jobs SET created=?,retry_at=0 WHERE state='failed'").run(Date.now()-86400000+1000);
    }
    const stop=new AbortController(),checks=[];
    let live=true,entered=0,hasContext=false;
    f.writer.extractor=new MemoryExtractor(models,async(_url,init)=>{
      entered++;
      hasContext=Buffer.from(init.body).toString().includes('A journey context');
      await new Promise(resolve=>setImmediate(resolve));
      if(change==='expiry')t.mock.timers.tick(2000);
      if(change==='source'||change==='context')withdrawReply(f,change==='context'?context:ids[0]);
      if(change==='permission'||change==='unmetered')live=false;
      if(change==='cancel')stop.abort();
      // Record the actual hook result outside the scheduler's error handler.
      checks.push(init.beforeSend());
      if(change==='resend'){
        await new Promise(resolve=>setImmediate(resolve));
        live=false;
        checks.push(init.beforeSend());
      }
      if(!checks.at(-1))throw Error('synthetic dispatch refused');
      return Response.json({choices:[{message:{content:'{}'}}],usage:{prompt_tokens:3,completion_tokens:1,total_tokens:4}});
    });
    f.due();
    await new MemoryScheduler(f.writer).tick(()=>live,stop.signal);
    assert.equal(entered,1);
    if(change==='none')assert.equal(f.db.prepare("SELECT state FROM memory_jobs WHERE role_id='A'").get().state,'done');
    assert.equal(hasContext,true);
    assert.deepEqual(checks,change==='resend'?[true,false]:[change==='none']);
    if(bill)assert.equal(bill.list().length,change==='none'||change==='resend'?1:0);
  });
}
