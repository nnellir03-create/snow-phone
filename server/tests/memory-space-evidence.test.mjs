import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {memoryFixture,extractClaim} from './memory-15-fixture.mjs';
import {transferRequest} from '../dist/memory/exchange.js';
function setup(t,opts={}){
 const f=memoryFixture(t,{account:true,legacyStore:true,...opts});
 f.configure({read:true,retrieve:true,structure:true,advancedQueries:true,write:true,organize:true,review:false});
 assert.throws(()=>f.writer.manager,/Legacy memory unavailable/);
 f.tool=()=>{const message=f.add('Inspect records');return f.service.openTools('owner',{...f.ref,message},message,uuid())};
 f.use=(name,args,tool=f.tool())=>tool.use({name,arguments:args},AbortSignal.timeout(3000));
 f.note=async (title,space)=>{const request=uuid();await f.action({action:'writeNote',space,title,request,content:title+' notes',folder:'Oak/Fir',tags:[],category:1});return 'material-'+request};
 return f;
}
const recall='recall_character_memory',space='private:A';
test('timed account letters remain sealed after the original deadline',async t=>{
 const f=setup(t),read=()=>f.use('read_character_letters',{query:'Jaybird'});
 const value=JSON.stringify({title:'Jaybird',content:'April',lockType:'timed',unlockDate:new Date(Date.now()+500).toISOString()});
 f.db.prepare('INSERT INTO memory_letters VALUES(?,?,?,?)').run('A',space,uuid(),value);
 await assert.rejects(read(),/memory_forbidden/);
 await new Promise(r=>setTimeout(r,650));
 await assert.rejects(read(),/memory_forbidden/);
 assert.equal(f.db.prepare('SELECT value FROM memory_letters').get().value,value);
});
test('approved imported edge visible through network, directed recall and exploration',async t=>{
 const f=setup(t),now=Date.now();
 const memories=['Elm','Hazel'].map(title=>({title,uuid:uuid(),content:title+' leaf',contentType:'text',source:'external',credibility:1,importance:0.7,createdAt:now,updatedAt:now,folderPath:null,tagNames:[]}));
 const file={version:'1.0',exportDate:now,memories,links:[{sourceUuid:memories[0].uuid,targetUuid:memories[1].uuid,type:'visits',weight:0.6,description:'test'}]};
 const {preview}=await f.action(transferRequest.parse({action:'previewImport',file}));
 const {transfers}=await f.action(transferRequest.parse({action:'importMemories',file,preview,confirm:true}));
 await f.action({action:'reviewTransfer',batch:transfers[0].id,confirm:true});
 assert.deepEqual((await f.action({action:'exportMemories'})).links,file.links);
 assert.equal((await f.action({action:'spaceGraph'})).edges.length,1);
 assert.equal((await f.use(recall,{title:'Elm',direction:'out'})).items[0].title,'Hazel');
 assert.equal((await f.use('query_memory_links',{source_title:'Elm'})).items[0]?.title,'Hazel');
});
test('note to document edge propagates to authorized chunks',async t=>{
 const f=setup(t),source=await f.note('Juniper'),request=uuid(),target='material-'+request;
 await f.action({action:'attachDocument',space,request,title:'Guide',content:'Woodland\n\nRoadway',authorized:true,folder:'',tags:[]});
 await f.action({action:'spaceLink',space,source,target,remove:false,weight:1,type:'explains'});
 assert.equal((await f.action({action:'spaceGraph'})).edges.length,1);
 assert.equal((await f.use(recall,{title:'Juniper',direction:'out'})).items.length,2);
 const back=await f.action({action:'rankPreview',weights:(await f.action({action:'view',section:'settings'})).weights,query:'Woodland'});
 assert.ok(back.hits.find(h=>h.id===source)?.parts.links>0);
 const preview=await f.action({action:'rankPreview',weights:(await f.action({action:'view',section:'settings'})).weights,query:'Juniper'});
 assert.ok(preview.hits.some(h=>h.document?.id===target&&h.parts.links>0),JSON.stringify(preview.hits));
});
async function history(t,f=setup(t)){
 const range={from:'2026-02-01',through:'2026-02-01',startOffset:0,endOffset:0};
 const id=f.add('I like pears',{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
 f.writer.extractor.extract=async([m])=>[{title:'Pears',domain:'preference',importance:6,content:'I like pears',sources:[m.id]}];
 const {preview}=await f.action({action:'previewHistory',range});
 const start=await f.action({action:'startHistory',range,preview,confirm:true});
 const saved=await f.action({action:'approve',job:start.logs.find(l=>l.type==='review').job});
 assert.equal(saved.items[0].text,'I like pears');
 return {f,id,bucket:saved.items[0].id,batch:start.rebuilds[0].id};
}
for(const unlockByOwner of [false,true])test('matching OB clearance cannot release a shared preference, owner unlock='+unlockByOwner,async t=>{
 const f=setup(t),shared=(await f.action({action:'spaceCreate',name:'Reading'})).spaces.choices[0].id;
 const ref=f.service.bind('owner',uuid(),'B',Date.now()+300000,1),peer=op=>f.service.handle('owner',ref,op);
 for(const act of [f.action,peer])await act({action:'spaceBind',target:shared});
 await peer({action:'settings',value:f.writer.permissions('A').value});
 const {bucket,batch,id}=await history(t,f);
 const lock=locked=>({action:'lockProfile',bucket,locked});
 await f.action(lock(true));
 const row={id:bucket,title:'Pears',content:'I like pears',domain:['preference'],tags:[]};
 const digest=f.writer.digest('B',row);
 f.db.prepare("INSERT INTO memory_clearance VALUES('B',?,?,'native')").run(bucket,digest);
 assert.deepEqual((await peer({action:'view',section:'manage'})).profile,[]);
 for(const locked of [true,false])await assert.rejects(peer(lock(locked)),{code:'memory_source_invalid'});
 const [pref]=(await f.action({action:'view',section:'manage'})).profile;
 assert.deepEqual(pref.sources,[id]);
 assert.equal(pref.locked,true);
 if(unlockByOwner)await f.action(lock(false));
 await f.action({action:'undoHistory',batch,confirm:true});
 assert.equal((await f.action({action:'view',section:'library'})).items[0].archived,unlockByOwner);
 assert.equal(f.db.prepare("SELECT digest FROM memory_clearance WHERE role_id='B' AND bucket=?").get(bucket).digest,digest);
});
test('advanced account recall preserves the native source despite matching local OB approval',async t=>{
 const f=setup(t),id=await f.note('Cedar');
 const query=async()=> (await f.use(recall,{title:'Cedar',limit:3})).items;
 const before=await query();
 assert.deepEqual(before.map(item=>item.source),['memory']);
 const {materials,materialRows}=await import('../dist/memory/catalog.js');
 const [row]=materialRows(materials(f.writer,'A'));
 assert.equal(row.id,id);
 f.db.prepare("INSERT INTO memory_clearance VALUES('A',?,?,'local')").run(id,f.writer.digest('A',row));
 const after=await query();
 assert.ok(before[0].entity_ref&&after[0].entity_ref&&before[0].entity_ref!==after[0].entity_ref);
 assert.deepEqual(after,[{...before[0],entity_ref:after[0].entity_ref}]);
 assert.equal(f.writer.clearance('A',row),undefined);
 assert.equal(f.writer.confirmedDecisions('A',[row])(row),undefined);
});
test('account snapshots never repair standalone visibility from clearance',async t=>{
 const f=setup(t),prepare=f.db.prepare.bind(f.db);
 const queries=[];
 f.db.prepare=sql=>{
  if(/FROM memory_clearance[^;]+EXCEPT SELECT bucket FROM memory_visible_sources/i.test(sql))queries.push(sql);
  return prepare(sql);
 };
 try{await f.note('Fir')}finally{f.db.prepare=prepare}
 assert.deepEqual(queries,[]);
});
test('history lock survives undo',async t=>{
 const {f,bucket,batch}=await history(t);
 assert.equal((await f.action({action:'view',section:'manage'})).profile[0]?.id,bucket);
 const view=await f.action({action:'lockProfile',bucket,locked:true});
 assert.equal(view.items[0].locked,true);
 const after=await f.action({action:'undoHistory',batch,confirm:true});
 assert.equal(after.items[0].readable,true);assert.ok(!after.items[0].archived);
});
test('withdrawn history evidence stops recall and export',async t=>{
 const {f,id}=await history(t);
 const tool=f.tool(),snap=await f.use(recall,{query:'Pears'},tool);
 assert.equal(snap.items.length,1);
 f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");f.repo.conversations.saveMessages('A',uuid(),{action:'withdraw',targets:[{id,revision:1}]});assert.equal(JSON.parse(f.db.prepare('select payload from messages where id=?').get(id).payload).revoked,true);
 assert.throws(tool.verify,/memory_stale/);
 await assert.rejects(f.use(recall,{snapshotId:snap.snapshotId},tool),/memory_stale/);
 const hits=await f.use(recall,{query:'Pears'});
 const file=await f.action({action:'exportMemories'});
 assert.deepEqual([hits.items.length,file.memories.length],[0,0]);
});
test('removing a shared edge invalidates delivered relationship evidence',async t=>{
 const f=setup(t),shared=(await f.action({action:'spaceCreate',name:'Library'})).spaces.choices[0].id;
 const b=f.service.bind('owner',uuid(),'B',Date.now()+300000,1),other=op=>f.service.handle('owner',b,op);
 await f.action({action:'spaceBind',target:shared});await other({action:'spaceBind',target:shared});
 await other({action:'settings',value:f.writer.permissions('A').value});
 const source=await f.note('Elm',shared),target=await f.note('Hazel',shared);
 const edge={action:'spaceLink',space:shared,source,target,type:'visits',description:'April',weight:1};
 await f.action({...edge,remove:false});
 const tool=f.tool();
 assert.equal((await f.use(recall,{title:'Elm',direction:'out'},tool)).items[0].link.description,'April');
 await other({...edge,description:'May',remove:false});
 assert.throws(tool.verify,/memory_stale/);
 const fresh=f.tool();
 assert.equal((await f.use(recall,{title:'Elm',direction:'out'},fresh)).items[0].link.description,'May');
 const reverse=f.tool(),network=f.tool();
 assert.equal((await f.use(recall,{title:'Hazel',direction:'in'},reverse)).items[0].title,'Elm');
 assert.equal((await f.use('query_memory_links',{target_title:'Hazel'},network)).items[0].title,'Elm');
 await other({...edge,remove:true});
 assert.throws(fresh.verify,/memory_stale/);
 assert.throws(reverse.verify,/memory_stale/);
 assert.throws(network.verify,/memory_stale/);
 assert.equal((await f.action({action:'spaceGraph'})).edges.length,0);
 assert.throws(tool.verify,/memory_stale/);
});
test('shared history withdrawal stops other member export',async t=>{
 const f=setup(t),shared=(await f.action({action:'spaceCreate',name:'Library'})).spaces.choices[0].id;
 const b=f.service.bind('owner',uuid(),'B',Date.now()+300000,1),other=op=>f.service.handle('owner',b,op);
 await f.action({action:'spaceBind',target:shared});await other({action:'spaceBind',target:shared});
 await other({action:'settings',value:f.writer.permissions('A').value});
 const range={from:'2026-02-01',through:'2026-02-01',startOffset:0,endOffset:0};
 const id=f.add('I like pears',{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
 f.writer.extractor.extract=async([m])=>[{title:'Pears',domain:'preference',importance:6,content:'I like pears',sources:[m.id]}];
 const {preview}=await f.action({action:'previewHistory',range});
 const start=await f.action({action:'startHistory',range,preview,confirm:true});
 await f.action({action:'approve',job:start.logs.find(l=>l.type==='review').job});
 assert.equal((await other({action:'exportMemories'})).memories.length,1);
 f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
 f.repo.conversations.saveMessages('A',uuid(),{action:'withdraw',targets:[{id,revision:1}]});
 assert.equal((await other({action:'exportMemories'})).memories.length,0);
 assert.deepEqual((await other({action:'search',query:'Pears'})).items,[]);
 assert.deepEqual((await other({action:'spaceGraph'})).nodes,[]);
});

test('withdrawal hides older unmarked history and its edge even after switching back',async t=>{
 const {f,id,bucket}=await history(t),target=await f.note('Oak');
 f.db.prepare("UPDATE memory_entities SET value=json_remove(value,'$.history') WHERE id=?").run(bucket);
 const edge={action:'spaceLink',space,source:bucket,target,type:'about',description:'Likes pears',remove:false};
 await f.action(edge);
 assert.equal((await f.action({action:'view',section:'manage'})).spaces.links.length,1);
 const tool=f.tool();
 assert.equal((await f.use(recall,{title:'Oak',direction:'in'},tool)).items[0].title,'Pears');
 f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
 f.repo.conversations.saveMessages('A',uuid(),{action:'withdraw',targets:[{id,revision:1}]});
 assert.throws(tool.verify,/memory_stale/);
 const shared=(await f.action({action:'spaceCreate',name:'Library'})).spaces.choices[0].id;
 await f.action({action:'spaceBind',target:shared});
 await f.action({action:'spaceBind',target:'private'});
 assert.deepEqual((await f.action({action:'view',section:'manage'})).spaces.links,[]);
 assert.deepEqual((await f.use(recall,{title:'Oak',direction:'in'})).items,[]);
 await assert.rejects(f.action(edge),/memory_missing|memory_forbidden/);
});

test('document anchors support incoming queries, exploration and loss of authorization',async t=>{
 const f=setup(t),source=await f.note('Cypress'),request=uuid(),target='material-'+request;
 await f.action({action:'attachDocument',space,request,title:'Guide',content:'First\n\nSecond',authorized:true,folder:'',tags:[]});
 await f.action({action:'spaceLink',space,source,target,remove:false,weight:1,type:'explains'});
 const tool=f.tool(),items=(await f.use(recall,{title:'Guide',direction:'in'},tool)).items;
 assert.deepEqual(items.map(i=>[i.title,i.link.direction]),[['Cypress','in']]);
 assert.equal((await f.use('query_memory_links',{target_title:'Guide'})).items[0].title,'Cypress');
 await f.action({action:'documentAccess',id:target,version:1,authorized:false});
 assert.throws(tool.verify,/memory_stale/);
 assert.deepEqual((await f.use('query_memory_links',{source_title:'Cypress'})).items,[]);
});

test('withdrawing a source does not revoke an independently extracted entity',async t=>{
 const f=setup(t);
 f.writer.extractor.extract=async([m])=>[{title:'Station',domain:'fact',importance:6,content:m.text,sources:[m.id]}];
 const id=f.add('Station opens at dawn',{extra:{author:'user'}});
 await extractClaim(f);
 const exported=async()=> (await f.action({action:'exportMemories'})).memories.map(m=>m.title);
 assert.deepEqual(await exported(),['Station']);
 f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
 f.repo.conversations.saveMessages('A',uuid(),{action:'withdraw',targets:[{id,revision:1}]});
 assert.equal(JSON.parse(f.db.prepare('SELECT payload FROM messages WHERE id=?').get(id).payload).revoked,true);
 assert.deepEqual(await exported(),['Station']);
 assert.equal((await f.use(recall,{query:'Station'})).items.length,1);
});

for(const mode of ['locked','edited','excluded','withdrawn','replaced','other-role'])test('account history metadata after undo: '+mode,async t=>{
 const {f,id,bucket,batch}=await history(t);
 f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
 const edit=(revision,patch)=>f.repo.conversations.saveMessages('A',uuid(),{action:'edit',target:{id,revision},patch});
 const revision=()=>f.db.prepare("SELECT revision FROM memory_source_map WHERE role_id='A' AND message=?").get(id).revision;
 const visible=async()=>{
   const v=await f.action({action:'view',section:'manage'});
   const file=await f.action({action:'exportMemories'});
   return [v.items.find(i=>i.id===bucket)?.readable===true,v.profile.some(p=>p.id===bucket&&p.locked),file.memories.length];
 };
 if(mode==='edited')await f.action({action:'reviseNote',id:bucket,version:1,title:'Pears',content:'I like ripe pears',category:1,folder:'',tags:[]});
 else if(mode!=='excluded')await f.action({action:'lockProfile',bucket,locked:true});
 await f.action({action:'undoHistory',batch,confirm:true});
 const expected=mode==='excluded'?[false,false,0]:[true,mode!=='edited',1];
 assert.deepEqual(await visible(),expected);
 if(mode==='other-role'){
   const other=f.add('I like pears',{role:'B',extra:{author:'user'}});
   f.repo.conversations.saveMessages('B',uuid(),{action:'edit',target:{id:other,revision:1},patch:{reaction:'like'}});
   assert.equal(revision(),1);
   assert.deepEqual(await visible(),expected);
 }
 edit(1,{reaction:'like'});
 edit(2,{reaction:'heart'});
 assert.equal(revision(),mode==='excluded'?1:3);
 assert.deepEqual(await visible(),expected);
 if(mode==='edited')assert.equal((await f.action({action:'view',section:'manage'})).items.find(i=>i.id===bucket).text,'I like ripe pears');
 if(mode==='withdrawn')f.repo.conversations.saveMessages('A',uuid(),{action:'withdraw',targets:[{id,revision:3}]});
 else if(mode==='replaced')f.db.prepare("UPDATE messages SET replaced_by_attempt=?,revision=4,payload=json_set(payload,'$.reaction','star') WHERE id=?").run(uuid(),id);
 else{
   edit(3,{text:'I prefer apples'});
   edit(4,{reaction:'star'});
 }
 assert.equal(revision(),mode==='excluded'?1:3);
 assert.deepEqual(await visible(),[false,false,0]);
});

test('retained history follows its source role while bound elsewhere, without exposing its receipt',async t=>{
 const f=setup(t),shared=(await f.action({action:'spaceCreate',name:'Reading'})).spaces.choices[0].id;
 const ref=f.service.bind('owner',uuid(),'B',Date.now()+300000,1),other=op=>f.service.handle('owner',ref,op);
 await f.action({action:'spaceBind',target:shared});
 await other({action:'spaceBind',target:shared});
 await other({action:'settings',value:f.writer.permissions('A').value});
 const range={from:'2026-02-01',through:'2026-02-01',startOffset:0,endOffset:0};
 const id=f.add('I like pears',{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
 f.writer.extractor.extract=async([m])=>[{title:'Pears',domain:'preference',importance:6,content:m.text,sources:[m.id]}];
 const {preview}=await f.action({action:'previewHistory',range});
 const start=await f.action({action:'startHistory',range,preview,confirm:true});
 const saved=await f.action({action:'approve',job:start.logs.find(l=>l.type==='review').job});
 const bucket=saved.items[0].id;
 await f.action({action:'lockProfile',bucket,locked:true});
 await f.action({action:'undoHistory',batch:start.rebuilds[0].id,confirm:true});
 await f.action({action:'spaceBind',target:'private'});
 f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
 f.repo.conversations.saveMessages('A',uuid(),{action:'edit',target:{id,revision:1},patch:{reaction:'like'}});
 assert.deepEqual((await f.action({action:'exportMemories'})).memories,[]);
 assert.deepEqual((await other({action:'exportMemories'})).memories.map(m=>m.title),['Pears']);
 assert.deepEqual((await other({action:'view',section:'manage'})).profile,[]);
 assert.equal(f.db.prepare("SELECT count(*) n FROM memory_source_map WHERE role_id='B' AND message=?").get(id).n,0);
 await f.action({action:'spaceBind',target:shared});
 assert.equal((await f.action({action:'view',section:'manage'})).profile[0]?.locked,true);
 f.repo.conversations.saveMessages('A',uuid(),{action:'withdraw',targets:[{id,revision:2}]});
 for(const run of [f.action,other])assert.deepEqual((await run({action:'exportMemories'})).memories,[]);
});

function unrelatedReceipt(f,bucket,{mode='auto',role='A',binding,source=uuid()}={}){
 const job=uuid();
 f.add('Unrelated old statement',{role,id:source,extra:{createdAt:12345}});
 f.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,?,'done',123)").run(role,job,mode);
 f.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,1)').run(role,job,source);
 f.db.prepare('INSERT INTO memory_write_records VALUES(?,?,?,?,?)').run(role,job,'old',bucket,JSON.stringify([source]));
 if(binding)f.db.prepare('INSERT INTO memory_space_jobs VALUES(?,?,?)').run(role,job,binding);
 return job;
}
test('account views never show standalone version bodies for matching IDs',async t=>{
 const f=setup(t),id=await f.note('Cedar');
 f.db.prepare("INSERT INTO memory_versions VALUES('A',?,'old',?,'user',100)").run(id,JSON.stringify({title:'Legacy',content:'SealedBody',domain:['event']}));
 for(const section of ['timeline','organizer',undefined]){
  const view=await f.action({action:'view',section});
  assert.doesNotMatch(JSON.stringify(view),/SealedBody/);
  assert.deepEqual(view.facts.versions,[]);
 }
 assert.equal(f.db.prepare('SELECT count(*) n FROM memory_versions').get().n,1);
});
test('a history preference only shows the approved history sources',async t=>{
 const {f,id,bucket}=await history(t);
 unrelatedReceipt(f,bucket);
 unrelatedReceipt(f,bucket,{binding:'another',source:'foreign'});
 unrelatedReceipt(f,bucket,{binding:space,source:'unrelated'});
 const view=await f.action({action:'view',section:'manage'});
 assert.deepEqual(view.profile[0].sources,[id]);
 assert.deepEqual(view.items[0].sourceIds,[id]);
 assert.equal(view.items[0].autoOrganizedAt,undefined);
});
test('timeline evidence belongs to the actual space entity and job',async t=>{
 const f=setup(t),id=await f.note('Cedar');
 const records=async()=> (await f.action({action:'view',section:'timeline'})).facts.records;
 const before=await records();
 assert.equal(before[0].evidence,0);
 unrelatedReceipt(f,id);
 unrelatedReceipt(f,id,{role:'B',binding:space});
 unrelatedReceipt(f,id,{binding:space,source:'not-an-extraction'});
 assert.deepEqual(await records(),before);
});
test('unrelated history cannot hide a current note or impersonate its author',async t=>{
 const f=setup(t),id=await f.note('Cedar');
 unrelatedReceipt(f,id,{mode:'history'});
 unrelatedReceipt(f,id,{mode:'history',role:'B',binding:space});
 unrelatedReceipt(f,id,{mode:'history',binding:'private:B',source:'wrong-space'});
 assert.deepEqual((await f.action({action:'view',section:'library'})).items.map(i=>i.id),[id]);
});
test('only current space corrections retire notes and split restores the target',async t=>{
 const f=setup(t),id=await f.note('Cedar'),source=await f.note('Oak');
 f.db.prepare("INSERT INTO memory_edges VALUES('A','old',?,?,'corrects',1,'old','s','t','user',1)").run(source,id);
 const retired=async()=> (await f.action({action:'view',section:'timeline'})).facts.retired;
 assert.deepEqual(await retired(),[]);
 await f.action({action:'spaceLink',space,source,target:id,type:'corrects',remove:false});
 assert.deepEqual(await retired(),[id]);
 await f.action({action:'split',bucket:id});
 assert.deepEqual(await retired(),[]);
 assert.equal(f.db.prepare('SELECT count(*) n FROM memory_edges').get().n,1);
});
test('an unrelated receipt cannot veto undo of an untouched history entity',async t=>{
 const {f,bucket,batch}=await history(t);
 unrelatedReceipt(f,bucket);
 unrelatedReceipt(f,bucket,{role:'B',binding:'private:B'});
 const result=await f.action({action:'undoHistory',batch,confirm:true});
 assert.equal(result.items.find(i=>i.id===bucket).archived,true);
});
test('history with a missing binding stays closed even with a matching legacy receipt',async t=>{
 const {f,bucket}=await history(t);
 f.db.exec("DELETE FROM memory_space_jobs WHERE role_id='A'");
 unrelatedReceipt(f,bucket,{mode:'history'});
 assert.deepEqual((await f.action({action:'view',section:'library'})).items,[]);
});
test('a standalone correction cannot invalidate a real history source',async t=>{
 const {f,bucket,id}=await history(t);
 f.db.prepare("INSERT INTO memory_edges VALUES('A','old','prior',?,'duplicate',1,'old','s','t','user',1)").run(bucket);
 const view=await f.action({action:'view',section:'timeline'});
 assert.equal(view.facts.records[0]?.bucket,bucket);
 assert.equal(view.facts.records[0].direct,1);
 f.db.prepare("UPDATE messages SET deleted=1 WHERE id=?").run(id);
 assert.deepEqual((await f.action({action:'view',section:'timeline'})).facts.records,[]);
});
test('an old version body is not an account history deduplication key',async t=>{
 const f=setup(t),range={from:'2026-02-01',through:'2026-02-01',startOffset:0,endOffset:0};
 f.add('I like pears',{extra:{createdAt:Date.parse('2026-02-01T08:00:00Z')}});
 f.db.prepare("INSERT INTO memory_versions VALUES('A','old','v',?,'user',100)").run(JSON.stringify({content:'I like pears'}));
 f.writer.extractor.extract=async([m])=>[{title:'Pears',domain:'preference',importance:6,content:'I like pears',sources:[m.id]}];
 const {preview}=await f.action({action:'previewHistory',range});
 const start=await f.action({action:'startHistory',range,preview,confirm:true});
 assert.ok(start.logs.some(l=>l.type==='review'));
});
test('a peer cannot gain edit authority over a shared extraction from a legacy receipt',async t=>{
 const f=setup(t),shared=(await f.action({action:'spaceCreate',name:'Library'})).spaces.choices[0].id;
 await f.action({action:'spaceBind',target:shared});
 const b=f.service.bind('owner',uuid(),'B',Date.now()+300000,1),other=op=>f.service.handle('owner',b,op);
 await other({action:'spaceBind',target:shared});
 await other({action:'settings',value:f.writer.permissions('A').value});
 const msg=f.add('Cedar train on Friday');
 const saved=await f.writer.rememberFromChat('A',msg,msg,{title:'Cedar',domain:'event',content:'Cedar train on Friday'},()=>{});
 assert.equal(saved.status,'saved');
 const {materials,materialRows}=await import('../dist/memory/catalog.js');
 const rows=role=>materialRows(materials(f.writer,role));
 assert.equal(f.writer.editableCandidates('A',rows('A')).size,1);
 unrelatedReceipt(f,saved.id,{role:'B'});
 assert.equal(f.writer.editableCandidates('B',rows('B')).size,0);
 assert.deepEqual((await other({action:'view',section:'library'})).items[0].sourceIds,[]);
});
test('matching old visibility cannot authorize the raw original of a space receipt',async t=>{
 const {f,bucket,id}=await history(t);
 const {sourceWindow}=await import('../dist/memory/source-window.js');
 const inspect=()=>sourceWindow(f.writer,'A',{ids:[id]})[0];
 assert.equal(inspect().reason,'restricted');
 f.db.prepare("INSERT INTO memory_clearance VALUES('A',?,'old','native')").run(bucket);
 f.db.prepare("INSERT INTO memory_visible_sources VALUES('A',?,'old')").run(bucket);
 assert.equal(inspect().reason,'restricted');
 assert.equal(inspect().text,'');
 assert.equal((await f.action({action:'view',section:'library'})).items[0].id,bucket);
});
test('foreground replay cannot adopt a receipt after its space binding is lost',async t=>{
 const f=setup(t),msg=f.add('Cedar train on Friday');
 const save=()=>f.writer.rememberFromChat('A',msg,msg,{title:'Cedar',domain:'event',content:'Cedar train on Friday'},()=>{});
 assert.equal((await save()).status,'saved');
 assert.equal((await save()).status,'unchanged');
 f.db.exec("DELETE FROM memory_space_jobs WHERE role_id='A'");
 assert.equal((await save()).status,'unavailable');
 assert.equal(f.db.prepare('SELECT count(*) n FROM memory_entities').get().n,1);
});
test('a write request cannot replace a withdrawn space entity hidden from the library',async t=>{
 const {f,id,bucket}=await history(t);
 f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(id);
 const entry=()=>f.db.prepare('SELECT * FROM memory_entities WHERE id=?').get(bucket);
 const before=entry();
 assert.deepEqual((await f.action({action:'view',section:'library'})).items,[]);
 await assert.rejects(f.action({action:'writeNote',request:bucket.slice('material-'.length),title:'Replacement',content:'Replacement',category:1,folder:'',tags:[]}),{code:'memory_stale'});
 assert.deepEqual(entry(),before);
});
test('unmarked history with a space binding cannot become an ordinary note after plan loss',async t=>{
 const {f,id,bucket}=await history(t);
 f.db.prepare("UPDATE memory_entities SET value=json_remove(value,'$.history') WHERE id=?").run(bucket);
 f.db.exec("DELETE FROM memory_rebuilds WHERE role_id='A'");
 f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(id);
 assert.deepEqual((await f.action({action:'view',section:'library'})).items,[]);
 assert.deepEqual((await f.action({action:'exportMemories'})).memories,[]);
});

test('Written flags reject stale versions and prior bindings and restore independently',async t=>{
 const f=setup(t),id=await f.note('Aspen',space);
 const set=(action,value,version,target=space)=>f.action({action,value,id,version,space:target});
 for(const name of ['pin','anchor','forget'])for(const value of [true,false])
   await assert.rejects(set(name,value,1),/memory_forbidden/);
 await set('archive',true,1);
 await assert.rejects(set('archive',false,1),/memory_stale/);
 await assert.rejects(set('archive',false,2,'private:B'),/memory_stale/);
 await set('archive',false,2);
 f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.pinned',json('true'),'$.anchor',json('true')) WHERE id=?").run(id);
 const row=(await f.action({action:'view',section:'library'})).items.find(i=>i.id===id);
 assert.ok(row.readable&&!('pin' in row)&&!('anchor' in row)&&!('canFlag' in row));
 f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.hidden',json('true')) WHERE id=?").run(id);
 assert.equal((await f.use(recall,{query:'Aspen'})).items.length,0);
 await assert.rejects(set('forget',false,3),/memory_forbidden/);
 assert.equal((await f.action({action:'view',section:'library'})).items.some(i=>i.id===id),false);
 assert.equal((await f.action({action:'exportMemories'})).memories.length,0);
});
test('Account tools distinguish an empty lookup from unavailable access',async t=>{
 const f=setup(t);
 assert.equal((await f.use(recall,{query:'Nonexistent'})).reason,'no_results');
});
for(const advanced of [true,false])test('Account recall distinguishes delivered matches from no matches · '+advanced,async t=>{
 const f=setup(t);
 await f.note('Sparrow');
 const tool=f.tool();
 const args=advanced?{title:'Sparrow',limit:1}:{query:'Sparrow'};
 assert.equal((await f.use(recall,args,tool)).items.length,1);
 const repeated=await f.use(recall,advanced?{...args,limit:2}:args,tool);
 assert.deepEqual(repeated,{status:'unavailable',items:[],reason:'already_provided'});
 assert.equal((await f.use(recall,{query:'Nonexistent'},tool)).reason,'no_results');
});
test('Account recall exposes a last nonempty page, page end and an independent count limit',async t=>{
 const f=setup(t);
 await f.note('Sparrow');
 const tool=f.tool();
 const first=await f.use(recall,{title:'Sparrow',limit:1},tool);
 assert.equal(first.items.length,1);
 assert.equal(first.hasMore,false);
 assert.equal((await f.use(recall,{snapshotId:first.snapshotId},tool)).reason,'page_end');
 f.configure({read:true,retrieve:true,advancedQueries:true,count:1});
 const other=f.tool();
 assert.equal((await f.use(recall,{title:'Sparrow'},other)).items.length,1);
 assert.equal((await f.use(recall,{title:'Sparrow'},other)).reason,'memory_count_limit');
});
