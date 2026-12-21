import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ModelQueue,due} from '../dist/core/account-jobs.js';

test('chat gets the next available slot; cancelled work is removed',async()=>{
  const q=new ModelQueue(1),signal=new AbortController().signal;
  const release=await q.acquire(false,signal);
  const order=[];
  const slow=q.acquire(false,signal).then(end=>{order.push('background');end()});
  const controller=new AbortController();
  const gone=q.acquire(true,controller.signal);
  controller.abort();
  await assert.rejects(gone);
  const foreground=q.acquire(true,signal).then(end=>{order.push('chat');end()});
  release();
  await Promise.all([foreground,slow]);
  assert.deepEqual(order,['chat','background']);
});
test('offline catch-up excludes the logout interval and anything older than 24h',()=>{
  const now=200000000;
  assert.ok(due(now-86400000,now,0));
  assert.ok(!due(now-86400001,now,0));
  assert.ok(!due(now-10,now,now-5));
  assert.ok(!due(now+1,now,0));
});