import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {memoryFixture} from './memory-15-fixture.mjs';

for(const trigger of ['settings','claim'])test('account restart keeps fresh sense bodies until expiry on '+trigger,async t=>{
  const f=memoryFixture(t,{account:true,legacyStore:true}),{db}=f;
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const body='[{"content":"PRIVATE_MARKER"}]';
  for(const [role,id,state,age] of [['A','local','pending',1],['B','other','pending',1],['A','elsewhere','pending',1],
    ['A','old','review',86400000],['B','accepted','done',90000000],['A','review','review',1]]){
    db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created,candidates) VALUES(?,?,'sense',?,?,?)").run(role,id,state,now-age,body);
  }
  db.exec("INSERT INTO memory_space_jobs VALUES('A','elsewhere','other-space')");
  const rows=()=>db.prepare('SELECT id,state,candidates FROM memory_jobs ORDER BY id').all();
  const before=rows();
  await f.writer.shutdown();
  const writer=new MemoryWriter(f.repo,undefined,{extract:assert.fail},undefined,true);
  t.after(()=>writer.shutdown());
  const service=new MemoryService(writer);
  const ref=service.bind('owner',randomUUID(),'A',now+300000,1);
  const action=op=>service.handle('owner',ref,op);
  const value=writer.permissions('A').value;
  await assert.rejects(writer.execute('A','local'),{code:'memory_legacy_unavailable'});
  await assert.rejects(writer.execute('B','other'),{code:'memory_legacy_unavailable'});
  assert.doesNotMatch(JSON.stringify(await action({action:'view',section:'organizer'})),/PRIVATE_MARKER/);
  await action({action:'settings',value});
  assert.deepEqual(rows(),before);
  if(trigger==='claim')writer.claimSpace('A',false);
  else await action({action:'settings',value:{...value,read:false}});
  for(const {id,state,candidates} of rows()){
    assert.equal(state,id==='old'?'cancelled':before.find(r=>r.id===id).state,id);
    assert.equal(candidates,id==='old'?null:body,id);
  }
  assert.doesNotMatch(JSON.stringify(await action({action:'view',section:'organizer'})),/PRIVATE_MARKER/);
  for(const job of ['local','review'])for(const op of ['approve','retry','reject','splitFailed'])
    await assert.rejects(action({action:op,job}),{code:'memory_legacy_unavailable'});
  Date.now.mock.mockImplementation(()=>now+86399999);
  writer.pruneSense();
  assert.deepEqual(rows().filter(r=>r.candidates).map(r=>r.id),['accepted']);
});

test('account catalog never queries legacy metadata even for a matching id',async t=>{
  const f=memoryFixture(t,{account:true,legacyStore:true});
  f.configure({read:true,retrieve:true,write:true,structure:true});
  const request=randomUUID(),id='material-'+request;
  await f.action({action:'writeNote',title:'Cedar',content:'Cedar station',category:1,folder:'Travel',tags:[],request});
  f.db.prepare('INSERT INTO memory_catalog VALUES(?,?,?,?,?)').run('A',id,'OB_MARKER','["OB_MARKER"]',1);
  f.db.prepare('INSERT INTO memory_materials VALUES(?,?,?,?)').run('A',id,'written',JSON.stringify({title:'Cedar',content:'OB_MARKER',authorized:true}));
  const prepare=f.db.prepare.bind(f.db);
  t.mock.method(f.db,'prepare',sql=>{
    assert.doesNotMatch(sql,/FROM\s+memory_catalog\b/i);
    return prepare(sql);
  });
  for(const op of [{action:'view'},{action:'search',query:'Cedar'},{action:'spaceGraph'},{action:'exportMemories'}]){
    const data=JSON.stringify(await f.action(op));
    assert.doesNotMatch(data,/OB_MARKER/);
    assert.match(data,/Cedar/);
  }
});

test('unbound legacy receipt cannot authorize a withdrawn account quote',async t=>{
  const f=memoryFixture(t,{account:true,legacyStore:true});
  f.configure({read:true,retrieve:true,write:true,structure:true});
  const message=f.add('Cedar private quote');
  await f.action({action:'save',message});
  const {bucket}=f.db.prepare('SELECT bucket FROM memory_write_records').get();
  f.add('Unrelated source',{id:'other'});
  f.db.exec(`INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','legacy','manual','done',1);
    INSERT INTO memory_source_map VALUES('A','legacy','other',1)`);
  f.db.prepare("INSERT INTO memory_write_records VALUES('A','legacy','old',?,?)").run(bucket,'["other"]');
  f.db.prepare("UPDATE messages SET deleted=1 WHERE id=?").run(message);
  assert.deepEqual((await f.action({action:'search',query:'Cedar'})).items,[]);
  assert.doesNotMatch(JSON.stringify(await f.action({action:'exportMemories'})),/Cedar/);
});

test('account recall checks the current space without standalone discovery queries',async t=>{
  const f=memoryFixture(t,{account:true,legacyStore:true});
  f.configure({read:true,retrieve:true,write:true,structure:true});
  const prepare=f.db.prepare.bind(f.db),reads=[];
  t.mock.method(f.db,'prepare',sql=>{
    if(/FROM\s+memory_catalog\b|^SELECT 1 FROM memory_live_receipts WHERE role_id=\? LIMIT 1/i.test(sql))reads.push(sql);
    return prepare(sql);
  });
  await f.recall('What do you remember about Cedar station?',{tools:true});
  assert.deepEqual(reads,[]);
});

test('a legacy receipt cannot attach a source or timestamp to a matching space note',async t=>{
  const f=memoryFixture(t,{account:true,legacyStore:true});
  f.configure({read:true,retrieve:true,write:true,structure:true});
  const request=randomUUID(),id='material-'+request;
  await f.action({action:'writeNote',title:'Cedar',content:'Cedar station',category:1,folder:'Travel',tags:[],request});
  f.add('Unrelated source',{id:'old-source'});
  f.db.exec(`INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','legacy','auto','done',123);
    INSERT INTO memory_source_map VALUES('A','legacy','old-source',1)`);
  f.db.prepare("INSERT INTO memory_write_records VALUES('A','legacy','old',?,?)").run(id,'["old-source"]');
  const item=(await f.action({action:'view',section:'library'})).items[0];
  assert.deepEqual(item.sourceIds,[]);
  assert.equal(item.autoOrganizedAt,undefined);
});

test('account foreground receipts carry the space used by library source and time projections',async t=>{
  const f=memoryFixture(t,{account:true,legacyStore:true});
  f.configure({read:true,retrieve:true,write:true,structure:true,organize:true,review:false});
  const id=f.add('I am taking the Cedar train on Friday.');
  const saved=await f.writer.rememberFromChat('A',id,id,{title:'Cedar',domain:'event',content:'Cedar train on Friday'},()=>{});
  assert.equal(saved.status,'saved');
  const item=(await f.action({action:'view',section:'library'})).items[0];
  assert.deepEqual(item.sourceIds,[id]);
  assert.ok(item.autoOrganizedAt>0);
  assert.equal(f.db.prepare('SELECT space FROM memory_space_jobs').get()?.space,'private:A');
});
