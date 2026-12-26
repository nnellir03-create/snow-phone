import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import {contact,duringContact} from '../dist/core/account-jobs.js';
import {accountAgents} from '../dist/core/agent-runtime.js';
import {SenseAccess} from '../dist/core/sense.js';

const signal=new AbortController().signal;
const unexpected=()=>assert.fail('A busy role must not claim work or dispatch a model request');

test('idle and sense skip a busy chat before taking claims or consuming observations',async t=>{
  const repo={contactCandidate:unexpected,senseCandidate:()=>({key:'synthetic'})};
  const app=Fastify();
  t.after(()=>app.close());
  const device={journal:{isDeciding:()=>false,decide:unexpected}};
  const sense=new SenseAccess({find:()=>device},'synthetic',repo,()=>true);
  sense.register(app,{authorize(){}},{},unexpected,undefined,undefined,unexpected);
  const payload={role:'same',zone:'UTC'};
  const release=await accountAgents(repo).acquire(payload.role,signal);
  try{
    assert.deepEqual(await contact(payload,repo,{},unexpected,unexpected,()=>true),{});
    const response=await app.inject({method:'POST',url:'/api/v1/b2/sense-contact',payload});
    assert.deepEqual(response.json(),{handled:true,busy:true});
    assert.equal(await duringContact({},payload.role,async()=>42),42);
  }finally{release();}
});

test('contact blocks only its own role and releases waiting chat even on failure',async()=>{
  const repo={},gate=accountAgents(repo,{queue:1});
  const finish=Promise.withResolvers();
  const active=duringContact(repo,'a',()=>finish.promise);
  assert.equal(await duringContact(repo,'a',unexpected),undefined);
  const queued=gate.acquire('a',signal);
  assert.deepEqual(gate.counts,{active:0,queued:1});
  await assert.rejects(gate.acquire('a',signal),{code:'agent_queue_full'});
  const other=await gate.acquire('b',signal);
  other();
  finish.reject(Error('synthetic failure'));
  await assert.rejects(active,/synthetic failure/);
  const release=await queued;
  assert.equal(await duringContact(repo,'a',unexpected),undefined);
  release();
  assert.equal(await duringContact(repo,'a',async()=>true),true);
});

test('a waiting chat keeps priority over contact until cancellation',async()=>{
  const repo={},gate=accountAgents(repo);
  const release=await gate.acquire('a',signal);
  const abort=new AbortController();
  const queued=gate.acquire('b',abort.signal);
  assert.equal(await duringContact(repo,'b',unexpected),undefined);
  abort.abort();
  await assert.rejects(queued,{name:'AbortError'});
  assert.equal(await duringContact(repo,'b',async()=>true),true);
  release();
  assert.deepEqual(gate.counts,{active:0,queued:0});
});
