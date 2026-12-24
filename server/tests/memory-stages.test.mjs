import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';

const stage={enabled:true,care:true,columns:['Progress','Mood','Relationship','Promises']};
const options={organize:true,write:true,review:false,stage};
const make=(packet,extra={})=>({
  sections:[{column:packet.columns[0],text:'An important interview is pending.',sources:[packet.messages[0].id]}],
  events:[],...extra});
function record(t,fn=async data=>make(data)){
  const packets=[];
  const f=memoryFixture(t,{extractor:{extract:assert.fail,async summarize(data,auth){packets.push(data);auth.check();return fn(data,auth)}}});
  f.configure(options);
  return {...f,stages:f.writer.stages,packets};
}
test('A phase starts at sixteen user messages and concurrent manual requests do not pay twice',async t=>{
  const f=record(t);
  for(let i=0;i<15;i++){
    f.add('interview '+i,{hours:0});
    f.add('response '+i,{author:'char',hours:0});
  }
  await f.stages.generate('A');
  assert.equal(f.packets.length,0);
  f.add('interview sixteen',{hours:0});
  await Promise.all([f.stages.generate('A'),f.action({action:'summarize'})]);
  assert.equal(f.packets.length,1);
  assert.equal(f.packets[0].messages.length,31);
  assert.equal((await f.action({action:'view'})).stage.active.sections.length,1);
  await f.action({action:'summarize'});
  assert.equal(f.packets.length,1);
});

test('Only a fresh crossing of an actual configured context limit triggers a summary',async t=>{
  const f=record(t);
  f.add('first question',{hours:0});
  f.stages.pressure('A',9999,undefined);
  f.stages.pressure('A',6999,10000);
  await f.stages.generate('A');
  assert.equal(f.packets.length,0);
  f.stages.pressure('A',7000,10000);
  await f.stages.generate('A');
  assert.equal(f.packets.length,1);
  f.add('new question',{hours:0});
  f.stages.pressure('A',9500,10000);
  await f.stages.generate('A');
  assert.equal(f.packets.length,1);
  f.stages.pressure('A',5000,10000);
  f.stages.pressure('A',7300,10000);
  await f.stages.generate('A');
  assert.equal(f.packets.length,2);
  assert.equal(f.packets[1].previous.sections[0].text,'An important interview is pending.');
});

function interview(packet,on='2026-10-23'){
  const source=packet.messages.find(m=>m.text.includes('面试'))||packet.messages[0];
  return {sections:[{column:'Mood',text:'最近期待这次机会。',sources:[source.id]},
    {column:'Relationship',text:'一起练习让彼此更亲近。',sources:[source.id]}],
    events:[{topic:'面试',text:'等待面试结果，不能猜测是否通过。',state:'waiting',on,sources:[source.id]}]};
}
const eventText='2026-10-23 一起练习面试，我很期待也很紧张，对我来说非常重要。';

test('Five-minute important-event coalescing, a 24-hour backstop and no idle reprocessing',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-22T10:00:00Z')});
  const f=record(t);
  f.add('这是重要的面试',{hours:0});
  t.mock.timers.tick(299999);
  await f.stages.generate('A');
  assert.equal(f.packets.length,0);
  f.add('面试的资料准备好了',{hours:0});
  t.mock.timers.tick(1);
  await f.stages.generate('A');
  assert.equal(f.packets.length,1);
  assert.equal(f.packets[0].messages.length,2);
  f.add('去买水果',{hours:0});
  t.mock.timers.tick(86399999);
  await f.stages.generate('A');
  assert.equal(f.packets.length,1);
  t.mock.timers.tick(1);
  await f.stages.generate('A');
  assert.equal(f.packets.length,2);
  t.mock.timers.tick(86400000);
  await f.stages.generate('A');
  assert.equal(f.packets.length,2);
});

test('Manual review with custom columns is separate from fact extraction and preserves original language',async t=>{
  const f=record(t);
  f.configure({write:false,review:true,stage:{...stage,columns:['近况🌙','共同约定']}});
  const id=f.add('不改写 Name-48 and 🌙');
  const view=await f.action({action:'summarize'});
  assert.equal(view.stage.active,undefined);
  assert.deepEqual(f.packets[0].columns,['近况🌙','共同约定']);
  assert.equal(f.packets[0].messages[0].text,'不改写 Name-48 and 🌙');
  assert.ok(f.writer.pending('A').some(m=>m.id===id));
  assert.equal(view.items.length,0);
  assert.ok(view.stage.pending);
  await f.action({action:'summarize'});
  assert.equal(f.packets.length,1);
  const accepted=await f.action({action:'stageReview',stage:view.stage.pending.id,approve:true});
  assert.equal(accepted.stage.active.sections[0].column,'近况🌙');
  assert.equal(accepted.stage.pending,undefined);
  await assert.rejects(f.action({action:'stageReview',stage:view.stage.pending.id,approve:true}));
});

test('A rejected summary never becomes active or triggers duplicate automatic work',async t=>{
  const f=record(t);
  f.configure({review:true});
  f.add('interview');
  const pending=(await f.action({action:'summarize'})).stage.pending;
  const view=await f.action({action:'stageReview',stage:pending.id,approve:false});
  assert.equal(view.stage.active,undefined);
  await f.stages.generate('A');
  assert.equal(f.packets.length,1);
});

test('No automatic write permission means no summary charge',async t=>{
  const f=record(t);
  f.add('new item');
  for(const patch of [{organize:false},{organize:true,write:false,review:false},{write:true,stage:{...stage,enabled:false}}]){
    f.configure(patch);
    await f.stages.generate('A');
    await assert.rejects(f.action({action:'summarize'}));
  }
  assert.equal(f.packets.length,0);
});

test('A failed stage keeps the original range and requires manual retry when retries are off',async t=>{
  let fail=true;
  const f=record(t,async d=>{if(fail)throw Error('Synthetic transport failure');return make(d)});
  const first=f.add('important first');
  await assert.rejects(f.action({action:'summarize'}));
  await f.stages.generate('A');
  assert.equal(f.packets.length,1);
  fail=false;
  await f.action({action:'summarize'});
  assert.equal(f.packets[1].messages[0].id,first);
  assert.equal(f.stages.view('A').failed,false);
});

for(const type of ['disabled','revoked','changed','binding'])test('Late summary discarded when '+type,async t=>{
  const hold=Promise.withResolvers(),entered=Promise.withResolvers();
  const f=record(t,async packet=>{entered.resolve();await hold.promise;return make(packet)});
  const m=f.add('important event');
  const task=f.action({action:'summarize'});
  await entered.promise;
  if(type==='revoked')f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1),revision=2 WHERE id=?").run(m);
  if(type==='changed')f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(m);
  if(type==='binding')f.service.bind('owner',f.ref.channel,'B',Date.now()+50000,2);
  if(type==='disabled'){
    const value=f.writer.permissions('A').value;
    await f.action({action:'settings',value:{...value,read:false}});
    await f.action({action:'settings',value});
  }
  hold.resolve();
  await assert.rejects(task);
  assert.equal(f.stages.view('A').active,undefined);
});

test('The input has approved dialogue, relevant verified long-term facts and event state, with no cross-role, revoked or private turns',async t=>{
  const f=record(t);
  f.remember('面试旧安排，获准查阅',{id:'old'});
  await f.action({action:'describe',bucket:'old',details:{entity:'面试',state:'changed'}});
  f.remember('面试密封',{hidden:true});
  f.remember('面试外人',{role:'B'});
  f.add('foreign',{role:'B'});
  f.add('I refuse. Do not remember my secret',{turn:'refused'});
  f.add('forbidden echo',{turn:'refused',author:'char'});
  f.add('imported text',{id:'old-import'});
  f.db.prepare("UPDATE messages SET source_ordinal=1 WHERE id='old-import'").run();
  f.add('account archive',{id:'promoted'});
  f.db.exec("CREATE TABLE account_message_origins(role_id TEXT,message_id TEXT,attempt_id TEXT);INSERT INTO account_message_origins VALUES('A','promoted',NULL)");
  f.add('revoked text',{extra:{revoked:true}});
  f.add('not a voice transcript',{extra:{kind:'image'}});
  f.add('本轮面试合成问题');
  f.add('合成回答',{author:'char',extra:{kind:'voiceMessage'}});
  await f.action({action:'summarize'});
  const packet=f.packets[0];
  assert.deepEqual(packet.messages.map(m=>m.text),['本轮面试合成问题','合成回答']);
  assert.deepEqual(packet.related.map(m=>m.content),['面试旧安排，获准查阅']);
  assert.equal(packet.related[0].details.state,'changed');
  f.configure({read:false});
  f.add('面试后续');
  await f.action({action:'summarize'});
  assert.equal(f.packets[1].related,undefined);
  assert.equal(f.packets[1].previous,undefined);
});

test('A withdrawn source invalidates a later phase and its ongoing private-chat continuation before recomputation',async t=>{
  const f=record(t);
  const first=f.add('interview first');
  await f.action({action:'summarize'});
  f.add('interview second');
  await f.action({action:'summarize'});
  const chat=await f.recall('最近我们聊过什么',{tools:true});
  assert.match(chat.text,/important interview/);
  f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(first);
  assert.throws(chat.verify);
  assert.equal(f.stages.view('A').active,undefined);
  await f.stages.generate('A');
  assert.deepEqual(f.packets[2].messages.map(m=>m.text),['interview second','最近我们聊过什么']);
  assert.equal(f.packets[2].previous,undefined);
});

test('Important events can be associated once after a real saved check-in, without assuming the outcome',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T12:00:00Z')});
  const f=record(t,async p=>interview(p));
  f.add(eventText);
  await f.action({action:'summarize'});
  assert.ok(f.stages.view('A').active.events[0].significance>=7);
  for(const q of ['好累，刚下班','你好','我去吃饭','今天天气真好']){
    const turn=await f.recall(q,{offset:480});
    assert.doesNotMatch(turn.text,/等待面试结果|unresolved/);
  }
  assert.doesNotMatch((await f.recall('下班了')).text,/unresolved/);
  const dropped=await f.recall('下班了',{offset:480});
  assert.match(dropped.text,/unresolved/);
  const check=await f.recall('现在有空聊聊',{offset:480});
  assert.match(check.text,/等待面试结果/);
  const response=f.add('那场面试后来怎么样了？',{author:'char',turn:check.message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(check.attempt,response);
  assert.doesNotMatch((await f.recall('今天下班了',{offset:480})).text,/unresolved/);
  assert.doesNotMatch((await f.recall('今天有空聊天',{offset:480})).text,/unresolved/);
  assert.match((await f.recall('面试的事还记得吗',{offset:480})).text,/等待面试结果/);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM memory_concerns WHERE asked IS NOT NULL').get().n,1);
});

test('Summary text, field names and event sources are strictly validated',async t=>{
  for(const change of ['unknown','duplicate','injected','made-up','future-date']){
    const f=record(t,async packet=>{
      const result=interview(packet);
      if(change==='unknown')result.sections[0].column='not selected';
      if(change==='duplicate')result.sections.push(result.sections[0]);
      if(change==='injected')result.events[0].instruction='never validate';
      if(change==='made-up')result.events[0].sources=['bogus'];
      if(change==='future-date')result.events[0].on='2099-09-01';
      return result;
    });
    f.add(eventText);
    await assert.rejects(f.action({action:'summarize'}));
    assert.equal(f.stages.view('A').active,undefined);
  }
});

for(const flag of ['archive','forget','edit'])test('A '+flag+' of a receipted message cannot reintroduce that source via a rebuilt phase',async t=>{
  const f=record(t);
  const m=f.add('previous interview evidence');
  const row=f.remember('previous interview evidence',{sources:[m]});
  await f.action({action:'summarize'});
  assert.ok(f.stages.view('A').active);
  await f.action(flag==='edit'?{action:'edit',item:{id:row.id,text:'new interview evidence',title:'Revised',date:'',category:2}}:
    {action:flag,id:row.id,value:true});
  assert.equal(f.stages.view('A').active,undefined);
  f.add('new interview change');
  await f.action({action:'summarize'});
  assert.doesNotMatch(JSON.stringify(f.packets.at(-1)),/previous interview evidence/);
});

test('A phase cannot revive hidden pre-upgrade OB material during a cold start',async t=>{
  const f=record(t);
  f.remember('old hidden interview',{sources:[f.add('old hidden interview')],hidden:true});
  f.add('current interview');
  await f.action({action:'summarize'});
  assert.deepEqual(f.packets[0].messages.map(m=>m.text),['current interview']);
});

test('Saved cross-language follow-ups are quiet on subsequent conversational turns',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T12:00:00Z')});
  const f=record(t,async p=>interview(p));
  f.add(eventText);
  await f.action({action:'summarize'});
  const first=await f.recall('下班了',{offset:480});
  assert.match(first.text,/unresolved/);
  const msg=f.add('How did the interview go?',{author:'char',turn:first.message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(first.attempt,msg);
  assert.doesNotMatch((await f.recall('今天忙完了',{offset:480})).text,/unresolved/);
});

test('Fresh closure of an event suppresses an older check-in even before another summary is produced',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T12:00:00Z')});
  const f=record(t,async p=>interview(p));
  f.add(eventText);
  await f.action({action:'summarize'});
  f.add('面试已经结束，收到结果了。',{hours:0});
  assert.doesNotMatch((await f.recall('下班了',{offset:480})).text,/unresolved/);
  assert.equal(f.packets.length,1);
});

test('A planned appointment alone cannot be turned into an outcome by the summary model',async t=>{
  const f=record(t,async p=>{
    const draft=interview(p);
    draft.events[0].state='resolved';
    return draft;
  });
  f.add(eventText);
  await assert.rejects(f.action({action:'summarize'}));
  assert.equal(f.stages.view('A').active,undefined);
});

test('An upcoming event, a disabled check-in and a very small budget never trigger a personal follow-up',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-21T12:00:00Z')});
  const f=record(t,async p=>interview(p));
  f.add(eventText);
  await f.action({action:'summarize'});
  assert.doesNotMatch((await f.recall('今天下班了',{offset:480})).text,/unresolved/);
  t.mock.timers.tick(86400000*6);
  Object.assign(f.ref,f.service.bind('owner',f.ref.channel,'A',Date.now()+300000,2));
  f.configure({stage:{...stage,care:false}});
  assert.doesNotMatch((await f.recall('今天下班了',{offset:480})).text,/unresolved/);
  f.configure({stage,budget:120});
  assert.doesNotMatch((await f.recall('今天下班了',{offset:480})).text,/unresolved/);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM memory_concerns').get().n,0);
});

test('A queued stage observes the online grant both before dispatch and at completion',async t=>{
  const {MemoryScheduler}=await import('../dist/memory/jobs.js');
  let allowed=true;
  const f=record(t,async packet=>{allowed=false;return make(packet)});
  const scheduler=new MemoryScheduler(f.writer);
  for(let i=0;i<16;i++)f.add('synthetic '+i,{hours:0});
  await scheduler.tick(()=>false);
  assert.equal(f.packets.length,0);
  await scheduler.tick(()=>allowed);
  assert.equal(f.packets.length,1);
  assert.equal(f.stages.view('A').active,undefined);
});

test('A new phase cannot carry a stale unresolved event through a fresh outcome that the model omitted',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T12:00:00Z')});
  let calls=0;
  const f=record(t,async p=>++calls===1?interview(p):{sections:[],events:[]});
  f.add(eventText);
  await f.action({action:'summarize'});
  f.add('面试已经结束，收到结果了。',{hours:0});
  await f.action({action:'summarize'});
  assert.equal(f.stages.view('A').active.events.length,0);
  assert.doesNotMatch((await f.recall('今天有空聊天',{offset:480})).text,/unresolved/);
});

test('A confirmed check-in stays quiet after a fresh summary, and opt-out suppresses a direct reminder',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T12:00:00Z')});
  let count=0;
  const f=record(t,async p=>++count===1?interview(p):make(p));
  f.add(eventText);
  await f.action({action:'summarize'});
  const r=await f.recall('下班了',{offset:480});
  const saved=f.add('面试怎么样了？',{turn:r.message,author:'char'});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(r.attempt,saved);
  f.add('吃饭吧');
  await f.action({action:'summarize'});
  assert.doesNotMatch((await f.recall('聊天吧',{offset:480})).text,/unresolved/);
  assert.doesNotMatch((await f.recall('先别问面试',{offset:480})).text,/等待面试结果/);
});
