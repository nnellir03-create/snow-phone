const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createServer} = require('node:net');
const path = require('node:path');
const test = require('node:test');

test('existing music entry serves approved scripts and keeps localhost challenge separate', {timeout: 10000}, async t => {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const {port} = probe.address();
  await new Promise(resolve => probe.close(resolve));

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'snow-phone-music.cjs')], {
    env: {...process.env, SNOW_PHONE_MUSIC_PORT: String(port),
      SNOW_PHONE_MUSIC_TAILNET_ORIGIN: '', SNOW_PHONE_MUSIC_TAILNET_LOGIN: ''},
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  });
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(([code]) => assert.fail('Music service exited before listening: ' + code))
  ]);

  const origin = 'http://127.0.0.1:' + port;
  const home = await fetch(origin + '/?maintenance=1');
  assert.equal(home.status, 200);
  const html = await home.text();
  const standalone = require('node:fs').readFileSync(path.join(__dirname, '..', '小手机.html'), 'utf8');
  const scripts = [...html.matchAll(/src="(frontend\/[^"]+\.js)"/g)].map(match => match[1]);
  assert.ok(scripts.length <= 9, 'blocking frontend scripts = ' + scripts.length);
  const files = [...standalone.matchAll(/(?:href|src)="(frontend\/[^"]+)"/g)].map(match => match[1]);
  assert.ok(files.some(file => file.endsWith('.css')));
  assert.ok(files.some(file => file.endsWith('.js')));
  for (const file of files) {
    const response = await fetch(origin + '/' + file);
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('content-type'), file.endsWith('.css') ? /^text\/css/ : /^text\/javascript/);
    assert.equal(await response.text(), require('node:fs').readFileSync(path.join(__dirname, '..', file), 'utf8'));
  }
  assert.equal((await fetch(origin + '/frontend/unlisted.js')).status, 404);
  assert.equal((await fetch(origin + '/' + files[0], {headers:{'Sec-Fetch-Site':'cross-site'}})).status, 403);
  assert.match(html, /storage\/legacy-store\.js/);
  for (const asset of ['/storage/legacy-store.js', '/storage/snapshot.js',
    '/book-engine/foliate.mjs', '/voice-runtime/speech-segmenter.mjs']) {
    const response = await fetch(origin + asset);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/javascript/);
    assert.ok((await response.text()).length > 0);
  }
  for (const id of ['pool', 'pot', 'hedge', 'leaves', 'heads0', 'heads1', 'heads2', 'bank', 'sprigs', 'jellies', 'cane',
    'foliage0', 'foliage1', 'foliage2', 'ledge', 'petals0', 'petals1', 'petals2', 'shard']) {
    const file = 'frontend/garden/' + id + '.webp';
    const response = await fetch(origin + '/' + file);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('content-type'), 'image/webp');
    const disk = require('node:fs').readFileSync(path.join(__dirname, '..', file));
    assert.ok(disk.length > 0 && disk.equals(Buffer.from(await response.arrayBuffer())), file);
  }
  const font='frontend/garden/petal-serif.woff2';
  const typeface=await fetch(origin+'/'+font);
  assert.equal(typeface.status,200);
  assert.equal(typeface.headers.get('content-type'),'font/woff2');
  assert.ok(require('node:fs').readFileSync(path.join(__dirname,'..',font)).equals(Buffer.from(await typeface.arrayBuffer())));
  for (const id of ['moonlight', 'touches']) {
    const file = 'frontend/garden/' + id + '.mp3';
    const response = await fetch(origin + '/' + file);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('content-type'), 'audio/mpeg');
    const disk = require('node:fs').readFileSync(path.join(__dirname, '..', file));
    assert.ok(disk.length > 0 && disk.equals(Buffer.from(await response.arrayBuffer())), file);
    assert.equal((await fetch(origin + '/' + file, {headers:{'Sec-Fetch-Site':'cross-site'}})).status, 403);
  }
  assert.equal((await fetch(origin + '/frontend/garden/unlisted.mp3')).status, 404);
  const {phoneScripts} = require('../snow-phone-music.cjs');
  assert.deepEqual(scripts.flatMap(file => phoneScripts.get('/' + file) ?? [file]), files.filter(file => file.endsWith('.js')));
  assert.equal(new Set(files).size, files.length);
  for (const [url, sources] of phoneScripts) {
    const response = await fetch(origin + url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('content-type'), /^text\/javascript/);
    assert.equal(await response.text(), sources.map(file =>
      require('node:fs').readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n;\n'));
    assert.equal((await fetch(origin + url, {headers:{'Sec-Fetch-Site':'cross-site'}})).status, 403);
  }
  assert.equal((await fetch(origin + '/frontend/phone-other.js')).status, 404);
  const localhost = 'http://localhost:' + port;
  assert.equal((await fetch(localhost + '/')).status, 403);
  assert.equal((await fetch(localhost + '/api/music/qr/challenge')).status, 200);
  assert.equal((await fetch(origin + '/api/music/search?keyword=')).status, 400);
  assert.equal((await fetch(origin + '/storage/synthetic-private-fixture.json')).status, 404);
  assert.equal((await fetch(origin + '/storage/legacy-store.js', {headers:{'Sec-Fetch-Site':'cross-site'}})).status, 403);
});
