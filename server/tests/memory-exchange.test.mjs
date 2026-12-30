import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {backup} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {operitFile,transferRequest} from '../dist/memory/exchange.js';
import {materials,materialRows} from '../dist/memory/catalog.js';

function data(){
  const a=randomUUID(),b=randomUUID(),createdAt=1700000000000;
  const item={contentType:'text',source:'external',credibility:0.85,importance:0.625,createdAt,updatedAt:createdAt+1000};
  return {version:'1.0',exportDate:createdAt+9999,memories:[
    {...item,uuid:a,title:'Cedar',content:'  Cedar is near the lake.\r\n',folderPath:null,tagNames:['Lake','水']},
    {...item,uuid:b,title:'A lake',content:'Bright lake at noon',folderPath:'Diary/Trips',tagNames:[]}
  ],links:[{sourceUuid:a,targetUuid:b,type:'explains',weight:0.5,description:'Visits'}]};
}
const preview=(f,file)=>f.action(transferRequest.parse({action:'previewImport',file}));
const load=async (f,file,p)=>f.action(transferRequest.parse({action:'importMemories',file,
  preview:(p??await preview(f,file)).preview,confirm:true}));
const approve=(f,batch)=>f.action({action:'reviewTransfer',batch,confirm:true});
const undo=(f,batch)=>f.action({action:'undoTransfer',batch,confirm:true});
const report=f=>f.action({action:'exportMemories'});
const sort=file=>file.memories.slice().sort((a,b)=>a.uuid.localeCompare(b.uuid));

for(const mutation of ['label','folder','link'])test('Account import undo refuses a later '+mutation+' for the whole batch',async t=>{
  const f=memoryFixture(t,{account:true}),file=data();
  const batch=(await load(f,file)).transfers[0].id;
  const view=await approve(f,batch);
  const [source,target]=view.items.map(i=>i.id);
  await f.action(mutation==='link'?{action:'spaceLink',space:'private:A',source,target,remove:false,type:'related',description:'Later',weight:0.5}:
    {action:'label',ids:[source],...mutation==='label'?{tags:['later']}:{folder:'Later'}});
  await assert.rejects(undo(f,batch),/memory_stale/);
  const after=await f.action({action:'view'});
  assert.equal(after.transfers[0].state,'active');
  assert.equal(after.items.filter(i=>!i.archived).length,2);
});

test('Shared import, review, export and undo follow the card space without exporting private facts',async t=>{
  const f=memoryFixture(t,{account:true,legacyStore:true}),file=data();
  f.configure({read:true,retrieve:true});
  const message=f.add('Private text');
  await f.action({action:'writeNote',request:randomUUID(),title:'Cedar',category:3,content:'Private text',folder:'',tags:[]});
  f.remember('Private text',{sources:[message]});
  const shared=(await f.action({action:'spaceCreate',name:'Lake'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:shared});
  const batch=(await load(f,file)).transfers[0].id;
  await approve(f,batch);
  assert.deepEqual(sort(await report(f)),sort(file));
  await f.action({action:'spaceBind',target:'private'});
  assert.equal((await report(f)).memories.length,1);
  await assert.rejects(undo(f,batch),/memory_stale/);
  await f.action({action:'spaceBind',target:'follow'});
  await undo(f,batch);
  assert.equal((await report(f)).memories.length,0);
});

test('Operit Android 1.0 identity, weights, timestamps, link direction, tags and whitespace round trip after explicit review',async t=>{
  const f=memoryFixture(t),file=data();
  const noVersion={...file};delete noVersion.version;
  assert.deepEqual(operitFile.parse(noVersion),file);
  const p=await preview(f,noVersion);
  assert.equal(p.accepted,2);
  assert.equal(p.links,1);
  assert.deepEqual(materials(f.writer,'A'),[]);
  const view=await load(f,file,p);
  assert.equal(view.transfers[0].state,'review');
  assert.equal(view.items.length,2);
  assert.ok(view.items.every(i=>!i.readable&&!i.sourceIds.length&&i.origin==='imported'));
  assert.equal((await report(f)).memories.length,0);
  assert.equal((await f.recall('Cedar')).text,'');
  const active=await approve(f,view.transfers[0].id);
  assert.equal(active.transfers[0].state,'active');
  assert.deepEqual(active.profile,[]);
  assert.ok(active.items.every(i=>i.readable));
  const r=await f.recall('Cedar',{tools:true});
  assert.match(r.text,/"origin":"imported"/);
  assert.equal(r.tool.canCorrect(),false);
  const exported=await report(f);
  assert.deepEqual(sort(exported),sort(file));
  assert.deepEqual(exported.links,file.links);
  assert.equal(exported.version,'1.0');
  assert.doesNotMatch(JSON.stringify(exported),/memory_settings|authorized|permissions|api_key|embedding|role_id/);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM memory_write_records').get().n,0);
  const again=await preview(f,file);
  assert.equal(again.accepted,0);
  assert.equal(again.duplicate,2);
  assert.equal(again.duplicateLinks,1);
  assert.equal((await load(f,file,again)).transfers.length,1);
  const other=f.service.bind('owner',randomUUID(),'B',Date.now()+60000,1);
  assert.deepEqual((await f.service.handle('owner',other,{action:'exportMemories'})).memories,[]);
  await assert.rejects(f.service.handle('owner',other,{action:'undoTransfer',batch:view.transfers[0].id,confirm:true}));
  const pool=materialRows(materials(f.writer,'A'));
  assert.equal((await undo(f,view.transfers[0].id)).items.length,0);
  assert.equal(f.service.modelRows('A',pool).length,0);
  assert.throws(r.verify);
  assert.equal((await preview(f,file)).conflict,2);
  assert.equal((await report(f)).links.length,0);
});
test('Malformed, extended, credential-bearing or version-incompatible transfer fields are rejected before a write',()=>{
  for(const mutate of [
    f=>f.version='2.0',f=>f.callerCardId='A',f=>f.memories[0].uuid='key',f=>f.memories[0].role='A',
    f=>f.memories[0].permissions={read:true},f=>f.memories[0].contentType='document',
    f=>f.memories[0].apiKey='not-a-key',f=>f.memories[0].vector=[1],f=>f.memories[0].credibility=2,
    f=>f.memories[0].updatedAt=100,f=>f.links[0].weight=-1,f=>f.links[0].grant=true,f=>f.exportDate='today'
  ]){
    const file=data();mutate(file);
    assert.equal(operitFile.safeParse(file).success,false);
  }
  assert.equal(transferRequest.safeParse({action:'importMemories',file:data(),preview:'0'.repeat(64)}).success,false);
});
test('Conflicting duplicate UUIDs, self links, dangling links and conflicting link metadata cannot silently win',async t=>{
  const f=memoryFixture(t),file=data(),first=file.memories[0],edge=file.links[0];
  file.memories.push({...first,title:'Wrong'});
  file.links.push({...edge,targetUuid:randomUUID()},{...edge,targetUuid:edge.sourceUuid});
  const result=await preview(f,file);
  assert.equal(result.accepted,1);
  assert.equal(result.conflict,2);
  assert.equal(result.links,0);
  assert.equal(result.missing,2);
  assert.equal(result.linkConflict,1);
  const next=data();
  next.links.push({...next.links[0],description:'Conflicting'});
  assert.equal((await preview(f,next)).linkConflict,2);
});
test('A modified file, switch of role, disabled read or changed source invalidates the preview',async t=>{
  const f=memoryFixture(t),file=data();
  const first=await preview(f,file);
  const other=f.service.bind('owner',randomUUID(),'B',Date.now()+60000,1);
  await assert.rejects(f.service.handle('owner',other,{action:'importMemories',file,preview:first.preview,confirm:true}));
  await assert.rejects(load(f,{...file,exportDate:file.exportDate+1},first));
  f.configure({read:false});
  await assert.rejects(load(f,file,first));
  f.configure({read:true});
  f.remember(file.memories[0].content,{hidden:true});
  await assert.rejects(load(f,file,first));
  assert.equal(materials(f.writer,'A').length,0);
});
test('Exports skip documents, unapproved legacy, hidden, inactive, revoked, inferred and retired data',async t=>{
  const f=memoryFixture(t);
  const id=f.add('First');
  const first=f.remember('First',{sources:[id]});
  const second=f.remember('Second');
  for(const item of [{archived:true},{hidden:true},{domain:'inference'},{domain:'fiction'}])f.remember('no',item);
  const legacy=f.remember('legacy');
  f.writer.recordDecision('A',legacy,'local');
  await f.action({action:'attachDocument',request:randomUUID(),title:'Doc',content:'Doc contents',folder:'',tags:[],authorized:true});
  await f.action({action:'label',ids:[first.id],folder:'Home',tags:['a']});
  await f.action({action:'connect',source:first.id,target:second.id,type:'causes',weight:0.7,description:'Explanation'});
  const exported=await report(f);
  assert.equal(exported.memories.length,2);
  assert.equal(exported.links.length,1);
  const item=exported.memories.find(m=>m.content==='First');
  assert.equal(exported.links[0].sourceUuid,item.uuid);
  assert.equal(item.folderPath,'Home');
  assert.deepEqual(item.tagNames,['a']);
  assert.equal((await preview(f,exported)).duplicate,2);
  f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(id);
  const remaining=await report(f);
  assert.equal(remaining.memories.length,1);
  assert.equal(remaining.links.length,0);
  const again=await preview(f,exported);
  assert.equal(again.conflict,1);
  assert.equal(again.accepted,0);
  const altered=structuredClone(exported);
  altered.memories.find(m=>m.content==='First').uuid=randomUUID();
  assert.equal((await preview(f,altered)).accepted,0);
  const newer=f.remember('Newer');
  await f.action({action:'connect',source:newer.id,target:second.id,type:'corrects',weight:1,description:''});
  assert.deepEqual((await report(f)).memories.map(m=>m.content),['Newer']);
});
test('Imported correction labels stay passive, and archiving either endpoint removes the connection',async t=>{
  const f=memoryFixture(t),file=data();file.links[0].type='corrects';
  const {id}=(await load(f,file)).transfers[0];
  const view=await approve(f,id);
  assert.equal(view.facts.edges.length,0);
  assert.equal(view.facts.retired.length,0);
  const ids=[view.items[0].id];
  const archived=await f.action({action:'archiveBatch',ids,archived:true});
  assert.deepEqual(archived.transfers[0].relations,[]);
  assert.equal((await report(f)).links.length,0);
  await f.action({action:'archiveBatch',ids,archived:false});
  assert.equal((await report(f)).links.length,1);
  f.configure({read:false});
  await undo(f,id);
  assert.equal(materials(f.writer,'A').length,0);
});

test('An approved import can be rolled back on a separate SQLite copy without touching the source',async t=>{
  const f=memoryFixture(t),file=data(),batch=(await load(f,file)).transfers[0].id;
  await approve(f,batch);
  const root=await mkdtemp(join(tmpdir(),'memory-transfer-copy-'));
  const path=join(root,'copy.sqlite3');
  await backup(f.db,path);
  const repo=new ProfileRepository(path);
  const writer=new MemoryWriter(repo,{}, {extract:assert.fail});
  writer.manager.run=async(_role,_key,fn)=>fn({list:async()=>[]});
  const service=new MemoryService(writer);
  try{
    const binding=service.bind('copy',randomUUID(),'A',Date.now()+60000,1);
    const copy={action:op=>service.handle('copy',binding,op)};
    assert.deepEqual(sort(await report(copy)),sort(file));
    assert.equal((await undo(copy,batch)).transfers[0].state,'undone');
    assert.equal((await report(copy)).memories.length,0);
    assert.deepEqual(writer.db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.deepEqual(sort(await report(f)),sort(file));
    assert.deepEqual((await report(f)).links,file.links);
    assert.equal((await f.action({action:'view'})).transfers[0].state,'active');
  }finally{await writer.shutdown();repo.close();await rm(root,{recursive:true,force:true});}
});
test('Verified imported links retain the original type and direction without native write references',async t=>{
  const f=memoryFixture(t),file=data(),batch=(await load(f,file)).transfers[0].id;
  await approve(f,batch);
  f.configure({advancedQueries:true,organize:true});
  const {tool}=await f.recall('hello',{tools:true});
  const result=await tool.use({name:'recall_character_memory',arguments:{title:'Cedar',linkType:'explains',direction:'out'},
    callId:randomUUID()},AbortSignal.timeout(2000));
  assert.equal(result.items[0].title,'A lake');
  assert.equal(result.items[0].link.type,'explains');
  assert.equal(result.items[0].ref,undefined);
  await undo(f,batch);
  assert.throws(tool.verify);
});

test('Pending link-only batches reserve their keys until review or undo without leaking into exports',async t=>{
  const f=memoryFixture(t),file=data();
  const start=await load(f,{...file,links:[]});
  await approve(f,start.transfers[0].id);
  const x=await load(f,file);
  assert.equal(x.transfers.length,2);
  const pending=x.transfers.find(b=>b.state==='review');
  assert.equal(pending.links,1);
  const p=await preview(f,file);
  assert.equal(p.links,0);
  assert.equal(p.duplicateLinks,1);
  assert.equal((await load(f,file,p)).transfers.length,2);
  assert.equal((await preview(f,{...file,links:[{...file.links[0],weight:0.25}]})).linkConflict,1);
  assert.deepEqual((await report(f)).links,[]);
  await undo(f,pending.id);
  assert.equal((await preview(f,file)).links,1);
  const queued=(await load(f,file)).transfers.find(b=>b.state==='review');
  await approve(f,queued.id);
  assert.deepEqual((await report(f)).links,file.links);
  const after=await undo(f,start.transfers[0].id);
  assert.deepEqual(after.transfers.find(b=>b.id===queued.id).relations,[]);
  const removed=f.db.prepare('SELECT manifest FROM memory_transfers WHERE role_id=? AND id=?').get('A',queued.id);
  assert.deepEqual(JSON.parse(removed.manifest).links,[]);
  assert.deepEqual((await report(f)).links,[]);
});

for(const mode of ['forgotten','archived','edited','unchanged','receipt','written','other role'])test('Approval revalidates all imported text after conflicting '+mode,async t=>{
  const f=memoryFixture(t),file=data();
  const loaded=await load(f,file),batch=loaded.transfers[0].id;
  const content=file.memories[0].content;
  if(mode==='written'){
    await f.action({action:'writeNote',request:randomUUID(),title:'New',content,category:1,folder:'',tags:[]});
  }else if(mode==='receipt'){
    const message=f.add(content);
    await f.action({action:'save',message});
    f.records.A.length=0;
  }else{
    const prior=f.remember(content,{role:mode==='other role'?'B':'A'});
    if(mode==='forgotten')await f.action({action:'forget',id:prior.id,value:true});
    if(mode==='archived')await f.action({action:'archiveBatch',ids:[prior.id],archived:true});
    if(mode==='edited')await f.action({action:'edit',item:{id:prior.id,title:'Updated',text:'New location.',category:1,date:''}});
  }
  if(mode==='other role'){
    assert.equal((await approve(f,batch)).transfers[0].state,'active');
    return;
  }
  await assert.rejects(approve(f,batch),e=>e.status===409&&e.code==='memory_stale');
  const view=await f.action({action:'view'});
  assert.equal(view.transfers[0].state,'review');
  assert.ok(view.items.filter(i=>i.origin==='imported').every(i=>!i.readable));
  assert.ok(!(await report(f)).memories.some(m=>m.uuid===file.memories[0].uuid||m.uuid===file.memories[1].uuid));
  if(!['unchanged','written'].includes(mode))assert.doesNotMatch((await f.recall('Cedar')).text,/near the lake/);
  assert.equal((await undo(f,batch)).transfers[0].state,'undone');
  const fresh=await preview(f,file);
  assert.equal(fresh.accepted,1);
  assert.equal(fresh.links,0);
});
test('Pending external records have a separate review state and cannot be archived as approved material',async t=>{
  const f=memoryFixture(t),file=data();
  const view=await load(f,file);
  assert.ok(view.items.every(i=>!i.hidden&&i.pendingImport&&!i.readable));
  await assert.rejects(f.action({action:'archiveBatch',ids:[view.items[0].id],archived:true}));
  const ok=await approve(f,view.transfers[0].id);
  assert.ok(ok.items.every(i=>!i.hidden&&!i.pendingImport&&i.readable));
});

for(const action of ['reviseNote','replaceDocument','removeDocument','unrelated'])for(const first of [false,true])
  test('A pending Operit batch cannot outlive a matching material change: '+action+', first approval='+first,async t=>{
    const f=memoryFixture(t),file=data();
    const batch=(await load(f,file)).transfers[0].id;
    const original=file.memories[0].content.trim().toLowerCase().replaceAll(' ','   ');
    const request=randomUUID(),ref={id:'material-'+request,version:1};
    const note=action==='reviseNote'||action==='unrelated',conflict=action!=='unrelated';
    const fields={title:'Local copy',folder:'',tags:[]};
    const content=conflict?original:'Some unrelated note';
    await f.action(note?{action:'writeNote',...fields,request,category:1,content}:
      {action:'attachDocument',...fields,request,authorized:true,content});
    if(first&&conflict)await assert.rejects(approve(f,batch),e=>e.status===409&&e.code==='memory_stale');
    if(note)await f.action({action:'reviseNote',...fields,...ref,content:'A newer statement',category:1});
    else if(action==='replaceDocument')await f.action({action,...fields,...ref,content:'Newer document',authorized:true});
    else await f.action({action,...ref,confirm:true});
    if(!conflict){
      assert.equal((await approve(f,batch)).transfers[0].state,'active');
      return;
    }
    for(let i=0;i<2;i++)await assert.rejects(approve(f,batch),e=>e.status===409&&e.code==='memory_stale');
    const view=await f.action({action:'view'});
    assert.equal(view.transfers[0].state,'review');
    assert.ok(view.items.filter(m=>m.origin==='imported').every(m=>!m.readable&&m.pendingImport));
    assert.doesNotMatch(JSON.stringify(await report(f)),/near the lake/i);
    assert.doesNotMatch((await f.recall('Cedar')).text,/near the lake/i);
    assert.equal((await undo(f,batch)).transfers[0].state,'undone');
  });

test('Stale material review is durable, role-local and reversible without persisting the removed source',async t=>{
  const f=memoryFixture(t),file=data();
  const other=f.service.bind('owner',randomUUID(),'B',Date.now()+60000,1);
  const b={action:op=>f.service.handle('owner',other,op)};
  const batch=(await load(f,file)).transfers[0].id;
  const independent=(await load(b,file)).transfers[0].id;
  const request=randomUUID();
  const note={request,title:'Example',folder:'',tags:[],content:file.memories[0].content};
  await f.action({action:'attachDocument',authorized:true,...note});
  await f.action({action:'removeDocument',id:'material-'+request,version:1,confirm:true});
  assert.equal((await approve(b,independent)).transfers[0].state,'active');
  const root=await mkdtemp(join(tmpdir(),'memory-review-copy-'));
  const path=join(root,'copy.sqlite3');
  await backup(f.db,path);
  const repo=new ProfileRepository(path),writer=new MemoryWriter(repo,{}, {extract:assert.fail});
  writer.manager.run=async(_role,_key,fn)=>fn({list:async()=>[]});
  const service=new MemoryService(writer);
  try{
    const binding=service.bind('copy',randomUUID(),'A',Date.now()+60000,1);
    const copy={action:op=>service.handle('copy',binding,op)};
    assert.equal((await copy.action({action:'view'})).transfers[0].stale,true);
    await assert.rejects(approve(copy,batch),e=>e.status===409&&e.code==='memory_stale');
    assert.deepEqual((await report(copy)).memories,[]);
    assert.equal((await undo(copy,batch)).transfers[0].state,'undone');
    assert.equal((await preview(copy,file)).accepted,2);
    assert.equal(materials(writer,'A').length,0);
    assert.deepEqual(writer.db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.doesNotMatch(writer.db.prepare("SELECT manifest FROM memory_transfers WHERE id=?").get(batch).manifest,/Cedar|lake/);
  }finally{
    await writer.shutdown();repo.close();await rm(root,{recursive:true,force:true});
  }
});
