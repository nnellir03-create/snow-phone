import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter,MemoryScheduler} from '../dist/memory/jobs.js';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const [root,phase]=process.argv.slice(2);
const repo=new ProfileRepository(join(root,'db.sqlite3'));
let count=0;
const w=new MemoryWriter(repo,{root:join(root,'vaults'),python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER},{
 async extract(messages){
  assert.deepEqual(messages.map(m=>m.id),['fresh']);
  count++;
  return [{content:'new local skylight',title:'Light',importance:6,domain:'event',sources:['fresh']}];
 }
});
const db=w.db;
try{
 if(phase==='seed'){
  db.exec(`INSERT INTO profiles VALUES('char','Alpha',0,1,'{}');
    INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{"behavior0":true,"behavior1":true}','remaining-app');
    INSERT INTO messages(id,role_id,ordinal,revision,author,payload) VALUES('old','Alpha',0,1,'user','{"text":"previous"}');`);
  w.initialize();
  const value={...w.permissions('Alpha').value,organize:true,write:true,review:false,interval:1,retry:true};
  db.prepare('UPDATE memory_settings SET value=?').run(JSON.stringify(value));
  for(const state of ['review','failed','pending']){
   const job=randomUUID();
   db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('Alpha',?,'auto',?,1)").run(job,state);
   db.prepare("INSERT INTO memory_source_map VALUES('Alpha',?,'old',1)").run(job);
  }
  db.exec(`UPDATE messages SET source_ordinal=0 WHERE id='old';
    INSERT INTO messages(id,role_id,ordinal,revision,author,payload) VALUES('fresh','Alpha',1,1,'user','{"text":"fresh"}');`);
  w.enqueue('Alpha');
 }else{
  assert.throws(()=>w.enqueue('Alpha','old'));
  for(const x of db.prepare("SELECT j.* FROM memory_jobs j JOIN memory_source_map s ON s.job=j.id AND s.role_id=j.role_id WHERE s.message='old' AND j.state!='cancelled'").all())
    await assert.rejects(w.execute('Alpha',x.id,x.state==='review'),/Source changed/);
  new MemoryScheduler(w).tick();
  const rows=await w.manager.run('Alpha','verify',ob=>ob.list());
  assert.equal(count,phase==='resume'?1:0);
  assert.deepEqual(rows.map(r=>r.content),['new local skylight']);
  assert.equal(w.clearance('Alpha',rows[0]),'native');
  assert.equal(db.prepare("SELECT count(*) n FROM memory_jobs WHERE state='cancelled'").get().n,3);
  assert.equal(db.prepare("SELECT count(*) n FROM memory_write_records").get().n,1);
  assert.equal(db.prepare(`SELECT count(*) n FROM memory_source_map s
    LEFT JOIN messages m ON m.id=s.message AND m.role_id=s.role_id
    JOIN memory_jobs j ON j.role_id=s.role_id AND j.id=s.job
    WHERE m.id IS NULL OR (j.state='done' AND m.source_ordinal IS NOT NULL)`).get().n,0);
  assert.equal(w.pending('Alpha').length,0);
  assert.equal(db.prepare('pragma foreign_key_check').all().length,0);
 }
}finally{await w.shutdown();repo.close()}
