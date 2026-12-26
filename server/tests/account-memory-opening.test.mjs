import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import vm from 'node:vm';
import {accountClient} from '../dist/core/account-page.js';
import {MemoryWriter,MemoryScheduler} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {memoryFixture} from './memory-15-fixture.mjs';

test('an account without a live device hook never falls back to the hosted scheduler',async t=>{
  const f=memoryFixture(t);
  const writer=new MemoryWriter(f.repo,{},{extract:assert.fail},undefined,true);
  const tick=t.mock.method(MemoryScheduler.prototype,'tick',()=>{});
  t.mock.timers.enable({apis:['setInterval']});
  let close;
  new MemoryService(writer).register({
    post(){},addHook(name,fn){if(name==='onClose')close=fn}
  },{authorize:()=>true});
  t.after(close);
  t.mock.timers.tick(30000);
  assert.equal(tick.mock.callCount(),0);
});

function setup(t){
  const calls=[];
  const f=memoryFixture(t,{extractor:{
    async extract(){calls.push('extract');return []},
    async summarize(){calls.push('stage');return {sections:[],events:[]}}
  }});
  let run;
  f.service.register({addHook(){},post(path,handler){
    if(path==='/api/v1/b2/account-organize')run=handler;
  }},{authorize:()=>true},{ready:()=>true,allowed:role=>role==='A'});
  const open=()=>({openedAt:Date.now(),after:f.service.pageCursor()});
  const tick=body=>run({body},{raw:new EventEmitter()});
  const changes=()=>f.db.prepare('SELECT total_changes() n').get().n;
  f.configure({organize:true,interval:1,write:true,review:false,retry:true});
  return {...f,calls,open,tick,changes};
}

test('only an account page with a server memory cursor can schedule an automatic request',async()=>{
  const sent=[];
  for(const dataset of [{},{openedAt:'123'},{openedAt:'123',memoryAfter:'0'}]){
    let poll;
    const window={addEventListener(){},fetch(){},SnowPhoneModelClient:{
      memoryEnabled:true,modelSettings:(path,{body})=>sent.push([path,JSON.stringify(body)])
    }};
    vm.runInNewContext(accountClient,{window,AbortController,AbortSignal,navigator:{onLine:true},
      localStorage:{getItem:()=>JSON.stringify({active:['mock'],mock:{id:'mock'}})},
      document:{querySelector:()=>({content:'synthetic',dataset}),addEventListener(){}},
      setInterval(){},setTimeout(fn,ms){if(ms===8000)poll=fn}});
    await poll();
  }
  assert.deepEqual(sent,[['/account-organize','{"openedAt":123,"after":0}']]);
});

for(const kind of ['pending','overdue','retry','future','stage']){
  test('a page opening cannot start prior memory work for '+kind,async t=>{
    const f=setup(t);
    if(kind==='stage')f.configure({stage:{enabled:true,columns:['Plans'],care:true}});
    f.add('I have a trip next week.',{hours:kind==='future'?-2:kind==='stage'?26:1});
    if(kind==='pending'||kind==='retry'){
      const id=f.writer.enqueue('A');
      if(kind==='retry')f.db.prepare("UPDATE memory_jobs SET state='failed',retry_at=? WHERE id=?").run(Date.now()-1,id);
    }
    const page=f.open(),before=f.changes();
    await f.tick(page);
    await f.tick(f.open());
    assert.deepEqual(f.calls,[]);
    assert.equal(f.changes(),before);
    f.add('A different role has a new message.',{role:'B',hours:0});
    const after=f.changes();
    await f.tick(page);
    assert.equal(f.changes(),after);
    assert.deepEqual(f.calls,[]);
    if(kind==='overdue'||kind==='future'){
      f.add('We are leaving on Tuesday.',{hours:0});
      await f.tick(page);
      assert.deepEqual(f.calls,['extract']);
    }
  });
}

for(const kind of ['blank','media','private','promoted','processed','stage']){
  test('an ineligible new message cannot release prior memory work: '+kind,async t=>{
    const f=setup(t);
    if(kind==='stage')f.configure({stage:{enabled:true,columns:['Plans'],care:true}});
    const old=f.add('I have a trip next week.',{hours:kind==='stage'?26:1});
    const page=f.open();
    const fresh=f.add(kind==='blank'?'   ':kind==='private'?'Keep this private. I am changing jobs.':'Photograph',{
      hours:0,extra:kind==='media'||kind==='stage'?{kind:'image'}:{}
    });
    if(kind==='promoted'){
      f.db.exec('CREATE TABLE account_message_origins(role_id TEXT,message_id TEXT,attempt_id TEXT)');
      f.db.prepare("INSERT INTO account_message_origins VALUES('A',?,NULL)").run(fresh);
    }
    if(kind==='processed')f.remember('A photograph',{sources:[fresh]});
    assert.deepEqual(f.writer.pending('A').map(row=>row.id),[old]);
    const before=f.changes();
    await f.tick(page);
    await f.tick(page);
    assert.deepEqual(f.calls,[]);
    assert.equal(f.changes(),before);
  });
}

test('an eligible new message can trigger organization beyond the first pending batch',async t=>{
  const f=setup(t);
  for(let i=0;i<41;i++)f.add('Old trip '+i,{hours:1});
  const page=f.open();
  f.add('We will go by train.',{hours:0,extra:{kind:'voiceMessage'}});
  await f.tick(page);
  assert.deepEqual(f.calls,['extract']);
});

test('idle and retry deadlines crossed while a page is open still run once',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=setup(t);
  f.configure({interval:5,idle:1});
  f.add('We need train tickets.',{hours:0});
  const page=f.open();
  await f.tick(page);
  assert.deepEqual(f.calls,[]);
  t.mock.timers.tick(180000);
  await f.tick(page);
  assert.deepEqual(f.calls,['extract']);
  f.add('We are travelling tomorrow.',{hours:0});
  const id=f.writer.enqueue('A');
  f.db.prepare("UPDATE memory_jobs SET state='failed',retry_at=? WHERE id=?").run(Date.now()+1000,id);
  const second=f.open();
  await f.tick(second);
  t.mock.timers.tick(1001);
  await f.tick(second);
  await f.tick(page);
  assert.deepEqual(f.calls,['extract','extract']);
});
