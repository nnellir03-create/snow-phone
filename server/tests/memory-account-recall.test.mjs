import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';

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
