import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import {standardWeights} from '../dist/memory/hybrid.js';
import {memoryFixture} from './memory-15-fixture.mjs';

function routes(f,device){
  const handlers=new Map();
  f.service.register({addHook(){},post(path,...args){handlers.set(path,args.at(-1))}},{authorize:()=>'owner'},device);
  return {
    organize:()=>handlers.get('/api/v1/b2/account-organize')({},{raw:new EventEmitter()}),
    action:(operation,raw)=>handlers.get('/api/v1/business/memory/action')({body:{ref:f.ref,operation}},{raw})
  };
}

for(const op of [{action:'view',section:'library'},{action:'search',query:'tea'},{action:'network'}]){
  test(`A disconnected ${op.action} skips queued OB work`,async t=>{
    const raw=new EventEmitter(),f=memoryFixture(t);
    let calls=0;
    f.writer.manager.run=async(role,job,run)=>{
      raw.emit('close');
      return run({async list(){calls++;return []},async search(){calls++;return []}});
    };
    await assert.rejects(routes(f,{}).action(op,raw),{name:'AbortError'});
    assert.equal(calls,0);
  });
}

for(const when of ['lookup','model','retry'])for(const gate of ['account','role']){
  test(`Account organization rechecks the ${gate} grant during ${when}`,async t=>{
    let active=true,calls=0;
    const f=memoryFixture(t,{extractor:{async extract(messages){
      calls++;
      if(when==='model')active=false;
      return [{title:'Tea',content:'I prefer tea',domain:'fact',importance:5,sources:[messages[0].id]}];
    }}});
    const {organize}=routes(f,{ready:()=>gate!=='account'||active,allowed:r=>r==='A'&&(gate!=='role'||active)});
    f.configure({organize:true,interval:1,write:true,review:false,retry:true});
    f.add('I prefer tea',{hours:0});
    if(when==='retry'){
      const job=f.writer.enqueue('A');
      f.db.prepare("UPDATE memory_jobs SET state='failed' WHERE id=?").run(job);
    }
    const run=f.writer.manager.run;
    f.writer.manager.run=(role,id,work)=>run(role,id,ob=>work({...ob,async health(){
      if(when!=='model')active=false;
    }}));
    await organize();
    assert.equal(calls,when==='model'?1:0);
    assert.deepEqual(f.records.A,[]);
    assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
  });
}

for(const change of ['disconnect','revoked','rebound','disabled']){
  test(`A queued basic recall sends no query to OB after ${change}`,async t=>{
    const f=memoryFixture(t);
    const controller=new AbortController(),text='Tea preferences',message=f.add(text);
    const queries=[];
    f.writer.manager.run=async(role,job,work)=>{
      if(change==='disconnect')controller.abort();
      if(change==='revoked')f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(message);
      if(change==='rebound')f.service.bind('owner',f.ref.channel,'B',Date.now()+60000,2);
      if(change==='disabled')f.configure({read:false});
      return work({async search(query,mode,check){
        check?.();
        queries.push(query);
        return [];
      }});
    };
    const context={messages:[{role:'user',content:text}],tokens:{memory:0}};
    const recall=f.service.recall('owner',{...f.ref,message},message,randomUUID(),text,context,controller.signal);
    if(change==='disabled')await recall;
    else await assert.rejects(recall);
    assert.deepEqual(queries,[]);
    assert.equal(context.tokens.memory,0);
  });
}

for(const action of ['rankPreview','indexBatch']){
  test(`A disconnected ${action} stops local inference and does not publish late vectors`,async t=>{
    const raw=new EventEmitter(),signals=[];
    const f=memoryFixture(t,{encoder:{version:'synthetic',dimensions:2,async encode(texts,signal){
      signals.push(signal);
      raw.emit('close');
      return texts.map(()=>new Float32Array([1,0]));
    }}});
    const row=f.remember('A tea ceremony');
    const op=action==='rankPreview'?{action,query:'tea ceremony',weights:standardWeights}:{action,restart:false};
    await assert.rejects(routes(f,{}).action(op,raw),{name:'AbortError'});
    assert.equal(signals.length,1);
    assert.equal(signals[0].aborted,true);
    assert.equal(f.service.index.status('A',[row]).ready,0);
  });
}

test('A role without automatic scheduling can still organize manually with its own authority',async t=>{
  let calls=0;
  const f=memoryFixture(t,{extractor:{async extract(){calls++;return []}}});
  f.configure({organize:true,interval:1,write:true,review:false});
  f.add('I prefer tea',{hours:0});
  const api=routes(f,{ready:()=>true,allowed:()=>false});
  await api.organize();
  assert.equal(calls,0);
  await api.action({action:'run'},new EventEmitter());
  assert.equal(calls,1);
});

test('Wake uses only its bound idle source and verified records and rechecks withdrawal after reading',async t=>{
  const f=memoryFixture(t);
  const id=f.add('cedar'),original=f.add('My favorite tree');
  f.remember('cedar tree',{sources:[original]});
  f.remember('cedar elsewhere',{role:'B'});
  f.remember('cedar garden',{archived:true});
  f.remember('cedar trail',{hidden:true});
  const wake=()=>f.service.wakeRecall('A',id,'idle context',AbortSignal.timeout(1000),()=>true);
  const result=await wake();
  assert.equal(result.valid(),true);
  assert.match(JSON.stringify(result.value),/cedar tree/);
  assert.doesNotMatch(JSON.stringify(result.value),/elsewhere|garden|trail/);
  f.db.prepare('UPDATE messages SET revision=2 WHERE id=?').run(original);
  assert.equal(result.valid(),false);
  f.configure({read:false});
  assert.equal(await wake(),undefined);
});

for(const name of ['anchor_character_memory','forget_character_memory']){
  test(`Withdrawing a source during ${name} readback invalidates the pending continuation`,async t=>{
    const f=memoryFixture(t);
    f.configure({organize:true,write:true,review:false});
    const original=f.add('My favorite tree');
    f.remember('The cedar is my favorite',{sources:[original]});
    const turn=await f.recall('cedar',{tools:true});
    const ref=turn.text.match(/"ref":"([^"]+)"/)?.[1];
    assert.ok(ref);
    const run=f.writer.manager.run;
    f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,
      async anchor(id,value,dispatch){
        dispatch();
        f.records.A.find(r=>r.id===id).anchor=value;
      },
      async get(id){
        f.db.prepare('UPDATE messages SET revision=2 WHERE id=?').run(original);
        return ob.get(id);
      }
    }));
    const args=name==='anchor_character_memory'?{ref,anchored:true}:{ref};
    await assert.rejects(turn.tool.use({name,arguments:args,callId:'flag'},AbortSignal.timeout(1000)),{code:'memory_stale'});
    assert.throws(turn.verify,{code:'memory_stale'});
  });
}
