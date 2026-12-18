import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EndpointPolicy} from '../server/dist/upstream.js';
import {foreground} from '../server/dist/core/foreground.js';
import {listen} from './foreground.mjs';

test('Settings can switch hosts and each dial rejects private or mixed DNS answers',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sp-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const hosts=[];
  let ips=['8.8.8.8'];
  const policy=new EndpointPolicy(async host=>{
    hosts.push(host);
    return ips.map(address=>({address}));
  });
  const server=listen(dir,policy);
  t.after(()=>server.close());
  const {approveAddress,transport}=foreground(dir);
  const signal=AbortSignal.timeout(5000);
  for(const host of ['a.example','b.example'])await approveAddress(new URL('https://'+host+'/v1'),signal);
  assert.deepEqual(hosts,['a.example','b.example']);
  for(const base of ['http://a.example','https://user@a.example','https://a.example:444','https://127.0.0.1']){
    await assert.rejects(approveAddress(new URL(base),signal));
  }
  for(const ip of ['127.0.0.1','169.254.169.254','10.0.0.1','172.18.0.1','192.168.0.1','100.64.1.1','0.0.0.0']){
    ips=['8.8.8.8',ip];
    await assert.rejects(transport(new URL('https://b.example/v1/models'),{method:'GET',headers:{},signal}),e=>e.code==='endpoint_forbidden');
  }
});

import {readFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {connect} from 'node:net';
import {callModel,target,listModels} from '../server/dist/b1/client.js';
test('Foreground TLS verifies names, refuses redirects, lists models and streams three protocols',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sp-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const key='synthetic-token';
  const text='你好';
  const upstream=createServer({key:readFileSync('/tmp/a.key'),cert:readFileSync('/tmp/a.crt')},(req,res)=>{
    if(req.url==='/redirect')return res.writeHead(302,{location:'https://localhost/'}).end();
    const gemini=req.headers['x-goog-api-key']===key;
    const anthropic=req.headers['x-api-key']===key;
    assert.ok(gemini||anthropic||req.headers.authorization==='Bearer '+key);
    req.resume();
    if(req.method==='GET')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(gemini?{models:[{name:'models/example'}]}:{data:[{id:'example'}]}));
    const frames=gemini?[{candidates:[{content:{parts:[{text}]}}]},{candidates:[{finishReason:'STOP'}]}]:
      anthropic?[{type:'message_start',message:{usage:{input_tokens:4}}},{type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text}},{type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:2}},{type:'message_stop'}]:
      [{choices:[{delta:{content:text}}]},{choices:[{delta:{},finish_reason:'stop'}]}];
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const frame of frames)res.write('data: '+JSON.stringify(frame)+'\n\n');
    res.end(gemini||anthropic?'':'data: [DONE]\n\n');
  });
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  t.after(()=>upstream.close());
  const relay=listen(dir,new EndpointPolicy(async()=>[{address:'8.8.4.4'}]),opts=>{
    assert.deepEqual(opts,{host:'8.8.4.4',port:443,family:4});
    return connect(upstream.address().port,'127.0.0.1');
  });
  t.after(()=>relay.close());
  const {transport}=foreground(dir),signal=AbortSignal.timeout(8000);
  const base='https://api.example/';
  const input={method:'GET',headers:{},signal};
  await assert.rejects(transport(new URL('https://wrong.example/'),input),e=>e.code==='provider_unreachable');
  await assert.rejects(transport(new URL(base+'redirect'),input),e=>e.code==='provider_redirect');
  for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
    assert.deepEqual(await listModels(base,key,signal,transport,undefined,protocol),['example']);
    const model='example';
    const reply=await callModel({model,key,protocol,transport,signal,messages:[{role:'user',content:'你好'}],
      parameters:{temperature:0,max_tokens:32},onHeaders(){},onProgress(){},url:target(base,protocol,model,true),stream:true});
    assert.equal(reply,text);
  }
});
