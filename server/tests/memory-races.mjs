import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryService} from '../dist/memory/service.js';
import {MemoryScheduler,MemoryWriter} from '../dist/memory/jobs.js';

async function setup(t,texts){
  const root=mkdtempSync(join(tmpdir(),'memory-race-'));
  const config={root,python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER};
  const file=join(root,'test.sqlite3');
  const inputs=[];
  const extractor={async extract(messages){
    inputs.push(JSON.stringify({messages}));
    return messages.map(m=>({content:'saved '+m.id,title:m.id,domain:'event',importance:5,sources:[m.id]}));
  }};
  const open=()=>new MemoryWriter(new ProfileRepository(file),config,extractor);
  const w=open(),db=w.db;
  t.after(async()=>{await w.shutdown();w.repo.close()});
  db.exec(`INSERT INTO profiles VALUES('char','Alpha',0,1,'{}');
    INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{"behavior0":true,"behavior1":true}','remaining-app')`);
  texts.forEach((text,i)=>db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,'Alpha',?,1,'user',?,?)")
    .run('m'+i,i,'t'+i,JSON.stringify({text,createdAt:1})));
  const s=new MemoryService(w);
  const ref=s.bind('owner',randomUUID(),'Alpha',Date.now()+60000,1);
  const act=op=>s.handle('owner',ref,op);
  const value={...w.permissions('Alpha').value,organize:true,write:true,review:false};
  await act({action:'settings',value});
  const review=()=>act({action:'settings',value:{...value,review:true,write:false}});
  const switchRole=()=>{
    db.exec("INSERT OR IGNORE INTO profiles VALUES('char','Gamma',1,1,'{}')");
    s.bind('owner',ref.channel,'Gamma',Date.now()+60000,2);
  };
  return {w,db,s,ref,act,review,switchRole,inputs,open,config};
}

for(const pause of [1,2,3])test('review changes during candidate lookup '+pause,async t=>{
  const {w,db,act,review,s,ref}=await setup(t,['first','second']);
  let change,count=0;
  await w.manager.run('Alpha','probe',async ob=>{
    const list=ob.list.bind(ob);
    ob.list=async()=>{
      if(++count===pause)change=review();
      return list();
    };
  });
  const job=w.enqueue('Alpha');
  await w.execute('Alpha',job);
  await change;
  assert.equal(db.prepare('SELECT state FROM memory_jobs').get().state,'review');
  const visible=pause===3?1:0;
  assert.equal((await act({action:'view'})).items.length,visible);
  assert.equal((await act({action:'search',query:'saved'})).items.length,visible);
  const built={messages:[{role:'user',content:'first'}],tokens:{memory:0}};
  await s.recall('owner',{...ref,message:'m0'},'t0',randomUUID(),'first',built,AbortSignal.timeout(5000));
  assert.ok(!JSON.stringify(built).includes('saved m'+visible));
  assert.equal((await act({action:'approve',job})).items.length,2);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,2);
});

test('failed approval returns to review on retry and revalidates evidence',async t=>{
  const {w,db,act,review,inputs}=await setup(t,['first']);
  await review();
  const job=w.enqueue('Alpha');
  await w.execute('Alpha',job);
  db.exec("CREATE TEMP TRIGGER interrupt_receipt BEFORE INSERT ON memory_write_records BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  await assert.rejects(act({action:'approve',job}),/interrupted/);
  db.exec('DROP TRIGGER interrupt_receipt');
  const view=await act({action:'retry',job});
  assert.equal(view.logs[0].type,'review');
  assert.equal(view.items.length,0);
  db.exec("UPDATE messages SET revision=revision+1 WHERE id='m0'");
  await assert.rejects(act({action:'approve',job}),/Source changed/);
  assert.equal(db.prepare('SELECT state FROM memory_jobs').get().state,'cancelled');
  assert.equal(inputs.length,1);
  assert.deepEqual((await act({action:'view'})).items,[]);
});

test('queued manual save loses its binding',async t=>{
  const {w,db,act,switchRole}=await setup(t,['first']);
  const gate=Promise.withResolvers();
  const block=w.manager.run('Alpha','pause',()=>gate.promise);
  const request=act({action:'save',message:'m0'});
  switchRole();
  gate.resolve();
  await block;
  await assert.rejects(request);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
  assert.equal(db.prepare('SELECT state FROM memory_jobs').get().state,'cancelled');
});

test('a dispatched save returns only its receipt after switching',async t=>{
  const {w,db,act,switchRole}=await setup(t,['first']);
  await w.manager.run('Alpha','probe',async ob=>{
    const hold=ob.hold.bind(ob);
    ob.hold=async(...args)=>{
      const result=await hold(...args);
      switchRole();
      return result;
    };
  });
  const receipt=await act({action:'save',message:'m0'});
  const row=db.prepare("SELECT job FROM memory_write_records WHERE role_id='Alpha'").get();
  assert.deepEqual(receipt,{job:row.job,state:'done'});
});

test('queued approval and retry require a live initiating session',async t=>{
  const {w,db,s,review}=await setup(t,['first','second']);
  await review();
  const job=w.enqueue('Alpha');
  await w.execute('Alpha',job);
  const retry=w.enqueue('Alpha','m0');
  db.prepare("UPDATE memory_jobs SET state='failed' WHERE id=?").run(retry);
  const expiry=Date.now()+60000;
  const ref=s.bind('owner',randomUUID(),'Alpha',expiry,1);
  const gate=Promise.withResolvers();
  const block=w.manager.run('Alpha','pause',()=>gate.promise);
  const requests=Promise.allSettled(['approve','retry'].map(action=>s.handle('owner',ref,{action,job:action==='approve'?job:retry})));
  const clock=t.mock.method(Date,'now',()=>expiry+1);
  gate.resolve();
  await block;
  const results=await requests;
  clock.mock.restore();
  assert.deepEqual(results.map(r=>r.status),['rejected','rejected']);
  assert.deepEqual(db.prepare('SELECT state FROM memory_jobs ORDER BY rowid').all().map(r=>r.state),['review','failed']);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
});

test('byte limit includes the envelope and escapes; pending manual saves expire on restart',async t=>{
  const {w,db,inputs,open}=await setup(t,['first','second','third']);
  const source=w.source('Alpha','m0');
  const prefix='雪"\\';
  const size=Buffer.byteLength(JSON.stringify({messages:[{...source,text:prefix}]}));
  const exact=prefix+'a'.repeat(20000-size);
  const update=db.prepare('UPDATE messages SET payload=? WHERE id=?');
  update.run(JSON.stringify({text:exact}),'m0');
  update.run(JSON.stringify({text:exact+'b'}),'m1');
  await w.execute('Alpha',w.enqueue('Alpha'));
  assert.equal(Buffer.byteLength(inputs[0]),20000);
  const later=w.enqueue('Alpha');
  assert.equal(db.prepare("SELECT count(*) n FROM memory_jobs WHERE state='oversize'").get().n,1);
  await w.execute('Alpha',later);
  const pending=w.enqueue('Alpha','m2');
  await w.shutdown();
  const restarted=open();
  try{
    assert.equal(restarted.db.prepare('SELECT state FROM memory_jobs WHERE id=?').get(pending).state,'cancelled');
    new MemoryScheduler(restarted).tick();
    await restarted.shutdown();
    assert.equal(inputs.length,2);
  }finally{restarted.repo.close()}
});

test('oversize messages are surfaced once and do not block later sources',async t=>{
  const {w,db,inputs,open}=await setup(t,['雪'.repeat(15000),'\n'.repeat(11000)+'x','later']);
  const job=w.enqueue('Alpha');
  assert.deepEqual(db.prepare('SELECT message FROM memory_source_map WHERE job=?').all(job).map(r=>r.message),['m2']);
  await w.execute('Alpha',job);
  assert.equal(db.prepare("SELECT count(*) n FROM memory_jobs WHERE state='oversize'").get().n,2);
  assert.equal(inputs.length,1);
  assert.ok(Buffer.byteLength(inputs[0])<=20000);
  await w.shutdown();
  const restarted=open();
  try{
    new MemoryScheduler(restarted).tick();
    await restarted.shutdown();
    assert.equal(inputs.length,1);
  }finally{restarted.repo.close()}
});

test('import boundary survives revision, pending jobs, manual save and scheduler',async t=>{
  const {w,db,act,inputs}=await setup(t,['archive-only']);
  const job=w.enqueue('Alpha');
  db.exec("UPDATE messages SET source_ordinal=0 WHERE id='m0'");
  assert.equal(w.pending('Alpha').length,0);
  await assert.rejects(act({action:'save',message:'m0'}));
  await assert.rejects(w.execute('Alpha',job));
  db.exec("UPDATE messages SET revision=revision+1 WHERE id='m0'");
  assert.equal(w.enqueue('Alpha'),undefined);
  assert.equal(inputs.length,0);
});
test('unverified OB buckets are invisible even without migration tags',async t=>{
  const {w,act}=await setup(t,['new']);
  await w.manager.run('Alpha','untrusted',ob=>ob.hold('isolatedlegacy','Legacy','person',6,'old'));
  assert.deepEqual((await act({action:'view'})).items,[]);
  assert.deepEqual((await act({action:'search',query:'isolatedlegacy'})).items,[]);
});

test('host-reviewed local bucket stays out of prompts and loses visibility after drift',async t=>{
  const {w,s,ref,act}=await setup(t,['island']);
  const bucket=await w.manager.run('Alpha','legacy',async ob=>{
    await ob.hold('island invitation','Visitor','person',6,'import');
    const [entry]=await ob.list();
    await ob.anchor(entry.id,true);
    return ob.get(entry.id);
  });
  const digest=w.digest('Alpha',bucket);
  await assert.rejects(w.reviewLegacy('Alpha',bucket.id,'wrong','local'));
  await w.reviewLegacy('Alpha',bucket.id,digest,'local');
  const result=await act({action:'view'});
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].anchor,true);
  assert.equal(result.items[0].category,4);
  const context={messages:[{role:'user',content:'island'}],tokens:{memory:0}};
  await s.recall('owner',{...ref,message:'m0'},'t0',randomUUID(),'island',context,AbortSignal.timeout(5000));
  assert.equal(context.tokens.memory,0);
  await w.manager.run('Alpha','drift',ob=>ob.update(bucket.id,{content:'modified outside review'}));
  assert.deepEqual((await act({action:'view'})).items,[]);
});

test('new processes reject old jobs and restore a frozen database and OB root together',async()=>{
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const {cpSync,readFileSync,writeFileSync,readdirSync}=await import('node:fs');
  const root=mkdtempSync(join(tmpdir(),'memory-cold-'));
  const run=(dir,phase)=>{
    const child=spawnSync(process.execPath,[fileURLToPath(new URL('./memory-restart.mjs',import.meta.url)),dir,phase],{encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);
  };
  run(root,'seed');
  run(root,'resume');
  const copy=mkdtempSync(join(tmpdir(),'memory-recovered-'));
  cpSync(root,copy,{recursive:true});
  // Offline relocation of the generated synthetic configuration only.
  for(const entry of readdirSync(join(copy,'vaults'))){
    const config=join(copy,'vaults',entry,'config.yaml');
    const value=JSON.parse(readFileSync(config,'utf8'));
    assert.equal(value.buckets_dir,join(root,'vaults',entry,'vault'));
    value.buckets_dir=join(copy,'vaults',entry,'vault');
    writeFileSync(config,JSON.stringify(value));
  }
  run(copy,'restored');
});

test('import consent requires exact role, space, bucket and unchanged digest',async t=>{
  const {w,db,s,ref,act,config}=await setup(t,['island']);
  const row=await w.manager.run('Alpha','import',async ob=>{
    await ob.hold('island invitation','Visitor','person',6,'import');
    const [item]=await ob.list();
    await ob.anchor(item.id,true);
    return ob.get(item.id);
  });
  await w.reviewLegacy('Alpha',row.id,w.digest('Alpha',row),'local');
  const {space}=db.prepare("SELECT space FROM memory_runtime_registry WHERE role_id='Alpha'").get();
  const grant={role:'Alpha',space,ids:new Set([row.id])};
  const recall=async()=>{
    const ctx={messages:[{role:'user',content:'island'}],tokens:{memory:0}};
    await s.recall('owner',{...ref,message:'m0'},'t0',randomUUID(),'island',ctx,AbortSignal.timeout(5000));
    return ctx.tokens.memory;
  };
  for(const mismatch of [{role:'Gamma'},{space:randomUUID()},{ids:new Set()}]){
    config.approvedImport={...grant,...mismatch};
    assert.equal((await act({action:'view'})).items[0].localOnly,true);
    assert.equal(await recall(),0);
  }
  config.approvedImport=grant;
  assert.ok(await recall()>0);
  await w.manager.run('Alpha','drift',ob=>ob.update(row.id,{content:'island modified'}));
  assert.equal(await recall(),0);
});

test('A new exact save supersedes a stale source without asking OB to duplicate or edit its bucket',async t=>{
  const text='Cedar clinic Thursday';
  const {act,db,w}=await setup(t,[text,text]);
  const id=(await act({action:'save',message:'m0'})).items[0].id;
  db.prepare("UPDATE messages SET revision=revision+1,payload=? WHERE id='m0'").run(JSON.stringify({text:'Moved to Friday'}));
  assert.equal((await act({action:'view'})).items[0].readable,false);
  const result=await act({action:'save',message:'m1'});
  assert.deepEqual(result.items.map(item=>[item.id,item.readable,item.sourceIds]),[[id,true,['m1']]]);
  assert.deepEqual((await act({action:'exportMemories'})).memories.map(row=>row.content),[text]);
  assert.equal((await w.manager.run('Alpha','verify',ob=>ob.list())).length,1);
  db.exec("UPDATE messages SET deleted=1 WHERE id='m1'");
  assert.equal((await act({action:'view'})).items[0].readable,false);
  assert.deepEqual((await act({action:'exportMemories'})).memories,[]);
});
