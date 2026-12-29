import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {memoryFixture} from './memory-15-fixture.mjs';

async function reopen(t,seed){
  const f=memoryFixture(t,{account:true,legacyStore:true});
  seed(f);
  await f.writer.shutdown();
  const changes=()=>f.db.prepare('SELECT total_changes() n').get().n;
  const before=changes();
  const writer=new MemoryWriter(f.repo,{},{extract:assert.fail},undefined,true);
  t.after(()=>writer.shutdown());
  let accesses=0;
  Object.defineProperty(writer,'manager',{get(){accesses++;assert.fail('Unexpected account OB access')}});
  t.after(()=>assert.equal(accesses,0));
  const service=new MemoryService(writer);
  const bind=role=>service.bind('owner',randomUUID(),role,Date.now()+300000,1);
  const open=role=>{
    const ref=bind(role);
    return op=>service.handle('owner',ref,op);
  };
  return {db:f.db,writer,service,open,changes,before};
}

test('opening an account projects interrupted jobs and expired drafts without updating storage',async t=>{
  const {db,writer,open,changes,before}=await reopen(t,({db})=>db.exec(`
    INSERT INTO memory_jobs(role_id,id,mode,state,created,candidates) VALUES
      ('A','pending','manual','pending',1,NULL),('A','inflight','manual','dispatched',1,NULL),
      ('A','sense','sense','pending',1,'[{"content":"private draft"}]'),
      ('A','expired','sense','review',1,'[{"content":"private draft"}]');
    INSERT INTO memory_space_jobs VALUES('A','sense','private:A'),('A','expired','private:A')`));
  const action=open('A');
  const {logs}=await action({action:'view',section:'organizer'});
  assert.deepEqual(Object.fromEntries(logs.map(j=>[j.job,j.type])),
    {});
  assert.doesNotMatch(JSON.stringify(logs),/private draft/);
  assert.equal(changes(),before);
  await assert.rejects(action({action:'save',message:'unknown'}),{code:'memory_source_invalid'});
  await assert.rejects(action({action:'approve',job:'expired'}),{code:'memory_legacy_unavailable'});
  await assert.rejects(action({action:'retry',job:'sense'}),{code:'memory_legacy_unavailable'});
  assert.equal(changes(),before);
  await action({action:'settings',value:{...writer.permissions('A').value,read:false}});
  assert.equal(db.prepare("SELECT count(*) n FROM memory_jobs WHERE state='cancelled' AND candidates IS NULL").get().n,2);
  assert.equal(db.prepare("SELECT state FROM memory_jobs WHERE id='pending'").get().state,'pending');
  db.exec("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','fresh','manual','pending',2)");
  const after=changes();
  writer.prepareWrite();
  assert.equal(changes(),after);
});

test('an interrupted account save cannot dispatch again, but the user can explicitly save its source',async t=>{
  const {open,writer,db,changes,before}=await reopen(t,({db,add})=>{
    add('I keep my travel journals.',{id:'travel'});
    db.exec(`INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','previous','manual','pending',1);
      INSERT INTO memory_source_map VALUES('A','previous','travel',1)`);
  });
  const {id}=db.prepare("SELECT id FROM memory_jobs WHERE mode='manual'").get();
  const action=open('A');
  // Direct owner saves remain available, but this old turn is never automatic work.
  assert.equal((await action({action:'view',section:'organizer'})).pending,0);
  await assert.rejects(writer.execute('A',id),{code:'memory_legacy_unavailable'});
  assert.equal(changes(),before);
  await action({action:'save',message:'travel'});
  assert.equal(db.prepare('SELECT state FROM memory_jobs WHERE id=?').get(id).state,'pending');
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,1);
});

test('account summary, settings and library omit stale stages without repairing stored evidence',async t=>{
  const {open,changes,before}=await reopen(t,({db,configure})=>{
    configure({stage:{enabled:true,columns:['Progress'],care:false}});
    db.exec(`INSERT INTO memory_clearance VALUES('A','item','old-digest','native');
      INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','item','auto','done',1);
      INSERT INTO memory_write_records VALUES('A','item','item','item','[]');
      INSERT INTO memory_entities(id,role_id,space,kind,value) VALUES('current','A','private:A','written',
        '{"title":"Example","content":"Example","authorized":true,"domain":"event","importance":6,"version":1,"created":1,"updated":1}');
      INSERT INTO memory_stages VALUES('A','{"active":{"columns":["Old"]},"cursor":{},"failed":1}')`);
  });
  const action=open('A');
  assert.deepEqual((await action({action:'view',summary:true})).summary,{count:1});
  for(const section of ['library','settings',undefined]){
    const view=await action({action:'view',section});
    if(section!=='library'){
      assert.equal(view.stage.rebuild,true);
      assert.equal(view.stage.active,undefined);
    }
  }
  assert.equal(changes(),before);
});

test('account binding requires a current profile and ignores a frozen standalone archive marker',async t=>{
  const {writer,service,open,before,changes}=await reopen(t,({db})=>{
    db.exec(`INSERT INTO profiles VALUES('char','C',2,1,'{}'),('char','D',3,1,'{}');
      UPDATE memory_runtime_registry SET archived=1 WHERE role_id='B'`);
  });
  assert.deepEqual((await open('B')({action:'view'})).items,[]);
  assert.equal(writer.db.prepare("SELECT archived FROM memory_runtime_registry WHERE role_id='B'").get().archived,1);
  assert.throws(()=>open('missing'),{code:'memory_forbidden'});
  await service.rememberSense('A','expired',1,'An expired observation.',()=>false);
  assert.equal(changes(),before);
  const action=open('C');
  await assert.rejects(action({action:'approve',job:randomUUID()}),{code:'memory_job_state'});
  await assert.rejects(action({action:'run'}),{code:'memory_forbidden'});
  assert.equal(changes(),before);
  assert.deepEqual((await action({action:'view',summary:true})).summary,{count:0});
  assert.deepEqual((await action({action:'view'})).items,[]);
  assert.deepEqual(await action({action:'search',query:'travel'}),{items:[]});
  await assert.rejects(action({action:'network',includeItems:true}),{code:'memory_forbidden'});
  await assert.rejects(action({action:'inbox'}),{code:'memory_forbidden'});
  assert.deepEqual(await action({action:'spaceGraph'}),{space:'private:C',nodes:[],edges:[]});
  const {settings,weights}=await action({action:'view',section:'settings'});
  const ranking=await action({action:'rankPreview',query:'travel',weights});
  assert.deepEqual(ranking.hits,[]);
  await action({action:'settings',value:settings});
  assert.equal(changes(),before);
  await action({action:'settings',value:{...settings,read:!settings.read}});
  assert.ok(writer.active('C'));
  assert.equal(writer.active('D'),false);
});
