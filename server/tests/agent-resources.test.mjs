import test from 'node:test';
import assert from 'node:assert/strict';
import {AgentGate,AgentBudget} from '../dist/core/agent-resources.js';

const signal=new AbortController().signal;
const idle={active:0,queued:0};

test('agent default serialization, queue expiry, overflow and idempotent release',async()=>{
  const gate=new AgentGate({queue:1,waitMs:30});
  const release=await gate.acquire('a',signal);
  const waiting=gate.acquire('b',signal);
  assert.deepEqual(gate.counts,{active:1,queued:1});
  await assert.rejects(gate.acquire('c',signal),{code:'agent_queue_full'});
  await assert.rejects(waiting,{code:'agent_queue_expired'});
  release();
  const next=await gate.acquire('a',signal);
  release();
  assert.equal(gate.counts.active,1);
  next();
  assert.deepEqual(gate.counts,idle);
});

test('agent configurable global slots still serialize one character across sessions',async()=>{
  const gate=new AgentGate({concurrency:2});
  const a=await gate.acquire('a',signal);
  const other=gate.acquire('a',signal);
  const b=await gate.acquire('b',signal);
  assert.deepEqual(gate.counts,{active:2,queued:1});
  b();
  assert.equal(gate.counts.queued,1);
  a();
  (await other)();
  assert.deepEqual(gate.counts,idle);
});

test('foreground priority, queued cancellation and recovery after errors',async()=>{
  const gate=new AgentGate();
  for(let i=0;i<100;i++){
    const release=await gate.acquire('busy',signal);
    const background=gate.acquire('background',signal,false);
    const controller=new AbortController();
    const cancelled=gate.acquire('cancelled',controller.signal);
    const user=gate.acquire('interactive',signal);
    controller.abort();
    await assert.rejects(cancelled,{name:'AbortError'});
    release();
    const dispose=await user;
    try{throw Error('fixture');}catch{ /* release on failure */ }finally{dispose();}
    (await background)();
    assert.deepEqual(gate.counts,idle);
  }
});

test('agent bounds cannot raise existing limits',()=>{
  for(const config of [{concurrency:4},{queue:-1},{tokens:NaN},{modelCalls:4},{stepMs:0},{toolCalls:7}])
    assert.throws(()=>new AgentGate(config));
});

test('normal and complex ceilings never raise the model cap',()=>{
  for(const complex of [false,true]){
    const budget=new AgentBudget(new AgentGate().limits,new AbortController(),complex);
    try{
      for(let i=0;i<(complex?5:3);i++)budget.step();
      assert.throws(()=>budget.step(),{code:'agent_step_limit'});
    }finally{budget.close();}
  }
});

test('model and token reservations include missing usage and do not double charge usage updates',()=>{
  const budget=new AgentBudget(new AgentGate({tokens:100,modelCalls:2}).limits,new AbortController());
  try{
    budget.model(30,10);
    budget.observe({input:50});
    budget.observe({input:50,output:10,total:60});
    budget.model(30,10);
    assert.throws(()=>budget.observe({total:41}),{code:'agent_token_limit'});
    assert.throws(()=>budget.model(1,1),{code:'agent_model_limit'});
  }finally{budget.close();}
});

test('tool, nested and UTF-8 receipt limits are independent and cumulative',()=>{
  const budget=new AgentBudget(new AgentGate({toolCalls:2,resultBytes:5,totalBytes:8}).limits,new AbortController());
  budget.batch([{name:'read_notes'}]);
  assert.throws(()=>budget.batch([{name:'use_x_forum',arguments:{action:'refresh'}}]),{code:'agent_nested_limit'});
  assert.throws(()=>budget.batch([{name:'read_notes'}]),{code:'agent_tool_limit'});
  assert.throws(()=>budget.result('测试'),{code:'agent_result_limit'});
  budget.result('测');
  budget.result('a');
  assert.throws(()=>budget.result(''),{code:'agent_result_limit'});
});

test('F305F sustained contention preserves priority and releases cancelled waiters',async()=>{
  const gate=new AgentGate();
  for(let n=0;n<100;n++){
    const release=await gate.acquire('a',signal);
    const abort=new AbortController();
    const order=[];
    const queue=(id,front,s=signal)=>gate.acquire(id,s,front).then(done=>{order.push(id);done();done();});
    const pending=[queue('background',false),queue('a',true),queue('b',true),assert.rejects(queue('c',true,abort.signal))];
    assert.deepEqual(gate.counts,{active:1,queued:4});
    await assert.rejects(gate.acquire('overflow',signal),{code:'agent_queue_full'});
    abort.abort();
    release();
    await Promise.all(pending);
    assert.deepEqual(order,['a','b','background']);
    assert.deepEqual(gate.counts,idle);
  }
});

test('Chat uses token estimates for long Chinese requests, then replaces reservations with actual usage',()=>{
  const budget=new AgentBudget(new AgentGate().limits,new AbortController(),true,0,true);
  try{
    const bytes=Buffer.byteLength('合成对话'.repeat(5300));
    for(const [input,output] of [[14500,600],[16498,791],[16000,300]]){
      budget.model(bytes,4096);
      budget.observe({input,output,total:input+output});
    }
    const view=budget.diagnostics();
    assert.equal(view.usedTokens,48689);
    assert.equal(view.remainingTokens,196608-48689);
    assert.equal(view.reportedTokens,48689);
    assert.equal(view.estimatedTokens,0);
  }finally{budget.close();}
});
test('Missing or partial usage keeps an estimate and summary headroom uses token units',()=>{
  const budget=new AgentBudget(new AgentGate({tokens:12000}).limits,new AbortController());
  try{
    budget.model(6000,1000);
    budget.observe({input:1200});
    budget.requireSummary({status:'ok'});
    assert.equal(budget.diagnostics().usedTokens,3000);
    budget.model(6000,1000);
    budget.observe({input:1800,output:20});
    budget.observe({input:1800,output:20});
    assert.equal(budget.diagnostics().usedTokens,4820);
    assert.equal(budget.diagnostics().estimatedTokens,3000);
    assert.throws(()=>budget.model(30000,1000),{code:'agent_token_limit'});
    assert.equal(budget.diagnostics().usedTokens,4820);
    assert.equal(budget.diagnostics().blockedBy,'agent_token_limit');
  }finally{budget.close();}
});
