import {buildGateway} from './app.ts';
import {CredentialStore} from './upstream.ts';

const env = process.env;
const mock = {
  profiles: [
    {id: 'mock-text', kind: 'text', provider: 'mock', model: 'mock-text', capabilities: ['models', 'text', 'stream'],
      parameters: ['temperature', 'topP', 'frequency', 'presence']},
    {id: 'mock-voice', kind: 'voice', provider: 'mock', model: 'mock-voice', capabilities: ['models', 'stt', 'tts'], voiceId: 'mock-voice'},
    {id: 'mock-image', kind: 'image', provider: 'mock', model: 'mock-image', capabilities: ['models', 'image']}
  ],
  defaults: {text: 'mock-text', voice: 'mock-voice', image: 'mock-image'}
};
const secretPrefix = 'SNOW_AI_KEY_';

try {
  if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error();
  const port = Number(env.SNOW_AI_PORT ?? 8766);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error();
  const origin = 'http://127.0.0.1:' + port;
  const credentials = new CredentialStore(Object.fromEntries(Object.entries(env)
    .filter(([name, value]) => name.startsWith(secretPrefix) && value)
    .map(([name, value]) => [name.slice(secretPrefix.length), value!])));
  const app = buildGateway({
    origin, bridgeOrigin: env.SNOW_AI_BRIDGE_ORIGIN ?? 'http://127.0.0.1:8765',
    bootstrap: env.SNOW_AI_BOOTSTRAP_TOKEN ?? '',
    allowReal: env.SNOW_AI_ALLOW_REAL === '1',
    modelConfig: env.SNOW_AI_CONFIG ? JSON.parse(env.SNOW_AI_CONFIG) : mock,
    upstreams: env.SNOW_AI_UPSTREAMS?.split(',').map(value => value.trim()).filter(Boolean),
    credentials
  });
  await app.listen({host: '127.0.0.1', port});
  console.log('Snow Phone AI Gateway listening at ' + origin);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void app.close(); });
  }
} catch {
  console.error('AI Gateway startup failed. Check Node 24, local port, bootstrap token, and model configuration.');
  process.exitCode = 1;
}
