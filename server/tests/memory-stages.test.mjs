/* global document, window, createMemoryCatalog -- Playwright page callbacks */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';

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
test('Mobile summary form saves role thresholds, column guidance and an opt-in review',async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure(options);
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.exposeFunction('action',op=>f.action(op));
  await page.setContent('<main></main>');
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/memory-catalog.js',import.meta.url))});
  await page.evaluate(async()=>{
    const view=document.querySelector('main'),identity=x=>x;
    const s={...await window.action({action:'view',section:'settings'}),screen:{key:'phase'}};
    const catalog=createMemoryCatalog({view,tr:identity,esc:identity,group:identity,status:identity,row:identity,
      toggle:(key,caption,on)=>'<input id="'+key+'" type="checkbox" '+(on?'checked':'')+'>',
      btn:key=>'<button id="'+key+'">'+key+'</button>',sync:async(s,op)=>{await window.action(op);view.dataset.saved='yes'}});
    view.innerHTML=catalog.phasePage(s);
    view.onchange=e=>{if(e.target.type==='checkbox')s.screen.draft[e.target.id]=e.target.checked};
    view.querySelector('#phaseSave').onclick=()=>catalog.phaseAction(s,'phaseSave');
  });
  await page.fill('[data-fact=countThreshold]','0');
  await page.fill('[data-fact=windowPercent]','82');
  await page.fill('[data-fact=guidance]','保留日期\n\n原话');
  await page.check('#dialogueReview');
  await page.click('#phaseSave');
  await page.waitForSelector('main[data-saved=yes]',{state:'attached'});
  const saved=f.writer.permissions('A').value.stage;
  assert.equal(saved.countThreshold,0);
  assert.equal(saved.windowPercent,82);
  assert.equal(saved.dialogueReview,true);
  assert.deepEqual(saved.guidance,['保留日期','','原话','']);
});

test('Summary thresholds and preferences are role scoped and never rewrite the source',async t=>{
  const f=record(t);
  const custom={...stage,countThreshold:2,windowPercent:85,rules:'保留 Lin 🌙',guidance:['Keep dates','','','']};
  f.configure({stage:custom});
  f.add('  untouched  🌙 ',{hours:0});
  f.stages.pressure('A',8000,10000);
  await f.stages.generate('A');
  assert.equal(f.packets.length,0);
  f.add('another message',{hours:0});
  await f.stages.generate('A');
  assert.equal(f.packets[0].messages[0].text,'  untouched  🌙 ');
  assert.deepEqual(f.packets[0].preferences,{rules:custom.rules,guidance:custom.guidance});
  f.configure({stage:{...custom,countThreshold:0}});
  for(let i=0;i<17;i++)f.add('fresh '+i,{hours:0});
  await f.stages.generate('A');
  assert.equal(f.packets.length,1);
  f.stages.pressure('A',8500,10000);
  await f.stages.generate('A');
  assert.equal(f.packets.length,2);
});

test('Compression keeps the prior handoff and defers whole new messages when they compete for bytes',async t=>{
  const f=record(t,async packet=>({events:[],sections:packet.columns.map(column=>({
    column,text:'旧'.repeat(390),sources:[packet.messages[0].id]}))}));
  f.configure({stage:{...stage,columns:['A','B','C','D','E','F','G','H']}});
  f.add('first');
  await f.action({action:'summarize'});
  const a=f.add('a'.repeat(7000)),b=f.add('b'.repeat(7000));
  await f.action({action:'summarize'});
  assert.equal(f.packets[1].previous?.sections.length,8);
  assert.deepEqual(f.packets[1].messages.map(m=>m.id),[a]);
  await f.action({action:'summarize'});
  assert.deepEqual(f.packets[2].messages.map(m=>m.id),[b]);
  assert.ok(f.packets.every(p=>Buffer.byteLength(JSON.stringify(p))<=20000));
});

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

for(const [state,update,accepted] of [
  ['resolved','快递取件完成了。',false],['cancelled','周末聚餐已经取消。',false],
  ['resolved','面试还没通知，快递取件完成了。',false],['resolved','面试那天快递取件完成了。',false],
  ['cancelled','面试前我把周末聚餐取消了。',false],['resolved','面试可能通过了。',false],
  ['resolved','面试终于通过了。',true],['resolved','我通过了这次面试。',true],
  ['resolved','面试通过了吗？',false],['resolved','面试还没通过了审核。',false],
  ['resolved','我完成了面试准备。',false],['cancelled','我取消了面试提醒。',false],
  ['resolved','完成了那场面试的复盘。',false],['resolved','面试准备都完成了。',false],
  ['resolved','如果明天，面试通过了，我会告诉你。',false],
  ['resolved','面试通过了！现在有空聊聊吗？',true],
  ['resolved','面试终于通过了，现在有空吗？',true],
  ['cancelled','之前还在等消息。面试取消了！能聊聊吗？',true],
  ['resolved','你在吗？我通过了这次面试。',true],
  ['resolved','我完成了面试准备，你有空吗？',false],
  ['resolved','面试通过了！',true],['cancelled','我已经取消了面试。',true]
])test('A claimed '+state+' outcome must refer to the same event in a user statement: '+update,async t=>{
  const f=record(t,async packet=>({sections:[],events:[{topic:'面试',text:'面试进展',state,
    sources:packet.messages.map(m=>m.id)}]}));
  f.add('还在等面试通知。');
  f.add(update,{hours:0});
  if(accepted){
    await f.action({action:'summarize'});
    assert.equal(f.stages.view('A').active.events[0].state,state);
  }else{
    await assert.rejects(f.action({action:'summarize'}));
    assert.equal(f.stages.view('A').active,undefined);
    assert.doesNotMatch((await f.recall('面试进展')).text,/面试进展.*(?:resolved|cancelled)/);
  }
});
for(const [sentence,valid] of [
  ['I finished my interview.',true],['My interview finally finished!',true],['The interview was cancelled.',true],
  ['I finished the package before my interview.',false],['My interview is next week but I already finished the test.',false],
  ['I finished my interview prep.',false],['I cancelled the interview reminder.',false],
  ['I completed my interview preparation.',false],['The pre-interview was cancelled.',false],
  ['I finished my interview! Can we chat?',true],['Did you hear? My interview was cancelled.',true],
  ['I passed my interview, are you free?',true],['If I passed my interview, could we celebrate?',false],
  ["I haven't finished my interview.",false],['Have I passed the interview?',false]
])test('A stage must attribute the outcome to the topic in the same English clause: '+sentence,async t=>{
  const f=record(t,async p=>({sections:[],events:[{topic:'interview',text:'Interview update',sources:[p.messages[0].id],
    state:sentence.includes('cancelled')?'cancelled':'resolved'}]}));
  f.add(sentence);
  if(valid)await f.action({action:'summarize'});
  else await assert.rejects(f.action({action:'summarize'}));
});
for(const manual of [false,true])test('A summary cursor crosses multiple excluded pages without copying withdrawn messages, manual='+manual,async t=>{
  const f=record(t);
  f.add('Initial phase');
  await f.action({action:'summarize'});
  for(let i=0;i<410;i++)f.add('Removed private detail '+i,{hours:0,extra:{revoked:true}});
  await f.stages.generate('A',manual);
  assert.equal(f.packets.length,1);
  const ids=Array.from({length:manual?1:16},(_,i)=>f.add('Next user '+i,{hours:0}));
  await f.stages.generate('A',manual);
  assert.equal(f.packets.length,2);
  assert.deepEqual(f.packets[1].messages.map(m=>m.id),ids);
  assert.doesNotMatch(JSON.stringify(f.packets),/Removed private/);
  await f.stages.generate('A',true);
  assert.equal(f.packets.length,2);
});
for(const distance of [120,401])test('Latest progress after '+distance+' messages suppresses an old follow-up and invalidates an in-flight hint',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T12:00:00Z')});
  const f=record(t,async packet=>interview(packet));
  f.add(eventText);
  await f.action({action:'summarize'});
  for(let i=0;i<distance;i++)f.add('ordinary message '+i,{hours:0});
  const waiting=await f.recall('今天有空聊天',{offset:480});
  assert.match(waiting.text,/unresolved/);
  f.add('面试通过了！',{hours:0});
  assert.doesNotMatch((await f.recall('今天下班了',{offset:480})).text,/unresolved|等待面试结果/);
  assert.throws(waiting.verify);
  assert.equal(f.packets.length,1);
});
test('A fresh result in the current user turn does not receive an outdated event',async t=>{
  const f=record(t,async packet=>interview(packet));
  f.add(eventText);await f.action({action:'summarize'});
  const result=await f.recall('面试通过了，想聊聊天',{offset:480});
  assert.doesNotMatch(result.text,/等待面试结果|unresolved/);
});

for(const mode of ['active','review','in-flight','later-phase','control'])
test('A stage uses the same evidence across metadata changes without another scheduler charge: '+mode,async t=>{
  const {MemoryScheduler}=await import('../dist/memory/jobs.js');
  const f=record(t,p=>{
    if(mode==='in-flight'&&f.packets.length===1)edit(1,{reaction:'like'});
    return make(p);
  });
  f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
  if(mode==='review')f.configure({review:true,write:false});
  const id=f.add('First important interview',{hours:0});
  const edit=(revision,patch)=>f.repo.conversations.saveMessages('A',crypto.randomUUID(),{action:'edit',target:{id,revision},patch});
  for(let i=0;i<15;i++)f.add('interview '+i,{hours:0});
  const scheduler=new MemoryScheduler(f.writer);
  const tick=()=>scheduler.tick(r=>r==='A');
  await tick();
  assert.equal(f.packets.length,1);
  const kind=mode==='review'?'pending':'active';
  const original=f.stages.view('A')[kind];
  assert.ok(original);
  if(mode!=='control'){
    if(mode!=='in-flight')edit(1,{reaction:'like'});
    edit(2,{reaction:'star'});
    f.db.prepare("UPDATE messages SET revision=4,payload=? WHERE id=?").run(JSON.stringify({
      ...JSON.parse(f.db.prepare('SELECT payload FROM messages WHERE id=?').get(id).payload),remembered:true}),id);
  }
  await tick();
  assert.equal(f.packets.length,1);
  assert.deepEqual(f.stages.view('A')[kind],original);
  if(mode==='review')await f.action({action:'stageReview',stage:original.id,approve:true});
  if(mode==='later-phase'){
    f.add('More information',{hours:0});
    await f.action({action:'summarize'});
    assert.equal(f.packets.length,2);
    assert.ok(f.packets[1].previous);
  }
  if(mode==='control')return;
  edit(4,{text:'Updated evidence'});
  edit(5,{reaction:'heart'});
  assert.equal(f.stages.view('A').active,undefined);
  assert.equal(f.stages.view('A').rebuild,true);
});

for(const mode of ['omitted','carried','updated','uncertain','different','separate'])
test('Current outcome and a separate question stay independent before and after summarization: '+mode,async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T12:00:00Z')});
  let calls=0;
  const f=record(t,p=>{
    if(++calls===1)return interview(p);
    if(!['carried','updated'].includes(mode))return {sections:[],events:[]};
    const source=p.messages.find(m=>m.text.includes('面试'));
    const state=mode==='updated'?'resolved':'waiting',text=state==='waiting'?'还在等待面试结果':'面试已通过';
    return {sections:[{column:'Progress',text,sources:[source.id]}],
      events:[{topic:'面试',text,state,sources:[source.id]}]};
  });
  f.add(eventText);await f.action({action:'summarize'});
  const open=mode==='uncertain'||mode==='different';
  const query=mode==='uncertain'?'面试通过了吗？现在有空聊聊吗？':
    mode==='different'?'我完成了面试准备。现在有空聊聊吗？':
    mode==='separate'?'你在吗？我通过了面试！':'面试通过了！现在有空聊聊吗？';
  const result=await f.recall(query,{offset:480});
  if(open)assert.match(result.text,/等待面试结果/);
  else assert.doesNotMatch(result.text,/等待面试结果|unresolved/);
  await f.action({action:'summarize'});
  assert.equal(calls,2);
  const active=f.stages.view('A').active;
  assert.deepEqual(active.events.map(e=>e.state),open?['waiting']:mode==='updated'?['resolved']:[]);
  if(!open){
    assert.doesNotMatch(JSON.stringify(active),/等待面试结果/);
    assert.doesNotMatch((await f.recall('今天下班了，想聊聊',{offset:480})).text,/等待面试结果|unresolved/);
  }
  if(mode==='updated')assert.match((await f.recall('面试情况')).text,/面试已通过/);
});

for(const [topic,message,kind] of [
  ['面试','面试已经结束了，还在等通知。','pending'],
  ['面试','已经完成了这次面试。正在等待结果。','pending'],
  ['interview','The interview finished. I am still waiting for the result.','pending'],
  ['interview','I completed my interview and am waiting for a decision.','pending'],
  ['面试','面试已经结束，收到结果了。','resolved'],
  ['面试','面试通过了！还在等快递通知。','resolved'],
  ['面试','面试还没出结果，快递已经送到了。','pending'],
  ['interview','I passed my interview. Still waiting for the delivery.','resolved']
])for(const state of ['waiting','resolved'])test('Distinguish completing an activity and learning the outcome: '+state+' '+message,async t=>{
  const f=memoryFixture(t,{extractor:{async summarize(p){
    return {sections:[],events:[{topic,text:state==='waiting'?'Waiting for a decision':'Decision known',state,
      sources:[p.messages[0].id]}]};
  }}});
  f.configure({organize:true,stage:{enabled:true,care:true,columns:['Progress']}});
  f.add(message);
  if(state==='resolved'&&kind==='pending'){
    await assert.rejects(f.action({action:'summarize'}),/Unverified outcome/);
    assert.equal(f.writer.stages.view('A').active,undefined);
    return;
  }
  const result=await f.action({action:'summarize'});
  assert.deepEqual(result.stage.active.events.map(e=>e.state),kind==='resolved'&&state==='waiting'?[]:[state]);
});

for(const [query,keep] of [
  ['还在等面试通知。聚餐改到下周了。',true],
  ['聚餐改期了，面试还没有结果。',true],
  ['面试改到下周了，聚餐照旧。',false],
  ['我不想再提面试了。',false]
])test('A changed arrangement must refer to the same open event: '+query,async t=>{
  let calls=0;
  const f=record(t,p=>++calls===1?interview(p):{sections:[],events:[]});
  f.add(eventText);
  await f.action({action:'summarize'});
  f.add(query,{hours:0});
  await f.action({action:'summarize'});
  assert.deepEqual(f.stages.view('A').active.events.map(r=>r.state),keep?['waiting']:[]);
});

for(const [topic,message,accepted] of [
  ['面试','我的面试还在等通知，妹妹的面试通过了。',false],
  ['面试','妹妹的面试通过了，我的面试还在等通知。',false],
  ['面试','小林通过了面试。',false],
  ['面试','我没说面试通过了。',false],
  ['面试','我以为面试通过了。',false],
  ['面试','我希望面试通过了。',false],
  ['面试','妹妹的面试取消了。',false],
  ['面试','今天下午我终于通过了面试！',true],
  ['面试','我刚刚收到通知面试通过了。',true],
  ['面试','妹妹的面试还没出结果，我的面试通过了。',true],
  ['妹妹的面试','妹妹的面试通过了，我的面试还在等通知。',true],
  ['interview','My interview is still pending, but my sister passed her interview.',false],
  ['interview',"My interview is still pending. My sister's interview was cancelled.",false],
  ['interview','A friend of mine passed the interview.',false],
  ['interview','I thought I passed the interview.',false],
  ['interview','Yesterday I finally passed the interview.',true],
  ['interview','My interview was cancelled.',true],
  ["my sister's interview","My sister's interview was cancelled.",true]
])test('An outcome cannot pass from one person to another: '+topic+' / '+message,async t=>{
  const state=/取消|cancelled/.test(message)?'cancelled':'resolved';
  const f=record(t,p=>({sections:[],events:[{topic,text:'Confirmed outcome',state,sources:[p.messages[0].id]}]}));
  f.add(message);
  if(!accepted){
    await assert.rejects(f.action({action:'summarize'}),/Unverified outcome/);
    assert.equal(f.stages.view('A').active,undefined);
  }else assert.equal((await f.action({action:'summarize'})).stage.active.events[0].state,state);
});

for(const [message,keep,show=keep] of [
  ['我的面试还在等通知，妹妹的面试通过了。',true],
  ['我没说面试通过了。',true],
  ['妹妹的面试改期了。',true,false],
  ['妹妹的面试通过了。',true,false],
  ['小林通过了面试。',true,false],
  ['如果我的面试改期了，我会告诉你。',true],
  ['我的面试改期了吗？',true],
  ['面试前我把聚餐改到了下周。',true],
  ['我把面试改到星期五。',false],
  ['我今天通过了面试！',false],
  ['我不想再提面试了。',false]
])test('Only a confirmed change to the same event retires an existing reminder: '+message,async t=>{
  let calls=0;
  const f=record(t,p=>++calls===1?interview(p):{sections:[],events:[]});
  f.add(eventText);await f.action({action:'summarize'});
  const answer=await f.recall(message,{offset:480});
  assert.equal(answer.text.includes('等待面试结果'),show);
  const next=(await f.action({action:'summarize'})).stage.active;
  assert.deepEqual(next.events.map(e=>e.state),keep?['waiting']:[]);
});

for(const [topic,parts,pending] of [
  ['面试',['面试已经结束了。','我还在等通知。'],true],
  ['面试',['面试已经结束了，但结果还没出来。'],true],
  ['面试',['面试已经结束了。','面试结果还没出来。'],true],
  ['面试',['面试已经结束了。','我现在还没收到通知。'],true],
  ['面试',['面试已经结束了。','我还要等面试结果。'],true],
  ['面试',['面试结束了。','我们还在等面试结果。'],true],
  ['面试',['面试结束了。','我暂时还没有收到通知。'],true],
  ['面试',['面试结束了。','暂时没消息。'],true],
  ['面试',['面试已经结束了。','我还在等快递通知。'],false],
  ['面试',['面试已经结束了。','但体检结果还没出来。'],false],
  ['面试',['面试通过了。','我还在等通知。'],false],
  ['面试',['面试已经结束了。','还在等通知。','面试通过了！'],false],
  ['interview',['My interview finished.', 'I am still waiting for a decision.'],true],
  ['interview',['My interview finished.', "We haven't heard back yet."],true],
  ['interview',['My interview finished.', "I haven't received the results yet."],true],
  ['interview',['My interview finished.', "I haven't heard back from the dentist."],false],
  ['interview',['My interview finished.', 'We are still waiting for our decision.'],true],
  ['interview',['I completed the interview.', 'The result is still pending.'],true],
  ['interview',['I completed the interview but the results are not out yet.'],true],
  ['interview',['I completed the interview.', 'I am waiting for the delivery.'],false],
  ['interview',['I passed my interview.', 'I am still waiting for a reply.'],false]
])for(const state of ['resolved','waiting'])test('Separate activity and result messages: '+state+' '+parts.join(' / '),async t=>{
  const f=record(t,packet=>({sections:[],events:[{topic,state,text:state==='waiting'?'Awaiting decision':'Decision confirmed',
    sources:packet.messages.filter(m=>m.text.includes(topic)).map(m=>m.id)}]}));
  for(const part of parts)f.add(part,{hours:0});
  if(pending&&state==='resolved'){
    await assert.rejects(f.action({action:'summarize'}),/Unverified outcome/);
    assert.equal(f.stages.view('A').active,undefined);
  }else{
    const active=(await f.action({action:'summarize'})).stage.active;
    assert.deepEqual(active.events.map(e=>e.state),!pending&&state==='waiting'?[]:[state]);
  }
});

for(const follow of ['我还在等通知。','但结果还没出来。','我还要等面试结果。'])
test('An omitted waiting event survives a separate follow-up: '+follow,async t=>{
  let calls=0;
  const f=record(t,p=>++calls===1?interview(p):{sections:[],events:[]});
  f.add(eventText);
  await f.action({action:'summarize'});
  f.add('面试已经结束了。',{hours:0});
  f.add(follow,{hours:0});
  const view=await f.action({action:'summarize'});
  assert.deepEqual(view.stage.active.events.map(e=>e.state),['waiting']);
  assert.match((await f.recall('面试如何？')).text,/等待面试结果/);
});

// A role asking a question between two user messages does not confirm a result.
for(const [topic,start,follow,pending] of [
  ['面试','面试已经结束了。','面试的结果还没有出来。',true],
  ['面试','面试已经结束了。','我的面试结果还没公布。',true],
  ['面试','面试结束了。','我还在等通知。',true],
  ['面试','面试已经结束了。','面试的结果尚未公布。',true],
  ['面试','面试结束了。','我还没有收到面试的结果。',true],
  ['面试','面试结束了。','我还在等公司的通知。',true],
  ['面试','面试结束了。','体检的结果还没有出来。',false],
  ['面试','面试结束了。','妹妹的面试还在等通知。',false],
  ['面试','面试通过了。','我还在等通知。',false],
  ['interview','I finished the interview.','I am still waiting to hear back.',true],
  ['interview','My interview finished.','My interview results are not out yet.',true],
  ['interview','My interview finished.','My sister is still waiting for a decision.',false]
])for(const mode of ['waiting','resolved','omitted'])test('Decision evidence across an assistant turn: '+mode+' '+start+follow,async t=>{
  let count=0;
  const f=record(t,p=>{
    const first=++count===1;
    if(!first&&mode==='omitted')return {events:[],sections:[]};
    const state=first?'waiting':mode;
    return {sections:[],events:[{topic,state,text:state==='waiting'?'Still pending':'Known outcome',
      sources:p.messages.filter(m=>m.author==='user'&&m.text.toLowerCase().includes(topic)).map(m=>m.id)}]};
  });
  f.add(topic+' is important to me.');
  await f.action({action:'summarize'});
  const turn=f.add(start,{hours:0});
  f.add('感觉如何？',{hours:0,author:'char',turn});
  f.add('How was it?',{hours:0,author:'assistant',turn});
  f.add(follow,{hours:0});
  // A later mention makes a claim about the earlier statement insufficient
  // as explicit evidence, even when the follow-up is about another person.
  if(mode==='resolved'&&(pending||follow.includes(topic))){
    await assert.rejects(f.action({action:'summarize'}),/Unverified outcome/);
    return;
  }
  const active=(await f.action({action:'summarize'})).stage.active;
  assert.deepEqual(active.events.map(e=>e.state),pending?['waiting']:mode==='resolved'?['resolved']:[]);
});

for(const timing of ['forty','forty-and-reply','size','during','review-later','later'])
for(const mode of ['waiting','omitted','resolved'])
test('Decision verification at the stage boundary: '+timing+' '+mode,async t=>{
  let count=0;
  const follow='我还在等通知。';
  const f=record(t,p=>{
    if(++count===1)return interview(p);
    if(count===2&&timing==='during')f.add(follow,{hours:0});
    const source=p.messages.find(m=>m.text==='面试已经结束了。');
    if(!source||mode==='omitted')return {sections:[],events:[]};
    return {sections:[],events:[{topic:'面试',state:mode,text:mode==='waiting'?'等待面试结果':'面试已确定结束',sources:[source.id]}]};
  });
  f.add(eventText);
  await f.action({action:'summarize'});
  if(timing==='review-later')f.configure({review:true});
  if(timing.startsWith('forty'))for(let i=0;i<39;i++)f.add('Other message '+i,{hours:0});
  if(timing==='size'){
    f.add('x'.repeat(13600),{hours:0});
    f.add('y'.repeat(1110),{hours:0});
  }
  const user=f.add('面试已经结束了。',{hours:0});
  if(timing==='forty-and-reply')f.add('你感觉如何？',{hours:0,turn:user,author:'char'});
  if(!['during','later','review-later'].includes(timing))f.add(follow,{hours:0});
  const late=timing.endsWith('later');
  if(mode==='resolved'&&!late){
    await assert.rejects(f.action({action:'summarize'}),/Unverified outcome/);
    assert.deepEqual(f.stages.view('A').active.events.map(e=>e.state),['waiting']);
  }else{
    const review=(await f.action({action:'summarize'})).stage.pending;
    if(late)f.add(follow,{hours:0});
    if(timing==='review-later'){
      assert.ok(review);
      await f.action({action:'stageReview',stage:review.id,approve:true});
      f.configure({review:false});
    }
    assert.deepEqual(f.stages.view('A').active.events.map(e=>e.state),['waiting']);
    await f.action({action:'summarize'});
    assert.deepEqual(f.stages.view('A').active.events.map(e=>e.state),['waiting']);
    assert.match((await f.recall('面试现在怎么样？')).text,/等待面试结果/);
    assert.doesNotMatch(JSON.stringify(f.packets.at(-1).previous),/面试已确定结束/);
  }
  assert.equal(f.packets[1].messages.some(m=>m.text===follow),false);
  assert.equal(f.packets[1].messages.some(m=>m.id===user),true);
  if(timing.startsWith('forty'))assert.equal(f.packets[1].messages.length,40);
  assert.ok(f.packets.every(p=>p.messages.length<=40&&Buffer.byteLength(JSON.stringify(p))<=20000));
});

for(const [topic,message,own] of [
  ['面试','我的面试还没出结果。至于妹妹，面试通过了。',false],
  ['面试','我的面试还在等，至于小林，面试已经结束了。',false],
  ['面试','说到姐姐，面试取消了。',false],
  ['面试','关于小夏，面试通过了。',false],
  ['面试','假设一下，面试通过了，那我就去庆祝。',false],
  ['面试','假设明天，面试取消了，我会告诉你。',false],
  ['面试','假定一切顺利，面试通过了。',false],
  ['面试','假使一切顺利，面试通过了呢？',false],
  ['面试','试想一下，面试通过了，那该多好。',false],
  ['面试','假设一下，面试改到下周了。',false],
  ['面试','妹妹的面试还没出结果。至于我，面试通过了。',true],
  ['面试','至于妹妹，她还要等，我的面试通过了。',true],
  ['面试','昨天只是假设。今天我的面试通过了！',true],
  ['interview','My interview is still pending. As for my sister, the interview was cancelled.',false],
  ['interview','Hypothetically, I passed the interview and got the job.',false],
  ['interview','Supposing all goes well, I passed the interview.',false],
  ['interview','As for me, I passed the interview.',true]
])for(const mode of message.includes('改到')?['omitted']:['closed','omitted'])test('The scoped speaker and condition govern the event: '+mode+' '+message,async t=>{
  let count=0;
  const f=record(t,p=>{
    if(++count===1)return {sections:[],events:[{topic,state:'waiting',text:'The original pending event',sources:[p.messages[0].id]}]};
    const state=/取消|cancelled/.test(message)?'cancelled':'resolved';
    return {sections:[],events:mode==='omitted'?[]:[{topic,state,text:'Final outcome',sources:[p.messages[0].id]}]};
  });
  f.add(topic+' is important to me.');await f.action({action:'summarize'});
  f.add(message,{hours:0});
  if(!own&&mode==='closed')await assert.rejects(f.action({action:'summarize'}),/Unverified outcome/);
  else{
    const active=(await f.action({action:'summarize'})).stage.active;
    assert.deepEqual(active.events.map(e=>e.state),!own?['waiting']:mode==='omitted'?[]:['resolved']);
  }
});

for(const mode of ['across-page','after-reply','during-reply','after-review','during-chat','private','another-role','unrelated','withdrawn'])
test('Late outcome qualification uses the next eligible user, never the assistant: '+mode,async t=>{
  let n=0,late;
  const f=record(t,p=>{
    if(++n===1)return interview(p);
    if(n===2)return {sections:[{column:'Progress',text:'面试已确定结束',sources:[p.messages[0].id]}],
      events:[{topic:'面试',state:'resolved',text:'面试已确定结束',sources:[p.messages[0].id]}]};
    if(n===3&&mode==='during-reply'){
      late=f.add('我还在等通知。',{hours:0});
      f.stages.view('A');
    }
    return {sections:[],events:[]};
  });
  f.add(eventText);
  await f.action({action:'summarize'});
  if(mode==='after-review')f.configure({review:true});
  const turn=f.add('面试已经结束了。',{hours:0});
  const atEnd=await f.action({action:'summarize'});
  if(mode==='after-review'){
    await f.action({action:'stageReview',stage:atEnd.stage.pending.id,approve:true});
    f.configure({review:false});
  }
  assert.equal(f.stages.view('A').active.events[0].state,'resolved');
  if(mode==='across-page'){
    for(let i=0;i<208;i++)f.add('Other synthetic reply '+i,{hours:0,author:'char',turn});
  }
  if(mode.endsWith('-reply')){
    f.add('How are you?',{turn,hours:0,author:'char'});
    if(mode==='during-reply')await assert.rejects(f.action({action:'summarize'}),e=>e.code==='memory_stale');
    else await f.action({action:'summarize'});
  }
  const request=mode==='during-chat'?await f.recall('面试已经结束了。',{current:turn,tools:true}):undefined;
  if(request)assert.match(request.text,/面试已确定结束/);
  if(mode==='unrelated')f.add('先下楼买包咖啡。',{hours:0});
  if(!late)late=f.add(mode==='private'?'我还在等通知。这件事别记。':'我还在等通知。',{
    hours:0,role:mode==='another-role'?'B':'A',extra:mode==='withdrawn'?{revoked:true}:{}});
  if(request)assert.throws(request.verify,e=>e.code==='memory_stale');
  const waiting=!['private','another-role','unrelated','withdrawn'].includes(mode);
  const active=f.stages.view('A').active;
  assert.deepEqual(active.events.map(e=>e.state),waiting?['waiting']:['resolved']);
  if(waiting)assert.doesNotMatch(JSON.stringify(active),/面试已确定结束/);
  assert.equal(f.packets.flatMap(p=>p.messages).some(m=>m.id===late),false);
  assert.equal(n,mode.endsWith('-reply')?3:2);
});

test('A rejected or unseen event draft is never used as the waiting state after review',async t=>{
  let n=0;
  const f=record(t,p=>++n===1?interview(p):{sections:[],events:[{
    topic:'面试',state:'waiting',text:'Unseen replacement',sources:[p.messages[0].id]
  }]});
  f.add(eventText);
  await f.action({action:'summarize'});
  f.configure({review:true});
  f.add('面试已经结束了。',{hours:0});
  const pending=(await f.action({action:'summarize'})).stage.pending;
  assert.deepEqual(pending.events,[]);
  await f.action({action:'stageReview',stage:pending.id,approve:true});
  f.add('结果还没有出来。',{hours:0});
  const active=f.stages.view('A').active;
  assert.deepEqual(active.events.map(e=>e.state),['waiting']);
  assert.doesNotMatch(JSON.stringify(active),/Unseen replacement/);
  assert.match(JSON.stringify(active),/等待面试结果/);
});

test('turn inspection shows the selected phase event only while it is still readable',async t=>{
  const f=record(t,async p=>interview(p));
  f.add(eventText);
  await f.action({action:'summarize'});
  const turn=await f.recall('面试的事还记得吗',{offset:480});
  assert.match(turn.text,/等待面试结果/);
  const reply=f.add('Okay',{author:'char',turn:turn.message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(turn.attempt,reply);
  const inspect=async()=> (await f.action({action:'turn',message:reply})).items;
  assert.ok((await inspect()).some(item=>item.text==='等待面试结果，不能猜测是否通过。'));
  f.configure({retrieve:false});
  assert.ok(!(await inspect()).some(item=>item.text==='等待面试结果，不能猜测是否通过。'));
});
