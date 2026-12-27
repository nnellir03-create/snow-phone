import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,unlinkSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {hash} from '../dist/memory/ob.js';
import {sourceRow} from '../dist/memory/vault-index.js';

const role='Alpha';
const bucket=(id,domain='event')=>({id,title:'Title',content:'Synthetic island event '+id,domain:[domain],
  tags:['island'],importance:6,anchor:false,pinned:false,archived:false,created:'2026-01-01',hidden:false});
const approved=bucket('000000000001');
const alias=bucket('000000000002','ghost_self');
const unapproved=bucket('000000000003');
const repoRows=[approved,alias,unapproved];

function synthetic(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'consent-')));
  const account=randomUUID(),generation=randomUUID(),space=randomUUID();
  mkdirSync(join(root,'approved-recall'));
  const filename=join(root,'approved-recall',account+'.json');
  const repo=new ProfileRepository(join(root,'fixture.sqlite3'));
  const cfg={root:join(root,'memory')};
  const writer=new MemoryWriter(repo,cfg,{extract(){assert.fail('No model extraction')}});
  t.after(async()=>{
    try{await writer.shutdown()}finally{
      repo.close();
      rmSync(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const db=writer.db;
  db.exec("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{\"behavior0\":true,\"behavior1\":false}','remaining-app')");
  for(const [i,name] of [role,'Beta'].entries()){
    db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(name,i);
    db.prepare('INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)').run(name,i?randomUUID():space);
    db.prepare('INSERT INTO memory_settings VALUES(?,?)').run(name,JSON.stringify({read:true,organize:false,interval:20,
      idle:10,count:6,retrieve:true,write:false,budget:1200,review:true,retry:false}));
    db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,0,1,'user',?,'{\"text\":\"island\",\"createdAt\":1}')").run('m'+i,name,'t'+i);
  }
  const rows=structuredClone(repoRows);
  writer.manager.run=async(_name,_job,action)=>action({health:async()=>{},list:async()=>rows,search:async()=>rows});
  const service=new MemoryService(writer);
  const bind=name=>service.bind('owner',randomUUID(),name,Date.now()+60000,1);
  const ref=bind(role);
  const view=async()=> (await service.handle('owner',ref,{action:'view'})).items;
  async function recall(own=true,signal=AbortSignal.timeout(5000)){
    const context={messages:[{role:'user',content:'island'}],tokens:{memory:0}};
    const validate=await service.recall('owner',{...(own?ref:bind('Beta')),message:own?'m0':'m1'},own?'t0':'t1',
      randomUUID(),'island',context,signal);
    return {validate,texts:context.messages.slice(0,-1).map(x=>JSON.parse(x.content.split('\n').at(-1)).memory)};
  }
  const expected=new Map([approved,alias].map(r=>[r.id,writer.digest(role,r)]));
  const write=record=>writeFileSync(filename,JSON.stringify(record),{mode:0o600});
  return {root,writer,db,account,generation,space,expected,rows,cfg,write,filename,recall,view,service};
}

test('A trusted host review is consumed only alongside a matching local decision',async t=>{
  const {writer,space,cfg,recall}=synthetic(t);
  cfg.accountRecall=()=>({role,space,digests:new Map([[approved.id,writer.digest(role,approved)]])});
  assert.deepEqual((await recall()).texts,[]);
  writer.recordDecision(role,approved,'local');
  assert.deepEqual((await recall()).texts,[approved.content]);
});

async function ownerFixture(t){
  const f=synthetic(t);
  const {accountRecall,prepareAccountRecall}=await import('../dist/memory/account-recall.js');
  const {root,writer,account,generation,expected,rows,cfg,write,service,view}=f;
  Object.assign(cfg,accountRecall(root,account,generation));
  const calls=[];
  const ob={health:async()=>{},list:async()=>structuredClone(rows),search:async()=>structuredClone(rows),
    update:async(id,patch,check)=>{
      check?.();
      calls.push(id);
      const i=rows.findIndex(r=>r.id===id);
      rows[i]={...rows[i],...patch,domain:patch.domain?[patch.domain]:rows[i].domain,tags:patch.tags?.split(',').filter(Boolean)??rows[i].tags};
    }};
  writer.manager.run=async(_role,_job,action)=>action(ob);
  const grant=await prepareAccountRecall(writer,account,generation,role,expected);
  write(grant);
  const ref=service.bind('owner',randomUUID(),role,Date.now()+60000,1);
  const run=op=>service.handle('owner',ref,op);
  const current=async(id=approved.id)=>(await view()).find(r=>r.id===id);
  const edit=({id,title,text,date,category,legacyRevision},patch={})=>
    run({action:'edit',legacyRevision,item:{id,title,text,date,category,...patch}});
  const authorize=({id,legacyRevision})=>run({action:'reauthorize',id,legacyRevision});
  function oldEdit(content){
    rows[0]={...rows[0],content};
    writer.recordDecision(role,rows[0],'local');
  }
  return {...f,calls,ob,grant,run,current,edit,authorize,oldEdit};
}

test('Owner edits preserve reviewed account recall across saves, reopen and host revocation',async t=>{
  const {edit,current,recall,filename,writer,rows,root,account,generation,cfg,write,grant,db}=await ownerFixture(t);
  const original=readFileSync(filename);
  let row=await current();
  const early=await recall();
  for(const text of ['Second island visit','Third island visit']){
    const result=await edit(row,{text});
    const saved=result.items.find(r=>r.id===row.id);
    assert.equal(saved.readable,true);
    assert.equal(saved.localOnly,false);
    assert.notEqual(saved.legacyRevision,row.legacyRevision);
    assert.equal(saved.text,text);
    await assert.rejects(edit(row,{text:'Stale island edit'}),{code:'memory_stale'});
    row=await current();
    assert.equal(row.readable,true);
    assert.deepEqual((await recall()).texts,[text,alias.content]);
  }
  assert.throws(early.validate,{code:'memory_stale'});
  assert.deepEqual(readFileSync(filename),original);
  assert.equal(writer.clearance(role,rows[0]),'local');
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
  const {accountRecall}=await import('../dist/memory/account-recall.js');
  Object.assign(cfg,accountRecall(root,account,generation));
  assert.equal((await current()).readable,true);
  const warmed=[];
  writer.manager.startup=async name=>warmed.push(name);
  write({...grant,records:grant.records.slice(0,1)});
  await writer.warmAccountRecall();
  assert.deepEqual(warmed,[role]);
  const last=await recall();
  assert.deepEqual(last.texts,[row.text]);
  unlinkSync(filename);
  assert.throws(last.validate,{code:'memory_stale'});
  assert.deepEqual((await recall()).texts,[]);
  assert.equal((await current()).legacyRevision,undefined);
  write({...grant,records:[{id:row.id,digest:'0'.repeat(64)}]});
  assert.equal((await current()).readable,false);
  Object.assign(cfg,accountRecall(root,account,randomUUID()));
  assert.equal((await current()).legacyRevision,undefined);
});

test('Owner saving a displayed default date or category alias is a read-only no-op',async t=>{
  const {root,calls,current,edit,rows}=await ownerFixture(t);
  const before=readdirSync(root,{recursive:true}).sort();
  for(const id of [approved.id,alias.id]){
    const row=await current(id);
    await edit(row);
    assert.deepEqual(await current(id),row);
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(rows,repoRows);
  assert.deepEqual(readdirSync(root,{recursive:true}).sort(),before);
});

test('Owner date-only edits retain the exact imported category, text and non-date tags across saves',async t=>{
  const {current,edit,rows,recall}=await ownerFixture(t);
  for(const date of ['2026-02-03','2026-03-04']){
    await edit(await current(alias.id),{date});
    assert.deepEqual(rows[1],{...alias,tags:[...alias.tags,'date:'+date]});
    const saved=await current(alias.id);
    assert.equal(saved.date,date);
    assert.equal(saved.category,5);
    assert.equal(saved.readable,true);
    assert.deepEqual((await recall()).texts,[approved.content,alias.content]);
  }
});

test('Owner can reauthorize a private legacy category alias without exposing it during the edit',async t=>{
  const {writer,current,edit,authorize,rows,recall}=await ownerFixture(t);
  rows[1].content='Private island alias';
  writer.recordDecision(role,rows[1],'local');
  const local=await current(alias.id);
  assert.equal(local?.canReauthorize,true);
  assert.equal(local.category,5);
  await edit(local,{date:'2026-01-08'});
  assert.deepEqual(rows[1].domain,alias.domain);
  assert.deepEqual((await recall()).texts,[approved.content]);
  await authorize(await current(alias.id));
  assert.deepEqual((await recall()).texts,[approved.content,rows[1].content]);
});

test('Warm recall rechecks an equal-size owner receipt replacement while the host receipt stays unchanged',async t=>{
  const {current,edit,recall,root,account}=await ownerFixture(t);
  await edit(await current(),{text:'Revised island event'});
  const file=join(root,'owner-recall',account+'.json');
  const stamp=new Date('2026-01-01T00:00:00Z');
  utimesSync(file,stamp,stamp);
  const loaded=await recall();
  assert.deepEqual(loaded.texts,['Revised island event',alias.content]);
  const raw=readFileSync(file,'utf8'),grant=JSON.parse(raw);
  grant.records[0].digest='0'.repeat(64);
  assert.equal(JSON.stringify(grant).length,raw.length);
  writeFileSync(file,JSON.stringify(grant));
  utimesSync(file,stamp,stamp);
  assert.throws(loaded.validate,{code:'memory_stale'});
  assert.deepEqual((await recall()).texts,[alias.content]);
  writeFileSync(file,raw);
  assert.equal((await current()).readable,true);
  unlinkSync(file);
  assert.equal((await current()).readable,false);
});

for(const when of ['before dispatch','before reauthorization','after readback'])
  test('Legacy owner action rejects an indexed file replaced '+when,async t=>{
    const {root,ob,calls,current,edit,authorize,oldEdit,recall}=await ownerFixture(t);
    if(when==='before reauthorization')oldEdit('Earlier island edit');
    const row=await current();
    const file=join(root,'synthetic-source.md');
    writeFileSync(file,'first');
    const {list,update}=ob;
    let reads=0;
    ob.list=async()=>{
      const rows=await list();
      sourceRow(root,file,hash('first'),rows[0]);
      if(++reads===(when==='after readback'?2:1)&&when!=='before dispatch')writeFileSync(file,'other');
      return rows;
    };
    if(when==='before dispatch')ob.update=async(...args)=>{writeFileSync(file,'other');await update(...args)};
    const action=when==='before reauthorization'?authorize(row):edit(row,{text:'New island version'});
    await assert.rejects(action,{code:'memory_stale'});
    if(when!=='after readback')assert.deepEqual(calls,[]);
    if(when!=='before dispatch')assert.deepEqual((await recall()).texts,[alias.content]);
  });

test('Owner reauthorizes one previously edited local version without granting other entries',async t=>{
  const {writer,current,edit,authorize,oldEdit,recall,rows,calls,filename}=await ownerFixture(t);
  writer.recordDecision(role,unapproved,'local');
  const original=readFileSync(filename);
  oldEdit('Changed island memory');
  const old=await current();
  assert.equal(old.readable,false);
  assert.equal(old.canReauthorize,true);
  assert.match(old.legacyRevision,/^[a-f0-9]{64}$/);
  await edit(old,{title:'Edited again'});
  const latest=await current();
  assert.equal(latest.readable,false);
  assert.equal(latest.canReauthorize,true);
  await assert.rejects(authorize(old),{code:'memory_stale'});
  const other=await current(unapproved.id);
  assert.equal(other.legacyRevision,undefined);
  await assert.rejects(authorize({...other,legacyRevision:latest.legacyRevision}),{code:'memory_local_only'});
  await assert.rejects(edit({...other,legacyRevision:latest.legacyRevision}),{code:'memory_local_only'});
  assert.deepEqual((await recall()).texts,[alias.content]);
  const saved=(await authorize(latest)).items.find(r=>r.id===approved.id);
  assert.equal(saved.readable,true);
  assert.equal(saved.canReauthorize,undefined);
  assert.equal((await current(unapproved.id)).readable,false);
  assert.deepEqual((await recall()).texts,[rows[0].content,alias.content]);
  assert.deepEqual(calls,[approved.id]);
  assert.deepEqual(readFileSync(filename),original);
  await edit(saved,{text:'New island detail',date:'2026-03-04',category:1});
  assert.equal((await current()).readable,true);
  assert.equal((await current()).date,'2026-03-04');
});

test('Owner review checks the current role switches, visibility and host scope on every request',async t=>{
  const {oldEdit,authorize,current,rows,db,filename,writer,edit,grant,write}=await ownerFixture(t);
  oldEdit('Changed island body');
  const row=await current();
  for(const key of ['hidden','archived']){
    rows[0][key]=true;
    assert.equal((await current()).canReauthorize,undefined);
    await assert.rejects(authorize(row));
    rows[0][key]=false;
  }
  db.exec("UPDATE memory_settings SET value=json_set(value,'$.read',json('false')) WHERE role_id='Alpha'");
  assert.equal((await current()).canReauthorize,undefined);
  await assert.rejects(authorize(row));
  db.exec("UPDATE memory_settings SET value=json_set(value,'$.read',json('true')) WHERE role_id='Alpha'");
  write({...grant,records:grant.records.slice(1)});
  assert.equal((await current()).legacyRevision,undefined);
  await assert.rejects(authorize(row),{code:'memory_local_only'});
  write(grant);
  rows[0].domain=['fiction'];
  writer.recordDecision(role,rows[0],'local');
  const fiction=await current();
  assert.equal(fiction.canReauthorize,undefined);
  await assert.rejects(authorize(fiction));
  unlinkSync(filename);
  await assert.rejects(edit(row,{text:'No permission'}),{code:'memory_local_only'});
});

test('Owner edit rechecks the approved version at dispatch and after an in-flight revocation',async t=>{
  const {current,ob,edit,filename,write,grant,calls,recall}=await ownerFixture(t);
  const row=await current(),update=ob.update;
  ob.update=async(...args)=>{unlinkSync(filename);await update(...args)};
  await assert.rejects(edit(row,{text:'Blocked island update'}));
  assert.deepEqual(calls,[]);
  write(grant);
  ob.update=async(...args)=>{await update(...args);unlinkSync(filename)};
  await assert.rejects(edit(row,{text:'Stored island update'}));
  assert.equal((await current()).text,'Stored island update');
  assert.deepEqual((await recall()).texts,[]);
  write(grant);
  assert.equal((await current()).readable,false);
  assert.equal((await current()).canReauthorize,true);
});

test('Owner editing local-only text back to a previously approved value still has to opt in',async t=>{
  const {oldEdit,current,edit,recall,authorize}=await ownerFixture(t);
  for(const text of [approved.content,'Another approved island version']){
    oldEdit('Local island draft');
    await edit(await current(),{text});
    const row=await current();
    assert.equal(row.text,text);
    assert.equal(row.readable,false);
    assert.deepEqual((await recall()).texts,[alias.content]);
    await authorize(row);
    assert.equal((await current()).readable,true);
    await edit(await current(),{text:'Another approved island version'});
  }
});

for(const loss of ['after saving','during the write','while editing another entry with a reduced host scope'])
  test('Local draft matching host text survives receipt loss '+loss,async t=>{
    const {oldEdit,current,edit,authorize,recall,root,account,generation,cfg,write,grant,ob,writer,service,rows}=await ownerFixture(t);
    const file=join(root,'owner-recall',account+'.json');
    oldEdit('Private island draft');
    if(loss==='during the write'){
      const update=ob.update;
      ob.update=async(...args)=>{await update(...args);unlinkSync(file)};
    }
    await edit(await current(),{text:approved.content});
    if(loss==='after saving')unlinkSync(file);
    if(loss.startsWith('while')){
      write({...grant,records:grant.records.slice(1)});
      assert.equal((await current()).legacyRevision,undefined);
      await edit(await current(alias.id),{text:'Other island update'});
      write(grant);
    }
    const {accountRecall}=await import('../dist/memory/account-recall.js');
    for(const reopen of [false,true]){
      if(reopen)Object.assign(cfg,accountRecall(root,account,generation));
      assert.equal(writer.reviewed(role,approved.id),false);
      assert.equal((await current()).readable,false);
      assert.equal((await current()).canReauthorize,true);
      assert.deepEqual(service.modelRows(role,rows).map(row=>row.id),[alias.id]);
      assert.deepEqual(service.modelRows(role,[rows[0]]),[]);
      assert.deepEqual((await recall()).texts,[rows[1].content]);
    }
    const draft=await current();
    await authorize(draft);
    assert.equal((await current()).readable,true);
    assert.deepEqual((await recall()).texts,[approved.content,rows[1].content]);
    await assert.rejects(edit(draft,{text:'Stale island form'}),{code:'memory_stale'});
    unlinkSync(file);
    assert.equal((await current()).readable,false);
    await authorize(await current());
    assert.equal((await current()).readable,true);
  });

test('Interrupted owner save back to host text requires confirmation after host restoration',async t=>{
  const {current,edit,authorize,recall,ob,filename,write,grant}=await ownerFixture(t);
  await edit(await current(),{text:'Revised island version'});
  const update=ob.update;
  ob.update=async(...args)=>{await update(...args);unlinkSync(filename)};
  await assert.rejects(edit(await current(),{text:approved.content}),{code:'memory_stale'});
  write(grant);
  const row=await current();
  assert.equal(row.readable,false);
  assert.deepEqual((await recall()).texts,[alias.content]);
  await authorize(row);
  assert.equal((await current()).readable,true);
});

async function interruptedConfirmation(t,repeat){
  const {oldEdit,current,edit,authorize,recall,cfg,filename,write,grant,root,account,generation,service,rows}=await ownerFixture(t);
  oldEdit('Private island draft');
  await edit(await current(),{text:approved.content});
  if(repeat){
    await authorize(await current());
    assert.equal((await current()).readable,true);
    unlinkSync(join(root,'owner-recall',account+'.json'));
    assert.equal((await current()).readable,false);
  }
  const original=cfg.accountRecall;
  cfg.accountRecall=()=>{
    const review=original();
    return review&&{...review,ownerVersion:(...args)=>{
      const version=review.ownerVersion(...args);
      return version&&{...version,save(value){version.save(value);unlinkSync(filename)}};
    }};
  };
  await assert.rejects(authorize(await current()),{code:'memory_stale'});
  cfg.accountRecall=original;
  write(grant);
  assert.deepEqual(service.modelRows(role,rows).map(row=>row.id),[alias.id]);
  const {accountRecall}=await import('../dist/memory/account-recall.js');
  Object.assign(cfg,accountRecall(root,account,generation));
  const draft=await current();
  assert.equal(draft.readable,false);
  assert.equal(draft.canReauthorize,true);
  assert.deepEqual((await recall()).texts,[alias.content]);
  await authorize(draft);
  assert.equal((await current()).readable,true);
  assert.deepEqual((await recall()).texts,[approved.content,alias.content]);
  await assert.rejects(edit(draft,{text:'Stale island edit'}),{code:'memory_stale'});
}

test('Interrupted owner confirmation stays private even when the matching positive receipt returns',
  t=>interruptedConfirmation(t,false));
test('Interrupted owner reconfirmation after receipt loss cannot reuse the previous approval',
  t=>interruptedConfirmation(t,true));

test('Owner cannot overwrite a reviewed OB entry when its saved approvals are damaged',async t=>{
  const {root,account,calls,current,edit}=await ownerFixture(t);
  const row=await current();
  mkdirSync(join(root,'owner-recall'),{mode:0o700});
  const file=join(root,'owner-recall',account+'.json');
  writeFileSync(file,'{',{mode:0o600});
  await assert.rejects(edit(row,{text:'Uncommitted change'}),{code:'memory_review_failed'});
  assert.deepEqual(calls,[]);
  assert.equal((await current()).text,row.text);
  assert.equal(readFileSync(file,'utf8'),'{');
});

test('Owner draft matching old text stays private if its approval file becomes unreadable',async t=>{
  const {root,account,current,oldEdit,edit,recall}=await ownerFixture(t);
  oldEdit('Island draft kept local');
  await edit(await current(),{text:approved.content});
  assert.equal((await current()).readable,false);
  writeFileSync(join(root,'owner-recall',account+'.json'),'{');
  assert.equal((await current()).readable,false);
  assert.ok(!(await recall()).texts.includes(approved.content));
});

test('Owner can restore a previously edited archive and unforget it without authorizing it',async t=>{
  const {oldEdit,current,run,ob,rows,authorize}=await ownerFixture(t);
  oldEdit('Archived island note');
  rows[0].archived=rows[0].hidden=true;
  ob.restore=async id=>{assert.equal(id,approved.id);rows[0].archived=false};
  ob.update=async(id,patch,check)=>{check?.();assert.equal(id,approved.id);assert.equal(patch.dont_surface,0);rows[0].hidden=false};
  for(const action of ['archive','forget']){
    const row=await current();
    assert.equal(row.canReauthorize,undefined);
    const op={action,id:row.id,value:false,legacyRevision:row.legacyRevision};
    await assert.rejects(run({...op,legacyRevision:'0'.repeat(64)}),{code:'memory_stale'});
    await run(op);
    assert.equal((await current()).readable,false);
  }
  const visible=await current();
  assert.equal(visible.canReauthorize,true);
  await authorize(visible);
  assert.equal((await current()).readable,true);
});

test('Owner edits never authorize different tags returned by the storage provider',async t=>{
  const {ob,rows,current,edit,recall}=await ownerFixture(t);
  const update=ob.update;
  ob.update=async(...args)=>{await update(...args);rows[0].tags.push('unexpected')};
  await assert.rejects(edit(await current(),{text:'New island note'}),{code:'memory_change_unconfirmed'});
  assert.deepEqual((await recall()).texts,[alias.content]);
});

test('Host consent can recall exact approved imports without enabling writes or new content',async t=>{
  const {root,writer,db,account,generation,expected,rows,cfg,write,filename,recall,view}=synthetic(t);
  const {accountRecall,prepareAccountRecall}=await import('../dist/memory/account-recall.js');
  Object.assign(cfg,accountRecall(root,account,generation));
  const before=writer.permissions(role);
  const grant=await prepareAccountRecall(writer,account,generation,role,expected);
  assert.deepEqual(writer.permissions(role),before);
  assert.equal(writer.permissions(role).auto,false);
  assert.deepEqual((await recall()).texts,[]);
  write(grant);
  assert.equal((await view()).find(x=>x.id===alias.id).category,5);
  assert.deepEqual((await view()).map(x=>x.localOnly),[false,false]);
  const first=await recall();
  assert.deepEqual(first.texts,[approved.content,alias.content]);
  first.validate();
  unlinkSync(filename);
  assert.throws(first.validate,e=>e.code==='memory_stale');
  assert.deepEqual((await recall()).texts,[]);
  for(const mismatch of [{account:randomUUID()},{generation:randomUUID()},{role:'Beta'},{space:randomUUID()},{version:2}]){
    write({...grant,...mismatch});
    assert.deepEqual((await recall()).texts,[]);
  }
  writeFileSync(filename,'{');
  assert.deepEqual((await recall()).texts,[]);
  write(grant);
  writer.recordDecision('Beta',approved,'local');
  assert.deepEqual((await recall(false)).texts,[]);
  writer.recordDecision(role,unapproved,'local');
  assert.equal((await view()).find(x=>x.id===unapproved.id).localOnly,true);
  rows[0].content='Synthetic revised body';
  writer.recordDecision(role,rows[0],'local');
  assert.deepEqual((await recall()).texts,[alias.content]);
  assert.equal((await view()).find(x=>x.id===approved.id).localOnly,true);
  rows[1].hidden=true;
  assert.deepEqual((await recall()).texts,[]);
  rows[1].hidden=false;rows[1].archived=true;
  assert.deepEqual((await recall()).texts,[]);
  rows[1].archived=false;
  db.prepare("UPDATE memory_settings SET value=json_set(value,'$.read',json('false')) WHERE role_id=?").run(role);
  assert.deepEqual((await recall()).texts,[]);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
});

test('Only an approved and readable role warms the local OB runtime after restart',async t=>{
  const {writer,db,account,generation,expected,cfg,write,filename,root}=synthetic(t);
  const {accountRecall,prepareAccountRecall}=await import('../dist/memory/account-recall.js');
  Object.assign(cfg,accountRecall(root,account,generation));
  const grant=await prepareAccountRecall(writer,account,generation,role,expected);
  const warmed=[];
  writer.manager.run=async(name,_job,action)=>action({health:async()=>warmed.push(name)});
  const restart=async()=>{
    new MemoryService(writer);
    await new Promise(resolve=>setImmediate(resolve));
  };
  await restart();
  write({...grant,space:randomUUID()});
  await restart();
  write(grant);
  db.prepare("UPDATE memory_settings SET value=json_set(value,'$.read',json('false')) WHERE role_id=?").run(role);
  await restart();
  assert.deepEqual(warmed,[]);
  db.prepare("UPDATE memory_settings SET value=json_set(value,'$.read',json('true')) WHERE role_id=?").run(role);
  await restart();
  assert.deepEqual(warmed,[role]);
  unlinkSync(filename);
  await restart();
  assert.deepEqual(warmed,[role]);
});

for(const change of ['message revoked','read disabled','consent removed','turn aborted','startup failed']){
  test('Cold account startup releases no chat text after '+change,async t=>{
    const {writer,space,cfg,recall,db}=synthetic(t);
    writer.recordDecision(role,approved,'local');
    cfg.accountRecall=()=>({role,space,digests:new Map([[approved.id,writer.digest(role,approved)]])});
    const hold=Promise.withResolvers(),controller=new AbortController();
    const starts=[],queries=[];
    writer.manager.startup=(...args)=>{starts.push(args);return hold.promise};
    writer.manager.run=async(_name,_job,action)=>action({search:async query=>{
      queries.push(query);
      return [approved];
    }});
    const pending=recall(true,controller.signal);
    assert.deepEqual(starts,[[role]]);
    assert.deepEqual(queries,[]);
    if(change==='message revoked')db.exec("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id='m0'");
    if(change==='read disabled')db.prepare("UPDATE memory_settings SET value=json_set(value,'$.read',json('false')) WHERE role_id=?").run(role);
    if(change==='consent removed')cfg.accountRecall=()=>undefined;
    if(change==='turn aborted'){
      controller.abort();
      await assert.rejects(pending,e=>e.name==='AbortError');
      hold.resolve();
    }else{
      if(change==='startup failed')hold.reject(Error('Synthetic OB startup failure'));
      else hold.resolve();
      if(change==='message revoked')await assert.rejects(pending,e=>e.code==='memory_stale');
      else assert.deepEqual((await pending).texts,[]);
    }
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(queries,[]);
  });
}

test('Host review is atomic, rejects duplicate or stale items, and never promotes native or excluded records',async t=>{
  const {writer,db,account,generation,expected,rows}=synthetic(t);
  const {prepareAccountRecall}=await import('../dist/memory/account-recall.js');
  const review=want=>prepareAccountRecall(writer,account,generation,role,want);
  const count=()=>db.prepare('SELECT count(*) n FROM memory_clearance').get().n;
  await assert.rejects(review(new Map([...expected,[unapproved.id,'0'.repeat(64)]])));
  assert.equal(count(),0);
  rows.push(alias);
  await assert.rejects(review(expected));
  rows.pop();
  assert.equal(count(),0);
  for(const decision of ['native','excluded']){
    writer.recordDecision(role,alias,decision);
    await assert.rejects(review(expected));
    assert.equal(count(),1);
    assert.equal(writer.clearance(role,alias),decision);
  }
});
for(const mode of ['automatic','explicit'])test('Account '+mode+' recall never issues write references for approved imports',async t=>{
  const {accountRecall,prepareAccountRecall}=await import('../dist/memory/account-recall.js');
  const {root,writer,service,db,account,generation,expected,cfg,write}=synthetic(t);
  Object.assign(cfg,accountRecall(root,account,generation));
  write(await prepareAccountRecall(writer,account,generation,role,expected));
  db.exec("UPDATE app_records SET payload=json_set(payload,'$.behavior1',json('true')) WHERE id='settings'");
  db.prepare("UPDATE memory_settings SET value=json_set(value,'$.organize',json('true'),'$.write',json('true'),'$.review',json('false')) WHERE role_id=?").run(role);
  const binding={...service.bind('owner',randomUUID(),role,Date.now()+60000,1),message:'m0'};
  const attempt=randomUUID(),signal=AbortSignal.timeout(5000);
  const session=service.openTools('owner',binding,'t0',attempt);
  assert.ok(session.has('update_character_memory'));
  let items;
  if(mode==='automatic'){
    const context={messages:[{role:'user',content:'island'}],tokens:{memory:0}};
    const verify=await service.recall('owner',binding,'t0',attempt,'island',context,signal,session.track);
    verify();
    items=context.messages.slice(0,-1).map(row=>JSON.parse(row.content.split('\n').at(-1)));
  }else{
    const found=await session.use({name:'recall_character_memory',arguments:{query:'island'},callId:'lookup'},signal);
    assert.equal(found.status,'found');
    items=found.items;
  }
  assert.deepEqual(items.map(item=>item.memory??item.content),[approved.content,alias.content]);
  assert.equal(session.canCorrect(),false);
  assert.ok(items.every(item=>!Object.hasOwn(item,'ref')));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_write_records').get().n,0);
});

for(const mode of ['during lookup','before send','unchanged'])test('Concept results recheck imported evidence with consent '+mode,async t=>{
  const {accountRecall,prepareAccountRecall}=await import('../dist/memory/account-recall.js');
  const {root,writer,service,account,generation,expected,cfg,write,filename}=synthetic(t);
  Object.assign(cfg,accountRecall(root,account,generation));
  write(await prepareAccountRecall(writer,account,generation,role,expected));
  const binding={...service.bind('owner',randomUUID(),role,Date.now()+60000,1),message:'m0'};
  const session=service.openTools('owner',binding,'t0',randomUUID());
  service.conceptNetwork=async(_ob,ids)=>{
    assert.ok(ids.includes(approved.id)&&!ids.includes(unapproved.id));
    if(mode==='during lookup')unlinkSync(filename);
    return {nodes:[{id:'a',label:'island',buckets:[approved.id]},{id:'b',label:'sea',buckets:[approved.id]}],
      edges:[{source:'a',target:'b',weight:1}]};
  };
  const read=session.use({name:'explore_memory_network',arguments:{concept:'island'},callId:'concepts'},AbortSignal.timeout(5000));
  if(mode==='during lookup')return assert.rejects(read,{code:'memory_stale'});
  assert.deepEqual(await read,{status:'found',items:[{concept:'sea'}]});
  session.verify();
  assert.equal(session.canCorrect(),false);
  if(mode==='unchanged')return;
  unlinkSync(filename);
  assert.throws(session.verify,{code:'memory_stale'});
});

test('Owner readability tracks original reviewed digests even when display categories have aliases',async t=>{
  const {writer,cfg,space,expected,view,rows}=synthetic(t);
  cfg.accountRecall=()=>({role,space,digests:expected});
  writer.recordDecision(role,alias,'local');
  const current=async()=>(await view()).find(x=>x.id===alias.id);
  assert.equal((await current()).readable,true);
  rows.find(row=>row.id===alias.id).content+=' (changed)';
  assert.notEqual((await current())?.readable,true);
});
