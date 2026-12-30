import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';
import {receiptReply} from '../dist/core/app-replies.js';
function setup(t){
  const f=memoryFixture(t,{account:true});
  f.configure({organize:true,read:true,retrieve:true,structure:true,write:true,review:false});
  return f;
}
test('historical receipts preserve direction and recoverability in both languages',()=>{
  for(const [status,zh,en] of [['forgotten','可恢复','recover'],['anchored','已设置锚点','Anchor set'],['released','已解除锚点','Anchor released']]){
    const name=status==='forgotten'?'forget_character_memory':'anchor_character_memory';
    for(const [lang,line] of [['你好',zh],['Hello',en]])assert.match(receiptReply([{name,callId:'c',arguments:{}}],new Map([['c',{status}]]),undefined,lang,true),new RegExp(line));
  }
});
test('retirement preserves spaces and rejects stale, bound and default targets',async t=>{
  const {action}=setup(t);
  await action({action:'spaceCreate',name:'East'});
  const [a,b]=(await action({action:'spaceCreate',name:'West'})).spaces.choices;
  assert.equal(a.isDefault,true);
  const retire=c=>action({action:'spaceRetire',id:c.id,revision:c.revision,confirm:true});
  await assert.rejects(retire(a),{status:409});
  const renamed=(await action({action:'spaceRename',id:b.id,name:'North',revision:b.revision})).spaces.choices[1];
  assert.equal(renamed.name,'North');
  await assert.rejects(retire(b),{status:409});
  await action({action:'spaceBind',target:b.id});
  await assert.rejects(retire(renamed),{status:409});
  await action({action:'spaceBind',target:'private'});
  const [removed]=(await retire(renamed)).spaces.retired;
  assert.equal(removed.id,b.id);
  await assert.rejects(action({action:'spaceBind',target:b.id}),{status:409});
  assert.equal((await action({action:'spaceRestore',id:b.id,revision:removed.revision,confirm:true})).spaces.choices[1].name,'North');
});
test('account refuses all retired marker operations before resolving ids',async t=>{
  const {action}=setup(t);
  for(const name of ['pin','anchor','forget'])await assert.rejects(action({action:name,id:'x',value:true}),{status:403});
});
const range={from:'2026-02-01',through:'2026-02-01',startOffset:0,endOffset:0};
async function pair(t){
  const f=setup(t);
  const ref=f.service.bind('owner',crypto.randomUUID(),'B',Date.now()+300000,1);
  const peer=op=>f.service.handle('owner',ref,op);
  const target=(await f.action({action:'spaceCreate',name:'shared'})).spaces.choices[0].id;
  for(const act of [f.action,peer])await act({action:'spaceBind',target});
  await peer({action:'settings',value:f.writer.permissions('A').value});
  for(const role of ['A','B'])f.add('I like pears '+role,{role,extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
  return {...f,peer,target};
}
test('selected history separates sources and cancels unfinished steps without undo',async t=>{
  const f=await pair(t),roles=['A','B'];
  const ready=f.writer.modelReady;
  f.writer.modelReady=()=>false;
  assert.equal((await f.action({action:'previewHistory',range,roles})).modelReady,false);
  f.writer.modelReady=ready;
  const {preview,sessions,modelReady}=await f.action({action:'previewHistory',range,roles});
  assert.equal(modelReady,true);
  assert.deepEqual(sessions.map(s=>s.eligible),[1,1]);
  const seen=[];
  f.writer.extractor.extract=async ms=>{seen.push(ms.map(m=>m.text));return []};
  await f.action({action:'startHistory',range,roles,preview,confirm:true});
  assert.deepEqual(seen,[['I like pears A']]);
  const [g]=(await f.action({action:'historyProgress'})).groups;
  assert.equal(g.total,2);
  assert.equal(JSON.stringify(g).includes('pears'),false);
  const [after]=(await f.action({action:'cancelHistory',group:g.id,confirm:true})).groups;
  assert.equal(after.cancelled,true);
  assert.equal(after.sessions[1].steps[0].state,'cancelled');
  assert.equal(after.sessions[0].undone,false);
  await assert.rejects(f.action({action:'continueHistory',group:g.id,step:g.sessions[1].next}),{status:409});
});
test('panel uses real permissions and cannot resurrect retired tools',async t=>{
  const f=setup(t),message=f.add('Please search my memories');
  const panel=await f.action({action:'toolPanel',message});
  assert.ok(panel.session);
  for(const name of ['move_memory','link_memories','update_memory_link','delete_memory_link'])assert.ok(panel.tools.some(x=>x.write&&x.name===name));
  assert.equal(panel.tools.some(x=>/anchor|forget/.test(x.name)),false);
  await assert.rejects(f.action({action:'toolRun',session:panel.session,name:'move_memory',args:{}}),{status:403});
  f.configure({read:false});
  await assert.rejects(f.action({action:'toolRun',session:panel.session,name:'recall_character_memory',args:{query:'pears'}}),{status:403});
});
function sample(){
  const memories=['Pears','Limes'].map(title=>({uuid:crypto.randomUUID(),title,content:title+' notes',contentType:'text',source:'local',credibility:0.85,importance:0.7,folderPath:null,createdAt:1,updatedAt:2,tagNames:[]}));
  return {version:'1.0',exportDate:3,memories,links:[{sourceUuid:memories[0].uuid,targetUuid:memories[1].uuid,type:'related',weight:0.5,description:''}]};
}
async function stage(f,file,strategy){
  const plan=await f.action({action:'previewImport',file,strategy});
  const snap=await f.action({action:'importMemories',file,strategy,preview:plan.preview,confirm:true});
  const batch=snap.transfers.find(x=>x.state==='review').id;
  return {plan,batch,approve:()=>f.action({action:'reviewTransfer',batch,confirm:true})};
}
test('import update is reviewed and reversible, new UUIDs remap both ends',async t=>{
  const f=setup(t),file=sample(),exported=()=>f.action({action:'exportMemories'});
  await (await stage(f,file,'skip')).approve();
  file.memories[0].content='Changed pear notes';
  const update=await stage(f,file,'update');
  assert.equal(update.plan.updated,1);
  assert.ok((await exported()).memories.some(m=>m.content==='Pears notes'));
  await update.approve();
  assert.ok((await exported()).memories.some(m=>m.content==='Changed pear notes'));
  await f.action({action:'undoTransfer',batch:update.batch,confirm:true});
  assert.ok((await exported()).memories.some(m=>m.content==='Pears notes'));
  const copy=await stage(f,file,'create_new');
  assert.equal(copy.plan.remapped,2);
  await copy.approve();
  const result=await exported();
  assert.equal(result.memories.length,4);
  assert.equal(result.links.length,2);
  assert.equal(new Set(result.links.flatMap(e=>[e.sourceUuid,e.targetUuid])).size,4);
});
test('unclaimed sources and history plans block retirement after a follow switch',async t=>{
  const f=setup(t),act=f.action;
  const a=(await act({action:'spaceCreate',name:'default'})).spaces.choices[0].id;
  const b=(await act({action:'spaceCreate',name:'other'})).spaces.choices[1].id;
  const select=id=>act({action:'spaceSelect',id});
  const retire=()=>act({action:'spaceRetire',id:b,revision:0,confirm:true});
  await act({action:'spaceBind',target:'follow'});
  await select(b);
  const turn=f.add('Pears');
  f.add('Okay',{author:'char',turn});
  await select(a);
  await assert.rejects(retire(),{status:409});
  f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(turn);
  await select(b);
  for(let i=0;i<43;i++)f.add('I like pears '+i,{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
  f.writer.extractor.extract=async()=>[];
  const roles=['A'],{preview}=await act({action:'previewHistory',range,roles});
  const [g]=(await act({action:'startHistory',range,roles,preview,confirm:true})).groups;
  assert.ok(g.total>1);
  await select(a);
  await assert.rejects(retire(),{status:409});
  await select(b);
  await act({action:'cancelHistory',group:g.id,confirm:true});
  await select(a);
  assert.equal((await retire()).spaces.retired[0].id,b);
});
test('cancel stops a pending extraction even after another selected role leaves',async t=>{
  const f=await pair(t),roles=['A','B'],started=Promise.withResolvers(),finish=Promise.withResolvers();
  const {preview}=await f.action({action:'previewHistory',range,roles});
  f.writer.extractor.extract=async([m])=>{started.resolve();await finish.promise;return [{title:'Pear',content:m.text,domain:'fact',importance:5,sources:[m.id]}]};
  const execution=f.action({action:'startHistory',range,roles,preview,confirm:true});
  await started.promise;
  const [g]=(await f.action({action:'historyProgress'})).groups;
  // A second owner request can change a card outside the per-space extraction queue.
  await f.peer({action:'spaceBind',target:'private',card:true});
  const stopped=await f.action({action:'cancelHistory',group:g.id,confirm:true});
  assert.equal(stopped.groups[0].completed,0);
  finish.resolve();
  await assert.rejects(execution);
  assert.deepEqual(f.db.prepare("SELECT state FROM memory_jobs WHERE mode='history'").all().map(x=>x.state),['cancelled','cancelled']);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
});
test('import update undo fails on a subsequent local change',async t=>{
  const f=setup(t),file=sample();
  await (await stage(f,file,'skip')).approve();
  file.memories[0].content='new pears';
  const update=await stage(f,file,'update');
  await update.approve();
  f.db.prepare("UPDATE memory_entities SET folder='Edited' WHERE json_extract(value,'$.content')='new pears'").run();
  await assert.rejects(f.action({action:'undoTransfer',batch:update.batch,confirm:true}),{status:409});
  assert.ok((await f.action({action:'exportMemories'})).memories.some(m=>m.folderPath==='Edited'&&m.content==='new pears'));
});
async function records(t){
  const f=setup(t);
  f.configure({advancedQueries:true,budget:6000,count:8});
  for(const title of ['Cedar','Elm'])await f.action({action:'writeNote',request:crypto.randomUUID(),space:'private:A',
    title,content:title+' station',category:4,tags:[],folder:'Travel'});
  f.panel=async()=>{
    const message=f.add('Please search my memories');
    const panel=await f.action({action:'toolPanel',message});
    const run=async(name,args,confirm=true)=>(await f.action({action:'toolRun',session:panel.session,name,args,confirm})).result;
    const first=await run('recall_character_memory',{query:'*',limit:1});
    const next=await run('recall_character_memory',{snapshotId:first.snapshotId,limit:1});
    assert.equal(first.items.length,1);
    assert.equal(next.items.length,1);
    const refs=Object.fromEntries([...first.items,...next.items].map(i=>[i.title,i.entity_ref]));
    assert.ok(refs.Cedar&&refs.Elm&&refs.Cedar!==refs.Elm);
    return {run,refs,panel};
  };
  f.approve=id=>f.action({action:'toolReview',id,approve:true,confirm:true});
  f.view=()=>f.action({action:'view',section:'manage'});
  return f;
}
test('real tool paging, directory moves and directed link lifecycle require separate owner approval',async t=>{
  const f=await records(t);
  const {run,refs}=await f.panel();
  const move=await run('move_memory',{entity_ref:refs.Elm,target_folder_path:'Road/North'});
  assert.equal(move.status,'pending_review');
  assert.equal((await f.view()).items.find(i=>i.title==='Elm').folder,'Travel');
  await f.approve(move.id);
  assert.equal((await f.view()).items.find(i=>i.title==='Elm').folder,'Road/North');
  await assert.rejects(f.approve(move.id),{status:409});
  for(const name of ['link_memories','update_memory_link','delete_memory_link']){
    const p=await f.panel();
    const args={source_ref:p.refs.Cedar,target_ref:p.refs.Elm,link_type:name==='delete_memory_link'?'route':'travel'};
    if(name==='update_memory_link')Object.assign(args,{new_link_type:'route',weight:0.8});
    const draft=await p.run(name,args);
    assert.equal(draft.status,'pending_review');
    const [review]=(await f.action({action:'toolReviews'})).items;
    assert.deepEqual(review.detail.endpoints.map(e=>e.title),['Cedar','Elm']);
    await f.approve(draft.id);
    const edges=(await f.view()).spaces.links;
    if(name==='delete_memory_link')assert.deepEqual(edges,[]);
    else assert.equal(edges[0].type,args.new_link_type??'travel');
  }
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_recall_logs').get().n,0);
});
test('model proposals recheck both endpoints, authority and source withdrawal',async t=>{
  const f=await records(t);
  const message=f.add('Please search my memories');
  const tools=f.service.openTools('owner',{...f.ref,message},message,crypto.randomUUID());
  const use=(name,args)=>tools.use({name,arguments:args},AbortSignal.timeout(3000));
  const {items}=await use('recall_character_memory',{query:'*',limit:2});
  const args={source_ref:items[0].entity_ref,target_ref:items[1].entity_ref,link_type:'related'};
  const draft=await use('link_memories',args);
  assert.equal(draft.status,'pending_review');
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.locked',json('true')) WHERE json_extract(value,'$.title')=?").run(items[1].title);
  await assert.rejects(f.approve(draft.id),{status:409});
  assert.equal((await f.action({action:'toolReviews'})).items[0].detail,undefined);
  f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(message);
  await assert.rejects(f.approve(draft.id),{status:403});
  assert.deepEqual((await f.view()).spaces.links,[]);
});
test('profile proposal requires opt-in, stays pending, obeys lock, version and budget',async t=>{
  const f=setup(t),space='private:A';
  const save=(revision,markdown,locked=false)=>f.action({action:'spaceProfile',space,markdown,locked,automatic:true,revision});
  const propose=async markdown=>{
    const message=f.add('I like apples'),{session}=await f.action({action:'toolPanel',message});
    return (await f.action({action:'toolRun',session,name:'update_user_profile',args:{markdown},confirm:true})).result;
  };
  const approve=id=>f.action({action:'toolReview',id,approve:true,confirm:true});
  await assert.rejects(propose('apples'),{status:403});
  await save(0,'Fruit');
  const p=await propose('Fruit: apples');
  await save(1,'Fruit: pears',true);
  await assert.rejects(approve(p.id),{status:403});
  await save(2,'Fruit: pears');
  await assert.rejects(approve(p.id),{status:409});
  await assert.rejects(propose('苹'.repeat(12000)),{status:403});
  await approve((await propose('Fruit: apples and pears')).id);
  assert.equal((await f.action({action:'view',section:'manage'})).spaces.markdown,'Fruit: apples and pears');
});
test('later refusal revokes panel lookup even if an earlier message is selected',async t=>{
  const f=setup(t),message=f.add('Please search my memories');
  const {session}=await f.action({action:'toolPanel',message});
  f.add('Do not search my memories.');
  await assert.rejects(f.action({action:'toolRun',session,name:'recall_character_memory',args:{query:'cedar'}}),{status:403});
  await assert.rejects(f.action({action:'toolPanel',message}),{status:403});
});
test('history review is not a completed write and permissions are rechecked per role',async t=>{
  const f=await pair(t),roles=['A','B'];
  const {preview}=await f.action({action:'previewHistory',roles,range});
  f.writer.extractor.extract=async([m])=>[{title:'Pears',domain:'preference',importance:6,content:m.text,sources:[m.id]}];
  const [group]=(await f.action({action:'startHistory',roles,range,preview,confirm:true})).groups;
  assert.equal(group.completed,0);
  assert.equal(group.review,1);
  assert.equal((await f.peer({action:'historyProgress'})).groups.length,0);
  assert.doesNotMatch(JSON.stringify((await f.peer({action:'view',section:'organizer'})).logs),/pears A/i);
  await f.peer({action:'settings',value:{...f.writer.permissions('B').value,write:false}});
  await assert.rejects(f.action({action:'continueHistory',group:group.id,step:group.sessions[1].next}),{status:403});
  await assert.rejects(f.action({action:'previewHistory',range,roles}),{status:403});
});
test('import strategy cannot reintroduce a hidden source under a visible UUID',async t=>{
  const f=setup(t),file=sample();
  await (await stage(f,file,'skip')).approve();
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.hidden',json('true')) WHERE json_extract(value,'$.title')='Pears'").run();
  file.memories[1].content='Pears notes';
  for(const strategy of ['create_new','update','skip']){
    const plan=await f.action({action:'previewImport',strategy,file});
    assert.equal(plan.accepted,0);
    assert.equal(plan.updated,0);
  }
});
test('pending profile write expires on settings withdrawal even after regrant',async t=>{
  const f=setup(t),space='private:A';
  await f.action({action:'spaceProfile',space,revision:0,automatic:true,locked:false,markdown:'Original'});
  const message=f.add('I like apples');
  const {session}=await f.action({action:'toolPanel',message});
  const {result}=await f.action({action:'toolRun',session,name:'update_user_profile',args:{markdown:'Apples'},confirm:true});
  const value=f.writer.permissions('A').value;
  await f.action({action:'settings',value:{...value,write:false}});
  await f.action({action:'settings',value});
  await assert.rejects(f.action({action:'toolReview',id:result.id,approve:true,confirm:true}),{status:409});
});
test('legacy operations never touch account mail or initiate fallback work',async t=>{
  const f=setup(t),id=crypto.randomUUID(),secret=JSON.stringify({title:'Private',content:'Still sealed',locked:true});
  f.repo.enableMemory(false);
  f.db.prepare('INSERT INTO memory_letters VALUES(?,?,?,?)').run('A','private:A',id,secret);
  const prepare=f.db.prepare.bind(f.db),access=[];
  f.db.prepare=sql=>{if(/memory_letters/.test(sql))access.push(sql);return prepare(sql)};
  try{
    for(const action of ['inbox','letter','sendLetter','letters','letterLock','breath','network','backup','archiveRole','reauthorize','edit','run']){
      await assert.rejects(f.action({action,id,query:'private',text:'X',title:'X'}),{status:403});
    }
    const message=f.add('Read my latest letters');
    const tool=f.service.openTools('owner',{...f.ref,message},message,crypto.randomUUID());
    for(const name of ['read_character_letters','write_character_letter','breathe_character_memory','explore_memory_network']){
      assert.equal(tool.has(name),false);
      await assert.rejects(tool.use({name,arguments:{}},AbortSignal.timeout(1000)),{status:403});
    }
    assert.doesNotMatch(JSON.stringify(await f.action({action:'view'})),/Still sealed/);
  }finally{f.db.prepare=prepare}
  assert.deepEqual(access,[]);
  assert.equal(prepare('SELECT value FROM memory_letters WHERE id=?').get(id).value,secret);
  assert.equal(prepare('SELECT count(*) n FROM memory_jobs').get().n,0);
});
test('Operit title and relation tools, reviewed recoverable delete and restore',async t=>{
  const f=await records(t),space='private:A';
  const [a,b]=(await f.view()).items;
  await f.action({action:'spaceLink',space,source:a.id,target:b.id,type:'route',remove:false});
  const message=f.add('Please search my memories');
  const tools=f.service.openTools('owner',{...f.ref,message},message,crypto.randomUUID());
  const use=(name,args)=>tools.use({name,arguments:args},AbortSignal.timeout(3000));
  const first=await use('get_memory_by_title',{title:a.title});
  assert.equal(first.items[0].title,a.title);
  const linked=await use('query_memory_links',{source_title:a.title,link_type:'route'});
  assert.equal(linked.items[0].title,b.title);
  assert.equal(linked.items[0].link.direction,'out');
  const pending=await use('delete_memory',{entity_ref:first.items[0].entity_ref});
  assert.equal(pending.status,'pending_review');
  assert.equal((await f.action({action:'spaceGraph'})).nodes.length,2);
  await f.approve(pending.id);
  assert.equal((await f.action({action:'spaceGraph'})).nodes.length,1);
  assert.equal((await f.view()).items.find(i=>i.id===a.id).archived,true);
  await f.action({action:'archive',space,id:a.id,version:a.material.version+1,value:false});
  assert.equal((await f.action({action:'spaceGraph'})).edges.length,1);
});
test('a changed existing link endpoint invalidates the whole pending import',async t=>{
  const f=setup(t),file=sample(),links=file.links;
  await (await stage(f,{...file,links:[]},'skip')).approve();
  const pending=await stage(f,{...file,links},'skip');
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.version',9) WHERE json_extract(value,'$.title')='Limes'").run();
  await assert.rejects(pending.approve(),{status:409});
  assert.equal((await f.action({action:'exportMemories'})).links.length,0);
});
test('role settings omit old queue controls and reject any attempt to change them',async t=>{
  const f=setup(t),{settings}=await f.action({action:'view',section:'settings'});
  for(const field of ['idle','interval']){
    assert.ok(!(field in settings));
    await assert.rejects(f.action({action:'settings',value:{...settings,[field]:2}}),{status:403});
  }
  await assert.rejects(f.action({action:'run',selection:[]}),{status:403});
  assert.throws(()=>f.writer.enqueue('A'),{status:403});
});
test('inactive group cannot resume in another space and later cancellation preserves reviewed work',async t=>{
  const f=await pair(t),roles=['A','B'];
  const {preview}=await f.action({action:'previewHistory',range,roles});
  f.writer.extractor.extract=async([m])=>[{title:'Pears',domain:'preference',importance:6,content:m.text,sources:[m.id]}];
  const [g]=(await f.action({action:'startHistory',range,roles,preview,confirm:true})).groups;
  const [a,b]=g.sessions;
  await f.action({action:'approve',job:a.steps[0].job});
  await f.peer({action:'spaceBind',target:'private'});
  await assert.rejects(f.action({action:'continueHistory',group:g.id,step:b.next}),{status:409});
  const [after]=(await f.action({action:'cancelHistory',group:g.id,confirm:true})).groups;
  assert.equal(after.completed,1);
  assert.equal(f.db.prepare("SELECT state FROM memory_jobs WHERE role_id='B' AND id=?").get(b.next).state,'cancelled');
  assert.equal(JSON.parse(f.db.prepare("SELECT plan FROM memory_rebuilds WHERE role_id='B' AND id=?").get(b.batch).plan).cancelled,true);
  assert.equal((await f.action({action:'exportMemories'})).memories.length,1);
  await f.action({action:'undoHistory',batch:a.batch,confirm:true});
  assert.equal((await f.action({action:'exportMemories'})).memories.length,0);
});
test('pending review never repeats a premature success from the model',()=>{
  const reply=receiptReply([{name:'delete_memory',callId:'x',arguments:{}}],new Map([['x',{status:'pending_review'}]]),
    'I deleted it.','Hello',true);
  assert.match(reply,/review/);
  assert.doesNotMatch(reply,/I deleted/);
});
test('named proposals reject ambiguous titles and titles absent from the user message',async t=>{
  const f=await records(t);
  const attempt=async text=>{
    const message=f.add(text),tools=f.service.openTools('owner',{...f.ref,message},message,crypto.randomUUID());
    await assert.rejects(tools.use({name:'delete_memory',arguments:{title:'Cedar'}},AbortSignal.timeout(3000)),{status:403});
  };
  await attempt('Remove Elm please');
  await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Cedar',content:'Another station',category:4,folder:'',tags:[]});
  await attempt('Remove Cedar please');
  assert.deepEqual((await f.action({action:'toolReviews'})).items,[]);
});
test('a hidden statement cannot be recycled by extraction or an unrelated foreground message',async t=>{
  const f=setup(t),space='private:A';
  const {storeSharedExtraction}=await import('../dist/memory/catalog.js');
  const entry={title:'Cedar',content:'Cedar travels by train',domain:'fact',importance:6};
  const {id}=storeSharedExtraction(f.writer,'A',space,entry);
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.hidden',1) WHERE id=?").run(id);
  assert.throws(()=>storeSharedExtraction(f.writer,'A',space,entry),{status:409});
  const turn=f.add('What is for dinner?');
  assert.equal((await f.writer.rememberFromChat('A',turn,turn,entry,()=>{})).status,'unavailable');
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_entities').get().n,1);
});
