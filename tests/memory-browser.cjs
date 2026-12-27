const {oncePhoneDialog}=require('./phone-dialogs.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const fixture = require('./fixtures/legacy-save.json');

test('F1 preview uses role-scoped session data and links back to original messages', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(()=>{globalThis.snowPhoneTestPreview=true});
  await page.route(/^https?:/, route => route.abort());
  const seed = structuredClone(fixture);
  seed.settings.systemLanguage = 'zh-CN';
  seed.roles.push({id:'second',name:'Second'});
  seed.messages = [{role:seed.roles[0].id,author:'user',text:'雪夜散步',createdAt:1730000000000,remembered:true}];
  await page.addInitScript(data => globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data)),seed);
  const click = selector => page.locator(selector).first().click();
  const action = key => click('[data-mem="'+key+'"]');
  const back = () => click('[data-action=back]');
  const field = key => page.locator('[data-mem-field="'+key+'"]');
  const visible = text => page.getByText(text,{exact:true}).first().waitFor();
  await page.goto(pathToFileURL(path.resolve(__dirname,'../小手机.html')).href);
  await click('#dock [data-go=messages]');
  await click('[data-role=synthetic-char]');
  await click('[data-go=profileFromChat]');
  await action('memory');
  await visible('记忆库');
  assert.equal(await page.locator('.memory-ui').evaluate(el => el.scrollWidth<=el.clientWidth),true);
  await action('saved');
  await action('source:0');
  await page.locator('.source-flash').waitFor();
  await back();
  await back();
  await action('preferences');
  assert.deepEqual(await field('count').locator('option').evaluateAll(options=>options.map(o=>Number(o.value))),[1,2,3,4,5,6,7,8,9,10]);
  await field('count').selectOption('4');
  await field('read').uncheck();
  await action('advanced');
  await field('budget').fill('512');
  await field('write').check();
  await action('apply');
  await action('apply');
  await action('preferences');
  assert.equal(await field('read').isChecked(),false);
  await action('advanced');
  assert.equal(await field('budget').inputValue(),'512');
  assert.equal(await field('write').isChecked(),true);
  await field('budget').fill('4800');
  await action('apply');
  await action('apply');
  await action('preferences');
  assert.equal(await field('count').inputValue(),'4');
  await action('advanced');
  assert.equal(await field('budget').inputValue(),'4800');
  await back();
  await action('service');
  await field('simulateFailure').check();
  await action('test');
  await visible('连接失败');
  await field('simulateFailure').uncheck();
  await action('test');
  await visible('连接测试成功');
  await back();
  await action('organizer');
  await action('run');
  assert.equal(await page.locator('[data-mem=run]').isDisabled(),true);
  await visible('整理完成');
  await action('recalled');
  await visible('164');
  await back();
  await back();
  await back();
  await action('library');
  await action('filter:2');
  await action('detail:2');
  await action('editor');
  await field('title').fill('雪夜 <b>原文</b>');
  await action('apply');
  await visible('雪夜 <b>原文</b>');
  await action('archive');
  await visible('暂无匹配内容');
  await action('filters');
  await action('mode:3');
  await action('detail:2');
  await action('archive');
  await action('mode:0');
  await action('detail:2');
  await oncePhoneDialog(page, dialog => dialog.dismiss());
  await action('delete');
  await visible('雪夜 <b>原文</b>');
  await oncePhoneDialog(page, dialog => dialog.accept());
  await action('delete');
  await visible('暂无匹配内容');
  await back();
  await action('library');
  assert.equal(await page.locator('[data-mem="mode:1"]').count(),0);
  await back();
  await action('saved');
  await page.locator('[data-mem-query]').fill('雪夜');
  await action('source:0');
  await page.locator('[data-bubble]').first().press('Enter');
  await oncePhoneDialog(page, dialog => dialog.accept());
  await click('[data-message=longTerm]');
  await visible('已保存为长期记忆（示例）');
  await click('[data-message=close]');
  await click('[data-menu=chatInsights]');
  await action('memory');
  await action('library');
  await page.getByText('雪夜散步',{exact:true}).first().waitFor();
  await page.setViewportSize({width:1280,height:900});
  assert.equal(await page.locator('.memory-ui').evaluate(el => el.scrollWidth<=el.clientWidth),true);
  await page.locator('[data-mem^="detail:"]').filter({hasText:'雪夜散步'}).click();
  await action('source:0');
  await page.locator('.source-flash').waitFor();
  await back();
  for(let step=0;step<12 && !await page.locator('[data-role=second]').count();step++)await back();
  await click('[data-role=second]');
  await click('[data-menu=chatInsights]');
  await action('memory');
  await action('library');
  assert.equal(await page.getByText('雪夜散步',{exact:true}).count(),0);
  await visible('冬天的海');
  assert.deepEqual(errors,[]);
});


test('chat bubble backgrounds follow theme opacity and memory labels align at large font sizes', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width,language] of [[320,'en'],[390,'zh-CN'],[1280,'en']]) {
    const page = await browser.newPage({viewport:{width,height:844}});
    await page.addInitScript(()=>{globalThis.snowPhoneTestPreview=true});
    await page.route(/^https?:/, route => route.abort());
    const seed = structuredClone(fixture);
    seed.settings = {systemLanguage:language,font:20,accent:'#2255F1',transparency:40};
    seed.messages = ['user','char'].map(author => ({
      role:seed.roles[0].id,author,text:'你好 · Hello',createdAt:1730000000000
    }));
    await page.addInitScript(data => globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data)),seed);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../小手机.html')).href);
    await page.click('#dock [data-go=messages]');
    await page.click('[data-role=synthetic-char]');
    const background = selector => page.locator(selector).first().evaluate(el => globalThis.getComputedStyle(el).backgroundColor);
    assert.equal(await background('.bubble:not(.mine)'),'rgba(255, 255, 255, 0.6)');
    assert.equal(await background('.bubble.mine'),'rgba(34, 85, 241, 0.6)');
    await page.click('[data-go=profileFromChat]');
    await page.click('[data-mem=memory]');
    await page.waitForSelector('[data-mem=library]');
    const tops = await page.locator('.mem-stats b').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
    assert.ok(Math.max(...tops)-Math.min(...tops)<1, String(tops));
    await page.click('[data-mem=library]');
    assert.equal(await background('[data-mem="filter:1"]'),'rgb(255, 255, 255)');
    assert.equal(await background('[data-mem="filter:0"]'),'rgb(34, 85, 241)');
    assert.ok(await page.locator('.memory-ui').evaluate(el => el.scrollWidth<=el.clientWidth));
    await page.close();
  }
});

async function reviewPage(t, messages, keepsakes = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(4000);
  await page.route(/^https?:/, route => route.abort());
  await page.addInitScript(()=>{globalThis.snowPhoneTestPreview=true});
  const seed = structuredClone(fixture);
  const role = seed.roles[0].id;
  seed.roles.push({id:'other',name:'Other'});
  seed.couples = {[role]:{keepsakes}};
  seed.settings = {systemLanguage:'zh-CN',transparency:40,accent:'#2255F1'};
  seed.messages = messages.map((entry,i) => ({role,author:'user',createdAt:1730000000000+i,...entry}));
  await page.addInitScript(data => globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data)),seed);
  await page.goto(pathToFileURL(path.resolve(__dirname,'../小手机.html')).href);
  return page;
}

test('duplicate IDs preserve exact saved message, including after deletion', async t => {
  const page = await reviewPage(t,[
    {id:'dup',text:'first',remembered:true},
    {id:'dup',text:'second',remembered:true},
    {id:'dup',text:'other role',role:'other',remembered:true}
  ]);
  const action = key => page.click('[data-mem="'+key+'"]');
  const back = () => page.click('[data-action=back]');
  await page.click('#dock [data-go=messages]');
  await page.click('[data-role=synthetic-char]');
  await page.click('[data-go=profileFromChat]');
  await action('memory');
  await action('saved');
  assert.equal(await page.locator('[data-mem^="source:"]').count(),2);
  await page.getByText('second',{exact:true}).click();
  assert.equal(await page.locator('.source-flash').textContent(),'second');
  for (const index of [0,1]) {
    await page.locator('[data-bubble="'+index+'"]').press('Enter');
    await oncePhoneDialog(page, dialog => dialog.accept());
    await page.click('[data-message=longTerm]');
    await page.getByText('已保存为长期记忆（示例）').waitFor();
    await page.click('[data-message=close]');
  }
  await page.locator('[data-bubble="0"]').press('Enter');
  await oncePhoneDialog(page, dialog => dialog.accept());
  await page.click('[data-message=delete]');
  await page.click('[data-menu=chatInsights]');
  await action('memory');
  await action('library');
  await page.locator('.mem-card').getByText('first',{exact:true}).first().click();
  await page.getByText('原消息不可定位').waitFor();
  await back();
  await page.locator('.mem-card').getByText('second',{exact:true}).first().click();
  await action('source:0');
  assert.equal(await page.locator('.source-flash').textContent(),'second');
});

test('saved list includes user and shared favorites plus remembered messages once', async t => {
  const page = await reviewPage(t,[
    {id:'a',text:'user only'},{id:'b',text:'both',remembered:true},
    {id:'c',text:'character only'},{id:'d',text:'remembered',remembered:true},
    {id:'e',text:'shared'}
  ],{a:{by:'user'},b:{by:'both'},c:{by:'char'},e:{by:'both'}});
  await page.click('#dock [data-go=messages]');
  await page.click('[data-role=synthetic-char]');
  await page.click('[data-menu=chatInsights]');
  await page.click('[data-mem=memory]');
  await page.click('[data-mem=saved]');
  assert.deepEqual(await page.locator('.mem-summary').allTextContents(),['shared','remembered','both','user only']);
});

test('font preview and app neutral controls stay opaque at 40% transparency', async t => {
  const page = await reviewPage(t,[]);
  await page.click('#dock [data-go=settings]');
  await page.click('[data-go=font]');
  const colors = await page.locator('#view .bubble').evaluate(preview => {
    const background = el => globalThis.getComputedStyle(el).backgroundColor;
    const result = {preview:background(preview)};
    const host = preview.ownerDocument.createElement('div');
    preview.ownerDocument.body.append(host);
    for (const [container,button] of [
      ['music-library-sheet','soft'],['music-track-sheet','soft'],['music-comment-sheet','soft'],
      ['delivery',''],['inspect',''],['forum-screen','forum-chip']
    ]) {
      host.className = container;
      const control = host.ownerDocument.createElement('button');
      control.className = button;
      host.replaceChildren(control);
      result[container] = background(control);
    }
    host.remove();
    return result;
  });
  assert.deepEqual(Object.entries(colors).filter(([,color]) => color!=='rgb(255, 255, 255)'),[]);
});

test('unconfigured memory keeps originals without sample data', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:/, route => route.abort());
  const seed = structuredClone(fixture);
  seed.settings.systemLanguage = 'zh-CN';
  seed.roles.push({id:'second',name:'Second'});
  seed.messages = [{role:seed.roles[0].id,author:'user',text:'雪夜散步',createdAt:1730000000000,remembered:true}];
  await page.addInitScript(data => globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data)),seed);
  const click = selector => page.locator(selector).first().click();
  const action = key => click('[data-mem="'+key+'"]');
  const visible = text => page.getByText(text,{exact:true}).first().waitFor();
  await page.goto(pathToFileURL(path.resolve(__dirname,'../小手机.html')).href);
  await click('#dock [data-go=messages]');
  await click('[data-role=synthetic-char]');
  await click('[data-go=profileFromChat]');
  await action('memory');
  await visible('消息收藏');
  assert.match(await page.locator('.memory-ui').innerText(),/未配置/);
  assert.equal(await page.locator('[data-mem=run]').count(),0);
  await action('history');
  await page.waitForSelector('[data-mem-query]');
  assert.deepEqual(errors,[]);
});

test('backfilled diaries follow their day and older entries fold before chat',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route(/^https?:/,route=>route.abort());
  const seed=structuredClone(fixture);
  const time=day=>Date.parse('2025-01-0'+day+'T12:00:00+08:00');
  seed.roles[0].chatDaily={diaries:[4,3,2,1].map(i=>({
    day:'2025-01-0'+i,createdAt:time(i===3?5:i),periods:[],text:'entry '+i
  }))};
  seed.messages=[3,4].map(i=>({role:seed.roles[0].id,author:'user',text:'chat '+i,createdAt:time(i)}));
  await page.addInitScript(data=>globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data)),seed);
  await page.goto(pathToFileURL(path.resolve(__dirname,'../小手机.html')).href);
  await page.click('#dock [data-go=messages]');
  await page.click('[data-role=synthetic-char]');
  const entries=page.locator('#thread [data-open-character-diary],#thread [data-bubble]');
  assert.deepEqual(await entries.evaluateAll(nodes=>nodes.map(n=>n.dataset.openCharacterDiary||n.textContent.trim())),
    ['2025-01-01','2025-01-02','chat 3','2025-01-03','2025-01-04','chat 4']);
  await page.click('#thread details summary');
  await entries.first().click();
  assert.match(await page.locator('dialog.character-diary').innerText(),/entry 1/);
});

test('the desktop shows the latest character message and each chat shows its last sender',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.route(/^https?:/,route=>route.abort());
  const seed=structuredClone(fixture);
  const role=seed.roles[0].id;
  seed.roles.push({id:'empty',name:'No messages'},{id:'second',name:'Second'});
  seed.settings.systemLanguage='zh-CN';
  seed.messages=[
    {role:'second',id:'e',author:'user',text:'Most recent question.',createdAt:5},
    {role,id:'a',author:'char',text:'Earlier.',createdAt:1},
    {role,id:'b',author:'char',text:'Latest character.',kind:'proactive',createdAt:2},
    {role,id:'c',author:'user',text:'Latest user.',createdAt:3},
    {role,id:'d',author:'system',text:'Service notice',createdAt:8}
  ];
  await page.addInitScript(data=>{
    globalThis.snowPhoneTestPreview=true;
    globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(data));
  },seed);
  await page.goto(pathToFileURL(path.resolve(__dirname,'../小手机.html')).href);
  assert.equal(await page.locator('[data-card=recent] .hero p').innerText(),'Latest character.');
  await page.click('#dock [data-go=messages]');
  assert.equal(await page.locator('.grouped-row[data-role=synthetic-char] small').innerText(),'Latest user.');
  const order=()=>page.locator('.grouped-row[data-role]').evaluateAll(rows=>rows.map(row=>row.dataset.role));
  assert.deepEqual(await order(),['second',role,'empty']);
  await page.click('#dock [data-go=contacts]');
  assert.deepEqual(await order(),[role,'empty','second']);
});
