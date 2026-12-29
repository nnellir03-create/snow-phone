import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {memoryFixture} from './memory-15-fixture.mjs';
import {standardWeights} from '../dist/memory/hybrid.js';

test('A stale model directory cannot activate an encoder or alter saved weights',async t=>{
  const old=process.env.SNOW_PHONE_MEMORY_MODEL_DIR;
  process.env.SNOW_PHONE_MEMORY_MODEL_DIR='/legacy-model';
  t.after(()=>{
    if(old===undefined)delete process.env.SNOW_PHONE_MEMORY_MODEL_DIR;
    else process.env.SNOW_PHONE_MEMORY_MODEL_DIR=old;
  });
  const f=memoryFixture(t);
  assert.equal(f.service.index.encoder,undefined);
  f.configure({hybrid:{...standardWeights,lexical:0,semantic:2,tags:0,links:0}});
  const before=f.writer.permissions('A');
  f.remember('lighthouse at sunset');
  f.add('lighthouse in the afternoon');
  const view=await f.action({action:'view',section:'settings'});
  assert.equal(view.index.configured,false);
  assert.equal(view.index.ready,0);
  await assert.rejects(f.action({action:'indexBatch',restart:true}),e=>e.code==='memory_native_unavailable');
  assert.equal((await f.recall('lighthouse')).text,'');
  assert.deepEqual(f.writer.permissions('A'),before);
});

test('The normal build contains no bundled inference worker and retains lexical recall',async t=>{
  for(const path of ['../memory-runtime/encoder.mjs','../memory-runtime/package.json','../memory-runtime/package-lock.json','../dist/memory-runtime/encoder.mjs'])
    assert.equal(existsSync(new URL(path,import.meta.url)),false,path);
  const f=memoryFixture(t);
  f.remember('lighthouse at sunset');
  const turn=await f.recall('lighthouse');
  turn.verify();
  assert.match(turn.text,/lighthouse at sunset/);
  const result=await f.action({action:'rankPreview',query:'lighthouse',weights:standardWeights});
  assert.equal(result.channels.semantic,0);
  assert.equal(result.channels.lexical,1);
  assert.equal(result.hits[0].selected,true);
});
