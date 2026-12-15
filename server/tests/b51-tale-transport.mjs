// For the isolated B5.1 runner. Importing this module never sends a request.
const endpoint = 'https://api.taleapi.asia/v1/chat/completions';
const model = 'gpt-5.6-luna';

export function createTaleBudgetTransport({send, boundInputTokens, rates}) {
  const {input, output} = rates ?? {};
  if (typeof send !== 'function' || typeof boundInputTokens !== 'function' ||
      !Number.isSafeInteger(input) || input <= 0 || !Number.isSafeInteger(output) || output <= 0) {
    throw new Error('Verified token bounds and account rates are required.');
  }
  const ledger = [];
  let reserved = 0;
  return {
    ledger,
    get reservedNanodollars() { return reserved; },
    async transport(url, request) {
      request.signal.throwIfAborted();
      if (url.href !== endpoint || request.method !== 'POST') {
        throw new Error('Unexpected TaleAPI destination.');
      }
      const payload = JSON.parse(Buffer.from(request.body).toString('utf8'));
      if (payload.model !== model || payload.stream !== true ||
          !Number.isSafeInteger(payload.max_tokens) || payload.max_tokens < 1 || payload.max_tokens > 512) {
        throw new Error('Unexpected TaleAPI model or output limit.');
      }
      if (ledger.length >= 3) throw new Error('Request budget exhausted.');
      const inputLimit = boundInputTokens(payload);
      if (!Number.isSafeInteger(inputLimit) || inputLimit < 1 || inputLimit > 3000) {
        throw new Error('Verified input token limit exceeded.');
      }
      const cost = inputLimit * input + payload.max_tokens * output;
      if (!Number.isSafeInteger(cost) || cost > 20000000 - reserved) {
        throw new Error('Cost budget exhausted.');
      }
      reserved += cost;
      const entry = {number: ledger.length + 1, inputLimit, outputLimit: payload.max_tokens, reservedNanodollars: cost};
      ledger.push(entry);
      // Keep the full reservation on failure, cancellation, or missing usage.
      const body = Buffer.from(JSON.stringify({...payload, stream_options: {...payload.stream_options, include_usage: true}}));
      const headers = {...request.headers, 'Content-Length': String(body.length)};
      const response = await send(url, {...request, body, headers});
      entry.status = response.status;
      return response;
    }
  };
}
