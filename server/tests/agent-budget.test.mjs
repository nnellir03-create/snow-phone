import assert from 'node:assert/strict';
import test from 'node:test';
import {AgentGate,AgentBudget} from '../dist/core/agent-resources.js';

const base=new AgentGate().limits;
const call={name:'get_character_schedule',arguments:{},callId:'synthetic'};
const refresh={name:'use_x_forum',arguments:{action:'refresh'},callId:'refresh'};
function chat(options={},limits={}){
  return AgentBudget.forChat(new AgentGate(limits).limits,new AbortController(),{
    mcp:false,explicitModelLimit:limits.modelCalls!==undefined,task:false,
    singleAction:false,allowNested:true,waitForReply:true,...options
  });
}

test('private MCP and outreach allow five steps, managed wake one model call and at most two tools',t=>{
  for(const budget of [chat({mcp:true}),AgentBudget.forOutreach(new AbortController())]){
    t.after(()=>budget.close());
    for(let step=0;step<5;step++)budget.model(1,1);
    assert.throws(()=>budget.model(1,1),{code:'agent_step_limit'});
  }
  const wake=AgentBudget.forWake(base,new AbortController());
  t.after(()=>wake.close());
  wake.model(1,1);
  assert.throws(()=>wake.model(1,1),{code:'agent_model_limit'});
  wake.batch([call,call]);
  assert.throws(()=>wake.batch([call]),{code:'agent_tool_limit'});
});

test('explicit and single-action ceilings survive private tool selection',t=>{
  for(const budget of [chat({mcp:true},{modelCalls:2}),chat({singleAction:true})]){
    t.after(()=>budget.close());
    budget.model(1,1);
    budget.model(1,1);
    assert.throws(()=>budget.model(1,1),{code:'agent_model_limit'});
  }
  for(const [budget,maximum] of [[chat({task:true}),2],[chat({task:true},{toolCalls:1}),1],
    [chat({singleAction:true}),1],[chat({generation:{nestedCalls:1}}),1]]){
    t.after(()=>budget.close());
    budget.batch(Array(maximum).fill(call));
    assert.throws(()=>budget.batch([call]),{code:'agent_tool_limit'});
  }
});

test('generation checks summary headroom before dispatch and respects nested-call limits',t=>{
  const limited=chat({generation:{nestedCalls:1}},{modelCalls:2});
  const disabled=chat({generation:{nestedCalls:0}});
  const allowed=chat({generation:{nestedCalls:1}});
  t.after(()=>{limited.close();disabled.close();allowed.close();});
  assert.throws(()=>limited.batch([refresh],true),{code:'agent_model_limit',status:429});
  assert.throws(()=>disabled.batch([refresh],true),{code:'agent_nested_limit'});
  allowed.batch([refresh],true);
});
