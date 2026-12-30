import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

test('voice configuration and native STT/TTS use independent snapshots, credentials and validation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'snow-phone-voice-'));
  const file=join(dir,'synthetic.sqlite3'),repo=new ConfigRepository(file);
  repo.enableBill(id=>['speaker','other-role'].includes(id)?'Synthetic':undefined);
  const port=8765,origin='http://127.0.0.1:'+port,prefix='/api/v1/b2/voice';
  const bootstrap='synthetic_voice_session_1234567890';
  const seen=[];
  let rejection;
  let groupDenied=false,status=200,replyType='audio/mpeg',switchTo;
  const app=createCore({port,bootstrap,repository:repo,approveAddress:async()=>{},transport:async(url,request)=>{
    seen.push({url,request});
    if(rejection)return new Response(rejection,{status:400});
    if(request.method==='GET'&&url.pathname.endsWith('/voices'))return Response.json({voices:[{voice_id:'voice-catalog',name:'Fixture voice'}]});
    if(request.method==='GET')return Response.json([{model_id:'voice-catalog-model',can_do_text_to_speech:true}]);
    if(groupDenied)return Response.json({error:{code:'forbidden',message:'合成令牌没有此分组权限 synthetic-stt-key'}},{status:403});
    if(status!==200)return Response.json({detail:{status:status===404?'voice_not_found':undefined,message:'synthetic-stt-key'}},{status});
    if(url.pathname.endsWith('/speech-to-text'))return Response.json({text:'合成录音'});
    if(url.pathname.endsWith('/audio/transcriptions'))return Response.json({text:'你好 Qwen'});
    if(switchTo){repo.voice.activate(switchTo,repo.voice.read().revision);switchTo=undefined;}
    return new Response(Uint8Array.of(255,251,144,100),{headers:{'Content-Type':replyType}});
  }});
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
  const common={host:'127.0.0.1:'+port,origin};
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{...common,authorization:'Bearer '+bootstrap}});
  const headers={...common,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf,'x-sp-bill-role':'speaker'};
  const invoke=(method,path,payload,override={})=>app.inject({method,url:prefix+path,headers:{...headers,...override},payload});
  const ok=async(method,path,body)=>{
    const response=await invoke(method,path,body);
    assert.equal(response.statusCode,200,response.body);return response.json();
  };
  const speak=extra=>({attemptId:randomUUID(),text:'你好',...extra});
  assert.equal((await invoke('POST','/tts',speak(),{cookie:''})).statusCode,401);
  assert.equal((await invoke('POST','/tts',speak(),{'x-snow-csrf':'bad'})).statusCode,403);
  assert.equal((await invoke('POST','/tts',speak())).json().error,'tts_not_configured');
  assert.equal(seen.length,0);
  const make=(capability,host,key,more={})=>({revision:repo.voice.read().revision,capability,base:'https://'+host+'.example.test/custom',
    key,label:capability,protocol:'elevenlabs-native',model:capability+'-model',...more});
  const a=await ok('POST','/settings',make('tts','speech','synthetic-tts-key',{voiceId:'default-voice',parameters:{stability:0}}));
  const b=await ok('POST','/settings',make('stt','scribe','synthetic-stt-key'));
  const c=await ok('POST','/settings',make('tts','next','synthetic-next-key'));
  for(const id of [a.id,b.id])await ok('POST','/settings/'+id+'/activate',{revision:repo.voice.read().revision});
  const before=repo.voice.read();
  assert.deepEqual(before.active,{tts:a.id,stt:b.id});
  assert.doesNotMatch(JSON.stringify(before),/synthetic-.*-key/);
  const changed=await invoke('PATCH','/settings/'+a.id,make('tts','next',undefined));
  assert.equal(changed.json().error,'new_key_required');
  const draft={revision:before.revision,id:a.id,base:'https://speech.example.test/custom',protocol:'elevenlabs-native',capability:'tts'};
  assert.deepEqual((await ok('POST','/catalog',{...draft,mode:'models'})).items,[{id:'voice-catalog-model',label:'voice-catalog-model'}]);
  assert.deepEqual((await ok('POST','/catalog',{...draft,mode:'voices'})).items,[{id:'voice-catalog',label:'Fixture voice'}]);
  assert.equal(seen.at(-1).url.href,'https://speech.example.test/custom/v2/voices');
  for(const [payload,reason,field] of [
    [{error:{code:'invalid_request_error',param:'voice_settings.stability',message:'SECRET'}},'invalid_request_error','stability'],
    [{detail:[{loc:['body','voice_settings','speed'],msg:'SECRET',input:'PRIVATE'}]},'validation_error','speed'],
    [{detail:{status:'quota_exceeded',message:'SECRET'}},'quota_exceeded'],
    [{error:{message:'当前分组下对于模型 SECRET 无可用渠道'}},'no_available_channel'],
    [{error:{code:'SECRET',param:'PRIVATE',message:'SECRET'}},'unclassified'],
    ['<html>SECRET</html>','unclassified']
  ]){
    rejection=typeof payload==='string'?payload:JSON.stringify(payload);
    const count=seen.length;
    const result=await invoke('POST','/tts',speak({text:'PRIVATE'}));
    assert.equal(result.statusCode,502);
    assert.equal(result.json().detail.upstreamStatus,400);
    assert.equal(result.json().detail.upstreamCode,reason);
    assert.equal(result.json().detail.upstreamParam,field);
    assert.equal(result.json().detail.operation,'tts');
    assert.equal(seen.length,count+1);
    assert.doesNotMatch(result.body,/SECRET|PRIVATE|synthetic-tts-key|default-voice/);
  }
  rejection=JSON.stringify({error:{code:'invalid_model_id',message:'SECRET'}});
  for(const mode of ['models','voices']){
    const response=await invoke('POST','/catalog',{...draft,mode});
    assert.equal(response.json().detail.operation,mode);
    assert.equal(response.json().error,'voice_model_invalid');
    assert.doesNotMatch(response.body,/SECRET/);
  }
  rejection=undefined;
  const explicit=speak({voiceId:'char-voice',voiceBase:'https://speech.example.test/custom/v1/'});
  const result=await ok('POST','/tts',explicit);
  assert.equal(result.mime,'audio/mpeg');
  assert.equal(result.detail.calls,1);
  assert.match(seen.at(-1).url.pathname,/char-voice$/);
  assert.deepEqual(JSON.parse(Buffer.from(seen.at(-1).request.body)),{text:'你好',model_id:'tts-model',voice_settings:{stability:0}});
  const diag=()=>repo.bill.list()[0].speech;
  const first=diag();
  assert.ok(first?.voice&&first.settings&&first.scope);
  await ok('POST','/tts',speak({...explicit,attemptId:randomUUID(),text:'PRIVATE English sample'}));
  assert.deepEqual(diag(),first);
  await ok('POST','/tts',speak());
  assert.notEqual(diag().voice,first.voice);
  assert.equal(diag().settings,first.settings);
  await invoke('POST','/tts',speak(),{'x-sp-bill-role':'other-role'});
  assert.notEqual(diag().scope,first.scope);
  for(const role of ['', 'not-a-role']){
    await invoke('POST','/tts',speak(),{'x-sp-bill-role':role});
    assert.equal(diag().scope,undefined);
  }
  await ok('PATCH','/settings/'+a.id,make('tts','speech',undefined,{voiceId:'default-voice',parameters:{stability:0.7}}));
  await ok('POST','/tts',speak());
  assert.notEqual(diag().settings,first.settings);
  await ok('PATCH','/settings/'+a.id,make('tts','speech',undefined,{voiceId:'default-voice',parameters:{stability:0}}));
  rejection=JSON.stringify({detail:{status:'missing_permissions',message:'PRIVATE synthetic-tts-key',param:'voice_id'}});
  await invoke('POST','/tts',speak());
  assert.equal(diag().code,'missing_permissions');
  assert.equal(diag().field,'voice_id');
  rejection=JSON.stringify({error:{code:'PRIVATE',param:'PRIVATE',message:'PRIVATE'}});
  await invoke('POST','/tts',speak());
  assert.equal(diag().code,'unclassified');
  assert.doesNotMatch(JSON.stringify(repo.bill.list()),/PRIVATE|synthetic-tts-key|char-voice|default-voice|speech\.example/);
  rejection=undefined;
  assert.equal((await invoke('POST','/tts',explicit)).json().error,'duplicate_attempt');
  assert.equal((await invoke('POST','/tts',speak({voiceId:'unbound'}))).json().error,'voice_id_binding_required');
  const audio={attemptId:randomUUID(),mime:'audio/webm',audio:Buffer.from([26,69,223,163,1,2]).toString('base64')};
  await ok('POST','/tts',speak());
  assert.match(seen.at(-1).url.pathname,/default-voice$/);
  assert.equal((await ok('POST','/stt',audio)).text,'合成录音');
  assert.equal(seen.at(-1).request.headers['xi-api-key'],'synthetic-stt-key');
  assert.match(Buffer.from(seen.at(-1).request.body).toString(),/scribe\.example|stt-model/);
  const local={revision:repo.voice.read().revision,capability:'stt',protocol:'openai-compatible-stt',
    base:'http://127.0.0.1:8000/v1/audio/transcriptions',label:'Local Qwen',model:'qwen3-asr-1.7b'};
  const beforeForbidden=seen.length;
  assert.equal((await invoke('POST','/settings',{...local,base:'http://127.0.0.1:8001/v1'})).json().error,'voice_local_endpoint_forbidden');
  assert.equal(seen.length,beforeForbidden);
  const saved=await ok('POST','/settings',local);
  assert.equal(saved.configs.find(row=>row.id===saved.id).hasKey,false);
  const clip={...audio,attemptId:randomUUID(),language:'ja'};
  const transcribed=await ok('POST','/stt/test',{...local,revision:saved.revision,id:saved.id,
    audio:clip,label:undefined});
  assert.equal(transcribed.text,'你好 Qwen');
  assert.equal(seen.at(-1).url.href,local.base);
  assert.equal(seen.at(-1).request.headers.Authorization,undefined);
  const multipart=Buffer.from(seen.at(-1).request.body).toString();
  assert.match(multipart,/name="model"\r\n\r\nqwen3-asr-1\.7b/);
  assert.match(multipart,/name="language"\r\n\r\nja/);
  await ok('POST','/settings/'+saved.id+'/activate',{revision:saved.revision});
  assert.deepEqual(repo.voice.read().active,{tts:a.id,stt:saved.id});
  assert.equal((await ok('POST','/stt',{...clip,attemptId:randomUUID()})).text,'你好 Qwen');
  await ok('POST','/settings/'+b.id+'/activate',{revision:repo.voice.read().revision});
  assert.equal((await invoke('POST','/stt',{...audio,attemptId:randomUUID(),audio:'AQIDBA=='})).statusCode,415);
  const checks={401:'voice_authentication_failed',403:'voice_permission_denied',404:'voice_id_invalid',429:'voice_rate_limited',502:'voice_upstream_failed'};
  for(const code of [401,403,404,429,502]){
    status=code;
    const response=await invoke('POST','/tts',speak());
    assert.equal(response.json().error,checks[code]);
    assert.equal(response.json().detail.upstreamStatus,code);
    assert.doesNotMatch(response.body,/synthetic-stt-key/);
  }
  groupDenied=true;
  const denied=await invoke('POST','/tts',speak());
  assert.equal(denied.json().error,'voice_token_group_denied');
  assert.equal(denied.json().detail.upstreamStatus,403);
  assert.doesNotMatch(denied.body,/synthetic-stt-key|合成令牌/);
  groupDenied=false;
  status=200;replyType='text/html';
  assert.equal((await invoke('POST','/tts',speak())).json().error,'voice_invalid_audio');
  replyType='audio/mpeg';
  switchTo=c.id;
  const beforeSwitch=repo.voice.read().revision;
  assert.equal((await ok('POST','/tts',speak())).revision,beforeSwitch);
  assert.equal(repo.voice.read().active.tts,c.id);
  assert.equal((await invoke('POST','/tts',speak())).json().error,'voice_id_required');
  assert.equal((await invoke('POST','/tts',speak({expectedRevision:before.revision}))).json().error,'voice_config_changed');
  const second=new ConfigRepository(file);
  try{assert.deepEqual(second.voice.read(),repo.voice.read());}finally{second.close();}
  await ok('DELETE','/settings/'+c.id,{revision:repo.voice.read().revision});
  assert.deepEqual(repo.voice.read().active,{tts:null,stt:b.id});
  assert.equal(repo.read().activeId,null);
});

test('voice timeout aborts the transport and does not retry',async t=>{
  const repo=new ConfigRepository(':memory:');
  const id=repo.voice.save({revision:0,capability:'tts',base:'https://speech.example.test/v1/',key:'synthetic-key',
    label:'TTS',model:'fixture',protocol:'elevenlabs-native',voiceId:'fixture-voice',parameters:{}});
  repo.voice.activate(id,1);
  const bootstrap='voice_timeout_session_fixture_12345',origin='http://127.0.0.1:8765';
  let calls=0,aborted=false;
  let stallBody=false;
  const app=createCore({port:8765,bootstrap,repository:repo,voiceTimeout:30,transport:async(_url,{signal})=>{
    calls++;
    if(stallBody)return new Response(new ReadableStream(),{headers:{'Content-Type':'audio/mpeg'}});
    return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>{
      aborted=true;reject(signal.reason);
    },{once:true}));
  }});
  t.after(()=>app.close());
  const host='127.0.0.1:8765';
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  const response=await app.inject({method:'POST',url:'/api/v1/b2/voice/tts',
    headers:{host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf},
    payload:{attemptId:randomUUID(),text:'测试超时'}});
  assert.equal(response.statusCode,504);
  assert.equal(response.json().error,'voice_upstream_timeout');
  assert.equal(response.json().detail.calls,1);
  assert.equal(calls,1);
  assert.equal(aborted,true);
  stallBody=true;
  const stalled=await app.inject({method:'POST',url:'/api/v1/b2/voice/tts',
    headers:{host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf},
    payload:{attemptId:randomUUID(),text:'测试音频接收超时'}});
  assert.equal(stalled.statusCode,504);
  assert.equal(stalled.json().error,'voice_upstream_body_timeout');
  assert.equal(stalled.json().detail.upstreamStatus,200);
  assert.equal(stalled.json().detail.calls,1);
  assert.equal(calls,2);
});
