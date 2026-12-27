import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ContextBuilder,estimateText} from '../dist/context.js';
import {memoryPromptsV1 as prompts} from '../dist/prompts.js';
import {saveMaterial} from '../dist/memory/catalog.js';
import {standardWeights} from '../dist/memory/hybrid.js';
import {memoryFixture} from './memory-15-fixture.mjs';

function document(f,content){
  saveMaterial(f.writer,'A',{id:'material-'+randomUUID(),kind:'document',title:'Guide',content,
    domain:'reference',importance:6,created:1,updated:1,version:1,authorized:true,archived:false});
}

test('A four-item 4800-byte role limit is used by preview and real turn without a 1200-byte clamp',async t=>{
  const f=memoryFixture(t);
  f.configure({count:4,budget:4800});
  for(let i=0;i<6;i++)f.remember('Juniper evidence '+i+' '+'甲'.repeat(285));
  document(f,'Juniper guide');
  const turn=await f.recall('Juniper');
  const preview=await f.action({action:'rankPreview',query:'Juniper',weights:standardWeights});
  assert.equal(turn.injected.length,4);
  assert.deepEqual(turn.injected.map(r=>r.id),preview.hits.filter(h=>h.selected).map(h=>h.id));
  assert.ok(turn.context.tokens.memory>1200&&turn.context.tokens.memory<=4800);
  turn.verify();
});

test('An unselected document cannot charge its instructions to a fitting ordinary memory',async t=>{
  const f=memoryFixture(t);
  f.configure({count:4,budget:1200});
  const memory=f.remember('苏木'+'甲'.repeat(300));
  document(f,'苏木合成资料。');
  const query='苏木';
  const preview=await f.action({action:'rankPreview',query,weights:standardWeights});
  const turn=await f.recall(query);
  assert.deepEqual(turn.injected.map(r=>r.id),[memory.id]);
  assert.deepEqual(preview.hits.filter(h=>h.selected).map(h=>h.id),[memory.id]);
  assert.equal(preview.hits.find(h=>h.document).reason,'budget');
  assert.ok(turn.text.includes(memory.content));
  assert.ok(!turn.text.includes(prompts.materials));
  assert.equal(turn.context.tokens.memory,estimateText(turn.text));
  assert.ok(turn.context.tokens.memory<=1200);
  turn.verify();
});

for(const count of [1,2])test('A higher ranked document shares the user limit with an ordinary match, count '+count,async t=>{
  const weights={...standardWeights,semantic:1.5};
  const f=memoryFixture(t,{encoder:{version:'test',dimensions:2,encode:async texts=>texts.map(s=>
    new Float32Array(s.includes('museum')?[0,1]:[1,0]))}});
  f.configure({count,budget:1200,hybrid:weights});
  const memory=f.remember('Linden at the museum.');
  document(f,'Linden at the library.');
  const query='Linden';
  const preview=await f.action({action:'rankPreview',query,weights});
  assert.ok(preview.hits[0].document);
  const turn=await f.recall(query);
  assert.ok(turn.injected.some(r=>r.id===memory.id));
  assert.equal(turn.injected.length,count);
  assert.deepEqual(turn.injected.map(r=>r.id),preview.hits.filter(h=>h.selected).map(h=>h.id));
  assert.equal(turn.text.includes(prompts.materials),count===2);
  turn.verify();
});

test('A higher ranked same-text document cannot suppress an ordinary hit that alone fits',async t=>{
  const f=memoryFixture(t);
  f.configure({count:2,budget:760});
  // Stay below the 640-byte passage split. Both candidates must have identical text.
  const query='Juniper',content=query+' '+'甲'.repeat(150);
  const memory=f.remember(content);
  await f.action({action:'attachDocument',request:randomUUID(),authorized:true,title:'Trail',
    content,tags:[query],folder:''});
  const preview=await f.action({action:'rankPreview',query,weights:standardWeights});
  assert.ok(preview.hits[0].document);
  assert.equal(preview.hits.length,2);
  const turn=await f.recall(query);
  assert.deepEqual(turn.injected.map(r=>r.id),[memory.id]);
  assert.deepEqual(preview.hits.filter(h=>h.selected).map(h=>h.id),[memory.id]);
  assert.equal(preview.hits[0].reason,'duplicate');
  assert.equal(preview.hits[0].duplicate,true);
  assert.equal(turn.text.split(content).length,2);
  assert.ok(!turn.text.includes(prompts.materials));
  assert.ok(turn.context.tokens.memory<=760);
  turn.verify();
});

for(const [count,budget] of [[1,1200],[3,600]])test('An explicit paragraph wins a tight shared limit '+count+'/'+budget,async t=>{
  const f=memoryFixture(t);
  f.configure({count,budget,advancedQueries:true});
  const query='Read paragraph 2 of “Field Guide”.';
  const memory=f.remember('A different 2 '+'x'.repeat(150));
  await f.action({action:'label',ids:[memory.id],tags:['Field Guide']});
  await f.action({action:'attachDocument',request:randomUUID(),authorized:true,title:'Field Guide',
    content:'Wrong section\nThe blue orchid grows here.\nOther chapter',tags:[],folder:''});
  const preview=await f.action({action:'rankPreview',query,weights:standardWeights});
  const turn=await f.recall(query,{tools:true});
  await turn.tool.preload(turn.context,new AbortController().signal);
  assert.deepEqual(turn.injected.map(r=>r.material?.paragraph),[2]);
  assert.deepEqual(preview.hits.filter(h=>h.selected).map(h=>h.id),turn.injected.map(r=>r.id));
  assert.ok(preview.hits.some(h=>h.id===memory.id&&!h.selected));
  assert.ok(turn.text.includes('The blue orchid grows here.'));
  assert.ok(!turn.text.includes('Wrong section')&&!turn.text.includes('Other chapter'));
  assert.equal(turn.context.messages.length,2);
  assert.ok(turn.context.tokens.memory<=budget);
  turn.verify();
});

test('An explicit paragraph retains its own evidence when a pinned memory has the same text',async t=>{
  const f=memoryFixture(t);
  f.configure({count:2,budget:1500,advancedQueries:true});
  const query='Read paragraph 2 of “Field Guide”.',content='The blue orchid grows here.';
  const memory=f.remember(content,{pinned:true});
  await f.action({action:'label',ids:[memory.id],tags:['Field Guide']});
  const data=await f.action({action:'attachDocument',request:randomUUID(),authorized:true,title:'Field Guide',
    content:'Wrong section\n'+content+'\nOther chapter',tags:[],folder:''});
  const preview=await f.action({action:'rankPreview',query,weights:standardWeights});
  const turn=await f.recall(query,{tools:true});
  assert.deepEqual(turn.injected.map(r=>r.material?.paragraph),[2]);
  assert.equal(turn.text.split(content).length,2);
  assert.ok(turn.text.includes(prompts.materials));
  assert.equal(preview.hits.find(h=>h.id===memory.id).reason,'duplicate');
  assert.deepEqual(preview.hits.filter(h=>h.selected).map(h=>h.id),turn.injected.map(r=>r.id));
  turn.verify();
  const doc=data.documents.find(d=>d.title==='Field Guide');
  await f.action({action:'documentAccess',id:doc.id,version:doc.version,authorized:false});
  assert.throws(turn.verify);
});

test('Selecting an identical reference releases its reservation for a second distinct document',()=>{
  const x={id:'x',content:'Shared linden text',domain:['reference'],source:{origin:'document'}};
  const ordinary={id:'plain',content:x.content,domain:['event']};
  const y={...x,id:'y',content:'Another linden note'};
  const context={messages:[{role:'user',content:'Linden'}],tokens:{memory:0}};
  const omitted=new Map();
  const {selected}=new ContextBuilder().addCharacterMemories(context,[x,ordinary,y],4800,2,prompts.recall,omitted);
  assert.deepEqual(selected.map(r=>r.id),['x','y']);
  assert.equal(omitted.get('plain'),'duplicate');
});

test('Mixed context pays for one complete reference warning only when a source fits',()=>{
  const ordinary={id:'plain',domain:['event'],content:'Linden in the museum.'};
  const doc={id:'doc',domain:['reference'],content:'Linden guide.',source:{origin:'document'}};
  const second={...doc,id:'other',content:'Linden notes.'};
  const pack=(rows,budget,count=4)=>{
    const context={messages:[{role:'user',content:'Linden'}],tokens:{memory:0}};
    const {selected,tokens}=new ContextBuilder().addCharacterMemories(context,rows,budget,count,prompts.recall);
    const messages=context.messages.slice(0,-1).map(m=>m.content);
    assert.equal(tokens,messages.reduce((sum,s)=>sum+estimateText(s),0));
    assert.equal(tokens,context.tokens.memory);
    assert.ok(tokens<=budget);
    assert.equal(messages.join('').split(prompts.materials).length-1,Number(selected.some(r=>r.source)));
    if(selected.some(r=>r.source))assert.ok(messages[0].startsWith(prompts.recall+prompts.materials));
    return {ids:selected.map(r=>r.id),tokens};
  };
  const total=pack([ordinary,doc],1200).tokens;
  assert.deepEqual(pack([ordinary,doc],total-1).ids,['plain']);
  assert.deepEqual(pack([doc,ordinary],total-1).ids,['plain']);
  assert.deepEqual(pack([doc,ordinary],total).ids,['doc','plain']);
  assert.deepEqual(pack([ordinary,doc,second],1200).ids,['plain','doc','other']);
  assert.deepEqual(pack([doc,{...ordinary,content:'Linden'}],1200,1).ids,['doc']);
  assert.deepEqual(pack([doc,{...ordinary,content:'甲'.repeat(500)}],1200,1).ids,['doc']);
});
