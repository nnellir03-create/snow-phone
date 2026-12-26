import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { BackgroundQueue, registerBackground } from '../dist/core/background.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {recoverGeneration} from '../dist/business/recovery.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {randomUUID} from 'node:crypto';

// Preserve the original queue scenarios with trusted, role-bound synthetic commands.
function queue(repo,run){
  const handler={enabled:()=>true,allows:()=>true,run};
  const q=new BackgroundQueue(repo,new Map([['reminder',handler],['other',handler]]));
  return {
    schedule:({role,...input})=>q.forRole(role).schedule(input),
    cancel:({role,...input})=>q.forRole(role).cancel(input),
    tick:now=>q.tick(now)
  };
}
const key = {role:'a',kind:'reminder',event:'once'};
const task = {...key,due:10};
function fixture(t, dispatch) {
  const repo = new ProfileRepository(':memory:');
  const db=repo.db;
  db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}'),('char','b',1,1,'{}')");
  t.after(()=>repo.close());
  return {db, q:queue(repo,dispatch)};
}

test('deduplicates within scope and cancels only the specified role', t=>{
  const seen=[];
  const {q}=fixture(t,j=>{seen.push([j.kind,j.role]);return 'done'});
  assert.ok(q.schedule(task));
  assert.equal(q.schedule(task),false);
  q.schedule({...task,role:'b'});
  q.schedule({...task,kind:'other'});
  assert.ok(q.cancel(key));
  q.tick(9);
  assert.deepEqual(seen,[]);
  q.tick(10);
  q.tick(20);
  assert.deepEqual(seen,[['reminder','b'],['other','a']]);
  assert.equal(q.schedule(task),false);
});

test('defer and revoked permission roll back writes and consume no retries', t=>{
  const {db,q}=fixture(t,(_,now)=>{
    db.exec('INSERT INTO effects VALUES(1)');
    return now===10?{deferUntil:50}:'cancelled';
  });
  db.exec('CREATE TABLE effects(n)');
  q.schedule(task);
  q.tick(10);
  assert.equal(db.prepare('SELECT due FROM background_jobs').get().due,50);
  q.tick(50);
  const row=db.prepare('SELECT * FROM background_jobs').get();
  assert.equal(row.state,'cancelled');
  assert.equal(row.attempts,0);
  assert.equal(db.prepare('SELECT * FROM effects').get(),undefined);
});

test('rollback, bounded retries and independent progress', t=>{
  const {q,db}=fixture(t,j=>{
    db.exec('INSERT INTO effects VALUES(1)');
    if(j.role==='a') throw Error('synthetic');
    return 'done';
  });
  db.exec('CREATE TABLE effects(n)');
  q.schedule(task);
  q.schedule({...task,role:'b'});
  for(const now of [10,30009,30010,90009])q.tick(now);
  const status=()=>db.prepare("SELECT * FROM background_jobs WHERE role='a'").get();
  assert.equal(status().attempts,2);
  assert.equal(status().due,90010);
  q.tick(90010);
  q.tick(999999);
  assert.equal(status().state,'failed');
  assert.equal(status().attempts,3);
  assert.equal(db.prepare('SELECT count(*) n FROM effects').get().n,1);
});

test('restart and two Fastify hosts process a persisted event once without a browser',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'snow-f2-'));
  const path=join(dir,'queue.db');
  const seed=new ProfileRepository(path);
  seed.db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
  queue(seed,()=>'done').schedule(task);
  seed.close();
  let count=0;
  const hosts=[1,2].map(()=>{
    const repo=new ProfileRepository(path);
    const app=Fastify();
    registerBackground(app,queue(repo,()=>{count++;return 'done'}));
    return {app,repo};
  });
  t.after(async()=>{
    for(const {app,repo} of hosts){await app.close();repo.close()}
    rmSync(dir,{recursive:true,force:true});
  });
  await Promise.all(hosts.map(h=>h.app.ready()));
  assert.equal(count,1);
});

test('reject malformed keys and bound work per tick',t=>{
  let count=0;
  const {q}=fixture(t,()=>{count++;return 'done'});
  assert.throws(()=>q.schedule({...task,role:''}));
  assert.throws(()=>q.schedule({...task,due:-1}));
  for(let i=0;i<33;i++)q.schedule({...task,event:String(i)});
  q.tick(10);
  assert.equal(count,32);
  q.tick(10);
  assert.equal(count,33);
});

test('E3: stopped generations must not schedule or dispatch',t=>{
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const db=repo.db;
  db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
  let count=0;
  const q=queue(repo,()=>{count++;return 'done'});
  q.schedule(task);
  repo.guardWrites(()=>{throw Error('inactive')});
  assert.throws(()=>q.schedule({...task,event:'second'}),/inactive/);
  assert.throws(()=>q.cancel(key),/inactive/);
  assert.throws(()=>q.tick(10),/inactive/);
  assert.equal(count,0);
});

test('role dispatch claims survive a restart without invalidating the live page',t=>{
  const root=mkdtempSync(join(tmpdir(),'snow-claim-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const open=initialize=>new ProfileRepository(join(root,'db'),join(root,'media'),{
    generation:'synthetic',path:join(root,'history'),initialize
  });
  const repo=open(true);
  const page=repo.pageHead(),before=repo.watermark();
  try{
    assert.equal(repo.turnEffects('a','turn').claim('couple_question'),true);
    assert.equal(repo.watermark().sequence,before.sequence+1);
    assert.deepEqual(repo.pageHead(),page);
  }finally{repo.close()}
  const reopened=open(false);
  try{
    assert.equal(reopened.turnEffects('a','turn').claim('couple_question'),false);
    assert.deepEqual(reopened.pageHead(),page);
    reopened.transaction(()=>{
      reopened.turnEffects('a','next').claim('couple_question');
      reopened.db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
    });
    assert.equal(reopened.pageHead().sequence,page.sequence+1);
  }finally{reopened.close()}
});

test('E3: replay from a pre-F2 snapshot includes jobs and effects, never repeats F1 work',async t=>{
  const root=mkdtempSync(join(tmpdir(),'snow-f2-replay-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const history=join(root,'history'),media=join(root,'media'),base=join(root,'base'),target=join(root,'target');
  const repo=new ProfileRepository(join(root,'db'),media,{generation:'synthetic',path:history,initialize:true});
  let end;
  try{
    const db=repo.db;
    repo.transaction(()=>db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')"));
    await backupLibrary(repo,base);
    const before=repo.watermark(),page=repo.pageHead();
    const q=queue(repo,()=>{
      db.exec("UPDATE profiles SET revision=revision+1 WHERE id='a'");
      return 'done';
    });
    q.schedule(task);
    assert.equal(repo.watermark().sequence,before.sequence+1);
    assert.deepEqual(repo.pageHead(),page);
    repo.enableMemory();
    repo.transaction(()=>db.exec("INSERT INTO memory_runtime_registry(role_id,space) VALUES('a','space-a')"));
    assert.deepEqual(repo.pageHead(),page);
    q.tick(10);
    assert.equal(repo.pageHead().sequence,page.sequence+1);
    end=repo.watermark();
    assert.equal(end.sequence,before.sequence+3);
  }finally{repo.close()}
  await recoverGeneration(base,target,history,media,end);
  const restored=new DatabaseSync(join(target,'snow-phone-business.sqlite3'),{readOnly:true});
  try{
    assert.equal(restored.prepare('SELECT state FROM background_jobs').get().state,'done');
    assert.equal(restored.prepare('SELECT revision FROM profiles').get().revision,2);
    assert.equal(restored.prepare('SELECT space FROM memory_runtime_registry').get().space,'space-a');
  }finally{restored.close()}
});

test('scope uses existing Char IDs and rejects client datasets, missing and removed roles',t=>{
  let calls=0;
  const {q,db}=fixture(t,()=>{calls++;return 'done'});
  assert.throws(()=>q.schedule({...task,dataset:'other'}));
  assert.throws(()=>q.schedule({...task,role:'missing'}));
  const role='Long name '+ '字'.repeat(160);
  db.prepare("INSERT INTO profiles VALUES('char',?,2,1,'{}')").run(role);
  q.schedule({...task,role});
  db.prepare('DELETE FROM profiles WHERE id=?').run(role);
  q.tick(10);
  assert.equal(calls,0);
  assert.equal(db.prepare('SELECT state FROM background_jobs').get().state,'cancelled');
});

test('in-handler cancellation rolls back effects without reopening the job',t=>{
  const {q,db}=fixture(t,()=>{
    db.exec('UPDATE profiles SET revision=2');
    assert.equal(q.cancel(key),true);
    return 'done';
  });
  q.schedule(task);
  q.tick(10);
  assert.equal(db.prepare('SELECT state FROM background_jobs').get().state,'cancelled');
  assert.equal(db.prepare('SELECT max(revision) n FROM profiles').get().n,1);
});

test('authority change before commit rolls back the entire job',t=>{
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const db=repo.db;
  db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
  let active=true;
  repo.guardWrites(()=>{if(!active)throw Error('inactive')});
  const q=queue(repo,()=>{
    db.exec('UPDATE profiles SET revision=2');
    active=false;
    return 'done';
  });
  q.schedule(task);
  assert.throws(()=>q.tick(10),/inactive/);
  assert.equal(db.prepare('SELECT state FROM background_jobs').get().state,'pending');
  assert.equal(repo.get('char','a').revision,1);
});

test('createCore requires authority and runs an explicitly supplied local handler on ready',async t=>{
  const root=mkdtempSync(join(tmpdir(),'snow-f2-core-'));
  const generation=randomUUID(),guard=()=>{};
  const repo=new ProfileRepository(join(root,'db'),undefined,{generation,path:join(root,'history'),initialize:true});
  repo.guardWrites(guard);
  repo.db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
  const config=new ConfigRepository(':memory:');
  let calls=0;
  const options={port:8765,repository:config,bootstrap:randomUUID(),transport:()=>assert.fail('Unexpected provider'),
    backgroundDispatch:new Map([['reminder',{enabled:()=>true,allows:()=>true,run:()=>{calls++;return 'done'}}]])};
  assert.throws(()=>createCore(options),/authority/);
  new BackgroundQueue(repo,options.backgroundDispatch).forRole('a').schedule({kind:key.kind,event:key.event,due:10});
  const app=createCore({...options,authority:{repo,guard,generation}});
  t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true})});
  await app.ready();
  assert.equal(calls,1);
});

test('cancel then throw stays terminal through ticks, restart and frozen replay',async t=>{
  const root=mkdtempSync(join(tmpdir(),'snow-f2-cancel-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'live'),media=join(root,'media'),base=join(root,'base'),target=join(root,'target');
  const history=join(root,'history'),options={generation:randomUUID(),path:history};
  const repo=new ProfileRepository(path,media,{...options,initialize:true});
  let calls=0,cancelled,page,end;
  const check=r=>{
    assert.equal(calls,1);
    assert.equal(r.get('char','a').revision,1);
    assert.deepEqual({...r.db.prepare('SELECT state,attempts,due FROM background_jobs').get()},
      {state:'cancelled',attempts:0,due:10});
    assert.deepEqual(r.pageHead(),page);
    assert.deepEqual(r.watermark(),end);
  };
  try{
    repo.transaction(()=>repo.db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')"));
    const q=queue(repo,()=>{
      repo.db.exec('UPDATE profiles SET revision=revision+1');
      if(++calls===1){
        cancelled=q.cancel(key);
        throw Error('failure after cancellation');
      }
      return 'done';
    });
    q.schedule(task);
    page=repo.pageHead();
    const before=repo.watermark();
    await backupLibrary(repo,base);
    q.tick(10);
    assert.equal(cancelled,true);
    end=repo.watermark();
    assert.equal(end.sequence,before.sequence+1);
    q.tick(30010);
    check(repo);
  }finally{repo.close()}
  function restart(filename){
    const r=new ProfileRepository(filename,media,options);
    try{
      queue(r,()=>{calls++;return 'done'}).tick(999999);
      check(r);
    }finally{r.close()}
  }
  restart(path);
  assert.equal(await recoverGeneration(base,target,history,media,end),1);
  restart(join(target,'snow-phone-business.sqlite3'));
});

test('generation loss also rolls back cancel followed by an exception',t=>{
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  repo.db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
  let active=true,cancelled;
  repo.guardWrites(()=>{if(!active)throw Error('inactive')});
  const q=queue(repo,()=>{
    repo.db.exec('UPDATE profiles SET revision=2');
    cancelled=q.cancel(key);
    active=false;
    throw Error('synthetic');
  });
  q.schedule(task);
  assert.throws(()=>q.tick(10),/inactive/);
  assert.equal(cancelled,true);
  assert.equal(repo.get('char','a').revision,1);
  assert.deepEqual({...repo.db.prepare('SELECT state,attempts FROM background_jobs').get()},
    {state:'pending',attempts:0});
});
