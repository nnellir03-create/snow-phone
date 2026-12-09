import {z} from 'zod';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {fail,parse,ServiceError} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {abortable,EndpointPolicy,httpsTransport,readBody} from '../upstream.ts';
import type {Transport} from '../upstream.ts';
import {displayEndpoint,redact} from '../b1/client.ts';
import {voiceConfig,voiceId,voiceKind} from './voice-repository.ts';
import type {VoiceRepository} from './voice-repository.ts';

const prefix='/api/v1/b2/voice';
const revision=z.number().int().nonnegative();
const audioLimit=10*1024*1024;
const audioTypes={'audio/webm':'webm','audio/ogg':'ogg','audio/wav':'wav','audio/mpeg':'mp3','audio/mp4':'m4a'} as const;
const upload=z.strictObject({attemptId:z.uuid(),expectedRevision:revision.optional(),mime:z.enum(Object.keys(audioTypes) as (keyof typeof audioTypes)[]),
  audio:z.base64().max(Math.ceil(audioLimit/3)*4)});
const speech=z.strictObject({attemptId:z.uuid(),text:z.string().trim().min(1).max(5000),voiceId:voiceId.optional(),
  voiceBase:z.string().max(512).optional(),expectedRevision:revision.optional()});
const draft=voiceConfig.pick({base:true,key:true,capability:true,protocol:true,revision:true}).extend({
  id:z.uuid().optional(),mode:z.enum(['models','voices'])});
const policy=new EndpointPolicy();

function canonical(value:string){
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

export function registerVoice(app:FastifyInstance,access:LocalAccess,repository:VoiceRepository,
  transport?:Transport,approveAddress?:(url:URL,signal:AbortSignal)=>Promise<unknown>,timeout=45000){
  const send=transport??httpsTransport(policy);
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
    const form=parse(voiceConfig,req.body),base=canonical(form.base);
    available(form.revision);
    repository.draftKey(base.href,form.key,edit);
    const signal=AbortSignal.timeout(8000);
    try{await abortable(validate(base,signal),signal);}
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
    url:URL; key:string; model?:string; bytes?:Uint8Array; contentType?:string; attempt?:string;
    consume:(result:Response,signal:AbortSignal)=>Promise<object>;
  }){
    if(inFlight>=4)return fail(429,'voice_busy');
    const {attempt,url,key,model,bytes,contentType}=options,now=Date.now();
    for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
    if(attempt&&attempts.has(attempt))return fail(409,'duplicate_attempt');
    if(attempt&&attempts.size>=2048)return fail(429,'too_many_attempts');
    if(attempt)attempts.set(attempt,now+3600000);
    inFlight++;
    const pending=new AbortController(),timer=setTimeout(()=>pending.abort(new ServiceError(504,'voice_upstream_timeout')),timeout);
    const disconnect=()=>{if(!reply.raw.writableEnded)pending.abort(new ServiceError(409,'request_cancelled'));};
    reply.raw.once('close',disconnect);
    if(reply.raw.destroyed)disconnect();
    const started=performance.now();
    let upstreamStatus:number|undefined,calls=0;
    const detail=()=>({requestId:req.id,target:displayEndpoint(url,key),protocol:'elevenlabs-native',
      model:model?redact(model,key):undefined,method:bytes?'POST':'GET',upstreamStatus,
      durationMs:Math.round(performance.now()-started),calls});
    try{
      pending.signal.throwIfAborted();
      const headers:Record<string,string>={'xi-api-key':key};
      if(contentType&&bytes){headers['Content-Type']=contentType;headers['Content-Length']=String(bytes.length);}
      calls++;
      const response=await abortable(send(url,{method:bytes?'POST':'GET',headers,body:bytes,signal:pending.signal}),pending.signal);
      upstreamStatus=response.status;
      if(!response.ok){
        const status=upstreamStatus;
        let supplierCode;
        try{
          const data=JSON.parse((await readBody(response,8192,pending.signal)).toString());
          supplierCode=data?.detail?.status;
        }catch{pending.signal.throwIfAborted();}
        const known:Record<string,string>={voice_not_found:'voice_id_invalid',invalid_voice_id:'voice_id_invalid',
          model_not_found:'voice_model_invalid',invalid_model_id:'voice_model_invalid',
          invalid_audio:'voice_invalid_audio',invalid_api_key:'voice_authentication_failed'};
        const code=(typeof supplierCode==='string'&&Object.hasOwn(known,supplierCode)?known[supplierCode]:undefined)??
          ({401:'voice_authentication_failed',403:'voice_permission_denied',404:'voice_upstream_not_found',
            413:'voice_audio_too_large',415:'voice_invalid_audio',429:'voice_rate_limited'} as Record<number,string>)[status]??
          'voice_upstream_failed';
        throw new ServiceError([413,415,429].includes(status)?status:502,code);
      }
      const data=await options.consume(response,pending.signal);
      pending.signal.throwIfAborted();
      return {...data,detail:{...detail(),localStatus:200}};
    }catch(error){
      const reason=pending.signal.aborted?pending.signal.reason:error;
      const failure=reason instanceof ServiceError?reason:new ServiceError(502,'voice_invalid_upstream_reply');
      return reply.code(failure.status).send({error:failure.code,requestId:req.id,detail:{...detail(),localStatus:failure.status}});
    }finally{
      clearTimeout(timer);reply.raw.off('close',disconnect);inFlight--;
    }
  }

  app.post(prefix+'/catalog',async(req,reply)=>{
    access.authorize(req);
    const form=parse(draft,req.body),base=canonical(form.base);
    available(form.revision);
    const key=repository.draftKey(base.href,form.key,form.id);
    const url=form.mode==='models'?new URL('models',base):new URL(base.href.replace(/\/v\d+\/$/,'/v2/')+'voices');
    return request(req,reply,{url,key,consume:async(response,signal)=>{
      const value=JSON.parse((await readBody(response,1024*1024,signal)).toString());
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
    return request(req,reply,{url,key:cfg.key,model:cfg.model,bytes,contentType:'application/json',attempt:owner+':'+body.attemptId,
      consume:async(response,signal)=>{
        if(response.headers.get('content-type')?.split(';')[0]!=='audio/mpeg')return fail(502,'voice_invalid_audio');
        const audio=await readBody(response,audioLimit,signal);
        if(!matchesAudio(audio,'audio/mpeg'))return fail(502,'voice_invalid_audio');
        return {audio:audio.toString('base64'),mime:'audio/mpeg',revision:cfg.revision};
      }});
  });
  app.post(prefix+'/stt',{bodyLimit:Math.ceil(audioLimit/3)*4+8192},async(req,reply)=>{
    const owner=access.authorize(req),body=parse(upload,req.body),cfg=repository.snapshot('stt');
    if(body.expectedRevision!==undefined&&cfg.revision!==body.expectedRevision)return fail(409,'voice_config_changed');
    const audio=Buffer.from(body.audio,'base64');
    if(audio.length>audioLimit)return fail(413,'voice_audio_too_large');
    if(!matchesAudio(audio,body.mime))return fail(415,'voice_invalid_audio');
    const form=new FormData();
    form.append('model_id',cfg.model);
    form.append('file',new Blob([new Uint8Array(audio)],{type:body.mime}),'recording.'+audioTypes[body.mime]);
    const payload=new Response(form);
    return request(req,reply,{url:new URL('speech-to-text',cfg.base),key:cfg.key,model:cfg.model,
      bytes:new Uint8Array(await payload.arrayBuffer()),contentType:payload.headers.get('content-type')!,attempt:owner+':'+body.attemptId,
      consume:async(response,signal)=>{
        const {text}=z.object({text:z.string().max(30000)}).parse(JSON.parse((await readBody(response,1024*1024,signal)).toString()));
        return {text:redact(text,cfg.key),revision:cfg.revision};
      }});
  });
}
