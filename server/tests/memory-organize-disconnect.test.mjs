import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {memoryFixture} from './memory-15-fixture.mjs';

function manualRequest(f){
  let handle;
  f.service.register({
    addHook(){},
    post(path,options,handler){if(path==='/api/v1/business/memory/action')handle=handler}
  },{authorize:()=>'owner'},{});
  return (operation,raw=new EventEmitter())=>handle({body:{ref:f.ref,operation}},{raw});
}

for(const action of ['run','summarize','startHistory']){
  test(`A disconnected ${action} does not spend a model attempt during lookup`,async t=>{
    let calls=0;
    const f=memoryFixture(t,{extractor:{
      async extract(){calls++;return []},
      async summarize(){calls++;return {sections:[],events:[]}}
    }});
    f.configure({organize:true,retrieve:true,write:true,review:false,stage:{enabled:true,care:true,columns:['Mood']}});
    f.remember('Prior plans');
    f.add('I have an interview next week.',{extra:{createdAt:Date.parse('2026-03-08T12:00:00Z')}});
    const operation={action};
    if(action==='startHistory'){
      const range={from:'2026-03-08',through:'2026-03-08',startOffset:0,endOffset:0};
      const {preview}=await f.action({action:'previewHistory',range});
      Object.assign(operation,{range,preview,confirm:true});
    }
    const raw=new EventEmitter(),request=manualRequest(f);
    const run=f.writer.manager.run;
    f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({
      ...ob,
      async health(){raw.emit('close')},
      async list(){raw.emit('close');return ob.list()}
    }));
    await assert.rejects(request(operation,raw),{name:'AbortError'});
    assert.equal(calls,0);
    f.writer.manager.run=run;
    if(action==='summarize')await request(operation);
    else{
      const job=f.db.prepare("SELECT id,state,attempts,retry_at FROM memory_jobs WHERE state!='done'").get();
      assert.equal(job.state,action==='run'?'pending':'ready');
      assert.equal(job.attempts,0);
      assert.equal(job.retry_at,0);
      if(action==='startHistory'){
        const [batch]=(await f.action({action:'view'})).rebuilds;
        await request({action:'resumeHistory',batch:batch.id,step:batch.next});
      }else await f.writer.execute('A',job.id);
    }
    assert.equal(calls,1);
  });
}

test('A disconnected retry cancels the model and discards a late response',async t=>{
  const raw=new EventEmitter();
  let signal;
  const f=memoryFixture(t,{extractor:{async extract(messages,scope){
    signal=scope.signal;
    raw.emit('close');
    return [{title:'Plan',content:'Interview next week',importance:6,domain:'event',sources:[messages[0].id]}];
  }}});
  f.configure({organize:true,write:true,review:false});
  f.add('Interview next week');
  const job=f.writer.enqueue('A');
  f.db.prepare("UPDATE memory_jobs SET state='failed' WHERE id=?").run(job);
  await assert.rejects(manualRequest(f)({action:'retry',job},raw),{name:'AbortError'});
  assert.equal(signal?.aborted,true);
  assert.deepEqual(f.records.A,[]);
});

test('A verbatim save retry still completes without a model after disconnect',async t=>{
  const raw=new EventEmitter(),f=memoryFixture(t);
  const job=f.writer.enqueue('A',f.add('Saved verbatim'));
  f.db.prepare("UPDATE memory_jobs SET state='failed' WHERE id=?").run(job);
  const run=f.writer.manager.run;
  f.writer.manager.run=(role,id,work)=>run(role,id,ob=>work({...ob,async health(){raw.emit('close')}}));
  await manualRequest(f)({action:'retry',job},raw);
  assert.deepEqual(f.records.A.map(r=>r.content),['Saved verbatim']);
});

for(const scene of ['extract','summarize']){
  test(`Account disconnect during memory lookup stops ${scene} until the next request`,async t=>{
    const calls=[];
    const f=memoryFixture(t,{extractor:{
      async extract(){calls.push('extract');return []},
      async summarize(){calls.push('summarize');return {sections:[],events:[]}}
    }});
    const summary=scene==='summarize';
    f.configure({organize:true,retrieve:true,write:true,review:false,interval:1,
      stage:{enabled:summary,care:true,columns:['Mood']}});
    f.remember('The interview is next week.');
    for(let i=0;i<(summary?16:1);i++)f.add('Interview update '+i,{hours:0});

    let organize;
    f.service.register({
      addHook(){},
      post(path,handler){if(path==='/api/v1/b2/account-organize')organize=handler}
    },{authorize(){}},{ready:()=>true,allowed:role=>role==='A'});
    const raw=new EventEmitter();
    const run=f.writer.manager.run;
    f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,async list(){
      raw.emit('close');
      return ob.list();
    }}));
    await organize({},{raw});
    assert.deepEqual(calls,[]);
    if(!summary){
      const job=f.db.prepare("SELECT attempts,retry_at FROM memory_jobs WHERE state='pending'").get();
      assert.equal(job.attempts,0);
      assert.equal(job.retry_at,0);
    }

    f.writer.manager.run=run;
    await organize({},{raw:new EventEmitter()});
    assert.deepEqual(calls,[scene]);
  });
}
