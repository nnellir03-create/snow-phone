import assert from 'node:assert/strict';
import test from 'node:test';
import {AgentTurn} from '../dist/core/agent-turn.js';
import {AgentBudget,AgentGate} from '../dist/core/agent-resources.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {randomUUID} from 'node:crypto';
import {pluginAgent} from '../dist/core/plugin-agent.js';
import {runWorkflowTool} from '../dist/core/workflow-tool.js';

for(const [name,args,value,marker] of [
  ['read_character_diary',{day:'2030-04-30'},{day:'2030-04-30',excerpt:'Synthetic hike'},'Synthetic hike'],
  ['read_character_diary',{day:'2030-04-30'},{day:'2030-04-30',excerpt:null},null],
  ['get_user_status',{category:'activity',mode:'latest'},{category:'activity',status:'recorded',records:[{data:{steps:1234}}]},'1234'],
  ['get_user_status',{category:'sleep',mode:'latest'},{category:'sleep',status:'unavailable',records:[]},null]
])test('adaptive private evidence '+name+' '+marker,async t=>{
  const controller=new AbortController();
  const budget=AgentBudget.forChat(new AgentGate().limits,controller,{singlePass:true,adaptive:true,mcp:true});
  t.after(()=>budget.close());
  const turn=new AgentTurn(controller.signal,budget,true),packets=[];
  const read={name,inputSchema:{type:'object',properties:{}},description:'Read a synthetic record.',validateArguments:()=>true};
  let executed=0;
  const answer=await runToolTurns({singlePass:true,agentBudget:budget,replyBudget:budget,
    workflow:{reads:[read],cache:turn.cache,budget,locks:()=>[],turn,adaptive:true},
    url:new URL('https://example.test/v1'),model:'fixture',key:'fake',stream:false,
    messages:[{role:'system',content:'Use authorized tools only.'},{role:'user',content:'Check the record.'}],
    signal:controller.signal,transport:async(_,init)=>{
      const packet=JSON.parse(init.body);
      packets.push(packet);
      if(packets.length===1){
        assert.ok(packet.tools.some(tool=>tool.function.name===name));
        return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[
          {id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
      }
      assert.ok(!packet.tools?.length);
      assert.ok(JSON.stringify(packet.messages).includes(marker));
      return Response.json({choices:[{finish_reason:'stop',message:{content:'{"reply":"Checked."}'}}]});
    }},[],async calls=>{
      executed++;
      budget.batch(calls);
      return [{callId:calls[0].callId,value}];
    },()=>{},{},()=>[name],new Set());
  assert.equal(executed,1);
  assert.equal(packets.length,marker?2:1);
  if(marker)assert.equal(JSON.parse(answer).reply,'Checked.');
});

for(const revokeAt of [1,3])test('a second grant removed before dispatch never marks the first step denied · '+revokeAt,async()=>{
  const turn=new AgentTurn(new AbortController().signal,undefined,true);
  const names=['create_signed_note','create_calendar_event'];
  const tools=names.map(name=>({name,inputSchema:{},validateArguments:()=>true}));
  const steps=names.map((name,i)=>({name,id:'s'+i,arguments:{}}));
  let reads=0;
  const context={turn,cache:turn.cache,reads:[],budget:{remainingTools:()=>6},locks:name=>[name]};
  await assert.rejects(runWorkflowTool({steps},context,tools,()=>++reads>=revokeAt?[names[0]]:names,assert.fail,
    turn.signal,''),{code:'app_tool_permission_denied'});
  const state=turn.snapshot('completed','app_tool_permission_denied');
  assert.deepEqual(state.steps.map(s=>s.state),['not_sent','denied']);
  assert.equal(state.steps[0].reason,undefined);
  assert.equal(state.steps[1].reason,'permission_revoked');
});

for(const mode of ['read','read-fail','write'])test('registered plugin reporting • '+mode,async t=>{
  const controller=new AbortController(),budget=AgentBudget.forOutreach(controller,true);
  t.after(()=>budget.close());
  const plugins=pluginAgent({tools:()=>[{name:'example',description:'Fixture',inputSchema:{},readOnly:mode!=='write',
    current:()=>true,validateArguments:()=>true,invoke:async()=>{if(mode==='read-fail')throw Error();return 'PRIVATE'}}]},
    'account-role',()=>true,false,[]);
  const turn=new AgentTurn(controller.signal,budget,true,undefined,plugins);
  const call={name:'sp_ext_example',arguments:{},callId:'p'};
  turn.request(call);turn.dispatch('p');
  const [result]=await plugins.run([call],controller.signal,budget);
  turn.receipt(call,result.value);
  const snapshot=turn.snapshot('completed');
  assert.equal(snapshot.steps[0].write,mode==='write');
  assert.equal(snapshot.steps[0].state,mode==='read'?'completed':mode==='write'?'unknown':'failed');
  assert.doesNotMatch(JSON.stringify(snapshot),/PRIVATE|sp_ext_example/);
});

const note={name:'create_signed_note',arguments:{text:'PRIVATE'},callId:'a'};
test('all four forum lookup actions stay read-only while edits remain writes',()=>{
  const turn=new AgentTurn(new AbortController().signal,undefined,true);
  for(const action of ['browse','inbox','thread','view_profile','like','publish']){
    const call={name:'use_x_forum',callId:action,arguments:{action}};
    turn.request(call);turn.dispatch(action);turn.receipt(call,{status:'ok',posts:[]});
  }
  assert.deepEqual(turn.snapshot('completed').steps.map(step=>step.write),[false,false,false,false,true,true]);
});
const calendar={name:'create_calendar_event',arguments:{},callId:'b'};
const theme={name:'change_chat_theme',arguments:{},callId:'c'};
test('a preflight rejection marks only the rejected step and a listener sees the terminal event once',async()=>{
  const events=[];
  const turn=new AgentTurn(new AbortController().signal,undefined,true,async event=>{
    events.push(event);throw Error('listener stopped');
  });
  turn.request(note);turn.request(calendar);
  turn.denied(note.callId);
  const first=turn.snapshot('not_sent','app_tool_permission_denied');
  assert.deepEqual(first.steps.map(s=>s.state),['denied','not_sent']);
  assert.deepEqual(events.map(e=>e.phase),['requested','requested','rejected','stopped']);
  assert.deepEqual(turn.snapshot('not_sent','app_tool_permission_denied'),first);
  assert.equal(events.length,4);
});
for(const [code,reason] of [['app_tool_permission_denied','permission_revoked'],['memory_stale','state_changed'],
  ['invalid_tool_arguments','argument_conflict'],['tool_timed_out','receipt_missing']]){
  test('post-dispatch uncertainty cannot be reassigned to the next action: '+code,()=>{
    const turn=new AgentTurn(new AbortController().signal,undefined,true,()=>{throw Error('observer crashed')});
    for(const call of [note,calendar,theme])turn.request(call);
    turn.dispatch('a');
    turn.receipt(note,{status:'ok'});
    turn.dispatch('b');
    const snapshot=turn.snapshot('completed',code);
    assert.equal(snapshot.reason,reason);
    assert.equal(snapshot.partial,true);
    assert.deepEqual(snapshot.steps.map(s=>s.state),['completed','unknown','not_sent']);
    assert.equal(snapshot.steps[1].reason,'receipt_missing');
    assert.equal(snapshot.steps[2].reason,undefined);
    assert.doesNotMatch(JSON.stringify(snapshot),/PRIVATE|observer/);
  });
}
test('read limits and failed or pending operations do not count as confirmed writes',()=>{
  const turn=new AgentTurn(new AbortController().signal,undefined,true);
  turn.receipt({name:'recall_character_memory',arguments:{},callId:'x'},{status:'unavailable',reason:'memory_count_limit'});
  turn.receipt(note,{status:'unavailable',reason:'agent_tool_limit'});
  turn.receipt(calendar,{status:'failed'});
  turn.receipt({name:'start_voice_call',callId:'x2',arguments:{}},{status:'pending_delivery'});
  const snapshot=turn.snapshot('completed');
  assert.equal(snapshot.steps[0].limit,'memory_count');
  assert.equal(snapshot.steps[1].state,'failed');
  assert.equal(snapshot.steps[2].state,'failed');
  assert.notEqual(snapshot.steps[3].state,'completed');
  assert.equal(snapshot.partial,false);
});
for(const mode of ['new','cached','foreign','extra','stale','third','disabled','memory','memory foreign'])
test('adaptive quote delegation • '+mode,async t=>{
  const controller=new AbortController(),adaptive=mode!=='disabled';
  const budget=AgentBudget.forChat(new AgentGate().limits,controller,{singlePass:true,adaptive,mcp:true});
  t.after(()=>budget.close());
  const turn=new AgentTurn(controller.signal,budget,true),cache=turn.cache;
  const ref=randomUUID(),packets=[],executed=[];
  const memory=mode.startsWith('memory'),read=memory?'recall_character_memory':'browse_shopping',gift='send_shopping_gift';
  const quote={status:'ok',rows:[{ref,title:'Fixture',cents:990}],total:1};
  if(mode==='cached'||memory)cache.remember({name:'browse_shopping',arguments:{}},quote);
  const tool=name=>({name,inputSchema:{type:'object',properties:{}},description:'Synthetic tool.',validateArguments:()=>true});
  const state={granted:true};
  const run=()=>runToolTurns({singlePass:true,agentBudget:budget,replyBudget:budget,
    workflow:{reads:[tool(read)],cache,budget,locks:()=>[],turn,adaptive,memoryDialogue:memory},
    url:new URL('https://example.test/v1'),model:'fixture',key:'fake',stream:false,
    messages:[{role:'system',content:'Use authorized tools only.'},{role:'user',content:'Send a gift.'}],
    signal:controller.signal,transport:async(_,init)=>{
      packets.push(JSON.parse(init.body));
      const first=packets.length===1;
      const name=first||mode==='third'?read:gift;
      const args=first?{}:{ref:mode.endsWith('foreign')?randomUUID():ref,replyAfterSuccess:'Here you go.',
        ...mode==='extra'&&{productName:'Injected text'}};
      if(mode==='stale'&&!first)state.granted=false;
      return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[
        {id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
    }},[tool(gift)],async calls=>{
      budget.batch(calls);
      return calls.map(call=>{
        turn.dispatch(call.callId);
        executed.push([call.name,call.arguments]);
        const value=call.name===gift?{status:'ok'}:memory?{status:'found',items:[{content:'PRIVATE'}]}:quote;
        budget.result(value);
        return {callId:call.callId,value};
      });
    },()=>{},{},()=>state.granted?[read,gift]:[],new Set());
  if(['new','cached','memory'].includes(mode)){
    assert.equal(JSON.parse(await run()).reply,'Here you go.');
    assert.deepEqual(executed.at(-1),[gift,{ref}]);
    assert.equal(executed.length,mode==='cached'?1:2);
    assert.deepEqual(packets[1].tools.map(t=>t.function.name),[gift]);
    assert.doesNotMatch(JSON.stringify(packets[1].tools),/PRIVATE|productName|dishName/);
  }else{
    await assert.rejects(run);
    assert.ok(!executed.some(([name])=>name===gift));
  }
  assert.equal(packets.length,adaptive?2:1);
  assert.equal(budget.diagnostics().toolCalls,executed.length);
});
