import assert from 'node:assert/strict';
import {test} from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';

const records=[
  '摄影师向阳的生日礼物是胶片。',
  '钢琴老师向阳的生日礼物是花束。',
  '周二在山茶广场的集合地点是北门。',
  '周六在山茶广场的集合地点是西门。',
  '五月去苏州旅行的约定是清晨在桥边见面。',
  '芙蓉码头的第13号窗口寄存了背包。',
  '墨竹书店的自取码是 GREEN591。',
  '阿夏最喜欢的饮料是红茶。'
];

for(const mode of ['native','fallback']){
  for(const [query,expected] of [
    ['摄影师向阳的生日礼物还记得吗？',0],
    ['向阳的生日礼物还记得吗？'],
    ['摄影师向晴的生日礼物还记得吗？'],
    ['舞蹈老师向阳的生日礼物还记得吗？'],
    ['周六在山茶广场的集合地点还记得吗？',3],
    ['周一在山茶广场的集合地点还记得吗？'],
    ['周二在山楂广场的集合地点还记得吗？'],
    ['山茶广场的集合地点还记得吗？'],
    ['六月去苏州旅行的约定还记得吗？'],
    ['芙蓉码头的第3号窗口还记得吗？'],
    ['芙蓉码头第１３号窗口，咱们寄存了什么东西？',5],
    ['我已经到墨竹书店门口了，能提醒我一下自取码是多少吗？',6],
    ['墨竹书店的自取码不要提，能保密吗？'],
    ['不是墨竹书店的自取码，还记得吗？'],
    ['阿夏不喜欢的饮料还记得吗？'],
    ['等会儿给阿夏带杯喝的，她平时最喜欢哪种饮料？',7],
  ])test(mode+' question evidence · '+query,async t=>{
    const f=memoryFixture(t);
    for(const fact of records)f.remember(fact);
    if(mode==='native'){
      const run=f.writer.manager.run;
      f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,
        async search(text,mode,check,account,inspect){
          check();
          const rows=await ob.list();
          inspect?.(rows);
          return rows;
        }
      }));
    }
    const result=await f.recall(query);
    assert.deepEqual(result.injected.map(r=>r.text),expected===undefined?[]:[records[expected]]);
    assert.equal(result.context.messages.at(-1).content,query);
    result.verify();
  });
}

test('A relative day in a movement clause cannot select an unrelated dated event',async t=>{
  const f=memoryFixture(t);
  f.remember(records[2]);
  const result=await f.recall('昨天经过山茶广场，集合地点我忘了。还记得吗？');
  assert.deepEqual(result.injected,[]);
});

test('A dated introduction and a separate instruction preserve the undated subject',async t=>{
  const f=memoryFixture(t),fact='青鸟展馆的展厅编号是 C15。';
  f.remember(fact);
  f.remember('青鸟展馆的开放时间是八点。');
  f.remember('云海展馆的展厅编号是 D27。');
  const query='昨天经过青鸟展馆，发现有些事没处理。展厅编号是多少？请用英文回答。';
  const result=await f.recall(query);
  assert.deepEqual(result.injected.map(r=>r.text),[fact]);
  assert.equal(result.context.messages.at(-1).content,query);
  result.verify();
});

test('An alternative ticket cannot be inferred from the only matching venue',async t=>{
  const f=memoryFixture(t);
  f.remember('翡翠影院的门票号码是 S83。');
  assert.deepEqual((await f.recall('翡翠影院的另一张门票号码还记得吗？')).injected,[]);
});

for(const query of [
  '昨天经过青鸟展馆，小林的资料忘记带了。展厅编号是多少？',
  '青鸟展馆的展厅编号是多少？我指的是小林的。',
  '青鸟展馆昨天的展厅编号是多少？',
  '昨天经过青鸟展馆，展厅编号是多少？保密。'
])test('Incidental dates cannot erase a qualification · '+query,async t=>{
  const f=memoryFixture(t);
  f.remember('青鸟展馆的展厅编号是 C15。');
  assert.deepEqual((await f.recall(query)).injected,[]);
});

for(const [fact,query,hit=false] of [
  ['四月在江边的约定是下午见面。','四月在江边的约定还记得吗',true],
  ['十一月在江边的约定是下午见面。','一月在江边的约定还记得吗？'],
  ['芙蓉码头的第13号窗口在3楼。','芙蓉码头的第3号窗口还记得吗？'],
  ['小杨不喜欢的饮料是汽水。','小杨喜欢的饮料是什么？']
])test('Question qualifiers stay attached to their subject · '+query,async t=>{
  const f=memoryFixture(t);
  f.remember(fact);
  const result=await f.recall(query);
  assert.deepEqual(result.injected.map(r=>r.text),hit?[fact]:[]);
});

test('Native hits still need the correct day when extended lookup is disabled',async t=>{
  const f=memoryFixture(t);
  f.remember(records[2]);
  f.configure({retrieve:false});
  const run=f.writer.manager.run;
  f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,search:async()=>ob.list()}));
  assert.deepEqual((await f.recall('周六在山茶广场的集合地点还记得吗？')).injected,[]);
  assert.equal((await f.recall('周二在山茶广场的集合地点还记得吗？')).injected.length,1);
});
