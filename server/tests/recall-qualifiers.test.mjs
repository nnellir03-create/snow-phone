import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {VaultIndex} from '../dist/memory/vault-index.js';
import {memoryFixture} from './memory-15-fixture.mjs';

function search(...contents){
  const root=tmpdir(),index=new VaultIndex('',root,root,{});
  index.apply([[],contents.map((content,i)=>[join(root,i+'.md'),'synthetic',
    {id:String(i),content,title:'Entry',domain:['event'],tags:[]}])]);
  return text=>index.search(text).map(row=>row.content);
}

test('Index keeps numbers, date order, short IDs and exact token boundaries',()=>{
  const find=search('Locker 12','Locker 18','Locker 112','Locker 12B','Locker B','Locker A',
    'Locker A1','Locker A2','Locker 2026-12-03','Locker 2026-03-12','储物柜12号','储物柜112号',
    '预约日期是12月3日','预约日期是3月12日');
  assert.deepEqual(find('Locker 37'),[]);
  assert.deepEqual(find('Locker 12'),['Locker 12']);
  assert.deepEqual(find('Please tell me about locker A1.'),['Locker A1']);
  assert.deepEqual(find('Locker B'),['Locker B']);
  assert.deepEqual(find('Locker A'),['Locker A']);
  assert.deepEqual(find('Locker A please'),['Locker A']);
  assert.deepEqual(find('Tell me about Locker A again.'),['Locker A']);
  assert.deepEqual(find('Do you remember a locker 12?'),['Locker 12']);
  assert.deepEqual(find('Locker 2026-12-03'),['Locker 2026-12-03']);
  assert.deepEqual(find('储物柜１２号'),['储物柜12号']);
  assert.deepEqual(find('预约日期12月3日'),['预约日期是12月3日']);
  assert.deepEqual(find('locker b'),['Locker B']);
});

test('Letter labels survive Chinese text, closing quotes and optional spaces',()=>{
  const zh=search('储物柜A在西门','储物柜 B 在东门','储物柜I在南门','储物柜12在北门');
  for(const query of ['储物柜A','储物柜 A','还记得“储物柜A”吗？','还记得“储物柜” A吗？'])
    assert.deepEqual(zh(query),['储物柜A在西门'],query);
  assert.deepEqual(zh('储物柜B'),['储物柜 B 在东门']);
  assert.deepEqual(zh('储物柜 I'),['储物柜I在南门']);
  const en=search('Locker A','Locker B','Locker I','Locker 12 beside a garden');
  for(const label of ['A','I','B'])
    assert.deepEqual(en('Do you remember “Locker” '+label+'?'),['Locker '+label]);
  assert.deepEqual(en('Do I remember a locker 12?'),['Locker 12 beside a garden']);
});

test('A one-character subject survives conversational particles without matching filler',()=>{
  const find=search('我有一只猫','你在家吗','嗯，好呀');
  for(const query of ['猫','猫呢？','猫吗?','猫呀！'])assert.deepEqual(find(query),['我有一只猫']);
  for(const query of ['你呢？','我呢？','在吗','嗯','好呀','hi'])assert.deepEqual(find(query),[]);
});

test('A bare label cannot match a longer identifier, even when it is the only result',()=>{
  for(const base of ['储物柜','Locker'])for(const label of ['A','I','B']){
    const exact=base+' '+label;
    const longer=['-1','.1','/1',':1','2','-other'].map(tail=>exact+tail);
    for(const query of [exact,exact+' now?', 'Do you remember “'+base+'” '+label+' now?']){
      assert.deepEqual(search(...longer)(query),[],query);
      assert.deepEqual(search(...longer,exact)(query),[exact],query);
    }
  }
});

for(const semantic of [false,true])test('Fallback keeps number qualifiers, semantic enabled '+semantic,async t=>{
  const encoder=semantic?{dimensions:2,version:'synthetic',encode:async inputs=>inputs.map(()=>Float32Array.of(1,0))}:undefined;
  const f=memoryFixture(t,{encoder});
  for(const id of ['12','18','112'])f.remember('Locker '+id);
  assert.equal((await f.recall('Tell me about locker 37')).injected.length,0);
  const result=await f.recall('Tell me about locker 12');
  assert.equal(result.injected.length,1);
  assert.match(result.text,/Locker 12/);
});

test('The number in a document request specifies the paragraph, not text in its body',async t=>{
  const f=memoryFixture(t);
  f.configure({advancedQueries:true});
  await f.action({action:'attachDocument',request:globalThis.crypto.randomUUID(),authorized:true,title:'野餐清单',
    content:'山茶花\n带蓝色雨伞\n其他内容',tags:[],folder:''});
  const turn=await f.recall('读一下《野餐清单》第 2 段。',{tools:true});
  assert.match(turn.text,/带蓝色雨伞/);
  assert.doesNotMatch(turn.text,/山茶花|其他内容/);
});

test('A narrower quoted preload cannot drop the full question’s number',async t=>{
  const f=memoryFixture(t);
  const tower=f.remember('Locker 12');
  f.writer.manager.indexed=true;
  const run=f.writer.manager.run;
  f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,
    indexed:async check=>{
      check();
      return {rows:[tower],index:{search:query=>query==='Locker'?[tower]:[]}};
    }
  }));
  const turn=await f.recall('Do you remember “Locker” 37?',{tools:true});
  assert.equal(turn.injected.length,0);
  const context=turn.context;
  context.tokens={system:0,persona:0,history:0,worldbook:0,memory:0,app:0,current:32};
  assert.deepEqual(await turn.tool.preload(context,AbortSignal.timeout(3000)),[]);
  assert.doesNotMatch(JSON.stringify(context.messages),/Locker 12/);
});

test('A quoted library preload keeps the requested label after merging authorized materials',async t=>{
  const f=memoryFixture(t);
  await f.action({action:'attachDocument',request:globalThis.crypto.randomUUID(),authorized:true,title:'Guide',
    content:'Locker 12 is beside a garden.',tags:[],folder:''});
  for(const query of ['Do you remember “Locker 37”?','Do you remember “Locker A” again?']){
    const turn=await f.recall(query,{tools:true});
    assert.equal(turn.injected.length,0);
    const context=turn.context;
    context.tokens={system:0,persona:0,history:0,worldbook:0,memory:0,app:0,current:32};
    assert.deepEqual(await turn.tool.preload(context,AbortSignal.timeout(3000)),[]);
    assert.doesNotMatch(JSON.stringify(context.messages),/Locker 12/);
  }
});

test('Chinese quoted labels only deliver the matching memory to the final context',async t=>{
  const f=memoryFixture(t);
  await f.action({action:'attachDocument',request:globalThis.crypto.randomUUID(),authorized:true,title:'地图',
    content:'储物柜A在西门\n储物柜B在东门\n储物柜A-1在南门',tags:[],folder:''});
  for(const query of ['还记得“储物柜A”吗？','还记得“储物柜” A吗？']){
    const turn=await f.recall(query,{tools:true});
    const context=turn.context;
    context.tokens={system:0,persona:0,history:0,worldbook:0,memory:0,app:0,current:32};
    await turn.tool.preload(context,AbortSignal.timeout(3000));
    const delivered=turn.text+JSON.stringify(context.messages);
    assert.match(delivered,/储物柜A在西门/);
    assert.doesNotMatch(delivered,/储物柜B在东门|储物柜A-1在南门/);
  }
});

for(const bare of [false,true])test('Quoted I keeps its exact label through final preload, bare match '+bare,async t=>{
  const f=memoryFixture(t);
  const content=['Locker I-1 east','Locker 12 north','Locker A west'];
  if(bare)content.push('Locker I south');
  await f.action({action:'attachDocument',request:globalThis.crypto.randomUUID(),authorized:true,title:'Map',
    content:content.join('\n'),tags:[],folder:''});
  for(const query of ['Do you remember “Locker” I?','Do you remember “Locker” I now?']){
    const turn=await f.recall(query,{tools:true});
    const context=turn.context;
    context.tokens={system:0,persona:0,history:0,worldbook:0,memory:0,app:0,current:32};
    await turn.tool.preload(context,AbortSignal.timeout(3000));
    const delivered=turn.text+JSON.stringify(context.messages);
    assert.equal(delivered.includes('Locker I south'),bare);
    assert.doesNotMatch(delivered,/Locker I-1|Locker 12|Locker A west/);
  }
});
