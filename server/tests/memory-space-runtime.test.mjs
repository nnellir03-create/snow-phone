import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {rankSpace} from '../dist/memory/space-search.js';

const weights={enabled:true,lexical:1,tags:1,links:0.4,semantic:1};
const setup=t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,structure:true,advancedQueries:true,write:true,organize:true,review:false});
  return f;
};
const note=async(f,title,content=title)=>{
  const request=randomUUID();
  await f.action({action:'writeNote',title,content,category:1,folder:'Travel/Train',tags:[],request});
  return 'material-'+request;
};

test('account RRF uses k=60, coverage, importance, semantic normalization and ten bidirectional seeds',()=>{
  const rows=Array.from({length:14},(_,i)=>({id:String(i).padStart(2,'0'),title:i<11?'Cedar train station':'Lake',content:String(i),tags:[],importance:5}));
  const edges=[{source:'11',target:'00',weight:0.5},{source:'01',target:'12',weight:1},{source:'10',target:'13',weight:1}];
  const {diagnostics}=rankSpace(rows,'Cedar train',weights,[],edges);
  const score=id=>diagnostics.find(r=>r.id===id)?.parts;
  assert.ok(Math.abs(score('00').lexical-0.8/61)<1e-12);
  assert.ok(Math.abs(score('11').links-(0.4/61+0.03)*0.4)<1e-12);
  assert.ok(score('12').links>0);
  assert.equal(score('13'),undefined);
  const semantic=rankSpace(rows,'Cedar river',weights,[{id:'00',score:0.9}],[]).diagnostics[0].parts;
  assert.ok(Math.abs(semantic.semantic-(Math.sqrt(0.5)/61+0.9)/Math.sqrt(2))<1e-12);
  assert.ok(Math.abs(semantic.lexical-0.65/61)<1e-12);
  for(const [mode,k,v,e] of [['keyword',1.3,0.8,0.9],['semantic',0.8,1.3,1.1]]){
    const ranked=rankSpace(rows,'Cedar train',{...weights,mode},[{id:'00',score:0.9}],edges).diagnostics;
    const first=ranked.find(h=>h.id==='00').parts;
    assert.ok(Math.abs(first.lexical-0.8*k/61)<1e-12);
    assert.ok(Math.abs(first.semantic-(Math.sqrt(0.5)/61+0.9*v)/Math.sqrt(2))<1e-12);
    assert.ok(Math.abs(ranked.find(h=>h.id==='11').parts.links-((first.lexical+first.semantic)*0.5+0.03)*0.4*e)<1e-12);
  }
});

test('unbound legacy proposal is opaque, immutable and cannot be replayed',async t=>{
  const f=setup(t),message=f.add('Cedar'),job=f.writer.enqueue('A',message);
  f.db.prepare('DELETE FROM memory_job_origins WHERE job=?').run(job);
  f.db.prepare('DELETE FROM memory_space_jobs WHERE job=?').run(job);
  const original=JSON.stringify([{title:'Old secret',content:'Private text',sources:[message]}]);
  f.db.prepare("UPDATE memory_jobs SET state='review',candidates=? WHERE id=?").run(original,job);
  const view=await f.action({action:'view',section:'organizer'});
  assert.equal(view.logs.some(l=>l.job===job),false);
  assert.doesNotMatch(JSON.stringify(view),/Old secret|Private text/);
  for(const action of ['approve','retry','reject','splitFailed'])await assert.rejects(f.action({action,job}),/memory_legacy_unavailable/);
  assert.equal(f.db.prepare('SELECT candidates FROM memory_jobs WHERE id=?').get(job).candidates,original);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_entities').get().n,0);
});

test('directed edges, graph, export, simulation and active reads use the same authorized space',async t=>{
  const f=setup(t),space='private:A',source=await note(f,'Cedar'),target=await note(f,'River');
  await f.action({action:'spaceLink',space,source,target,type:'visits',description:'Travel',weight:0.7,remove:false});
  const graph=await f.action({action:'spaceGraph'});
  assert.equal(graph.nodes.length,2);
  assert.deepEqual(graph.edges.map(e=>[e.source,e.target,e.type,e.weight]),[[source,target,'visits',0.7]]);
  const file=await f.action({action:'exportMemories'});
  assert.equal(file.links[0].description,'Travel');
  const query='River';
  const preview=await f.action({action:'rankPreview',query,weights});
  assert.equal(preview.unavailable,true);
  assert.ok(preview.hits.find(h=>h.id===source).parts.links>0);
  await assert.rejects(f.action({action:'breath',query}),/memory_forbidden/);
  const scores=await f.action({action:'rankPreview',query,weights:(await f.action({action:'view',section:'settings'})).weights});
  assert.deepEqual(scores.hits.map(h=>h.id),(await f.action({action:'search',query})).items.map(r=>r.id));
  const message=f.add('Find River');
  const tool=f.service.openTools('owner',{...f.ref,message},message,randomUUID());
  const found=await tool.use({name:'recall_character_memory',arguments:{query}},AbortSignal.timeout(5000));
  assert.deepEqual(found.items.map(i=>i.title),scores.hits.map(h=>h.title));
  f.configure({read:false});
  assert.throws(tool.verify,/memory_stale/);
  await assert.rejects(f.action({action:'spaceGraph'}),/memory_search_disabled/);
  await assert.rejects(f.action({action:'exportMemories'}),/memory_search_disabled/);
});

test('role mailbox cannot read a locked letter or another member’s letters',async t=>{
  const f=setup(t);
  const space=(await f.action({action:'spaceCreate',name:'Shared'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:space});
  const b=f.service.bind('owner',randomUUID(),'B',Date.now()+300000,1);
  await f.service.handle('owner',b,{action:'spaceBind',target:space});
  const letter={id:randomUUID(),title:'Cedar',text:'Private note',writer:'Me',lockType:'permanent'};
  f.repo.enableMemory(false);
  f.db.prepare('INSERT INTO memory_letters VALUES(?,?,?,?)').run('A',space,letter.id,JSON.stringify(letter));
  await assert.rejects(f.service.handle('owner',b,{action:'inbox'}),/memory_forbidden/);
  const message=f.add('Check the letters');
  const tools=f.service.openTools('owner',{...f.ref,message},message,randomUUID());
  const read=()=>tools.use({name:'read_character_letters',arguments:{query:'Cedar'}},AbortSignal.timeout(1000));
  await assert.rejects(read(),/memory_forbidden/);
  await assert.rejects(f.action({action:'letterLock',id:letter.id,lockType:'none'}),/memory_forbidden/);
  assert.deepEqual(JSON.parse(f.db.prepare('SELECT value FROM memory_letters').get().value),letter);
});

test('document maintenance preserves surrounding CRLF, clears vectors and rejects stale versions',async t=>{
  const f=setup(t),space='private:A',request=randomUUID(),id='material-'+request;
  await f.action({action:'attachDocument',request,title:'Manual',content:'First\r\n\r\nCedar map',authorized:true,space,folder:'Trips',tags:[]});
  f.db.prepare('INSERT INTO memory_vectors VALUES(?,?,?,?,?)').run(id,1,'A','old','invalid');
  await f.action({action:'editChunk',id,index:1,version:1,content:'River map'});
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_vectors WHERE entity=?').get(id).n,0);
  assert.equal((await f.action({action:'readDocument',id,version:2})).content,'First\r\n\r\nRiver map');
  await assert.rejects(f.action({action:'editChunk',id,index:1,version:1,content:'Old'}),/memory_stale/);
  assert.equal((await f.action({action:'search',query:'River'})).items[0].text,'River map');
  await f.action({action:'documentAccess',id,version:2,authorized:false});
  assert.deepEqual((await f.action({action:'search',query:'River'})).items,[]);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_chunks WHERE entity=?').get(id).n,0);
});

test('folder moves are scoped and transactional, including empty folders and descendants',async t=>{
  const f=setup(t),space='private:A';
  const source=await note(f,'Cedar');
  const folder=(path,changes={})=>f.action({action:'spaceFolder',space,path,...changes});
  await folder('Travel/Empty');
  await assert.rejects(folder('Travel',{destination:'Travel/Cycle'}),/memory_stale/);
  const moved=await folder('Travel',{destination:'Books'});
  assert.deepEqual(moved.spaces.folders,['Books/Empty','Books/Train']);
  assert.equal(moved.items.find(m=>m.id===source).folder,'Books/Train');
  await assert.rejects(f.action({action:'spaceFolder',space:'private:B',path:'Books',remove:true}),/memory_stale/);
  const kept=await folder('Books',{remove:true});
  assert.equal(kept.items[0].text,'Cedar');
  assert.equal(kept.items[0].folder,'Train');
});

test('history requires review, stays bound to its space and can undo an untouched entity',async t=>{
  const f=setup(t),range={from:'2026-03-08',through:'2026-03-08',startOffset:0,endOffset:0};
  f.add('Cedar train',{extra:{createdAt:Date.parse('2026-03-08T08:00:00Z')}});
  f.writer.extractor.extract=async([m])=>[{title:'Cedar',domain:'event',importance:6,content:'Cedar train',sources:[m.id]}];
  const {preview}=await f.action({action:'previewHistory',range});
  const start=await f.action({action:'startHistory',range,preview,confirm:true});
  assert.equal(start.items.length,0);
  const job=start.logs.find(l=>l.type==='review').job;
  const shared=(await f.action({action:'spaceCreate',name:'Team'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:shared});
  await assert.rejects(f.action({action:'approve',job}));
  await f.action({action:'spaceBind',target:'private'});
  const saved=await f.action({action:'approve',job});
  assert.equal(saved.items[0].text,'Cedar train');
  const after=await f.action({action:'undoHistory',batch:start.rebuilds[0].id,confirm:true});
  assert.equal(after.items[0].archived,true);
});

test('receipt failure rolls back the complete manual save',async t=>{
  const f=setup(t);
  f.db.exec("CREATE TEMP TRIGGER reject_receipt BEFORE INSERT ON memory_write_records BEGIN SELECT RAISE(ABORT,'test receipt'); END");
  await assert.rejects(f.action({action:'save',message:f.add('Cedar train')}));
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_entities').get().n,0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records').get().n,0);
});

test('shared binding never shares verbatim saves, including through export or receipt lookup',async t=>{
  const f=setup(t);
  const space=(await f.action({action:'spaceCreate',name:'Shared'})).spaces.choices[0].id;
  const b=f.service.bind('owner',randomUUID(),'B',Date.now()+300000,1);
  const other=operation=>f.service.handle('owner',b,operation);
  await f.action({action:'spaceBind',target:space});
  await other({action:'spaceBind',target:space});
  await other({action:'settings',value:f.writer.permissions('A').value});
  const message=f.add('Cedar private quote');
  const saved=await f.action({action:'save',message});
  assert.equal(saved.items[0].text,'Cedar private quote');
  assert.deepEqual((await other({action:'view',section:'library'})).items,[]);
  assert.deepEqual((await other({action:'exportMemories'})).memories,[]);
  assert.deepEqual((await other({action:'search',query:'Cedar'})).items,[]);
  await assert.rejects(other({action:'archive',id:saved.items[0].id,value:true}),/memory_stale/);
  f.db.prepare("UPDATE messages SET deleted=1 WHERE id=?").run(message);
  assert.deepEqual((await f.action({action:'search',query:'Cedar'})).items,[]);
});
