import test from 'node:test';
import assert from 'node:assert/strict';
import * as snapshot from '../dist/core/app-snapshot.js';
import {directAppPackages,canReadAppSnapshot} from '../dist/core/tool-selection.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {AgentBudget,AgentGate} from '../dist/core/agent-resources.js';

const input=(text,...history)=>({current:{text},history:history.map(text=>({role:'user',text}))});
const plan=chat=>snapshot.appReads({input:chat,routes:directAppPackages(chat),date:'2030-04-30'});
const call=(name,args={})=>({name,arguments:args});
test('A combined request includes each independent context source, including repeatable categories',()=>{
  const reads=plan(input('看看花园的状态、任务和日志，另查共读进度和讨论，手机游戏与世界书、购物订单，还有天气、睡眠、心率？'));
  assert.deepEqual(reads.filter(r=>r.name==='get_user_status').map(r=>r.arguments.category).sort(),['body','sleep','weather']);
  assert.deepEqual(reads.filter(r=>r.name==='inspect_phone_app').map(r=>r.arguments.app).sort(),['games','worldbook']);
  for(const name of ['get_garden_status','get_garden_tasks','read_garden_journal','read_shared_reading_position',
    'read_shared_discussion','read_shopping_orders'])assert.ok(reads.some(r=>r.name===name),name);
});

test('Different dates and observation modes stay separate. A refusal or unrelated domain cannot request a refresh',()=>{
  const dates=plan(input('查一下 2030-04-30 和 2030-05-01 的日历，也查 2030-05-01 的日历。'));
  assert.deepEqual(dates,['2030-04-30','2030-05-01'].map(d=>call('get_calendar_events',{startDate:d,endDate:d})));
  assert.deepEqual(plan(input('不要读取我的心率记录。')),[]);
  const status=plan(input('查一下过去的心率记录、实时心率和我的位置。'));
  assert.deepEqual(status.filter(r=>r.name==='get_user_status'),[
    call('get_user_status',{category:'body',mode:'history'}),
    call('get_user_status',{category:'body',mode:'live'}),
    call('get_user_status',{category:'location',mode:'latest'})]);
});

test('Local continuity inherits only a directly preceding user lookup and cannot replay an action or live request',()=>{
  assert.deepEqual(plan(input('再查一下呢？','查一下我的购物订单到哪了？')),[call('read_shopping_orders')]);
  assert.deepEqual(plan(input('再查一下呢？','查一下我的购物订单。','你好')),[]);
  assert.deepEqual(plan(input('再查一下呢？','帮我下单买东西。')),[]);
  assert.deepEqual(plan(input('再查一下呢？','不要查购物订单。')),[]);
  assert.deepEqual(plan(input('再查一下呢？','实时查一下心率。')),[]);
  assert.deepEqual(plan({current:{text:'再查一下呢？'},history:[{role:'assistant',text:'查一下购物订单。'}]}),[]);
  assert.equal(canReadAppSnapshot(input('看看购物订单。','不要查购物订单。'),['presents']),false);
});

test('Only a verified application read can be reused. Preparations never run mixed writes or external searches',()=>{
  for(const name of ['search_shared_music','use_x_forum','manage_shared_music','invite_star_trail','give_user_simulated_money',
    'change_chat_theme','sp_ext_example','remember_character_memory','refresh','unknown'])assert.equal(snapshot.isWorkflowRead(name),false,name);
  for(const name of ['read_character_letters','recall_character_memory','get_user_status','get_local_time','read_notes',
    'get_calendar_events','read_takeout_orders','browse_shopping'])assert.equal(snapshot.isWorkflowRead(name),true,name);
});

function fixture(t,{limit=6,provider}={}){
  const controller=new AbortController();
  const budget=new AgentBudget({...new AgentGate().limits,toolCalls:limit},controller,true);
  t.after(()=>budget.close());
  const sent=[];
  const context={names:[]};
  const grants=['read_notes','read_daily_checkins','browse_shopping','read_shopping_orders',
    'invite_star_trail','manage_shared_music','use_x_forum','search_shared_music','get_garden_status','get_garden_tasks','read_garden_journal'];
  const tools=grants.map(name=>({name,validateArguments:()=>true}));
  const turn={beforeRound:()=>grants,resolve:async([row])=>{
    sent.push({name:row.name,arguments:row.arguments});
    const value=provider?.(row)??{status:'ok'};
    budget.result(value);
    return [{callId:row.callId,value}];
  }};
  const run=(reads,cache)=>snapshot.readAppSnapshot(reads,tools,turn,context,budget,controller.signal,true,cache);
  return {budget,sent,run,grants};
}
test('A repeated plan preserves the exact receipt and charges the real budget once',async t=>{
  const {budget,sent,run}=fixture(t);
  const read=call('read_notes',{query:'Mug',index:0});
  const rows=await run([read,call('read_notes',{index:0,query:'Mug'}),call('manage_shared_music',{action:'next'}),
    call('use_x_forum',{action:'like'}),call('invite_star_trail'),call('search_shared_music')]);
  assert.deepEqual(sent,[read]);
  assert.equal(rows.length,1);
  assert.equal(budget.diagnostics().toolCalls,1);
});
test('Authorization is checked again on a cache hit and the cache never changes source records',async t=>{
  const {grants,run,budget,sent}=fixture(t,{provider:()=>({notes:[{excerpt:'  原文  ',nextOffset:60}]})});
  const cache=new snapshot.TurnReads();
  const read=call('read_notes',{query:'Fixture'});
  const [row]=await run([read],cache);
  assert.equal(row.complete,false);
  const cost=budget.diagnostics();
  row.value.notes[0].excerpt='changed';
  const [again]=await run([read],cache);
  assert.equal(again.value.notes[0].excerpt,'  原文  ');
  assert.equal(cache.get(call('read_notes',{query:'Other'})),undefined);
  assert.deepEqual(budget.diagnostics(),cost);
  assert.equal(sent.length,1);
  grants.splice(grants.indexOf(read.name),1);
  assert.deepEqual(await run([read],cache),[]);
  cache.clear();
  assert.deepEqual(cache.rows(),[]);
});
test('Additional pages never crowd out unrelated sources or consume both the lookup and action slots',async t=>{
  const {sent,run,budget}=fixture(t,{limit:5,provider:row=>row.name==='browse_shopping'?
    {status:'ok',rows:[{title:'one'}],total:10,nextOffset:1}:{status:'ok'}});
  const cache=new snapshot.TurnReads();
  const requests=[call('browse_shopping'),call('get_garden_status'),call('get_garden_tasks')];
  const rows=await run(requests,cache);
  assert.deepEqual(sent,requests);
  assert.equal(rows[0].complete,false);
  assert.deepEqual(cache.deferred(),[call('browse_shopping',{offset:1})]);
  assert.equal(budget.diagnostics().toolCalls,3);
});
test('A verified complete page chain is distinguished from missing ranges, denied data and truncated calendars',async()=>{
  const cache=new snapshot.TurnReads();
  const first=call('browse_shopping');
  cache.remember(first,{status:'ok',rows:[{id:'a'}],total:2,nextOffset:1});
  assert.equal(cache.get(first).complete,false);
  cache.remember(call('browse_shopping',{offset:1}),{status:'ok',rows:[{id:'b'}],total:2});
  assert.equal(cache.get(first).complete,true);
  assert.equal(cache.get(first).value.rows.length,1);
  assert.equal(cache.get(call('browse_shopping',{offset:0})).complete,true);
  const date=call('get_calendar_events',{startDate:'2030-04-30',endDate:'2030-04-30'});
  cache.remember(date,{status:'ok',data:{events:[]},truncated:true});
  assert.equal(cache.get(date).complete,false);
  cache.remember(call('get_garden_status'),{status:'unavailable'});
  assert.equal(cache.get(call('get_garden_status')).complete,false);
  const live=call('get_user_status',{category:'body',mode:'live'});
  cache.remember(live,{status:'recorded',records:[{ageMinutes:1}]});
  assert.equal(cache.get(live).complete,false);
  const history=call('get_user_status',{category:'body',mode:'history'});
  cache.remember(history,{status:'recorded',records:Array.from({length:12},(_,i)=>({ageMinutes:i}))});
  assert.equal(cache.get(history).complete,false);
});
test('A letter already read for the user-bound memory turn is available without another mailbox access',async t=>{
  const f=memoryFixture(t);
  let calls=0;
  const run=f.writer.manager.run;
  f.writer.manager.run=(role,id,fn)=>run(role,id,ob=>fn({...ob,native:async()=>{
    calls++;
    return {letters:[{title:'Fixture',content:'Letter sample',author:'A',date:'2030-04-01',locked:false,lock_type:'none'}]};
  }}));
  const {tool,context}=await f.recall('读取最近的信件。',{tools:true});
  const cache=new snapshot.TurnReads(),signal=new AbortController().signal;
  await tool.preload(context,signal,tool.verify,cache);
  await tool.preload(context,signal,tool.verify,cache);
  assert.equal(calls,1);
  assert.equal(cache.get(call('read_character_letters',{query:''})).value.items[0].content,'Letter sample');
  assert.equal(JSON.stringify(context.messages).split('Letter sample').length-1,1);
});
