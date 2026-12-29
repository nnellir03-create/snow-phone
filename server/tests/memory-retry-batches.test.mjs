import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryScheduler,MemoryWriter} from '../dist/memory/jobs.js';
import {memoryFixture} from './memory-15-fixture.mjs';

function setup(t,propose=()=>[]){
  const calls=[];
  const f=memoryFixture(t,{extractor:{async extract(messages){
    calls.push(messages.map(m=>m.id));
    return propose(messages);
  }}});
  f.configure({organize:true,interval:20,write:true,review:false,retry:true});
  const scheduler=new MemoryScheduler(f.writer);
  const poll=page=>scheduler.tick(id=>id==='A',undefined,page);
  const jobs=()=>f.db.prepare("SELECT * FROM memory_jobs WHERE role_id='A' AND state='failed'").all();
  const batch=(size=6)=>{
    const ids=Array.from({length:size},(_,i)=>f.add('Synthetic field note '+i,{hours:0}));
    const job=f.writer.enqueue('A');
    f.db.prepare("UPDATE memory_jobs SET state='failed',attempts=3 WHERE id=?").run(job);
    return {job,ids};
  };
  return {...f,calls,poll,jobs,batch};
}

test('The account scheduler can reach a new eligible source behind forty expired messages',async t=>{
  const f=setup(t);
  f.configure({interval:1});
  for(let i=0;i<41;i++)f.add('Earlier trip '+i,{hours:30});
  const page={openedAt:Date.now(),after:f.service.pageCursor()};
  await f.poll(page);
  assert.deepEqual(f.calls,[]);
  const id=f.add('The new trip is tomorrow.',{hours:0});
  await f.poll(page);
  assert.deepEqual(f.calls,[[id]]);
  assert.equal(f.writer.pending('A',true)[0].total,41);
  await f.poll(page);
  assert.equal(f.calls.length,1);
});

test('Automatic retries exclude a source that aged out, without blocking a later ready job or manual recovery',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=setup(t);
  const old=f.add('A ticket from yesterday.',{hours:24-1/120}),first=f.writer.enqueue('A');
  const next=f.add('A current itinerary.',{hours:0}),second=f.writer.enqueue('A');
  f.db.prepare("UPDATE memory_jobs SET state='failed',attempts=1,retry_at=? WHERE role_id='A'").run(Date.now()+60000);
  const page={openedAt:Date.now(),after:f.service.pageCursor()};
  t.mock.timers.tick(61000);
  await f.poll(page);
  await f.poll(page);
  assert.deepEqual(f.calls,[[next]]);
  assert.equal(f.jobs().find(r=>r.id===first).attempts,1);
  assert.ok(!f.jobs().some(r=>r.id===second));
  await f.action({action:'retry',job:first});
  assert.deepEqual(f.calls,[[next],[old]]);
});

test('The account expiry is checked again after storage lookup and before dispatch',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=setup(t);
  f.configure({interval:1});
  f.add('A ticket at the time boundary.',{hours:24-1/120});
  const run=f.writer.manager.run.bind(f.writer.manager);
  f.writer.manager.run=(role,id,fn)=>run(role,id,ob=>fn({...ob,health:async()=>t.mock.timers.tick(60000)}));
  await f.poll();
  assert.deepEqual(f.calls,[]);
  assert.equal(f.jobs().length,1);
  assert.equal(f.jobs()[0].attempts,0);
});

for(const change of ['withdraw','revise','private','claim'])test('Split retries recheck '+change+' while retaining the automatic stop for surviving sources',async t=>{
  const f=setup(t),{job,ids}=f.batch(4);
  await f.action({action:'splitFailed',job});
  const [a,b]=ids;
  const part=f.db.prepare("SELECT j.id FROM memory_jobs j JOIN memory_source_map s ON s.job=j.id AND s.role_id=j.role_id WHERE s.message=? AND j.state='failed'").get(a);
  if(change==='withdraw')f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(b);
  if(change==='revise')f.db.prepare("UPDATE messages SET revision=revision+1 WHERE id=?").run(b);
  if(change==='private')f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.text','Keep this private.') WHERE id=?").run(b);
  if(change==='claim')f.remember('Already saved separately',{sources:[b]});
  await assert.rejects(f.action({action:'retry',job:part.id}),/Source changed|memory_stale/);
  assert.deepEqual(f.calls,[]);
  assert.ok(f.jobs().some(j=>j.id===part.id&&j.attempts>=3));
  assert.ok(!f.writer.pending('A').some(r=>r.id===a));
  f.configure({interval:1});
  f.add('A new route.',{hours:0});
  await f.poll();
  await f.poll();
  assert.ok(!f.calls.flat().includes(a));
  await f.action({action:'splitFailed',job:part.id});
  const remaining=f.jobs().find(j=>f.db.prepare('SELECT 1 FROM memory_source_map WHERE job=? AND message=?').get(j.id,a));
  await f.action({action:'retry',job:remaining.id});
  assert.deepEqual(f.calls.at(-1),[a]);
});

test('An expired approval cannot release other split sources or reuse the invalid candidate',async t=>{
  const f=setup(t,rows=>[{title:'A walk',content:'A planned walk',domain:'event',importance:5,sources:rows.map(r=>r.id)}]);
  const {job,ids}=f.batch(4);
  f.configure({review:true,write:false});
  await f.action({action:'splitFailed',job});
  const part=f.db.prepare("SELECT j.id FROM memory_jobs j JOIN memory_source_map s ON s.job=j.id AND s.role_id=j.role_id WHERE s.message=? AND j.state='failed'").get(ids[0]);
  const view=await f.action({action:'retry',job:part.id});
  assert.ok(view.logs.some(j=>j.job===part.id&&j.type==='review'));
  f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(ids[1]);
  await assert.rejects(f.action({action:'approve',job:part.id}));
  assert.equal(f.records.A.length,0);
  const survivor=f.jobs().find(r=>r.id===part.id);
  assert.ok(survivor&&survivor.candidates===null&&survivor.attempts>=3);
  f.configure({interval:2});
  f.add('A separate outing.',{hours:0});
  await f.poll();
  assert.deepEqual(f.calls,[ids.slice(0,2)]);
  await f.action({action:'splitFailed',job:part.id});
  assert.ok(f.jobs().every(j=>j.candidates===null));
});

test('Longer preferences cannot release an exhausted split group into a fresh automatic batch',async t=>{
  const f=setup(t);
  const ids=Array.from({length:12},(_,i)=>f.add(i<6?'甲'.repeat(1000):'Small '+i,{hours:0}));
  const job=f.writer.enqueue('A');
  f.db.prepare("UPDATE memory_jobs SET state='failed',attempts=3 WHERE id=?").run(job);
  await f.action({action:'splitFailed',job});
  const part=f.db.prepare("SELECT j.id FROM memory_jobs j JOIN memory_source_map s ON s.job=j.id AND s.role_id=j.role_id WHERE s.message=? AND j.state='failed'").get(ids[0]);
  f.configure({interval:1,selectionPreferences:'乙'.repeat(800)});
  await f.action({action:'retry',job:part.id});
  assert.ok(f.jobs().some(j=>j.id===part.id&&j.attempts>=3));
  assert.equal(f.writer.pending('A',true)[0].total,0);
  const next=f.add('A new ticket.',{hours:0});
  await f.poll();
  assert.deepEqual(f.calls,[[next]]);
  await f.action({action:'splitFailed',job:part.id});
  assert.equal(f.jobs().length,3);
});

test('An exhausted automatic job can be split once, preserving order, retry cap and explicit dispatch',async t=>{
  const f=setup(t),{job,ids}=f.batch();
  const before=await f.action({action:'view',section:'organizer'});
  assert.equal(before.logs.find(r=>r.job===job).canSplit,true);
  assert.equal(before.pending,0);
  const snapshot=await f.action({action:'splitFailed',job});
  const parts=f.jobs();
  assert.equal(parts.length,2);
  assert.ok(parts.every(r=>r.attempts===3&&r.candidates===null&&r.id!==job));
  assert.deepEqual(snapshot.logs.filter(r=>r.type==='failed').map(r=>r.count),[3,3]);
  await assert.rejects(f.action({action:'splitFailed',job}),{code:'memory_job_state'});
  await assert.rejects(f.action({action:'retry',job}),{code:'memory_job_state'});
  await f.poll();
  assert.deepEqual(f.calls,[]);
  assert.equal(f.writer.pending('A',true)[0].total,0);
  for(const part of parts)await f.action({action:'retry',job:part.id});
  assert.deepEqual(f.calls.map(c=>c.length),[3,3]);
  assert.deepEqual(f.calls.flat().sort(),[...ids].sort());
  assert.ok(f.calls.some(c=>c.join()===ids.slice(0,3).join()));
  assert.equal(f.jobs().length,0);
});

test('An expired account job stays outside the automatic window after splitting even with attempts left',async t=>{
  const f=setup(t),{job,ids}=f.batch();
  const created=Date.now()-26*3600000;
  f.db.prepare('UPDATE memory_jobs SET attempts=1,created=?,retry_at=0 WHERE id=?').run(created,job);
  const writer=new MemoryWriter(f.repo,{},{async extract(messages){f.calls.push(messages);return []}},undefined,true);
  try{
    assert.equal(f.writer.canSplit({...f.jobs()[0],n:6}),false);
    assert.throws(()=>writer.splitFailed('A',job),{code:'memory_legacy_unavailable'});
    // Simulate a current account job with the original six granted sources.
    f.repo.transaction(()=>{
      for(const id of ids)f.db.prepare("INSERT INTO memory_space_sources(role_id,message,space) VALUES('A',?,'private:A')").run(id);
      writer.bindJob('A',job);
    });
    writer.splitFailed('A',job);
    assert.equal(f.jobs().length,2);
    assert.ok(f.jobs().every(r=>r.created===created&&r.attempts===1));
    await new MemoryScheduler(writer).tick(role=>role==='A');
    assert.deepEqual(f.calls,[]);
    assert.ok(f.jobs().every(r=>r.attempts===1));
  }finally{await writer.shutdown()}
});

test('Regrouping drops changed and withdrawn sources, including a reply to a protected message',async t=>{
  const f=setup(t);
  const a=f.add('A seaside trip.'),b=f.add('A red umbrella.'),c=f.add('Old plan.');
  f.add('Old response.',{author:'char',turn:c});
  const d=f.add('The new boat.'),job=f.writer.enqueue('A');
  f.db.prepare("UPDATE memory_jobs SET state='failed',attempts=3 WHERE id=?").run(job);
  f.db.prepare("UPDATE messages SET revision=revision+1 WHERE id=?").run(b);
  f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(c);
  await f.action({action:'splitFailed',job});
  for(const part of f.jobs())await f.action({action:'retry',job:part.id});
  assert.deepEqual(f.calls.flat().sort(),[a,d].sort());
});

for(const guard of ['wrong role','saved candidate','receipt','retry active','disabled','manual','history','sense']){
  test('Splitting refuses '+guard+' without changing the original job',async t=>{
    const f=setup(t),{job}=f.batch();
    if(guard==='saved candidate')f.db.prepare("UPDATE memory_jobs SET candidates='[]' WHERE id=?").run(job);
    if(guard==='receipt')f.db.prepare("INSERT INTO memory_write_records VALUES('A',?,'sig','bucket','[]')").run(job);
    if(guard==='retry active')f.db.prepare('UPDATE memory_jobs SET attempts=1 WHERE id=?').run(job);
    if(guard==='disabled')f.configure({organize:false});
    if(['manual','history','sense'].includes(guard))f.db.prepare('UPDATE memory_jobs SET mode=? WHERE id=?').run(guard,job);
    const prior=f.jobs();
    const ref=guard==='wrong role'?f.service.bind('owner','other','B',Date.now()+60000,1):f.ref;
    await assert.rejects(f.service.handle('owner',ref,{action:'splitFailed',job}),e=>['memory_job_state','memory_write_disabled'].includes(e.code));
    assert.deepEqual(f.jobs(),prior);
    assert.deepEqual(f.calls,[]);
  });
}

test('An exhausted stage remains paused until manual retry and clears its warning on success',async t=>{
  let calls=0;
  const f=memoryFixture(t,{extractor:{async summarize(){
    if(++calls<=3)throw Error('Synthetic invalid output');
    return {sections:[],events:[]};
  }}});
  f.configure({organize:true,write:true,review:false,retry:true,stage:{enabled:true,columns:['Plans'],care:false}});
  f.add('I have a new plan.',{hours:29});
  for(let i=0;i<3;i++)await assert.rejects(f.action({action:'summarize'}),/Synthetic invalid output/);
  assert.equal(f.writer.stages.view('A').retryStopped,true);
  await f.writer.stages.generate('A');
  assert.equal(calls,3);
  await f.action({action:'summarize'});
  assert.equal(calls,4);
  assert.equal(f.writer.stages.view('A').retryStopped,false);
});

test('Manually recovering an exhausted summary shortens one request without losing the remaining sources',async t=>{
  const sent=[];
  const f=memoryFixture(t,{extractor:{async summarize(packet){
    sent.push(packet.messages.map(m=>m.id));
    if(sent.length<=3)throw Error('Synthetic invalid output');
    return {sections:[],events:[]};
  }}});
  f.configure({organize:true,write:true,review:false,retry:true,stage:{enabled:true,columns:['Plans'],care:false}});
  const ids=Array.from({length:8},(_,i)=>f.add('Synthetic note '+i,{hours:1}));
  for(let i=0;i<3;i++)await assert.rejects(f.action({action:'summarize'}),/Synthetic invalid output/);
  await f.action({action:'summarize'});
  assert.equal(sent.length,4);
  assert.deepEqual(sent[3],ids.slice(0,4));
  await f.action({action:'summarize'});
  assert.deepEqual(sent[4],ids.slice(4));
  await f.action({action:'summarize'});
  assert.equal(sent.length,5);
});

test('No surviving source rolls back a proposed split and changes no receipts',async t=>{
  const f=setup(t),{job}=f.batch(3);
  f.db.exec("UPDATE messages SET deleted=1 WHERE role_id='A'");
  const before=f.jobs();
  await assert.rejects(f.action({action:'splitFailed',job}),{code:'memory_stale'});
  assert.deepEqual(f.jobs(),before);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_source_map').get().n,3);
  assert.deepEqual(f.calls,[]);
});

test('A message already claimed elsewhere never enters a smaller retry',async t=>{
  const f=setup(t),{job,ids}=f.batch(4);
  f.remember('Saved by a different operation',{sources:[ids[0]]});
  await f.action({action:'splitFailed',job});
  for(const part of f.jobs())await f.action({action:'retry',job:part.id});
  assert.deepEqual(f.calls.flat().sort(),ids.slice(1).sort());
});

test('An exhausted job remains actionable after a hundred more recent completions',async t=>{
  const f=setup(t),{job}=f.batch(2);
  for(let i=0;i<101;i++)f.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A',?,'auto','done',?)").run('later'+i,Date.now()+i+1);
  const data=await f.action({action:'view',section:'organizer'});
  assert.equal(data.logs.find(l=>l.job===job)?.canSplit,true);
  assert.equal(data.logs.length,100);
  assert.deepEqual(f.calls,[]);
});
