import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {memoryFixture} from './memory-15-fixture.mjs';
import {saveMaterial} from '../dist/memory/catalog.js';
import {standardWeights} from '../dist/memory/hybrid.js';

function indexed(t,delay){
  const f=memoryFixture(t,{encoder:{version:'synthetic',dimensions:2,encode:async inputs=>
    inputs.map(s=>Float32Array.from(s.startsWith('query:')||s.includes('栈桥')?[1,0]:[0,1]))}});
  const memory=f.remember('栈桥旁有一个蓝色信箱。');
  f.writer.manager.indexed=true;
  f.writer.manager.run=async(role,job,action)=>action({indexed:async()=>{
    await wait(delay);
    return {rows:[memory],index:{search:()=>[]}};
  }});
  f.configure({count:4,budget:4800,hybrid:{...standardWeights,semantic:1.5}});
  return f;
}

test('A query ready during mandatory lookup contributes without extending its deadline',async t=>{
  const f=indexed(t,245);
  await f.service.index.warm('A',f.records.A,()=>{});
  const query=f.service.index.query.bind(f.service.index);
  f.service.index.query=async(text,signal)=>{
    await wait(165,undefined,{signal});
    return query(text,signal);
  };
  const turn=await f.recall('海滨邮筒');
  turn.verify();
  assert.match(turn.text,/栈桥/);
  const reply=f.add('OK',{author:'char',turn:turn.message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(turn.attempt,reply);
  const {diagnostics}=await f.action({action:'turn',message:reply});
  assert.equal(diagnostics.eligible,1);
  assert.equal(diagnostics.vectorReady,1);
  assert.equal(diagnostics.semantic,'ready');
});
test('A stalled query does not start a fresh wait after a slow lookup',async t=>{
  const f=indexed(t,210);
  const clock=performance.now();
  let returned;
  const run=f.writer.manager.run;
  f.writer.manager.run=async(...args)=>{
    const result=await run(...args);
    returned=performance.now();
    return result;
  };
  f.service.index.encoder.encode=async (texts,signal)=>wait(1500,[],{signal});
  await f.recall('山谷风铃');
  const ended=performance.now();
  console.log('Mandatory lookup and stalled query (ms)',Math.round(ended-clock),'tail',Math.round(ended-returned));
  assert.ok(ended-returned<100);
});
test('Opening an authorized chat primes the worker even with all vectors cached',async t=>{
  const f=indexed(t,0);
  const idx=f.service.index;
  await idx.warm('A',f.records.A,()=>{});
  const primed=Promise.withResolvers();
  idx.encoder.prime=()=>primed.resolve(true);
  f.service.bind('owner',randomUUID(),'A',Date.now()+30000,2);
  assert.equal(await Promise.race([primed.promise,wait(250).then(()=>false)]),true);
});
const memory='我们在海边看日落，后来去了书店。';
const chat='刚刚突然想起咱们那次在海边看日落的事了';
for(const detail of ['','特别漂亮的'])test('Dialogue and memories respect the same weekday '+detail,async t=>{
  const f=memoryFixture(t,{encoder:{version:'same',dimensions:2,encode:async texts=>
    texts.map(()=>Float32Array.from([1,0]))}});
  const query=chat.replace('海边看','周六海边看'+detail);
  const other='周五我们在海边看'+detail+'日落。';
  if(detail)f.remember(other);
  else f.add(other);
  const turn=await f.recall(query);
  assert.equal(turn.injected.length,0);
  assert.equal(turn.text,'');
  const correct='周六海边看'+detail+'日落，晚霞很美。';
  if(detail)f.remember(correct);
  else f.add(correct);
  const next=await f.recall(query);
  assert.ok(next.text.includes(correct));
  assert.ok(!next.text.includes('周五'));
  next.verify();
});
test('A high semantic score cannot erase concrete constraints in a recalled phrase',async t=>{
  const f=memoryFixture(t,{encoder:{version:'same',dimensions:2,encode:async texts=>
    texts.map(()=>Float32Array.from([1,0]))}});
  f.remember(memory);
  for(const word of ['周六','小陈的','李的','二号','西侧码头的','别提']){
    assert.equal((await f.recall(chat.replace('海边',word+'海边'))).injected.length,0,word);
  }
  assert.equal((await f.recall(chat.replace('日落','夕阳'))).injected.length,1);
});
test('A phrase starting with a Chinese number cannot match a longer number',async t=>{
  const f=memoryFixture(t);
  const query='刚刚突然想起咱们那次在二号站台看日落的事了';
  f.remember('我们在十二号站台看日落。');
  assert.equal((await f.recall(query)).injected.length,0);
  const correct=f.remember('我们在二号站台看日落。');
  assert.deepEqual((await f.recall(query)).injected.map(r=>r.id),[correct.id]);
});
test('A conversational Chinese topic beats a partial document with a single slot',async t=>{
  const f=memoryFixture(t);
  f.configure({budget:4800,count:1});
  f.remember(memory);
  f.remember('只有海边的散步。');
  f.remember('海边日落',{hidden:true});
  saveMaterial(f.writer,'A',{id:'material-'+randomUUID(),kind:'document',title:'Guide',
    content:'海边观光指南',domain:'reference',importance:6,created:1,updated:1,version:1,authorized:true,archived:false});
  const turn=await f.recall(chat);
  assert.deepEqual(turn.injected.map(x=>x.text),[memory]);
  assert.equal(turn.context.messages.at(-1).content,chat);
  turn.verify();
});
test('Conversational matching retains identity, place, number and refusal constraints',async t=>{
  const f=memoryFixture(t);
  f.remember(memory);
  for(const word of ['小陈的','李的','西侧码头的','7号','A区的','周六','别提']){
    const turn=await f.recall(chat.replace('海边',word+'海边'));
    assert.equal(turn.injected.length,0,word);
  }
});
