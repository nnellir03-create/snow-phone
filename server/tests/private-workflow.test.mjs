import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeWorkflow,workflowProgress} from '../dist/core/private-workflow.js';

const node=(id,name=id,params={})=>({id,name,arguments:{},...params});
function fixture(extra={}){
  const events=[];
  const host={
    signal:new AbortController().signal,
    tools:['list','second','save','notify','update'].map(name=>({name,validateArguments:a=>!a.invalid})),
    isRead:name=>['list','second'].includes(name),
    available:()=>host.tools.map(t=>t.name),remaining:()=>6-events.length,
    locks:call=>[call.name==='update'?'save':call.name],
    run:async call=>{events.push(call.name);return {status:'ok',total:2};},
    verified:(call,value)=>value.status==='ok',
    ...extra
  };
  return {events,host,execute:(...steps)=>executeWorkflow({steps},host)};
}
test('prevalidate all guarded writes then verify each serial receipt without replay',async()=>{
  const {events,execute}=fixture();
  const result=await execute(node('list'),node('save'),node('notify'));
  assert.equal(result.outcome,'success');
  assert.deepEqual(events,['list','save','notify']);
  assert.deepEqual([...result.results.keys()],events);
});
test('unmet later conditions do not leave an earlier write behind',async()=>{
  const {events,execute}=fixture();
  const result=await execute(node('list'),node('save'),node('notify','notify',{when:[{from:'list',path:'total',op:'lt',value:2}]}));
  assert.equal(result.outcome,'unavailable');
  assert.deepEqual(events,['list']);
});
test('an unconfirmed first receipt stops all later effects',async()=>{
  const {events,execute}=fixture({run:async call=>{events.push(call.name);return {status:'unavailable'};}});
  const result=await execute(node('save'),node('notify'));
  assert.equal(result.outcome,'failed');
  assert.deepEqual(events,['save']);
  assert.equal(result.results.size,0);
});
test('recheck permission between effects and never replay a completed operation',async()=>{
  const {events,execute}=fixture({available:()=>events.length?['save']:['save','notify']});
  await assert.rejects(execute(node('save'),node('notify')),{code:'app_tool_permission_denied'});
  assert.deepEqual(events,['save']);
});
test('preflight rejects conflicting effects, cycles, duplicate IDs and invalid later arguments',async()=>{
  for(const steps of [
    [node('save'),node('update')],[node('save'),node('save2','save')],
    [node('save'),node('list')],[node('list'),node('list','second')],
    [node('list'),node('save','save',{arguments:{invalid:true}})],
    [node('list','list',{when:[{from:'second',path:'total',op:'exists'}]}),node('second')],
    [node('list'),node('save','save',{bind:[{from:'list',path:'title',parameter:'text'}]})]
  ]){
    const {events,execute}=fixture();
    await assert.rejects(execute(...steps),{code:'invalid_tool_arguments'});
    assert.deepEqual(events,[]);
  }
});
test('parallelize independent reads only and use a cached result without consuming a slot',async()=>{
  const {execute,events}=fixture({parallel:()=>true,runBatch:async calls=>{
    events.push(calls.map(c=>c.name));return calls.map(()=>({status:'ok',total:1}));
  }});
  const result=await execute(node('list'),node('second'),node('save','save',{when:[{from:'second',path:'total',op:'eq',value:1}]}));
  assert.equal(result.outcome,'success');
  assert.deepEqual(events,[['list','second'],'save']);
  const cached=fixture({remaining:()=>1,cached:()=>({status:'ok',total:1})});
  assert.equal((await cached.execute(node('list'),node('save'))).outcome,'success');
  assert.deepEqual(cached.events,['save']);
});
test('reserve enough local calls for the complete write sequence',async()=>{
  const {execute,events}=fixture({remaining:()=>1});
  await assert.rejects(execute(node('save'),node('notify')),{code:'agent_tool_limit'});
  assert.deepEqual(events,[]);
});
test('cancelled reads cannot trigger a later write',async()=>{
  const controller=new AbortController();
  const {execute,events}=fixture({signal:controller.signal,run:async call=>{
    events.push(call.name);controller.abort();return {status:'ok'};
  }});
  await assert.rejects(execute(node('list'),node('save')),{name:'AbortError'});
  assert.deepEqual(events,['list']);
});
test('a checkpoint cannot skip a missing receipt in the middle of a three-step workflow',()=>{
  const saved=new Set();
  const reopen=()=>workflowProgress({sent:new Set(saved),stamp:()=>'same-state',receipt:()=>{},
    ledger:{claim:key=>!saved.has(key)&&!!saved.add(key)}});
  const first=node('a','change_chat_theme'),second=node('b','create_calendar_event'),last=node('c','create_signed_note');
  const progress=reopen();
  progress.beginWrites([first,second,last]);
  assert.throws(()=>reopen().check(second),{code:'tool_state_conflict'});
  // A transient first result can satisfy a live turn without proving a durable commit.
  progress.receipt(second,{status:'ok'});
  assert.throws(()=>reopen().check(last),{code:'tool_state_conflict'});
  progress.receipt(first,{status:'ok'});
  const afterFirst=reopen();
  afterFirst.check(second);
  assert.throws(()=>afterFirst.check(last),{code:'tool_state_conflict'});
  afterFirst.receipt(second,{status:'ok'});
  reopen().check(last);
});
