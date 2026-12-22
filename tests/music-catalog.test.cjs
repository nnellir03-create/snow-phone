const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { accountMusic } = require('../snow-phone-music.cjs');

function catalog(t, provider) {
  const root = mkdtempSync(join(tmpdir(), 'music-catalog-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const account = accountMusic(root);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    requests.push({ url, options });
    if (url.origin !== 'https://music.163.com' || options.redirect !== 'error') throw Error('Unexpected destination');
    if (url.pathname.endsWith('/unikey')) return Response.json({ code: 200, unikey: randomUUID() });
    if (url.pathname.endsWith('/client/login')) return Response.json({ code: 803, cookie: 'MUSIC_U=' + randomUUID() });
    const result = await provider(url, options);
    return result instanceof Response ? result : Response.json(result);
  });
  const client = () => {
    const handler = account(randomUUID());
    return async (route, status = 200, method = 'GET', site = 'same-origin') => {
      let actual = 200, body;
      const headers = { host: '127.0.0.1:8765', origin: 'http://127.0.0.1:8765',
        'x-snow-phone-control': '1', 'sec-fetch-site': site };
      const res = { setHeader() {}, writeHead(code) { actual = code; return res; }, end(value) { body = value; } };
      await handler({ url: '/api/music/' + route, headers, method, socket: {} }, res);
      assert.equal(actual, status, route);
      return body && JSON.parse(body);
    };
  };
  return { client, requests };
}

const picture = 'https://p1.music.126.net/fixture.jpg';
const song = id => ({ id, name: 'Track ' + id, ar: [{ name: 'Artist' }], al: { picUrl: picture },
  fee: 1, url: 'https://example.invalid/private' });
const ids = Array.from({ length: 32 }, (_, n) => 100 + n);

test('discovery returns public playlists and artists with bounded pages and safe cover addresses', async t => {
  const { client, requests } = catalog(t, url => {
    if (url.pathname === '/api/playlist/list') return { code: 200, more: true, playlists: [
      { id: 8, name: 'New', coverImgUrl: picture.replace('https:', 'http:'), trackCount: 4, playCount: 123 },
      { id: 'bad', name: 'Invalid' }
    ] };
    if (url.pathname === '/api/artist/top') return { code: 200, more: false, artists: [
      { id: 2, name: 'Two', picUrl: picture }, { id: 3, name: 'Three', picUrl: 'https://elsewhere.invalid/3' }
    ] };
    if (url.pathname === '/api/artist/top/song') return { code: 200, songs: ids.map(song) };
    throw Error('Unexpected request');
  });
  const read = client();
  assert.deepEqual(await read('featured?offset=30'), {
    playlists: [{ id: '8', name: 'New', cover: picture, count: 4, playCount: 123 }], more: true
  });
  assert.equal(requests[0].url.searchParams.get('offset'), '30');
  assert.equal(requests[0].url.searchParams.get('limit'), '30');
  assert.equal(requests[0].url.searchParams.get('order'), 'hot');
  assert.deepEqual(await read('artists'), {
    artists: [{ id: '2', name: 'Two', cover: picture }, { id: '3', name: 'Three', cover: '' }], more: false
  });
  const first = await read('artist?id=2');
  assert.equal(requests[2].url.searchParams.get('id'), '2');
  assert.equal(first.tracks.length, 30);
  assert.equal(first.more, true);
  assert.deepEqual(first.tracks[0], { originalId: '100', title: 'Track 100', artist: 'Artist', cover: picture, vip: true });
  const last = await read('artist?id=2&offset=30');
  assert.deepEqual(last.tracks.map(s => s.originalId), ['130', '131']);
  assert.equal(last.more, false);
  assert.ok(requests.every(r => !r.options.headers.Cookie));
});

test('public playlist and hot chart browsing preserves order without granting playback or daily access', async t => {
  const { client, requests } = catalog(t, (url, options) => {
    if (url.pathname === '/api/v6/playlist/detail') return { code: 200, playlist: { trackIds: ids.map(id => ({ id })) } };
    if (url.pathname === '/api/v3/song/detail') return { code: 200, songs: JSON.parse(options.body.get('ids')).reverse().map(song) };
    throw Error('Unexpected request');
  });
  const read = client();
  const chart = await read('hot');
  assert.equal(requests[0].url.searchParams.get('id'), '3778678');
  assert.deepEqual(chart.tracks.map(s => s.originalId), ids.slice(0, 30).map(String));
  assert.equal(chart.more, true);
  const page = await read('tracks?id=75&offset=30');
  assert.equal(requests[2].url.searchParams.get('id'), '75');
  assert.deepEqual(page.tracks.map(s => s.originalId), ['130', '131']);
  assert.equal(page.more, false);
  assert.deepEqual(await read('netease-audio?id=130'), { reason: 'login' });
  await read('daily', 502);
  await read('liked-tracks', 502);
  assert.equal(requests.length, 4);
  assert.ok(requests.every(r => !r.options.headers.Cookie));
});

test('liked tracks use only the signed-in music account and discard late results after logout', async t => {
  let gate;
  const { client, requests } = catalog(t, async (url, options) => {
    if (url.pathname === '/api/song/like/get') return { code: 200, ids };
    if (url.pathname === '/api/v3/song/detail') {
      if (gate) {
        gate.started.resolve();
        await gate.release.promise;
      }
      return { code: 200, songs: JSON.parse(options.body.get('ids')).reverse().map(song) };
    }
    throw Error('Unexpected request');
  });
  const a = client(), b = client();
  const qr = await a('qr/new', 200, 'POST');
  await a('qr/check?id=' + qr.id, 200, 'POST');
  assert.deepEqual(await a('likes'), { ids: ids.map(String) });
  const page = await a('liked-tracks?offset=30');
  assert.deepEqual(page.tracks.map(s => s.originalId), ['130', '131']);
  assert.equal(page.more, false);
  assert.ok(requests[2].options.headers.Cookie);
  assert.equal(requests[2].options.headers.Cookie, requests[4].options.headers.Cookie);
  await b('liked-tracks', 502);
  gate = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  const late = a('liked-tracks', 502);
  await Promise.race([gate.started.promise, late.then(() => assert.fail('Missing detail request'))]);
  try { await a('account/logout', 200, 'POST'); }
  finally { gate.release.resolve(); }
  assert.equal((await late).tracks, undefined);
  await a('liked-tracks', 502);
});

test('catalog rejects unsafe parameters and cross-site or write requests before requesting music', async t => {
  const { client, requests } = catalog(t, () => { throw Error('Unexpected request'); });
  const read = client();
  for (const route of ['artist', 'artist?id=abc', 'artist?id=1&id=2', 'featured?offset=-1',
    'artists?offset=1.2', 'hot?offset=100001', 'liked-tracks?uid=4', 'featured?url=test']) {
    await read(route, 400);
  }
  await read('hot', 403, 'POST');
  await read('artists', 403, 'GET', 'cross-site');
  assert.equal(requests.length, 0);
});

test('anonymous browsing fails closed for private playlists and distinguishes empty lists from errors', async t => {
  const { client, requests } = catalog(t, url => {
    if (url.pathname === '/api/v6/playlist/detail') return { code: 200, playlist: { privacy: 10, trackIds: [{ id: 1 }] } };
    if (url.pathname === '/api/playlist/list') return { code: 200, playlists: [], more: true };
    if (url.pathname === '/api/artist/top') return { code: 200, artists: null };
    if (url.pathname === '/api/artist/top/song') return { code: 403, songs: [song(1)] };
    throw Error('Unexpected request');
  });
  const read = client();
  assert.equal((await read('tracks?id=5', 502)).tracks, undefined);
  assert.deepEqual(await read('featured'), { playlists: [], more: false });
  assert.equal((await read('artists', 502)).artists, undefined);
  assert.equal((await read('artist?id=3', 502)).tracks, undefined);
  assert.equal(requests.length, 4);
});

test('only confirmed expired catalog sessions request another sign-in without deleting credentials', async t => {
  let failure = { code: 301 }, stage = '';
  const { client } = catalog(t, url => {
    if (stage === 'playlist' && url.pathname === '/api/nuser/account/get') return { profile: { userId: 42 } };
    if (stage === 'details' && url.pathname === '/api/song/like/get') return { code: 200, ids: [100] };
    return failure;
  });
  const read = client();
  assert.equal((await read('likes', 502)).code, undefined);
  const qr = await read('qr/new', 200, 'POST');
  await read('qr/check?id=' + qr.id, 200, 'POST');
  for (const route of ['daily', 'likes', 'liked-tracks', 'playlists']) {
    assert.equal((await read(route, 502)).code, 'music_login_required', route);
  }
  assert.deepEqual(await read('netease-audio?id=100'), { reason: 'login' });
  assert.equal((await read('like?id=100&liked=true', 502, 'POST')).code, undefined);
  failure = { code: 401 };
  stage = 'playlist';
  assert.equal((await read('playlists', 502)).code, 'music_login_required');
  stage = 'details';
  assert.equal((await read('liked-tracks', 502)).code, 'music_login_required');
  failure = new Response(null, { status: 401 });
  assert.equal((await read('daily', 502)).code, 'music_login_required');
  assert.equal((await read('like?id=100&liked=true', 502, 'POST')).retryable, true);
  failure = { code: 503, message: 'music_login_required' };
  stage = '';
  for (const route of ['daily', 'likes', 'liked-tracks', 'playlists']) {
    assert.equal((await read(route, 502)).code, undefined, route);
  }
  assert.deepEqual(await read('account/status'), { loggedIn: true });
});
