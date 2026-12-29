import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {rankSpace} from '../dist/memory/space-search.js';

const defaults={enabled:true,mode:'balanced',lexical:10,tags:0,semantic:0,links:0.4};
const setup=(t,encoder)=>{
  const f=memoryFixture(t,{account:true,encoder});
  f.configure({read:true,retrieve:true,advancedQueries:true,count:8,budget:4000});
  return f;
};
const note=(f,title,content,folder='')=>f.action({action:'writeNote',title,content,category:1,folder,tags:[],request:randomUUID()});
function tools(f){
  const message=f.add('Please look up the timetable');
  const tool=f.service.openTools('owner',{...f.ref,message},message,randomUUID());
  return args=>tool.use({name:'recall_character_memory',arguments:args},AbortSignal.timeout(5000));
}
test('account defaults, threshold diagnostics and legacy weights',async t=>{
  const f=setup(t);
  const view=await note(f,'Cedar','A train');
  assert.deepEqual(view.weights,defaults);
  const weights={...defaults,scale:'operit',lexical:1};
  const preview=await f.action({action:'rankPreview',weights,query:'train'});
  assert.equal(preview.debug.threshold,0.025);
  assert.equal(preview.debug.passed,0);
  assert.equal(preview.hits[0].reason,'threshold');
  const legacy={enabled:true,lexical:1,semantic:0,tags:0.65,links:0.35};
  f.configure({hybrid:legacy});
  assert.equal((await f.action({action:'search',query:'train'})).items.length,1);
  assert.deepEqual(f.writer.permissions('A').value.hybrid,legacy);
});

test('zero-weight channels contribute neither scores nor seeds, capped terms preserve phrases',async()=>{
  const {spaceQuery}=await import('../dist/memory/space-search.js');
  const rows=['Cedar','Oak'].map((title,i)=>({id:String(i),title,content:title,tags:i?['Cedar']:[],importance:5}));
  const result=rankSpace(rows,'Cedar',{...defaults,lexical:0,tags:1,links:0},[{id:'0',score:1}],[{source:'1',target:'0',weight:1}]);
  assert.deepEqual(result.rows.map(r=>r.id),['1']);
  assert.deepEqual(result.diagnostics[0].parts,{tags:0.8/61});
  const q=spaceQuery('Long phrase | 上海火车站 | Long phrase | '+Array.from({length:50},(_,i)=>'word'+i).join('|'));
  assert.equal(q.keywords.length,8);
  assert.equal(q.keywords[0],'Long phrase');
  assert.equal(q.tokens.length,32);
  const mixed=spaceQuery('Long phrase | 上海火车站');
  assert.ok(mixed.tokens.includes('phrase')&&mixed.tokens.includes('上海火车站'));
  assert.equal(q.tokens[0],'long phrase');
});

test('threshold survives snapshot paging and cannot be changed on continuation',async t=>{
  const f=setup(t);
  await note(f,'Cedar','one');await note(f,'Cedar','two');await note(f,'Other','Cedar three');
  const use=tools(f),first=await use({query:'Cedar',threshold:0.2,limit:1});
  assert.equal(first.items.length,1);
  await assert.rejects(use({snapshotId:first.snapshotId,threshold:0}),/invalid_tool_arguments/);
  const next=await use({snapshotId:first.snapshotId,limit:10});
  assert.equal(next.items.length,1);
  assert.equal(next.items[0].title,'Cedar');
  assert.notEqual(first.items[0].content,next.items[0].content);
});

test('document chunk ranking and exact authorized text use the same wildcard and scope',async t=>{
  const f=setup(t),content='Last station\n\nGreen river station\n\nNever include this';
  await f.action({action:'attachDocument',request:randomUUID(),title:'Schedule',content,authorized:true,folder:'Rail',tags:[]});
  const args={title:'Schedule',query:'green*station',folderPath:'Rail',limit:1};
  const result=await tools(f)(args);
  assert.equal(result.items[0].content,'Green river station');
  assert.equal((await tools(f)({...args,chunkIndex:0})).items.length,0);
  assert.equal((await tools(f)({...args,folderPath:'Else'})).items.length,0);
});

test('device embedding dispatch bills only sent data and rechecks authorization on resend',async t=>{
  const {CloudEmbeddings}=await import('../dist/memory/cloud.js');
  const {ConfigRepository}=await import('../dist/b2/repository.js');
  const db=new ConfigRepository(':memory:',true);
  t.after(()=>db.close());
  const bill=db.enableBill(()=> 'Example');
  const base='https://route.example.test/v1/',protocol='openai-compatible',key='synthetic-test-only';
  db.approve(base,0);
  const id=db.save({base,protocol,key,label:'Synthetic',model:'example',parameters:{}},1);
  db.activate(id,2);
  let active=true,attempts=0;
  const cloud=new CloudEmbeddings(db,async(_,req)=>{
    attempts++;
    assert.equal(req.beforeSend(),true);
    assert.equal(bill.list().length,1);
    active=false;
    assert.equal(req.beforeSend(),false);
    throw Error('revoked');
  });
  const encoder=cloud.encoder({model:'vector',dimensions:2,provider:cloud.available().provider},()=>active,'A');
  const send=()=>encoder.encode(['query: Cedar'],AbortSignal.timeout(1000));
  await assert.rejects(send);
  assert.equal(attempts,0);assert.equal(bill.list().length,0);
  await db.device.run([{id,base,protocol,key}],async()=>assert.rejects(send,/revoked/));
  await assert.rejects(send);
  assert.equal(attempts,1);assert.equal(bill.list()[0].scene,'memory-embedding');
  assert.doesNotMatch(JSON.stringify(bill.list()),/Cedar|synthetic-test-only/);
});
test('reverse containment, ordered wildcard, independent ranks and threshold equality',()=>{
  const rows=['长安大学','Other'].map((title,i)=>({id:String(i),title,content:i?'rail (A) north station':'rail',tags:i?['north','rail']:['rail'],importance:5}));
  const rank=query=>rankSpace(rows,query,{...defaults,tags:2},[],[]);
  assert.ok(Math.abs(rank('长安大学').diagnostics[0].score-13/61)<1e-12);
  assert.ok(Math.abs(rank('长安大学在西安').diagnostics[0].parts.reverse-5/61)<1e-12);
  assert.deepEqual(rank('rail*(A)*station').rows.map(r=>r.id),['1']);
  assert.equal(rank('station*rail').rows.length,0);
  assert.equal(rank('***').rows.length,0);
  const hit=rank('rail | north').diagnostics[0];
  assert.ok(Math.abs(hit.parts.tags-1.6/61)<1e-12);
  assert.equal(rankSpace(rows,'rail | north',{...defaults,tags:2},[],[],[],hit.score).rows.length,1);
});
test('one ready-only query batch, per-term RRF, scoped advanced continuation and zero dispatch on version change',async t=>{
  const calls=[];
  const encoder={version:'a',dimensions:2,async encode(inputs){
    calls.push(inputs);
    return inputs.map(x=>new Float32Array(x.includes('deep')||x.includes('water')?[0,1]:[1,0]));
  }};
  const f=setup(t,encoder);
  await note(f,'Lake','deep','Travel');await note(f,'Pine','forest','Travel');await note(f,'Other','hidden','Else');
  const weights={...defaults,lexical:0,semantic:1};
  f.configure({hybrid:weights});
  const query='water | green forest | water';
  const preview=()=>f.action({action:'rankPreview',weights,query});
  await preview();assert.equal(calls.length,0);
  await f.action({action:'indexBatch'});calls.length=0;
  const result=await preview();
  assert.deepEqual(calls,[['query: water','query: green forest']]);
  assert.ok(Math.abs(result.hits.find(h=>h.title==='Lake').parts.semantic-(1+Math.sqrt(0.6)*(1/61+1/63))/Math.sqrt(2))<1e-6);
  const use=tools(f);
  const first=await use({query,folderPath:'Travel',limit:1});
  const next=await use({snapshotId:first.snapshotId,limit:1});
  assert.deepEqual([...first.items,...next.items].map(i=>i.title).sort(),['Lake','Pine']);
  assert.equal(calls.length,2);
  encoder.version='b';await preview();assert.equal(calls.length,2);
});
test('ordinary and advanced tools apply wildcard before limiting and honor explicit threshold',async t=>{
  const f=setup(t);
  await note(f,'Harbor','green train station');
  for(const args of [{query:'green*station'},{query:'green*station',limit:1}]){
    assert.equal((await tools(f)(args)).items[0].title,'Harbor');
  }
  assert.equal((await tools(f)({query:'station',threshold:1})).items.length,0);
});

test('alternatives bind qualifiers before ranking in searches, previews and tool pages',async t=>{
  const f=setup(t);
  for(const id of ['123','456','789','1123','123B','2026-12-03','2026-03-12'])await note(f,'Train '+id,'ticket '+id);
  await note(f,'Bus','different route');
  const titles=items=>items.map(i=>i.title).sort();
  const query='Train 123 | Train 456',expected=['Train 123','Train 456'];
  assert.deepEqual(titles((await f.action({action:'search',query})).items),expected);
  const preview=await f.action({action:'rankPreview',query,weights:defaults});
  assert.deepEqual(titles(preview.hits),expected);
  assert.deepEqual(titles((await tools(f)({query})).items),expected);
  const use=tools(f),first=await use({query,limit:1,threshold:0.05});
  const next=await use({snapshotId:first.snapshotId,limit:5});
  assert.deepEqual(titles([...first.items,...next.items]),expected);
  for(const [text,allowed] of [['Train 123',['Train 123']],['Train 123 | Bus',['Bus','Train 123']],
    ['Train 2026-12-03',['Train 2026-12-03']],['Train 123 456',[]]]){
    assert.deepEqual(titles((await tools(f)({query:text,limit:5})).items),allowed,text);
  }
});

test('quoted paragraph intersects advanced filters before semantic ranking, edges and pagination',async t=>{
  const sends=[];
  const f=setup(t,{dimensions:2,version:'fixture',async encode(inputs){
    sends.push(inputs);return inputs.map(()=>Float32Array.of(1,0));
  }});
  const attach=async(title,folder)=>{
    const request=randomUUID();
    await f.action({action:'attachDocument',request,title,content:'First stop\n\n'+title+' paragraph two',
      authorized:true,folder,tags:[]});
    return 'material-'+request;
  };
  const source=await attach('Schedule','Rail'),target=await attach('Calendar','Other');
  await f.action({action:'spaceLink',source,target,space:'private:A',weight:1,remove:false});
  const weights={...defaults,semantic:1};
  f.configure({hybrid:weights});
  await f.action({action:'indexBatch'});sends.length=0;
  const query='“Schedule” paragraph 2';
  for(const args of [{query},{query,limit:5},{query,threshold:0},{query,title:'Schedule',chunkIndex:1}]){
    assert.deepEqual((await tools(f)(args)).items.map(i=>i.content),['Schedule paragraph two']);
  }
  const preview=await f.action({action:'rankPreview',weights,query});
  assert.equal(preview.debug.scope,1);assert.equal(preview.debug.counts.semantic,1);
  assert.equal(preview.debug.counts.edges,0);
  const use=tools(f),first=await use({query,limit:1});
  const sent=sends.length;
  assert.ok(sent>0);
  assert.deepEqual((await use({snapshotId:first.snapshotId})).items,[]);
  for(const filters of [{folderPath:'Other'},{title:'Calendar'},{title:'Schedule',chunkIndex:0}])
    assert.deepEqual((await tools(f)({query,...filters})).items,[]);
  assert.equal(sends.length,sent);
  await attach('Schedule','Else');
  for(const args of [{query},{query,folderPath:'Rail',limit:1}])assert.deepEqual((await tools(f)(args)).items,[]);
  assert.equal(sends.length,sent);
});

test('each semantic alternative ranks only compatible qualified rows in one batch',async t=>{
  const sends=[];
  const f=setup(t,{dimensions:2,version:'fixture',async encode(inputs){
    sends.push(inputs);return inputs.map(()=>Float32Array.of(1,0));
  }});
  for(const id of ['123','456','789'])await note(f,'Train '+id,'ticket '+id);
  await f.action({action:'indexBatch'});sends.length=0;
  const weights={...defaults,lexical:0,semantic:1};
  const query='Train 123 | Train 456 | Train 000';
  const result=await f.action({action:'rankPreview',weights,query});
  assert.deepEqual(sends,[['query: Train 123','query: Train 456']]);
  assert.deepEqual(result.hits.map(h=>h.title).sort(),['Train 123','Train 456']);
  for(const hit of result.hits)assert.ok(Math.abs(hit.score-(1+Math.sqrt(.6)/61)/Math.sqrt(3))<1e-8);
});
