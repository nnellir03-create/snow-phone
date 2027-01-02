import {request as httpRequest} from 'node:http';
import {createHmac,randomBytes} from 'node:crypto';
import {Readable} from 'node:stream';
import {z} from 'zod';
import {mediaBill,type TokenBill,type BillRound} from './token-bill.ts';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {fail,parse,ServiceError} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {abortable,EndpointPolicy,httpsTransport,readBody} from '../upstream.ts';
import type {Transport} from '../upstream.ts';
import {displayEndpoint,redact} from '../b1/client.ts';
import {voiceConfig,voiceId,voiceKind,voiceProtocol} from '../b2/voice-repository.ts';
import type {VoiceRepository} from '../b2/voice-repository.ts';

// Allow only stable codes and field names. Provider messages may echo speech or credentials.
const speechErrors:Record<string,string>={
  voice_not_found:'voice_id_invalid',invalid_voice_id:'voice_id_invalid',
  model_not_found:'voice_model_invalid',invalid_model_id:'voice_model_invalid',
  invalid_audio:'voice_invalid_audio',invalid_api_key:'voice_authentication_failed',
  quota_exceeded:'voice_quota_exceeded',insufficient_quota:'voice_quota_exceeded',
  insufficient_user_quota:'voice_quota_exceeded',no_available_channel:'voice_channel_unavailable',
  invalid_request_error:'voice_request_rejected',invalid_request:'voice_request_rejected',
  invalid_parameter:'voice_request_rejected',validation_error:'voice_request_rejected',
  invalid_voice_settings:'voice_request_rejected',invalid_stability:'voice_request_rejected',
  rate_limit_exceeded:'voice_rate_limited',too_many_concurrent_requests:'voice_rate_limited',
  text_too_long:'voice_text_too_long',voice_not_allowed:'voice_permission_denied',
  permission_denied:'voice_permission_denied',missing_permissions:'voice_permission_denied',
  insufficient_permissions:'voice_permission_denied',subscription_required:'voice_permission_denied',
  detected_unusual_activity:'voice_permission_denied',content_policy_violation:'voice_request_rejected'
};
const speechFields=new Set(['model','model_id','voice_id','text','voice_settings','stability',
  'similarity_boost','speed','style','use_speaker_boost','output_format','language_code','file']);
function speechRejection(raw:unknown){
  const data=z.record(z.string(),z.unknown()).catch({}).parse(raw);
  const record=(v:unknown)=>z.record(z.string(),z.unknown()).catch({}).parse(v);
  const error=record(data.error),detail=record(data.detail),issue=record(Array.isArray(data.detail)?data.detail[0]:null);
  const loc=Array.isArray(issue.loc)?issue.loc.at(-1):undefined;
  const upstreamParam=[error.param,detail.param,data.param,loc].flatMap(value=>{
    if(typeof value!=='string')return [];
    const field=value.replace(/^voice_settings\./,'');
    return speechFields.has(field)?[field]:[];
  }).at(0);
  const code=[detail.status,detail.code,error.code,data.code,error.type,data.type].find(
    (value):value is string=>typeof value==='string'&&Object.hasOwn(speechErrors,value));
  const message=[error.message,detail.message,data.message,data.detail,data.error].filter(v=>typeof v==='string').join(' ');
  const upstreamCode=code??(/无可用渠道|no available channel/i.test(message)?'no_available_channel':
    /额度不足|余额不足|insufficient (?:quota|balance)/i.test(message)?'insufficient_quota':
    upstreamParam||Array.isArray(data.detail)?'validation_error':'unclassified');
  return {upstreamCode,upstreamParam};
}

const prefix='/api/v1/b2/voice';
const revision=z.number().int().nonnegative();
const audioLimit=10*1024*1024;
const audioTypes={'audio/webm':'webm','audio/ogg':'ogg','audio/wav':'wav','audio/mpeg':'mp3','audio/mp4':'m4a'} as const;
const upload=z.strictObject({attemptId:z.uuid(),expectedRevision:revision.optional(),mime:z.enum(Object.keys(audioTypes) as (keyof typeof audioTypes)[]),
  audio:z.base64().max(Math.ceil(audioLimit/3)*4),language:z.enum(['zh','en','ja','ko']).optional()});
const speech=z.strictObject({attemptId:z.uuid(),text:z.string().trim().min(1).max(5000),voiceId:voiceId.optional(),
  voiceBase:z.string().max(512).optional(),expectedRevision:revision.optional()});
const draft=voiceConfig.pick({base:true,key:true,capability:true,protocol:true,revision:true}).extend({
  id:z.uuid().optional(),mode:z.enum(['models','voices'])});
const draftStt=draft.omit({mode:true}).extend({model:voiceConfig.shape.model,audio:upload});
const policy=new EndpointPolicy();

function canonical(value:string,protocol:z.infer<typeof voiceProtocol>,capability:z.infer<typeof voiceKind>){
  if(protocol==='openai-compatible-stt'){
    if(capability!=='stt')return fail(422,'invalid_request');
    if(/^https:\/\//i.test(value)){
      const base=policy.base(value);
      base.pathname=base.pathname.replace(/\/(?:audio\/transcriptions|models)\/$/,'/');
      if(base.pathname==='/')base.pathname='/v1/';
      return base;
    }
    if(!/^http:\/\/127\.0\.0\.1:8000\/v1(?:\/(?:audio\/transcriptions|models))?\/?$/.test(value)){
      return fail(422,'voice_local_endpoint_forbidden');
    }
    return new URL('http://127.0.0.1:8000/v1/');
  }
  const base=policy.base(value.replace(/\/(?:text-to-speech(?:\/[A-Za-z0-9_-]+)?|speech-to-text|models|voices)\/?$/,'/'));
  if(!/\/v\d+\/$/.test(base.pathname))base.pathname+='v1/';
  return base;
}

function matchesAudio(bytes:Buffer,mime:keyof typeof audioTypes){
  if(bytes.length<4)return false;
  if(mime==='audio/webm')return bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
  if(mime==='audio/ogg')return bytes.toString('ascii',0,4)==='OggS';
  if(mime==='audio/wav')return bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WAVE';
  if(mime==='audio/mp4')return bytes.toString('ascii',4,8)==='ftyp';
  return bytes.toString('ascii',0,3)==='ID3'||(bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0);
}

// No caller-specified destination or network fallback is allowed on this link.
const privateQwen:Transport=async(url,input)=>{
  const path=input.method==='GET'?'/v1/models':'/v1/audio/transcriptions';
  if(url.href!=='http://127.0.0.1:8000'+path)return fail(422,'voice_local_endpoint_forbidden');
  return new Promise<Response>((resolve,reject)=>{
    const req=httpRequest({socketPath:'/run/sp-qwen/asr.sock',path,agent:false,
      headers:input.headers,method:input.method,signal:input.signal},res=>{
      const status=res.statusCode??502;
      if(status>=300&&status<400||[204,205,304].includes(status)){
        res.destroy();
        reject(new ServiceError(502,'voice_invalid_upstream_reply'));
        return;
      }
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>,{status}));
    });
    req.on('error',()=>reject(new ServiceError(502,'voice_local_service_unavailable')));
    req.end(input.body);
  });
};

export function registerVoice(app:FastifyInstance,access:LocalAccess,repository:VoiceRepository,
  transport?:Transport,approveAddress?:(url:URL,signal:AbortSignal)=>Promise<unknown>,timeout?:number,remoteOnly=false,qwenLinked=false,bill?:TokenBill){
  const send=transport??httpsTransport(policy);
  // Compare only within this account runtime. Neither the salt nor request text goes into the bill.
  const salt=randomBytes(32);
  const tag=(parts:unknown[])=>createHmac('sha256',salt).update(JSON.stringify(parts)).digest('hex').slice(0,24);
  function endpoint(form:Pick<z.infer<typeof voiceConfig>,'base'|'protocol'|'capability'>){
    const base=canonical(form.base,form.protocol,form.capability);
    if(remoteOnly&&!qwenLinked&&base.protocol!=='https:')return fail(422,'voice_cloud_endpoint_required');
    return base;
  }
  const attempts=new Map<string,number>();
  let inFlight=0;
  const id=(req:FastifyRequest)=>parse(z.object({id:z.uuid()}),req.params).id;
  const available=(expected:number)=>{
    if(repository.read().revision!==expected)return fail(409,'voice_config_changed');
  };
  function validate(base:URL,signal:AbortSignal){
    return approveAddress?approveAddress(base,signal):policy.connect(base,signal);
  }

  app.get(prefix+'/settings',async req=>{access.authorize(req);return repository.read();});
  async function save(req:FastifyRequest,edit?:string){
    access.authorize(req);
    const form=parse(voiceConfig,req.body),base=endpoint(form);
    available(form.revision);
    repository.draftKey(base.href,form.key,edit,form.protocol);
    const signal=AbortSignal.timeout(8000);
    try{
      if(base.protocol==='https:')await abortable(validate(base,signal),signal);}
    catch(error){if(error instanceof ServiceError)throw error;return fail(422,'endpoint_dns_failed');}
    const saved=repository.save({...form,base:base.href},edit);
    return {...repository.read(),id:saved};
  }
  app.post(prefix+'/settings',async req=>save(req));
  app.patch(prefix+'/settings/:id',async req=>save(req,id(req)));
  app.delete(prefix+'/settings/:id',async req=>{
    access.authorize(req);repository.remove(id(req),parse(z.strictObject({revision}),req.body).revision);
    return repository.read();
  });
  app.post(prefix+'/settings/:id/activate',async req=>{
    access.authorize(req);repository.activate(id(req),parse(z.strictObject({revision}),req.body).revision);
    return repository.read();
  });

  async function request(req:FastifyRequest,reply:FastifyReply,options:{
    url:URL; key:string; model?:string; bytes?:Uint8Array; contentType?:string; attempt?:string; synthesis?:boolean;
    protocol?:z.infer<typeof voiceProtocol>;catalog?:'models'|'voices';
    round?:BillRound;
    consume:(result:Response,signal:AbortSignal)=>Promise<object>;
  }){
    if(inFlight>=4)return fail(429,'voice_busy');
    const {attempt,url,key,model,bytes,contentType}=options,now=Date.now();
    const compatible=options.protocol==='openai-compatible-stt';
    for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
    if(attempt&&attempts.has(attempt))return fail(409,'duplicate_attempt');
    if(attempt&&attempts.size>=2048)return fail(429,'too_many_attempts');
    if(attempt)attempts.set(attempt,now+3600000);
    inFlight++;
    let upstreamStatus:number|undefined,calls=0;
    const timeoutMs=timeout??(options.synthesis?60000:45000);
    const pending=new AbortController(),timer=setTimeout(()=>{
      pending.abort(new ServiceError(504,upstreamStatus===undefined?'voice_upstream_timeout':'voice_upstream_body_timeout'));
    },timeoutMs);
    const disconnect=()=>{if(!reply.raw.writableEnded)pending.abort(new ServiceError(409,'request_cancelled'));};
    reply.raw.once('close',disconnect);
    if(reply.raw.destroyed)disconnect();
    const started=performance.now();
    let rejection:ReturnType<typeof speechRejection>|undefined;
    const operation=options.catalog??(options.synthesis?'tts':'stt');
    const target=options.synthesis?displayEndpoint(new URL('./',url),key)+'[voice]':displayEndpoint(url,key);
    const detail=()=>({requestId:req.id,operation,...rejection,target,protocol:options.protocol??'elevenlabs-native',
      model:model?redact(model,key):undefined,method:bytes?'POST':'GET',upstreamStatus,
      durationMs:Math.round(performance.now()-started),timeoutMs,calls});
    try{
      pending.signal.throwIfAborted();
      const headers:Record<string,string>=compatible?(key?{Authorization:'Bearer '+key}:{}):{'xi-api-key':key};
      if(contentType&&bytes){headers['Content-Type']=contentType;headers['Content-Length']=String(bytes.length);}
      calls++;
      const init:Parameters<Transport>[1]={method:bytes?'POST':'GET',headers,body:bytes,signal:pending.signal};
      const loopback=compatible&&url.protocol==='http:';
      const response=await abortable(loopback&&qwenLinked?privateQwen(url,init):loopback&&!transport?
        fetch(url,{...init,body:bytes?Buffer.from(bytes):undefined,redirect:'manual'}).catch(()=>{
          pending.signal.throwIfAborted();
          throw new ServiceError(502,'voice_local_service_unavailable');
        }):(options.round?.wrap(send)??send)(url,init),pending.signal);
      upstreamStatus=response.status;
      if(!response.ok){
        const status=upstreamStatus;
        let groupDenied=false;
        rejection={upstreamCode:'unclassified',upstreamParam:undefined};
        try{
          const data=JSON.parse((await readBody(response,8192,pending.signal)).toString());
          rejection=speechRejection(data);
          if(status===403){
            const message=JSON.stringify(data);
            groupDenied=message.includes('令牌')&&message.includes('分组');
          }
        }catch{pending.signal.throwIfAborted();}
        if(options.synthesis)options.round?.speechRejection(groupDenied?'token_group_denied':rejection.upstreamCode,rejection.upstreamParam);
        if(groupDenied)throw new ServiceError(502,'voice_token_group_denied');
        const code=speechErrors[rejection.upstreamCode]??
          ({401:'voice_authentication_failed',403:'voice_permission_denied',404:'voice_upstream_not_found',
            413:'voice_audio_too_large',415:'voice_invalid_audio',429:'voice_rate_limited'} as Record<number,string>)[status]??
          'voice_upstream_failed';
        throw new ServiceError([413,415,429].includes(status)?status:502,code);
      }
      const data=await options.consume(response,pending.signal);
      pending.signal.throwIfAborted();
      options.round?.finish(true);
      return {...data,detail:{...detail(),localStatus:200}};
    }catch(error){
      const reason=pending.signal.aborted?pending.signal.reason:error;
      const failure=reason instanceof ServiceError?reason:new ServiceError(502,'voice_invalid_upstream_reply');
      return reply.code(failure.status).send({error:failure.code,requestId:req.id,detail:{...detail(),localStatus:failure.status}});
    }finally{
      options.round?.finish(false,pending.signal.aborted);
      clearTimeout(timer);reply.raw.off('close',disconnect);inFlight--;
    }
  }

  app.post(prefix+'/catalog',async(req,reply)=>{
    access.authorize(req);
    const form=parse(draft,req.body),base=endpoint(form);
    available(form.revision);
    const key=repository.draftKey(base.href,form.key,form.id,form.protocol);
    if(form.protocol==='openai-compatible-stt'&&form.mode!=='models')return fail(422,'invalid_request');
    const url=form.mode==='models'?new URL('models',base):new URL(base.href.replace(/\/v\d+\/$/,'/v2/')+'voices');
    return request(req,reply,{url,key,catalog:form.mode,protocol:form.protocol,consume:async(response,signal)=>{
      const value=JSON.parse((await readBody(response,1024*1024,signal)).toString());
      if(form.protocol==='openai-compatible-stt'){
        const {data}=z.object({data:z.array(z.object({id:z.string().max(200)})).max(2000)}).parse(value);
        return {items:data.filter(item=>!key||!item.id.includes(key)).map(item=>({id:item.id,label:item.id}))};
      }
      if(form.mode==='voices'){
        const voices=z.object({voices:z.array(z.object({voice_id:voiceId,name:z.string().max(200)})).max(1000)}).parse(value).voices;
        return {items:voices.filter(item=>!item.voice_id.includes(key)).map(item=>({id:item.voice_id,label:redact(item.name,key)}))};
      }
      const models=z.array(z.object({model_id:z.string().max(200),can_do_text_to_speech:z.boolean().optional()})).max(2000).parse(value);
      return {items:models.filter(item=>!item.model_id.includes(key)&&(form.capability==='tts'?item.can_do_text_to_speech!==false:
        item.can_do_text_to_speech!==true)).map(item=>({id:item.model_id,label:item.model_id}))};
    }});
  });
  app.post(prefix+'/tts',async(req,reply)=>{
    const owner=access.authorize(req),body=parse(speech,req.body),cfg=repository.snapshot('tts');
    if(body.expectedRevision!==undefined&&cfg.revision!==body.expectedRevision)return fail(409,'voice_config_changed');
    if(body.voiceId&&body.voiceBase!==cfg.base&&!(body.voiceBase===undefined&&cfg.base==='https://api.elevenlabs.io/v1/')){
      return fail(422,'voice_id_binding_required');
    }
    const voice=body.voiceId??cfg.voiceId;
    if(!voice)return fail(422,'voice_id_required');
    const url=new URL('text-to-speech/'+encodeURIComponent(voice)+'?output_format=mp3_44100_128',cfg.base);
    const bytes=Buffer.from(JSON.stringify({text:body.text,model_id:cfg.model,
      voice_settings:Object.keys(cfg.parameters).length?cfg.parameters:undefined}));
    const meta=mediaBill(req,'voice-tts');
    const round=bill?.task('voice-tts',cfg,{...meta,speech:{
      scope:meta.role?tag(['role',meta.role]):'',voice:tag(['voice',cfg.base,voice]),
      settings:tag(['settings',cfg.base,cfg.protocol,cfg.model,Object.entries(cfg.parameters).sort(),url.search])
    }}).round([{role:'user',content:body.text}]);
    return request(req,reply,{round,url,key:cfg.key,model:cfg.model,bytes,contentType:'application/json',attempt:owner+':'+body.attemptId,synthesis:true,
      consume:async(response,signal)=>{
        if(response.headers.get('content-type')?.split(';')[0]!=='audio/mpeg')return fail(502,'voice_invalid_audio');
        const audio=await readBody(response,audioLimit,signal);
        if(!matchesAudio(audio,'audio/mpeg'))return fail(502,'voice_invalid_audio');
        return {audio:audio.toString('base64'),mime:'audio/mpeg',revision:cfg.revision};
      }});
  });
  const uploadLimit={bodyLimit:Math.ceil(audioLimit/3)*4+8192};
  app.post(prefix+'/stt',uploadLimit,async(req,reply)=>{
    const owner=access.authorize(req),body=parse(upload,req.body),cfg=repository.snapshot('stt');
    if(body.expectedRevision!==undefined&&cfg.revision!==body.expectedRevision)return fail(409,'voice_config_changed');
    return transcribe(req,reply,owner,body,cfg);
  });
  app.post(prefix+'/stt/test',uploadLimit,async(req,reply)=>{
    const owner=access.authorize(req),form=parse(draftStt,req.body);
    if(form.protocol!=='openai-compatible-stt')return fail(422,'invalid_request');
    const base=endpoint(form).href;
    available(form.revision);
    const key=repository.draftKey(base,form.key,form.id,form.protocol);
    return transcribe(req,reply,owner,form.audio,{...form,base,key});
  });
  async function transcribe(req:FastifyRequest,reply:FastifyReply,owner:string,body:z.infer<typeof upload>,
    cfg:{base:string;key:string;model:string;label?:string;protocol:z.infer<typeof voiceProtocol>;revision:number}){
    const compatible=cfg.protocol==='openai-compatible-stt';
    // The local Qwen server accepts the model field but always uses its single loaded model.
    if(compatible&&cfg.base==='http://127.0.0.1:8000/v1/'&&cfg.model!=='qwen3-asr-1.7b')return fail(422,'voice_model_invalid');
    const audio=Buffer.from(body.audio,'base64');
    if(audio.length>audioLimit)return fail(413,'voice_audio_too_large');
    if(!matchesAudio(audio,body.mime))return fail(415,'voice_invalid_audio');
    const form=new FormData();
    form.append(compatible?'model':'model_id',cfg.model);
    if(body.language)form.append(compatible?'language':'language_code',body.language);
    form.append('file',new Blob([new Uint8Array(audio)],{type:body.mime}),'recording.'+audioTypes[body.mime]);
    const payload=new Response(form);
    const round=bill?.task('voice-stt',cfg,mediaBill(req,'voice-stt')).round();
    return request(req,reply,{round,url:new URL(compatible?'audio/transcriptions':'speech-to-text',cfg.base),key:cfg.key,model:cfg.model,protocol:cfg.protocol,
      bytes:new Uint8Array(await payload.arrayBuffer()),contentType:payload.headers.get('content-type')!,attempt:owner+':'+body.attemptId,
      consume:async(response,signal)=>{
        const data=JSON.parse((await readBody(response,1024*1024,signal)).toString());
        round?.observe(data?.usage);
        const {text}=z.object({text:z.string().max(30000)}).parse(data);
        if(!text.trim())return fail(422,'voice_empty_transcript');
        return {text:redact(text,cfg.key),revision:cfg.revision};
      }});
  }
}
