import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {randomUUID} from 'node:crypto';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import * as snapshot from '../dist/core/app-snapshot.js';
import {directAppPackages,canReadAppSnapshot,declinesSpending} from '../dist/core/tool-selection.js';
import {senseToolV1} from '../dist/core/sense-tool.js';
import {workflowTool,runWorkflowTool} from '../dist/core/workflow-tool.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {AgentBudget,AgentGate} from '../dist/core/agent-resources.js';

test('memory page bindings cannot carry text, target writes or come from another reader',async()=>{
  const name='recall_character_memory';
  const tools=[name,'read_notes','create_signed_note'].map(name=>({name,inputSchema:{},validateArguments:()=>true}));
  assert.doesNotMatch(JSON.stringify(workflowTool([tools[0]],[]).inputSchema),/snapshotId/);
  tools[0].inputSchema={properties:{snapshotId:{type:'string'}}};
  const context={reads:tools.slice(0,2),budget:{remainingTools:()=>6},cache:new snapshot.TurnReads(),locks:()=>[]};
  for(const [source,path,target,parameter] of [
    [name,'items.0.content',name,'snapshotId'],[name,'snapshotId',name,'query'],
    [name,'snapshotId','create_signed_note','snapshotId'],[name,'items.0.content','create_signed_note','content'],
    ['read_notes','snapshotId',name,'snapshotId']
  ]){
    const steps=[{id:'first',name:source,arguments:{}},{id:'second',name:target,arguments:{},bind:[{from:'first',path,parameter}]}];
    await assert.rejects(runWorkflowTool({steps},context,tools,()=>tools.map(t=>t.name),assert.fail,
      new AbortController().signal,''),e=>e.code==='invalid_tool_arguments');
  }
});

for(const [reason,message] of [['no_results',/No matching memories/],['page_end',/No more pages/],
  ['already_provided',/already provided/i],['memory_count_limit',/limit/],['memory_budget_limit',/budget/],['receipt_limit',/receipt/i]])
test('workflow presents the local memory outcome and retains prior pages · '+reason,async()=>{
  const name='recall_character_memory',action='create_signed_note';
  const tools=[name,action].map(name=>({name,inputSchema:{properties:{snapshotId:{type:'string'}}},validateArguments:()=>true}));
  const context={reads:[tools[0]],budget:{remainingTools:()=>6},cache:new snapshot.TurnReads(true),locks:()=>[]};
  const steps=[{id:'first',name,arguments:{query:'Cedar',limit:1}},
    {id:'next',name,arguments:{},bind:[{from:'first',path:'snapshotId',parameter:'snapshotId'}]},
    {id:'save',name:action,arguments:{}}];
  const calls=[];
  const result=await runWorkflowTool({steps,replyIfFailed:'Misleading',replyIfUnavailable:'Misleading'},context,tools,()=>[name,action],
    async ([call])=>{
      calls.push(call.name);
      return [calls.length===1?{status:'found',snapshotId:'page',items:[{content:'Cedar park'}]}:
        {status:'unavailable',reason,items:[]}];
    },new AbortController().signal,'Please check');
  assert.deepEqual(calls,[name,name]);
  assert.match(JSON.stringify(result),message);
  assert.match(JSON.stringify(result),/Cedar park/);
  assert.doesNotMatch(JSON.stringify(result),/Misleading/);
});
for(const path of ['items.0.content','items.0.title','data.instructions','selected.content','rows.0.text'])
test('workflow rejects private or mixed conditions before dispatch · '+path,async()=>{
  const name='recall_character_memory',action='create_signed_note';
  const tools=[name,action].map(name=>({name,inputSchema:{},validateArguments:()=>true}));
  const context={reads:[tools[0]],budget:{remainingTools:()=>6},cache:new snapshot.TurnReads(true),locks:()=>[]};
  const steps=[{id:'first',name,arguments:{}},{id:'save',name:action,arguments:{},when:[
    {from:'first',path:'status',op:'eq',value:'found'},{from:'first',path,op:'exists'}]}];
  await assert.rejects(runWorkflowTool({steps},context,tools,()=>[name,action],assert.fail,
    new AbortController().signal,'Please check'),{code:'invalid_tool_arguments'});
});
for(const name of ['recall_character_memory','get_memory_by_title','query_memory_links'])
for(const reason of ['memory_count_limit','memory_budget_limit','receipt_limit'])
test('a partial memory projection remains readable but cannot drive a write · '+name+' · '+reason,async()=>{
  const action='create_signed_note';
  const tools=[name,action].map(name=>({name,inputSchema:{},validateArguments:()=>true}));
  const context={reads:[tools[0]],budget:{remainingTools:()=>6},cache:new snapshot.TurnReads(true),locks:()=>[]};
  const calls=[];
  const args=name==='recall_character_memory'?{query:'Cedar'}:name==='get_memory_by_title'?{title:'Cedar'}:{source_title:'Cedar'};
  const steps=[{id:'evidence',name,arguments:args},
    {id:'save',name:action,arguments:{},when:[{from:'evidence',path:'status',op:'eq',value:'found'}]}];
  const result=await runWorkflowTool({steps,replyAfterSuccess:'Incorrect success'},context,tools,()=>[name,action],
    async ([call])=>{
      calls.push(call.name);
      return [call.name===name?{status:'found',reason,items:[{content:'Cedar park'}]}:{status:'ok'}];
    },new AbortController().signal,'Please check');
  assert.deepEqual(calls,[name]);
  assert.match(JSON.stringify(result),/Cedar park/);
  assert.match(JSON.stringify(result),/limit|budget/);
  assert.doesNotMatch(JSON.stringify(result),/Incorrect success/);
});
const input=(text,...history)=>({current:{text},history:history.map(text=>({role:'user',text}))});
const plan=chat=>snapshot.appReads({input:chat,routes:directAppPackages(chat),date:'2030-04-30'});
const call=(name,args={})=>({name,arguments:args});
test('The sole private decision can reference an explicit live heart rate without polling the phone twice',async t=>{
  const app=Fastify(),repository=new ConfigRepository(':memory:');
  t.after(async()=>{await app.close();repository.close()});
  const base='https://provider.example/v1/';
  repository.approve(base,0);
  repository.activate(repository.save({base,key:'synthetic-key',label:'Synthetic',model:'fixture',protocol:'openai-compatible',parameters:{}},1),2);
  const sent=[],reads=[];
  const sense={bind:()=>({role:'A',verify(){},async read(args){
    reads.push(args);
    return {status:'live',category:'body',records:[{source:'ble',data:{heartRate:75}}]};
  }})};
  const live=call('get_user_status',{category:'body',mode:'live'});
  const transport=async(_,req)=>{
    sent.push(JSON.parse(Buffer.from(req.body)));
    return Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
      {type:'function',id:'read',function:{name:'run_private_workflow',arguments:JSON.stringify({steps:[{id:'sample',...live}]})}}
    ]}}]});
  };
  registerPrivateChat(app,{authorize:()=> 'owner'},repository,transport,{},...Array(17).fill(undefined),sense);
  const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
    turnId:randomUUID(),attemptId:randomUUID(),stream:false,input:input('查一下实时心率？'),context:{}
  }});
  assert.equal(sent.length,1);
  assert.deepEqual(reads,[live.arguments]);
  assert.match(JSON.stringify(sent[0].messages),/heartRate.*75/u);
  assert.equal(response.statusCode,200,response.body);
  assert.match(response.body,/75/u);
});
test('A prior step-count refusal also excludes the activity sensor from preparation and workflow reads',()=>{
  const chat=input('查一下运动记录？','不要查我的步数。');
  assert.deepEqual(plan(chat),[]);
  const [sensor]=snapshot.workflowReadTools([senseToolV1],input('再看看呢？','不要查我的步数。'),new snapshot.TurnReads());
  assert.equal(sensor.validateArguments({category:'activity',mode:'latest'}),false);
  assert.equal(sensor.validateArguments({category:'sleep',mode:'latest'}),true);
  assert.equal(sensor.inputSchema.properties.category.enum.includes('activity'),false);
  assert.deepEqual(snapshot.workflowReadTools([senseToolV1],input('不要看我的睡眠。'),new snapshot.TurnReads()),[]);
});
test('An explicit menu or catalog lookup with a separate no-purchase clause grants no order or unrelated lookup',()=>{
  const names=['browse_shopping','browse_takeout','read_shopping_orders','read_takeout_orders','get_user_status',
    'get_local_time','read_notes','recall_character_memory','place_takeout_order'];
  const tools=names.map(name=>name===senseToolV1.name?senseToolV1:{name,validateArguments:()=>true});
  const offered=chat=>snapshot.workflowReadTools(tools,chat,new snapshot.TurnReads()).map(t=>t.name);
  for(const [text,name] of [['只看看外卖菜单，不要下单。','browse_takeout'],['Show the takeout menu, do not order.','browse_takeout'],
    ['只看看购物商品，别买。','browse_shopping']]){
    assert.deepEqual(plan(input(text)),[call(name)]);
    assert.deepEqual(offered(input(text)),[name]);
    assert.equal(declinesSpending(text),true);
  }
  for(const chat of [input('不要下单。'),input('不要查外卖菜单，也不要下单。'),input('看看外卖菜单，不要下单。','不要查外卖。'),
    input('只看看外卖菜单，不要下单，也别告诉别人。'),input('只看看外卖菜单，不要下单，不要看我的记录。')]){
    assert.deepEqual(plan(chat),[]);
    assert.deepEqual(offered(chat),[]);
  }
});
test('A workflow can reuse an exact foreground live receipt without performing or advertising a new measurement',async t=>{
  const chat=input('查一下实时心率？');
  const cache=new snapshot.TurnReads();
  const tools=[senseToolV1,{name:'get_local_time',validateArguments:()=>true}];
  const project=()=>snapshot.workflowReadTools(tools,chat,cache);
  const {budget}=fixture(t);
  const live=call('get_user_status',{category:'body',mode:'live'});
  const signal=new AbortController().signal;
  let reads=0;
  const reader={names:['get_user_status'],verify(){},async read(){
    reads++;
    return {status:'live',category:'body',records:[{source:'ble',data:{heartRate:75}}]};
  }};
  const prepare=foreground=>snapshot.readAppSnapshot(plan(chat),tools,undefined,reader,budget,signal,foreground,cache);
  assert.deepEqual(await prepare(false),[]);
  assert.equal(reads,0);
  const ordinary=project();
  assert.deepEqual(ordinary.map(t=>t.name),['get_user_status']);
  assert.doesNotMatch(workflowTool(ordinary,[]).description,/\blive\b/u);
  assert.equal(ordinary[0].validateArguments(live.arguments),false);
  assert.equal(ordinary[0].validateArguments({category:'body',mode:'history'}),true);
  for(const value of [{category:'body',status:'recorded'},{category:'location',status:'live'}]){
    cache.remember(live,value);
    assert.equal(project()[0].validateArguments(live.arguments),false);
    cache.clear();
  }
  await prepare(true);
  const projection=project();
  const [sensor]=projection;
  assert.match(workflowTool(projection,[]).description,/category=body,mode=live/u);
  assert.equal(sensor.validateArguments(live.arguments),true);
  assert.equal(sensor.validateArguments({...live.arguments,hours:1}),false);
  assert.equal(sensor.validateArguments({...live.arguments,category:'location'}),false);
  const context={reads:projection,budget,cache,locks:()=>[]};
  const reply=await runWorkflowTool({steps:[{id:'sample',...live}]},context,projection,()=>[live.name],
    async()=>assert.fail('Live measurements may only be read from this turn’s verified cache.'),signal,chat.current.text);
  assert.match(String(reply),/75/u);
  assert.equal(budget.diagnostics().toolCalls,1);
  assert.equal(reads,1);
  cache.clear();
  assert.equal(sensor.validateArguments(live.arguments),false);
  assert.equal(senseToolV1.inputSchema.properties.mode.enum.includes('live'),true);
});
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

test('A workflow projection cannot change the schema or grants of another turn',()=>{
  const tool=name=>({name,inputSchema:{type:'object',properties:{}}});
  const catalog=()=>workflowTool([tool('browse_shopping')],[tool('send_shopping_gift')]).inputSchema;
  const first=catalog();
  const original=structuredClone(first);
  const steps=first.properties.steps.items.properties;
  assert.ok(steps.select&&steps.when&&steps.bind);
  steps.name.enum.push('unrelated');
  steps.bind.description='changed';
  const next=workflowTool([],[tool('create_signed_note'),tool('start_voice_call')]).inputSchema;
  const direct=next.properties.steps.items.properties;
  assert.deepEqual(direct.name.enum,['create_signed_note','start_voice_call']);
  for(const key of ['bind','select','when'])assert.ok(!Object.hasOwn(direct,key));
  assert.deepEqual(catalog(),original);
});

test('Joined workflow rows are isolated and a replacement page must prove coverage again',()=>{
  const cache=new snapshot.TurnReads();
  const first=call('browse_takeout'),second=call('browse_takeout',{offset:1});
  const receipt={status:'ok',rows:[{id:'a'}],total:2,nextOffset:1};
  cache.remember(second,{status:'ok',rows:[{id:'b'}],total:2});
  cache.remember(first,receipt);
  const joined=cache.lookup(first);
  assert.deepEqual(joined.rows,[{id:'a'},{id:'b'}]);
  assert.equal(joined.nextOffset,undefined);
  joined.rows[1].id='changed';
  assert.deepEqual(cache.lookup(second).rows,[{id:'b'}]);
  assert.deepEqual(cache.get(first).value,receipt);
  for(const page of [{status:'ok',rows:[{id:'c'}],total:3},{status:'unavailable'}]){
    cache.remember(second,page);
    assert.deepEqual(cache.lookup(first),receipt);
    assert.equal(cache.get(first).complete,false);
  }
  cache.clear();
  assert.equal(cache.lookup(first),undefined);
});

test('A time change can prepare a bounded read of the preceding agreement without carrying authority',()=>{
  const previous='The gallery tour is at 14:30.',now='15:45 would suit me better.';
  assert.deepEqual(plan(input(now,previous)),[call('get_upcoming_events')]);
  for(const context of [input(now),input(now,previous,'Good night.'),input('How are you?',previous),
    input(now,'Do not check my calendar.',previous),input(now,'Keep this private. '+previous),
    {...input(now,previous),dialogue:[]},
    {...input(now,previous),dialogue:[{role:'user',text:previous},{role:'user',withdrawn:true,text:''}]}]){
    assert.deepEqual(plan(context),[]);
  }
});
test('A cancelled event is distinct from refusing access to the calendar',()=>{
  const before='周日十点一起看展。',after='看展取消了。';
  assert.deepEqual(plan(input(after,before)),[call('get_upcoming_events')]);
  for(const context of [input(after),input('看球取消了。',before),input('取消查看日历。',before),
    input(after,'别查日历。',before),input('看展取消了，别打开日历。',before)]){
    assert.deepEqual(plan(context),[]);
  }
});

test('Cancelling one event cannot override a separate refusal or an unrelated target',()=>{
  const prior='周五十点一起看展。';
  assert.deepEqual(plan(input('看展取消了，取消查日历。',prior)),[]);
  assert.deepEqual(plan(input('看展取消了，别查看其他内容。',prior)),[]);
  assert.deepEqual(plan(input('16:30 works.', 'Check my shopping orders at 15:30.')),[]);
});

test('Cancelling a requested lookup closes access even after discussing a time',()=>{
  const context=input('取消了查看日历。','周五十点查日历。');
  assert.equal(canReadAppSnapshot(context,['calendar']),false);
  assert.deepEqual(plan(context),[]);
});

test('account workflow cannot stage or reuse retired reads, standalone retains them',()=>{
  for(const name of ['read_character_letters','breathe_character_memory','explore_memory_network']){
    const read={name,arguments:{}};
    for(const account of [true,false]){
      const cache=new snapshot.TurnReads(account);
      cache.defer(read);
      assert.equal(cache.deferred().length,account?0:1);
      cache.remember(read,{items:[]});
      assert.equal(cache.size,account?0:1);
      assert.equal(snapshot.isWorkflowRead(name,account),!account);
    }
  }
});
