import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import Fastify from 'fastify';
import type {FastifyReply, FastifyRequest} from 'fastify';
import {z} from 'zod';
import {BODY_LIMIT, MAX_MEDIA_BYTES, base64Bytes, fail, GatewayError, id, modelParams, parse,
  requestFields, section, textInput, turnId} from './contracts.ts';
import type {Operation} from './contracts.ts';
import {ContextBuilder, estimateText, SceneRegistry} from './context.ts';
import type {WorldbookSource} from './context.ts';
import {ElevenLabsProvider, MockProvider, OpenAICompatibleProvider} from './providers.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult, StreamEvent} from './providers.ts';
import {ModelRegistry, parameterNames, profileSchema, resolveParams} from './registry.ts';
import type {Profile} from './registry.ts';
import {LocalAccess} from './security.ts';
import {abortable, CredentialStore, EndpointPolicy} from './upstream.ts';
import type {Transport} from './upstream.ts';
import {UsageTracker} from './usage.ts';
import {promptVersion} from './prompts.ts';

const PREFIX = '/api/v1/ai';
const textIdentity = {id, model: profileSchema.shape.model};
const textSelection = z.union([
  z.strictObject({...textIdentity, api: z.url().max(2048), apiKey: z.string().min(1).max(4096).regex(/^[!-~]+$/)}),
  z.strictObject({...textIdentity, legacyProfileId: id, mock: z.boolean().optional()}),
  z.strictObject({...textIdentity, mock: z.literal(true)})
]);
const textRequest = z.strictObject({...requestFields, input: textInput, parameters: modelParams.optional(),
  attemptId: turnId.optional(), selection: textSelection.optional()});
const mediaRequest = z.strictObject({...requestFields, text: section.min(1), roleVoiceId: id.optional()});
const audio = z.strictObject({
  audio: z.string().min(1),
  mime: z.enum(['audio/webm', 'audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/mp4'])
});
const sttRequest = audio.extend(requestFields);
const listRequest = z.strictObject({turnId, authorizeReal: z.boolean().optional()});
const testRequest = z.strictObject({
  turnId, authorizeReal: z.boolean().optional(), operation: z.enum(['text', 'stream', 'tts', 'stt', 'image']), sample: audio.optional(), roleVoiceId: id.optional()
});
const resultLimit = 512 * 1024;

export type GatewayOptions = {
  origin: string; bridgeOrigin?: string; bootstrap: string; allowReal?: boolean;
  modelConfig: unknown; credentials?: CredentialStore; upstreams?: string[];
  providers?: Record<string, ProviderAdapter>; worldbooks?: WorldbookSource;
  textTransport?: Transport;
  concurrency?: number; timeouts?: {first: number; idle: number; total: number};
};

function errorPayload(error: GatewayError, requestId: string) {
  return {
    code: error.code, requestId, status: error.status,
    ...(error.upstream && {upstream: error.upstream}),
    retryable: ['gateway_busy', 'provider_rate_limited', 'provider_unreachable', 'provider_failed', 'provider_timeout'].includes(error.code)
  };
}
function errorResponse(reply: FastifyReply, error: GatewayError, requestId: string) {
  return reply.code(error.status).send({error: errorPayload(error, requestId)});
}
const safeError = (error: unknown) => error instanceof GatewayError ? error : new GatewayError(502, 'provider_failed');

export function buildGateway(options: GatewayOptions) {
  const app = Fastify({logger: false, genReqId: () => randomUUID(), requestIdHeader: false, bodyLimit: BODY_LIMIT, trustProxy: false});
  const access = new LocalAccess(options.origin, options.bridgeOrigin, options.bootstrap);
  const registry = new ModelRegistry(options.modelConfig);
  const scenes = new SceneRegistry();
  const context = new ContextBuilder(options.worldbooks);
  const tracker = new UsageTracker(options.concurrency ?? 3);
  const policy = new EndpointPolicy(options.upstreams ?? []);
  const credentials = options.credentials ?? new CredentialStore();
  const providers = new Map<string, ProviderAdapter>(Object.entries({
    mock: new MockProvider(),
    'openai-compatible': new OpenAICompatibleProvider(policy, credentials, options.textTransport),
    elevenlabs: new ElevenLabsProvider(policy, credentials),
    ...options.providers
  }));
  const timeouts = options.timeouts ?? {first: 15000, idle: 10000, total: 60000};

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Request-ID', req.id).header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    access.checkTransport(req);
  });
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof GatewayError) return errorResponse(reply, error, req.id);
    const status = error && typeof error === 'object' && 'statusCode' in error &&
      typeof error.statusCode === 'number' ? error.statusCode : undefined;
    return errorResponse(reply, status === 413 ? new GatewayError(413, 'request_too_large') :
      status && status < 500 ? new GatewayError(status, 'invalid_request') :
        new GatewayError(500, 'internal_error'), req.id);
  });
  app.setNotFoundHandler((req, reply) => errorResponse(reply, new GatewayError(404, 'route_not_found'), req.id));

  function providerFor(profile: Profile, operation?: Operation, apiKey?: string) {
    const adapter = providers.get(profile.provider);
    if (!adapter) return fail(422, 'provider_unsupported');
    if (operation && (!adapter.operations.includes(operation) || (operation === 'stream' && !adapter.stream))) {
      return fail(422, 'capability_unsupported');
    }
    adapter.validate(profile, apiKey);
    return adapter;
  }

  app.get('/health', async () => ({status: 'ok'}));
  app.get(PREFIX + '/health', async () => ({status: 'ok'}));
  app.post(PREFIX + '/session', async (req, reply) => access.open(req, reply));
  app.get(PREFIX + '/session', async req => access.resume(req));
  app.get(PREFIX + '/models', async req => {
    access.authorize(req);
    return {profiles: registry.publicProfiles(), defaults: registry.config.defaults, bindings: registry.config.bindings};
  });
  const profileId = (req: FastifyRequest) => parse(z.strictObject({profileId: id}), req.params).profileId;
  const requestId = (req: FastifyRequest) => parse(z.strictObject({requestId: turnId}), req.params).requestId;
  app.get(PREFIX + '/models/:profileId/validate', async req => {
    access.authorize(req);
    const profile = registry.profile(profileId(req));
    providerFor(profile);
    return {profileId: profile.id, configuration: 'valid', listing: 'not_tested', generation: 'not_tested'};
  });
  app.get(PREFIX + '/requests/:requestId', async req => tracker.get(access.authorize(req), requestId(req)));
  app.post(PREFIX + '/requests/:requestId/cancel', async (req, reply) => {
    tracker.cancel(access.authorize(req), requestId(req));
    return reply.code(202).send({status: 'cancelling'});
  });

  type Job = {owner: string; id: string; attemptId?: string; scene: string; authorization?: boolean; profile: Profile; operation: Operation; apiKey?: string; selectionId?: string};
  type TextArgs = {input: z.infer<typeof textInput>; parameters?: z.infer<typeof modelParams>};
  type MediaArgs = {text?: string; roleVoiceId?: string; audio?: z.infer<typeof audio>};

  async function run(req: FastifyRequest, reply: FastifyReply, job: Job, args: TextArgs | MediaArgs = {}) {
    const {owner, id, scene, operation, profile} = job;
    const adapter = providerFor(profile, operation, job.apiKey);
    if (adapter.real && (!options.allowReal || job.authorization !== true)) return fail(403, 'real_request_not_authorized');
    const sceneConfig = operation === 'models' ? undefined : scenes.get(scene, operation);
    const built = 'input' in args ? (() => {
      const params = resolveParams(profile, args.parameters);
      const compiled = context.build(scene, sceneConfig!, args.input, params);
      return {...compiled, params};
    })() : undefined;
    const estimatedInput = built ? Object.values(built.tokens).reduce((a, b) => a + b, built.framingEstimate) : undefined;
    const media = 'input' in args ? {} : args;
    if (operation === 'tts' && !media.roleVoiceId && !profile.voiceId) return fail(422, 'voice_id_missing');
    if (media.text && estimateText(media.text) > profile.maxInput) return fail(422, 'context_budget_exceeded');
    const samples = media.audio && base64Bytes(media.audio.audio, MAX_MEDIA_BYTES);
    const appFields = 'input' in args ? args.input.app : undefined;
    const count = (key: string, min: number, max: number) =>
      parse(z.coerce.number().int().min(min).max(max), appFields?.[key] ?? min);
    const fixtureCounts = scene === 'forum-generate' ? {postCount: count('postCount', 1, 20), replyCount: count('replyCount', 0, 30)} : {};
    const selectedId = job.selectionId ?? profile.id;
    const protocol = profile.provider === 'openai-compatible' ? 'openai-compatible' : undefined;
    const upstreamHost = protocol && profile.api ? new URL(profile.api).hostname : undefined;
    const entry = tracker.begin(owner, {
      requestId: req.id, turnId: id, attemptId: job.attemptId, scene, operation, profileId: selectedId, provider: profile.provider, model: profile.model,
      protocol, upstreamHost, upstreamSupplier: upstreamHost ? 'unknown' : undefined,
      mock: !adapter.real, tokenSections: built?.tokens, estimatedInput, outputBudget: built?.params.output,
      estimationSource: built ? 'utf8_byte_upper_bound' : undefined, promptVersion: built ? promptVersion : undefined
    });
    const {controller, detail} = entry;
    const signal = controller.signal;
    let idle: NodeJS.Timeout;
    const timeout = () => controller.abort(new GatewayError(504, 'provider_timeout'));
    const arm = (ms: number) => { clearTimeout(idle); idle = setTimeout(timeout, ms); };
    arm(timeouts.first);
    const total = setTimeout(timeout, timeouts.total);
    const disconnect = () => {
      if (!reply.raw.writableEnded) controller.abort(new Error('disconnected'));
    };
    reply.raw.on('close', disconnect);
    if (reply.raw.destroyed) disconnect();

    const input: ProviderInput = {profile, scene, operation, signal, apiKey: job.apiKey, ...fixtureCounts,
      messages: built?.messages, parameters: built?.params.outbound,
      text: media.text, voiceId: media.roleVoiceId ?? profile.voiceId, audio: samples, mime: media.audio?.mime};
    const recordUsage = (usage: ProviderResult['usage']) => {
      if (!usage) return;
      detail.supplierUsage = {input: usage.input, output: usage.output, total: usage.total};
      detail.usageSource = 'supplier';
    };
    const validateText = (value: string) => {
      detail.estimatedOutput = estimateText(value);
      if (detail.estimatedOutput > resultLimit) fail(502, 'provider_output_too_large');
      scenes.validateOutput(sceneConfig!, value, appFields);
    };
    function privateReply(value: string) {
      if (scene !== 'private-chat') return undefined;
      const bubble = z.string().trim().min(1).max(16000);
      const schema = z.strictObject({reply: z.union([bubble, z.array(bubble).min(1).max(100)]), reaction: z.string().max(32).default('')});
      try {
        const parsed = schema.parse(JSON.parse(value.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')));
        return {bubbles: (Array.isArray(parsed.reply) ? parsed.reply : [parsed.reply]).slice(0, built?.params.settings.maxReplies ?? 3),
          reaction: parsed.reaction};
      } catch { return fail(502, 'invalid_structured_output'); }
    }
    const information = {requestId: req.id, turnId: id, attemptId: job.attemptId, scene, provider: profile.provider,
      model: profile.model, profileId: selectedId, mock: !adapter.real};

    async function send(event: string, value: unknown, wait = true) {
      if (reply.raw.destroyed || reply.raw.writableEnded) return;
      if (!reply.raw.write('event: ' + event + '\ndata: ' + JSON.stringify(value) + '\n\n') && wait) {
        await once(reply.raw, 'drain', {signal});
      }
    }

    let iterator: AsyncIterator<StreamEvent> | undefined;
    try {
      signal.throwIfAborted();
      if (operation === 'stream') {
        reply.hijack();
        reply.raw.writeHead(200, {'X-Request-ID': req.id, 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff', 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no'});
        await send('start', information);
        detail.calls++;
        iterator = adapter.stream!(input)[Symbol.asyncIterator]();
        let output = '';
        let outputBytes = 0;
        let isDone = false;
        while (true) {
          const event = await abortable(iterator.next(), signal);
          if (event.done) break;
          arm(timeouts.idle);
          if ('delta' in event.value) {
            output += event.value.delta;
            outputBytes += Buffer.byteLength(event.value.delta, 'utf8');
            if (outputBytes > resultLimit) fail(502, 'provider_output_too_large');
            // JSON is only released to the client after validation of the final document.
            if (!sceneConfig?.output) await send('delta', {text: event.value.delta});
          } else if ('usage' in event.value) {
            recordUsage(event.value.usage);
          } else if (event.value.done) {
            isDone = true;
            break;
          }
        }
        if (!isDone) return fail(502, 'provider_stream_incomplete');
        validateText(output);
        const privateResult = privateReply(output);
        if (sceneConfig?.output) await send('delta', {text: output});
        await send('usage', {actual: detail.supplierUsage ?? null, source: detail.usageSource,
          estimatedInput: detail.estimatedInput, estimatedOutput: detail.estimatedOutput});
        tracker.finish(entry, 'succeeded');
        await send('done', {...information, ...(privateResult && {reply: privateResult}),
          ...(scene === 'model-test' && {streaming: 'succeeded'})}, false);
        reply.raw.end();
        return;
      }
      detail.calls++;
      const result = await abortable(adapter.call(input), signal);
      recordUsage(result.usage);
      if (operation === 'text') validateText(result.text ?? '');
      const privateResult = privateReply(result.text ?? '');
      tracker.finish(entry, 'succeeded');
      return {...information, ...result, ...(privateResult && {reply: privateResult}), ...(scene === 'model-test' && {generation: 'succeeded' as const}),
        ...(operation === 'models' && {listing: 'succeeded' as const})};
    } catch (error) {
      const reason = signal.aborted ? signal.reason : error;
      const cancelled = signal.aborted && !(reason instanceof GatewayError);
      const failure = cancelled ? new GatewayError(409, 'request_cancelled') : safeError(reason);
      if (failure.upstream) detail.upstream = failure.upstream;
      tracker.finish(entry, cancelled ? 'cancelled' : 'failed', failure.code);
      if (reply.raw.headersSent) {
        await send('error', errorPayload(failure, req.id), false);
        reply.raw.end();
        return;
      }
      throw failure;
    } finally {
      clearTimeout(idle!);
      clearTimeout(total);
      reply.raw.off('close', disconnect);
      if (iterator?.return) void Promise.resolve(iterator.return()).catch(() => {});
    }
  }

  function textRoute(operation: 'text' | 'stream') {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      const owner = access.authorize(req);
      const data = parse(textRequest, req.body);
      const selection = data.selection;
      if (!selection) return fail(400, 'text_selection_required');
      if (data.scene === 'private-chat' && !data.attemptId) return fail(400, 'private_chat_selection_required');
      const mock = 'mock' in selection && selection.mock === true;
      const apiKey = 'apiKey' in selection ? selection.apiKey : undefined;
      const profile = 'legacyProfileId' in selection ? registry.profile(selection.legacyProfileId, operation) :
        parse(profileSchema, {id: selection.id, kind: 'text', model: selection.model,
          provider: mock ? 'mock' : 'openai-compatible', api: 'api' in selection ? selection.api : undefined,
          capabilities: ['text', 'stream'], parameters: parameterNames,
          maxOutput: scenes.get(data.scene, operation).defaultOutput});
      if (profile.model !== selection.model || providers.get(profile.provider)?.real === mock) {
        return fail(422, 'model_selection_mismatch');
      }
      return run(req, reply, {owner, id: data.turnId, attemptId: data.attemptId, scene: data.scene, authorization: data.authorizeReal,
        profile, operation, apiKey, selectionId: selection.id}, data);
    };
  }
  app.post(PREFIX + '/text', textRoute('text'));
  app.post(PREFIX + '/text/stream', textRoute('stream'));

  for (const [path, operation] of [['/voice/transcriptions', 'stt'], ['/voice/speech', 'tts'], ['/images', 'image']] as const) {
    app.post(PREFIX + path, async (req, reply) => {
      const owner = access.authorize(req);
      const data = operation === 'stt' ? parse(sttRequest, req.body) : parse(mediaRequest, req.body);
      return run(req, reply, {owner, id: data.turnId, scene: data.scene, authorization: data.authorizeReal,
        profile: registry.selectMedia(data.scene, operation), operation}, 'audio' in data ? {audio: data} : data);
    });
  }

  app.post(PREFIX + '/models/:profileId/list', async (req, reply) => {
    const owner = access.authorize(req);
    const data = parse(listRequest, req.body);
    return run(req, reply, {owner, id: data.turnId, scene: 'model-list', authorization: data.authorizeReal,
      profile: registry.profile(profileId(req), 'models'), operation: 'models'});
  });
  app.post(PREFIX + '/models/:profileId/test', async (req, reply) => {
    const owner = access.authorize(req);
    const data = parse(testRequest, req.body);
    const {operation, sample, roleVoiceId} = data;
    if (operation === 'text' || operation === 'stream') return fail(400, 'text_selection_required');
    if (operation === 'stt' && !sample) return fail(400, 'audio_required');
    return run(req, reply, {owner, id: data.turnId, scene: 'model-test', authorization: data.authorizeReal,
      profile: registry.profile(profileId(req), operation), operation},
      {audio: sample, roleVoiceId, text: operation === 'image' ? 'A plain blue circle on a white background.' : 'Snow Phone audio test.'});
  });
  return app;
}
