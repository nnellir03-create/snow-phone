import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test, before, after} from 'node:test';
import {chromium} from 'playwright';
import {probePhone} from '../../tests/phone-fixture.cjs';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

let browser;
before(async()=>{browser=await chromium.launch();});
after(async()=>{await browser?.close();});

for(const account of [false,true])test('Theme manages desktop layout in '+(account?'account':'classic')+' mode',async t=>{
  const page=await browser.newPage({viewport:{width:320,height:640},hasTouch:true,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  page.setDefaultTimeout(5000);
  await page.route(/^https?:/,r=>r.abort());
  const url=new URL('../../小手机.html',import.meta.url);
  let html=readFileSync(url,'utf8');
  if(account)html=html.replace('<title>','<meta name="snow-account" content="11111111-1111-4111-8111-111111111111"><title>');
  await page.route('**/*.html',r=>r.fulfill({contentType:'text/html',body:probePhone(html,
    'globalThis.themeSettings=()=>state.settings;')}));
  await page.addInitScript(({seed,account})=>{
    globalThis.snowPhoneTestPreview=true;
    if(account)globalThis.snowAccount={signal:new AbortController().signal,name:async()=>'Synthetic'};
    seed.settings.systemLanguage=account?'en':'zh-CN';
    if(!globalThis.localStorage.getItem('xiaoshouji-demo-v1'))globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(seed));
  },{seed:fixture,account});
  const item=key=>page.locator('[data-setting="'+key+'"]');
  const labels=item('desktopHideLabels'),lock=item('desktopLayoutLocked'),spacing=item('desktopCompact');
  const stack=item('desktopCardStack');
  const placements=item('desktopCardPages'),board=page.locator('[data-desktop-card="board"]');
  const open=async()=>{
    await page.goto(url.href);
    await page.locator('#dock [data-go="settings"]').click();
    if(account){
      await page.locator('[data-settings-menu]').click();
      await page.locator('[data-hub-page="accent"]').click();
    }else await page.locator('[data-go="accent"]').click();
    await page.locator('#accentPreview').waitFor();
    await page.locator('[data-card-positions] summary').click();
  };
  await open();
  assert.equal(await placements.count(),5);
  assert.equal(await labels.isChecked(),false);
  assert.equal(await spacing.inputValue(),'false');
  assert.equal(await lock.isChecked(),false);
  assert.equal(await stack.isChecked(),true);
  assert.equal(await page.getByLabel(account?'Stack video and Our Days':'堆叠视频与纪念日').count(),1);
  assert.deepEqual(await page.evaluate(()=>Object.keys(globalThis.themeSettings()).filter(key=>
    ['desktopCompact','desktopLayoutLocked','desktopCardPages','desktopHideLabels','desktopCardStack'].includes(key))),[]);
  const video=page.locator('[data-action="desktopVideoSettings"]');
  assert.equal(await video.isEnabled(),true);
  assert.equal(await page.getByText(account?'Home screen layout':'桌面布局',{exact:true}).count(),1);
  assert.ok(await page.locator('#view').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await stack.uncheck();
  await labels.check();
  assert.equal(await spacing.inputValue(),'true');
  await labels.uncheck();
  assert.equal(await spacing.inputValue(),'false');
  await board.selectOption('-1');
  assert.equal(await spacing.inputValue(),'true');
  await spacing.selectOption('false');
  await labels.check();
  assert.equal(await spacing.inputValue(),'false');
  await lock.check();
  assert.equal(await placements.evaluateAll(list=>list.every(el=>el.disabled)),true);
  assert.equal(await page.locator('[data-action="desktopRecommended"]').isDisabled(),true);
  for(const field of [spacing,labels,video])assert.equal(await field.isEnabled(),true);
  await board.evaluate(el=>{el.value='1';el.dispatchEvent(new Event('change',{bubbles:true}));});
  assert.equal(await page.evaluate(()=>globalThis.themeSettings().desktopCardPages.board),-1);
  await page.waitForFunction(()=>{
    const settings=JSON.parse(globalThis.localStorage.getItem('xiaoshouji-demo-v1')).settings;
    return settings.desktopLayoutLocked&&settings.desktopHideLabels&&settings.desktopCompact===false&&settings.desktopCardStack===false&&settings.desktopCardPages?.board===-1;
  });
  await open();
  assert.equal(await board.inputValue(),'-1');
  assert.equal(await board.isDisabled(),true);
  assert.equal(await labels.isChecked(),true);
  assert.equal(await stack.isChecked(),false);
  await lock.uncheck();
  await stack.check();
  assert.equal(await page.evaluate(()=>globalThis.themeSettings().desktopCardStack),true);
  assert.equal(await page.locator('[data-action="desktopRecommended"]').isEnabled(),true);
  await board.selectOption('1');
  assert.equal(await page.evaluate(()=>globalThis.themeSettings().desktopCardPages.board),1);
});
