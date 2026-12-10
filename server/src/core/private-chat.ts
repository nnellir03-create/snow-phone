import {once} from 'node:events';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {callModel, DirectFailure, displayEndpoint, target, redact} from '../b1/client.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {fail, ServiceError, modelParams, parse, textInput, turnId} from '../contracts.ts';
import type {Usage} from '../contracts.ts';
import {ContextBuilder, estimateText, LanguageScenes} from '../context.ts';
import type {LocalAccess} from '../security.ts';
import type {Transport} from '../upstream.ts';
import {abortable} from '../upstream.ts';

const prefix='/api/v1/b2/private-chat';
const identity={turnId, attemptId:turnId};
const submission=z.strictObject({...identity,input:textInput,stream:z.boolean(),context:z.strictObject({
  history:modelParams.shape.history,maxReplies:modelParams.shape.maxReplies,callHistory:modelParams.shape.callHistory
})});
const bubble=z.string().trim().min(1).max(16000);
const replySchema=z.strictObject({reply:z.union([bubble,z.array(bubble).min(1).max(100)]),reaction:z.string().max(32).default(''),
  media:z.unknown().optional()});
const bubbleIndex=z.number().int().min(0).max(99);
const mediaAction=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('voice'),bubbleIndex}),
  z.strictObject({kind:z.literal('image'),bubbleIndex,description:z.string().trim().min(1).max(1600)})
]);
const builder=new ContextBuilder();
const scenes=new LanguageScenes();
const frame=(event:string,value:unknown)=>'event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n';

function trailingKeyPrefix(text:string,key:string){
  let length=Math.min(text.length,key.length-1);
  while(length&&!text.endsWith(key.slice(0,length)))length--;
  return length;
}

export function registerPrivateChat(app:FastifyInstance,access:LocalAccess,repository:ConfigRepository,
  transport:Transport|undefined,headers:Record<string,string>,timeouts={first:30000,idle:20000,total:45000}){
  const attempts=new Map<string,number>();
  let running=0;
  async function generate(req:FastifyRequest,reply:FastifyReply,name:string){
    const owner=access.authorize(req),body=parse(submission,req.body),now=Date.now();
    const attempt=owner+':'+body.attemptId;
    for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
    if(attempts.has(attempt))return fail(409,'duplicate_attempt');
    if(attempts.size>=2048)return fail(429,'too_many_attempts');
    if(running>=4)return fail(429,'too_many_requests');
    const scene=scenes.get(name,body.stream?'stream':'text');
    const snapshot=repository.snapshot();
    const {temperature,topP,frequency,presence,tokens}=snapshot.parameters;
    const outputBudget=tokens??scene.defaultOutput??4096;
    const built=builder.build(name,scene,body.input,{input:24000,settings:body.context});
    const avatar=body.input.userAvatar;
    if(avatar){
      const bytes=Buffer.from(avatar,'base64');
      if(bytes.length<16||bytes.toString('base64')!==avatar||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||
         bytes.at(-2)!==255||bytes.at(-1)!==217)return fail(415,'invalid_user_avatar');
    }
    const messageIndex=built.messages.filter(message=>message.role!=='system').length-1;
    const url=target(snapshot.base,snapshot.protocol,snapshot.model,body.stream), started=performance.now();
    const detail={requestId:req.id,scene:name,turnId:body.turnId,attemptId:body.attemptId,revision:snapshot.revision,mock:false,
      protocol:snapshot.protocol,model:redact(snapshot.model,snapshot.key),target:displayEndpoint(url,snapshot.key),estimatedInput:built.tokens};
    attempts.set(attempt,now+60*60*1000);
    running++;
    const controller=new AbortController();
    const timeout=()=>controller.abort(new DirectFailure('upstream_timeout',504));
    const timer=setTimeout(timeout,timeouts.total);
    let idle=setTimeout(timeout,timeouts.first);
    const progress=()=>{
      if(controller.signal.aborted)return;
      clearTimeout(idle);
      idle=setTimeout(timeout,timeouts.idle);
    };
    const closed=()=>{if(!reply.raw.writableEnded)controller.abort(new DirectFailure('request_cancelled',409));};
    reply.raw.on('close',closed);
    const emit=async(event:string,value:unknown)=>{
      controller.signal.throwIfAborted();
      if(reply.raw.destroyed)throw new DirectFailure('request_cancelled',409);
      if(!reply.raw.write(frame(event,value)))await once(reply.raw,'drain',{signal:controller.signal});
    };
    let upstreamStatus:number|undefined, actualUsage:Usage|undefined, pending='';
    const diagnostics=()=>({...detail,upstreamStatus,actualUsage,estimateSource:'utf8_heuristic',
      durationMs:Math.round(performance.now()-started),calls:1});
    try{
      if(reply.raw.destroyed)closed();
      controller.signal.throwIfAborted();
      const output=await abortable(callModel({url,protocol:snapshot.protocol,nativeParameters:{top_k:snapshot.parameters.topK,stop:snapshot.parameters.stop},model:snapshot.model,key:snapshot.key,stream:body.stream,
        messages:built.messages,nativeFeatures:avatar?{images:[{messageIndex,mimeType:'image/jpeg',base64:avatar}]}:undefined,
        signal:controller.signal,transport,onUsage(value){actualUsage=value;progress();},
        parameters:{temperature,top_p:topP,frequency_penalty:frequency,presence_penalty:presence,max_tokens:outputBudget},
        async onHeaders(status){
          upstreamStatus=status;
          progress();
          if(body.stream&&status>=200&&status<300){
            reply.hijack();
            reply.raw.writeHead(200,{...headers,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
            await emit('start',detail);
          }
        },async onProgress(delta){
          progress();
          // Retain a possible partial Key across chunk boundaries before forwarding text.
          pending=redact(pending+delta,snapshot.key);
          const end=pending.length-trailingKeyPrefix(pending,snapshot.key);
          if(end){await emit('delta',{text:pending.slice(0,end)});pending=pending.slice(end);}
        }}),controller.signal);
      controller.signal.throwIfAborted();
      const normalized=scenes.validateOutput(scene,output,body.input.app,false)??output;
      let result:object={...diagnostics(),estimatedOutput:estimateText(output)};
      if(name==='private-chat'){
        let parsed;
        try{parsed=replySchema.parse(JSON.parse(output.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')));}
        catch{return fail(502,'invalid_structured_output');}
        const bubbles=(Array.isArray(parsed.reply)?parsed.reply:[parsed.reply]).slice(0,body.context.maxReplies??3);
        const media=mediaAction.safeParse(parsed.media);
        const allowed=body.input.app?.media?.split(',')??[];
        result={...result,reply:{bubbles,reaction:parsed.reaction,
          media:media.success&&media.data.bubbleIndex<bubbles.length&&allowed.includes(media.data.kind)?media.data:undefined}};
      }else result={...result,text:normalized};
      if(!body.stream)return result;
      if(pending)await emit('delta',{text:pending});
      reply.raw.end(frame('done',result));return;
    }catch(error){
      const reason=controller.signal.aborted?controller.signal.reason:error;
      const failure=reason instanceof ServiceError||reason instanceof DirectFailure?reason:new DirectFailure('upstream_connection_failed');
      const result={...diagnostics(),code:failure.code,billing:controller.signal.aborted?'unknown':undefined};
      if(!reply.raw.headersSent)return reply.code(failure.status).send({error:result});
      if(!reply.raw.destroyed)reply.raw.end(frame('error',result));
      return;
    }finally{
      clearTimeout(timer);clearTimeout(idle);reply.raw.off('close',closed);running--;
    }
  }
  const limit={bodyLimit:2*1024*1024};
  app.post(prefix,limit,(req,reply)=>generate(req,reply,'private-chat'));
  app.post<{Params:{scene:string}}>('/api/v1/b2/language/:scene',limit,(req,reply)=>generate(req,reply,req.params.scene));
}
