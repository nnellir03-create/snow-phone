import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {callModel} from '../dist/b1/client.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {createBudgetTransport, pipeSyntheticResponse} from './b51-isolated.mjs';
import {createTaleBudgetTransport} from './b51-tale-transport.mjs';
import {startB51Instance} from './b51-instance.mjs';

const target = new URL('https://fixture.invalid/v1/chat/completions');
const fixtureModel = 'fixture-model';
const reservation = 425040; // Nanodollars for 3,000 input and 512 output at the screenshot's standard rates.

test('TaleAPI adapter fails closed without rates or a valid input bound', async () => {
  let sends = 0;
  const send = async () => { sends++; };
  assert.throws(() => createTaleBudgetTransport({send}), /Verified token bounds and account rates/);
  const url = new URL('https://api.taleapi.asia/v1/chat/completions');
  const request = {
    method: 'POST', signal: new AbortController().signal, headers: {},
    body: Buffer.from(JSON.stringify({model: 'gpt-5.6-luna', stream: true, max_tokens: 512}))
  };
  for (const bound of [undefined, NaN, -1, 3001]) {
    const guard = createTaleBudgetTransport({send, rates: {input: 70, output: 420}, boundInputTokens: () => bound});
    await assert.rejects(guard.transport(url, request), /Verified input token limit exceeded/);
    assert.equal(guard.ledger.length, 0);
  }
  assert.equal(sends, 0);
});

test('TaleAPI adapter reserves before transport, requests SSE usage and blocks the fourth dispatch', async () => {
  const sent = [];
  const guarded = createTaleBudgetTransport({
    rates: {input: 70, output: 420},
    boundInputTokens: () => 3000,
    send: async (_url, request) => {
      assert.equal(guarded.ledger.length, sent.length + 1);
      sent.push(JSON.parse(Buffer.from(request.body).toString()));
      return new Response('data: {"choices":[{"delta":{"content":"Synthetic reply."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        {headers: {'content-type': 'text/event-stream'}});
    }
  });
  const chat = () => callModel({
    url: new URL('https://api.taleapi.asia/v1/chat/completions'), model: 'gpt-5.6-luna', key: 'synthetic-key',
    stream: true, parameters: {max_tokens: 512}, transport: guarded.transport,
    signal: new AbortController().signal, onHeaders() {}, onProgress() {}
  });
  const results = await Promise.allSettled([chat(), chat(), chat(), chat()]);
  assert.equal(sent.length, 3);
  assert.ok(sent.every(payload => payload.stream_options.include_usage));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 3);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /Request budget exhausted/);
  assert.equal(guarded.reservedNanodollars, 3 * reservation);
});

function fixture(respond, ceiling = 20000000) {
  const sends = [];
  let remaining = ceiling;
  const transport = async (url, request) => {
    request.signal.throwIfAborted();
    const payload = JSON.parse(Buffer.from(request.body).toString());
    assert.equal(url.href, target.href);
    assert.equal(payload.model, fixtureModel);
    assert.equal(payload.max_tokens, 512);
    // This bound applies only to the small, known synthetic fixture.
    assert.ok(request.body.byteLength <= 3000);
    if (sends.length >= 3) throw new Error('Request budget exhausted.');
    if (reservation > remaining) throw new Error('Cost budget exhausted.');
    remaining -= reservation;
    sends.push(payload);
    return respond(sends.length, request.signal);
  };
  const request = {
    url: target, model: fixtureModel, key: 'synthetic-key', stream: false, transport,
    parameters: {max_tokens: 512}, signal: new AbortController().signal
  };
  const chat = (signal = request.signal) => callModel({...request, signal, onHeaders() {}, onProgress() {}});
  return {request, sends, chat};
}

const reply = () => Response.json({choices: [{message: {content: 'Synthetic reply.'}}]});

test('one ordinary chat and two tool rounds use all three slots before a fourth send is rejected', async () => {
  const harness = fixture(number => number === 2 || number === 3 ? Response.json({choices: [{
    finish_reason: 'tool_calls', message: {tool_calls: [{id: `fixture-${number}`, type: 'function',
      function: {name: 'lookup', arguments: '{}'}}]}
  }]}) : reply());
  await harness.chat();
  const tool = {name: 'lookup', description: 'Read the synthetic calendar.', inputSchema: {type: 'object'},
    validateArguments: value => Object.keys(value).length === 0};
  await assert.rejects(runToolTurns(harness.request, [tool], async calls =>
    calls.map(call => ({callId: call.callId, value: {title: 'Synthetic event'}})), () => {}), /Request budget exhausted/);
  assert.equal(harness.sends.length, 3);
  assert.equal(harness.sends[2].messages.at(-1).role, 'tool');
});

test('parallel requests reserve synchronously and exact cost exhaustion blocks further sends', async () => {
  const harness = fixture(async () => reply(), reservation * 2);
  const results = await Promise.allSettled([harness.chat(), harness.chat(), harness.chat(), harness.chat()]);
  assert.equal(harness.sends.length, 2);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 2);
  for (const result of results.filter(result => result.status === 'rejected')) {
    assert.match(result.reason.message, /Cost budget exhausted/);
  }
});

test('upstream failure and cancellation do not retry or refund dispatched slots', async () => {
  const controller = new AbortController();
  const harness = fixture((number, signal) => {
    if (number === 1) return Response.json({}, {status: 502});
    controller.abort();
    signal.throwIfAborted();
  }, reservation * 2);
  await assert.rejects(harness.chat());
  assert.equal(harness.sends.length, 1);
  await assert.rejects(harness.chat(controller.signal), {name: 'AbortError'});
  assert.equal(harness.sends.length, 2);
  await assert.rejects(harness.chat(), /Cost budget exhausted/);
  assert.equal(harness.sends.length, 2);
});

async function network(t, respond, options) {
  const received = [];
  const server = createServer(async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    received.push(JSON.parse(Buffer.concat(chunks)));
    const response = respond(received.length, outgoing);
    if (response) pipeSyntheticResponse(response, outgoing);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const provider = 'http://127.0.0.1:' + server.address().port;
  const guard = createBudgetTransport({provider, ...options});
  const request = {...fixture(reply).request, url: new URL('https://fixture.invalid/v1/chat/completions'), transport: guard.transport};
  const chat = overrides => callModel({...request, onHeaders() {}, onProgress() {}, ...overrides});
  return {received, guard, request, chat, provider};
}

test('independent Fastify session shares a loopback network budget with tool continuations', async t => {
  const h = await network(t, number => number === 1 ? Response.json({choices: [{
    message: {content: JSON.stringify({reply: 'Synthetic reply.'})}
  }]}) : Response.json({choices: [{
    finish_reason: 'tool_calls', message: {tool_calls: [{id: 'fixture-' + number, type: 'function',
      function: {name: 'lookup', arguments: '{}'}}]}
  }]}));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const {app, origin, bootstrap, budget} = await startB51Instance({port, syntheticProvider: h.provider});
  t.after(() => app.close());
  const common = {origin, 'content-type': 'application/json'};
  const login = await fetch(origin + '/api/v1/b2/session', {method: 'POST', body: '{}',
    headers: {...common, authorization: 'Bearer ' + bootstrap}});
  assert.equal(login.status, 200);
  const session = await login.json();
  const chat = await fetch(origin + '/api/v1/b2/private-chat', {method: 'POST',
    headers: {...common, cookie: login.headers.get('set-cookie').split(';')[0], 'x-snow-csrf': session.csrf},
    body: JSON.stringify({turnId: randomUUID(), attemptId: randomUUID(), stream: false,
      input: {current: {text: 'Synthetic prompt'}, history: []}, context: {}})});
  assert.equal(chat.status, 200, await chat.text());
  const tool = {name: 'lookup', description: 'Read the synthetic record.', inputSchema: {type: 'object'},
    validateArguments: value => Object.keys(value).length === 0};
  await assert.rejects(runToolTurns({...h.request, transport: budget.transport}, [tool], async calls =>
    calls.map(call => ({callId: call.callId, value: {title: 'Synthetic record'}})), () => {}), /Request budget exhausted/);
  assert.equal(h.received.length, 3);
  assert.equal(h.received[2].messages.at(-1).role, 'tool');
  assert.equal(budget.ledger.length, 3);
});

test('three protocols share an atomic network reservation and missing usage keeps positive cost', async t => {
  const h = await network(t, number => {
    if (number === 2) return Response.json({candidates: [{content: {parts: [{text: 'Synthetic Gemini.'}]}, finishReason: 'STOP'}]});
    if (number === 3) return Response.json({content: [{type: 'text', text: 'Synthetic Anthropic.'}], stop_reason: 'end_turn'});
    return reply();
  }, {ceiling: 3 * (3000 * 140 + 512 * 630)});
  const usage = [];
  for (const [protocol, path] of [['openai-compatible', '/v1/chat/completions'], ['gemini-native', '/v1beta/models/fixture-model:generateContent'],
    ['anthropic-native', '/v1/messages']]) {
    await h.chat({protocol, url: new URL(path, 'https://fixture.invalid'), onUsage: item => usage.push(item)});
  }
  assert.equal(usage.length, 0);
  assert.equal(h.guard.reservedNanodollars, 2227680);
  assert.equal(h.received.length, 3);
  const concurrent = await network(t, () => reply(), {ceiling: 742560});
  const results = await Promise.allSettled([concurrent.chat(), concurrent.chat(), concurrent.chat()]);
  assert.equal(concurrent.received.length, 1);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  for (const result of results.filter(result => result.status === 'rejected')) {
    assert.match(result.reason.message, /Cost budget exhausted/);
  }
});

test('SSE cancellation closes the actual network response and keeps the reservation', async t => {
  let closed;
  const disconnected = new Promise(resolve => {closed = resolve;});
  const h = await network(t, (_number, outgoing) => {
    outgoing.on('close', closed);
    outgoing.writeHead(200, {'content-type': 'text/event-stream'});
    outgoing.write('data: {"choices":[{"delta":{"content":"Synthetic"}}]}\n\n');
  });
  const controller = new AbortController();
  await assert.rejects(h.chat({stream: true, signal: controller.signal, onProgress: () => controller.abort()}), {name: 'AbortError'});
  await disconnected;
  assert.equal(h.received.length, 1);
  assert.equal(h.guard.reservedNanodollars, 742560);
});
