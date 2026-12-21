import {z} from 'zod';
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

export class DirectFailure extends Error {
  constructor(readonly code: string, readonly status = 502, readonly upstreamMessage?: string) { super(code); }
}

async function payload(response: Response, signal: AbortSignal, limit = 256 * 1024): Promise<unknown> {
  const bytes = await readBody(response, limit, signal);
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new DirectFailure('invalid_upstream_json'); }
}

const envelope = z.object({error:z.object({code:z.string().optional(),type:z.string().optional(),message:z.string().optional()})}).safeParse;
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
const openAIWireCall=z.object({id:z.string().min(1),type:z.literal('function'),function:z.object({name:z.string().min(1),arguments:z.string()})});
const fragment=z.object({index:z.number().int().min(0).max(31),id:z.string().optional(),type:z.literal('function').optional(),function:z.object({name:z.string().optional(),arguments:z.string().optional()}).optional()});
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
export async function callModel({agentBudget,strictSingle,noTools,onBlockedTool,url, model, key, stream, signal, transport, onHeaders, onProgress, parameters, messages,onUsage,protocol='openai-compatible',nativeParameters,nativeFeatures,onToolTurn,onDispatch}: {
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
}) {
  // This request's explicitly confirmed URL is the only target. Transport validates and pins public DNS.
  const send = transport ?? httpsTransport(new EndpointPolicy());
  const turns=messages??[{role:'user' as const,content:'Reply with OK.'}];
  let messageIndex=0;
  const openAIMessages=protocol==='openai-compatible'&&nativeFeatures?.images?.length?turns.map(message=>{
    if(message.role==='system')return message;
    const associated=nativeFeatures.images!.filter(image=>image.messageIndex===messageIndex++);
    return associated.length?{role:message.role,content:[{type:'text',text:message.content},...associated.map(image=>({
      type:'image_url',image_url:{url:'data:'+image.mimeType+';base64,'+image.base64}
    }))]}:message;
  }):turns;
  const body = Buffer.from(JSON.stringify(protocol!=='openai-compatible'?nativeBody(protocol,model,turns,{...parameters,...nativeParameters},stream,nativeFeatures):{temperature:parameters?.temperature,top_p:parameters?.top_p,
    frequency_penalty:parameters?.frequency_penalty,presence_penalty:parameters?.presence_penalty,max_tokens:parameters?.max_tokens,
    model, messages:[...openAIMessages,...(nativeFeatures?.history??(nativeFeatures?.continuation?[nativeFeatures.continuation]:[])).flatMap(turn=>[
      ...turn.assistant,...turn.results.map(result=>({role:'tool',tool_call_id:result.id,content:JSON.stringify(result.value)}))
    ])],stream,tool_choice:noTools&&!onToolTurn&&!nativeFeatures?.tools?.length?'none':undefined,
    response_format:noTools&&!onToolTurn&&!nativeFeatures?.tools?.length?{type:'json_object'}:undefined,
    tools:nativeFeatures?.tools?.length?nativeFeatures.tools.map(tool=>({type:'function',function:{name:tool.name,description:tool.description,parameters:tool.inputSchema}})):undefined,
    stream_options:stream&&(nativeFeatures?.tools?.length||nativeFeatures?.includeStreamUsage)?{include_usage:true}:undefined}));
  signal.throwIfAborted();
  if(agentBudget){
    agentBudget.model(body.length,parameters?.max_tokens??4096);
    const report=onUsage;
    onUsage=value=>{report?.(value);agentBudget.observe(value);};
  }
  onDispatch?.(body.byteLength);
  const response = await send(url,{method:'POST',headers:{
    ...(protocol==='openai-compatible'?{Authorization:'Bearer '+key}:nativeHeaders(protocol,key)),'Content-Type':'application/json','Content-Length':String(body.length)
  },body,signal});
  try { await onHeaders(response.status); }
  catch(error){void response.body?.cancel().catch(()=>{});throw error;}
  if (!response.ok) {
    let code = response.status>=300&&response.status<400?'provider_redirect':failureCodes[response.status]??'upstream_failed';
    let message: string|undefined;
    if (response.headers.get('content-type')?.toLowerCase().includes('json')) {
      try {
        const error = envelope(await payload(response,signal,8192));
        if (error.success) {
          const {code: supplierCode, type, message:rawMessage} = error.data.error;
          if (response.status===404) {
            if ([supplierCode,type].some(value=>modelMissing.has(value ?? ''))) code='upstream_model_not_found';
            else if ([supplierCode,type].some(value=>endpointMissing.has(value ?? ''))) code='upstream_endpoint_not_found';
          }
          if(rawMessage)message=safeMessage(rawMessage,key);
        }
      } catch { signal.throwIfAborted(); }
    } else void response.body?.cancel().catch(()=>{});
    throw new DirectFailure(code,[402,429].includes(response.status)?response.status:502,message);
  }

  let reply = '';
  if(protocol!=='openai-compatible'){
    const deltas:string[]=[];
    const reader=nativeResponse(protocol,stream,delta=>{
      reply+=delta;
      if(stream)deltas.push(delta);
    },onUsage);
    if(stream){
      if(!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')){
        void response.body?.cancel().catch(()=>{});
        throw new DirectFailure('upstream_expected_sse');
      }
      await readNativeStream(response,signal,async frame=>{
        reader.frame(frame);
        for(const delta of deltas)await onProgress(delta);
        deltas.length=0;
      },reader.complete,protocol==='anthropic-native');
    }else{
      const data=await payload(response,signal);
      reader.frame(data as Parameters<typeof reader.frame>[0]);
      if(strictSingle&&!(onToolTurn&&reader.toolTurn()))strictResponse(protocol,data);
      if(!reader.complete())throw new DirectFailure('invalid_upstream_reply');
    }
    const toolTurn=reader.toolTurn();
    if(toolTurn){
      if(!onToolTurn)throw new DirectFailure('unexpected_tool_call');
      onToolTurn(toolTurn);
    }else if(!reply.trim())throw new DirectFailure('empty_upstream_reply');
    return redact(reply,key);
  }
  let wireCalls:z.infer<typeof openAIWireCall>[]=[];
  const established=new Set<number>(),continued=new Set<number>();
  let finish:string|null|undefined;
  if (stream) {
    if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
      void response.body?.cancel().catch(()=>{});
      throw new DirectFailure('upstream_expected_sse');
    }
    let done = false;
    for await (const event of parseOpenAIStream(response,signal)) {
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
    const result = completion.safeParse(data);
    if (!result.success) throw new DirectFailure('invalid_upstream_reply');
    // Tool envelopes have their own validation below. Keep the original strict contract for final replies.
    if(strictSingle&&!(onToolTurn&&result.data.choices.length===1&&result.data.choices[0].finish_reason==='tool_calls'))
      strictResponse(protocol,data);
    if (result.data.choices[0].finish_reason === 'length') throw new DirectFailure('upstream_output_truncated');
    const totals=usage(result.data.usage);
    if(totals)onUsage?.(totals);
    const choice=result.data.choices[0];
    reply=choice.message.content??'';
    wireCalls=choice.message.tool_calls??[];
    finish=choice.finish_reason;
  }
  if(wireCalls.length||finish==='tool_calls'){
    if(finish!=='tool_calls'||!z.array(openAIWireCall).min(1).safeParse(Array.from(wireCalls)).success)throw new DirectFailure('invalid_upstream_reply');
    if(!onToolTurn){
      if(noTools&&onBlockedTool&&!nativeFeatures?.tools?.length){
        const hasText=Boolean(reply.trim());
        onBlockedTool(hasText);
        if(hasText)return redact(reply,key);
      }
      throw new DirectFailure('unexpected_tool_call');
    }
    onToolTurn([{role:'assistant',content:reply||null,tool_calls:wireCalls}]);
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
