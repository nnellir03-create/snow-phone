const {oncePhoneDialog}=require('./phone-dialogs.cjs');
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

for (const scenario of ['missing', 'overdue']) test('read-only navigation preserves old keys and a ' + scenario + ' wallet', async t => {
  const origin = await serveStatic(t);
  const context = await seededContext(await launch(t), origin, {systemLanguage:'zh-CN'}, 'UTC');
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2026-06-06T12:00:00Z'));
  await page.goto(origin + '/?maintenance=1');
  const raw = await page.evaluate(({key, scenario}) => {
    const state = JSON.parse(localStorage.getItem(key));
    state.desktopNotes = [{roleId:'synthetic-char', text:'Today', createdAt:Date.now()}];
    if (scenario === 'missing') delete state.wallet;
    else state.wallet = {nextSalaryMonth:2026 * 12 + 5, ledger:[{id:'opening', kind:'opening', cents:2000}]};
    localStorage.setItem('snow-phone-owntracks-password', 'synthetic-sentinel');
    localStorage.setItem(key, JSON.stringify(state));
    return localStorage.getItem(key);
  }, {key:stateKey, scenario});
  await page.goto(origin);
  for (let pass = 0; pass < 2; pass++) {
    if (pass) await page.reload();
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('#dock [data-go=me]').click();
    await page.locator('[data-go="钱包"]').click();
    const amount = await page.locator('.wallet-balance').innerText();
    assert.match(amount, scenario === 'missing' ? /11,?000\.00/ : /6,?020\.00/);
    assert.equal(await page.evaluate(({key, raw}) => localStorage.getItem(key) === raw, {key:stateKey, raw}), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('snow-phone-owntracks-password')), 'synthetic-sentinel');
  }
  // An actual payday while this page is running remains a once-only business event.
  await page.clock.setFixedTime(new Date('2026-07-05T00:01:00Z'));
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).wallet?.ledger
    .some(row => row.id === 'salary:2026-07-05'), stateKey);
  const ledger = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).wallet.ledger, stateKey);
  assert.deepEqual(ledger.map(row => row.id), scenario === 'missing' ?
    ['opening', 'salary:2026-07-05'] : ['opening', 'salary:2026-06-05', 'salary:2026-07-05']);
});

for (const result of ['untouched', 'declined', 'save failure', 'confirmed']) test('first-run wallet after transfer ' + result, async t => {
  const origin = await serveStatic(t);
  const context = await seededContext(await launch(t), origin, {systemLanguage:'zh-CN'}, 'UTC');
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.route(origin + '/', async route => {
    const html = readFileSync(path.join(root, '小手机.html'), 'utf8');
    const hook = 'async function save(avatarUpdate){';
    await route.fulfill({contentType:'text/html', body:html.replace(hook, 'globalThis.fixture={state,save};' + hook)});
  });
  await page.goto(origin + '/?maintenance=1');
  await page.evaluate(key => {
    const state = JSON.parse(localStorage.getItem(key));
    delete state.wallet;
    state.desktopNotes = [{roleId:'synthetic-char', text:'Today', createdAt:Date.now()}];
    localStorage.setItem(key, JSON.stringify(state));
  }, stateKey);
  await page.goto(origin);
  assert.equal(await page.evaluate(() => globalThis.fixture.state.wallet?.ledger[0].kind), 'opening');
  if (result !== 'untouched') {
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-role=synthetic-char]').click();
    await page.locator('[data-action=extras]').click();
    await page.locator('[data-extra="转账"]').click();
    await page.locator('#chatTransferAmount').fill(result === 'declined' ? '999999' : '3.25');
    if (result === 'save failure') {
      await oncePhoneDialog(page, dialog => dialog.accept());
      await page.evaluate(key => {
        const write = globalThis.Storage.prototype.setItem;
        globalThis.Storage.prototype.setItem = function(name, value) {
          if (name === key) {
            globalThis.Storage.prototype.setItem = write;
            throw new globalThis.DOMException('simulation', 'QuotaExceededError');
          }
          return write.call(this, name, value);
        };
      }, stateKey);
    }
    await page.locator('#chatTransfer button[type=submit]').click();
    if (result === 'confirmed') {
      await page.locator('.mine.chat-transfer-message').waitFor();
      const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
      assert.equal(saved.wallet.ledger.at(-1).cents, -325);
      assert.equal(saved.messages.filter(row => row.transferCents === 325).length, 1);
      return;
    }
    await page.locator('#chatTransfer [role=status]').filter({hasText:result === 'declined' ? /不足/ : /未保存/}).waitFor();
  }
  assert.equal(await page.evaluate(async key => {
    const {state,save} = globalThis.fixture;
    state.settings.systemLanguage = 'en';
    if (!await save()) throw Error('save failed');
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved.settings.systemLanguage !== 'en' || saved.messages.some(row => row.transferCents === 325)) throw Error('unexpected save');
    return Object.hasOwn(JSON.parse(localStorage.getItem(key)), 'wallet');
  }, stateKey), false);
});

test('an unchanged home minute does not redraw the clock or read the whole save for a published note', async t => {
  const origin = await serveStatic(t);
  const context = await seededContext(await launch(t), origin, {systemLanguage:'zh-CN'}, 'UTC');
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.install({time:new Date('2026-06-06T00:01:00Z')});
  await page.clock.pauseAt(new Date('2026-06-06T00:02:00Z'));
  await page.goto(origin + '/?maintenance=1');
  await page.evaluate(key => {
    const state = JSON.parse(localStorage.getItem(key));
    state.desktopNotes = [{roleId:'synthetic-char', text:'Today', createdAt:Date.now()}];
    localStorage.setItem(key, JSON.stringify(state));
  }, stateKey);
  await page.goto(origin);
  assert.equal(await page.locator('#clock').textContent(), '00:02');
  assert.equal(await page.locator('#today').textContent(), '6月6日星期六');
  await page.evaluate(key => {
    globalThis.clockWrites = globalThis.archiveReads = 0;
    const observer = new globalThis.MutationObserver(records => { globalThis.clockWrites += records.length; });
    for (const el of globalThis.document.querySelectorAll('#clock,#today')) observer.observe(el, {childList:true});
    const read = globalThis.Storage.prototype.getItem;
    globalThis.Storage.prototype.getItem = function(name) {
      if (name === key) globalThis.archiveReads++;
      return read.call(this, name);
    };
  }, stateKey);
  await page.clock.runFor(2100);
  assert.deepEqual(await page.evaluate(() => [globalThis.clockWrites, globalThis.archiveReads]), [0, 0]);
  await page.clock.fastForward(60000);
  assert.equal(await page.locator('#clock').textContent(), '00:03');
});

test('desktop pagination and wallet filters preserve mounted controls during touch navigation', async t => {
  const origin = await serveStatic(t);
  const context = await seededContext(await launch(t), origin, {systemLanguage:'en'});
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewportSize({width:390, height:844});
  await page.goto(origin);
  const messages = await page.locator('#dock [data-go=messages]').elementHandle();
  await page.locator('[data-desktop-page="1"]').click();
  await page.locator('[data-desktop-page="0"]').click();
  assert.equal(await messages.evaluate(el => el.isConnected), true);
  await messages.click();
  const start = await page.locator('#dock [data-go=messages]').boundingBox();
  const end = await page.locator('#dock [data-go=me]').boundingBox();
  await page.mouse.move(start.x + start.width/2, start.y + start.height/2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width/2, end.y + end.height/2, {steps:5});
  await page.mouse.up();
  await page.locator('[data-go="钱包"]').click();
  const tab = await page.locator('[data-wallet-category=income]').elementHandle();
  await tab.click();
  assert.equal(await tab.evaluate(el => el.isConnected && el.getAttribute('aria-pressed') === 'true'), true);
  assert.match(await page.locator('.wallet-entry').innerText(), /11,?000\.00/);
});

test('habit rings paint the saved progress without encoding desktop bitmaps', async t => {
  const origin = await serveStatic(t);
  const context = await seededContext(await launch(t), origin, {systemLanguage:'zh-CN'}, 'UTC');
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2026-06-06T12:00:00Z'));
  await page.goto(origin + '/?maintenance=1');
  await page.evaluate(key => {
    const state = JSON.parse(localStorage.getItem(key));
    state.habitCheckins = {'2026-06-06':{'habit-water':4, 'habit-meals':3, 'habit-steps':0}};
    localStorage.setItem(key, JSON.stringify(state));
  }, stateKey);
  await page.addInitScript(() => {
    globalThis.bitmapEncodes = 0;
    const canvas = globalThis.HTMLCanvasElement.prototype, encode = canvas.toDataURL;
    canvas.toDataURL = function(...args) {
      globalThis.bitmapEncodes++;
      return encode.apply(this, args);
    };
  });
  await page.goto(origin);
  const rings = page.locator('.habit-ring');
  await rings.first().waitFor();
  assert.equal(await page.evaluate(() => globalThis.bitmapEncodes), 0);
  assert.deepEqual(await rings.locator('strong').allTextContents(), ['4', '3', '0']);
  assert.deepEqual(await rings.evaluateAll(items => items.map(item =>
    item.querySelector('[stroke-dasharray]')?.getAttribute('stroke-dasharray') ?? null)), ['0.5 1', '1 1', null]);
  await page.locator('[data-habit="habit-water"]').click();
  assert.equal(await rings.first().locator('strong').textContent(), '5');
});

test('home skips memory CSS, then navigation retries a failed load in the original cascade position', async t => {
  const origin = await serveStatic(t);
  const context = await seededContext(await launch(t), origin, {});
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  let requests = 0;
  await page.route(origin + '/frontend/memory.css', route => {
    requests++;
    return requests === 1 ? route.abort() : route.continue();
  });
  await page.goto(origin);
  await page.locator('[data-card="recent"]').waitFor();
  assert.equal(requests, 0);

  const failed = page.waitForEvent('requestfailed', req => req.url().endsWith('/frontend/memory.css'));
  await page.locator('#dock [data-go="messages"]').click();
  await failed;
  await page.locator('link[data-href="frontend/memory.css"]:not([href])').waitFor({state:'attached'});
  await page.locator('[data-go="chat"][data-role="synthetic-char"]').click();
  await page.waitForFunction(() => globalThis.document.querySelector('link[href="frontend/memory.css"]')?.sheet);
  const order = await page.evaluate(() => Array.from(globalThis.document.styleSheets)
    .filter(sheet => sheet.href?.includes('/frontend/')).map(sheet => new URL(sheet.href).pathname.split('/').pop()));
  assert.deepEqual(order, ['base.css', 'communication.css', 'apps.css', 'layout.css', 'memory.css', 'overrides.css']);
  await page.locator('[data-go="profileFromChat"]').click();
  await page.locator('[data-mem="memory"]').first().click();
  await page.locator('.memory-ui').waitFor();
  assert.equal(requests, 2);
});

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

for(const systemLanguage of ['zh-CN','en'])test('failed private reply survives reopening and retries the same turn without duplicate bubbles '+systemLanguage, async t => {
  const origin = await serveStatic(t);
  const browser = await launch(t);
  const context = await seededContext(browser, origin, {systemLanguage}, 'UTC');
  const calls = [];
  await context.route('**/api/v1/b2/private-chat', route => {
    const body = route.request().postDataJSON();
    calls.push(body);
    if (calls.length !== 3) return route.fulfill({status:503,json:{error:'synthetic_offline'}});
    const done = {turnId:body.turnId,attemptId:body.attemptId,reply:{bubbles:['Synthetic success']}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(done)+'\n\n'});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  async function enter() {
    await page.goto(origin + '/');
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-go=chat][data-role=synthetic-char]').click();
  }
  await enter();
  const send = page.locator('#chatForm .chat-send[type=submit]');
  const retry = page.locator('#thread [data-action=retryChat]');
  const input = page.locator('#chatForm textarea[name=message]');
  await input.fill('Synthetic retry');
  await send.click();
  await retry.waitFor();
  await page.locator('.chat-header .back-key').click();
  await page.locator('[data-go=chat][data-role=synthetic-char]').click();
  await retry.waitFor();
  await enter();
  assert.equal(await retry.count(),1);
  assert.match(await page.locator('.chat-reply-status').innerText(),systemLanguage==='zh-CN'?/回复失败/:/Reply failed/);
  assert.equal(calls.length,1);
  await retry.click();
  await retry.waitFor();
  await send.click();
  await page.getByText('Synthetic success',{exact:true}).waitFor();
  assert.equal(calls.length,3);
  assert.equal(new Set(calls.map(call=>call.turnId)).size,1);
  assert.equal(new Set(calls.map(call=>call.attemptId)).size,3);
  assert.ok(calls.every(call=>call.input.current.text==='Synthetic retry'));
  await enter();
  assert.equal(await retry.count(),0);
  assert.equal(await page.getByText('Synthetic retry',{exact:true}).count(),1);
  await input.fill('New failure');
  await send.click();
  await retry.waitFor();
  await input.fill('New content');
  await Promise.all([page.waitForRequest('**/api/v1/b2/private-chat'),send.click()]);
  await retry.waitFor();
  assert.equal(calls.at(-1).input.current.text,'New content');
  assert.notEqual(calls.at(-1).turnId,calls.at(-2).turnId);
});

test('reaction switch controls Char only and both sides use bare overlapping corners',async t=>{
  const origin=await serveStatic(t);
  const browser=await launch(t);
  const context=await seededContext(browser,origin,{behavior8:false},'UTC');
  const calls=[];
  await context.route('**/api/v1/b2/private-chat',route=>{
    const body=route.request().postDataJSON();
    calls.push(body);
    const done={turnId:body.turnId,attemptId:body.attemptId,reply:{bubbles:['Answer '+calls.length],reaction:'❤️'}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(done)+'\n\n'});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewportSize({width:360,height:780});
  async function open(enabled){
    await page.evaluate(({key,enabled})=>{
      const state=JSON.parse(localStorage.getItem(key));
      state.settings.behavior8=enabled;
      localStorage.setItem(key,JSON.stringify(state));
    },{key:stateKey,enabled});
    await page.reload();
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-go=chat][data-role=synthetic-char]').click();
  }
  async function send(i){
    await page.locator('#chatForm textarea').first().fill('Question '+i);
    await page.locator('#chatForm .chat-send').click();
    await page.getByText('Answer '+i,{exact:true}).waitFor();
  }
  await page.goto(origin+'/');
  await open(false);
  await send(1);
  assert.equal(calls[0].input.app?.reactions,undefined);
  const bubble=text=>page.locator('#thread [data-bubble]').filter({hasText:text});
  assert.equal(await bubble('Question 1').locator('.reaction-badge').count(),0);
  await open(true);
  await send(2);
  assert.ok(calls[1].input.app.reactions.includes('❤️'));
  await bubble('Question 2').locator('.reaction-badge').waitFor();
  await send(3);
  assert.equal(calls[2].input.app?.reactions,undefined);
  await open(false);
  await bubble('Answer 2').click();
  await page.locator('[data-message=reactions]').click();
  await page.locator('[data-reaction="1"]').click();
  for(const [text,mine] of [['Question 2',true],['Answer 2',false]]){
    const target=bubble(text);
    await target.locator('.reaction-badge').waitFor();
    const rect=await target.evaluate(el=>{
      const item=el.querySelector('.reaction-badge'),style=globalThis.getComputedStyle(item);
      return {bubble:el.getBoundingClientRect().toJSON(),badge:item.getBoundingClientRect().toJSON(),
        background:style.backgroundColor,shadow:style.boxShadow};
    });
    assert.equal(rect.background,'rgba(0, 0, 0, 0)');
    assert.equal(rect.shadow,'none');
    const edge=mine?rect.bubble.left:rect.bubble.right;
    assert.ok(rect.badge.left<edge&&rect.badge.right>edge);
    assert.ok(rect.badge.top<rect.bubble.bottom&&rect.badge.bottom>rect.bubble.bottom);
    assert.ok(rect.badge.left>=0&&rect.badge.right<=360);
  }
});

test('staging more lines keeps previous bubbles and the focused composer in a mixed chat', async t => {
  const origin = await serveStatic(t);
  const context = await seededContext(await launch(t), origin, {});
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewportSize({width:390, height:844});
  await page.goto(origin + '/?maintenance=1');
  await page.evaluate(key => {
    const state = JSON.parse(localStorage.getItem(key));
    state.roles.push({id:'other', name:'Other'});
    state.messages = Array.from({length:302}, (_, i) => ({
      role:i % 2 ? 'synthetic-char' : 'other', author:'user', id:'duplicate', text:'Line ' + i
    }));
    localStorage.setItem(key, JSON.stringify(state));
  }, stateKey);
  await page.goto(origin);
  await page.locator('#dock [data-go="messages"]').click();
  await page.locator('[data-go="chat"][data-role="synthetic-char"]').click();
  const rows = page.locator('#thread [data-bubble]');
  assert.deepEqual(await rows.evaluateAll(items => items.map(item => Number(item.dataset.bubble))),
    Array.from({length:151}, (_, i) => 2 * i + 1));
  for (const index of [150, 0, 51, 149, 150]) {
    const row = rows.nth(index);
    await row.scrollIntoViewIfNeeded();
    assert.equal(await row.evaluate(el => {
      const box = el.getBoundingClientRect(), clip = el.closest('#thread').getBoundingClientRect();
      return box.top >= clip.top - 1 && box.bottom <= clip.bottom + 1;
    }), true);
  }
  const input = page.locator('#chatForm textarea[name=message]');
  await input.fill('First');
  await input.press('Enter');
  const staged = page.locator('.chat-staged .bubble-text');
  const first = await staged.first().elementHandle();
  await page.setViewportSize({width:390, height:480});
  await input.fill('<second>');
  await input.press('Enter');
  assert.deepEqual(await staged.allTextContents(), ['First', '<second>']);
  assert.equal(await input.evaluate(el => el === el.ownerDocument.activeElement), true);
  assert.equal(await first.evaluate(el => el.isConnected), true);
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).messages.length, stateKey), 302);
});

test('chat photos have their own bubble with no empty caption or extra recording controls',async t=>{
  const origin=await serveStatic(t);
  const browser=await launch(t);
  const context=await seededContext(browser,origin,{},'UTC');
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewportSize({width:320,height:720});
  await page.goto(origin+'/');
  await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key));
    const canvas=globalThis.document.createElement('canvas');
    canvas.width=600;canvas.height=400;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#689ba2';ctx.fillRect(0,0,600,400);
    const photo=canvas.toDataURL(),role='synthetic-char';
    state.messages=[{role,photo,author:'user',text:'',reaction:'👍'},
      {role,photo,author:'char',text:'Photo caption',charMedia:{kind:'image',status:'done',description:'Photo caption'}}];
    localStorage.setItem(key,JSON.stringify(state));
  },stateKey);
  await page.reload();
  await page.locator('#dock [data-go=messages]').click();
  await page.locator('[data-go=chat][data-role=synthetic-char]').click();
  await page.locator('#thread img.photo').last().waitFor();
  const photos=page.locator('#thread .bubble:has(img.photo)');
  assert.equal(await photos.count(),2);
  assert.equal(await photos.locator('.bubble-text,.voice-strip').count(),0);
  assert.equal(await photos.locator('.reaction-badge').count(),1);
  const caption=page.locator('#thread .bubble').filter({hasText:'Photo caption'});
  assert.equal(await caption.locator('.voice-strip').count(),1);
  assert.equal(await caption.getAttribute('data-bubble'),await photos.last().getAttribute('data-bubble'));
  for(const item of await photos.all()){
    const box=await item.boundingBox(),img=await item.locator('img').boundingBox();
    assert.ok(Math.abs(box.width-img.width)<1&&Math.abs(box.height-img.height)<1);
    assert.ok(img.x>=0&&img.x+img.width<=320);
  }
  const preview=page.locator('dialog.chat-photo-preview');
  await photos.first().click();
  assert.equal(await preview.count(),1);
  assert.equal(await preview.locator('footer').innerText(),'');
  assert.equal(await preview.locator('footer svg').count(),3);
  const favorite=preview.locator('[data-preview-favorite]');
  await favorite.click();
  await page.waitForFunction(key=>Object.values(JSON.parse(localStorage.getItem(key)).couples?.['synthetic-char']?.keepsakes||{}).some(row=>row.photo),stateKey);
  assert.equal(await favorite.getAttribute('aria-pressed'),'true');
  const original=await photos.first().locator('img').getAttribute('src');
  assert.equal(await preview.locator('img').getAttribute('src'),original);
  const [download]=await Promise.all([page.waitForEvent('download'),preview.locator('[download]').click()]);
  assert.match(download.suggestedFilename(),/\.png$/);
  assert.equal(readFileSync(await download.path()).toString('base64'),original.split(',')[1]);
  await preview.locator('[data-preview-close]').click();
  await preview.waitFor({state:'detached'});
  await photos.last().focus();
  await page.keyboard.press('Enter');
  await preview.waitFor();
  await page.keyboard.press('Escape');
  await preview.waitFor({state:'detached'});
  await photos.last().click();
  const generated=[];
  await context.route('**/api/v1/b2/image/settings',route=>route.fulfill({json:{}}));
  await context.route('**/api/v1/b2/image/generate',route=>{
    generated.push(route.request().postDataJSON());
    return generated.length===1?route.fulfill({status:503,json:{error:'synthetic_offline'}}):
      route.fulfill({json:{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII='}});
  });
  const regenerate=preview.locator('[data-preview-regenerate]');
  await regenerate.click();
  await preview.locator('[role=status]').filter({hasText:'synthetic_offline'}).waitFor();
  assert.equal(await preview.locator('img').getAttribute('src'),original);
  await regenerate.click();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).messages.at(-1).photo!==JSON.parse(localStorage.getItem(key)).messages[0].photo,stateKey);
  assert.equal(generated.length,2);
  assert.ok(generated.every(call=>call.prompt.includes('Photo caption')&&!call.prompt.includes('base64')));
  assert.notEqual(generated[0].attemptId,generated[1].attemptId);
  assert.equal(await preview.locator('img').getAttribute('src'),await preview.locator('[download]').getAttribute('href'));
  await preview.locator('[data-preview-actions]').click();
  await page.locator('[data-message=reactions]').waitFor();
  await page.keyboard.press('Escape');
  await photos.first().click();
  await oncePhoneDialog(page,dialog=>dialog.accept('A blue cup'));
  await regenerate.click();
  await preview.waitFor({state:'detached'});
  assert.equal(generated.at(-1).prompt,'A blue cup');
  assert.equal(await photos.count(),3);
  assert.equal(await photos.first().locator('img').getAttribute('src'),original);
});

async function openDesktopApp(page,label){
  const app=page.locator('[data-desktop-app="'+label+'"]');
  for(let i=1;i<=3&&!await app.count();i++)await page.locator('[data-desktop-page="'+i+'"]').click();
  await app.click();
}

for (const scenario of ['orders', 'missing note', 'due note', 'steps', 'garden', 'forum', 'unknown note']) {
  test('opening and browsing with pending ' + scenario + ' keeps the original archive', async t => {
    const origin = await serveStatic(t);
    const context = await seededContext(await launch(t), origin, {systemLanguage:'zh-CN'}, 'UTC');
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const now = Date.parse('2026-06-06T18:00:00Z');
    await page.clock.install({time:new Date(now - 1000)});
    await page.clock.pauseAt(new Date(now));
    await page.goto(origin + '/?maintenance=1');
    const raw = await page.evaluate(({key, scenario, now}) => {
      const state = JSON.parse(localStorage.getItem(key)), roleId='synthetic-char';
      if (scenario === 'orders') {
        state.deliveryOrders = {meal:{id:'meal', roleId, payment:'character', status:'delivering', deliverAt:now-1, shop:'tea'}};
        state.shopping = {orders:[{id:'parcel', roleId, recipientId:'char:'+roleId, arrivesAt:now, lines:[{title:'box'}]}]};
      }
      if (scenario === 'unknown note') state.desktopNotePlan = {day:'2026-06-06', roleId};
      if (scenario === 'due note') state.desktopNotePlan = {day:'2026-06-06', minute:1079, roleId, text:'Existing note'};
      if (scenario === 'garden') {
        state.togetherRoleId = roleId;
        state.couples = {[roleId]:{acceptedAt:now-90000000, garden:{active:{type:'lemon', health:90, care:0, started:now-400000}}}};
      }
      if (scenario === 'forum') delete state.forum;
      localStorage.setItem(key, JSON.stringify(state));
      return localStorage.getItem(key);
    }, {key:stateKey,scenario,now});
    const requests = [];
    await page.route(origin+'/api/v1/b2/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/session')) return route.fulfill({json:{csrf:'fixture'}});
      requests.push(path);
      if (path.endsWith('/settings')) return route.fulfill({json:{activeId:'test'}});
      if (path.endsWith('/language/desktop-note-plan'))return route.fulfill({json:{
        text:JSON.stringify({publishAt:'18:08',text:'Planned after confirmation'}),requestId:'synthetic'
      }});
      return route.fulfill({status:403,json:{error:'unexpected'}});
    });
    await page.addInitScript(() => {
      globalThis.writeCount = 0;
      const storage = globalThis.Storage.prototype, put = storage.setItem;
      storage.setItem = function(...args) {
        globalThis.writeCount++;
        return put.apply(this,args);
      };
    });
    await page.goto(origin+(scenario==='steps'?'#snow-phone-steps=1650&date=2026-06-06':''));
    for(let i=0;i<2;i++){
      if(i)await page.reload();
      await page.locator('#dock [data-go=messages]').click();
      await page.locator('[data-role=synthetic-char]').click();
      await page.locator('.chat-header [data-action=back]').click();
      await page.locator('.page-heading [data-action=back]').click();
      if(scenario==='forum'||scenario==='garden')await openDesktopApp(page,scenario==='forum'?'X 论坛':'情侣空间');
      await page.clock.fastForward(125000);
      await page.waitForLoadState('networkidle');
      assert.deepEqual(await page.evaluate(({key,raw})=>[globalThis.writeCount,localStorage.getItem(key)===raw],{key:stateKey,raw}),[0,true]);
      assert.deepEqual(requests,[]);
    }
    if(scenario==='steps'){
      await page.locator('[data-habit="habit-steps"]').click();
      assert.equal(await page.locator('input[name=steps]').inputValue(),'1650');
      await page.locator('.habit-steps-sheet button.primary').click();
      await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).habitCheckins?.['2026-06-06']?.['habit-steps']===1650,stateKey);
    }
    if(scenario==='missing note'){
      await page.locator('[data-card=board] [data-go=desktopBoard]').click();
      assert.equal(await page.evaluate(()=>globalThis.writeCount),0);
      await page.locator('[data-action=desktopNote]').click();
      await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).desktopNotePlan?.text==='Planned after confirmation',stateKey);
      assert.deepEqual(requests,['/api/v1/b2/settings','/api/v1/b2/language/desktop-note-plan']);
      await page.locator('[data-action=desktopNote]').filter({hasText:'18:08'}).waitFor();
      await page.clock.fastForward(240000);
      await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).desktopNotes?.[0].text==='Planned after confirmation',stateKey);
    }
    if(scenario==='unknown note'){
      await page.locator('[data-card=board] [data-go=desktopBoard]').click();
      const action=page.locator('[data-action=desktopNote]');
      assert.equal(await action.innerText(),'留言生成结果未确认');
      assert.equal(await action.isDisabled(),true);
      assert.deepEqual(requests,[]);
      assert.equal(await page.evaluate(()=>globalThis.writeCount),0);
    }
    if(scenario==='due note'){
      await page.locator('[data-card=board] [data-go=desktopBoard]').click();
      await page.locator('.desktop-board').getByText('Existing note').waitFor();
      assert.equal(await page.locator('[data-action=desktopNote]').innerText(),'确认发布');
      assert.equal(await page.evaluate(()=>globalThis.writeCount),0);
      await page.locator('[data-action=desktopNote]').click();
      await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).desktopNotes?.[0].text==='Existing note',stateKey);
    }
  });
}

test('one deadline saves meal and shopping arrivals together, once, in timeline order',async t=>{
  const origin=await serveStatic(t);
  const context=await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC');
  const page=await context.newPage(),now=Date.parse('2026-06-06T18:00:00Z');
  await page.clock.install({time:new Date(now-1000)});
  await page.clock.pauseAt(new Date(now));
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(({key,now})=>{
    const state=JSON.parse(localStorage.getItem(key)),roleId='synthetic-char';
    state.desktopNotes=[{roleId,text:'Today',createdAt:now}];
    state.deliveryOrders={meal:{id:'meal',roleId,payment:'character',status:'delivering',deliverAt:now+70000,shop:'tea'}};
    state.shopping={orders:[{id:'parcel',roleId,recipientId:'char:'+roleId,arrivesAt:now+60000,lines:[{title:'box'}]}]};
    localStorage.setItem(key,JSON.stringify(state));
  },{key:stateKey,now});
  await page.addInitScript(key=>{
    globalThis.commits=[];
    const put=globalThis.Storage.prototype.setItem;
    globalThis.Storage.prototype.setItem=function(name,value){
      if(name===key)globalThis.commits.push(JSON.parse(value).messages.filter(m=>m.shopOrderId||m.deliveryOrderId).map(m=>m.kind));
      return put.call(this,name,value);
    };
  },stateKey);
  await page.goto(origin);
  await page.clock.fastForward(80000);
  await page.waitForFunction(()=>globalThis.commits.length>0);
  await page.clock.fastForward(60000);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(await page.evaluate(()=>globalThis.commits),[['shopArrived','deliveryArrived']]);
});

test('browsing empty apps before a language change leaves the archive without sample data',async t=>{
  const origin=await serveStatic(t);
  const context=await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC');
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key));
    delete state.shopping;
    delete state.forum;
    localStorage.setItem(key,JSON.stringify(state));
  },stateKey);
  await page.goto(origin);
  for(const label of ['购物','X 论坛']){
    await openDesktopApp(page,label);
    await page.locator('#view [data-action=back]').first().click();
  }
  await page.locator('#dock [data-go=settings]').click();
  await page.locator('[data-go=language]').click();
  await page.locator('[data-setting=systemLanguage]').selectOption('en');
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).settings.systemLanguage==='en',stateKey);
  await page.reload();
  const present=await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key));
    return ['shopping','forum'].filter(name=>Object.hasOwn(state,name));
  },stateKey);
  assert.deepEqual(present,[]);
  await openDesktopApp(page,'X 论坛');
  await page.locator('[data-forum=like]').first().click();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).forum?.likes['forum-welcome'],stateKey);
});

test('reading legacy city settings keeps the original archive until a manual update',async t=>{
  const origin=await serveStatic(t);
  const context=await seededContext(await launch(t),origin,
    {systemLanguage:'zh-CN',behavior5:true,weatherLocation:{city:'Test City'}},'UTC');
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const actions=[];
  await page.route(origin+'/',route=>{
    const html=readFileSync(path.join(root,'小手机.html'),'utf8');
    const marker='async function prepareCharacterWeather(';
    return route.fulfill({contentType:'text/html',body:html.replace(marker,'globalThis.prepareCharacterWeather=prepareCharacterWeather;'+marker)});
  });
  await page.route(origin+'/api/v1/b2/location/**',route=>{
    const req=route.request();
    actions.push(req.method());
    return route.fulfill({json:req.method()==='PUT'?{city:req.postDataJSON().city}:{}});
  });
  await page.goto(origin);
  const storage=()=>page.evaluate(key=>[JSON.parse(localStorage.getItem(key)).settings.weatherLocation?.city??null,
    localStorage.getItem('snow-phone-location-device')],stateKey);
  await page.locator('#dock [data-go=settings]').click();
  await page.locator('[data-go=behavior]').click();
  const city=page.locator('[data-weather-city]');
  await page.waitForFunction(()=>globalThis.document.querySelector('[data-weather-city]')?.value==='Test City');
  await page.waitForLoadState('networkidle');
  assert.deepEqual([actions,await storage()],[['GET'],['Test City',null]]);
  assert.deepEqual(await page.evaluate(()=>globalThis.prepareCharacterWeather('synthetic-char',new AbortController().signal)),
    {enabled:true,location:{city:'Test City'}});
  await city.fill('New City');
  await city.press('Tab');
  await page.waitForFunction(key=>!JSON.parse(localStorage.getItem(key)).settings.weatherLocation,stateKey);
  assert.deepEqual(actions,['GET','GET','PUT']);
  assert.ok((await storage())[1]);
  assert.equal(await city.inputValue(),'New City');
});

test('reading an empty legacy shelf leaves IndexedDB absent until the first book import',async t=>{
  const origin=await serveStatic(t);
  const context=await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC');
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const open=async()=>{
    await page.goto(origin);
    await openDesktopApp(page,'阅读');
  };
  const databases=()=>page.evaluate(async()=>(await globalThis.indexedDB.databases()).map(db=>db.name));
  await open();
  await page.getByText('导入 TXT 或 EPUB 开始阅读。').waitFor();
  assert.deepEqual(await databases(),[]);
  await page.locator('[data-book-file]').setInputFiles({name:'Synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('Original text.\n第二行。')});
  await page.locator('.book-shelf-list').getByText('Synthetic').first().waitFor();
  assert.deepEqual(await databases(),['snow-phone-books']);
  await open();
  await page.locator('.book-shelf-list').getByText('Synthetic').first().waitFor();
});

test('older IndexedDB browsers can inspect an absent shelf and import immediately afterwards',async t=>{
  const origin=await serveStatic(t);
  const page=await (await seededContext(await launch(t),origin,{},'UTC')).newPage();
  await page.goto(origin+'/?maintenance=1');
  const results=await page.evaluate(async()=>{
    const api=globalThis.indexedDB;
    const store=globalThis.SnowPhoneLegacyStore.createStore({indexedDB:{open:api.open.bind(api)},localStorage});
    const records=await store.books('readonly',s=>s.getAll());
    const missing=await store.books('readonly',s=>s.get('first'));
    const count=(await api.databases()).length;
    await store.books('readwrite',s=>s.put({id:'first',text:'旧版浏览器。'}));
    return [records,missing,count,await store.books('readonly',s=>s.get('first'))];
  });
  assert.deepEqual(results,[[],undefined,0,{id:'first',text:'旧版浏览器。'}]);
});

async function rejectNextSave(page){
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await page.evaluate(key=>{
    const proto=globalThis.Storage.prototype,put=proto.setItem;
    proto.setItem=function(name,value){
      if(name===key){
        proto.setItem=put;
        globalThis.rejected=true;
        throw new globalThis.DOMException('synthetic quota','QuotaExceededError');
      }
      return put.call(this,name,value);
    };
  },stateKey);
}

test('previewing reading preferences leaves an absent setting untouched until Save',async t=>{
  const origin=await serveStatic(t);
  const page=await (await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC')).newPage();
  page.setDefaultTimeout(6000);
  await page.goto(origin);
  await openDesktopApp(page,'阅读');
  await page.getByText('导入 TXT 或 EPUB 开始阅读。').waitFor();
  await page.locator('[data-book-file]').setInputFiles({name:'Preview.txt',mimeType:'text/plain',buffer:Buffer.from('原文 Original text.')});
  const reader=async()=>{
    await page.locator('[data-book=open]').click();
    await page.locator('.book-menu summary').click();
    await page.locator('[data-book=settings]').click();
  };
  await reader();
  await page.locator('.book-dialog [method=dialog] button').click();
  const back=page.locator('#view [data-action=back]').first();
  await back.click();
  await back.click();
  await page.locator('#dock [data-go=settings]').click();
  await page.locator('[data-go=language]').click();
  await page.locator('[data-setting=systemLanguage]').selectOption('en');
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).settings.systemLanguage==='en',stateKey);
  assert.equal(await page.evaluate(key=>Object.hasOwn(JSON.parse(localStorage.getItem(key)).settings,'bookReader'),stateKey),false);
  await page.reload();
  await openDesktopApp(page,'阅读');
  await reader();
  await page.locator('[data-book-form] [name=paper]').selectOption('night');
  await page.locator('[data-book-form] button.primary').click();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).settings.bookReader?.paper==='night',stateKey);
  assert.equal(await page.locator('.book-reader').evaluate(node=>node.style.getPropertyValue('--book-paper')),'#202124');
});

test('flipping a legacy keepsake displays its preview without saving a comment',async t=>{
  const origin=await serveStatic(t);
  const page=await (await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC')).newPage();
  page.setDefaultTimeout(6000);
  await page.goto(origin+'/?maintenance=1');
  const original=await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key));
    state.togetherRoleId='synthetic-char';
    state.couples={[state.togetherRoleId]:{acceptedAt:Date.now()-86400000,keepsakes:{old:{id:'old',by:'char',text:'保留这段原文'}}}};
    localStorage.setItem(key,JSON.stringify(state));
    return localStorage.getItem(key);
  },stateKey);
  await page.goto(origin);
  await openDesktopApp(page,'情侣空间');
  await page.locator('[data-couple-panel=saved-char]').click();
  const flip=page.locator('[data-keepsake-flip=old]');
  await flip.click();
  assert.match(await flip.locator('[data-comment-text]').innerText(),/保留这段原文/);
  await flip.click();
  assert.equal(await page.evaluate(key=>globalThis.navigator.locks.request(key,()=>localStorage.getItem(key)),stateKey),original);
});

for(const action of ['post','create','edit','delete'])test('a rejected manual '+action+' keeps its draft and cannot leak into another save',async t=>{
  const origin=await serveStatic(t);
  const page=await (await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC')).newPage();
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date('2026-06-06T12:00:00Z'));
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key));
    state.events=[{id:'original',date:'2026-06-06',time:'13:30',title:'原日程',note:'Original note',repeat:'never'}];
    localStorage.setItem(key,JSON.stringify(state));
  },stateKey);
  await page.route(origin+'/',route=>{
    const html=readFileSync(path.join(root,'小手机.html'),'utf8'),marker='async function save(avatarUpdate){';
    return route.fulfill({contentType:'text/html',body:html.replace(marker,
      "globalThis.saveUnrelated=()=>{state.settings.systemLanguage='en';return save();};"+marker)});
  });
  await page.goto(origin);
  const post=action==='post',remove=action==='delete';
  const read=()=>page.evaluate(key=>{
    const {events,posts}=JSON.parse(localStorage.getItem(key));
    return {events,posts};
  },stateKey);
  const before=await read();
  if(post){
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('#dock [data-go=feed]').click();
    await page.locator('[data-go=composeMoment]').click();
  }else{
    await openDesktopApp(page,'日历');
    await page.locator(action==='create'?'[data-calendar-event=""]':'[data-calendar-event=original]').click();
  }
  const form=page.locator(post?'#postForm':'#calendarForm');
  const input=form.locator(post?'[name=text]':'[name=title]');
  if(!remove)await input.fill('重试 Original');
  const submit=form.locator(remove?'[data-action=deleteEvent]':'button.primary');
  await rejectNextSave(page);
  await submit.click();
  await page.waitForFunction(()=>globalThis.rejected);
  if(remove)await page.locator('dialog[data-phone-question=alert] [value=accept]').click();
  assert.equal(await page.evaluate(()=>globalThis.saveUnrelated()),true);
  assert.deepEqual(await read(),before);
  assert.equal(await input.inputValue(),remove?'原日程':'重试 Original');
  if(remove)await oncePhoneDialog(page,dialog=>dialog.accept());
  await submit.click();
  await form.waitFor({state:'detached'});
  const {events,posts}=await read();
  if(post){
    assert.equal(posts.length,before.posts.length+1);
    assert.equal(posts.at(-1).text,'重试 Original');
  }else{
    assert.deepEqual(events.map(item=>item.title),remove?[]:action==='edit'?['重试 Original']:['原日程','重试 Original']);
    if(action==='edit')assert.equal(events[0].id,'original');
  }
});

for(const app of ['delivery','shop'])test('a rejected '+app+' confirmation can be retried without duplicate notices',async t=>{
  const origin=await serveStatic(t);
  const context=await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC');
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key)),roleId='synthetic-char',at=Date.now()-60000;
    state.deliveryOrders={meal:{id:'meal',roleId,payment:'self',status:'delivering',deliverAt:at,
      shop:'tea',recipient:'Character',items:[{name:'Tea',quantity:1,price:5}],packing:0,fee:0,total:5}};
    state.shopping={cart:[],addresses:{},recommendations:{},orders:[{id:'parcel',roleId,recipientId:'char:'+roleId,arrivesAt:at,createdAt:at-120000,
      recipient:'Character',lines:[{id:'p',title:'box',qty:1,cents:10}]}]};
    localStorage.setItem(key,JSON.stringify(state));
  },stateKey);
  await page.route(origin+'/',route=>{
    const html=readFileSync(path.join(root,'小手机.html'),'utf8');
    const marker='async function save(avatarUpdate){';
    return route.fulfill({contentType:'text/html',body:html.replace(marker,'globalThis.inspectOrders=()=>state;'+marker)});
  });
  await page.goto(origin);
  await openDesktopApp(page,app==='shop'?'购物':'外卖');
  await page.locator('[data-'+app+'=orders]').first().click();
  const confirm=page.locator('[data-'+app+'=confirm-arrival]');
  const inspect=()=>page.evaluate(()=>{
    const {deliveryOrders,shopping,messages}=globalThis.inspectOrders();
    return [deliveryOrders,shopping,messages];
  });
  const before=await inspect();
  await rejectNextSave(page);
  await confirm.click();
  await page.waitForFunction(()=>globalThis.rejected);
  assert.deepEqual(await inspect(),before);
  await confirm.click();
  await confirm.waitFor({state:'detached'});
  const saved=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),stateKey);
  assert.equal(saved.messages.filter(m=>m.kind===app+'Arrived').length,1);
  assert.equal(saved.messages.length-before[2].length,app==='delivery'?2:1);
});

test('a failed linked step import preserves the URL for explicit retry',async t=>{
  const origin=await serveStatic(t);
  const page=await (await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC')).newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2026-06-06T11:00:00Z'));
  const link=origin+'/#nellie-steps=2310&date=2026-06-06';
  await page.goto(link);
  await rejectNextSave(page);
  const submit=async()=>{
    await page.locator('[data-habit="habit-steps"]').click();
    assert.equal(await page.locator('input[name=steps]').inputValue(),'2310');
    await page.locator('.habit-steps-sheet button.primary').click();
  };
  await submit();
  await page.waitForFunction(()=>globalThis.rejected);
  assert.equal(page.url(),link);
  await submit();
  await page.waitForURL(origin+'/');
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).habitCheckins['2026-06-06']['habit-steps'],stateKey),2310);
});

test('symbol-only controls avoid loading a Chinese font until actual Chinese text is visible',async t=>{
  const origin=await serveStatic(t);
  const context=await seededContext(await launch(t),origin,{systemLanguage:'en'},'UTC');
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({
    roles:[{id:'a',name:'Synthetic',permissions:{}}],settings:{systemLanguage:'en'},
    messages:[{id:'1',role:'a',text:'Original text',author:'user',createdAt:Date.now()}]
  })),stateKey);
  const names=[];
  await page.route(origin+'/fonts/**',route=>{
    const name=new URL(route.request().url()).pathname.split('/').pop();
    names.push(name);
    if(!['xihei.ttf','roboto.ttf'].includes(name))return route.abort();
    const bytes=readFileSync(path.join(root,'fonts',name+'.br'));
    return route.fulfill({contentType:'font/ttf',body:require('node:zlib').brotliDecompressSync(bytes)});
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').click();
  await page.locator('[data-role=a][data-go=chat]').click();
  await page.locator('#thread').getByText('Original text').waitFor();
  await page.evaluate(()=>globalThis.document.fonts.ready);
  assert.deepEqual(names,['roboto.ttf']);
  assert.equal(await page.locator('.chat-identity .avatar').innerText(),'✿');
  assert.equal(await page.locator('[data-menu=chatInsights]').innerText(),'⋯');
  const input=page.locator('#chatForm textarea[name=message]');
  await input.fill('保留原文。');
  await page.evaluate(()=>globalThis.document.fonts.ready);
  assert.deepEqual(names,['roboto.ttf','xihei.ttf']);
  assert.equal(await input.inputValue(),'保留原文。');
});

test('reading an old worldbook never replaces an original entry or adds preset books to an unrelated save',async t=>{
  const origin=await serveStatic(t);
  const page=await (await seededContext(await launch(t),origin,{systemLanguage:'zh-CN'},'UTC')).newPage();
  page.setDefaultTimeout(6000);
  const original={id:'worldbook-example',name:'原书',enabled:true,depth:5,budget:1000,
    scenes:['chat'],roles:[],position:'before',entries:[{id:'bookshop',enabled:true,mode:'always',
      keywords:[],name:'个人条目',content:'原文保留。A quiet bookshop.'}]};
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(({key,original})=>{
    const state=JSON.parse(localStorage.getItem(key));
    state.worldbooks=[original];
    localStorage.setItem(key,JSON.stringify(state));
  },{key:stateKey,original});
  await page.goto(origin);
  await openDesktopApp(page,'世界书');
  await page.locator('[data-world-toggle="worldbook-little-closer"]').waitFor();
  await page.locator('#view [data-action=back]').first().click();
  await page.locator('#dock [data-go=settings]').click();
  await page.locator('[data-go=language]').click();
  await page.locator('[data-setting=systemLanguage]').selectOption('en');
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).settings.systemLanguage==='en',stateKey);
  const books=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).worldbooks,stateKey);
  assert.deepEqual(await books(),[original]);
  await page.reload();
  await openDesktopApp(page,'世界书');
  await page.locator('[data-world-toggle="worldbook-little-closer"]').check();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).worldbooks.length===2,stateKey);
  const saved=await books();
  assert.equal(saved[1].enabled,true);
  assert.deepEqual(saved[0],original);
});
