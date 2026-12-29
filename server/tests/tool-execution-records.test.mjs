import assert from 'node:assert/strict';
import test from 'node:test';
import {ModelTrace} from '../dist/b1/round-trace.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {memoryFixture} from './memory-15-fixture.mjs';

const definition=name=>({name,description:'Synthetic tool.',inputSchema:{type:'object',properties:{}},validateArguments:()=>true});
const names=['create_signed_note','sp_ext_PRIVATE_NAME'];
const run=async(trace,resolve,before)=>{
  const sent=[];
  const request={trace,singlePass:true,url:new URL('https://example.test/v1'),model:'test',key:'synthetic',stream:false,
    signal:AbortSignal.timeout(3000),messages:[{role:'user',content:'Original user message'}],
    transport:async(_url,input)=>{
      sent.push(JSON.parse(input.body));
      return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:names.map((name,i)=>({
        id:'PRIVATE_ID_'+i,type:'function',function:{name,arguments:JSON.stringify({text:'PRIVATE_ARG'})}
      }))}}]});
    }};
  try{await runToolTurns(request,names.map(definition),resolve,()=>{},{},before)}
  finally{
    assert.equal(sent.length,1);
    assert.doesNotMatch(JSON.stringify(sent[0].messages),/PRIVATE_|tool_result|tool_call/);
    assert.doesNotMatch(JSON.stringify(trace.rounds),/PRIVATE_|Original user message/);
  }
};
const calls=[{kind:'tool_call',slot:1,tool:names[0]},{kind:'tool_call',slot:2,tool:'plugin'}];

test('Pair reversed receipts by validated ID, exposing only local slots and safe states',async()=>{
  const trace=new ModelTrace();
  await run(trace,async ([a,b])=>[
    {callId:b.callId,value:{status:'PRIVATE_STATUS',body:'PRIVATE_RESULT'}},
    {callId:a.callId,value:{status:'pending_delivery',content:'PRIVATE_BODY'}}]);
  const [round]=trace.rounds;
  assert.deepEqual(round.events,[...calls,{kind:'tool_result',slot:1,state:'pending'},
    {kind:'tool_result',slot:2,state:'received'}]);
  assert.deepEqual(round.selected,[names[0],'plugin']);
  assert.equal(round.receipts,2);
});

test('A malformed batch or interrupted dispatch cannot produce a confirmed tool result',async()=>{
  for(const resolve of [async ([a])=>[a,a].map(c=>({callId:c.callId,value:{status:'ok'}})),
    async()=>{throw Error('PRIVATE_FAILURE')}]){
    const trace=new ModelTrace();
    await assert.rejects(run(trace,resolve));
    assert.deepEqual(trace.rounds[0].events,[...calls,{kind:'tool_result',slot:1,state:'unconfirmed'},
      {kind:'tool_result',slot:2,state:'unconfirmed'}]);
    assert.equal(trace.rounds[0].receipts,0);
  }
});

test('An authorization withdrawal before dispatch creates no execution record',async()=>{
  let checks=0,executed=false;
  const trace=new ModelTrace();
  await assert.rejects(run(trace,async()=>{executed=true;return []},()=>++checks===1?names:[]),
    {code:'app_tool_permission_denied'});
  assert.equal(executed,false);
  assert.equal(trace.rounds[0].events,undefined);
  assert.deepEqual(trace.rounds[0].selected,[]);
});

test('Tool diagnostics cannot become subsequent dialogue or extraction evidence',async t=>{
  const trace=new ModelTrace(),packets=[];
  await run(trace,async batch=>batch.map(c=>({callId:c.callId,value:{status:'unavailable',data:'PRIVATE_RESULT'}})));
  assert.equal(trace.rounds[0].events.length,4);
  const f=memoryFixture(t,{extractor:{extract:async messages=>{packets.push(messages);return []}}});
  f.configure({organize:true});
  const extra={modelRounds:trace.rounds,toolRounds:[{tools:['PRIVATE_TOOL']}],toolResult:'PRIVATE_RESULT'};
  const turn=f.add('I prefer jasmine tea.',{extra:{...extra,author:'user'}});
  f.add('I will remember that.',{author:'char',turn,extra:{...extra,author:'char'}});
  const id=f.add('What tea do I like?',{hours:0,extra:{author:'user'}});
  const chat=f.repo.conversations.chatContext({role:'A',id},id,'What tea do I like?',4);
  assert.match(JSON.stringify(chat.history),/I prefer jasmine tea/);
  assert.match(JSON.stringify(chat.history),/I will remember that/);
  await f.writer.execute('A',f.writer.enqueue('A'));
  assert.equal(packets.length,1);
  assert.match(JSON.stringify(packets),/I prefer jasmine tea/);
  assert.doesNotMatch(JSON.stringify([chat.history,packets]),/PRIVATE_|tool_call|tool_result|modelRounds|toolRounds|create_signed_note/);
});
