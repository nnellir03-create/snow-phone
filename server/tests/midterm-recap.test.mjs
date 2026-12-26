import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';
import {memoryFixture} from './memory-15-fixture.mjs';

const tea='顺路买了杯桃子乌龙，杯套是淡紫色的，好可爱。';
const gift='最后选了阅读灯当小礼物。';
const recap='今天说了好多呀，你还记得我喝的是什么，还有后来选了什么小礼物吗？用一句中文回我。';

for(const [question,topic,at=18] of [
  [recap,gift],
  [recap,'那盏便携夹式阅读灯看起来正合适，你愿意把它当小礼物送我吗？',9],
  ['今天聊了不少，你记得我喝了啥，以及后来看的什么电影吗？','后来我看了部电影叫《远山》。']
])test('A conversation recap across twenty turns follows visible user evidence · '+topic,async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-26T00:04:07Z')});
  const f=memoryFixture(t),history=[];
  for(let n=0;n<120;n++)f.add('演练日记 #'+n+'，散步。',{hours:2});
  let topicId;
  for(let n=1;n<=19;n++){
    const text=n===1?'路过蒲公英车站，储物柜几号？':n===2?tea:n===3?'杯套什么颜色？':
      n===at?topic:n===19?'再确认一下车站柜号？':'今天散步听歌 '+n;
    const reply=n===1?'柜号是 DOVE731。':n===2?'Peach oolong sounds lovely.':at===9&&n===at?'送给你的模拟订单 · 便携夹式阅读灯':'好的 '+n;
    const turn=randomUUID(),hours=(20-n)*40/3600;
    f.add(text,{turn,id:turn,hours:hours+10/3600});
    f.add(reply,{turn,author:'char',hours:hours-10/3600});
    history.push({role:'user',text},{role:'assistant',text:reply});
    if(n===at)topicId=turn;
  }
  const message=f.add(question,{hours:0});
  const context=new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),
    {current:{text:question},history},{input:24000,settings:{history:12},memoryReserve:1200});
  assert.equal(context.selection.includedTurns,12);
  const before=JSON.stringify(context.messages);
  if(at===9)assert.ok(!context.recent.includes(topic),'the normal three-turn ranking hints cannot see turn nine');
  assert.ok(before.includes(topic));
  assert.ok(!before.includes(tea));
  const verify=await f.service.recall('owner',{...f.ref,message},message,randomUUID(),question,context,
    AbortSignal.timeout(5000),undefined,{recent:context.recent});
  const after=JSON.stringify(context.messages);
  assert.ok(after.includes(tea));
  assert.ok(after.includes(topic));
  assert.doesNotMatch(after,/DOVE731/);
  verify();
  f.db.prepare('UPDATE messages SET deleted=1,revision=revision+1 WHERE id=?').run(topicId);
  assert.throws(verify,{code:'memory_stale'});
});

for(const [reason,question,text,options] of [
  ['unrelated user text',recap,'今天散步听歌。',{}],
  ['assistant alone',recap,gift,{author:'char'}],
  ['another role',recap,gift,{role:'B'}],
  ['withdrawn',recap,gift,{extra:{revoked:true}}],
  ['private',recap,'请保密，'+gift,{}],
  ['direct date','今天聊了好多，我今天喝了什么，后来选了什么小礼物？',gift,{}],
  ['older than the existing recall bound',recap,gift,{}],
  ['unconfirmed question',recap,'小礼物选什么好呢？',{}],
  ['negative statement',recap,'我还没选小礼物。',{}],
  ['prior topic only',recap,gift,{hours:30/3600}],
  ['conflict',recap,gift,{}]
])test('No calendar inference or unsupported recap from '+reason,async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-25T16:30:35Z')});
  const f=memoryFixture(t);
  if(reason==='prior topic only')f.add(text,options);
  f.add(tea,{hours:reason==='older than the existing recall bound'?25:20/3600});
  if(reason==='conflict')f.add('后来我喝了杯西瓜汁。',{hours:15/3600});
  if(reason!=='prior topic only')f.add(text,{hours:10/3600,...options});
  assert.equal((await f.recall(question,{recent:[text]})).text,'');
});
