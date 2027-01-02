import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {mediaBill,type TokenBill} from './token-bill.ts';
import {displayEndpoint,redact} from '../b1/client.ts';
import {fail,parse,ServiceError} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {abortable,EndpointPolicy,httpsTransport,readBody} from '../upstream.ts';
import type {Transport} from '../upstream.ts';
import {imageConfig} from '../b2/image-repository.ts';
import type {ImageRepository} from '../b2/image-repository.ts';

const prefix='/api/v1/b2/image';
const imageLimit=8*1024*1024;
const revision=imageConfig.shape.revision;
const idSchema=z.uuid();
const draft=z.strictObject({revision,base:imageConfig.shape.base,key:imageConfig.shape.key,id:idSchema.optional()});
const generation=z.strictObject({reference:z.string().max(900000).regex(/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/).optional(),prompt:z.string().min(1).max(18000).refine(value=>Boolean(value.trim())),attemptId:z.uuid(),expectedRevision:revision.optional()});
const policy=new EndpointPolicy();
function canonical(base:string){
  const url=policy.base(base);
  url.pathname=url.pathname.replace(/\/(?:images\/(?:generations|edits)|models)\/$/,'/');
  return url;
}

function permittedDimensions(width:number,height:number){
  return width>0&&height>0&&width<=8192&&height<=8192&&width*height<=32*1024*1024;
}
function jpegDimensions(bytes:Buffer){
  const frames=[0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf];
  for(let pos=2;pos+4<bytes.length;){
    if(bytes[pos++]!==255)return false;
    while(bytes[pos]===255)pos++;
    const marker=bytes[pos++];
    if(marker===0xda||marker===0xd9||pos+2>bytes.length)return false;
    const length=bytes.readUInt16BE(pos);
    if(length<2||pos+length>bytes.length)return false;
    if(frames.includes(marker)){
      return length>=8&&permittedDimensions(bytes.readUInt16BE(pos+5),bytes.readUInt16BE(pos+3));
    }
    pos+=length;
  }
  return false;
}
function webpDimensions(bytes:Buffer){
  if(bytes.length<30||bytes.readUInt32LE(16)>bytes.length-20)return false;
  switch(bytes.toString('ascii',12,16)){
    case 'VP8X':return !(bytes[20]&2)&&permittedDimensions(bytes.readUIntLE(24,3)+1,bytes.readUIntLE(27,3)+1);
    case 'VP8L':{
      if(bytes[20]!==0x2f)return false;
      const size=bytes.readUInt32LE(21);
      return permittedDimensions((size&0x3fff)+1,((size>>>14)&0x3fff)+1);
    }
    case 'VP8 ':
      return bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a&&
        permittedDimensions(bytes.readUInt16LE(26)&0x3fff,bytes.readUInt16LE(28)&0x3fff);
    default:return false;
  }
}
function imageMime(bytes:Buffer){
  if(bytes.length<16||bytes.length>imageLimit)return fail(502,bytes.length>imageLimit?'image_too_large':'image_invalid_format');
  if(bytes.length>=45&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&
     bytes.toString('ascii',12,16)==='IHDR'&&bytes.toString('ascii',bytes.length-8,bytes.length-4)==='IEND'){
    const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
    if(permittedDimensions(width,height))return 'image/png';
  }
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217&&jpegDimensions(bytes))return 'image/jpeg';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'&&
     bytes.readUInt32LE(4)+8===bytes.length&&webpDimensions(bytes))return 'image/webp';
  return fail(502,'image_invalid_format');
}

function downloadTarget(value:string){
  let url:URL;
  try{url=new URL(value);}catch{return fail(502,'image_download_failed');}
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash||
     !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/i.test(url.hostname))return fail(502,'image_download_failed');
  return url;
}

export function registerImage(app:FastifyInstance,access:LocalAccess,repository:ImageRepository,
  transport:Transport=httpsTransport(policy),approveAddress?:(url:URL,signal:AbortSignal)=>Promise<unknown>,timeout=120000,bill?:TokenBill){
  const attempts=new Map<string,number>();
  let inFlight=0;
  const id=(req:FastifyRequest)=>parse(z.object({id:idSchema}),req.params).id;
  const writeRevision=(req:FastifyRequest)=>parse(z.strictObject({revision}),req.body).revision;
  app.get(prefix+'/settings',async req=>{access.authorize(req);return repository.read();});
  async function save(req:FastifyRequest,existing?:string){
    access.authorize(req);
    const input=parse(imageConfig,req.body),base=canonical(input.base);
    const signal=AbortSignal.timeout(8000);
    repository.draftKey(base.href,input.key,existing);
    try{await (approveAddress??((url,signal)=>policy.connect(url,signal)))(base,signal);}
    catch(error){if(error instanceof ServiceError)throw error;return fail(422,'endpoint_dns_failed');}
    const saved=repository.save({...input,base:base.href},existing);
    return repository.device?{...repository.read(),id:saved}:repository.read();
  }
  app.post(prefix+'/settings',async req=>save(req));
  app.patch(prefix+'/settings/:id',async req=>save(req,id(req)));
  app.delete(prefix+'/settings/:id',async req=>{
    access.authorize(req);repository.remove(id(req),writeRevision(req));return repository.read();
  });
  app.post(prefix+'/settings/:id/activate',async req=>{
    access.authorize(req);repository.activate(id(req),writeRevision(req));return repository.read();
  });

  async function execute(req:FastifyRequest,reply:FastifyReply,options:{
    url:URL;key:string;model?:string;label?:string;rev:number;prompt?:string;size?:string;attempt?:string;reference?:Blob
  }){
    if(inFlight>=3)return fail(429,'image_busy');
    const {url,key,model,rev,prompt,size,attempt}=options, now=Date.now();
    for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
    if(attempt&&attempts.has(attempt))return fail(409,'duplicate_attempt');
    if(attempt&&attempts.size>=2048)return fail(429,'too_many_attempts');
    if(attempt)attempts.set(attempt,now+3600000);
    const controller=new AbortController(), signal=controller.signal;
    const timer=setTimeout(()=>controller.abort(new ServiceError(504,'image_upstream_timeout')),timeout);
    const disconnect=()=>{if(!reply.raw.writableEnded)controller.abort(new ServiceError(409,'request_cancelled'));};
    reply.raw.once('close',disconnect);
    if(reply.raw.destroyed)disconnect();
    inFlight++;
    const started=performance.now();
    const method=prompt===undefined?'GET':'POST';
    const round=prompt!==undefined&&model?bill?.task('image-generate',{key,model,label:options.label,protocol:'openai-compatible'},
      mediaBill(req,'image-generate')).round([{role:'user',content:prompt}]):undefined;
    let calls=0,upstreamStatus:number|undefined,downloadStatus:number|undefined;
    const detail=(localStatus:number)=>({requestId:req.id,method,target:displayEndpoint(url,key),protocol:'openai-compatible',
      model:model?redact(model,key):undefined,revision:rev,localStatus,upstreamStatus,downloadStatus,calls,durationMs:Math.round(performance.now()-started)});
    try{
      signal.throwIfAborted();
      calls++;
      const headers:Record<string,string>={Authorization:'Bearer '+key};
      let body:Uint8Array|undefined;
      if(options.reference&&prompt&&model){
        const form=new FormData();
        form.set('model',model);
        form.set('prompt',prompt);
        form.set('n','1');
        if(size)form.set('size',size);
        form.set('image',options.reference,'reference.'+options.reference.type.slice(6));
        const payload=new Response(form);
        headers['Content-Type']=payload.headers.get('content-type')!;
        body=new Uint8Array(await payload.arrayBuffer());
      }else if(prompt!==undefined){
        headers['Content-Type']='application/json';
        body=Buffer.from(JSON.stringify({prompt,model,n:1,size}));
      }
      const response=await abortable((round?.wrap(transport)??transport)(url,{method,signal,headers,body}),signal);
      upstreamStatus=response.status;
      if(!response.ok){
        let code:string|undefined,param:string|undefined;
        try{
          const failure=z.object({error:z.object({code:z.string().optional(),param:z.string().optional()})})
            .parse(JSON.parse((await readBody(response,8192,signal)).toString())).error;
          ({code,param}=failure);
        }catch{signal.throwIfAborted();}
        const classified=code==='model_not_found'?'image_model_not_found':
          code==='content_policy_violation'||code==='moderation_blocked'?'image_content_rejected':
          param==='size'?'image_size_unsupported':param?'image_parameter_unsupported':
          ({401:'image_authentication_failed',403:'image_permission_denied',404:'image_upstream_not_found',
            429:'image_rate_limited'} as Record<number,string>)[upstreamStatus]??'image_upstream_failed';
        return reply.code(upstreamStatus===429?429:502).send({error:classified,requestId:req.id,detail:detail(upstreamStatus===429?429:502)});
      }
      const result:unknown=JSON.parse((await readBody(response,prompt===undefined?1024*1024:Math.ceil(imageLimit/3)*4+65536,signal)).toString());
      if(prompt===undefined){
        const {data}=z.object({data:z.array(z.object({id:z.string().min(1).max(200)})).max(2000)}).parse(result);
        return {items:data.filter(item=>!item.id.includes(key)).map(item=>item.id),detail:detail(200)};
      }
      round?.observe((result as {usage?:unknown})?.usage);
      const {data,usage}=z.object({data:z.array(z.object({b64_json:z.string().nullable().optional(),url:z.string().max(8192).nullable().optional()})).length(1),
        usage:z.object({input_tokens:z.number().nonnegative().optional(),output_tokens:z.number().nonnegative().optional(),
          total_tokens:z.number().nonnegative().optional()}).optional()}).parse(result);
      const [item]=data;
      let bytes:Buffer, declared:string|undefined;
      if(item.b64_json){
        const image=item.b64_json;
        if(image.length>Math.ceil(imageLimit/3)*4)return fail(502,'image_too_large');
        if(image.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(image))return fail(502,'image_invalid_base64');
        bytes=Buffer.from(image,'base64');
        if(bytes.toString('base64')!==image)return fail(502,'image_invalid_base64');
      }else if(item.url){
        const download=downloadTarget(item.url);
        if(item.url.includes(key)||[...download.searchParams.values()].some(value=>value.includes(key))||
           decodeURIComponent(download.pathname).includes(key))return fail(502,'image_download_failed');
        calls++;
        let asset:Response;
        try{asset=await abortable(transport(download,{method:'GET',headers:{Accept:'image/png, image/jpeg, image/webp'},signal}),signal);}
        catch{signal.throwIfAborted();return fail(502,'image_download_failed');}
        downloadStatus=asset.status;
        if(!asset.ok){await asset.body?.cancel();return fail(502,'image_download_failed');}
        declared=asset.headers.get('content-type')?.split(';')[0].trim().toLowerCase()??'';
        if(!['image/png','image/jpeg','image/webp'].includes(declared)){
          await asset.body?.cancel();
          return fail(502,'image_invalid_format');
        }
        bytes=await readBody(asset,imageLimit,signal);
      }else return fail(502,'image_invalid_upstream_reply');
      const mime=imageMime(bytes);
      if(declared!==undefined&&declared!==mime)return fail(502,'image_invalid_format');
      round?.finish(true);
      return {image:'data:'+mime+';base64,'+bytes.toString('base64'),detail:detail(200),usage};
    }catch(error){
      const reason=signal.aborted?signal.reason:error;
      const failure=reason instanceof ServiceError?reason:new ServiceError(502,'image_invalid_upstream_reply');
      const code=failure.code==='provider_output_too_large'?'image_too_large':failure.code;
      return reply.code(failure.status).send({error:code,requestId:req.id,detail:detail(failure.status)});
    }finally{round?.finish(false,signal.aborted);clearTimeout(timer);reply.raw.off('close',disconnect);inFlight--;}
  }
  app.post(prefix+'/catalog',async(req,reply)=>{
    access.authorize(req);
    const form=parse(draft,req.body),base=canonical(form.base);
    if(repository.read().revision!==form.revision)return fail(409,'image_config_changed');
    return execute(req,reply,{url:new URL('models',base),key:repository.draftKey(base.href,form.key,form.id),rev:form.revision});
  });
  app.post(prefix+'/generate',{bodyLimit:1000000},async(req,reply)=>{
    const owner=access.authorize(req),body=parse(generation,req.body),cfg=repository.snapshot();
    if(body.expectedRevision!==undefined&&body.expectedRevision!==cfg.revision)return fail(409,'image_config_changed');
    let reference:Blob|undefined;
    if(body.reference){
      const bytes=Buffer.from(body.reference.split(',')[1],'base64');
      const type=imageMime(bytes);
      if(body.reference!=='data:'+type+';base64,'+bytes.toString('base64'))return fail(415,'image_invalid_format');
      reference=new Blob([bytes],{type});
    }
    return execute(req,reply,{url:new URL(reference?'images/edits':'images/generations',canonical(cfg.base)),reference,key:cfg.key,model:cfg.model,rev:cfg.revision,
      label:cfg.label,prompt:body.prompt,size:cfg.parameters.size,attempt:owner+':'+body.attemptId});
  });
}

// Isolated nested generation accepts one small inline asset. Never follow a provider URL.
export async function forumImage(cfg:ReturnType<ImageRepository['snapshot']>,description:string,
  send:Transport,signal:AbortSignal,budget:import('./agent-resources.ts').AgentBudget,
  observe:(usage:import('../contracts.ts').Usage)=>void){
  const url=new URL('images/generations',canonical(cfg.base));
  const prompt='Create an original fictional forum illustration. Do not add text. Visual description: '+description;
  const body=Buffer.from(JSON.stringify({prompt,model:cfg.model,n:1,size:cfg.parameters.size}));
  budget.model(body.length,4096);
  const response=await abortable(send(url,{method:'POST',signal,body,
    headers:{Authorization:'Bearer '+cfg.key,'Content-Type':'application/json'}}),signal);
  const raw=await readBody(response,8192,signal);
  let json:unknown;
  try{json=JSON.parse(raw.toString());}catch{return fail(502,'image_invalid_upstream_reply');}
  // A provider may charge even for a rejected or unusable image. Settle usage first.
  const usage=z.object({usage:z.object({input_tokens:z.int().nonnegative().optional(),
    output_tokens:z.int().nonnegative().optional(),total_tokens:z.int().nonnegative().optional()}).nullish()}).safeParse(json);
  if(!usage.success)return fail(409,'invalid_image_usage');
  const counts=usage.data.usage;
  if(counts){
    const value={input:counts.input_tokens,output:counts.output_tokens,total:counts.total_tokens};
    observe(value);
    budget.observe(value);
  }
  if(!response.ok)return fail(502,'image_upstream_failed');
  const parsed=z.object({data:z.array(z.object({b64_json:z.string().min(1).max(3000)})).length(1)}).safeParse(json);
  if(!parsed.success)return fail(502,'image_invalid_upstream_reply');
  const {data}=parsed.data;
  const encoded=data[0].b64_json,bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded||encoded.includes(cfg.key))return fail(502,'image_invalid_base64');
  const mime=imageMime(bytes);
  return 'data:'+mime+';base64,'+encoded;
}
