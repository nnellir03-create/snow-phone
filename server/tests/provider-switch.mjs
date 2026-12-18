import {test} from 'node:test';
import assert from 'node:assert/strict';
import {providerTransport} from '../dist/core/production-host.js';
import {target,modelsTarget} from '../dist/b1/client.js';
import {nativeHeaders} from '../dist/b1/native.js';
for(const protocol of ['gemini-native','anthropic-native','openai-compatible']){
 test('approved '+protocol+' binding and credential isolation',async()=>{
  const base='https://provider.example/v1/',model='approved-1',key='fixture';
  const p={base,model,config:5,protocol};
  const auth=protocol==='openai-compatible'?{Authorization:'Bearer '+key}:nativeHeaders(protocol,key);
  const models={snapshot:()=>({...p,key}),isApproved:()=>true};
  const sent=[];
  let live=true;
  const send=providerTransport(models,p,()=>live,async(u,r)=>{sent.push(r);return new Response()});
  const req={method:'POST',signal:AbortSignal.timeout(2000),headers:{...auth,Cookie:'never'},body:Buffer.from(JSON.stringify(protocol==='gemini-native'?{contents:[]}:{model}))};
  const url=target(base,protocol,model,false);
  await send(url,req);
  assert.equal(sent[0].headers.Cookie,undefined);
  for(const [k,v] of Object.entries(auth))assert.equal(new Headers(sent[0].headers).get(k),v);
  await assert.rejects(send(new URL('/wrong',base),req));
  await assert.rejects(send(url,{...req,headers:{}}));
  await send(modelsTarget(base,protocol),{...req,method:'GET',body:undefined});
  live=false;
  await assert.rejects(send(url,req));
  assert.equal(sent.length,2);
 });
}

import {addressApproval} from '../dist/core/address-approval.js';
import {mkdtempSync,writeFileSync,chmodSync,renameSync} from 'node:fs';
import {readNativeStream} from '../dist/b1/native.js';
import {authorizedBodies} from '../dist/upstream.js';
test('offline settings proof requires exact public destinations and current evidence',async()=>{
 const dir=mkdtempSync('/tmp/dns-'),file=dir+'/address.json',base=new URL('https://provider.example/v1/');
 const approve=addressApproval(dir,()=>500000),signal=AbortSignal.timeout(1000);
 const save=(addresses,observed=500000)=>{writeFileSync(file+'.new',JSON.stringify({base:base.href,addresses,observed}),{mode:0o400});renameSync(file+'.new',file)};
 await assert.rejects(approve(base,signal));
 for(const ip of ['169.254.169.254','10.1.0.1','127.0.0.1','::1','192.168.0.1','bad']){
   save(['1.1.1.1',ip]);await assert.rejects(approve(base,signal));
 }
 save(['1.1.1.1'],1);await assert.rejects(approve(base,signal));
 save(['1.1.1.1']);await approve(base,signal);
 await assert.rejects(approve(new URL('/v2/',base),signal));
 chmodSync(file,0o640);await assert.rejects(approve(base,signal));
});
test('native stream checks authorization before each frame and drains to EOF',async()=>{
 for(const invalidate of [false,true]){
  const response=new Response('data: {}\n\ndata: {}\n\n');
  let live=true,frames=0,terminal=0;
  authorizedBodies.set(response,{check(){if(!live)throw Error('revoked')},protocolDone(){terminal++}});
  const run=readNativeStream(response,AbortSignal.timeout(1000),()=>{frames++;live=!invalidate},()=>frames===2,true);
  if(invalidate){await assert.rejects(run,/revoked/);assert.equal(frames,1);assert.equal(terminal,0)}
  else{await run;assert.equal(terminal,1)}
 }
});
