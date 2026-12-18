import {test} from 'node:test';
import {createServer} from 'node:http';
import {mkdirSync,writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {privateProxy} from '../server/dist/core/private-proxy.js';
test('the real health probe never enrolls a phantom page and forged probes cannot skip admission',async t=>{
 const secret=randomBytes(32).toString('hex');
 for(const d of ['/run/secrets','/run/sp-edge'])mkdirSync(d,{mode:0o700,recursive:true});
 writeFileSync('/run/secrets/sp-edge',secret,{flag:'wx',mode:0o400});
 const env={...process.env,SP_SCOPE:'prod',SP_PRIVATE_MODE:'unix',SP_PRIVATE_ORIGIN:'https://accept.example',SP_PAGE_ACTIVITY:'unix'};
 const proxy=privateProxy(env);
 const calls=[];
 const s=createServer((req,res)=>{
  const ok=proxy.accept(req);
  calls.push([ok,!!proxy.isHealth?.(req)]);
  res.writeHead(ok?200:403);res.end('openSnowPhonePage(');
 });
 s.listen(proxy.path);await once(s,'listening');t.after(()=>s.close());
 const child=spawn(process.execPath,['deploy/health.mjs'],{env});assert.equal((await once(child,'exit'))[0],0);
 assert.deepEqual(calls,[[true,true]]);
 const {request}=await import('node:http');
 for(const headers of [{},{'x-sp-health':'1'.repeat(64)}]){
  await new Promise((resolve,reject)=>{const q=request({socketPath:proxy.path,headers:{host:'accept.example','x-sp-edge':secret,...headers}},res=>{res.resume();res.on('end',resolve)});q.on('error',reject);q.end()});
 }
 assert.deepEqual(calls.slice(1),[[true,false],[false,false]]);
});
