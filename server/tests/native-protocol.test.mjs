import assert from 'node:assert/strict';
import {test} from 'node:test';
import {callModel, target, modelsTarget, listModels} from '../dist/b1/client.js';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

for(const protocol of ['gemini-native','anthropic-native']){
  test(protocol+' sends native messages, authenticates, filters thinking and reads SSE and model IDs',async()=>{
    const gemini=protocol==='gemini-native';
    const base='https://fixture.invalid/custom/';
    const model=gemini?'models/example':'example';
    const key='fixture-private-key';
    const seen=[];
    const text='雪 hello';
    const frames=gemini?
      [{candidates:[{content:{parts:[{thought:true,text:'hidden'},{text}]}}]},
        {candidates:[{finishReason:'STOP'}],usageMetadata:{promptTokenCount:4,candidatesTokenCount:2,totalTokenCount:6}}]:
      [{type:'message_start',message:{usage:{input_tokens:4}}},
        {type:'content_block_delta',delta:{type:'thinking_delta',thinking:'hidden'}},
        {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
        {type:'content_block_delta',index:0,delta:{type:'text_delta',text}},
        {type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:2}},{type:'message_stop'}];
    const transport=async(url,request)=>{
      seen.push({url,request});
      if(request.method==='GET')return Response.json(gemini?{models:[{name:'models/example'}]}:{data:[{id:'example'}]});
      const stream=url.searchParams.has('alt')||JSON.parse(Buffer.from(request.body)).stream;
      if(stream)return new Response(new ReadableStream({start(controller){
        for(const byte of Buffer.from(frames.map(value=>'data: '+JSON.stringify(value)+'\r\n\r\n').join('')))controller.enqueue(Uint8Array.of(byte));
        controller.close();
      }}),{headers:{'Content-Type':'text/event-stream'}});
      return Response.json(gemini?{candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'hidden'},{text}]}}]}:
        {stop_reason:'end_turn',content:[{type:'thinking',thinking:'hidden'},{type:'text',text}]});
    };
    const messages=[{role:'system',content:'Reply in character.'},{role:'user',content:'你好'},{role:'assistant',content:'Hi'},{role:'user',content:'继续'}];
    const options={model,key,protocol,transport,signal:new AbortController().signal,messages,
      parameters:{temperature:0,max_tokens:32},onHeaders(){},onProgress(){}};
    assert.equal(await callModel({...options,url:target(base,protocol,model,false),stream:false}),text);
    let usage;
    assert.equal(await callModel({...options,url:target(base,protocol,model,true),stream:true,onUsage(value){usage=value;}}),text);
    assert.deepEqual(usage,{input:4,output:2,total:gemini?6:undefined});
    assert.deepEqual(await listModels(base,key,options.signal,transport,undefined,protocol),['example']);
    assert.equal(seen[2].url.href,modelsTarget(base,protocol).href);
    const first=seen[0];
    assert.equal(first.request.headers[gemini?'x-goog-api-key':'x-api-key'],key);
    assert.equal(first.url.pathname,gemini?'/custom/v1beta/models/example:generateContent':'/custom/v1/messages');
    const body=JSON.parse(Buffer.from(first.request.body));
    assert.equal(gemini?body.systemInstruction.parts[0].text:body.system,'Reply in character.');
    assert.equal(gemini?body.generationConfig.temperature:body.temperature,0);
    assert.equal(gemini?body.contents[1].role:body.messages[1].role,gemini?'model':'assistant');
    assert.equal(target(first.url.href,protocol,model,false).href,first.url.href);
    await assert.rejects(callModel({...options,url:first.url,stream:false,transport:async()=>Response.json(
      {error:{message:'bad '+key}},{status:401})}),error=>error.code==='upstream_authentication_failed'&&!error.upstreamMessage.includes(key));
  });
}

test('SQLite holds all protocols and protocol changes require explicit credentials',()=>{
  const repo=new ConfigRepository(':memory:');
  try{
    const base='https://fixture.invalid/v1/';
    repo.approve(base,0);
    const ids=[];
    for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
      const input={base,protocol,label:protocol,model:'example',key:'fixture-key',parameters:{}};
      const id=repo.save(input,repo.read().revision);
      repo.activate(id,repo.read().revision);
      ids.push(id);
      assert.equal(repo.snapshot().protocol,protocol);
      assert.doesNotMatch(JSON.stringify(repo.read()),/fixture-key/);
    }
    const snapshot=repo.snapshot();
    repo.activate(ids[0],repo.read().revision);
    assert.equal(snapshot.protocol,'anthropic-native');
    assert.equal(repo.snapshot().protocol,'openai-compatible');
    assert.throws(()=>repo.save({base,protocol:'anthropic-native',label:'changed',model:'example',parameters:{}},
      repo.read().revision,ids[0]),{code:'new_key_required'});
  }finally{repo.close();}
});

test('core switches actual outbound formats through all configured protocols',async t=>{
  const port=18934,origin='http://127.0.0.1:'+port;
  const bootstrap='synthetic_protocol_session_123456789';
  const repo=new ConfigRepository(':memory:');
  const modes=['openai-compatible','gemini-native','anthropic-native'];
  const ids=modes.map((protocol,index)=>{
    const base='https://fixture.invalid/p'+index+'/v1/';
    repo.approve(base,repo.read().revision);
    return repo.save({base,protocol,label:protocol,model:'fixture-model',key:'fixture-key-'+index,parameters:{}},repo.read().revision);
  });
  const seen=[];
  let switchedDuringGemini=false;
  const app=createCore({port,bootstrap,repository:repo,transport:async(url,request)=>{
    if(url.hostname==='api.open-meteo.com')return Response.json({
      timezone:'Asia/Hong_Kong',current:{time:'2035-05-04T12:15',temperature_2m:22,weather_code:61}
    });
    seen.push({path:url.pathname,headers:request.headers,body:JSON.parse(Buffer.from(request.body))});
    const content='{"reply":"works"}';
    if(url.pathname.endsWith(':generateContent')){
      repo.activate(ids[2],repo.read().revision);
      switchedDuringGemini=true;
      return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:content}]}}]});
    }
    if(url.pathname.endsWith('/messages'))return Response.json({stop_reason:'end_turn',content:[{type:'text',text:content}]});
    return Response.json({choices:[{message:{content}}]});
  }});
  t.after(()=>app.close());
  await app.listen({host:'127.0.0.1',port});
  const headers={origin,'Content-Type':'application/json'};
  const session=await fetch(origin+'/api/v1/b2/session',{method:'POST',headers:{origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.status,200);
  headers.cookie=session.headers.get('set-cookie').split(';')[0];
  headers['x-snow-csrf']=(await session.json()).csrf;
  const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const localTimeSample=()=>{
    const now=new Date(),offset=-now.getTimezoneOffset(),shifted=new Date(now.getTime()+offset*60_000),iso=shifted.toISOString();
    return {localDate:iso.slice(0,10),localTime:iso.slice(11,16),
      weekday:['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][shifted.getUTCDay()],
      timeZone,utcOffsetMinutes:offset,capturedAt:now.toISOString()};
  };
  for(const i of [0,1,2,0]){
    if(repo.read().activeId!==ids[i])repo.activate(ids[i],repo.read().revision);
    const response=await fetch(origin+'/api/v1/b2/private-chat',{method:'POST',headers,body:JSON.stringify({
      turnId:randomUUID(),attemptId:randomUUID(),stream:false,
      context:{weather:{enabled:true,location:{latitude:22.32,longitude:114.17}},time:localTimeSample()},
      input:{current:{text:'你好'},history:[]}
    })});
    const result=await response.json();
    assert.equal(response.status,200,JSON.stringify(result));
    assert.equal(result.protocol,modes[i]);
    const outbound=seen.at(-1);
    assert.ok(outbound.path.startsWith('/p'+i+'/v1/'));
    assert.equal(outbound.headers[['Authorization','x-goog-api-key','x-api-key'][i]],(i===0?'Bearer ':'')+'fixture-key-'+i);
    assert.ok(outbound.body[['messages','contents','messages'][i]]);
    assert.match(JSON.stringify(outbound.body),/User weather context.*Light rain/);
    assert.match(JSON.stringify(outbound.body),/\[User Local Time Context\]/);
    assert.match(JSON.stringify(outbound.body),/Current weekday: (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)/);
  }
  assert.equal(switchedDuringGemini,true);
  assert.equal(seen.length,4);
});

test('schema v1 upgrades while retaining the existing active OpenAI configuration',()=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-d21-'));
  const file=join(folder,'config.sqlite3');
  try{
    const db=new DatabaseSync(file);
    try{
      const src=readFileSync(new URL('../src/b2/repository.ts',import.meta.url),'utf8');
      db.exec(/const v1=`([\s\S]+?)`;/.exec(src)[1]);
      db.exec("INSERT INTO approved_llm_upstreams VALUES('https://fixture.invalid/v1/','time',NULL);"+
        "INSERT INTO language_model_configs VALUES('old','Old','https://fixture.invalid/v1/','fixture-key','openai-compatible','model','{}','time','time','time');"+
        "UPDATE language_model_state SET active_config_id='old',revision=7;");
    }finally{db.close();}
    const repo=new ConfigRepository(file);
    try{
      const current=repo.snapshot();
      assert.equal(current.id,'old');
      assert.equal(current.revision,7);
      assert.equal(current.key,'fixture-key');
      assert.equal(current.protocol,'openai-compatible');
    }finally{repo.close();}
  }finally{rmSync(file,{force:true});}
});
test('native tool continuations preserve provider blocks and exclude thinking from visible output',async()=>{
  for(const protocol of ['gemini-native','anthropic-native']){
    const gemini=protocol==='gemini-native';
    const block=gemini?{functionCall:{id:'call1',name:'lookup',args:{name:'雪'}},thoughtSignature:'opaque-signature'}:
      {type:'tool_use',id:'call1',name:'lookup',input:{name:'雪'}};
    const first=gemini?{candidates:[{finishReason:'STOP',content:{parts:[block]}}]}:
      {stop_reason:'tool_use',content:[{type:'thinking',thinking:'hidden',signature:'opaque-signature'},block]};
    const options={protocol,url:target('https://fixture.invalid',protocol,'example',false),model:'example',
      key:'fixture-key',stream:false,signal:new AbortController().signal,onHeaders(){},onProgress(){},
      messages:[{role:'user',content:'Please look it up.'}],nativeFeatures:{
        tools:[{name:'lookup',description:'Look up a name.',inputSchema:{type:'object'}}],
        images:[{messageIndex:0,mimeType:'image/png',base64:'AQID'}]
      }};
    let assistant;
    assert.equal(await callModel({...options,transport:async()=>Response.json(first),onToolTurn(parts){assistant=parts;}}),'');
    assert.match(JSON.stringify(assistant),/opaque-signature/);
    await callModel({...options,nativeFeatures:{...options.nativeFeatures,responseSchema:{type:'object'},
      continuation:{assistant,results:[{id:'call1',name:'lookup',value:{found:true}}]}},transport:async(_url,request)=>{
      const payload=JSON.parse(Buffer.from(request.body));
      assert.match(JSON.stringify(payload),/opaque-signature/);
      assert.match(JSON.stringify(payload),gemini?/functionResponse/:/tool_result/);
      assert.match(JSON.stringify(payload),gemini?/inlineData/:/"type":"image"/);
      assert.match(JSON.stringify(payload),gemini?/responseJsonSchema/:/output_config/);
      return Response.json(gemini?{candidates:[{finishReason:'STOP',content:{parts:[{text:'{}'}]}}]}:
        {stop_reason:'end_turn',content:[{type:'text',text:'{}'}]});
    }});
  }
});
