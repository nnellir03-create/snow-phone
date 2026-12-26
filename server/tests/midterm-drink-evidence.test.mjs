import assert from 'node:assert/strict';
import {test} from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';

const tea='顺路买了杯桃子乌龙，杯套是淡紫色的，好可爱。';
const query='我今天喝了什么？';
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-25T16:30:00Z')});
  return memoryFixture(t);
}

for(const statement of ['我买了瓶洗发水。','我买了瓶香水。','点了一罐油漆。','我买了杯冰淇淋。']){
  test('A container is insufficient evidence of a drink · '+statement,async t=>{
    const f=fixture(t);
    f.add(statement,{hours:0.1});
    assert.equal((await f.recall(query,{offset:480})).text,'');
  });
}
for(const [statement,keep] of [
  ['后来我喝了杯西瓜汁。',false],['回家以后我又喝了杯梨汁。',false],
  ['小林没喝咖啡。',true],['他没有喝苹果茶。',true],['小林喝了杯牛奶。',true],
  ['我没喝那杯。',false],['我买了瓶香水。',true]
]){
  test('Drink conflicts follow the speaker · '+statement,async t=>{
    const f=fixture(t);
    f.add(tea,{hours:0.2});
    f.add(statement,{hours:0.1});
    assert.equal((await f.recall(query,{offset:480})).text.includes(tea),keep);
  });
}

for(const question of [query,'今天说了好多呀，你还记得我喝的是什么，还有后来选了什么小礼物吗？用一句中文回我。']){
  test('Do not substitute a rolling day for missing local time · '+question,async t=>{
    const f=fixture(t);
    f.add(tea,{hours:1});
    assert.equal((await f.recall(question)).text,'');
    assert.equal((await f.recall(question,{offset:480})).text,'');
    assert.ok((await f.recall(question,{offset:0})).text.includes(tea));
  });
}

test('A changed competing turn invalidates the drink before send, unrelated edits do not',async t=>{
  const f=fixture(t);
  f.add(tea,{hours:0.2});
  const id=f.add('我出门了。',{hours:0.1});
  const other=f.add('我出门了。',{role:'B',hours:0.1});
  const result=await f.recall(query,{offset:480});
  assert.ok(result.text.includes(tea));
  const edit=f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.text',?) WHERE id=?");
  edit.run('我喝了杯西瓜汁。',other);
  edit.run('我散步了。',id);
  result.verify();
  edit.run('我喝了杯西瓜汁。',id);
  assert.throws(result.verify,{code:'memory_stale'});
  assert.equal((await f.recall(query,{offset:480})).text,'');
});

test('Unrelated recent text cannot establish a calendar day for an older drink',async t=>{
  const f=fixture(t);
  f.add(tea,{hours:1});
  const recent='最后选了阅读灯当小礼物。';
  f.add(recent,{hours:0.1});
  const result=await f.recall('今天聊得真开心，还记得我喝的是什么吗？',{recent:[recent]});
  assert.equal(result.text,'');
});

test('A direct date constraint remains binding even with a conversation recap',async t=>{
  const f=fixture(t);
  f.add(tea,{hours:1});
  const result=await f.recall('今天聊得真开心，我今天喝了什么？',{recent:['散步']});
  assert.equal(result.text,'');
});

test('The local day can change between selection and send without a database write',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-25T16:59:59Z')});
  const f=memoryFixture(t);
  f.add(tea,{hours:1});
  const result=await f.recall(query,{offset:420});
  assert.ok(result.text.includes(tea));
  t.mock.timers.tick(2000);
  assert.throws(result.verify,{code:'memory_stale'});
});

test('An emphatic user correction still blocks a purchase',async t=>{
  const f=fixture(t);
  f.add(tea,{hours:0.2});
  f.add('我其实没有喝那杯。',{hours:0.1});
  assert.equal((await f.recall(query,{offset:480})).text,'');
});

test('A recap cannot ignore contradictory evidence outside the anchored minute',async t=>{
  const f=fixture(t);
  f.add('我喝了杯西瓜汁。',{hours:0.2});
  f.add(tea,{hours:0.1});
  const recent='我去散步了。';
  f.add(recent,{hours:0.1});
  assert.equal((await f.recall('今天聊得真开心，还记得我喝的是什么吗？',{recent:[recent]})).text,'');
});

test('Milk as part of a product name does not establish a drink',async t=>{
  const f=fixture(t);
  f.add('我买了瓶洗面奶。',{hours:0.1});
  assert.equal((await f.recall(query,{offset:480})).text,'');
});
