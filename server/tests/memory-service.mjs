import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {replayFrozen} from '../dist/business/recovery.js';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MemoryService} from '../dist/memory/service.js';
import {MemoryWriter,MemoryScheduler} from '../dist/memory/jobs.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

const roles=['Alpha','Beta','Gamma'];
const words=['xyzzylarch','quokkafern','tungstenpuff'];
const context=()=>({messages:[{role:'user',content:'question'}],tokens:{memory:0}});
test('E3 sources, jobs, recalls, session changes and restart stay scoped',async t=>{
  const root=mkdtempSync(join(tmpdir(),'snow-phone-service-'));
  const config={root,python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER};
  const dbPath=join(root,'seed.sqlite3');
  const generation=randomUUID();
  const open=initialize=>new ProfileRepository(dbPath,undefined,{generation,path:join(root,'history.sqlite3'),initialize});
  let repo=open(true);
  const copy=join(root,'recovery');
  mkdirSync(copy);
  repo.backupTo(join(copy,'snow-phone-business.sqlite3'));
  let offline=false,calls=0;
  const extractor={async extract(messages){
    calls++;
    if(offline)throw Error('offline');
    return messages.map(m=>({title:'Example',content:m.text,domain:'event',importance:6,sources:[m.id]}));
  }};
  let writer=new MemoryWriter(repo,config,extractor);
  t.after(async()=>{await writer.manager.close();repo.close()});
  const db=writer.db;
  repo.transaction(()=>{
    db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,?,'remaining-app')").run(JSON.stringify({behavior0:true,behavior1:true}));
    roles.forEach((role,i)=>{
      db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(role,i);
      db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,0,1,'user',?,?)")
        .run('msg'+i,role,'turn'+i,JSON.stringify({text:words[i],createdAt:1}));
    });
  });
  const before=repo.pageHead();
  const service=new MemoryService(writer);
  writer.initialize();
  const refs=roles.map(r=>service.bind('owner',randomUUID(),r,Date.now()+60000,1));
  const action=(i,operation)=>service.handle('owner',refs[i],operation);
  const recall=(i,built)=>service.recall('owner',{...refs[i],message:'msg'+i},'turn'+i,randomUUID(),words[i],built,AbortSignal.timeout(15000));
  assert.throws(()=>service.current('stranger',refs[0]));
  assert.throws(()=>writer.enqueue(roles[0],'msg1'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM memory_jobs').get().n,0);
  const all=async fn=>{
    const results=await Promise.allSettled(roles.map(fn));
    for(const r of results)if(r.status==='rejected')throw r.reason;
  };
  await all(async(role,i)=>{
    const value={...writer.permissions(role).value,organize:true,write:true,review:false};
    await action(i,{action:'settings',value});
    const job=writer.enqueue(role);
    await writer.execute(role,job);
    await writer.execute(role,job);
    const view=await action(i,{action:'view'});
    assert.deepEqual(view.items.map(row=>row.text),[words[i]]);
    assert.equal(view.items[0].sourceId,'msg'+i);
    assert.equal(view.logs.length,1);
  });
  assert.equal(calls,3);
  assert.deepEqual(repo.pageHead(),before);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_links').get().n,0);
  await all(async(role,i)=>{
    const built=context();
    await recall(i,built);
    assert.ok(built.tokens.memory>0);
    const owned=(await action(i,{action:'view'})).items;
    const injected=JSON.parse(db.prepare('SELECT injected FROM memory_recall_logs WHERE role_id=? ORDER BY created DESC LIMIT 1').get(role).injected);
    assert.deepEqual(injected,owned.map(item=>Object.fromEntries(Object.entries(item).filter(([key])=>!['sourceId','sourceIds','localOnly'].includes(key)))));
    assert.deepEqual(built.messages.slice(0,-1).map(m=>JSON.parse(m.content.slice(m.content.lastIndexOf('\n')+1)).memory),owned.map(m=>m.text));
    for(const [j,word] of words.entries())assert.equal(JSON.stringify(built).includes(word),i===j);
    const next=context();
    next.messages.unshift({role:'user',content:words[i]});
    await recall(i,next);
    assert.equal(next.tokens.memory,0);
  });
  const input={current:{id:'turn0',text:words[0]},history:[],memories:[words[1]]};
  service.prepare('owner',{...refs[0],message:'msg0'},'turn0',input);
  assert.deepEqual(input.memories,[]);
  for(const invalid of [{persona:{name:'Beta'}},{history:[{role:'user',text:words[1]}]},{current:{id:'turn0',text:words[1]}}]){
    assert.throws(()=>service.prepare('owner',{...refs[0],message:'msg0'},'turn0',{...input,...invalid}));
  }
  const old=context();
  const late=recall(0,old);
  const replacement=service.bind('owner',refs[0].channel,'Beta',Date.now()+60000,2);
  await assert.rejects(late);
  assert.equal(old.tokens.memory,0);
  await assert.rejects(service.handle('owner',replacement,{action:'save',message:'msg0'}));
  await assert.rejects(action(0,{action:'view'}));
  repo.transaction(()=>db.prepare("UPDATE profiles SET payload=? WHERE id='Beta'").run(JSON.stringify({name:'Renamed'})));
  assert.equal((await action(1,{action:'save',message:'msg1'})).items.length,1);
  const logs=(await action(1,{action:'view'})).logs;
  assert.ok(logs.some(log=>log.type==='recall'&&log.injected[0]?.text===words[1]));
  repo.transaction(()=>db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,payload) VALUES('extra','Beta',1,1,'user',?)").run(JSON.stringify({text:'extra memory'})));
  offline=true;
  const retry=writer.enqueue('Beta');
  await assert.rejects(writer.execute('Beta',retry));
  offline=false;
  const interrupted=writer.enqueue('Beta','extra');
  db.exec("CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON memory_write_records BEGIN SELECT RAISE(ABORT,'simulated receipt interruption'); END");
  await assert.rejects(writer.execute('Beta',interrupted),/simulated receipt interruption/);
  db.exec('DROP TRIGGER fail_receipt');
  assert.ok(!(await action(1,{action:'view'})).items.some(row=>row.text==='extra memory'));
  await action(2,{action:'archiveRole'});
  await assert.rejects(action(2,{action:'view'}));
  await writer.manager.close();
  repo.close();
  repo=open(false);
  writer=new MemoryWriter(repo,config,extractor);
  assert.equal(writer.active('Gamma'),false);
  await writer.execute('Beta',interrupted);
  await writer.execute('Beta',retry);
  const persisted=await writer.manager.run('Beta','check',ob=>ob.list());
  assert.equal(persisted.filter(row=>row.content==='extra memory').length,1);
  assert.equal(writer.db.prepare("SELECT count(*) n FROM memory_write_records WHERE role_id='Beta' AND job=?").get(interrupted).n,1);
  assert.equal(writer.db.prepare("SELECT state FROM memory_jobs WHERE role_id='Beta' AND id=?").get(retry).state,'done');
  assert.equal(writer.db.prepare('PRAGMA foreign_key_check').all().length,0);
  const next=new MemoryService(writer);
  const ref=next.bind('owner',randomUUID(),'Beta',Date.now()+60000,1);
  repo.transaction(()=>{
    writer.db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,payload) VALUES('later','Beta',2,1,'user',?)").run(JSON.stringify({text:'review me',createdAt:1}));
  });
  await next.handle('owner',ref,{action:'settings',value:{...writer.permissions('Beta').value,review:true}});
  const scheduled=new MemoryScheduler(writer);
  scheduled.tick();
  await writer.manager.run('Beta','barrier',async ob=>ob.health());
  const review=writer.db.prepare("SELECT * FROM memory_jobs WHERE role_id='Beta' AND state='review'").get();
  assert.ok(review);
  await next.handle('owner',ref,{action:'reject',job:review.id});
  await assert.rejects(next.handle('owner',ref,{action:'approve',job:review.id}));
  await assert.rejects(next.handle('owner',ref,{action:'retry',job:review.id}));
  repo.transaction(()=>writer.db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,payload) VALUES('stale','Beta',3,1,'user',?)").run(JSON.stringify({text:'obsolete'})));
  const stale=writer.enqueue('Beta');
  repo.transaction(()=>writer.db.prepare("UPDATE messages SET deleted=1,revision=2 WHERE id='stale'").run());
  await assert.rejects(writer.execute('Beta',stale));
  assert.equal(writer.db.prepare("SELECT state FROM memory_jobs WHERE role_id='Beta' AND id=?").get(stale).state,'cancelled');
  const disabled={...writer.permissions('Beta').value,organize:false};
  await next.handle('owner',ref,{action:'settings',value:disabled});
  assert.throws(()=>writer.enqueue('Beta'));
  await writer.manager.shutdown();
  const broken=new MemoryWriter(repo,{...config,server:join(root,'missing.py')},extractor);
  const unavailable=new MemoryService(broken);
  const brokenRef=unavailable.bind('owner',randomUUID(),'Beta',Date.now()+60000,1);
  const empty=context();
  await unavailable.recall('owner',{...brokenRef,message:'msg1'},'turn1',randomUUID(),words[1],empty,AbortSignal.timeout(3000));
  assert.equal(empty.tokens.memory,0);
  await broken.manager.shutdown();
  const head=repo.watermark();
  assert.equal(await replayFrozen(copy,join(root,'history.sqlite3'),join(root,'media'),head),head.sequence);
  const restored=new DatabaseSync(join(copy,'snow-phone-business.sqlite3'),{readOnly:true});
  try{
    for(const table of ['memory_runtime_registry','memory_jobs','memory_source_map','memory_write_records','memory_recall_logs','memory_settings','memory_clearance','memory_intents']){
      const query='SELECT * FROM '+table+' ORDER BY rowid';
      assert.deepEqual(restored.prepare(query).all(),writer.db.prepare(query).all());
    }
  }finally{restored.close()}
});
