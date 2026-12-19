import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {qwenServer} from './qwen-desktop.mjs';
import {createServer} from 'node:http';
import {test} from 'node:test';
import assert from 'node:assert/strict';
test('Only the paired device may list models and submit a bounded transcription',async t=>{
  let calls=0;
  async function bind(s){
    await new Promise(r=>s.listen(0,'127.0.0.1',r));
    t.after(()=>s.close());
    return s.address().port;
  }
  const port=await bind(createServer((req,res)=>{
    calls++;
    assert.equal(req.headers.cookie,undefined);
    assert.equal(req.headers.authorization,'Bearer fixture');
    req.resume();
    res.end('{}');
  }));
  const denied=await bind(qwenServer('100.65.0.1',port));
  await assert.rejects(fetch('http://127.0.0.1:'+denied+'/v1/models'));
  const base='http://127.0.0.1:'+await bind(qwenServer('127.0.0.1',port));
  const headers={cookie:'not-forwarded',authorization:'Bearer fixture'};
  for(const path of ['/health','/v1/models?x','/v1/audio/transcriptions','/admin']){
    assert.equal((await fetch(base+path,{headers})).status,404);
  }
  assert.equal((await fetch(base+'/v1/audio/transcriptions',{method:'POST',headers,body:'x'})).status,400);
  assert.equal((await fetch(base+'/v1/models',{headers})).status,200);
  const body=new FormData();body.append('model','test');
  assert.equal((await fetch(base+'/v1/audio/transcriptions',{method:'POST',headers,body})).status,200);
  assert.equal(calls,2);
  const folder=mkdtempSync(join(tmpdir(),'qwen-test-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const file=join(folder,'test-token');
  writeFileSync(file,'# synthetic only\nfixture\n');
  const paired=await bind(qwenServer('127.0.0.1',port,file));
  const result=await fetch('http://127.0.0.1:'+paired+'/v1/audio/transcriptions',{method:'POST',body});
  assert.equal(result.status,200);
  assert.equal(await result.text(),'{}');
  assert.equal(calls,3);
});
