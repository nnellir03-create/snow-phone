import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import test from 'node:test';
import {brotliDecompressSync} from 'node:zlib';
import {ConfigRepository} from '../dist/b2/repository.js';
import {createCore} from '../dist/core/app.js';

test('font fallback yields during decoding, preserves bytes and headers, and rejects corrupt data',async t=>{
  const app=createCore({port:8765,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:')});
  t.after(()=>app.close());
  const font=new URL('../../fonts/xihei.ttf.br',import.meta.url);
  const bytes=fs.readFileSync(font);
  const request=encoding=>app.inject({url:'/fonts/xihei.ttf?v=2e938517d1',
    headers:{host:'127.0.0.1:8765','accept-encoding':encoding}});
  const br=await request('br');
  assert.equal(br.statusCode,200);
  assert.equal(br.headers['content-encoding'],'br');
  assert.ok(br.rawPayload.equals(bytes));
  const read=fs.readFileSync;
  let yielded=false,corrupt=false;
  const hook=t.mock.method(fs,'readFileSync',function(path,...args){
    if(path.href!==font.href)return read(path,...args);
    setImmediate(()=>{yielded=true;});
    return corrupt?Buffer.from('corrupt'):bytes;
  });
  syncBuiltinESMExports();
  t.after(()=>{hook.mock.restore();syncBuiltinESMExports();});
  const raw=await request('identity');
  assert.equal(raw.statusCode,200);
  assert.equal(raw.headers['content-encoding'],undefined);
  assert.ok(raw.rawPayload.equals(brotliDecompressSync(bytes)));
  for(const response of [raw,br]){
    assert.equal(response.headers['content-type'],'font/ttf');
    assert.equal(response.headers['cache-control'],'private, max-age=604800');
    assert.equal(response.headers.vary,'Accept-Encoding');
  }
  assert.equal(yielded,true,'font decompression blocked the event loop');
  corrupt=true;
  const failed=await request('identity');
  assert.equal(failed.statusCode,500);
  assert.ok(!failed.body.includes('corrupt'));
});
