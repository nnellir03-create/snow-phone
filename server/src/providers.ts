import {z} from 'zod';
import {Buffer} from 'node:buffer';
import {base64Bytes, fail, MAX_MEDIA_BYTES, GatewayError} from './contracts.ts';
import type {Message, Operation, Usage} from './contracts.ts';
import type {Profile} from './registry.ts';
import {abortable, CredentialStore, EndpointPolicy, httpsTransport, readBody} from './upstream.ts';
import type {Transport} from './upstream.ts';

export type StreamEvent = {delta: string} | {usage: Usage} | {done: true};
export type ProviderInput = {
  profile: Profile; scene: string; operation: Operation; signal: AbortSignal;
  apiKey?: string;
  messages?: Message[]; parameters?: Record<string, number>; text?: string;
  voiceId?: string; audio?: Buffer; mime?: string; postCount?: number; replyCount?: number;
};
export type ProviderResult = {text?: string; models?: string[]; media?: {base64: string; mime: string}; usage?: Usage};

export interface ProviderAdapter {
  readonly real: boolean;
  readonly operations: readonly Operation[];
  validate(profile: Profile, apiKey?: string): void;
  call(input: ProviderInput): Promise<ProviderResult>;
  stream?(input: ProviderInput): AsyncIterable<StreamEvent>;
}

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

async function getJson(response: Response, input: ProviderInput, max = 128 * 1024): Promise<Record<string, any>> {
  const data = await readBody(response, max, input.signal);
  let result: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(data.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    result = value as Record<string, unknown>;
  } catch { return fail(502, 'invalid_provider_output'); }
  if (result.error) throw new GatewayError(502, 'provider_failed', upstreamDiagnostic(response, result));
  return result;
}

const errorFields = z.object({
  status_code: z.union([z.number().int(), z.string().regex(/^[45]\d{2}$/)]).optional(),
  type: z.string().optional(), code: z.string().optional()
});
const errorEnvelope = errorFields.extend({error: errorFields.optional()});

function upstreamDiagnostic(response: Response, data?: unknown) {
  const parsed = errorEnvelope.safeParse(data);
  const details = parsed.success ? parsed.data : undefined;
  const reported = Number(details?.error?.status_code ?? details?.status_code);
  const ray = response.headers.get('cf-ray');
  return {
    status: response.status,
    ...(reported >= 400 && reported <= 599 && {reportedStatus: reported}),
    ...([details?.error?.type, details?.error?.code, details?.type, details?.code].includes('openai_error')
      && {errorType: 'openai_error' as const}),
    ...(ray && /^[a-f\d]{6,32}-[A-Z]{3}$/.test(ray) && {cfRay: ray})
  };
}

abstract class HttpProvider implements ProviderAdapter {
  readonly real = true;
  abstract readonly operations: readonly Operation[];
  private readonly transport: Transport;
  constructor(private readonly policy: EndpointPolicy, private readonly credentials: CredentialStore, transport?: Transport) {
    this.transport = transport ?? httpsTransport(policy);
  }

  validate(profile: Profile, apiKey?: string) {
    this.policy.check(profile.api);
    if (apiKey === undefined) this.credentials.require(profile.credentialRef);
    if (profile.capabilities.some(capability => !this.operations.includes(capability))) {
      fail(422, 'capability_unsupported');
    }
  }

  abstract call(input: ProviderInput): Promise<ProviderResult>;

  protected async send(input: ProviderInput, path: string, auth: 'bearer' | 'xi-api-key', body?: BodyInit, query?: URLSearchParams) {
    const base = this.policy.check(input.profile.api);
    const url = new URL(path, base);
    if (query) url.search = query.toString();
    const key = input.apiKey ?? this.credentials.require(input.profile.credentialRef);
    const headers: Record<string, string> = auth === 'bearer' ? {Authorization: 'Bearer ' + key} : {'xi-api-key': key};
    let bytes: Uint8Array | undefined;
    if (body !== undefined) {
      const encoded = new Response(body);
      headers['Content-Type'] = typeof body === 'string' ? 'application/json' : encoded.headers.get('content-type')!;
      bytes = new Uint8Array(await encoded.arrayBuffer());
      headers['Content-Length'] = String(bytes.byteLength);
    }
    const response = await this.transport(url, {method: body === undefined ? 'GET' : 'POST', headers, body: bytes, signal: input.signal});
    if (!response.ok) {
      let envelope: unknown;
      if (response.headers.get('content-type')?.toLowerCase().includes('json')) {
        try { envelope = JSON.parse((await readBody(response, 8192, input.signal)).toString('utf8')); }
        catch { input.signal.throwIfAborted(); }
      } else void response.body?.cancel().catch(() => {});
      const upstream = upstreamDiagnostic(response, envelope);
      if (response.status >= 300 && response.status < 400) throw new GatewayError(502, 'provider_redirect', upstream);
      if (response.status === 429) throw new GatewayError(429, 'provider_rate_limited', upstream);
      throw new GatewayError(502, 'provider_failed', upstream);
    }
    return response;
  }
}

export async function* parseOpenAIStream(response: Response, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  if (!response.body) return fail(502, 'invalid_provider_stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let buffer = '';
  let data: string[] = [];
  let bytes = 0;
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
        if (payload === '[DONE]') { yield {done: true}; return; }
        const event = JSON.parse(payload);
        if (!event || typeof event !== 'object' || event.error) return fail(502, 'invalid_provider_stream');
        if (event.choices?.[0]?.finish_reason === 'length') return fail(502, 'provider_output_truncated');
        const delta = event.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) yield {delta};
        const totals = usage(event.usage);
        if (totals) yield {usage: totals};
      }
    }
    decoder.decode();
    return fail(502, 'provider_stream_incomplete');
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof GatewayError) throw error;
    return fail(502, 'invalid_provider_stream');
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function modelIds(data: unknown, field: string) {
  const list = z.array(z.object({[field]: z.string().min(1).max(150)})).max(500).safeParse(data);
  if (!list.success) return fail(502, 'invalid_provider_output');
  return list.data.map(model => model[field]);
}

export class OpenAICompatibleProvider extends HttpProvider {
  readonly operations = ['models', 'text', 'stream', 'image'] as const;

  private completion(input: ProviderInput, stream: boolean) {
    const {profile, messages, parameters} = input;
    return this.send(input, 'chat/completions', 'bearer', JSON.stringify({
      model: profile.model, messages, ...parameters, ...(stream && {stream: true}),
      ...(stream && profile.streamUsage && {stream_options: {include_usage: true}})
    }));
  }

  async call(input: ProviderInput): Promise<ProviderResult> {
    if (input.operation === 'models') {
      const data = await getJson(await this.send(input, 'models', 'bearer'), input);
      return {models: modelIds(data.data, 'id')};
    }
    if (input.operation === 'image') {
      const data = await getJson(await this.send(input, 'images/generations', 'bearer', JSON.stringify({
        model: input.profile.model, prompt: input.text, n: 1,
        ...(input.profile.imageResponseFormat && {response_format: 'b64_json'})
      })), input, 3 * 1024 * 1024);
      const base64: unknown = data.data?.[0]?.b64_json;
      if (typeof base64 !== 'string') return fail(502, 'invalid_provider_output');
      const image = base64Bytes(base64, MAX_MEDIA_BYTES, 502);
      if (!image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return fail(502, 'invalid_media');
      return {media: {mime: 'image/png', base64}, usage: usage(data.usage)};
    }
    const data = await getJson(await this.completion(input, false), input, 1024 * 1024);
    const text: unknown = data.choices?.[0]?.message?.content;
    if (typeof text !== 'string') return fail(502, 'invalid_provider_output');
    return {text, usage: usage(data.usage)};
  }

  async *stream(input: ProviderInput) {
    const response = await this.completion(input, true);
    if (!response.headers.get('content-type')?.startsWith('text/event-stream')) {
      void response.body?.cancel().catch(() => {});
      return fail(502, 'invalid_provider_stream');
    }
    yield* parseOpenAIStream(response, input.signal);
  }
}

export class ElevenLabsProvider extends HttpProvider {
  readonly operations = ['models', 'stt', 'tts'] as const;

  async call(input: ProviderInput): Promise<ProviderResult> {
    if (input.operation === 'models') {
      const response = await this.send(input, 'models', 'xi-api-key');
      let data: unknown;
      try { data = JSON.parse((await readBody(response, 128 * 1024, input.signal)).toString('utf8')); }
      catch (error) {
        if (input.signal.aborted || error instanceof GatewayError) throw error;
        return fail(502, 'invalid_provider_output');
      }
      return {models: modelIds(data, 'model_id')};
    }
    if (input.operation === 'stt') {
      const form = new FormData();
      const extensions: Record<string, string> = {'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg'};
      form.set('file', new Blob([Uint8Array.from(input.audio!)], {type: input.mime}), 'recording.' + extensions[input.mime!]);
      form.set('model_id', input.profile.model);
      const data = await getJson(await this.send(input, 'speech-to-text', 'xi-api-key', form), input);
      if (typeof data.text !== 'string') return fail(502, 'invalid_provider_output');
      return {text: data.text};
    }
    const response = await this.send(input, 'text-to-speech/' + encodeURIComponent(input.voiceId!), 'xi-api-key',
      JSON.stringify({text: input.text, model_id: input.profile.model}), new URLSearchParams({output_format: 'mp3_44100_128'}));
    if (!response.headers.get('content-type')?.startsWith('audio/mpeg')) {
      void response.body?.cancel().catch(() => {});
      return fail(502, 'invalid_provider_output');
    }
    const audio = await readBody(response, MAX_MEDIA_BYTES, input.signal);
    if (!audio.length) return fail(502, 'invalid_provider_output');
    return {media: {base64: audio.toString('base64'), mime: 'audio/mpeg'}};
  }
}

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN5sAAAAASUVORK5CYII=';
export class MockProvider implements ProviderAdapter {
  readonly real = false;
  readonly operations = ['models', 'text', 'stream', 'image', 'stt', 'tts'] as const;
  validate() {}

  async call(input: ProviderInput): Promise<ProviderResult> {
    switch (input.operation) {
      case 'models': return {models: [input.profile.model]};
      case 'image': return {media: {base64: pixel, mime: 'image/png'}};
      case 'tts': {
        // A short silent PCM WAV, for offline playback and media plumbing tests.
        const wave = Buffer.alloc(60);
        wave.write('RIFF'); wave.writeUInt32LE(52, 4); wave.write('WAVEfmt ', 8);
        wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
        wave.writeUInt32LE(8000, 24); wave.writeUInt32LE(16000, 28); wave.writeUInt16LE(2, 32);
        wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(16, 40);
        return {media: {base64: wave.toString('base64'), mime: 'audio/wav'}};
      }
      case 'stt': return {text: '模拟转写'};
      default:
        if (input.scene === 'private-chat') return {text: JSON.stringify({reply:['模拟回复，雪。','这是第二个气泡。'],reaction:''})};
        if (input.scene === 'forum-generate') {
          const posts = Array.from({length: input.postCount ?? 1}, (_, index) => ({
            name: '模拟账号', handle: 'mock_' + index, bio: '', text: '模拟帖子',
            comments: Array.from({length: index === 0 ? input.replyCount ?? 0 : 0}, () => '模拟评论')
          }));
          return {text: JSON.stringify(posts)};
        }
        return {text: input.scene === 'model-test' ? 'OK' : '模拟回复，雪。'};
    }
  }
  async *stream(input: ProviderInput): AsyncGenerator<StreamEvent> {
    const {text} = await this.call(input);
    yield {delta: text!.slice(0, 3)};
    yield {delta: text!.slice(3)};
    yield {done: true};
  }
}
