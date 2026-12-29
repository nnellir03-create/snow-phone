import assert from 'node:assert/strict';
import {test} from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';
import {standardWeights} from '../dist/memory/hybrid.js';

function setup(t,{related,lexical=1}={}){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2030-06-10T08:00:00Z')});
  const encoded=[];
  const encoder=related&&{version:'local-pair',dimensions:2,async encode(inputs){
    encoded.push(...inputs);
    return inputs.map(input=>new Float32Array(input.startsWith('query: ')||input==='passage: '+related?[1,0]:[0,1]));
  }};
  const f=memoryFixture(t,{encoder});
  f.configure({hybrid:{...standardWeights,lexical}});
  return {...f,encoded};
}

for(const [question,statement] of [
  ['我今天读了什么？','我读了《秋日笔记》。'],
  ['我昨天修了什么？','我修了旧挂钟。'],
  ['我绣的是啥？','我绣了两只白鹤。'],
  ['我喝的是什么？','我在屋顶喝了紫苏梅子露。']
])test('Quoted action without a repeated object · '+question,async t=>{
  const f=setup(t);
  f.add(statement,{hours:question.includes('昨天')?25:1});
  const result=await f.recall(question,{offset:480});
  assert.ok(result.text.includes(statement));
  result.verify();
});

for(const [question,statement] of [
  ['我今天喝了什么？','晚餐配的是自家酿的金桔露。'],
  ['我今天读了什么？','午休把《鲸落》翻到了末页。'],
  ['我修了什么？','那台收音机被我弄好了。'],
  ['Which station did I leave from?','I boarded at Cedar Junction.']
])test('Local semantic evidence without lexical weight · '+question,async t=>{
  const f=setup(t,{related:statement,lexical:0});
  f.add(statement,{hours:1});
  f.add('请保密，旁边有个秘密。',{hours:0.5});
  const result=await f.recall(question,{offset:480});
  assert.ok(f.encoded.includes('passage: '+statement));
  assert.ok(f.encoded.every(input=>!input.includes('秘密')));
  assert.ok(result.text.includes(statement));
  result.verify();
});

test('Disabled lexical evidence stays disabled when no encoder is installed',async t=>{
  const f=setup(t,{lexical:0});
  f.add('我读了《月光》。',{hours:1});
  assert.equal((await f.recall('我读了什么？')).text,'');
});

for(const [question,statement] of [
  ['我今天读了什么？','小满读了《芦苇》。'],
  ['我今天读了什么？','我打算读《芦苇》。'],
  ['我今天读了什么？','我没读《芦苇》。'],
  ['我今天读了什么？','我昨天读了《芦苇》。'],
  ['我今天喝了什么？','我没有喝金桔露。'],
  ['我今天喝了什么？','小夏喝了金桔露。']
])test('Strong similarity cannot override scope · '+statement,async t=>{
  const f=setup(t,{related:statement});
  f.add(statement,{hours:1});
  assert.equal((await f.recall(question,{offset:480})).text,'');
});

test('A follow-up correction invalidates the selected original even before dispatch',async t=>{
  const old='我读了《旷野》。',correction='我没有读《旷野》。';
  const f=setup(t,{related:old});
  f.add(old,{hours:1});
  const later=f.add('午饭吃得很饱。',{hours:0.5});
  const query='我今天读了什么？';
  const hit=await f.recall(query,{offset:480});
  assert.ok(hit.text.includes(old));
  hit.verify();
  f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text',?) WHERE id=?").run(correction,later);
  assert.throws(hit.verify,{code:'memory_stale'});
  assert.equal((await f.recall(query,{offset:480,recent:[correction]})).text,'');
});

test('A privacy veto or an unavailable day never becomes a semantic fallback',async t=>{
  const statement='我修了旧挂钟。';
  const f=setup(t,{related:statement});
  f.add(statement,{hours:1});
  for(const query of ['我今天修了什么？','保密，我修了什么？'])assert.equal((await f.recall(query)).text,'');
});

test('A long-term semantic paraphrase can match a unique name without an exact predicate',async t=>{
  const statement='陆遥最常搭乘的是城际列车。';
  const f=setup(t,{related:statement,lexical:0});
  f.remember(statement);
  const hit=await f.recall('陆遥日常的交通方式是什么？');
  assert.deepEqual(hit.injected.map(r=>r.text),[statement]);
});

for(const [query,answer] of [
  ['我喝了什么？','我喝了一杯拿铁。'],
  ['我今天喝了什么？','我喝了一瓶矿泉水。'],
  ['我今天修理了什么？','我修理了钟。'],
  ['我缝的是什么？','我缝了帽子。']
])test('Literal predicates retain short names · '+answer,async t=>{
  const f=setup(t);
  f.add(answer,{hours:1});
  assert.ok((await f.recall(query,{offset:480})).text.includes(answer));
});
for(const query of ['我读了什么？','我修理了什么？','我绣的是啥？'])
  test('An unrelated acquisition does not support another predicate · '+query,async t=>{
    const f=setup(t);
    f.add('顺路买了杯桃子乌龙，杯套是淡紫色的。',{hours:1});
    assert.equal((await f.recall(query)).text,'');
  });

test('A linked correction takes priority over old wording, unrelated changes do not',async t=>{
  const f=setup(t);
  f.add('我的陶艺课约在周三。',{hours:4});
  f.add('陶艺课改到了周四。',{hours:3});
  f.add('更正，陶艺课改成周六了。',{hours:2});
  f.add('小周的钢琴课改成周一了。',{hours:1});
  const result=await f.recall('我的陶艺课在什么时候？');
  assert.match(result.text,/周六/);
  assert.doesNotMatch(result.text,/周三|周四|周一/);
});

test('An explicit correction without a repeated predicate does not strand the stale answer',async t=>{
  const f=setup(t);
  f.add('我读了《山谷》。',{hours:2});
  f.add('说错了，不是《山谷》，是《沙洲》。',{hours:1});
  const result=await f.recall('我读了什么？');
  assert.match(result.text,/沙洲/);
  assert.doesNotMatch(result.text,/我读了《山谷》/);
});

test('Editing unrelated dialogue does not invalidate a semantic match',async t=>{
  const old='午休把《鲸落》翻到了末页。';
  const f=setup(t,{related:old,lexical:0});
  f.add(old,{hours:2});
  const id=f.add('阳台风很大。',{hours:1});
  const hit=await f.recall('我读了什么？');
  assert.ok(hit.text.includes(old));
  f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text',?) WHERE id=?").run('窗外风很大。',id);
  hit.verify();
});

for(const other of ['同桌喝了红豆汤。','朋友说我喝了红豆汤。','如果我喝了红豆汤就好了。','我想喝红豆汤。','我同事喝了一杯可可牛乳。'])
  test('Open question needs attributable evidence · '+other,async t=>{
    const f=setup(t);
    f.add(other,{hours:1});
    assert.equal((await f.recall('我今天喝了什么？',{offset:480})).text,'');
  });

test('Negation has an object and cannot retract a different work',async t=>{
  const f=setup(t);
  f.add('我读了《春山》。',{hours:2});
  f.add('我没读《晚风》。',{hours:1});
  const hit=await f.recall('我读了什么？');
  assert.match(hit.text,/春山/);
  assert.doesNotMatch(hit.text,/晚风/);
});

for(const [query,old,other] of [
  ['项目A的截止日期？','项目A的截止日期在周五。','项目B的截止日期改到周二了。'],
  ['When is the Cedar project deadline?', 'The Cedar project deadline is Monday.', 'The Pine project deadline changed to Thursday.'],
  ['我的陶艺课时间？','我的陶艺课时间是周一。','小周的陶艺课时间改到周三了。']
])test('A shared noun alone cannot connect corrections · '+query,async t=>{
  const f=setup(t);
  f.add(old,{hours:2});
  f.add(other,{hours:1});
  const result=await f.recall(query);
  assert.ok(result.text.includes(old));
  assert.ok(!result.text.includes(other));
});

for(const [query,old,update] of [
  ['我今天读了什么？','我读了《旷野》。','更正，《旷野》是妹妹看的，我看的是《秋水》。'],
  ['海盐社的面试结果呢？','海盐社的面试我过了。','我说错了，过的是小鹿，我还在等消息。'],
  ['When is the Aurora meeting?', 'The Aurora meeting is on Tuesday.', 'Actually, it moved to Friday.'],
  ['我剪了什么？','我剪了窗花。','更正，窗花是邻居剪的，我剪的是喜字。']
])test('A corrected source must be revalidated without repeating the question · '+query,async t=>{
  const f=setup(t);
  f.add(old,{hours:2});
  const id=f.add('雨过天晴。',{hours:1});
  const hit=await f.recall(query,{offset:480});
  assert.ok(hit.text.includes(old));
  hit.verify();
  f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text',?) WHERE id=?").run(update,id);
  assert.throws(hit.verify,{code:'memory_stale'});
  const current=await f.recall(query,{offset:480});
  assert.ok(current.text.includes(update));
  current.verify();
  f.db.prepare('UPDATE messages SET deleted=1,revision=revision+1 WHERE id=?').run(id);
  assert.throws(current.verify,{code:'memory_stale'});
});

test('A dated lookup never imports a later day through the correction path',async t=>{
  const f=setup(t);
  f.add('我看了《远方》。',{hours:25});
  const update='更正，《远方》改成《西行》。';
  f.add(update,{hours:1});
  const current=await f.recall('我昨天看了什么？',{offset:480});
  assert.ok(!current.text.includes(update));
});

for(const verified of [false,true])test('A visible second topic must agree with the authorized timeline · verified='+verified,async t=>{
  const f=setup(t);
  const source='我缝了围巾。',later='后来我选了长裙当礼物。';
  f.add(source,{hours:2});
  f.add(later,{hours:1,role:verified?'A':'B'});
  const result=await f.recall('今天聊了挺多，我缝了什么，后来选了什么礼物？',{recent:[later],offset:480});
  assert.equal(result.text.includes(source),verified);
  result.verify();
});

test('A later unrelated conjunction cannot veto a direct answer',async t=>{
  const f=setup(t);
  f.add('我读了《晴天》。',{hours:2});
  f.add('我买了鲜花和水果。',{hours:1});
  assert.match((await f.recall('我读了什么？')).text,/晴天/);
});

for(const [query,answer] of [
  ['我在月桂书店读了什么？','在月桂书店翻完了《风车》。'],
  ['我在星光剧场看了什么？','星光剧场上演了《飞天》。']
])test('A shared location can rank a quote with a different predicate · '+query,async t=>{
  const f=setup(t);
  f.add(answer,{hours:2});
  f.add('今天到处都很安静。',{hours:1});
  const hit=await f.recall(query,{offset:480});
  assert.ok(hit.text.includes(answer));
  hit.verify();
});

test('A different title corrects its own statement, never a neighboring quoted work',async t=>{
  const f=setup(t);
  const row='我读了《白鹭》。';
  f.add(row,{hours:2});
  f.add('更正，《紫藤》改成《槐树》。',{hours:1});
  const hit=await f.recall('我读了什么？');
  assert.ok(hit.text.includes(row));
  assert.doesNotMatch(hit.text,/紫藤|槐树/);
});

for(const count of [1,5])for(const [query,source,update,linked] of [
  ['When is the Aurora meeting?','The Aurora meeting is on Tuesday.','My dentist appointment moved to Friday.',false],
  ['When is the Aurora project meeting?','I rescheduled the Aurora project meeting to Friday.','I moved the Aurora meeting to Saturday instead.',true],
  ['When is the Aurora project meeting?','I rescheduled the Aurora project meeting to Friday.','I moved the Borealis meeting to Saturday instead.',false]
])test('Scoped updates respect the original subject and slot count '+count+' · '+update,async t=>{
  const f=setup(t);
  f.configure({count});
  f.add(source,{hours:3});
  f.add(update,{hours:2});
  const hit=await f.recall(query);
  assert.ok(hit.text.includes(linked?update:source));
  assert.ok(!hit.text.includes(linked?source:update));
  hit.verify();
});
