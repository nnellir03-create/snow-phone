import {randomBytes} from 'node:crypto';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {EndpointPolicy, httpsTransport} from '../dist/upstream.js';
import {createBudgetTransport} from './b51-isolated.mjs';
import {createTaleBudgetTransport} from './b51-tale-transport.mjs';

export async function startB51Instance({port, syntheticProvider, tale, tailnet}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || [8765, 8766].includes(port)) {
    throw new Error('Use a separate loopback port for the B5.1 instance.');
  }
  if (Boolean(syntheticProvider) === Boolean(tale)) throw new Error('Select exactly one B5.1 provider mode.');
  const budget = syntheticProvider
    ? createBudgetTransport({provider: syntheticProvider})
    : createTaleBudgetTransport({...tale, send: httpsTransport(new EndpointPolicy())});
  const bootstrap = randomBytes(32).toString('base64url');
  const repository = new ConfigRepository(':memory:');
  if (syntheticProvider) {
    const base = 'https://fixture.invalid/v1/';
    repository.approve(base, 0);
    const id = repository.save({base, label: 'Synthetic', model: 'fixture-model', key: 'synthetic-key',
      protocol: 'openai-compatible', parameters: {tokens: 512}}, 1);
    repository.activate(id, 2);
  }
  const app = createCore({port, bootstrap, tailnet, repository, transport: budget.transport});
  try {
    const origin = await app.listen({host: '127.0.0.1', port});
    return {app, origin, bootstrap, budget};
  } catch (error) {
    await app.close();
    throw error;
  }
}
