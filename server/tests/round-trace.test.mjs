import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ModelTrace} from '../dist/b1/round-trace.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {TokenBill} from '../dist/core/token-bill.js';

const tool={name:'get_garden_status',description:'Synthetic.',inputSchema:{type:'object',properties:{}},validateArguments:()=>true};
const invoke=(name,args={})=>({finish_reason:'tool_calls',message:{tool_calls:[
  {id:'never-store-'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]}});
const done={finish_reason:'stop',message:{content:'UNSAVED ANSWER'}};

function fixture(t,script,active=new Set()){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const bill=new TokenBill(db,()=>undefined);
  const meter=bill.task('private-chat',{model:'mock',protocol:'openai-compatible'});
  let now=0,sent=0;
  const trace=new ModelTrace(()=>now);
  const run=()=>runToolTurns({trace,meter,url:new URL('https://example.test/v1'),model:'fixture',key:'fake',stream:false,
    messages:[{role:'user',content:'UNSAVED INPUT'}],signal:AbortSignal.timeout(3000),transport:async(_url,init)=>{
      now+=2;init.onConnected();
      assert.ok(init.beforeSend());
      now+=3;init.onSent();
      now+=10;
      const item=script[sent++];
      if(item instanceof Error)throw item;
      return Response.json({choices:[item]});
    }},[tool],async calls=>{
      now+=7;
      return calls.map(c=>({callId:c.callId,value:{data:'UNSAVED RECEIPT'}}));
    },()=>{},{},undefined,active).finally(()=>meter.trace(trace.rounds));
  return {bill,trace,run,db};
}

test('diagnostics distinguish discovery, validated calls, receipts and the final answer',async t=>{
  const {trace,bill,run,db}=fixture(t,[invoke('use_package',{packages:['garden']}),invoke(tool.name),done]);
  assert.equal(await run(),'UNSAVED ANSWER');
  assert.deepEqual(trace.rounds.map(r=>[r.offered,r.selected,r.receipts,r.trigger]),[
    [1,['use_package'],1,'initial'],[1,[tool.name],1,'discovery'],[1,[],0,'tools']]);
  assert.equal(trace.rounds[1].toolMs,7);
  assert.deepEqual(trace.rounds[1].events,[
    {kind:'tool_call',slot:1,tool:tool.name},{kind:'tool_result',slot:1,state:'received'}
  ]);
  assert.equal(trace.rounds[2].events,undefined);
  const rows=bill.list().reverse();
  assert.equal(rows.length,3);
  assert.deepEqual(rows.map(r=>[r.trace.selected,r.trace.packages]),[[1,1],[1,0],[0,0]]);
  for(const {trace} of rows){
    assert.equal(trace.events,undefined);
    assert.equal(trace.connectedMs,2);
    assert.equal(trace.sentMs,5);
    assert.equal(trace.headersMs,15);
    assert.equal(trace.modelMs,15);
  }
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM model_requests').all()),/UNSAVED|garden|use_package|never-store/);
});

test('failed send or invalid tool never fabricates a selection or discloses the provider payload',async t=>{
  for(const value of [new Error('UNSAVED ERROR'),invoke('untrusted_tool',{message:'UNSAVED ARG'})]){
    const {trace,run,bill}=fixture(t,[value]);
    await assert.rejects(run);
    assert.equal(trace.rounds.length,1);
    assert.deepEqual(trace.rounds[0].selected,[]);
    assert.equal(trace.rounds[0].receipts,0);
    assert.equal(trace.rounds[0].headersMs,value instanceof Error?undefined:15);
    assert.doesNotMatch(JSON.stringify([trace.rounds,bill.list()]),/untrusted_tool|UNSAVED/);
  }
});

for(const success of [true,false])test('one ledger entry for discovery-free music lookup and conditional invitation, match='+success,async t=>{
  const {AgentGate,AgentBudget}=await import('../dist/core/agent-resources.js');
  const {TurnReads}=await import('../dist/core/workflow-reads.js');
  const controller=new AbortController();
  const db=new DatabaseSync(':memory:');
  const trace=new ModelTrace();
  const bill=new TokenBill(db,()=>undefined);
  const meter=bill.task('private-chat',{model:'mock',protocol:'openai-compatible'});
  const budget=new AgentBudget({...new AgentGate().limits,modelCalls:5},controller,true,0,true,true);
  t.after(()=>{budget.close();db.close();});
  const reads=[],cache=new TurnReads(),sent=[],events=[];
  const search={...tool,name:'search_shared_music'},invite={...tool,name:'listen_invite'};
  const title='Fixture Ember',artist='Fixture Rain';
  const response=invoke('run_private_workflow',{steps:[
    {id:'search',name:search.name,arguments:{title},select:{order:'unique',by:'title',where:{field:'title',value:title}}},
    {id:'invite',name:invite.name,arguments:{},bind:[
      {from:'search',path:'selected.title',parameter:'title'},{from:'search',path:'selected.artist',parameter:'artist'}]}
  ],replyAfterSuccess:'Here is an invitation.',replyIfUnavailable:'Which track did you mean?'});
  const result=await runToolTurns({trace,meter,singlePass:true,agentBudget:budget,replyBudget:budget,
    workflow:{reads,cache,budget,locks:()=>[]},url:new URL('https://example.test/v1'),model:'fixture',key:'fake',
    stream:false,messages:[{role:'user',content:'UNSAVED INPUT'}],signal:controller.signal,
    transport:async(_url,init)=>{
      sent.push(JSON.parse(init.body));init.onConnected();assert.ok(init.beforeSend());init.onSent();
      return Response.json({choices:[response]});
    }},[search,invite],async calls=>{
      budget.batch(calls);
      return calls.map(({name,callId,arguments:args})=>{
        events.push([name,args]);
        return {callId,value:name===search.name?{status:'ok',tracks:success?[{title,artist}]:[{title,artist},{title,artist:'Other'}]}:
          {status:'pending_delivery'}};
      });
    },()=>{},{},undefined,new Set());
  meter.trace(trace.rounds);
  assert.equal(sent.length,1);
  assert.equal(bill.list().length,1);
  assert.equal(trace.rounds.length,1);
  assert.equal(budget.diagnostics().modelCalls,1);
  assert.equal(budget.diagnostics().modelLimit,5);
  assert.equal(trace.rounds[0].receipts,success?2:1);
  assert.deepEqual(trace.rounds[0].events,[
    {kind:'tool_call',slot:1,tool:search.name},{kind:'tool_result',slot:1,state:'received'},
    ...success?[{kind:'tool_call',slot:2,tool:invite.name},{kind:'tool_result',slot:2,state:'pending'}]:[]
  ]);
  assert.equal(JSON.parse(result).reply,success?'Here is an invitation.':'Which track did you mean?');
  assert.deepEqual(events,[[search.name,{title}],...success?[[invite.name,{title,artist}]]:[]]);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM model_requests').all()),/UNSAVED|Fixture|never-store|invitation/);
});
