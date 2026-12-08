import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {buildGateway} from '../dist/app.js';
import {CredentialStore, EndpointPolicy} from '../dist/upstream.js';
import {ElevenLabsProvider, OpenAICompatibleProvider, parseOpenAIStream} from '../dist/providers.js';
import {ModelRegistry} from '../dist/registry.js';

const origin='http://127.0.0.1:8766';
const bootstrap='synthetic_provider_probe_header_12345';
const sentinel='private-synthetic-credential';
const endpoint='https://provider.example/v1';
const profile={id:'real',kind:'text',provider:'openai-compatible',api:endpoint,credentialRef:'TEST',model:'synthetic-model',
  capabilities:['text','stream','models'], parameters:['temperature'],streamUsage:true};
const credentials=new CredentialStore({TEST:sentinel});
const registry=new ModelRegistry({profiles:[profile],defaults:{text:'real'}});
const textProfile=registry.profile('real');
const upstream=new EndpointPolicy([endpoint]);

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

test('OpenAI-compatible HTTP contract maps parameters and rejects redirect without following',async()=>{
  const seen=[];
  const adapter=new OpenAICompatibleProvider(upstream,credentials,async(url,input)=>{
    seen.push({url:url.href, input});
    if(url.pathname.endsWith('/models'))return Response.json({data:[{id:'synthetic-model'}]});
    if(url.pathname.endsWith('/images/generations'))return Response.json({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN5sAAAAASUVORK5CYII='}]});
    return JSON.parse(Buffer.from(input.body).toString()).stream
      ? segmented(streamBody)
      : Response.json({choices:[{message:{content:'测试回应'}}],usage:{total_tokens:9}});
  });
  const input={profile:textProfile,scene:'desktop-note',operation:'text',signal:signal(),messages:[{role:'user',content:'雪'}],
    parameters:{temperature:0,max_tokens:25}};
  assert.equal((await adapter.call(input)).text,'测试回应');
  assert.equal(seen[0].url,endpoint+'/chat/completions');
  assert.equal(seen[0].input.headers.Authorization,'Bearer '+sentinel);
  assert.deepEqual(JSON.parse(Buffer.from(seen[0].input.body).toString()),{
    model:'synthetic-model',messages:input.messages,temperature:0,max_tokens:25
  });
  assert.deepEqual((await Array.fromAsync(adapter.stream({...input,operation:'stream'}))).at(-1),{done:true});
  assert.deepEqual(JSON.parse(Buffer.from(seen[1].input.body).toString()).stream_options,{include_usage:true});
  assert.deepEqual((await adapter.call({...input,operation:'models'})).models,['synthetic-model']);
  assert.equal((await adapter.call({...input,operation:'image',text:'blue circle'})).media.mime,'image/png');
  const blocked=new OpenAICompatibleProvider(upstream,credentials,async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1'}}));
  await assert.rejects(blocked.call(input),{code:'provider_redirect'});
});

test('ElevenLabs contract uses independent Scribe and synthesis operations',async()=>{
  const seen=[];
  const adapter=new ElevenLabsProvider(upstream,credentials,async(url,input)=>{
    seen.push({url, input});
    if(url.pathname.endsWith('/models'))return Response.json([{model_id:'voice-model'}]);
    if(url.pathname.endsWith('/speech-to-text'))return Response.json({text:'合成转写'});
    return new Response(Uint8Array.of(0xff,0xfb,0x90,0x64),{headers:{'Content-Type':'audio/mpeg'}});
  });
  const voice={...textProfile,model:'scribe_v1'};
  const input={profile:voice,scene:'voice-transcription',operation:'stt',signal:signal(),audio:Buffer.from([1,2,3]),mime:'audio/webm'};
  assert.equal((await adapter.call(input)).text,'合成转写');
  assert.equal(seen[0].input.headers['xi-api-key'],sentinel);
  assert.match(seen[0].input.headers['Content-Type'],/^multipart\/form-data; boundary=/);
  const multipart=Buffer.from(seen[0].input.body).toString('utf8');
  assert.match(multipart,/name="file"; filename="recording.webm"/);
  assert.match(multipart,/name="model_id"[\s\S]*scribe_v1/);
  const tts=await adapter.call({...input,profile:{...voice,model:'voice-model'},operation:'tts',voiceId:'character-voice',text:'雪'});
  assert.equal(tts.media.mime,'audio/mpeg');
  assert.equal(seen[1].url.pathname,'/v1/text-to-speech/character-voice');
  assert.equal(seen[1].url.searchParams.get('output_format'),'mp3_44100_128');
  assert.deepEqual((await adapter.call({...input,operation:'models'})).models,['voice-model']);
});

test('explicit authorization, credential privacy, and upstream validation precede calls',async t=>{
  let calls=0;
  const adapter=new OpenAICompatibleProvider(upstream,credentials,async()=>{
    calls++;
    return Response.json({choices:[{message:{content:'OK'}}],usage:{prompt_tokens:12,completion_tokens:1,total_tokens:13}});
  });
  const app=buildGateway({origin,bootstrap,allowReal:true,modelConfig:registry.config,providers:{'openai-compatible':adapter}});
  t.after(()=>app.close());
  const auth=await app.inject({method:'POST',url:'/api/v1/ai/session',headers:{host:new URL(origin).host,origin,authorization:'Bearer '+bootstrap}});
  const headers={host:new URL(origin).host,origin,cookie:auth.headers['set-cookie'].split(';')[0],'x-snow-csrf':auth.json().csrf};
  const probe=authorizeReal=>app.inject({method:'POST',url:'/api/v1/ai/text',headers,payload:{
    scene:'model-test',turnId:randomUUID(),authorizeReal,
    selection:{id:'active',legacyProfileId:'real',model:textProfile.model},
    input:{current:{text:'Respond with OK.'},history:[]}
  }});
  assert.equal((await probe(false)).json().error.code,'real_request_not_authorized');
  assert.equal(calls,0);
  const result=await probe(true);
  assert.equal(result.statusCode,200);
  assert.equal(calls,1);
  const info=await app.inject({method:'GET',url:'/api/v1/ai/requests/'+result.json().requestId,headers});
  assert.equal(info.json().usageSource,'supplier');
  assert.deepEqual(info.json().supplierUsage,{input:12,output:1,total:13});
  for(const sensitive of [sentinel,bootstrap,endpoint,'Respond with OK'])assert.ok(!info.body.includes(sensitive));
  for(const url of ['http://provider.example/v1','https://127.0.0.1/v1','https://[::1]/v1','https://user@provider.example/v1',
    'https://provider.example:999/v1','https://provider.example/v1?secret=x','https://evil.example/v1','https://provider.example/v2']){
    assert.throws(()=>adapter.validate({...textProfile,api:url}),{code:'endpoint_forbidden'});
  }
  assert.throws(()=>adapter.validate({...textProfile,credentialRef:'UNKNOWN'}),{code:'credential_missing'});
});

test('DNS results are checked before connection and a mixed public/private answer is rejected',async()=>{
  const restricted=new EndpointPolicy([endpoint],async()=>[{address:'8.8.8.8'},{address:'169.254.169.254'}]);
  await assert.rejects(restricted.connect(restricted.check(endpoint),signal()),{code:'endpoint_forbidden'});
  const publicOnly=new EndpointPolicy([endpoint],async()=>[{address:'8.8.8.8'}]);
  assert.equal((await publicOnly.connect(publicOnly.check(endpoint),signal())).address,'8.8.8.8');
});
