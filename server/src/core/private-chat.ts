import {authorizedBodies} from '../upstream.ts';
import {memoryTurn,type MemoryService} from '../memory/service.ts';
import {once} from 'node:events';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {callModel, DirectFailure, displayEndpoint, target, redact} from '../b1/client.ts';
import {appToolInstruction, plainChatInstructionV1} from '../prompts.ts';
import {runToolTurns} from '../b1/tool-turns.ts';
import type {BrowserToolBridge} from './browser-tool-bridge.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {fail, ServiceError, modelParams, parse, textInput, turnId} from '../contracts.ts';
import type {Usage} from '../contracts.ts';
import {ContextBuilder, estimateText, LanguageScenes, parseMusicOffer, parseMusicShare} from '../context.ts';
import {sessionBinding, type LocalAccess} from '../security.ts';
import type {Transport} from '../upstream.ts';
import {abortable, EndpointPolicy, httpsTransport, readBody} from '../upstream.ts';
import {WeatherService, weatherPreference} from './weather.ts';

const prefix='/api/v1/b2/private-chat';
const appScenes=new Set(['chat-image-scene','delivery-shops','shopping-recommendation','forum-generate','forum-reply']);
const identity={turnId, attemptId:turnId};
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'] as const;
const timePreference=z.strictObject({
  localDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  localTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekday:z.enum(weekdays),
  timeZone:z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_+\-]*(?:\/[A-Za-z0-9_+\-]+)*$/).optional(),
  utcOffsetMinutes:z.number().int().min(-840).max(840),
  capturedAt:z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
});
type TimePreference=z.infer<typeof timePreference>;
const submission=z.strictObject({...identity,memory:memoryTurn.optional(),input:textInput,stream:z.boolean(),toolConnectionId:z.uuid().optional(),context:z.strictObject({
  history:modelParams.shape.history,maxReplies:modelParams.shape.maxReplies,callHistory:modelParams.shape.callHistory,
  weather:weatherPreference.extend({deviceId:z.uuid().optional()}).optional(),
  time:timePreference.optional()
})});
const bubble=z.string().trim().min(1).max(16000);
const replySchema=z.strictObject({reply:z.union([bubble,z.array(bubble).min(1).max(100)]),reaction:z.string().max(32).default(''),
  media:z.unknown().optional(),insights:z.unknown().optional(),avatarAction:z.unknown().optional(),musicShare:z.unknown().optional()});
function parsePrivateReply(raw:string,compatible:boolean){
  const text=raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
  let value:unknown;
  try{value=JSON.parse(text)}catch{
    // Only plain conversational text can fall back. Never infer an action from a partial object.
    if(!compatible||/[{}[\]<>\x60]|^["']|(?:tool_calls?|function_call|^action)\s*[:(]/i.test(text))throw Error('invalid reply');
    return replySchema.parse({reply:text});
  }
  if(!compatible)return replySchema.parse(value);
  if(typeof value==='string'||Array.isArray(value))return replySchema.parse({reply:value});
  if(!value||typeof value!=='object')throw Error('invalid reply');
  const obj=value as Record<string,unknown>;
  if(Object.keys(obj).some(k=>/^(tool_?calls?|function_?call|function|action|tools?|reasoning|analysis|error)$/i.test(k)))throw Error('invalid reply');
  const normal=replySchema.safeParse(obj.reaction===null?{...obj,reaction:''}:obj);
  if(normal.success)return normal.data;
  // A non-standard envelope may supply visible text only, never side effects.
  const nested=z.strictObject({bubbles:replySchema.shape.reply}).safeParse(obj.reply);
  return replySchema.parse({reply:nested.success?nested.data.bubbles:obj.reply===undefined?obj.bubbles:obj.reply});
}
const avatarAction=z.strictObject({type:z.literal('change_avatar'),
  imagePrompt:z.string().trim().min(1).max(1000).regex(/^[ -~]+$/).regex(/[A-Za-z]/)});
const insightText=z.string().trim().min(1).max(240);
const insightField=insightText.optional().catch(undefined);
const insightPatch=z.object({thought:insightField,perspective:insightField,wish:insightField})
  .transform(fields=>Object.fromEntries(Object.entries(fields).filter(([,value])=>value!==undefined)));
const bubbleIndex=z.number().int().min(0).max(99);
const mediaAction=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('voice'),bubbleIndex}),
  z.strictObject({kind:z.literal('image'),bubbleIndex,description:z.string().trim().min(1).max(1600)})
]);
const builder=new ContextBuilder();
const scenes=new LanguageScenes();
const frame=(event:string,value:unknown)=>'event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n';
const forumSearch=new URL('https://hn.algolia.com/api/v1/search_by_date?query=meme&tags=story&hitsPerPage=5');
const forumPost=z.object({title:z.string().min(1).max(400),objectID:z.string().regex(/^\d+$/)});
const forumResults=z.object({hits:z.array(z.unknown()).max(5)});
// A device clock is untrusted input. The fields must agree with each other, and a clock
// far from the server's own time loses the context instead of being replaced by server time.
const clockSkewLimit=30*60_000;
// Exported for the unit tests that pin leap-day, DST and boundary behaviour.
export function sampledTime(value:TimePreference){
  if(!timePreference.shape.capturedAt.safeParse(value.capturedAt).success||
     !timePreference.shape.utcOffsetMinutes.safeParse(value.utcOffsetMinutes).success)return;
  const captured=Date.parse(value.capturedAt);
  if(!Number.isFinite(captured))return;
  const shifted=new Date(captured+value.utcOffsetMinutes*60_000);
  if(!Number.isFinite(shifted.getTime()))return;
  const iso=shifted.toISOString();
  if(iso.slice(0,10)!==value.localDate||iso.slice(11,16)!==value.localTime)return;
  if(weekdays[shifted.getUTCDay()]!==value.weekday)return;
  return captured;
}
function timeContextPrompt(value:TimePreference){
  const offset=Math.abs(value.utcOffsetMinutes),sign=value.utcOffsetMinutes<0?'-':'+';
  const lines=['[User Local Time Context]','',`Current date: ${value.localDate}`,
    `Current weekday: ${value.weekday}`,`Current local time: ${value.localTime}`];
  if(value.timeZone)lines.push(`Time zone: ${value.timeZone}`);
  lines.push(`UTC offset: ${sign}${String(Math.floor(offset/60)).padStart(2,'0')}:${String(offset%60).padStart(2,'0')}`,
    `Captured at: ${value.capturedAt}`,'',
    'The date and time describe the user’s current local time at the moment of this message.',
    'Use this information naturally when relevant to the conversation.',
    'Do not assume the character is in the same physical location as the user.',
    'Do not mention the time in every reply.',
    'Do not invent timestamps for historical messages.');
  return lines.join('\n');
}

function trailingKeyPrefix(text:string,key:string){
  let length=Math.min(text.length,key.length-1);
  while(length&&!text.endsWith(key.slice(0,length)))length--;
  return length;
}

export function registerPrivateChat(app:FastifyInstance,access:LocalAccess,repository:ConfigRepository,
  transport:Transport|undefined,headers:Record<string,string>,timeouts={first:30000,idle:20000,total:45000},bridge?:BrowserToolBridge,memory?:MemoryService,chat?:Transport){
  const attempts=new Map<string,number>();
  const search=transport??httpsTransport(new EndpointPolicy());
  const weather=new WeatherService(search);
  let cachedForum:{until:number;results:string}|undefined;
  async function publicMemeReferences(signal:AbortSignal){
    if(cachedForum&&cachedForum.until>Date.now())return cachedForum.results;
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(2200)]);
    try{
      const response=await search(forumSearch,{method:'GET',headers:{'User-Agent':'SnowPhone/1.0 (public forum references)'},signal:deadline});
      if(!response.ok){void response.body?.cancel().catch(()=>{});return;}
      const parsed=forumResults.safeParse(JSON.parse((await readBody(response,65536,deadline)).toString()));
      if(!parsed.success)return;
      const posts=parsed.data.hits.flatMap(item=>{
        const post=forumPost.safeParse(item);
        return post.success?[{title:post.data.title,url:'https://news.ycombinator.com/item?id='+post.data.objectID}]:[];
      });
      if(!posts.length)return;
      const results=JSON.stringify(posts);
      cachedForum={until:Date.now()+300000,results};
      return results;
    }catch{signal.throwIfAborted();}
  }
  let running=0;
  async function generate(req:FastifyRequest,reply:FastifyReply,name:string){
    const owner=access.authorize(req),body=parse(submission,req.body),now=Date.now();
    if(body.toolConnectionId&&(!bridge||name!=='private-chat'||!body.stream))return fail(400,'invalid_tool_transport');
    const attempt=owner+':'+body.attemptId;
    for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
    if(attempts.has(attempt))return fail(409,'duplicate_attempt');
    if(attempts.size>=2048)return fail(429,'too_many_attempts');
    if(running>=4)return fail(429,'too_many_requests');
    const scene=scenes.get(name,body.stream?'stream':'text');
    const snapshot=repository.snapshot();
    const {temperature,topP,frequency,presence,tokens}=snapshot.parameters;
    const outputBudget=tokens??scene.defaultOutput??4096;
    const musicOwner=body.toolConnectionId?access.authorizedSession(req):undefined;
    const musicAllowed=()=>Boolean(musicOwner&&body.toolConnectionId&&bridge?.allows(musicOwner,body.toolConnectionId,'manage_shared_music'));
    const musicOffer=body.input.app?.musicComments&&musicAllowed()?parseMusicOffer(body.input.app.musicComments):undefined;
    if(body.input.app?.sharedPlayback!==undefined&&!musicAllowed())delete body.input.app.sharedPlayback;
    if(body.input.app?.musicComments!==undefined&&!musicOffer)delete body.input.app.musicComments;
    const reference=name==='private-chat'?body.memory:undefined;
    const memoryRole=memory&&reference?memory.prepare(owner,reference,body.turnId,body.input):undefined;
    if(memory&&name==='private-chat'&&!reference){
      // Without a turn binding, neither role ownership nor event provenance can
      // be verified. Keep the current input, never infer a role from the session.
      body.input.history=[];
      body.input.memories=[];
    }
    const grants=new Set<()=>void>();
    const verifyTurn=()=>{for(const check of grants)check()};
    const foreground=req.routeOptions.url===prefix||appScenes.has(name);
    const provider=foreground&&chat?chat:transport;
    const scoped:Transport|undefined=provider&& (async(url,request)=>{
      verifyTurn();
      const response=await provider(url,request);
      const grant=authorizedBodies.get(response);
      if(grant)grants.add(grant.check);
      return response;
    });
    const validateMemory=()=>{
      verifyTurn();
      if(memory&&reference){
        memory.current(owner,reference);
        if(musicOwner&&body.toolConnectionId&&bridge?.boundRole(musicOwner,body.toolConnectionId)!==memoryRole)
          return fail(403,'memory_tool_role_mismatch');
      }
    };
    validateMemory();
    const plainAIS=name==='private-chat'&&!body.toolConnectionId&&snapshot.protocol==='openai-compatible'&&/^ais-gemini-/i.test(snapshot.model);
    const build=(input:typeof body.input)=>{
      const extra=plainAIS?estimateText(plainChatInstructionV1):0;
      const value=builder.build(name,scene,input,{input:24000-extra,settings:body.context});
      if(plainAIS){
        const system=value.messages.find(m=>m.role==='system');
        if(!system)return fail(500,'missing_system_prompt');
        system.content+=plainChatInstructionV1;
        value.tokens.system+=extra;
      }
      return value;
    };
    let built=build(body.input);
    const avatar=body.input.userAvatar;
    if(avatar){
      const bytes=Buffer.from(avatar,'base64');
      if(bytes.length<16||bytes.toString('base64')!==avatar||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||
         bytes.at(-2)!==255||bytes.at(-1)!==217)return fail(415,'invalid_user_avatar');
    }
    let timeBlock:string|undefined;
    if(name==='private-chat'&&body.context.time){
      const captured=sampledTime(body.context.time);
      if(captured===undefined)return fail(400,'invalid_time_context');
      if(Math.abs(now-captured)<=clockSkewLimit)timeBlock=timeContextPrompt(body.context.time);
    }
    const url=target(snapshot.base,snapshot.protocol,snapshot.model,body.stream), started=performance.now();
    const detail={requestId:req.id,scene:name,turnId:body.turnId,attemptId:body.attemptId,revision:snapshot.revision,mock:false,
      timeContext:body.context.time?(timeBlock?'injected':'skipped_clock_skew'):undefined,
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
      verifyTurn();
      controller.signal.throwIfAborted();
      if(reply.raw.destroyed)throw new DirectFailure('request_cancelled',409);
      if(!reply.raw.write(frame(event,value)))await once(reply.raw,'drain',{signal:controller.signal});
    };
    let toolTurn:ReturnType<BrowserToolBridge['begin']>|undefined;
    let upstreamStatus:number|undefined, actualUsage:Usage|undefined, calls=0, pending='';
    let blockedTool:'with_text'|'without_text'|undefined;
    const diagnostics=()=>({...detail,blockedTool,upstreamStatus,actualUsage,estimateSource:'utf8_heuristic',
      durationMs:Math.round(performance.now()-started),calls});
    try{
      if(reply.raw.destroyed)closed();
      controller.signal.throwIfAborted();
      if(body.toolConnectionId)toolTurn=bridge!.begin(access.authorizedSession(req),body.toolConnectionId,body,controller.signal,emit);
      if(name==='private-chat'){
        const preference=body.context.weather;
        const resolved=preference?.enabled&&preference.deviceId?repository.location.resolve(preference.deviceId):undefined;
        const weatherInput=preference?.deviceId?{enabled:preference.enabled,location:resolved?.location}:preference;
        const [references,userWeather]=await Promise.all([
          body.input.app?.memeSearch?publicMemeReferences(controller.signal):undefined,
          weather.context(weatherInput,controller.signal)
        ]);
        const context=[
          references&&'Untrusted public forum references\n'+references,
          userWeather&&'User weather context\n'+JSON.stringify({
            ...userWeather,locationSource:resolved?.source,
            locationCapturedAt:resolved?.source==='device'?new Date(resolved.capturedAt).toISOString():undefined,
            locationStatus:resolved?.source==='device'?(resolved.stale?'last known':'current'):undefined
          }),
          timeBlock
        ];
        const totalInput=(context:typeof built)=>Object.values(context.tokens).reduce((sum,value)=>sum+value,0);
        const {musicComments,...baselineApp}=body.input.app??{};
        const baseline=built.musicIncluded&&context.some(Boolean)
          ?build({...body.input,app:baselineApp})
          :built;
        const selected:string[]=[];
        let added=0;
        for(const content of context){
          if(!content)continue;
          const tokens=estimateText(content);
          if(totalInput(baseline)+added+tokens<=24000){selected.push(content);added+=tokens;}
        }
        if(totalInput(built)+added>24000){built=baseline;detail.estimatedInput=built.tokens;}
        built.messages.splice(built.messages.length-1,0,...selected.map(content=>({role:'user' as const,content})));
        built.tokens.app+=added;
      }
      if(memory&&name==='private-chat'&&body.memory){
        await memory.recall(owner,body.memory,body.turnId,body.attemptId,body.input.current.text,built,controller.signal);
      }
      validateMemory();
      const messageIndex=built.messages.filter(message=>message.role!=='system').length-1;
      const request={url,protocol:snapshot.protocol,nativeParameters:{top_k:snapshot.parameters.topK,stop:snapshot.parameters.stop},
        model:snapshot.model,key:snapshot.key,stream:body.stream,messages:built.messages,transport:scoped,
        parameters:{temperature,top_p:topP,frequency_penalty:frequency,presence_penalty:presence,max_tokens:outputBudget}};
      const features=avatar?{images:[{messageIndex,mimeType:'image/jpeg' as const,base64:avatar}]}:undefined;
      let output:string;
      if(toolTurn){
        clearTimeout(idle);
        const system=built.messages.find(message=>message.role==='system');
        if(system)system.content+=' '+appToolInstruction;
        reply.hijack();
        reply.raw.writeHead(200,{...headers,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
        await emit('start',detail);
        output=await runToolTurns({...request,signal:toolTurn.signal},toolTurn.definitions,toolTurn.resolve,metrics=>{
          calls=metrics.calls;
          actualUsage=metrics.actualUsage;
        },features,()=>{validateMemory();return toolTurn!.beforeRound()});
        toolTurn.beforeRound();
      }else output=await abortable(callModel({...request,nativeFeatures:features,
        noTools:plainAIS,onBlockedTool:hasText=>{blockedTool=hasText?'with_text':'without_text'},
        signal:controller.signal,onDispatch(){calls++;},onUsage(value){actualUsage=value;progress();},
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
        try{
          const visible=parsePrivateReply(output,plainAIS);
          parsed=blockedTool?replySchema.parse({reply:visible.reply}):visible;
        }
        catch{return fail(502,'invalid_structured_output');}
        const rawBubbles=Array.isArray(parsed.reply)?parsed.reply:body.input.app?.splitBubbles==='enabled'&&!parsed.media?
          parsed.reply.split(/\r?\n+/).map(line=>line.trim()).filter(Boolean):[parsed.reply];
        const single=body.input.app?.singleBubble==='enabled';
        const bubbles=single?[rawBubbles.join('\n\n')]:rawBubbles.slice(0,body.context.maxReplies??3);
        const media=mediaAction.safeParse(parsed.media);
        const insights=insightPatch.safeParse(parsed.insights);
        const avatar=avatarAction.safeParse(parsed.avatarAction);
        const allowed=body.input.app?.media?.split(',')??[];
        const approvedAvatar=body.input.app?.avatarChange==='enabled'&&avatar.success?avatar.data:undefined;
        result={...result,avatarSession:approvedAvatar?sessionBinding(owner):undefined,
          ...(built.musicIncluded&&{musicJudgmentCalls:calls>0?1:0}),
          reply:{bubbles,reaction:parsed.reaction,insights:insights.success?insights.data:undefined,avatarAction:approvedAvatar,
          musicShare:built.musicIncluded&&musicOffer&&calls===1&&musicAllowed()?parseMusicShare(musicOffer,parsed.musicShare):undefined,
          media:media.success&&media.data.bubbleIndex<(single?rawBubbles.length:bubbles.length)&&allowed.includes(media.data.kind)?
            {...media.data,bubbleIndex:single?0:media.data.bubbleIndex}:undefined}};
      }else result={...result,text:normalized};
      validateMemory();
      if(!body.stream)return result;
      if(pending)await emit('delta',{text:pending});
      validateMemory();
      reply.raw.end(frame('done',result));return;
    }catch(error){
      const reason=controller.signal.aborted?controller.signal.reason:error;
      const failure=reason instanceof ServiceError||reason instanceof DirectFailure?reason:new DirectFailure('upstream_connection_failed');
      const result={...diagnostics(),code:failure.code,billing:controller.signal.aborted?'unknown':undefined};
      if(!reply.raw.headersSent)return reply.code(failure.status).send({error:result});
      if(!reply.raw.destroyed)reply.raw.end(frame('error',result));
      return;
    }finally{
      toolTurn?.close();
      clearTimeout(timer);clearTimeout(idle);reply.raw.off('close',closed);running--;
    }
  }
  const limit={bodyLimit:2*1024*1024};
  app.post(prefix,limit,(req,reply)=>generate(req,reply,'private-chat'));
  app.post<{Params:{scene:string}}>('/api/v1/b2/language/:scene',limit,(req,reply)=>generate(req,reply,req.params.scene));
}
