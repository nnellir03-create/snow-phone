import {readFileSync} from 'node:fs';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import type {FastifyInstance,FastifyServerOptions} from 'fastify';
import {z} from 'zod';
import {fail,GatewayError,parse} from '../contracts.ts';
import type {Usage} from '../contracts.ts';
import {LocalAccess} from '../security.ts';
import type {TailnetAccess} from '../security.ts';
import {EndpointPolicy} from '../upstream.ts';
import type {Transport} from '../upstream.ts';
import {callModel,DirectFailure,displayEndpoint,endpoint,listModels,redact} from '../b1/client.ts';
import {ConfigRepository,parametersSchema} from './repository.ts';

const pre='/api/v1/b2';
const expectedRevision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const revision=z.strictObject({revision:expectedRevision});
const base=z.string().trim().min(1).max(512);
const secret=z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/).optional();
const approve=z.strictObject({...revision.shape,base,confirmed:z.literal(true)});
const config=z.strictObject({...revision.shape,label:z.string().trim().min(1).max(100),base,
  key:secret,protocol:z.literal('openai-compatible'),
  model:z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u),parameters:parametersSchema});
const action=z.enum(['list','json','sse']);
const grantInput=z.strictObject({...revision.shape,mode:action,confirmed:z.literal(true)});
const probeInput=z.strictObject({...revision.shape,mode:action,grant:z.string().regex(/^[A-Za-z0-9_-]{43}$/)});
const coreProbeInput=z.strictObject({...revision.shape,mode:action,attemptId:z.uuid()});
const canonical=(value:string)=>new URL('../',endpoint(value)).href;
const grantHash=(value:string)=>createHash('sha256').update(value).digest('hex');
const headers={
  'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"
};

export function createB2({port,bootstrap,repository,transport,approveAddress,core}:{
  port:number;bootstrap:string;repository:ConfigRepository;transport?:Transport;
  approveAddress?:(url:URL,signal:AbortSignal)=>Promise<unknown>;
  core?: {serverFactory: FastifyServerOptions['serverFactory'];tailnet?:TailnetAccess;
    register(app:FastifyInstance,access:LocalAccess,headers:Record<string,string>):void};
}){
  const app=Fastify({serverFactory:core?.serverFactory,logger:false,bodyLimit:8192,trustProxy:false,requestIdHeader:false,genReqId:()=>randomUUID()});
  const access=new LocalAccess('http://127.0.0.1:'+port,undefined,bootstrap,{name:'nellie_b2_session',path:pre},core?.tailnet);
  const outbound=new EndpointPolicy([]);
  const grants=new Map<string,{owner:string;revision:number;mode:z.infer<typeof action>;until:number}>();
  const ready=new Map<string,{revision:number;until:number}>();
  const probes=new Map<string,number>();
  let busy=false;
  app.addHook('onClose',()=>{repository.close();return Promise.resolve();});
  app.addHook('onRequest',async(req,reply)=>{
    reply.headers({...headers,'X-Request-ID':req.id});
    access.checkTransport(req);
  });
  app.setNotFoundHandler((req,reply)=>reply.code(404).send({error:'local_route_not_found',requestId:req.id}));
  app.setErrorHandler((error,req,reply)=>{
    const storageBusy=error instanceof Error && 'errcode' in error && error.errcode===5;
    const declared=error instanceof Error && 'statusCode' in error && typeof error.statusCode==='number'?error.statusCode:500;
    const status=error instanceof GatewayError?error.status:storageBusy?503:declared;
    return reply.code(status).send({error:error instanceof GatewayError?error.code:storageBusy?'configuration_busy':
      status>=500?'local_configuration_failed':'invalid_local_request',requestId:req.id});
  });
  for(const [path,file,type] of [
    ['/','index.html','text/html'],['/client.js','client.js','text/javascript'],['/style.css','style.css','text/css']
  ]){
    app.get((core?'/model-settings':'')+path,(_req,reply)=>{
      const source=readFileSync(new URL('../../b2/'+file,import.meta.url));
      return reply.type(type+'; charset=utf-8').send(core&&file==='client.js'
        ?'globalThis.NellieCoreLanguage=true;\n'+source.toString('utf8'):source);
    });
  }
  app.post(pre+'/session',async(req,reply)=>access.open(req,reply));
  app.get(pre+'/session',async req=>access.resume(req));
  app.get(pre+'/settings',async req=>{access.authorize(req);return repository.read();});
  app.post(pre+'/upstreams/preview',async req=>{
    access.authorize(req);
    const input=parse(z.strictObject({base}),req.body);
    return {base:canonical(input.base),target:endpoint(input.base).href};
  });
  app.post(pre+'/upstreams',async req=>{
    access.authorize(req);
    const input=parse(approve,req.body);
    const normalized=canonical(input.base);
    const signal=AbortSignal.timeout(8000);
    if(approveAddress)await approveAddress(new URL(normalized),signal);
    else {
      try{await outbound.connect(new URL(normalized),signal);}
      catch(error){if(error instanceof GatewayError)throw error;return fail(422,'endpoint_dns_failed');}
    }
    repository.approve(normalized,input.revision);
    return repository.read();
  });
  app.delete(pre+'/upstreams',async req=>{
    access.authorize(req);
    const input=parse(approve,req.body);
    repository.revoke(canonical(input.base),input.revision);
    return repository.read();
  });

  app.post(pre+'/settings',async req=>{
    access.authorize(req);
    const data=parse(config,req.body);
    const id=repository.save({...data,base:canonical(data.base)},data.revision);
    return {...repository.read(),id};
  });
  const pathId=(params:unknown)=>parse(z.strictObject({id:z.uuid()}),params).id;
  app.patch(pre+'/settings/:id',async req=>{
    access.authorize(req);
    const data=parse(config,req.body);
    repository.save({...data,base:canonical(data.base)},data.revision,pathId(req.params));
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
    app.patch(pre+'/active-parameters',async req=>{
      access.authorize(req);
      const body=parse(z.strictObject({...revision.shape,parameters:parametersSchema}),req.body);
      repository.updateActiveParameters(body.revision,body.parameters);
      return repository.read();
    });
    app.post(pre+'/draft-models',async(req,reply)=>{
      access.authorize(req);
      const body=parse(z.strictObject({...revision.shape,base,key:secret,id:z.uuid().optional()}),req.body);
      const normalized=canonical(body.base);
      const key=repository.modelListKey(normalized,body.key,body.id,body.revision);
      if(busy)return fail(429,'test_in_progress');
      busy=true;
      const controller=new AbortController();
      const closed=()=>controller.abort(new DirectFailure('test_cancelled',409));
      reply.raw.on('close',closed);
      try{
        return {models:await listModels(normalized,key,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),transport)};
      }catch(error){
        if(error instanceof GatewayError||error instanceof DirectFailure)return fail(error.status,error.code);
        return fail(502,'upstream_connection_failed');
      }finally{reply.raw.off('close',closed);busy=false;}
    });
  }

  if(!core)app.post(pre+'/grants',async req=>{
    const owner=access.authorize(req), body=parse(grantInput,req.body);
    repository.snapshot(body.revision);
    const now=Date.now();
    for(const [id,grant] of grants)if(grant.until<=now)grants.delete(id);
    for(const [id,confirmation] of ready)if(confirmation.until<=now)ready.delete(id);
    if(grants.size>=64)return fail(429,'too_many_grants');
    const grant=randomBytes(32).toString('base64url');
    grants.set(grantHash(grant),{owner,revision:body.revision,mode:body.mode,until:now+60000});
    return {grant};
  });

  app.post(pre+'/probe',async(req,reply)=>{
    const owner=access.authorize(req),body=core?parse(coreProbeInput,req.body):parse(probeInput,req.body);
    const now=Date.now();
    let attempt:string|undefined, hash:string|undefined;
    if('attemptId' in body){
      attempt=owner+':'+body.attemptId;
      for(const [id,until] of probes)if(until<=now)probes.delete(id);
      if(probes.has(attempt))return fail(409,'duplicate_attempt');
      if(probes.size>=2048)return fail(429,'too_many_attempts');
    }else{
      hash=grantHash(body.grant);
      const grant=grants.get(hash);
      if(!grant||grant.owner!==owner||grant.mode!==body.mode||grant.revision!==body.revision||grant.until<=now){
        return fail(403,'grant_invalid');
      }
    }
    const snapshot=repository.snapshot(body.revision);
    if(!core&&body.mode==='sse'){
      const confirmation=ready.get(owner);
      if(!confirmation||confirmation.revision!==body.revision||confirmation.until<=Date.now())return fail(409,'nonstream_test_required');
    }
    if(busy)return fail(429,'test_in_progress');
    if(hash)grants.delete(hash);
    if(attempt)probes.set(attempt,now+60*60*1000);
    if(body.mode==='sse'||body.mode==='json')ready.delete(owner);
    busy=true;
    const started=performance.now(),url=endpoint(snapshot.base);
    const target=body.mode==='list'?new URL('models',snapshot.base):url;
    const detail={requestId:req.id,mode:body.mode,method:body.mode==='list'?'GET':'POST',revision:body.revision,
      target:displayEndpoint(target,snapshot.key),model:redact(snapshot.model,snapshot.key)};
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
        const items=await listModels(snapshot.base,snapshot.key,controller.signal,transport,status=>{upstreamStatus=status;});
        return {...summary(),localStatus:200,models:items};
      }
      const {temperature,topP,frequency,presence,tokens}=snapshot.parameters;
      const output=await callModel({url,model:snapshot.model,key:snapshot.key,stream:body.mode==='sse',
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
      if(!core)ready.set(owner,{revision:body.revision,until:Date.now()+15*60*1000});
      return result;
    }catch(error){
      const reason=controller.signal.aborted?controller.signal.reason:error;
      const failure=reason instanceof GatewayError||reason instanceof DirectFailure?reason:new DirectFailure('upstream_connection_failed');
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
