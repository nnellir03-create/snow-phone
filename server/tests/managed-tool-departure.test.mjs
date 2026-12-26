import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {registerAppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';

function setup(t,accountTools=true){
  const owner={id:randomUUID(),expiresAt:Date.now()+600_000};
  const scopes=new Set(['calendar.read']);
  const grants={accountTools,read:role=>role==='a'?[...scopes]:[],allow:(_,scope)=>scopes.add(scope),receipt:()=>undefined,
    remove:(_,scope)=>scope?scopes.delete(scope):scopes.clear()};
  const app=Fastify();
  const access={authorizedSession:req=>req.headers['x-other']?{...owner,id:'other'}:owner};
  const policy=registerAppToolPolicy(app,access,true,undefined,undefined,undefined,false,false,undefined,false,undefined,grants);
  const bridge=new BrowserToolBridge(policy,false,8000,{});
  t.after(async()=>{bridge.shutdown();await app.close();});
  const open=(id=randomUUID())=>policy.resume(owner,id,'a').reference;
  const depart=(payload,other=false)=>app.inject({method:'POST',url:'/api/v1/b2/app-tools/bindings/depart',
    payload,headers:other?{'x-other':'1'}:{}});
  const start=(id,emit=async()=>{})=>bridge.begin(owner,id,{turnId:randomUUID(),attemptId:randomUUID()},new AbortController().signal,emit);
  return {owner,policy,bridge,open,depart,scopes,start};
}
const full={status:429,code:'app_tool_binding_limit'};
const allowed=(policy,owner,ref)=>policy.requireAllowed(owner,ref,['get_calendar_events']);

test('repeated managed page departures free only temporary bindings and never change grants',async t=>{
  const {open,depart,policy,owner,scopes}=setup(t);
  const kept=open();
  for(let i=0;i<65;i++){
    const ref=open();
    const response=await depart(ref);
    assert.equal(response.statusCode,200,response.body);
    assert.throws(()=>allowed(policy,owner,ref),{code:'app_tool_binding_invalid'});
    allowed(policy,owner,kept);
  }
  assert.deepEqual([...scopes],['calendar.read']);
});

test('only a matching authenticated departure may free a slot at the 32 page limit',async t=>{
  const {open,depart,policy,owner}=setup(t);
  const old=open(),current=policy.bind(owner,old.clientInstanceId,'a');
  const ref=policy.confirm(owner,policy.challenge(owner,current,'calendar.read').challengeId).reference;
  for(let i=1;i<32;i++)open();
  assert.throws(()=>open(),full);
  await depart(ref,true);
  for(const stale of [old,current,{...ref,roleRef:'b'},{...ref,clientInstanceId:randomUUID()}])await depart(stale);
  assert.notEqual((await depart({...ref,unexpected:true})).statusCode,200);
  assert.throws(()=>open(),full);
  allowed(policy,owner,ref);
  await depart(ref);
  const replacement=open(ref.clientInstanceId);
  assert.notEqual(replacement.bindingId,ref.bindingId);
  await depart(ref);
  assert.throws(()=>open(),full);
  allowed(policy,owner,replacement);
});

test('departure during handshake preserves exactly that connection, not challenges or new work',async t=>{
  const {open,depart,policy,owner,bridge,start}=setup(t);
  const ref=open(),pending=policy.challenge(owner,ref,'garden.read');
  const {connectionId}=bridge.register(owner,ref);
  await depart(ref);
  await depart(ref);
  assert.throws(()=>policy.confirm(owner,pending.challengeId),{code:'app_tool_challenge_invalid'});
  assert.throws(()=>policy.challenge(owner,ref,'garden.read'),{code:'app_tool_binding_invalid'});
  assert.throws(()=>bridge.register(owner,ref),{status:403});
  assert.throws(()=>open(ref.clientInstanceId),{status:403});
  assert.throws(()=>policy.bind(owner,ref.clientInstanceId,'b'),{status:403});
  const turn=start(connectionId);
  try{
    assert.ok(turn.beforeRound().includes('get_calendar_events'));
    for(let i=1;i<32;i++)open();
    assert.throws(()=>open(),full);
    assert.equal(turn.signal.aborted,false);
  }finally{turn.close();}
  assert.throws(()=>allowed(policy,owner,ref),{code:'app_tool_binding_invalid'});
  assert.ok(open());
  assert.throws(()=>open(),full);
});

test('expired handshake frees a departed slot while a claimed connection outlives its handshake',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000});
  const {open,depart,policy,owner,bridge,start}=setup(t);
  const pending=open(),active=open();
  const pendingId=bridge.register(owner,pending).connectionId;
  const turn=start(bridge.register(owner,active).connectionId);
  try{
    await depart(active);
    await depart(pending);
    for(let i=2;i<32;i++)open();
    t.mock.timers.tick(59_999);
    assert.throws(()=>open(),full);
    t.mock.timers.tick(1);
    assert.throws(()=>start(pendingId),{code:'tool_connection_expired'});
    assert.throws(()=>allowed(policy,owner,pending),{code:'app_tool_binding_invalid'});
    assert.ok(open());
    assert.throws(()=>open(),full);
    assert.ok(turn.beforeRound().includes('get_calendar_events'));
  }finally{turn.close();}
  assert.ok(open());
});

test('capacity checks reclaim expired departed handshakes without an intervening permission check',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000});
  const {open,depart,bridge,owner}=setup(t);
  const ref=open();
  bridge.register(owner,ref);
  await depart(ref);
  for(let i=1;i<32;i++)open();
  assert.throws(()=>open(),full);
  t.mock.timers.tick(60_000);
  assert.ok(open());
  assert.throws(()=>open(),full);
});

test('a new page can revoke immediately during a departed active turn',async t=>{
  const {open,depart,policy,owner,bridge,start,scopes}=setup(t);
  const ref=open(),turn=start(bridge.register(owner,ref).connectionId);
  try{
    assert.equal((await depart(ref)).statusCode,200);
    assert.equal(turn.signal.aborted,false);
    policy.revoke(owner,open(),'calendar.read');
    assert.equal(turn.signal.aborted,true);
    assert.throws(()=>turn.beforeRound(),{status:403});
  }finally{turn.close();}
  assert.equal(scopes.size,0);
  assert.equal(open(),null);
});

test('the original pending operation accepts one checked result after a page leaves',async t=>{
  const {open,depart,owner,bridge,start}=setup(t);
  const ref=open(),dispatched=Promise.withResolvers();
  const turn=start(bridge.register(owner,ref).connectionId,async(_,event)=>dispatched.resolve(event));
  const callId=randomUUID(),value={status:'empty',data:{events:[]},truncated:false};
  try{
    const task=turn.resolve([{callId,name:'get_upcoming_events',arguments:{}}]);
    const {connectionId,turnId,attemptId,operationId,toolCallId,permissionRevision}=await Promise.race([dispatched.promise,task]);
    const operation={connectionId,turnId,attemptId,operationId,toolCallId,permissionRevision};
    assert.equal((await depart(ref)).statusCode,200);
    open();
    assert.ok(bridge.check(owner,operation).remainingMs>0);
    assert.throws(()=>bridge.check(owner,{...operation,attemptId:randomUUID()}),{code:'tool_result_invalid'});
    const receipt={...operation,result:{status:'success',value}};
    await bridge.accept(owner,receipt);
    assert.deepEqual(await task,[{callId,value}]);
    assert.throws(()=>bridge.accept(owner,receipt),{code:'tool_result_invalid'});
  }finally{turn.close();}
});

test('the 128 connection cap stays intact and a rejected registration does not pin a page',async t=>{
  const {open,depart,owner,policy,bridge}=setup(t);
  for(let i=0;i<4;i++){
    const other={...owner,id:randomUUID()};
    for(let j=0;j<32;j++)bridge.register(other,policy.resume(other,randomUUID(),'a').reference);
  }
  const ref=open();
  assert.throws(()=>bridge.register(owner,ref),{status:429,code:'tool_connection_limit'});
  await depart(ref);
  assert.throws(()=>allowed(policy,owner,ref),{code:'app_tool_binding_invalid'});
  bridge.shutdown();
  assert.ok(bridge.register(owner,open()).connectionId);
});

test('an old bridge closing after unbind cannot remove a replacement or another live connection',async t=>{
  const {open,depart,policy,owner,bridge}=setup(t);
  const other=new BrowserToolBridge(policy);
  t.after(()=>other.shutdown());
  const ref=open(),id=bridge.register(owner,ref).connectionId;
  const second=other.register(owner,ref).connectionId;
  await depart(ref);
  bridge.cancel(owner,id);
  allowed(policy,owner,ref);
  assert.throws(()=>bridge.register(owner,ref),{status:403});
  policy.unbind(owner,ref);
  const replacement=open(ref.clientInstanceId);
  other.cancel(owner,second);
  allowed(policy,owner,replacement);
});

test('departure is unavailable on the private owner host and suspend keeps its original meaning',async t=>{
  const {open,depart,policy,owner,bridge,start}=setup(t,false);
  const ref=open(),turn=start(bridge.register(owner,ref).connectionId);
  try{
    assert.equal((await depart(ref)).statusCode,404);
    assert.equal(turn.signal.aborted,false);
    policy.suspend(owner,ref);
    assert.equal(turn.signal.aborted,true);
    assert.ok(open(ref.clientInstanceId));
  }finally{turn.close();}
});
