import {DirectFailure} from '../direct-failure.ts';
export {DirectFailure} from '../direct-failure.ts';
import {z} from 'zod';
import type {ModelTrace,ModelRound} from './round-trace.ts';
import {ServiceError} from '../contracts.ts';
import {parseOpenAIStream,usage} from './openai-stream.ts';
import type {Message,Usage} from '../contracts.ts';
import {EndpointPolicy, httpsTransport, readBody} from '../upstream.ts';
import type {Transport} from '../upstream.ts';

import {nativeBase,nativeTarget,nativeHeaders,nativeBody,nativeResponse,readNativeStream} from './native.ts';
import type {NativeFeatures,Protocol} from './native.ts';

export function target(base:string,protocol:Protocol,model:string,stream:boolean){
  return protocol==='openai-compatible'?endpoint(base):nativeTarget(base,protocol,model,stream);
}
export function configBase(base:string,protocol:Protocol){
  return protocol==='openai-compatible'?new URL('../',endpoint(base)):nativeBase(base,protocol);
}
export function modelsTarget(base:string,protocol:Protocol){
  return new URL('models',configBase(base,protocol));
}

export function endpoint(base: string) {
  const url = new EndpointPolicy().base(base);
  if (/\/(models|responses)\/$/i.test(url.pathname)) throw new ServiceError(422, 'invalid_api_base');
  return new URL('chat/completions', url);
}

export function redact(value: string, key: string) {
  return key ? value.replaceAll(key, '[redacted]') : value;
}

export function displayEndpoint(url: URL, key: string) {
  const path = url.pathname.split('/').map(part => /^(?:sk[-_]|key[-_]|token[-_])|^[a-z0-9_-]{32,}$/i.test(part)
    ? '[redacted]' : part).join('/');
  return redact(url.origin + path + (url.search==='?alt=sse'?url.search:''), key);
}

const failureCodes: Record<number, string> = {
  401:'upstream_authentication_failed', 402:'upstream_payment_required', 403:'upstream_permission_denied',
  404:'upstream_endpoint_or_model_unknown', 429:'upstream_rate_limited', 521:'upstream_origin_unavailable'
};
const modelMissing = new Set(['model_not_found','model_does_not_exist','model_not_exist']);
const endpointMissing = new Set(['route_not_found','endpoint_not_found','path_not_found']);

async function payload(response: Response, signal: AbortSignal, limit = 256 * 1024): Promise<unknown> {
  const bytes = await readBody(response, limit, signal);
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new DirectFailure('invalid_upstream_json'); }
}

const envelope = z.object({error:z.object({code:z.string().nullish(),type:z.string().nullish(),message:z.string().nullish(),param:z.unknown().optional()})}).safeParse;
const generationFields=new Set(['max_tokens','max_completion_tokens','temperature','top_p','frequency_penalty','presence_penalty']);
function safeMessage(message:string, key:string) {
  const clean=redact(message,key)
    .replaceAll(encodeURIComponent(key),'[redacted]')
    .replaceAll(JSON.stringify(key).slice(1,-1),'[redacted]')
    .replace(/\b(?:bearer|basic)\s+[^\s,;]+/gi,'[redacted]')
    .replace(/\b(?:authorization|api[-_ ]?key|token|secret|cookie|password)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,'[redacted]')
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi,'[redacted URL]')
    .replace(/\b(?:sk|key|token)[-_][\w.-]+|\b[A-Za-z0-9_+/=-]{32,}/gi,'[redacted]')
    .replace(/[\p{Cc}\p{Cf}<>]/gu,' ').replace(/\s+/g,' ').trim();
  return Array.from(clean).slice(0,240).join('')||undefined;
}
// Keep only Gemini's opaque continuation field, never arbitrary provider metadata.
const extra_content=z.object({google:z.object({thought_signature:z.string().min(1)})}).optional().catch(undefined);
const gatewayCodes=new Set(['service_unavailable','server_error','server_is_overloaded','model_not_found',
  'no_available_channel','invalid_request_error','invalid_function_parameters','unsupported_parameter','unsupported_value','rate_limit_exceeded']);
const badRequestCodes=new Set([...gatewayCodes,'invalid_value','invalid_type','invalid_parameter','invalid_model',
  'context_length_exceeded','invalid_json','invalid_tool_call','invalid_request','missing_required_parameter',
  'invalid_json_schema','unknown_parameter','string_above_max_length','array_above_max_length','content_policy_violation']);
const badRequestFields=new Set([...generationFields,'model','tools','tool_choice','input','messages','stream',
  'stream_options','max_output_tokens','parallel_tool_calls','reasoning','reasoning_effort','response_format','text','store']);
const openAIWireCall=z.object({extra_content,id:z.string().min(1),type:z.literal('function'),function:z.object({name:z.string().min(1),arguments:z.string()})});
const fragment=z.object({extra_content,index:z.number().int().min(0).max(31),id:z.string().optional(),type:z.literal('function').optional(),function:z.object({name:z.string().optional(),arguments:z.string().optional()}).optional()});
// Some compatible streams mark argument-only continuations with a null type.
// They cannot establish a tool identity or supply any additional fields.
const argumentTail=z.strictObject({
  index:z.number().int().min(0).max(31),type:z.null(),
  function:z.strictObject({arguments:z.string().min(1)})
});
const streamFragment=z.union([fragment,argumentTail]);
const completion = z.object({choices:z.array(z.object({
  message:z.object({content:z.string().nullable().optional(),tool_calls:z.array(openAIWireCall).max(32).nullish()}),finish_reason:z.string().nullable().optional()
})).min(1),usage:z.unknown().optional()});

const strictResponse=(protocol:Protocol,value:unknown)=>{
  const text=z.object({text:z.string()}).strict();
  const schema=protocol==='openai-compatible'?z.object({choices:z.array(z.object({
    message:z.object({role:z.literal('assistant').optional(),content:z.string(),refusal:z.null().optional()}).strict(),
    finish_reason:z.literal('stop').optional()})).length(1)}):
    protocol==='gemini-native'?z.object({candidates:z.array(z.object({
      content:z.object({parts:z.array(text).length(1)}),finishReason:z.literal('STOP').optional()})).length(1)}):
    z.object({content:z.array(text.extend({type:z.literal('text')})).length(1),stop_reason:z.literal('end_turn').optional()});
  if(!schema.safeParse(value).success)throw new DirectFailure('invalid_upstream_reply');
};
export function toolEndpoint(url:URL,model:string,protocol:Protocol){
  return protocol==='openai-compatible'&&url.href==='https://api.openai.com/v1/chat/completions'&&/^gpt-6(?:[.-]|$)/i.test(model)
    ?new URL('/v1/responses',url):url;
}

// Responses keeps state only inside this tool loop. Never persist response IDs or reasoning.
function responsesBody(model:string,stream:boolean,turns:Message[],features:NativeFeatures,limit?:number){
  const history=features.history??(features.continuation?[features.continuation]:[]);
  let index=0;
  const messages=turns.map(message=>{
    if(message.role==='system')return message;
    const position=index++;
    const images=features.images?.filter(image=>image.messageIndex===position);
    return images?.length?{role:message.role,content:[{type:'input_text',text:message.content},
      ...images.map(image=>({type:'input_image',image_url:'data:'+image.mimeType+';base64,'+image.base64}))]}:message;
  });
  const input=[...messages,...history.flatMap(turn=>{
    const items=turn.assistant[0]?.responseItems;
    if(!Array.isArray(items))throw new DirectFailure('invalid_tool_results');
    const prior=items.map(item=>item.type==='message'
      ?{role:'assistant',phase:item.phase??undefined,content:item.content.map((part:{text:string})=>part.text).join('')}
      :item);
    return [...prior,...turn.results.map(result=>({
      type:'function_call_output',call_id:result.id,output:JSON.stringify(result.value)
    }))];
  })];
  return {model,input,stream,store:false,max_output_tokens:limit,
    tools:features.tools?.map(tool=>({type:'function',name:tool.name,description:tool.description,
      parameters:tool.inputSchema,strict:false}))};
}

const responseItem=z.discriminatedUnion('type',[
  z.object({type:z.literal('reasoning'),encrypted_content:z.string().min(1).nullish(),
    summary:z.array(z.object({type:z.literal('summary_text'),text:z.string()})).default([])}),
  z.object({type:z.literal('message'),role:z.literal('assistant'),phase:z.enum(['commentary','final_answer']).nullish(),
    content:z.array(z.object({type:z.literal('output_text'),text:z.string()}))}),
  z.object({type:z.literal('function_call'),call_id:z.string().min(1),name:z.string().min(1),arguments:z.string(),
    status:z.literal('completed').optional()})
]);
const responseResult=z.object({status:z.literal('completed'),output:z.array(responseItem),usage:z.record(z.string(),z.unknown()).nullish()});
async function readResponses(response:Response,signal:AbortSignal,stream:boolean){
  if(!stream)return payload(response,signal);
  let terminal:unknown;
  await readNativeStream(response,signal,frame=>{
    if(terminal!==undefined)throw new DirectFailure('invalid_upstream_reply');
    if(frame.type==='response.incomplete')throw new DirectFailure('upstream_output_truncated');
    if(frame.type==='response.failed'||frame.type==='error')throw new DirectFailure('upstream_failed');
    // The terminal event contains all items, including complete function arguments.
    if(frame.type==='response.completed'&&'response' in frame)terminal=frame.response;
  },()=>terminal!==undefined,true);
  return terminal;
}

interface MeterRound {
  tool:boolean;
  wrap(send:Transport):Transport;
  observe(raw:unknown):void;
  finish(success:boolean,uncertain?:boolean):void;
}
interface ModelMeter {
  // Meter the exact provider payload after protocol-specific serialization.
  round(messages:Message[],features:Omit<NativeFeatures,'tools'>&{tools:ReturnType<typeof serializeModel>['tools']}):MeterRound;
  trace(rounds:readonly ModelRound[]):void;
}

type ModelRequest={
  onTextLimit?:(text:string,tools:boolean,usage:unknown)=>boolean;
  onTarget?:(url:URL)=>void;
  textOnly?:(bytes:number,output:number)=>Message[]|undefined;
  meter?:ModelMeter;
  trace?:ModelTrace;
  url: URL; model: string; key: string; stream: boolean; signal: AbortSignal; transport?: Transport;
  onHeaders: (status: number) => void|Promise<void>; onProgress: (delta: string) => void|Promise<void>;
  messages?: Message[]; protocol?:Protocol; nativeFeatures?:NativeFeatures; onToolTurn?:(parts:Record<string,unknown>[])=>void; nativeParameters?:{top_k?:number;stop?:string[]};
  strictSingle?:boolean;
  agentBudget?:{model:(bytes:number,output:number)=>void;observe:(usage:Usage)=>void};
  noTools?:boolean;
  onBlockedTool?:(hasText:boolean)=>void;
  onDispatch?:(bytes:number)=>void;
  onUsage?: (value:Usage) => void;
  parameters?: Record<'temperature'|'top_p'|'frequency_penalty'|'presence_penalty'|'max_tokens',number|undefined>;
};

function serializeModel({url,model,stream,parameters,messages,protocol='openai-compatible',nativeParameters,
  nativeFeatures,onToolTurn,noTools,meter}:ModelRequest){
  const turns=messages??[{role:'user' as const,content:'Reply with OK.'}];
  let messageIndex=0;
  const openAIMessages=protocol==='openai-compatible'&&nativeFeatures?.images?.length?turns.map(message=>{
    if(message.role==='system')return message;
    const position=messageIndex++;
    const associated=nativeFeatures.images!.filter(image=>image.messageIndex===position);
    return associated.length?{role:message.role,content:[{type:'text',text:message.content},...associated.map(image=>({
      type:'image_url',image_url:{url:'data:'+image.mimeType+';base64,'+image.base64}
    }))]}:message;
  }):turns;
  const official=protocol==='openai-compatible' && url.origin==='https://api.openai.com';
  const reasoning=official && /^(?:gpt-[56]|o[134])(?:[.-]|$)/i.test(model);
  const textOnly=noTools&&!onToolTurn&&!nativeFeatures?.tools?.length;
  const generation=reasoning?{max_completion_tokens:parameters?.max_tokens}:{
    temperature:parameters?.temperature,top_p:parameters?.top_p,frequency_penalty:parameters?.frequency_penalty,
    presence_penalty:parameters?.presence_penalty,max_tokens:parameters?.max_tokens};
  const actual=nativeFeatures?.tools?.length||nativeFeatures?.history?.length||nativeFeatures?.continuation
    ?toolEndpoint(url,model,protocol):url;
  const responses=actual!==url&&nativeFeatures;
  const payload=responses?responsesBody(model,stream,turns,nativeFeatures,parameters?.max_tokens):protocol!=='openai-compatible'?nativeBody(protocol,model,turns,{...parameters,...nativeParameters},stream,nativeFeatures):{
    ...generation,
    model, messages:[...openAIMessages,...(nativeFeatures?.history??(nativeFeatures?.continuation?[nativeFeatures.continuation]:[])).flatMap(turn=>[
      ...turn.assistant,...turn.results.map(result=>({role:'tool',tool_call_id:result.id,content:JSON.stringify(result.value)}))
    ])],stream,tool_choice:textOnly?'none':undefined,
    response_format:textOnly?{type:'json_object'}:undefined,
    tools:nativeFeatures?.tools?.length?nativeFeatures.tools.map(tool=>({type:'function',function:{name:tool.name,description:tool.description,parameters:tool.inputSchema}})):undefined,
    stream_options:stream&&(meter||nativeFeatures?.tools?.length||nativeFeatures?.includeStreamUsage)?{include_usage:true}:undefined};
  return {body:Buffer.from(JSON.stringify(payload)),official,responses,actual,tools:payload.tools};
}

export async function callModel(options:ModelRequest){
  let wire=serializeModel(options);
  const messages=options.textOnly?.(wire.body.length,options.parameters?.max_tokens??4096);
  if(messages){
    options={...options,messages,nativeFeatures:{...options.nativeFeatures,tools:undefined},onToolTurn:undefined};
    wire=serializeModel(options);
  }
  const round=options.meter?.round(options.messages??[{role:'user',content:'Reply with OK.'}],{...options.nativeFeatures,tools:wire.tools});
  const timing=options.trace?.prepare(options.nativeFeatures?.tools?.length??0);
  try{
    const value=await performModel(options,wire,round,timing);
    timing?.completed();
    round?.finish(true);
    return value;
  }catch(error){
    const code=(error as {code?:string})?.code;
    round?.finish(false,options.signal.aborted||code==='provider_stream_incomplete'||code==='upstream_stream_incomplete');
    throw error;
  }finally{timing?.finish();}
}

async function performModel({onTarget,onTextLimit,agentBudget,strictSingle,noTools,onBlockedTool,key,stream,signal,transport,onHeaders,onProgress,
  parameters,onUsage,protocol='openai-compatible',nativeFeatures,onToolTurn,onDispatch}:ModelRequest,wire:ReturnType<typeof serializeModel>,round?:MeterRound,timing?:ReturnType<ModelTrace['prepare']>){
  // This request's explicitly confirmed URL is the only target. Transport validates and pins public DNS.
  const upstream=transport??httpsTransport(new EndpointPolicy());
  const send=round?.wrap(upstream)??upstream;
  const {body,official,responses,actual:url}=wire;
  onTarget?.(url);
  signal.throwIfAborted();
  if(agentBudget){
    agentBudget.model(body.length,parameters?.max_tokens??4096);
    const report=onUsage;
    onUsage=value=>{report?.(value);agentBudget.observe(value);};
  }
  timing?.dispatch();
  onDispatch?.(body.byteLength);
  const response = await send(url,{method:'POST',headers:{
    ...(protocol==='openai-compatible'?{Authorization:'Bearer '+key}:nativeHeaders(protocol,key)),'Content-Type':'application/json','Content-Length':String(body.length)
  },body,signal,onConnected:timing?.onConnected,onSent:timing?.onSent});
  timing?.headers(response.status);
  try { await onHeaders(response.status); }
  catch(error){void response.body?.cancel().catch(()=>{});throw error;}
  if (!response.ok) {
    let code = response.status>=300&&response.status<400?'provider_redirect':failureCodes[response.status]??'upstream_failed';
    let message: string|undefined;
    const upstream:NonNullable<DirectFailure['upstream']>={upstreamStatus:response.status};
    if(response.status===400)upstream.upstreamCode='unclassified';
    if (response.headers.get('content-type')?.toLowerCase().includes('json')) {
      try {
        const error = envelope(await payload(response,signal,8192));
        if (error.success) {
          const {code: supplierCode, type, message:rawMessage,param} = error.data.error;
          if(response.status===400){
            upstream.upstreamCode=[supplierCode,type].find(v=>v&&badRequestCodes.has(v))??'unclassified';
            const root=typeof param==='string'?param.split(/[.\[]/,1)[0]:'';
            if(badRequestFields.has(root))upstream.upstreamParam=root;
          }else if(official && (supplierCode==='unsupported_parameter'||supplierCode==='unsupported_value')){
            upstream.upstreamCode=supplierCode;
            if(typeof param==='string'&&generationFields.has(param))upstream.upstreamParam=param;
          }
          if(protocol==='openai-compatible'&&url.origin==='https://11lab.cn'&&supplierCode&&gatewayCodes.has(supplierCode)){
            upstream.upstreamCode=supplierCode;
            if(typeof param==='string'&&(generationFields.has(param)||['tools','messages','tool_choice','stream'].includes(param)))
              upstream.upstreamParam=param;
          }
          if (response.status===404) {
            if ([supplierCode,type].some(value=>modelMissing.has(value ?? ''))) code='upstream_model_not_found';
            else if ([supplierCode,type].some(value=>endpointMissing.has(value ?? ''))) code='upstream_endpoint_not_found';
          }
          if(rawMessage&&response.status!==400)message=safeMessage(rawMessage,key);
        }
      } catch { signal.throwIfAborted(); }
    } else void response.body?.cancel().catch(()=>{});
    throw new DirectFailure(code,[402,429].includes(response.status)?response.status:502,message,upstream);
  }

  if(stream&&!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')){
    void response.body?.cancel().catch(()=>{});
    throw new DirectFailure('upstream_expected_sse');
  }
  function deliverTools(parts:Record<string,unknown>[]){
    if(!onToolTurn)throw new DirectFailure('unexpected_tool_call');
    if(round)round.tool=true;
    onToolTurn(parts);
  }
  let reply = '';
  if(responses){
    const value=await readResponses(response,signal,stream);
    if((value as {status?:string})?.status==='incomplete')throw new DirectFailure('upstream_output_truncated');
    const parsed=responseResult.safeParse(value);
    if(!parsed.success)throw new DirectFailure('invalid_upstream_reply');
    const {output,usage:counts}=parsed.data;
    round?.observe(counts);
    const totals=usage({prompt_tokens:counts?.input_tokens,completion_tokens:counts?.output_tokens,total_tokens:counts?.total_tokens});
    if(totals)onUsage?.(totals);
    const calls=output.flatMap(item=>item.type==='function_call'?[{
      id:item.call_id,type:'function',function:{name:item.name,arguments:item.arguments}
    }]:[]);
    const texts=output.filter(item=>item.type==='message').filter(item=>item.phase!=='commentary');
    reply=texts.flatMap(item=>item.content.map(part=>part.text)).join('');
    if(calls.length){
      deliverTools([{role:'assistant',tool_calls:calls,responseItems:output}]);
    }else{
      if(strictSingle&&texts.length!==1)throw new DirectFailure('invalid_upstream_reply');
      if(!reply.trim())throw new DirectFailure('empty_upstream_reply');
      if(stream)await onProgress(redact(reply,key));
    }
    return redact(reply,key);
  }
  if(protocol!=='openai-compatible'){
    const deltas:string[]=[];
    const reader=nativeResponse(protocol,stream,delta=>{
      reply+=delta;
      if(stream)deltas.push(delta);
    },onUsage);
    if(stream){
      await readNativeStream(response,signal,async frame=>{
        round?.observe(frame.usageMetadata??frame.usage??frame.message?.usage);
        reader.frame(frame);
        for(const delta of deltas)await onProgress(delta);
        deltas.length=0;
      },reader.complete,protocol==='anthropic-native');
    }else{
      const data=await payload(response,signal);
      const frame=data as Parameters<typeof reader.frame>[0];
      round?.observe(frame?.usageMetadata??frame?.usage??frame?.message?.usage);
      reader.frame(frame);
      if(strictSingle&&!(onToolTurn&&reader.toolTurn()))strictResponse(protocol,data);
      if(!reader.complete())throw new DirectFailure('invalid_upstream_reply');
    }
    const toolTurn=reader.toolTurn();
    if(toolTurn)deliverTools(toolTurn);
    else if(!reply.trim())throw new DirectFailure('empty_upstream_reply');
    return redact(reply,key);
  }
  let wireCalls:z.infer<typeof openAIWireCall>[]=[];
  const established=new Set<number>(),continued=new Set<number>();
  let finish:string|null|undefined;
  if (stream) {
    let done = false;
    for await (const event of parseOpenAIStream(response,signal,round?value=>round.observe(value):undefined,
      (tail,tools,usage)=>onTextLimit?.(reply+tail,tools,usage)===true)) {
      if ('done' in event) done = true;
      if ('finish' in event) finish=event.finish;
      if ('toolFragments' in event) {
        const parts=z.array(streamFragment).min(1).max(32).safeParse(event.toolFragments);
        if(!parts.success||finish)throw new DirectFailure('invalid_upstream_reply');
        for(const part of parts.data){
          const prior=wireCalls[part.index];
          if(part.type===null){
            if(!prior||!established.has(part.index))throw new DirectFailure('invalid_upstream_reply');
            continued.add(part.index);
            prior.function.arguments+=part.function.arguments;
            continue;
          }
          if(!prior&&part.type==='function'&&part.id&&part.function?.name)established.add(part.index);
          if(prior&&(part.id||part.function?.name)){
            if(continued.has(part.index))throw new DirectFailure('invalid_upstream_reply');
            established.delete(part.index);
          }
          const call=wireCalls[part.index]??={id:'',type:'function',function:{name:'',arguments:''}};
          if(part.extra_content){
            if(call.extra_content&&call.extra_content.google.thought_signature!==part.extra_content.google.thought_signature)
              throw new DirectFailure('invalid_upstream_reply');
            call.extra_content=part.extra_content;
          }
          call.id+=part.id??'';
          call.function.name+=part.function?.name??'';
          call.function.arguments+=part.function?.arguments??'';
        }
      }
      if ('delta' in event) { reply += event.delta; await onProgress(event.delta); }
      if ('usage' in event) onUsage?.(event.usage);
    }
    if (!done) throw new DirectFailure('upstream_stream_incomplete');
  } else {
    const data=await payload(response,signal);
    round?.observe((data as {usage?:unknown})?.usage);
    const result = completion.safeParse(data);
    if (!result.success) throw new DirectFailure('invalid_upstream_reply');
    // Tool envelopes have their own validation below. Keep the original strict contract for final replies.
    if(strictSingle&&!(onToolTurn&&result.data.choices.length===1&&result.data.choices[0].finish_reason==='tool_calls'))
      strictResponse(protocol,data);
    const totals=usage(result.data.usage);
    if(totals)onUsage?.(totals);
    const choice=result.data.choices[0];
    reply=choice.message.content??'';
    wireCalls=choice.message.tool_calls??[];
    finish=choice.finish_reason;
    if(finish==='length'){
      const raw=data as {choices:{message:{function_call?:unknown}}[];usage?:unknown};
      const tools=raw.choices.length!==1||wireCalls.length>0||raw.choices[0].message.function_call!=null;
      if(!onTextLimit?.(reply,tools,raw.usage))throw new DirectFailure('upstream_output_truncated');
    }
  }
  if(wireCalls.length||finish==='tool_calls'){
    if(finish!=='tool_calls'||!z.array(openAIWireCall).min(1).safeParse(Array.from(wireCalls)).success)throw new DirectFailure('invalid_upstream_reply');
    if(!onToolTurn&&noTools&&onBlockedTool&&!nativeFeatures?.tools?.length){
      const hasText=Boolean(reply.trim());
      onBlockedTool(hasText);
      if(hasText)return redact(reply,key);
    }
    deliverTools([{role:'assistant',content:reply||null,tool_calls:wireCalls}]);
    return redact(reply,key);
  }
  if (!reply.trim()) throw new DirectFailure('empty_upstream_reply');
  return redact(reply,key);
}

export async function listModels(base:string,key:string,signal:AbortSignal,transport?:Transport,onHeaders?:(status:number)=>void,protocol:Protocol='openai-compatible') {
  const url=modelsTarget(base,protocol);
  const response=await (transport??httpsTransport(new EndpointPolicy()))(url,{
    method:'GET',headers:protocol==='openai-compatible'?{Authorization:'Bearer '+key}:nativeHeaders(protocol,key),signal
  });
  onHeaders?.(response.status);
  if(!response.ok){
    void response.body?.cancel().catch(()=>{});
    throw new DirectFailure(failureCodes[response.status]??'upstream_failed',502);
  }
  if(protocol==='gemini-native'){
    const data=z.object({models:z.array(z.object({name:z.string().max(200),supportedGenerationMethods:z.array(z.string()).optional()})).max(2000)}).safeParse(await payload(response,signal));
    if(!data.success)throw new DirectFailure('invalid_upstream_reply');
    return [...new Set(data.data.models.filter(model=>!model.supportedGenerationMethods||model.supportedGenerationMethods.includes('generateContent'))
      .map(model=>model.name.replace(/^models\//,'')).filter(id=>!id.includes(key)))];
  }
  const result=z.object({data:z.array(z.object({id:z.string().max(200)})).max(2000)}).safeParse(await payload(response,signal));
  if(!result.success)throw new DirectFailure('invalid_upstream_reply');
  return [...new Set(result.data.data.map(({id})=>id).filter(id=>!id.includes(key)))];
}
