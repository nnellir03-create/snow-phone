import assert from 'node:assert/strict';
import {test} from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';
import {LocalIndex,fuse,standardWeights,weightsSchema} from '../dist/memory/hybrid.js';

function fake(){
  const inputs=[];
  function encode(text){
    inputs.push(text);
    const same=/预防针|疫苗|vaccine/iu.test(text);
    return new Float32Array(same?[1,0]:[0,1]);
  }
  return {inputs,version:'fixture-v1',dimensions:2,async encode(texts){return texts.map(encode)}};
}
const question='预防针约在哪天？';
test('An independent semantic match can recover an eligible seven-day voice transcript, never saved or logged',async t=>{
  const encoder=fake();
  const {add,recall,service,db}=memoryFixture(t,{encoder});
  add('  周四接种疫苗！  ',{extra:{kind:'voiceMessage'}});
  const result=await recall(question,{tools:true});
  assert.match(result.text,/  周四接种疫苗！  /);
  assert.deepEqual(result.injected,[]);
  assert.equal(result.tool.canCorrect(),false);
  result.verify();
  assert.equal(service.index.status('A',[]).ready,0);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM memory_recall_logs').all()).includes('疫苗'));
  await recall(question,{current:result.message});
  assert.equal(encoder.inputs.filter(x=>x.includes('疫苗')).length,2);
});
for(const type of ['foreign','import','expired','voiceCall','revoked','deleted','replaced','review','decline','secret','recent','echo','stale-echo','saved']){
  test('Ineligible evidence is excluded before encoding: '+type,async t=>{
    const encoder=fake(),{add,db,recall,remember}=memoryFixture(t,{encoder});
    const past='周五疫苗 '+type;
    const user=add(type==='decline'?'别记住'+past:type==='secret'?'保密，'+past:past,{
      role:type==='foreign'?'B':'A',hours:type==='expired'||type==='stale-echo'?169:2,
      extra:type==='voiceCall'?{kind:'call'}:{}});
    if(['revoked','echo','stale-echo'].includes(type))db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(user);
    if(type.endsWith('echo'))add('疫苗复述',{author:'char',turn:user,hours:1});
    if(type==='import')db.prepare('UPDATE messages SET source_ordinal=3 WHERE id=?').run(user);
    if(type==='deleted')db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(user);
    if(type==='replaced')db.prepare("UPDATE messages SET replaced_by_attempt='other' WHERE id=?").run(user);
    if(type==='review'){
      db.exec("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','j','auto','review',1)");
      db.prepare("INSERT INTO memory_source_map VALUES('A','j',?,1)").run(user);
    }
    if(type==='saved')remember('同一疫苗',{hidden:true,sources:[user]});
    const result=await recall(question,{recent:type==='recent'?[past]:[]});
    assert.equal(result.text,'');
    assert.deepEqual(encoder.inputs.filter(x=>x.startsWith('passage:')),[]);
  });
}
test('Semantic candidates precede the OB hit limit and corrections are tied to live native evidence',async t=>{
  const encoder=fake(),{remember,recall,action,service,records,configure}=memoryFixture(t,{encoder});
  configure({organize:true});
  for(let i=0;i<36;i++)remember('Blue river '+i);
  const match=remember('周四团子打疫苗');
  remember('另一角色疫苗',{role:'B'});
  remember('推测疫苗',{domain:'inference'});
  remember('隐藏疫苗',{hidden:true});
  remember('归档疫苗',{archived:true});
  const status=await action({action:'indexBatch',restart:true});
  assert.equal(status.ready,37);
  assert.equal(status.missing,0);
  const result=await recall(question,{tools:true});
  assert.deepEqual(result.injected.map(x=>x.id),[match.id]);
  assert.equal(result.tool.canCorrect(),true);
  assert.equal(encoder.inputs.filter(x=>x.includes('疫苗')).length,1);
  assert.equal(service.index.status('B',records.B).ready,0);
  result.verify();
  await action({action:'forget',id:match.id,value:true});
  assert.throws(result.verify);
  assert.equal((await recall(question)).text,'');
});
test('Changing the source during inference cancels a midterm hit',async t=>{
  const encoder=fake(),{add,db,recall}=memoryFixture(t,{encoder});
  const id=add('疫苗不能晚');
  const original=encoder.encode;
  encoder.encode=async texts=>{
    if(texts.some(x=>x.includes('疫苗')))db.prepare('UPDATE messages SET revision=2,deleted=1 WHERE id=?').run(id);
    return original(texts);
  };
  assert.equal((await recall(question)).text,'');
});
test('An inactive reader, private query or greeting does not start the encoder',async t=>{
  const encoder=fake(),{add,configure,recall,action}=memoryFixture(t,{encoder});
  add('周四疫苗');
  for(const text of ['在吗','你好','早安','hello','保密，预防针'])await recall(text);
  configure({hybrid:{...standardWeights,enabled:false}});
  await recall(question);
  configure({hybrid:standardWeights,read:false});
  await recall(question);
  await assert.rejects(action({action:'indexBatch',restart:true}));
  await assert.rejects(action({action:'rankPreview',weights:standardWeights,query:question}));
  assert.deepEqual(encoder.inputs,[]);
});
test('Model faults keep lexical results, no external provider or extra extraction',async t=>{
  const encoder=fake(),{add,recall}=memoryFixture(t,{encoder});
  add('预防针在周五！');
  for(const bad of [async()=>{throw Error()},async()=>[new Float32Array([NaN,0])],async()=>[new Float32Array(384)]]){
    encoder.encode=bad;
    assert.match((await recall(question)).text,/预防针在周五/);
  }
});
test('Revocation during indexing prevents stale vectors or long-term text entering the request',async t=>{
  const encoder=fake(),{add,remember,recall,db}=memoryFixture(t,{encoder});
  const id=add('疫苗安排');
  remember('疫苗在周五',{sources:[id]});
  const original=encoder.encode;
  encoder.encode=async inputs=>{
    if(inputs.some(s=>s.includes('疫苗')))db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1),revision=2 WHERE id=?").run(id);
    return original(inputs);
  };
  const result=await recall(question);
  assert.equal(result.text,'');
  assert.deepEqual(result.injected,[]);
});
test('Cancellation interrupts even a blocked local request and does not retain the result',async t=>{
  const encoder=fake(),{recall,db}=memoryFixture(t,{encoder});
  const controller=new AbortController();
  encoder.encode=()=>new Promise(()=>setImmediate(()=>controller.abort()));
  await assert.rejects(recall(question,{signal:controller.signal}),{name:'AbortError'});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_recall_logs').get().n,0);
});
test('Fail closed on permission loss while the worker is running',async t=>{
  const encoder=fake(),{configure,recall}=memoryFixture(t,{encoder});
  const encode=encoder.encode;
  encoder.encode=async inputs=>{configure({read:false});return encode(inputs)};
  await assert.rejects(recall(question),e=>e.code==='memory_stale');
});
test('Index rebuilds and ranking previews release the OB lease before CPU inference',async t=>{
  const encoder=fake(),{writer,remember,action}=memoryFixture(t,{encoder});
  remember('小猫疫苗');
  const run=writer.manager.run,encode=encoder.encode,held=[];
  let inside=false;
  writer.manager.run=async(...args)=>{
    inside=true;
    try{return await run(...args)}finally{inside=false}
  };
  encoder.encode=async texts=>{held.push(inside);return encode(texts)};
  await action({action:'indexBatch',restart:true});
  await action({action:'rankPreview',weights:standardWeights,query:question});
  assert.deepEqual(held,[false,false]);
});
test('An index can be continued or rebuilt. A changed text or model of equal dimensions invalidates vectors',async()=>{
  const encoder=fake(),index=new LocalIndex(encoder),rows=[{id:'a',content:'one'},{id:'b',content:'two'}];
  const update=()=>index.update('r',rows,AbortSignal.timeout(2000),()=>{},1);
  await update();assert.equal(index.status('r',rows).missing,1);
  await update();assert.equal(index.status('r',rows).missing,0);
  rows[0].content='new';
  assert.equal(index.status('r',rows).missing,1);
  encoder.version='fixture-v2';
  assert.equal(index.status('r',rows).missing,2);
  await update();
  index.invalidate('r');
  assert.equal(index.status('r',rows).ready,0);
});
test('Fusion preserves pins, deduplicates IDs and text, ignores foreign hits, and honors trial weights',()=>{
  const rows=[{id:'a',content:'a',tags:[],pinned:true},{id:'b',content:'b',tags:['cat']},
    {id:'c',content:'c',tags:['cat']},{id:'d',content:'c',tags:[]}];
  const hits=rows.slice(0,2),semantic=[{id:'foreign'},{id:'c'},{id:'d'}];
  const result=fuse(rows,hits,semantic,'cat',{...standardWeights,semantic:2});
  assert.deepEqual(result.rows.map(x=>x.id),['a','c','b']);
  assert.equal(result.diagnostics.find(x=>x.id==='d').duplicate,true);
  assert.equal(weightsSchema.safeParse({...standardWeights,semantic:0,lexical:0}).success,false);
  assert.equal(weightsSchema.safeParse({...standardWeights,semantic:Infinity}).success,false);
});
test('Preview lists actual cost decisions without changing settings, and midterm shares the same budget',async t=>{
  const {action,configure,remember,recall,add,writer}=memoryFixture(t,{encoder:fake()});
  configure({count:1,organize:true});
  add('周五疫苗');
  remember('周五疫苗');
  remember('记得带疫苗本');
  const result=await action({action:'rankPreview',query:question,weights:{...standardWeights,semantic:2}});
  assert.equal(result.hits.filter(h=>h.selected).length,1);
  assert.equal(writer.permissions('A').value.hybrid,undefined);
  const live=await recall(question,{tools:true});
  assert.equal(live.injected.length,1);
  assert.equal(live.tool.canCorrect(),true);
});

test('Ranking diagnostics show channel counts, rank changes, document locations and exact exclusion reasons',async t=>{
  const {action,configure,remember}=memoryFixture(t);
  const current=remember('coffee'),large=remember('coffee '+'large '.repeat(500)),first=remember('coffee at the lake');
  remember('coffee at the lake');
  await action({action:'attachDocument',request:crypto.randomUUID(),authorized:true,title:'Travel',
    content:'Earlier\nCoffee shop on the coast.',folder:'',tags:[]});
  const uploaded=await action({action:'attachDocument',request:crypto.randomUUID(),authorized:true,title:'Ignore',
    content:'coffee private',folder:'',tags:[]});
  const revoked=uploaded.documents.find(d=>d.title==='Ignore');
  await action({action:'documentAccess',id:revoked.id,version:revoked.version,authorized:false});
  configure({count:1,budget:1024});
  const preview=()=>action({action:'rankPreview',query:'coffee',weights:standardWeights});
  const result=await preview();
  assert.deepEqual(result.channels,{lexical:5,semantic:0,tags:0,links:0});
  assert.equal(result.hits.find(h=>h.id===current.id).reason,'present');
  assert.equal(result.hits.find(h=>h.id===large.id).reason,'budget');
  assert.equal(result.hits.find(h=>h.id===first.id).reason,'selected');
  assert.equal(result.hits.filter(h=>h.reason==='duplicate').length,1);
  const document=result.hits.find(h=>h.document);
  assert.equal(document.title,'Travel');
  assert.equal(document.document.paragraph,2);
  assert.equal(document.reason,'count');
  assert.equal(document.prior,5);
  assert.equal(document.rank,5);
  assert.doesNotMatch(JSON.stringify(result),/Coffee shop|coffee private|Ignore/);
  configure({count:5,budget:8000});
  assert.equal((await preview()).hits.find(h=>h.document).selected,true);
});

for(const mode of ['off','off-with-structure','no-tags','no-links'])test('Inactive channels cannot seed hidden concept expansion: '+mode,async t=>{
  const encoder=fake(),f=memoryFixture(t,{encoder});
  const ids=['garden','school','sailing'].map(s=>f.remember('other item about '+s).id);
  await f.action({action:'label',ids,folder:'Personal',tags:[]});
  if(mode==='off-with-structure')await f.action({action:'describe',bucket:ids[0],details:{entity:'小林'}});
  const weights={...standardWeights,enabled:!mode.startsWith('off'),semantic:0,
    ...(mode==='no-tags'?{tags:0}:{}),...(mode==='no-links'?{links:0}:{})};
  f.configure({hybrid:weights,structure:mode==='off-with-structure'});
  const query='Personal';
  const trial=await f.action({action:'rankPreview',query,weights});
  const live=await f.recall(query);
  assert.equal(trial.channels.links,0);
  assert.equal(trial.hits.length,mode==='no-links'?3:0);
  assert.deepEqual(live.injected.map(h=>h.id),trial.hits.filter(h=>h.selected).map(h=>h.id));
  assert.deepEqual(encoder.inputs,[]);
});
for(const mode of ['absent','failed','disabled','zero'])test('Live association and preview use the same pinned ranking: '+mode,async t=>{
  const encoder=mode==='failed'?{...fake(),encode:async()=>{throw Error('Unavailable')}}:undefined;
  const f=memoryFixture(t,{encoder}),pin=f.remember('Important pinned preference',{pinned:true});
  const other=f.remember('Works at the harbor');
  await f.action({action:'describe',bucket:other.id,details:{entity:'小林'}});
  const weights={...standardWeights,enabled:mode!=='disabled',links:mode==='zero'?0:2};
  f.configure({hybrid:weights,structure:true,count:1});
  const query='小林最近怎么样';
  const trial=await f.action({action:'rankPreview',query,weights});
  assert.equal(trial.channels.links,mode==='zero'?0:1);
  assert.equal(trial.hits[0].id,pin.id);
  assert.deepEqual((await f.recall(query)).injected.map(h=>h.id),[pin.id]);
  f.configure({count:2});
  assert.deepEqual((await f.recall(query)).injected.map(h=>h.id),trial.hits.map(h=>h.id));
});
for(const mode of ['no-model','failed'])test('Fallback uses saved weights with explicit tags and disables concept seeds: '+mode,async t=>{
  const encoder=mode==='failed'?{...fake(),encode:async()=>{throw Error('Unavailable')}}:undefined;
  const f=memoryFixture(t,{encoder});
  const first=f.remember('Personal detail'),second=f.remember('New item');
  await f.action({action:'label',ids:[second.id],folder:'Personal',tags:[]});
  const weights={...standardWeights,lexical:2.5,tags:1.8};
  f.configure({hybrid:weights,structure:false});
  const query='Personal',trial=await f.action({action:'rankPreview',query,weights});
  assert.equal(trial.channels.links,0);
  assert.equal(trial.hits[0].parts.lexical,weights.lexical/17);
  assert.deepEqual(trial.hits.map(r=>r.id),[first.id,second.id]);
  assert.deepEqual((await f.recall(query)).injected.map(h=>h.id),trial.hits.map(h=>h.id));
});

for(const type of ['readonly','readonly-echo','promoted','promoted-reply','promoted-echo','new-attempt','other-role','changed'])test(
  'Seven-day search respects original history coordinates before local encoding: '+type,async t=>{
    const encoder=fake(),f=memoryFixture(t,{encoder});
    f.db.exec('CREATE TABLE account_message_origins(role_id TEXT,message_id TEXT,attempt_id TEXT)');
    const reply=['promoted-reply','new-attempt'].includes(type);
    const id=f.add('周四去打疫苗 原文',{author:reply?'char':'user'});
    if(reply)f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(type==='new-attempt'?'new':'old',id);
    const bind=()=>f.db.prepare('INSERT INTO account_message_origins VALUES(?,?,?)').run(type==='other-role'?'B':'A',id,reply?'old':null);
    if(type.startsWith('readonly'))f.db.prepare('UPDATE messages SET source_ordinal=2 WHERE id=?').run(id);
    else if(type!=='changed')bind();
    if(type.endsWith('echo'))f.add('疫苗复述',{turn:id,author:'char',hours:1});
    const result=await f.recall(question);
    if(['new-attempt','other-role','changed'].includes(type)){
      assert.match(result.text,/周四去打疫苗/);
      result.verify();
      if(type==='changed'){bind();assert.throws(result.verify)}
    }else{
      assert.equal(result.text,'');
      assert.deepEqual(encoder.inputs.filter(s=>s.startsWith('passage:')),[]);
    }
    if(type.startsWith('promoted'))assert.ok(f.writer.source('A',id));
  });
test('A promoted source cannot pass lexical midterm recall when the encoder is absent',async t=>{
  const f=memoryFixture(t);
  f.db.exec('CREATE TABLE account_message_origins(role_id TEXT,message_id TEXT,attempt_id TEXT)');
  const id=f.add('我周四去打预防针。');
  f.db.prepare("INSERT INTO account_message_origins VALUES('A',?,NULL)").run(id);
  assert.equal((await f.recall('打预防针的时间？')).text,'');
});

for(const mode of ['absent','catalog','failed','pin','off','plain','unrelated'])
test('Zero lexical weight has one fallback order with or without an unrelated catalog: '+mode,async t=>{
  const encoder=mode==='failed'?{...fake(),encode:async()=>{throw Error('offline')}}:undefined;
  const f=memoryFixture(t,{encoder});
  const item=f.remember('Cedar clinic Thursday');
  const other=f.remember('Orchard weekend',{pinned:mode==='pin'});
  const weights={...standardWeights,enabled:mode!=='off',lexical:mode==='plain'?1:0};
  f.configure({hybrid:weights,structure:false});
  const query='Cedar clinic';
  const compare=async()=>{
    const trial=await f.action({action:'rankPreview',weights,query});
    const expected=mode==='pin'?[other.id]:['off','plain'].includes(mode)?[item.id]:[];
    assert.deepEqual(trial.hits.filter(h=>h.selected).map(r=>r.id),expected);
    for(const tools of [false,true])assert.deepEqual((await f.recall(query,{tools})).injected.map(r=>r.id),expected);
  };
  if(mode!=='catalog')await compare();
  if(['catalog','unrelated','plain','off','pin'].includes(mode)){
    await f.action({action:'label',ids:[other.id],tags:['Other'],folder:'Garden'});
    await compare();
  }
});
for(const mode of ['absent','failed-query','failed-passage','off','plain','semantic'])
test('A disabled seven-day lexical channel stays disabled during vector fallback: '+mode,async t=>{
  const encoder=mode==='absent'?undefined:fake();
  if(mode.startsWith('failed')){
    const encode=encoder.encode;
    encoder.encode=async batch=>{
      if(mode==='failed-query'||batch.some(s=>s.startsWith('passage: ')))throw Error('offline');
      return encode(batch);
    };
  }
  const f=memoryFixture(t,{encoder});
  f.add('Cedar clinic Thursday');
  f.configure({hybrid:{...standardWeights,enabled:mode!=='off',lexical:mode==='plain'?1:0}});
  const chat=await f.recall('Cedar clinic');
  assert.equal(chat.text.includes('Thursday'),['plain','off','semantic'].includes(mode));
});

for(const mode of ['direct','review','locked','read-only','disabled','event','material'])
test('Ranking preview prices correction references only for editable chat memories: '+mode,async t=>{
  const f=memoryFixture(t);
  const query='Cedar clinic',content=query+' Thursday';
  if(mode==='material')await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Visit',folder:'',tags:[],category:2,content});
  else{
    const row=f.remember(content);
    if(mode==='locked')f.db.prepare("INSERT INTO memory_catalog VALUES('A',?,'','[]',1)").run(row.id);
    if(mode==='event')await f.action({action:'describe',bucket:row.id,details:{state:'waiting',eventOn:'2026-12-24'}});
  }
  f.configure({organize:mode!=='disabled',review:mode==='review',write:mode!=='read-only',budget:8000});
  const base=(await f.recall(query)).context.tokens.memory;
  const live=await f.recall(query,{tools:true});
  const exact=live.context.tokens.memory;
  const editable=['direct','event'].includes(mode);
  assert.ok(base>0);
  assert.equal(live.tool.canCorrect(),editable);
  assert.equal(exact-base,editable?45:0);
  for(const budget of new Set([base,exact-1,exact])){
    f.configure({budget});
    const forecast=await f.action({action:'rankPreview',query,weights:standardWeights});
    assert.equal(forecast.hits.length,1);
    assert.doesNotMatch(JSON.stringify(forecast),/"ref"|Thursday/);
    const actual=await f.recall(query,{tools:true});
    assert.equal(actual.injected.length,Number(budget>=exact));
    assert.equal(forecast.hits[0].reason,budget>=exact?'selected':'budget');
    assert.equal(forecast.hits[0].selected,actual.injected.length===1);
  }
});
