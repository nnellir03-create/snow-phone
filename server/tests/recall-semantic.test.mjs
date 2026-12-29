import assert from 'node:assert/strict';
import {test} from 'node:test';
import {copyFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {LocalIndex} from '../dist/memory/hybrid.js';
import {FixtureEncoder} from './fixture-encoder.ts';

const rows=Array.from({length:19},(_,i)=>({id:String(i),title:'Garden',content:'Fern '+i}));
const vec=()=>Float32Array.of(1,0);
const noop=()=>{};
const fake=encode=>new LocalIndex({version:'one',dimensions:2,encode});

test('Bundled files and legacy overrides cannot enable recall, an explicit test worker still runs',async t=>{
  const root=mkdtempSync(join(tmpdir(),'sp-recall-bundle-'));
  const folder=join(root,'memory-runtime','e5'),entry=join(root,'memory','encoder.mjs');
  const original=process.env.SNOW_PHONE_MEMORY_MODEL_DIR;
  t.after(()=>{
    if(original===undefined)delete process.env.SNOW_PHONE_MEMORY_MODEL_DIR;
    else process.env.SNOW_PHONE_MEMORY_MODEL_DIR=original;
    rmSync(root,{recursive:true,force:true,maxRetries:3});
  });
  delete process.env.SNOW_PHONE_MEMORY_MODEL_DIR;
  mkdirSync(join(root,'memory'));mkdirSync(folder,{recursive:true});
  copyFileSync(new URL('../dist/memory/encoder.js',import.meta.url),entry);
  const load=async tag=>{
    const api=await import(pathToFileURL(entry).href+'?'+tag);
    assert.equal(api.LocalEncoder,undefined);
    assert.equal(api.configuredEncoder,undefined);
    return api;
  };
  assert.equal((await load('empty')).configuredEncoder,undefined);
  writeFileSync(join(folder,'encoder.mjs'),`
    process.on('message',({id})=>process.send({id,vectors:[Float32Array.of(1,0)]}));
    process.send({ready:true});
  `);
  copyFileSync(join(folder,'encoder.mjs'),join(root,'memory-runtime','encoder.mjs'));
  for(const name of ['tokenizer_config.json','tokenizer.json'])writeFileSync(join(folder,name),'{}');
  assert.equal((await load('partial')).configuredEncoder,undefined);
  writeFileSync(join(folder,'model_qint8_avx512_vnni.onnx'),'synthetic');
  assert.equal((await load('complete')).configuredEncoder,undefined);
  const encoder=new FixtureEncoder(folder);
  assert.ok(encoder);
  try{
    assert.equal(encoder.folder,folder);
    assert.deepEqual(await encoder.encode(['query: synthetic'],AbortSignal.timeout(5000)),[vec()]);
  }finally{encoder.close()}
  process.env.SNOW_PHONE_MEMORY_MODEL_DIR='';
  assert.equal((await load('disabled')).configuredEncoder,undefined);
  process.env.SNOW_PHONE_MEMORY_MODEL_DIR=root;
  assert.equal((await load('external')).configuredEncoder,undefined);
});

test('Warm batches yield to chat, deduplicate starts and encode only changed records',async t=>{
  const calls=[],gate=Promise.withResolvers(),started=Promise.withResolvers();
  const index=fake(async (inputs,signal,background)=>{
    calls.push([...inputs]);
    assert.equal(background,true);
    started.resolve();
    await gate.promise;
    signal.throwIfAborted();
    return inputs.map((s)=>s==='passage: Fern 18'?vec():Float32Array.of(0,1));
  });
  t.after(()=>index.close());
  const first=index.warm('A',rows,noop);
  await started.promise;
  const second=index.warm('A',rows,noop);
  assert.deepEqual(index.readySearch('A',rows,vec(),noop),[]);
  assert.equal(calls.length,1);
  gate.resolve();
  await Promise.all([first,second]);
  assert.ok(calls.every(batch=>batch.length<=4));
  assert.equal(calls.flat().length,rows.length);
  assert.deepEqual(index.readySearch('A',rows,vec(),noop).map(h=>h.id),['18']);
  assert.deepEqual(index.readySearch('B',rows,vec(),noop),[]);
  const revised=rows.map(row=>row.id==='18'?{...row,content:'Fern revised'}:row);
  assert.deepEqual(index.readySearch('A',revised,vec(),noop),[]);
  assert.deepEqual(index.readySearch('A',rows.slice(0,-1),vec(),noop),[]);
  await index.warm('A',revised,noop);
  assert.deepEqual(calls.flat().slice(rows.length),['passage: Fern revised']);
  assert.equal(index.status('A',revised).ready,rows.length);
  index.encoder.version='two';
  assert.equal(index.status('A',revised).ready,0);
});

test('Reject late batches on approval loss, invalidation, shutdown and record replacement',async()=>{
  for(const mode of ['permission','invalidate','close','replace']){
    let readable=true;
    const gate=Promise.withResolvers(),started=Promise.withResolvers();
    const index=fake(async inputs=>{
      started.resolve();
      await gate.promise;
      return inputs.map(vec);
    });
    const check=()=>{if(!readable)throw Error('withdrawn')};
    const records=[{...rows[0]}];
    const warming=index.warm('A',records,check);
    await started.promise;
    if(mode==='permission')readable=false;
    if(mode==='invalidate')index.invalidate('A');
    if(mode==='close')index.close();
    if(mode==='replace')records[0].content='Revised';
    gate.resolve();
    await assert.rejects(warming);
    assert.deepEqual(index.readySearch('A',rows,vec(),noop),[]);
    assert.equal(index.status('A',records).ready,0);
    index.close();
  }
});

test('A shared worker dispatches queued foreground requests before maintenance and drops cancelled jobs',async()=>{
  const encoder=new FixtureEncoder('/unused');
  const received=[];
  encoder.worker={send:msg=>received.push(msg.inputs[0]),kill:noop};
  const controller=new AbortController(),cancelled=new AbortController();
  const later=encoder.encode(['passage: scheduled'],controller.signal,true);
  const dropped=encoder.encode(['passage: withdrawn'],cancelled.signal,true);
  const chat=encoder.encode(['query: weather'],controller.signal);
  cancelled.abort();
  await assert.rejects(dropped);
  encoder.ready=true;
  encoder.dispatch();
  try{
    assert.deepEqual(received,['query: weather']);
  }finally{
    encoder.close();
    await Promise.allSettled([later,chat]);
  }
});

test('Background authorization is checked again at worker dispatch after time in the shared queue',async()=>{
  const encoder=new FixtureEncoder('/unused');
  const sent=[];
  encoder.worker={send:msg=>sent.push(msg.inputs[0]),kill:noop};
  let readable=true;
  const job=encoder.encode(['passage: synthetic'],new AbortController().signal,true,()=>{
    if(!readable)throw Error('withdrawn');
  });
  readable=false;
  encoder.ready=true;
  encoder.dispatch();
  try{
    assert.deepEqual(sent,[]);
    await assert.rejects(job);
  }finally{encoder.close()}
});

test('Replacing a partial warm job cannot publish a late vector in the new generation',async()=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const index=fake(async inputs=>{
    if(inputs[0]==='passage: Fern 0'){
      started.resolve();
      await gate.promise;
    }
    return inputs.map(vec);
  });
  const old=index.warm('A',[rows[0]],noop);
  await started.promise;
  const replacement=index.warm('A',[rows[18]],noop);
  gate.resolve();
  await assert.rejects(old);
  await replacement;
  assert.deepEqual(index.readySearch('A',rows,vec(),noop).map(hit=>hit.id),['18']);
  assert.throws(()=>index.readySearch('A',rows,vec(),batch=>{if(batch)throw Error('withdrawn')}),/withdrawn/);
  index.close();
});
