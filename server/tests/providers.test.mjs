import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EndpointPolicy} from '../dist/upstream.js';
import {callModel, endpoint, listModels} from '../dist/b1/client.js';
import {parseOpenAIStream} from '../dist/b1/openai-stream.js';

function segmented(source) {
  return new Response(new ReadableStream({
    start(controller) {
      for(const byte of Buffer.from(source)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    }
  }),{headers:{'Content-Type':'text/event-stream'}});
}

const streamBody=': heartbeat\r\ndata: {"choices":[{"delta":{"content":"雪🌨️"}}]}\r\n\r\n'+
  'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3,"total_tokens":15}}\n\n'+
  'data: [DONE]\n\n';
const signal=()=>new AbortController().signal;

test('official-compatible SSE parser handles byte splits, CRLF, usage and truncation',async()=>{
  assert.deepEqual(await Array.fromAsync(parseOpenAIStream(segmented(streamBody),signal())),
    [{delta:'雪🌨️'},{usage:{input:12,output:3,total:15}},{done:true}]);
  await assert.rejects(Array.fromAsync(parseOpenAIStream(segmented('data: {"choices":[]}\n\n'),signal())), {code:'provider_stream_incomplete'});
  await assert.rejects(Array.fromAsync(parseOpenAIStream(segmented('data: {"error":{"message":"private"}}\n\n'),signal())), {code:'invalid_provider_stream'});
});

test('direct model client maps zero values, preserves the target and reports supplier usage',async()=>{
  const seen=[], totals=[];
  const base='https://provider.example/custom/';
  const transport=async(url,request)=>{
    seen.push({url:url.href,request});
    if(request.method==='GET')return Response.json({data:[{id:'synthetic-model'},{id:'fixture-key'}]});
    return JSON.parse(Buffer.from(request.body).toString()).stream?segmented(streamBody):
      Response.json({choices:[{message:{content:'测试回应'}}],usage:{total_tokens:9}});
  };
  const options={url:endpoint(base),key:'fixture-key',model:'synthetic-model',stream:false,signal:signal(),transport,
    messages:[{role:'user',content:'雪'}],parameters:{temperature:0,max_tokens:25},onProgress(){},onHeaders(){},
    onUsage(value){totals.push(value);}};
  assert.equal(await callModel(options),'测试回应');
  assert.equal(seen[0].url,base+'chat/completions');
  assert.equal(seen[0].request.headers.Authorization,'Bearer fixture-key');
  assert.deepEqual(JSON.parse(Buffer.from(seen[0].request.body).toString()),{
    model:'synthetic-model',messages:options.messages,temperature:0,max_tokens:25,stream:false
  });
  assert.equal(await callModel({...options,stream:true}),'雪🌨️');
  assert.deepEqual(totals,[{input:undefined,output:undefined,total:9},{input:12,output:3,total:15}]);
  assert.deepEqual(await listModels(base,'fixture-key',signal(),transport),['synthetic-model']);
  assert.equal(seen[2].url,base+'models');
  let attempts=0;
  await assert.rejects(callModel({...options,transport:async()=>{
    attempts++;
    return new Response(null,{status:302,headers:{location:'http://127.0.0.1'}});
  }}),{code:'provider_redirect'});
  assert.equal(attempts,1);
});

test('DNS checks every address and rejects mixed public and private resolutions',async()=>{
  const restricted=new EndpointPolicy(async()=>[{address:'8.8.8.8'},{address:'169.254.169.254'}]);
  const url=endpoint('https://provider.example/v1');
  await assert.rejects(restricted.connect(url,signal()),{code:'endpoint_forbidden'});
  const publicOnly=new EndpointPolicy(async()=>[{address:'8.8.8.8'}]);
  assert.equal((await publicOnly.connect(url,signal())).address,'8.8.8.8');
});
