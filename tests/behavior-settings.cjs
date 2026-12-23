const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createServer} = require('node:http');
const path = require('node:path');
const test = require('node:test');
const {chromium} = require(process.env.SNOW_PLAYWRIGHT_MODULE || 'playwright');

const root = path.join(__dirname, '..');
const stateKey = 'xiaoshouji-demo-v1';
const seed = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'legacy-save.json'), 'utf8'));
const files = new Map([
  ['/', ['小手机.html', 'text/html']],
  ...Array.from(require('../snow-phone-music.cjs').phoneAssets, ([url,file]) =>
      [url, [file, file.endsWith('.css') ? 'text/css' : 'text/javascript']]),
  ['/storage/legacy-store.js', ['storage/legacy-store.js', 'text/javascript']],
  ['/storage/snapshot.js', ['storage/snapshot.js', 'text/javascript']],
  ['/ai/core-client.js', ['ai/core-client.js', 'text/javascript']]
]);

async function serveStatic(t) {
  const server = createServer((req, res) => {
    if (req.url === '/api/v1/b2/session' || req.url === '/api/v1/b2/settings-session') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'snow_phone_synthetic_session=1; Path=/; HttpOnly; SameSite=Strict'
      }).end(JSON.stringify({csrf: 'synthetic-csrf'}));
      return;
    }
    if (req.url.startsWith('/api/v1/b2/')) {
      res.writeHead(401, {'Content-Type': 'application/json'}).end(JSON.stringify({error: 'session_required'}));
      return;
    }
    const asset = files.get(req.url.split('?')[0]);
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type': asset[1] + '; charset=utf-8'}).end(readFileSync(path.join(root, asset[0])));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function seededContext(browser, origin, settings, timezoneId) {
  const context = await browser.newContext({timezoneId});
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const stored = {...seed, settings: {...(seed.settings || {}), ...settings}};
  await context.addInitScript(({key, stored}) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(stored));
  }, {key: stateKey, stored});
  return context;
}

async function launch(t) {
  const options = process.env.SNOW_CHROMIUM ? {executablePath: process.env.SNOW_CHROMIUM} : {};
  const browser = await chromium.launch(options);
  t.after(() => browser.close());
  return browser;
}

// The retired schedule switch must not shift the stored values of the switches that
// remain, and toggling a switch must only write its own key.
test('retired schedule switch is gone and the remaining behavior keys keep their values', async t => {
  const origin = await serveStatic(t);
  const browser = await launch(t);
  const context = await seededContext(browser, origin,
    {behavior3: true, behavior4: false, behavior5: true, behavior8: true});
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(origin + '/', {waitUntil:'domcontentloaded'});
  await page.evaluate(() => {
    const navigate = globalThis.go;
    if (typeof navigate === 'function') navigate('behavior');
  });
  await page.locator('[data-setting^="behavior"]').first().waitFor();

  assert.deepEqual(await page.locator('[data-setting^="behavior"]')
    .evaluateAll(nodes => nodes.map(node => node.dataset.setting)),
  ['behavior0', 'behavior1', 'behavior2', 'behavior4', 'behavior6', 'behavior7', 'behavior8']);
  assert.equal(await page.locator('[data-setting="behavior3"]').count(), 0);
  assert.equal(await page.locator('[data-setting^="behavior"]').count(), 7);
  // The weather row is a dedicated control bound to behavior5, not a plain switch.
  assert.equal(await page.locator('[data-weather-enabled]').count(), 1);
  assert.equal(await page.locator('[data-weather-enabled]').isChecked(), true);
  assert.equal(await page.getByText('自动生成角色日程', {exact: true}).count(), 0);
  assert.equal(await page.getByText('Allow Char to generate its own schedule.', {exact: true}).count(), 0);

  await page.locator('[data-setting="behavior4"]').check();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).settings.behavior4 === true, stateKey);
  const afterCheck = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).settings, stateKey);
  assert.equal(afterCheck.behavior4, true);
  assert.equal(afterCheck.behavior5, true);
  assert.equal(afterCheck.behavior8, true);
  assert.equal(afterCheck.behavior3, true, 'the retired key is preserved and never rewritten');

  await page.locator('[data-setting="behavior8"]').uncheck();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).settings.behavior8 === false, stateKey);
  const afterUncheck = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).settings, stateKey);
  assert.equal(afterUncheck.behavior8, false);
  assert.equal(afterUncheck.behavior5, true);
  assert.equal(afterUncheck.behavior3, true);
});

// Time awareness is sent only while behavior2 is on. The server never infers the switch.
for (const zone of ['UTC','Asia/Hong_Kong']) test('private chat carries local time only while the time switch is on in '+zone, async t => {
  const origin = await serveStatic(t);
  const browser = await launch(t);
  const context = await seededContext(browser, origin, {behavior2: true}, zone);
  await context.route('**/api/v1/b2/private-chat', route => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({error: 'synthetic_offline'})
  }));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);

  const send = async text => {
    await page.locator('#chatForm textarea[name=message]').fill(text);
    const [request] = await Promise.all([
      page.waitForRequest(request => request.url().endsWith('/api/v1/b2/private-chat')),
      page.locator('#chatForm .chat-send[type=submit]').click()
    ]);
    return JSON.parse(request.postData() || '{}');
  };
  const openChat = async () => {
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-go=chat][data-role=synthetic-char]').click();
  };

  await page.goto(origin + '/', {waitUntil:'domcontentloaded'});
  await openChat();
  const enabled = await send('时间感知开启');
  const time = enabled.context && enabled.context.time;
  assert.ok(time, 'the time context must travel while behavior2 is on');
  assert.match(time.localDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(time.localTime, /^([01]\d|2[0-3]):[0-5]\d$/);
  assert.match(time.weekday, /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)$/);
  assert.equal(time.utcOffsetMinutes, await page.evaluate(stamp => 0 - new Date(stamp).getTimezoneOffset(), time.capturedAt));
  assert.match(time.capturedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
  assert.equal(time.localDate, await page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  }));
  assert.ok(time.timeZone.length > 0);

  await page.evaluate(key => {
    const stored = JSON.parse(localStorage.getItem(key));
    stored.settings.behavior2 = false;
    localStorage.setItem(key, JSON.stringify(stored));
  }, stateKey);
  await page.goto(origin + '/', {waitUntil:'domcontentloaded'});
  await openChat();
  const disabled = await send('时间感知关闭');
  assert.equal(disabled.context && disabled.context.time, undefined, 'no time data once the switch is off');
  assert.doesNotMatch(JSON.stringify(disabled), /User Local Time Context/);
});
