import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {MemoryScheduler} from '../dist/memory/jobs.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {materials} from '../dist/memory/catalog.js';

for(const mode of ['approve','reject','locked','revoked','cancel','unchanged','under five','disabled']){
  test('Scheduled independent maintenance • '+mode,async t=>{
    const seen=[],stop=new AbortController();
    const f=memoryFixture(t,{account:true,extractor:{extract:assert.fail,async maintain(records,scope){
      scope.check();
      seen.push(records);
      if(mode==='cancel')stop.abort();
      return {merge:mode!=='unchanged'};
    }}});
    f.configure({organize:true,read:true,write:true,retrieve:true,structure:true,organizerAgent:mode!=='disabled'});
    const content='A spare key is stored in the cedar box.';
    for(const title of ['Box','Spare key'])await f.action({action:'writeNote',request:randomUUID(),title,category:4,content,tags:[],folder:''});
    if(mode==='locked')f.db.exec("UPDATE memory_entities SET value=json_set(value,'$.locked',json('true'))");
    if(mode==='under five')f.add('One unrelated message',{hours:0});
    const run=async()=>{
      f.db.exec("INSERT OR REPLACE INTO memory_space_clock VALUES('private:A','A',0)");
      await new MemoryScheduler(f.writer).tick(r=>r==='A',stop.signal);
    };
    const reviews=async()=>(await f.action({action:'toolReviews'})).items;
    await run();
    if(mode==='locked'||mode==='disabled'){
      assert.equal(seen.length,0);
      assert.deepEqual(await reviews(),[]);
      return;
    }
    assert.equal(seen.length,1);
    assert.deepEqual(seen[0].map(r=>r.content),[content,content]);
    assert.equal(materials(f.writer,'A').filter(m=>!m.archived).length,2);
    if(mode==='cancel'||mode==='unchanged'){
      assert.deepEqual(await reviews(),[]);
      await run();
      assert.equal(seen.length,1);
      return;
    }
    const rows=await reviews();
    assert.equal(rows.length,1);
    assert.equal(rows[0].name,'merge_duplicates');
    assert.equal(rows[0].detail.args.content,content);
    const op={action:'toolReview',id:rows[0].id,confirm:true,approve:mode!=='reject'};
    if(mode==='revoked'){
      f.configure({organizerAgent:false});
      await assert.rejects(f.action(op));
      return;
    }
    await f.action(op);
    assert.equal(materials(f.writer,'A').filter(m=>!m.archived).length,mode==='reject'?2:1);
    assert.equal(materials(f.writer,'A').filter(m=>m.archived).length,mode==='reject'?0:2);
    await run();
    const log=(await f.action({action:'view',section:'organizer'})).logs.find(l=>l.job===op.id);
    assert.equal(log.batch.written,mode==='reject'?0:1);
    await run();
    assert.equal(seen.length,1);
    assert.deepEqual(await reviews(),[]);
  });
}

test('Independent checks use the configured organizer, paginate across periods and respect a conversation refusal',async t=>{
  const {MemoryExtractor}=await import('../dist/memory/jobs.js');
  const packets=[];
  const extractor=new MemoryExtractor({snapshot:(_,scene)=>({id:'synthetic',revision:1,model:scene,
    protocol:'openai-compatible',base:'https://mock.example/v1/',key:'synthetic',parameters:{}})},async(_url,request)=>{
    assert.equal(request.beforeSend(),true);
    const body=JSON.parse(request.body);
    packets.push(body);
    return Response.json({choices:[{message:{role:'assistant',content:'{"merge":true}'},finish_reason:'stop'}]});
  });
  const f=memoryFixture(t,{account:true,extractor});
  f.configure({organize:true,organizerAgent:true});
  for(let n=0;n<=20;n++)await f.action({action:'writeNote',request:randomUUID(),title:'Item '+n,
    category:4,content:n%20?'Unrelated item '+n:'A shared address',tags:[],folder:''});
  const due=async()=>{
    f.db.exec("INSERT OR REPLACE INTO memory_space_clock VALUES('private:A','A',0)");
    await new MemoryScheduler(f.writer).tick(r=>r==='A');
  };
  await due();
  assert.equal(packets.length,0);
  const refusal=f.add('Do not search my memories.',{hours:0});
  await due();
  assert.equal(packets.length,0);
  f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(refusal);
  await due();
  assert.equal(packets.length,1);
  assert.equal(packets[0].model,'memory-organize');
  assert.equal(packets[0].max_tokens,128);
  assert.deepEqual(JSON.parse(packets[0].messages.at(-1).content).records.map(r=>r.content),['A shared address','A shared address']);
  assert.equal((await f.action({action:'toolReviews'})).items.length,1);
  await due();
  assert.equal(packets.length,1);
});

test('A temporarily insufficient budget leaves the duplicate pair eligible after the budget recovers',async t=>{
  let calls=0;
  const f=memoryFixture(t,{account:true,extractor:{extract:assert.fail,async maintain(){
    calls++;
    return {merge:true};
  }}});
  f.configure({organize:true,organizerAgent:true,budget:1});
  for(const title of ['Box','Key'])await f.action({action:'writeNote',request:randomUUID(),title,category:4,
    content:'Keep the key inside the cedar box.',tags:[],folder:''});
  const tick=async()=>{
    f.db.exec("INSERT OR REPLACE INTO memory_space_clock VALUES('private:A','A',0)");
    await new MemoryScheduler(f.writer).tick(r=>r==='A');
  };
  await tick();
  assert.equal(calls,0);
  f.configure({budget:8000});
  await tick();
  await tick();
  assert.equal(calls,1);
  assert.equal((await f.action({action:'toolReviews'})).items.length,1);
});

for(const missing of ['none','write','origin','changed']){
  test('Old extracted duplicates retain both sources and require review for a link • '+missing,async t=>{
    const {extractClaim}=await import('./memory-15-fixture.mjs');
    const content='The reading club meets on the terrace.';
    let calls=0,n=0;
    const f=memoryFixture(t,{account:true,extractor:{
      async extract(messages){
        return {main:null,new:[{title:'Club '+(++n),domain:'fact',importance:6,content,sources:[messages[0].id],folder:'Clubs',tags:[]}],
          merge:[],update:[],links:[]};
      },
      async maintain(records,scope){
        scope.check();
        assert.deepEqual(records.map(r=>r.content),[content,content]);
        calls++;
        return {merge:true};
      }
    }});
    f.configure({organize:true,organizerAgent:true});
    for(const text of ['The reading club meets on the terrace.','Our club still meets on the terrace.']){
      f.add(text);
      await extractClaim(f);
    }
    const rows=materials(f.writer,'A');
    assert.equal(rows.length,2);
    assert.ok(rows.every(r=>r.extracted));
    const remove=()=>f.db.prepare('DELETE FROM memory_write_records WHERE bucket=?').run(rows[0].id);
    if(missing==='write')remove();
    if(missing==='origin')f.db.exec('DELETE FROM memory_job_origins');
    f.db.exec("INSERT OR REPLACE INTO memory_space_clock VALUES('private:A','A',0)");
    await new MemoryScheduler(f.writer).tick(r=>r==='A');
    const reviews=(await f.action({action:'toolReviews'})).items;
    if(['write','origin'].includes(missing)){
      assert.equal(calls,0);
      assert.deepEqual(reviews,[]);
      return;
    }
    assert.equal(calls,1);
    assert.equal(reviews[0].name,'link_duplicates');
    const approve=()=>f.action({action:'toolReview',id:reviews[0].id,confirm:true,approve:true});
    if(missing==='changed'){
      remove();
      await assert.rejects(approve());
      assert.equal(f.db.prepare('SELECT count(*) AS n FROM memory_relations').get().n,0);
      return;
    }
    await approve();
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM memory_relations').get().n,1);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM memory_live_receipts').get().n,2);
    assert.equal(materials(f.writer,'A').filter(r=>!r.archived).length,2);
  });
}
