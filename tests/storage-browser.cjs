const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createServer} = require('node:http');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const test = require('node:test');
const {chromium} = require(process.env.SNOW_PLAYWRIGHT_MODULE || 'playwright');

const root = path.join(__dirname, '..');
const raw = readFileSync(path.join(__dirname, 'fixtures', 'legacy-save.json'), 'utf8');
const fileUrl = pathToFileURL(path.join(root, '小手机.html')).href;
const key = 'xiaoshouji-demo-v1';

test('browser origins, legacy entry point, and backup download/verify/restore', async t => {
  const files = new Map([
    ['/', ['小手机.html', 'text/html']],
    ...Array.from(require('../snow-phone-music.cjs').phoneAssets, ([url,file]) =>
      [url, [file, file.endsWith('.css') ? 'text/css' : 'text/javascript']]),
    ['/storage/legacy-store.js', ['storage/legacy-store.js', 'text/javascript']],
    ['/storage/snapshot.js', ['storage/snapshot.js', 'text/javascript']],
    ['/ai/core-client.js', ['ai/core-client.js', 'text/javascript']]
  ]);
  const server = createServer((req, res) => {
    if (req.url === '/api/v1/b2/session') {
      res.writeHead(401, {'Content-Type': 'application/json'}).end(JSON.stringify({error:'session_required'}));
      return;
    }
    const asset = files.get(req.url.split('?')[0]);
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type': asset[1] + '; charset=utf-8'}).end(readFileSync(path.join(root, asset[0])));
  });
  await new Promise(resolve => server.listen(0, resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });

  const options = process.env.SNOW_CHROMIUM ? {executablePath: process.env.SNOW_CHROMIUM} : {};
  const browser = await chromium.launch(options);
  t.after(() => browser.close());
  const context = await browser.newContext({acceptDownloads: true});
  // An accidental AI, music, or newspaper request fails locally without an external connection.
  const external = [];
  await context.route(/^https?:\/\//, route => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname) && Number(url.port) === server.address().port) {
      return route.continue();
    }
    if (!['fonts.gstatic.com', 'fonts.googleapis.com'].includes(url.hostname)) external.push(url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const port = server.address().port;
  const origin = 'http://127.0.0.1:' + port + '/';
  const localhost = 'http://localhost:' + port + '/';

  for (const [url, label] of [[fileUrl, 'file'], [localhost, 'localhost'], [origin, 'loopback']]) {
    await page.goto(url + '?maintenance=1');
    assert.equal(await page.locator('[data-backup]').count(), 1);
    await page.evaluate(({key, label}) => localStorage.setItem(key, JSON.stringify({settings: {}, label})), {key, label});
  }
  for (const [url, label] of [[fileUrl, 'file'], [localhost, 'localhost'], [origin, 'loopback']]) {
    await page.goto(url + '?maintenance=1');
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).label, key), label);
  }

  await page.evaluate(async raw => {
    const store = SnowPhoneLegacyStore.createStore();
    store.replaceRaw(raw);
    await store.books('readwrite', shelf => {
      shelf.put({id:'book-1', title:'合成书籍', format:'txt', text:'合成正文', progress:0, discussion:[]});
      shelf.put({id:'model-output:private-chat:2026-12-09:fixture',recordType:'model-output',feature:'private-chat',
        day:'2026-12-09',createdAt:'2026-12-09T00:00:00.000Z',kind:'text',output:'合成模型归档'});
      return shelf.put({id:'progress:book-1', readingState:{anchor:2, progress:0.5, finished:undefined, discussion:[]}});
    });
  }, raw);
  async function downloadBackup() {
    const pending = page.waitForEvent('download');
    await page.locator('[data-backup]').click();
    const download = await pending;
    assert.match(download.suggestedFilename(), /^snow-phone-backup-.*\.json$/);
    const parts = [];
    for await (const chunk of await download.createReadStream()) parts.push(chunk);
    return Buffer.concat(parts);
  }
  const backup = await downloadBackup();

  await page.goto(localhost + '?maintenance=1');
  await downloadBackup();
  await page.locator('input[type=file]').setInputFiles({name:'synthetic.json', mimeType:'application/json', buffer:backup});
  await page.getByText(/Checksum passed/).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('[data-restore]').click();
  await page.getByText(/Restore committed/).waitFor();

  async function verifyState(url) {
    await page.goto(url + '?maintenance=1');
    const result = await page.evaluate(async () => {
      const store = SnowPhoneLegacyStore.createStore();
      const records=await store.books('readonly', shelf => shelf.getAll());
      const book=records.find(row=>row.id==='book-1'),progress=records.find(row=>row.id==='progress:book-1');
      return {raw:store.readRaw(), title:book.title, anchor:progress.readingState.anchor,
        hasFinished:Object.hasOwn(progress.readingState, 'finished'),archive:records.find(row=>row.recordType==='model-output')?.output};
    });
    assert.deepEqual(result, {raw, title:'合成书籍', anchor:2, hasFinished:true,archive:'合成模型归档'});
  }
  await verifyState(localhost);

  const failures = await page.evaluate(async () => {
    const store = SnowPhoneLegacyStore.createStore();
    const current = await SnowPhoneSnapshot.verify(await SnowPhoneSnapshot.capture(store, 'fixture'));
    const incoming = {...current, raw:JSON.stringify({settings:{}}), records:[{id:'new-book'}]};
    const failure = async (adapter, baseline) => {
      try { await SnowPhoneSnapshot.restore(adapter, incoming, baseline); }
      catch (error) { return error.name + ' ' + error.message; }
      return 'unexpected success';
    };
    const version=()=>({...current,version:store.readVersion()});
    const stale = await failure(store, {...current, version:{...store.readVersion(),raw:null}});
    const quota = await failure({...store, replaceRaw() { throw new DOMException('full', 'QuotaExceededError'); }}, version());
    let transaction;
    const aborted = await failure({
      ...store,
      books(mode, action) {
        return store.books(mode, (shelf, tx) => {
          transaction = tx;
          return action(shelf, tx);
        });
      },
      replaceRaw(raw) {
        store.replaceRaw(raw);
        if (raw === incoming.raw) transaction.abort();
      }
    }, version());
    return {stale, quota, aborted};
  });
  assert.match(failures.stale, /Save changed/);
  assert.match(failures.quota, /QuotaExceededError/);
  assert.match(failures.aborted, /aborted/i);
  await verifyState(localhost);
  await verifyState(origin);

  await page.goto(origin);
  await page.waitForFunction(() => document.querySelector('#view').textContent.trim().length > 0);
  assert.equal(await page.locator('[data-backup]').count(), 0);
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).messages.length, key), 2);
  const staleTab=await context.newPage();
  await staleTab.goto(origin);
  await staleTab.locator('#dock [data-go="settings"]').click();
  await staleTab.locator('[data-go="accent"]').click();
  await page.locator('#dock [data-go="messages"]').click();
  await page.locator('[data-role="synthetic-char"][data-go="chat"]').click();
  await page.locator('#chatForm textarea[name="message"]').fill('合成私聊回归');
  await page.locator('#chatForm .chat-send').click();
  await page.waitForFunction(key => {
    const messages = JSON.parse(localStorage.getItem(key)).messages;
    return messages.some(message => message.text === '合成私聊回归' && message.author === 'user');
  }, key);
  await page.getByText(/session-links[.]txt/).waitFor()
    .catch(async error => { throw new Error((await page.locator('#view').innerText())+'\n'+error.message); });
  const conflicts=[];
  const dismissed=new Promise(resolve=>staleTab.once('dialog',async dialog=>{
    conflicts.push(dialog.message());await dialog.dismiss();resolve();
  }));
  await staleTab.locator('[data-accent-preset]').last().click();
  assert.ok((await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).messages,key))
    .some(message=>message.text==='合成私聊回归'));
  await dismissed;
  assert.match(conflicts[0],/重新加载|Reload/);
  // Restoring an identical raw save still invalidates a tab opened before the restore.
  await staleTab.reload();
  await staleTab.locator('#dock [data-go="settings"]').click();
  await staleTab.locator('[data-go="accent"]').click();
  const restoredRaw=await page.evaluate(async ()=>{
    const store=SnowPhoneLegacyStore.createStore();
    const version=store.readVersion();
    const snapshot=await SnowPhoneSnapshot.verify(await SnowPhoneSnapshot.capture(store,'fixture'));
    await SnowPhoneSnapshot.restore(store,snapshot,{...snapshot,version});
    return store.readRaw();
  });
  const restoredConflict=new Promise(resolve=>staleTab.once('dialog',async dialog=>{
    const message=dialog.message();await dialog.dismiss();resolve(message);
  }));
  await staleTab.locator('[data-accent-preset]').first().click();
  assert.match(await restoredConflict,/重新加载|Reload/);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),restoredRaw);
  await staleTab.close();
  await page.goto(origin);
  await page.locator('#dock [data-go="messages"]').click();
  await page.locator('#dock [data-go="feed"]').click();
  await page.getByText('合成动态', {exact:true}).waitFor();
  await page.evaluate(key => {
    const save = JSON.parse(localStorage.getItem(key));
    save.posts[0].text = '重新读取的合成动态';
    localStorage.setItem(key, JSON.stringify(save));
  }, key);
  await page.locator('[data-action="refreshMoments"]').click();
  await page.getByText(/session-links[.]txt/).waitFor();
  await page.goto(origin);
  await page.locator('#dock [data-go="messages"]').click();
  await page.locator('#dock [data-go="feed"]').click();
  await page.getByText('重新读取的合成动态', {exact:true}).waitFor();
  await page.goto(origin);
  await page.locator('#dock [data-go="messages"]').waitFor();
  const reading = page.locator('[data-desktop-app="阅读"]');
  const pages = page.locator('[data-desktop-page]');
  for (let index = 1; !(await reading.count()) && index < await pages.count(); index++) {
    await pages.nth(index).click();
  }
  await reading.click();
  await page.getByText('合成书籍', {exact:true}).first().waitFor();
  await page.locator('[data-book="open"][data-book-id="book-1"]').click();
  await page.locator('.book-pages').getByText('合成正文').waitFor();
  await page.goto(fileUrl);
  await page.waitForFunction(() => document.querySelector('#view').textContent.trim().length > 0);
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).label, key), 'file');

  await page.goto(origin + '?maintenance=1');
  await page.evaluate(key => localStorage.setItem(key, '{broken'), key);
  const alerts = [];
  page.on('dialog', dialog => { alerts.push(dialog.message()); return dialog.accept(); });
  await page.goto(origin);
  await page.waitForFunction(() => document.querySelector('#view').textContent.trim().length > 0);
  assert.match(alerts[0], /存档损坏/);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), '{broken');
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
});

test('home recent card shows the last spoken line from Char without editing messages',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().url().startsWith('file:')?route.continue():route.abort());
  const cases=[
    ['旁白。\n「第一句。」\n他转过身。\n「最后一句？」\n他笑了。','「最后一句？」'],
    ['轻声说：“晚安。”','“晚安。”'],
    ['早安。今天好吗？','今天好吗？'],
    ['明天见','明天见']
  ];
  await page.goto(fileUrl+'?maintenance=1');
  for(const [text,expected] of cases){
    const messages=[{role:'a',author:'char',text,createdAt:20},{role:'a',author:'user',text:'用户回复',createdAt:30},
      {role:'b',author:'char',text:'较早的话',createdAt:10}];
    await page.evaluate(({key,messages})=>localStorage.setItem(key,JSON.stringify({
      roles:[{id:'a',name:'甲'},{id:'b',name:'乙'}],messages,settings:{},wallet:{ledger:[],nextSalaryMonth:25000}
    })),{key,messages});
    await page.goto(fileUrl);
    const card=page.locator('[data-card="recent"]');
    assert.equal(await card.locator('p').textContent({timeout:5000}),expected);
    assert.equal(await card.locator('[data-go="chat"]').getAttribute('data-role'),'a');
    assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).messages,key),messages);
  }
});

test('Our Days follows the accepted couple and ignores unrelated dates and desktop selections',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>route.request().url().startsWith('file:')?route.continue():route.abort());
  await page.goto(fileUrl+'?maintenance=1');
  const date=await page.evaluate(()=>{
    const d=new Date();
    d.setDate(d.getDate()-3);
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  });
  const card=page.locator('[data-card="ourDays"]');
  for(const [fields,days] of [
    [{},null],
    [{date,togetherRoleId:'b',couples:{b:{}}},null],
    [{date,togetherRoleId:'removed',couples:{removed:{acceptedAt:1}}},null],
    [{togetherRoleId:'b',couples:{b:{acceptedAt:1}}},0],
    [{date,togetherRoleId:'b',couples:{b:{acceptedAt:1}}},0],
    [{date,togetherRoleId:'b',couples:{a:{acceptedAt:2,anniversary:date},b:{acceptedAt:1}}},0],
    [{date:'2000-01-01',togetherRoleId:'b',couples:{b:{acceptedAt:1,anniversary:date}}},3]
  ]){
    await page.evaluate(({key,fields})=>localStorage.setItem(key,JSON.stringify({
      roles:[{id:'a',name:'甲'},{id:'b',name:'乙'}],settings:{systemLanguage:'zh-CN'},coupleDesktopRoleId:'a',
      wallet:{ledger:[],nextSalaryMonth:25000},...fields
    })),{key,fields});
    await page.goto(fileUrl);
    if(days===null){
      assert.equal(await card.locator('.desktop-card-content').innerText(),'Not yet');
      assert.equal(await card.locator('.avatar').count(),0);
    }else{
      assert.equal(await card.locator('.our-days-person b').first().textContent(),'乙');
      assert.equal(await card.locator('.our-days-count strong').textContent(),String(days));
    }
    await card.locator('[data-go="情侣空间"]').click();
    if(days===null)await page.locator('[data-action="startTogether"]').waitFor();
    else assert.match(await page.locator('[data-together-stat="date"] small').textContent(),new RegExp('相伴 '+days+' 天'));
    await page.goto(fileUrl+'?maintenance=1');
  }
});
