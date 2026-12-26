import {z} from 'zod';
import {fail, ServiceError} from '../contracts.ts';
import type {Usage} from '../contracts.ts';
import {abortable,authorizedBodies} from '../upstream.ts';

export type StreamEvent = {delta: string} | {usage: Usage} | {done: true} | {toolFragments: unknown} | {finish: string};

const usageValues = z.object({
  prompt_tokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  completion_tokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  total_tokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
});
export function usage(data: unknown): Usage | undefined {
  const result = usageValues.safeParse(data);
  if (!result.success) return;
  const {prompt_tokens: input, completion_tokens: output, total_tokens: total} = result.data;
  if ([input, output, total].some(value => value !== undefined)) return {input, output, total};
}

export async function* parseOpenAIStream(response: Response, signal: AbortSignal, observe?:(raw:unknown)=>void,
  onLimit?:(tail:string,tools:boolean,usage:unknown)=>boolean): AsyncGenerator<StreamEvent> {
  if (!response.body) return fail(502, 'invalid_provider_stream');
  const guard=authorizedBodies.get(response);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let buffer = '';
  let data: string[] = [];
  let bytes = 0;
  let limited=false,tools=false;
  try {
    for (;;) {
      const chunk = await abortable(reader.read(), signal);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 1024 * 1024) return fail(502, 'provider_output_too_large');
      buffer += decoder.decode(chunk.value, {stream: true});
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        if (line || !data.length) continue;
        const payload = data.join('\n');
        data = [];
        if (payload === '[DONE]') {
          if(guard){
            guard.protocolDone();
            // A terminal SSE frame is not HTTP EOF. Hold the reservation while
            // draining, under the original abort signal and byte limit.
            for(;;){
              const tail=await abortable(reader.read(),signal);
              guard.check();
              if(tail.done)break;
              bytes+=tail.value.byteLength;
              if(bytes>1024*1024)return fail(502,'provider_output_too_large');
            }
          }
          signal.throwIfAborted();
          yield {done: true};return;
        }
        const event = JSON.parse(payload);
        if (!event || typeof event !== 'object' || event.error) return fail(502, 'invalid_provider_stream');
        if(observe&&event.usage){guard?.check();observe(event.usage);}
        const choice = event.choices?.[0];
        if(limited&&choice)return fail(502,'invalid_provider_stream');
        tools||=Boolean(event.choices?.length>1||choice?.delta?.tool_calls!=null||choice?.delta?.function_call!=null||choice?.finish_reason==='tool_calls');
        if (choice?.finish_reason === 'length') {
          const totals=usage(event.usage);
          if(totals){guard?.check();yield {usage:totals};}
          guard?.check();
          const tail=choice.delta?.content??'';
          if(typeof tail!=='string'||!onLimit?.(tail,tools,event.usage))return fail(502, 'provider_output_truncated');
          // Require the normal [DONE] terminator. Never release a tool fragment here.
          limited=true;
          if(tail)yield {delta:tail};
          continue;
        }
        if (choice?.delta?.tool_calls !== undefined) {guard?.check();yield {toolFragments: choice.delta.tool_calls};}
        if (choice?.finish_reason === 'tool_calls') {guard?.check();yield {finish: choice.finish_reason};}
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta) {guard?.check();yield {delta};}
        const totals = usage(event.usage);
        if (totals) {guard?.check();yield {usage: totals};}
      }
    }
    decoder.decode();
    return fail(502, 'provider_stream_incomplete');
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof ServiceError) throw error;
    return fail(502, 'invalid_provider_stream');
  } finally {
    void reader.cancel().catch(() => {});
  }
}
