import test from 'node:test';
import assert from 'node:assert/strict';
import {timeline} from './managed-timeline.mjs';

test('wait across cool-down windows survives dispatch and expiry',()=>{
  const at=Date.UTC(2026,11,17,8);
  const feed=['a','b','c'].map((role,i)=>({at:at-10000,k:'event',role,token:role,id:String(i),due:at-10000,deadline:at+280000,state:'waiting'}));
  for(const [role,delta] of [['b',60000],['c',180000]]){
    const time=at+delta;
    feed.push({at:time,k:'event',role,token:role,state:'sent'},
      {at:time,k:'gate',next:time+60000},
      {at:time,k:'call',state:'sent',token:role,role,task:'event'},
      {at:time+20,k:'call',state:'settled',token:role,role,task:'event'},
      {at:time+20,k:'event',state:'saved',role,token:role});
  }
  const run=(rows,end)=>timeline(rows.map((r,i)=>({...r,seq:i+1})),at,end);
  const live=run(feed,at+270000);
  assert.equal(live.oldest,150000);
  assert.equal(live.waits.b,60000);
  assert.equal(live.waits.c,120000);
  feed.push({at:at+300000,k:'event',role:'a',token:'a',state:'expired'});
  const final=run(feed,at+301000);
  assert.equal(final.oldest,160000);
  assert.equal(final.peak,3);
  assert.throws(()=>timeline(feed,at,at+300000));
});

import {trace} from './managed-timeline.mjs';
import {seed} from './managed-fixture.mjs';
import {rm} from 'node:fs/promises';
test('all twelve lab triggers compile and memory transitions retain their role and token',async t=>{
  const a=await seed();
  t.after(async()=>{a.repo.close();a.models.close();await rm(a.root,{recursive:true,force:true})});
  const repo=a.repo,db=repo.db,rows=[];
  repo.enableWake();repo.enableDaily();repo.enableMemory();
  const flush=trace(db,r=>rows.push(r));
  const names=['wake_events','wake_guard','wake_control','managed_calls','memory_jobs','daily_runs'];
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_temp_schema WHERE type='trigger' AND name LIKE 'lab_%'").get().n,12);
  const failures=[];
  for(const name of names){
    const field=db.prepare('PRAGMA table_info('+name+')').get().name;
    for(const sql of ['INSERT INTO '+name+' DEFAULT VALUES','UPDATE '+name+' SET '+field+'='+field]){
      try{db.prepare('EXPLAIN '+sql).all()}catch(e){failures.push(name+' '+sql.split(' ')[0]+' '+e.message)}
    }
  }
  assert.deepEqual(failures,[]);
  repo.transaction(()=>{
    db.exec("INSERT OR IGNORE INTO memory_runtime_registry(role_id,space) VALUES('a','lab')");
    db.exec("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('a','probe','auto','pending',1)");
    db.exec("UPDATE memory_jobs SET state='failed' WHERE role_id='a' AND id='probe'");
  });
  flush();
  assert.deepEqual(rows.map(x=>[x.k,x.role,x.token,x.state]),[
    ['job','a','memory-probe','pending'],['job','a','memory-probe','failed']]);
});
