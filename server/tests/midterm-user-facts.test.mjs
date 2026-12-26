import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';
import {memoryFixture} from './memory-15-fixture.mjs';

const query='今天说了好多呀，你还记得我喝的是什么，还有后来选了什么小礼物吗？用一句中文回我。';
const locker='蒲公英车站的储物柜编号是 DOVE731，里面放的是那把浅橙色的伞。记得顺路取出来呀。';
const tea='顺路买了杯桃子乌龙，杯套是淡紫色的，好可爱。';
function fixture(t,options){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-25T04:00:00Z')});
  return memoryFixture(t,options);
}

test('A two-topic follow-up recovers the user statement absent from the twelve recent turns',async t=>{
  const f=fixture(t),history=[];
  const pair=(text,reply)=>{
    const turn=f.add(text,{hours:1});
    f.add(reply,{hours:1,turn,author:'char'});
    history.push({role:'user',text},{role:'assistant',text:reply});
    return turn;
  };
  for(let n=0;n<120;n++)f.add('之前的闲聊 '+n,{hours:2});
  pair('路过蒲公英车站，储物柜几号？',locker);
  const source=pair(tea,'Peach oolong sounds lovely.');
  pair('杯套是什么颜色？','淡紫色。');
  for(let n=4;n<=17;n++)pair('散步听歌 '+n,'今天不错 '+n);
  pair('最后选了阅读灯当小礼物。','这份礼物很实用。');
  pair('再确认一下车站柜号？','柜号没有变。');
  const message=f.add(query,{hours:0});
  const context=new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),
    {current:{text:query},history},{input:24000,settings:{history:12},memoryReserve:1200});
  assert.equal(context.selection.includedTurns,12);
  const before=JSON.stringify(context.messages);
  assert.match(before,/阅读灯/);
  assert.doesNotMatch(before,/桃子乌龙|DOVE731/);
  const verify=await f.service.recall('owner',{...f.ref,message},message,randomUUID(),query,context,
    AbortSignal.timeout(5000),undefined,{recent:context.recent});
  const after=JSON.stringify(context.messages);
  assert.match(after,/阅读灯/);
  assert.doesNotMatch(after,/DOVE731/);
  assert.ok(after.includes(tea));
  assert.ok(context.tokens.memory>0&&context.tokens.memory<=480);
  verify();
  f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(source);
  assert.throws(verify,{code:'memory_stale'});
});

for(const [question,statement] of [
  ['我今天喝了什么？','我喝了一杯桂花酸梅汤。'],
  ['你记得我喝的是啥吗？','刚才点了杯青柠冷萃。'],
  ['还记得今天我喝的哪种饮料吗？','我喝的是山楂气泡饮。'],
  ['今天我喝的饮料是什么？','午休时我喝了瓶白葡萄汽水。'],
  ['我后来选了什么礼物，之前喝了什么？','散步时买了杯黑芝麻拿铁。']
])test('A user can recall a different drink without repeating its name · '+statement,async t=>{
  const f=fixture(t);
  f.add(statement,{hours:1});
  f.add('今天记得喝水。',{author:'char',hours:0});
  assert.ok((await f.recall(question,{offset:480})).text.includes(statement));
});

for(const [reason,statement] of [
  ['water','要记得多喝水。'],['negated','我没有喝桃子乌龙。'],['plan','我想买一杯茉莉花茶。'],
  ['other person','小林买了杯青柠冷萃。'],['for someone else','我买了杯芒果冰沙给小林。'],
  ['question','我喝的是美式吗？'],['other date','昨天买了杯白桃苏打。'],['old timestamp',tea],
  ['assistant',tea],['withdrawn',tea],['other role',tea],['private','保密，我喝了柠檬茶。'],
  ['cup accessory','买了杯套和杯垫。'],['only water','我喝了两口水。'],
  ['plain iced water','我喝了一杯冰水。'],['container','顺路买了杯子送同学。'],
  ['explicit date','我喝了杯草莓奶昔，那是12月18日的事。'],
  ['other recipient','点了杯茉莉奶茶送同事。'],
  ['other day in message','我喝了杯橙汁，是上周三的事。'],
  ['conflict in one message','我喝了杯苹果茶，后来又喝了一杯拿铁。'],
  ['returned','我买了杯薄荷拿铁，不过后来没喝。'],
  ['conflicting',tea],['correction',tea],['ambiguous','我买了杯咖啡和一杯奶茶。'],
  ['disabled',tea],['deleted',tea],['no evidence','礼物是阅读灯。']
])test('A drink question does not infer an answer from '+reason,async t=>{
  const f=fixture(t);
  f.add(locker,{author:'char',hours:1});
  const id=f.add(statement,{role:reason==='other role'?'B':'A',hours:reason==='old timestamp'?25:1,
    author:reason==='assistant'?'char':'user',extra:{revoked:reason==='withdrawn'}});
  if(reason==='deleted')f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(id);
  if(reason==='withdrawn')f.add('你喝的是桃子乌龙。',{author:'char',turn:id,hours:1});
  if(reason==='disabled')f.configure({read:false});
  if(reason==='conflicting')f.add('我喝了杯椰子汁。',{hours:0});
  if(reason==='correction')f.add('说错了，我没喝那杯。',{hours:0});
  assert.equal((await f.recall(query,{recent:['礼物是阅读灯。'],offset:480})).text,'');
});

for(const question of ['小林喝了什么？用中文回我。','我朋友喝的是什么？','我没喝什么，你喝了什么？']){
  test('The subject of a drink question must be the user · '+question,async t=>{
    const f=fixture(t);
    f.add(tea,{hours:1});
    assert.equal((await f.recall(question)).text,'');
  });
}

test('A local date must match even across a UTC day boundary',async t=>{
  const f=fixture(t);
  f.add('我喝了一杯苹果茶。',{hours:14});
  f.add(tea,{hours:1});
  const result=await f.recall('昨天我喝了什么？',{offset:480});
  assert.match(result.text,/苹果茶/);
  assert.doesNotMatch(result.text,/桃子乌龙/);
});

test('Generic linking words cannot connect an unrelated locker reply to a follow-up',async t=>{
  const f=fixture(t);
  f.add(locker,{author:'char',hours:1});
  assert.equal((await f.recall('我当时选的是什么小礼物？')).text,'');
});
