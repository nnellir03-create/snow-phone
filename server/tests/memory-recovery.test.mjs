import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import snapshot from '../../storage/snapshot.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate} from '../dist/business/migration-audit.js';
import {backupLibrary,verifyLibraryBackup} from '../dist/business/library-backup.js';
import {recoverGeneration,replayFrozen} from '../dist/business/recovery.js';
import {clearInteractions} from '../dist/core/clear-interactions.js';
import {maintainEvidence,memorySchema,memoryTables} from '../dist/memory/schema.js';

const file='snow-phone-business.sqlite3';
test('Old business backup gains memory tables on replay, then a single role can be cleared without changing the original',async t=>{
  const root=await mkdtemp(join(tmpdir(),'memory-upgrade-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const replica=join(root,'mirror'),history=join(root,'history.sqlite3'),base=join(root,'base'),target=join(root,'copy');
  const repo=new ProfileRepository(join(root,file),join(root,'media'),{generation:randomUUID(),path:history,initialize:true});
  repo.library.files.mirrorTo(replica);
  const state={user:{name:'Synthetic'},roles:[{id:'a'},{id:'b'}],notes:[],
    wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
  const data=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  let end;
  try{
    await importCandidate(repo,data,()=>{});
    await backupLibrary(repo,base);
    // The user may edit the conversation before enabling a memory service.
    const save=command=>repo.conversations.saveMessages('a',randomUUID(),command);
    const source={id:'edited-source',revision:1},turnId=randomUUID();
    save({action:'append',messages:[{id:source.id,profile:{author:'user',text:'Do not record this.',turnId}}]});
    save({action:'append',source,messages:[{id:'original-reply',
      profile:{author:'char',text:'A synthetic echo',turnId,attemptId:randomUUID()}}]});
    save({action:'edit',target:source,patch:{text:'Updated synthetic text'}});
    const db=repo.enableMemory();
    assert.deepEqual({...db.prepare('SELECT * FROM memory_detached_replies').get()},{role_id:'a',message:'original-reply'});
    db.exec(memorySchema);
    db.exec(maintainEvidence);
    repo.transaction(()=>{
      for(const role of ['a','b']){
        db.prepare('INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)').run(role,randomUUID());
        db.prepare('INSERT INTO memory_facts VALUES(?,?,?,?,?,?)').run(role,'a1','d1','{"entity":"Sample"}','user',123);
        db.prepare('INSERT INTO memory_edges VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(role,'edge','a1','a2','corrects',1,'Reason','d1','d2','user',124);
        db.prepare('INSERT INTO memory_versions VALUES(?,?,?,?,?,?)').run(role,'a1','v1','{"content":"Earlier"}','user',125);
        db.prepare('INSERT INTO memory_stages VALUES(?,?)').run(role,'{"high":true}');
        db.prepare('INSERT INTO memory_visible_sources VALUES(?,?,?)').run(role,'a1','d1');
        db.prepare('INSERT INTO memory_concerns VALUES(?,?,?,?,?,?)').run(role,'topic','attempt','turn',125,126);
        db.prepare('INSERT INTO memory_catalog VALUES(?,?,?,?,?)').run(role,'a1','Sample','["test"]',1);
        db.prepare('INSERT INTO memory_materials VALUES(?,?,?,?)').run(role,'m1','written','{"title":"Test"}');
        db.prepare('INSERT INTO memory_rebuilds VALUES(?,?,?,?)').run(role,'task',128,'{"steps":[]}');
        db.prepare('INSERT INTO memory_transfers VALUES(?,?,?,?)').run(role,'transfer',129,'{"state":"review","entries":[],"links":[]}');
      }
      db.exec(`INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload)
        VALUES('quote','a',1,1,'user','turn','{"text":"Synthetic testimony"}');
        INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('a','saved','manual','done',130);
        INSERT INTO memory_source_map VALUES('a','saved','quote',1);
        INSERT INTO memory_write_records VALUES('a','saved','key','a1','["quote"]');
        INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('a','past','manual','done',129);
        INSERT INTO memory_source_map VALUES('a','past','quote',1);
        INSERT INTO memory_write_records VALUES('a','past','key','a1','["quote"]');
        INSERT INTO memory_detached_receipts VALUES('a','past','key');`);
    });
    repo.conversations.saveMessages('a',randomUUID(),{action:'edit',target:{id:'quote',revision:1},patch:{reaction:'like'}});
    assert.equal(db.prepare("SELECT revision FROM memory_source_map WHERE message='quote' AND job='saved'").get().revision,2);
    assert.equal(db.prepare("SELECT revision FROM memory_source_map WHERE message='quote' AND job='past'").get().revision,1);
    assert.deepEqual(db.prepare('SELECT job FROM memory_live_receipts').all().map(row=>row.job),['saved']);
    end=repo.watermark();
    await backupLibrary(repo,join(root,'latest'));
  }finally{repo.close();}
  await verifyLibraryBackup(join(root,'latest'));
  assert.ok(await recoverGeneration(base,target,history,replica,end)>0);
  assert.equal(await replayFrozen(target,history,replica,end),0);
  const restored=new DatabaseSync(join(target,file));
  try{
    assert.equal(restored.prepare('SELECT count(*) AS n FROM memory_edges').get().n,2);
    for(const name of ['memory_catalog','memory_materials','memory_rebuilds','memory_transfers'])
      assert.equal(restored.prepare('SELECT count(*) AS n FROM '+name).get().n,2);
    assert.equal(restored.prepare('SELECT type FROM memory_edges WHERE role_id=?').get('a').type,'corrects');
    assert.equal(restored.prepare("SELECT revision FROM messages WHERE id='quote'").get().revision,2);
    assert.equal(restored.prepare("SELECT revision FROM memory_source_map WHERE message='quote' AND job='saved'").get().revision,2);
    assert.equal(restored.prepare("SELECT revision FROM memory_source_map WHERE message='quote' AND job='past'").get().revision,1);
    assert.equal(restored.prepare("SELECT job FROM memory_detached_receipts WHERE role_id='a'").get().job,'past');
    assert.deepEqual({...restored.prepare("SELECT first_revision,last_revision FROM memory_stage_revisions WHERE role_id='a' AND message='quote'").get()},
      {first_revision:1,last_revision:2});
    assert.equal(restored.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_live_receipts'").get(),undefined);
    assert.equal(restored.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_metadata_revision'").get(),undefined);
    assert.equal(restored.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_parent_edit'").get(),undefined);
    assert.deepEqual({...restored.prepare('SELECT * FROM memory_detached_replies').get()},{role_id:'a',message:'original-reply'});
    clearInteractions(restored,'a',new Set());
    for(const table of memoryTables){
      if(!restored.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))continue;
      assert.equal(restored.prepare('SELECT count(*) AS n FROM '+table+' WHERE role_id=?').get('a').n,0,table);
    }
    assert.equal(restored.prepare('SELECT count(*) AS n FROM memory_edges WHERE role_id=?').get('b').n,1);
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{restored.close();}
  await verifyLibraryBackup(base);
  const original=new DatabaseSync(join(base,file),{readOnly:true});
  try{assert.equal(original.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_edges'").get(),undefined);}
  finally{original.close();}
});

test('Letter-only stores can initialize without chat, while a live writer indexes parent turns',t=>{
  const letters=new DatabaseSync(':memory:');
  t.after(()=>letters.close());
  letters.exec("CREATE TABLE profiles (kind TEXT,id TEXT,payload TEXT,PRIMARY KEY(kind,id))");
  letters.exec(memorySchema);
  assert.deepEqual(letters.prepare("SELECT name FROM sqlite_schema WHERE name='messages'").all(),[]);
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const db=repo.enableMemory();
  db.exec(maintainEvidence);
  db.exec(maintainEvidence);
  const columns=db.prepare("PRAGMA index_info('memory_turn_parent')").all().map(r=>r.name);
  assert.deepEqual(columns,['role_id','turn_id']);
});
