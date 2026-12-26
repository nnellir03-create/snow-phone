import {readFileSync} from 'node:fs';
import {logFailure,observeHttp,requestId} from '../runtime-log.ts';
import Fastify from 'fastify';
import type {FastifyInstance,FastifyServerOptions} from 'fastify';
import {z} from 'zod';
import {fail,ServiceError,parse,languageModelIdSchema} from '../contracts.ts';
import type {Usage} from '../contracts.ts';
import {LocalAccess} from '../security.ts';
import type {TailnetAccess} from '../security.ts';
import {EndpointPolicy} from '../upstream.ts';
import type {Transport} from '../upstream.ts';
import {callModel,DirectFailure,displayEndpoint,configBase,modelsTarget,target,listModels,redact} from '../b1/client.ts';
import {ConfigRepository,memoryRoutes,parametersSchema,protocolSchema} from './repository.ts';

const pre='/api/v1/b2';
const expectedRevision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const revision=z.strictObject({revision:expectedRevision});
const base=z.string().trim().min(1).max(512);
const secret=z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/).optional();
const protocol=protocolSchema.default('openai-compatible');
const approve=z.strictObject({...revision.shape,base,protocol,confirmed:z.literal(true)});
const config=z.strictObject({...revision.shape,label:z.string().trim().min(1).max(100),base,
  key:secret,approveUpstream:z.literal(true).optional(),protocol:protocolSchema,
  model:languageModelIdSchema,parameters:parametersSchema});
const action=z.enum(['list','json','sse']);
const probeInput=z.strictObject({...revision.shape,mode:action,attemptId:z.uuid()});
const headers={
  'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"
};

export function createB2({port,bootstrap,repository,transport,approveAddress,core}:{
  port:number;bootstrap:string;repository:ConfigRepository;transport?:Transport;
  approveAddress?:(url:URL,signal:AbortSignal)=>Promise<unknown>;
  core?: {privateOrigin?:string;serverFactory: FastifyServerOptions['serverFactory'];tailnet?:TailnetAccess;businessProfiles?:boolean;
    register(app:FastifyInstance,access:LocalAccess,headers:Record<string,string>):void};
}){
  const app=Fastify({serverFactory:core?.serverFactory,logger:false,bodyLimit:8192,trustProxy:false,requestIdHeader:false,genReqId:requestId});
  observeHttp(app);
  const access=new LocalAccess('http://127.0.0.1:'+port,bootstrap,{name:'snow_phone_b2_session',path:core?.businessProfiles?'/api/v1':pre},core?.tailnet,core?.privateOrigin);
  const outbound=new EndpointPolicy();
  const probes=new Map<string,number>();
  let busy=false;
  app.addHook('onClose',()=>{repository.close();return Promise.resolve();});
  app.addHook('onRequest',async(req,reply)=>{
    reply.headers({...headers,'X-Request-ID':req.id});
    access.checkTransport(req);
  });
  app.setNotFoundHandler((req,reply)=>reply.code(404).send({error:'local_route_not_found',requestId:req.id}));
  app.setErrorHandler((error,req,reply)=>{
    // The rejected navigation must never run the app handler or create a session.
    // A shortcut may have been launched from a different site. Offer a new, explicit navigation.
    const h=req.headers;
    if(core?.privateOrigin&&error instanceof ServiceError&&error.code==='local_access_required'&&
       req.method==='GET'&&['/','/snow-phone','/nellie'].includes(req.url.split('?')[0]!)&&
       req.raw.socket.remoteAddress===undefined&&h.host===new URL(core.privateOrigin).host&&h.origin===undefined&&
       h['sec-fetch-site']==='cross-site'&&h['sec-fetch-mode']==='navigate'&&h['sec-fetch-dest']==='document'&&
       h.accept?.includes('text/html')){
      return reply.code(403).headers(headers).type('text/html; charset=utf-8').send(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
        '<title>Snow Phone</title><main><h1>Snow Phone</h1><p>这个快捷方式来自站外，请从本站继续。</p>'+
        '<p><a href="/" rel="noreferrer">打开 Snow Phone</a></p>'+
        '<p>如果每次启动都看到此页，请打开后从设置重新添加桌面快捷方式。</p></main></html>');
    }
    const storageBusy=error instanceof Error && 'errcode' in error && error.errcode===5;
    const declared=error instanceof Error && 'statusCode' in error && typeof error.statusCode==='number'?error.statusCode:500;
    const status=error instanceof ServiceError?error.status:storageBusy?503:declared;
    return reply.code(status).send({error:error instanceof ServiceError?error.code:storageBusy?'configuration_busy':
      status>=500?'local_configuration_failed':'invalid_local_request',requestId:req.id});
  });
  for(const [path,file,type] of [
    ['/','index.html','text/html'],['/client.js','client.js','text/javascript'],['/style.css','style.css','text/css']
  ]){
    app.get((core?'/model-settings':'')+path,(_req,reply)=>{
      const source=readFileSync(new URL('../../b2/'+file,import.meta.url));
      return reply.type(type+'; charset=utf-8').send(source);
    });
  }
  app.post(pre+'/session',async(req,reply)=>access.open(req,reply));
  app.get(pre+'/session',async req=>access.resume(req));
  app.get(pre+'/settings',async req=>{access.authorize(req);return repository.read();});
  async function validateUpstream(normalized:string){
    const signal=AbortSignal.timeout(8000);
    if(approveAddress)await approveAddress(new URL(normalized),signal);
    else {
      try{await outbound.connect(new URL(normalized),signal);}
      catch(error){if(error instanceof ServiceError)throw error;return fail(422,'endpoint_dns_failed');}
    }
  }
  async function validateNewUpstream(base:string,requested?:true){
    if(!requested||repository.isApproved(base))return false;
    await validateUpstream(base);
    return true;
  }
  app.post(pre+'/upstreams/preview',async req=>{
    access.authorize(req);
    const input=parse(z.strictObject({base,protocol}),req.body);
    const normalized=configBase(input.base,input.protocol).href;
    return {base:normalized,target:normalized};
  });
  app.post(pre+'/upstreams',async req=>{
    access.authorize(req);
    const input=parse(approve,req.body);
    const normalized=configBase(input.base,input.protocol).href;
    await validateUpstream(normalized);
    repository.approve(normalized,input.revision);
    return repository.read();
  });
  app.delete(pre+'/upstreams',async req=>{
    access.authorize(req);
    const input=parse(approve,req.body);
    repository.revoke(configBase(input.base,input.protocol).href,input.revision);
    return repository.read();
  });

  app.post(pre+'/settings',async req=>{
    access.authorize(req);
    const data=parse(config,req.body);
    const base=configBase(data.base,data.protocol).href;
    const validated=await validateNewUpstream(base,data.approveUpstream);
    const id=repository.save({...data,base},data.revision,undefined,validated);
    return {...repository.read(),id};
  });
  const pathId=(params:unknown)=>parse(z.strictObject({id:z.uuid()}),params).id;
  app.patch(pre+'/settings/:id',async req=>{
    access.authorize(req);
    const data=parse(config,req.body);
    const base=configBase(data.base,data.protocol).href;
    const validated=await validateNewUpstream(base,data.approveUpstream);
    repository.save({...data,base},data.revision,pathId(req.params),validated);
    return repository.read();
  });
  app.delete(pre+'/settings/:id',async req=>{
    access.authorize(req);
    repository.remove(pathId(req.params),parse(revision,req.body).revision);
    return repository.read();
  });
  app.post(pre+'/settings/:id/activate',async req=>{
    access.authorize(req);
    repository.activate(pathId(req.params),parse(revision,req.body).revision);
    return repository.read();
  });

  if(core){
    app.patch(pre+'/settings-memory',async req=>{
      access.authorize(req);
      const body=parse(z.strictObject({...revision.shape,...memoryRoutes.shape}),req.body);
      repository.selectMemoryModels(body.revision,body);
      return repository.read();
    });
    app.patch(pre+'/active-parameters',async req=>{
      access.authorize(req);
      const body=parse(z.strictObject({...revision.shape,parameters:parametersSchema}),req.body);
      repository.updateActiveParameters(body.revision,body.parameters);
      return repository.read();
    });
    app.post(pre+'/draft-models',async(req,reply)=>{
      access.authorize(req);
      const body=parse(z.strictObject({...revision.shape,base,protocol,key:secret,approveUpstream:z.literal(true).optional(),id:z.uuid().optional()}),req.body);
      const normalized=configBase(body.base,body.protocol).href;
      const validated=await validateNewUpstream(normalized,body.approveUpstream);
      const key=repository.modelListKey(normalized,body.key,body.id,body.revision,body.protocol,validated);
      if(busy)return fail(429,'test_in_progress');
      busy=true;
      const controller=new AbortController();
      const closed=()=>controller.abort(new DirectFailure('test_cancelled',409));
      reply.raw.on('close',closed);
      try{
        return {models:await listModels(normalized,key,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),transport,undefined,body.protocol)};
      }catch(error){
        if(error instanceof ServiceError||error instanceof DirectFailure)return fail(error.status,error.code);
        return fail(502,'upstream_connection_failed');
      }finally{reply.raw.off('close',closed);busy=false;}
    });
  }

  app.post(pre+'/probe',async(req,reply)=>{
    const owner=access.authorize(req),body=parse(probeInput,req.body);
    const now=Date.now();
    const attempt=owner+':'+body.attemptId;
    for(const [id,until] of probes)if(until<=now)probes.delete(id);
    if(probes.has(attempt))return fail(409,'duplicate_attempt');
    if(probes.size>=2048)return fail(429,'too_many_attempts');
    const snapshot=repository.snapshot(body.revision);
    if(busy)return fail(429,'test_in_progress');
    const started=performance.now();
    const url=body.mode==='list'?modelsTarget(snapshot.base,snapshot.protocol):target(snapshot.base,snapshot.protocol,snapshot.model,body.mode==='sse');
    probes.set(attempt,now+60*60*1000);
    busy=true;
    const detail={requestId:req.id,mode:body.mode,method:body.mode==='list'?'GET':'POST',revision:body.revision,
      protocol:snapshot.protocol,target:displayEndpoint(url,snapshot.key),model:redact(snapshot.model,snapshot.key)};
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(new DirectFailure('upstream_timeout',504)),45000);
    const closed=()=>{if(!reply.raw.writableEnded)controller.abort(new DirectFailure('test_cancelled',409));};
    reply.raw.on('close',closed);
    let upstreamStatus:number|undefined, actualUsage:Usage|undefined;
    const emit=(name:string,value:unknown)=>{
      if(!reply.raw.destroyed)reply.raw.write('event: '+name+'\ndata: '+JSON.stringify(value)+'\n\n');
    };
    const summary=()=>({...detail,upstreamStatus,durationMs:Math.round(performance.now()-started)});
    try{
      if(reply.raw.destroyed)closed();
      controller.signal.throwIfAborted();
      if(body.mode==='list'){
        const items=await listModels(snapshot.base,snapshot.key,controller.signal,transport,status=>{upstreamStatus=status;},snapshot.protocol);
        return {...summary(),localStatus:200,models:items};
      }
      const {temperature,topP,frequency,presence,tokens}=snapshot.parameters;
      const output=await callModel({url,meter:repository.bill?.task('model-test',snapshot,{id:req.id,source:'test'}),
        protocol:snapshot.protocol,nativeParameters:{top_k:snapshot.parameters.topK,stop:snapshot.parameters.stop},model:snapshot.model,key:snapshot.key,stream:body.mode==='sse',
        onUsage(value){actualUsage=value;},
        signal:controller.signal,transport,parameters:{temperature,top_p:topP,frequency_penalty:frequency,presence_penalty:presence,max_tokens:tokens},
        onHeaders(status){
          upstreamStatus=status;
          if(body.mode==='sse'&&status>=200&&status<300){
            reply.hijack();
            reply.raw.writeHead(200,{...headers,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
            emit('start',{...summary(),localStatus:200});
          }
        },onProgress(){/* The terminal reply is sanitized before display. */}});
      const result={...summary(),localStatus:200,reply:output,actualUsage};
      if(body.mode==='sse'){emit('done',result);reply.raw.end();return;}
      return result;
    }catch(error){
      const reason=controller.signal.aborted?controller.signal.reason:error;
      const failure=reason instanceof ServiceError||reason instanceof DirectFailure?reason:new DirectFailure('upstream_connection_failed');
      logFailure(req.raw,failure.code);
      const result={...summary(),localStatus:reply.raw.headersSent?200:failure.status,error:failure.code,
        upstreamMessage:failure instanceof DirectFailure?failure.upstreamMessage:undefined};
      if(reply.raw.headersSent){emit('error',result);reply.raw.end();return;}
      return reply.code(failure.status).send(result);
    }finally{
      clearTimeout(timer);
      reply.raw.off('close',closed);
      busy=false;
    }
  });
  core?.register(app,access,headers);
  return app;
}
