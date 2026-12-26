import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {ModelQueue,acquireChatRole,waitForDaily} from '../dist/core/account-jobs.js';
import {AgentGate} from '../dist/core/agent-resources.js';

test('cancellation during model slot handoff returns the slot before starting work',async()=>{
  const queue=new ModelQueue(1),page=new AbortController(),signal=new AbortController().signal;
  const close=await queue.acquire(true,signal);
  const cancelled=queue.acquire(true,page.signal,{});
  close();
  page.abort();
  await assert.rejects(cancelled,{name:'AbortError'});
  let started=false;
  const next=queue.acquire(false,signal).then(release=>{started=true;release();});
  await setImmediate();
  assert.equal(started,true);
  await next;
});

test('queued private chat yields to the daily subtask and parent summary under saturation',async()=>{
  const queue=new ModelQueue(1),agents=new AgentGate(),signal=new AbortController().signal;
  const parent={},chat={},order=[];
  const close=await queue.acquire(true,signal,parent);
  const unlock=await acquireChatRole(parent,agents,'a',signal);
  const waiting=queue.acquire(true,signal,chat).then(async finish=>{
    try{
      const release=await acquireChatRole(chat,agents,'a',signal);
      order.push('second');
      release();
    }finally{finish();}
  });
  const task=waitForDaily(parent,signal,async()=>{
    const release=await queue.acquire(false,signal);
    order.push('child');
    release();
  }).then(()=>order.push('summary'));
  try{
    await setImmediate();
    assert.deepEqual(order,['child','summary']);
    assert.deepEqual(agents.counts,{active:1,queued:1});
  }finally{unlock();close();}
  await Promise.all([task,waiting]);
  assert.deepEqual(order,['child','summary','second']);
  assert.deepEqual(agents.counts,{active:0,queued:0});
});

test('disconnect while a role is waiting to reacquire the model releases both resources',async()=>{
  const queue=new ModelQueue(1),agents=new AgentGate(),signal=new AbortController().signal;
  const page=new AbortController(),chat={};
  const unlock=await agents.acquire('a',signal);
  const close=await queue.acquire(true,page.signal,chat);
  const waiting=acquireChatRole(chat,agents,'a',page.signal);
  const finish=await queue.acquire(false,signal);
  unlock();
  await setImmediate();
  page.abort();
  close();
  await assert.rejects(waiting,{name:'AbortError'});
  assert.deepEqual(agents.counts,{active:0,queued:0});
  finish();
  (await queue.acquire(false,signal))();
});
