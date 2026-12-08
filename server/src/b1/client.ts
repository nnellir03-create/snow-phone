import {z} from 'zod';
import {GatewayError} from '../contracts.ts';
import {parseOpenAIStream,usage} from '../providers.ts';
import type {Message,Usage} from '../contracts.ts';
import {EndpointPolicy, httpsTransport, readBody} from '../upstream.ts';
import type {Transport} from '../upstream.ts';

export function endpoint(base: string) {
  const url = new EndpointPolicy([]).base(base);
  if (/\/(models|responses)\/$/i.test(url.pathname)) throw new GatewayError(422, 'invalid_api_base');
  return new URL('chat/completions', url);
}

export function redact(value: string, key: string) {
  return key ? value.replaceAll(key, '[redacted]') : value;
}

export function displayEndpoint(url: URL, key: string) {
  const path = url.pathname.split('/').map(part => /^(?:sk[-_]|key[-_]|token[-_])|^[a-z0-9_-]{32,}$/i.test(part)
    ? '[redacted]' : part).join('/');
  return redact(url.origin + path, key);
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
const completion = z.object({choices:z.array(z.object({
  message:z.object({content:z.string()}),finish_reason:z.string().nullable().optional()
})).min(1),usage:z.unknown().optional()});

export async function callModel({url, model, key, stream, signal, transport, onHeaders, onProgress, parameters, messages,onUsage}: {
  url: URL; model: string; key: string; stream: boolean; signal: AbortSignal; transport?: Transport;
  onHeaders: (status: number) => void; onProgress: (delta: string) => void;
  messages?: Message[];
  onUsage?: (value:Usage) => void;
  parameters?: Record<'temperature'|'top_p'|'frequency_penalty'|'presence_penalty'|'max_tokens',number|undefined>;
}) {
  // This request's explicitly confirmed URL is the only target. Transport validates and pins public DNS.
  const send = transport ?? httpsTransport(new EndpointPolicy([]));
  const body = Buffer.from(JSON.stringify({temperature:parameters?.temperature,top_p:parameters?.top_p,
    frequency_penalty:parameters?.frequency_penalty,presence_penalty:parameters?.presence_penalty,max_tokens:parameters?.max_tokens,
    model, messages:messages??[{role:'user',content:'Reply with OK.'}],stream}));
  const response = await send(url,{method:'POST',headers:{
    Authorization:'Bearer '+key,'Content-Type':'application/json','Content-Length':String(body.length)
  },body,signal});
  onHeaders(response.status);
  if (!response.ok) {
    let code = failureCodes[response.status] ?? 'upstream_failed';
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
  if (stream) {
    if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
      void response.body?.cancel().catch(()=>{});
      throw new DirectFailure('upstream_expected_sse');
    }
    let done = false;
    for await (const event of parseOpenAIStream(response,signal)) {
      if ('done' in event) done = true;
      if ('delta' in event) { reply += event.delta; onProgress(event.delta); }
      if ('usage' in event) onUsage?.(event.usage);
    }
    if (!done) throw new DirectFailure('upstream_stream_incomplete');
  } else {
    const result = completion.safeParse(await payload(response,signal));
    if (!result.success) throw new DirectFailure('invalid_upstream_reply');
    if (result.data.choices[0].finish_reason === 'length') throw new DirectFailure('upstream_output_truncated');
    const totals=usage(result.data.usage);
    if(totals)onUsage?.(totals);
    reply = result.data.choices[0].message.content;
  }
  if (!reply.trim()) throw new DirectFailure('empty_upstream_reply');
  return redact(reply,key);
}

export async function listModels(base:string,key:string,signal:AbortSignal,transport?:Transport,onHeaders?:(status:number)=>void) {
  const url=new URL('models',new URL('../',endpoint(base)));
  const response=await (transport??httpsTransport(new EndpointPolicy([])))(url,{
    method:'GET',headers:{Authorization:'Bearer '+key},signal
  });
  onHeaders?.(response.status);
  if(!response.ok){
    void response.body?.cancel().catch(()=>{});
    throw new DirectFailure(failureCodes[response.status]??'upstream_failed',502);
  }
  const result=z.object({data:z.array(z.object({id:z.string().max(200)})).max(2000)}).safeParse(await payload(response,signal));
  if(!result.success)throw new DirectFailure('invalid_upstream_reply');
  return [...new Set(result.data.data.map(({id})=>id).filter(id=>!id.includes(key)))];
}
