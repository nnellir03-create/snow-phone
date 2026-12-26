import assert from 'node:assert/strict';
import {test} from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';

test('bar checks ownership before uniqueness without resolving conflicting dates or widening private recall',async t=>{
  const f=memoryFixture(t),question='陈明的纪念日？';
  const read=(room=900)=>f.service.bindScene('owner',{...f.ref,role:'A'},'game',question,{persona:{name:'Char'}})
    .readContext(AbortSignal.timeout(3000),0,room);
  f.remember('陈明的同学的纪念日在六月');
  f.remember('陈明的纪念日在七月');
  assert.equal((await f.recall(question)).injected.length,0);
  assert.equal((await read(20)).reason,'budget');
  const selected=await read();
  assert.equal(selected.memories,1);
  assert.match(selected.content,/陈明的纪念日在七月/);
  assert.doesNotMatch(selected.content,/同学/);
  f.remember('陈明的纪念日在八月');
  assert.equal((await read()).memories,0);
  f.configure({retrieve:false});
  assert.throws(selected.verify,/memory_stale/);
  assert.equal((await read()).reason,'disabled');
});
