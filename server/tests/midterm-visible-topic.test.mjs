import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';
import {memoryFixture} from './memory-15-fixture.mjs';

const query='今天说了好多呀，你还记得我喝的是什么，还有后来选了什么小礼物吗？用一句中文回我。';
const tea='顺路买了杯桃子乌龙，杯套是淡紫色的，好可爱。';
const topic='那盏便携夹式阅读灯看起来正合适，你愿意把它当小礼物送我吗？';
const card='送给你的模拟订单 · 便携夹式阅读灯';

async function replay(t,{user=topic,reply=card,at=9,link='same',extra={},role='A',hidden=false,
  question=query,stored=reply,conflict=false,bubbleParts,storedUser=user}={}){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-26T00:04:07Z')});
  const f=memoryFixture(t),history=[];
  for(let n=0;n<120;n++)f.add('演练日记 #'+n+'，散步。',{hours:2});
  let userId,replyId;
  for(let n=1;n<=19;n++){
    const text=n===2?tea:n===at?user:n===10&&conflict?'后来我喝了杯梨汁。':'听歌散步 '+n;
    const answer=n===at?reply:'好的 '+n;
    const opts=n===at?{role,extra}:{};
    const turn=f.add(n===at?storedUser:text,{...opts,hours:((20-n)*40+10)/3600});
    const id=f.add(n===at?stored:answer,{author:'char',hours:((20-n)*40-10)/3600,
      role:n===at?role:'A',turn:n!==at||link==='same'?turn:link==='different'?randomUUID():null,
      extra:n===at&&link==='unbound'?{shopOrderId:'gift-'+turn}:
        n===at&&link==='wrong'?{shopOrderId:'gift-'+randomUUID()}:{}});
    if(n===at){userId=turn;replyId=id;}
    history.push({role:'user',text,...(n===at&&bubbleParts&&{bubbleParts})},{role:'assistant',text:answer});
    if(n===at&&link==='unbound'){
      f.add('那就选它吧。',{author:'char',turn,hours:((20-n)*40-20)/3600});
      history.push({role:'assistant',text:'那就选它吧。'});
    }
  }
  const message=f.add(question,{hours:0});
  const context=new ContextBuilder().build('private-chat',new LanguageScenes().get('private-chat','text'),
    {current:{text:question},history},{input:24000,settings:{history:12},memoryReserve:1200});
  assert.equal(context.selection.includedTurns,12);
  assert.ok(!context.recent.includes(user));
  if(hidden)context.dialogueStart=context.messages.findIndex(m=>m.content===user)+2;
  const before=JSON.stringify(context.messages);
  assert.ok(!before.includes(tea));
  const verify=await f.service.recall('owner',{...f.ref,message},message,randomUUID(),question,context,
    AbortSignal.timeout(5000),undefined,{recent:context.recent});
  const after=JSON.stringify(context.messages);
  return {f,userId,replyId,verify,hit:after.includes(tea),before,after};
}

for(const [name,options] of [
  ['bound card',{}],['unbound adjacent card',{link:'unbound'}],
  ['current gift card label',{reply:'送给你的礼物 · 便携夹式阅读灯',link:'unbound'}],
  ['visible user statement',{user:'后来我选了便携夹式阅读灯当小礼物。',reply:'好呀。'}],
  ['different item',{user:'我喜欢那条月光石手链，能把它当小礼物送我吗？',reply:'送给你的模拟订单 · 月光石手链'}]
])test('Turn nine grounds a recap beyond three recent turns · '+name,async t=>{
  const {f,userId,replyId,verify,hit,before,after}=await replay(t,options);
  assert.ok(hit);
  assert.equal(after.split(options.reply??card).length,before.split(options.reply??card).length);
  verify();
  f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(name==='visible user statement'?userId:replyId);
  assert.throws(verify,{code:'memory_stale'});
});

for(const [name,options] of [
  ['outside dialogue',{at:7}],['preface only',{hidden:true}],['another role',{role:'B'}],
  ['withdrawn',{extra:{revoked:true}}],['privacy',{user:'请保密，'+topic}],
  ['ordinary question',{user:'便携夹式阅读灯算小礼物吗？'}],
  ['plan',{user:'我准备把便携夹式阅读灯当小礼物送人。'}],
  ['tentative plan',{user:'我想买便携夹式阅读灯当小礼物。'}],
  ['future intent',{user:'明天我要选便携夹式阅读灯作为小礼物。'}],
  ['plain question',{user:'小礼物选啥好呀'}],
  ['reported guess',{user:'你猜小礼物是便携夹式阅读灯。'}],
  ['assistant guess',{reply:'我猜你想要便携夹式阅读灯。'}],
  ['different item',{reply:'送给你的模拟订单 · 风铃'}],['different turn',{link:'different'}],
  ['unbound without a link',{link:'missing'}],['unbound with another order',{link:'wrong'}],
  ['invisible card',{reply:'好呀。',stored:card}],['no original card',{stored:'好呀。'}],
  ['dated drink',{question:'今天聊得真开心，我今天喝了什么，后来选了什么小礼物？'}],
  ['conflicting drink',{conflict:true}]
])test('A recap cannot rely on '+name,async t=>{
  assert.equal((await replay(t,options)).hit,false);
});

test('A visible multi-bubble gift request corroborates the full source once',async t=>{
  const bubbleParts=['我刚刚看见了一件东西。',topic],user=bubbleParts.join('\n');
  const {before,after,hit,verify}=await replay(t,{user,bubbleParts,extra:{bubbleParts}});
  assert.equal(before.includes(JSON.stringify(user)),false);
  for(const part of bubbleParts)assert.equal(after.split(part).length,2);
  assert.equal(after.split(card).length,2);
  assert.ok(hit);
  verify();
});

test('One matching bubble cannot corroborate a different saved gift request',async t=>{
  const bubbleParts=['这是别人说的。',topic];
  const result=await replay(t,{user:bubbleParts.join('\n'),bubbleParts,storedUser:topic});
  assert.equal(result.hit,false);
});
