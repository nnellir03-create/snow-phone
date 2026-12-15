import {Readable} from 'node:stream';

// Test-only transport. The provider destination is a synthetic loopback server.
export function createBudgetTransport({provider, ceiling = 20000000, requests = 3}) {
  const destination = new URL(provider);
  if (destination.protocol !== 'http:' || destination.hostname !== '127.0.0.1') {
    throw new Error('Synthetic provider must be on loopback.');
  }
  const ledger = [];
  let reserved = 0;
  const transport = async (url, request) => {
    request.signal.throwIfAborted();
    if (url.origin !== 'https://fixture.invalid' || request.method !== 'POST') {
      throw new Error('Unexpected synthetic provider target.');
    }
    const payload = JSON.parse(Buffer.from(request.body).toString());
    const output = payload.max_tokens ?? payload.generationConfig?.maxOutputTokens;
    const model = payload.model ?? url.pathname.split('/').at(-1).split(':')[0];
    if (model !== 'fixture-model' || !Number.isSafeInteger(output) || output < 1 || output > 512 ||
        request.body.byteLength > 3000) {
      throw new Error('Synthetic token envelope exceeded.');
    }
    // The byte envelope covers the synthetic fixture only. It is not a TaleAPI tokenizer.
    // Reserve at the more expensive screenshot tier, without cache discounts.
    const cost = 3000 * 140 + output * 630;
    if (ledger.length >= requests) throw new Error('Request budget exhausted.');
    if (reserved + cost > ceiling) throw new Error('Cost budget exhausted.');
    reserved += cost;
    const entry = {request: ledger.length + 1, reservedNanodollars: cost, state: 'reserved'};
    ledger.push(entry);
    try {
      const response = await fetch(new URL(url.pathname + url.search, destination), {
        method: 'POST', body: request.body, signal: request.signal, redirect: 'error',
        headers: {'content-type': 'application/json', connection: 'close'}
      });
      entry.state = 'headers';
      entry.status = response.status;
      // Keep the full reservation even if usage is unavailable or the stream is cancelled.
      return response;
    } catch (error) {
      entry.state = 'failed';
      throw error;
    }
  };
  return {transport, ledger, get reservedNanodollars() { return reserved; }};
}

export function pipeSyntheticResponse(response, outgoing) {
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) return outgoing.end();
  const body = Readable.fromWeb(response.body);
  outgoing.on('close', () => body.destroy());
  body.pipe(outgoing);
}
