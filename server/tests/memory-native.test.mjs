import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture,extractClaim} from './memory-15-fixture.mjs';
import {materials,saveMaterial} from '../dist/memory/catalog.js';
import {factRows,detailsFor,persistProposal} from '../dist/memory/facts.js';

function setup(t,produce){
  const f=memoryFixture(t,{account:true,legacyStore:true,extractor:{async extract(messages,scope){
    scope.check();
    return produce(messages,scope);
  }}});
  f.configure({organize:true,read:true,retrieve:true,structure:true,write:true,review:false});
  const live=()=>materials(f.writer,'A').filter(m=>m.authorized&&!m.archived&&!m.hidden);
  const seed=async(content,identity)=>{
    const message=f.add(content);
    const {id}=await f.writer.rememberFromChat('A',message,message,{title:'Cedar',content,domain:'event'},()=>{});
    const stored=live().find(m=>m.id===id);
    assert.ok(stored);
    if(identity)saveMaterial(f.writer,'A',{...stored,identity});
    return live().find(m=>m.id===id);
  };
  return {...f,live,seed,
    revoke:id=>f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id=?").run(id)};
}
const entry=(m,extra={})=>({title:'Cedar',content:'Cedar train departure moved to Sunday',domain:'event',importance:6,sources:[m.id],...extra});
test('A newly committed account entity survives chat edits and withdrawal, but not hiding or revoking library access',async t=>{
  const f=setup(t,([m])=>[entry(m)]);
  const id=f.add('Cedar train is now on Sunday');
  await extractClaim(f);
  assert.equal(f.live().length,1);
  f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text','new line') WHERE id=?").run(id);
  assert.equal(f.live().length,1);
  f.revoke(id);
  assert.equal(f.live().length,1);
  assert.deepEqual((await f.action({action:'view',section:'library'})).items[0].sourceIds??[],[]);
  assert.match((await f.recall('Cedar train')).text,/Sunday/);
  f.configure({read:false});
  assert.doesNotMatch((await f.recall('Cedar train')).text,/Sunday/);
  f.configure({read:true});
  const [stored]=f.live();
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.hidden',json('true')) WHERE id=?").run(stored.id);
  assert.doesNotMatch((await f.recall('Cedar train')).text,/Sunday/);
  assert.equal(f.records.A.length,0);
  assert.equal(f.live().length,0);
});
test('A selected batch only becomes independent after explicit review',async t=>{
  const f=setup(t,([m])=>[entry(m)]);
  const selection=Array.from({length:5},(_,i)=>({id:f.add('Cedar train note '+i),revision:1}));
  await f.action({action:'spaceQueue',space:'private:A',selection});
  const review=(await f.action({action:'spaceCheck',space:'private:A'})).logs.find(l=>l.type==='review');
  assert.ok(review);
  assert.equal(f.live().length,0);
  await f.action({action:'approve',job:review.job});
  for(const row of selection)f.revoke(row.id);
  assert.equal(f.records.A.length,0);
  assert.equal(f.live().length,1);
});
test('A revoked pending proposal and a manually saved quote never acquire independent status',async t=>{
  const f=setup(t,([m])=>[entry(m)]);
  const quote=f.add('Quoted phrase');
  await f.action({action:'save',message:quote});
  f.revoke(quote);
  assert.equal(factRows(f.writer,'A',f.records.A).length,0);
  assert.equal(f.live().length,0);
  f.configure({review:true});
  const id=f.add('Cedar train is now on Sunday');
  const task=await extractClaim(f);
  const review=task.logs.find(l=>l.type==='review');
  assert.ok(review);
  f.revoke(id);
  await assert.rejects(f.action({action:'approve',job:review.job}));
  assert.equal(f.live().length,0);
});
test('Account updates bind a prior alias, require approval and retain the earlier version',async t=>{
  const f=setup(t,([m],scope)=>{
    assert.equal(scope.native,true);
    assert.deepEqual(scope.related[0].details.aliases,['Pine']);
    return [entry(m,{update:scope.related[0].reference})];
  });
  const old=await f.seed('Cedar train schedule for Monday',{entity:'Cedar',aliases:['Pine']});
  f.add('Pine train schedule changed to Sunday');
  const review=(await extractClaim(f)).logs.find(l=>l.type==='review');
  assert.equal(review.review[0].update,old.id);
  assert.equal(f.live()[0].id,old.id);
  await f.action({action:'approve',job:review.job});
  assert.equal(f.live().length,1);
  assert.match(f.live()[0].content,/Sunday/);
  assert.deepEqual(f.live()[0].identity,{entity:'Cedar',aliases:['Pine']});
  assert.equal(materials(f.writer,'A').length,2);
  assert.ok(materials(f.writer,'A').find(m=>m.id===old.id).archived);
  assert.equal(f.records.A.length,0);
});
test('Unlisted merge references cannot change the library',async t=>{
  const f=setup(t,([m])=>[entry(m,{merge:['prior1','prior2']})]);
  await f.seed('Cedar train schedule');
  f.add('Cedar train schedule changed to Sunday');
  await assert.rejects(extractClaim(f),/memory_stale/);
  assert.equal(f.live().length,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_edges').get().n,0);
});
for(const action of ['approve','reject','changed','locked'])test('Multi-record entity merge with checked references: '+action,async t=>{
  const f=setup(t,([m],scope)=>{
    assert.equal(scope.related.length,2);
    return [entry(m,{merge:scope.related.map(r=>r.reference),details:{entity:'Cedar'}})];
  });
  const first=await f.seed('Cedar train departure time');
  const second=await f.seed('Cedar train schedule');
  f.add('Cedar train departure time and schedule moved to Sunday');
  const response=await extractClaim(f);
  const review=response.logs.find(l=>l.type==='review');
  assert.ok(review);
  assert.equal(f.live().length,2);
  if(action==='changed')saveMaterial(f.writer,'A',{...first,content:'Different record',version:first.version+1});
  if(action==='locked')saveMaterial(f.writer,'A',{...second,authorized:false,version:second.version+1});
  const apply=()=>f.action({action:action==='reject'?'reject':'approve',job:review.job});
  if(['locked','changed'].includes(action)){
    await assert.rejects(apply);
    assert.equal(materials(f.writer,'A').length,2);
    assert.equal(f.records.A.length,0);
    return;
  }
  await apply();
  assert.equal(f.live().length,action==='approve'?1:2);
  if(action==='approve'){
    assert.match(f.live()[0].content,/Sunday/);
    assert.equal(f.live()[0].identity.entity,'Cedar');
    assert.deepEqual(materials(f.writer,'A').filter(m=>m.archived).map(m=>m.id).sort(),[first.id,second.id].sort());
    assert.equal(f.records.A.length,0);
  }
});

for(const mode of ['update','merge','locked','changed'])test('Saved private OB proposal remains bound to its original records: '+mode,async t=>{
  const f=setup(t,assert.fail);
  const first=f.remember('Cedar train departure time');
  const second=f.remember('Cedar train schedule');
  // Reconstruct the pre-upgrade SQLite metadata without asking the account
  // service to access a vault. Both original records have native receipts.
  f.db.prepare('INSERT INTO memory_facts VALUES(?,?,?,?,?,?)').run('A',first.id,f.writer.digest('A',first),
    JSON.stringify({entity:'Cedar',aliases:['Pine']}),'user',Date.now());
  const id=f.add('Cedar train departure time and schedule moved to Sunday');
  const job=f.writer.enqueue('A',undefined,undefined,{selected:false,rows:[{id,revision:1}]});
  // Pre-space jobs did not carry any destination or origin proof.
  f.db.prepare('DELETE FROM memory_job_origins WHERE job=?').run(job);
  f.db.prepare('DELETE FROM memory_space_jobs WHERE job=?').run(job);
  const digest=row=>f.writer.digest('A',row);
  const item=entry({id},mode==='update'?{link:{type:'conflict',target:first.id},targetDigest:digest(first)}:
    {merge:[first.id,second.id],mergeDigests:[digest(first),digest(second)],details:{entity:'Cedar'}});
  f.db.prepare("UPDATE memory_jobs SET state='review', candidates=? WHERE id=?").run(JSON.stringify([item]),job);
  if(mode==='locked')f.db.prepare("INSERT INTO memory_catalog(role_id,bucket,folder,tags,locked) VALUES('A',?,'','[]',1)").run(second.id);
  if(mode==='changed'){
    first.content='Different record';
    assert.throws(()=>f.writer.recordDecision('A',first,'native'),{code:'memory_forbidden'});
    f.db.prepare("UPDATE memory_clearance SET digest=? WHERE role_id='A' AND bucket=?").run(digest(first),first.id);
    assert.notEqual(digest(first),item.mergeDigests[0]);
  }
  const tables=['memory_jobs','memory_source_map','memory_write_records','memory_facts','memory_catalog',
    'memory_edges','memory_clearance','memory_intents','memory_versions','memory_entities','memory_space_jobs'];
  const snapshot=()=>tables.map(name=>f.db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
  const before=snapshot(),records=structuredClone(f.records.A);
  const view=await f.action({action:'view',section:'organizer'});
  assert.equal(view.logs.some(l=>l.job===job),false);
  assert.doesNotMatch(JSON.stringify(view),/departure moved|Pine|Different record/);
  const apply=()=>f.action({action:'approve',job});
  await assert.rejects(apply,{status:409,code:'memory_legacy_unavailable'});
  await assert.rejects(f.writer.execute('A',job,true,()=>{}),/memory_stale|memory_legacy_unavailable/);
  assert.deepEqual(snapshot(),before);
  assert.deepEqual(f.records.A,records);
  assert.equal(f.records.A.length,2);
  assert.equal(materials(f.writer,'A').length,0);
});

// Standalone retains the original persistence contract for verified targets.
// This exercises the actual metadata transaction, independent of account routing.
for(const mode of ['update','merge'])test('Standalone approved legacy metadata keeps original identity and edges: '+mode,async t=>{
  const f=memoryFixture(t);
  const first=f.remember('Cedar train departure time'),second=f.remember('Cedar train schedule');
  const details={entity:'Cedar',aliases:['Pine']};
  await f.action({action:'describe',bucket:first.id,details});
  const digest=row=>f.writer.digest('A',row);
  const item=entry({id:f.add('Cedar train departure time and schedule moved to Sunday')},mode==='update'?
    {link:{type:'conflict',target:first.id},targetDigest:digest(first),details:detailsFor(f.writer,'A',[first]).get(first.id)}:
    {merge:[first.id,second.id],mergeDigests:[digest(first),digest(second)],details:{entity:'Cedar'}});
  const bucket=f.remember(item.content,{sources:item.sources});
  f.repo.transaction(()=>persistProposal(f.writer,'A',bucket,item,bucket.id,first,new Map([[first.id,first],[second.id,second]])));
  const live=factRows(f.writer,'A',f.records.A);
  assert.equal(live.length,mode==='update'?2:1);
  const saved=live.find(r=>r.content===item.content);
  assert.equal(detailsFor(f.writer,'A',live).get(saved.id).entity,'Cedar');
  if(mode==='update')assert.deepEqual(detailsFor(f.writer,'A',live).get(saved.id).aliases,['Pine']);
  else assert.equal(f.db.prepare("SELECT count(*) n FROM memory_edges WHERE type='duplicate'").get().n,2);
  assert.equal(f.records.A.length,3);
  assert.equal(materials(f.writer,'A').length,0);
});
