import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Reuse the real synthetic account and the isolated browser of account-browser.test.mjs.
export async function settingsHubChecks(page,username){
  const find=selector=>page.locator(selector);
  const menu=find('[data-settings-menu]'),drawer=find('.sp-drawer[open]');
  const heading=find('#view .page-heading');
  assert.equal(await heading.locator('[data-settings-menu]').count(),1,'the menu belongs in the original settings heading');
  assert.equal(await heading.locator('.back-key[data-action=back]').count(),1);
  assert.equal(await find('#view .sp-links,#view [data-go="keys"],#view [data-go="tokenBill"]').count(),0);
  assert.equal(await find('#view .settings-group').count(),3);
  assert.deepEqual(await find('.settings-group [data-go]').evaluateAll(links=>links.map(link=>link.dataset.go).filter(key=>key!=='ownerBudget')),
    ['fontFamily','font','language','textModel','voiceModel','imageModel','general','replies','behavior']);
  const rightMenu=async()=>{
    assert.equal(await menu.getAttribute('aria-expanded'),'false');
    assert.ok(await menu.evaluate(button=>{
      const css=globalThis.getComputedStyle(button);
      return css.backgroundColor==='rgba(0, 0, 0, 0)'&&css.boxShadow==='none'&&
        button.querySelector('svg').getBoundingClientRect().width<=18&&button.offsetWidth>=36;
    }),'compact settings menu keeps its hit area without a background');
    assert.ok(await heading.evaluate(node=>{
      const box=node.getBoundingClientRect(),title=node.querySelector('h1').getBoundingClientRect();
      const back=node.querySelector('.back-key').getBoundingClientRect(),menu=node.querySelector('[data-settings-menu]').getBoundingClientRect();
      return back.right<=title.left&&menu.left>title.right&&menu.right<=box.right+1&&box.right-menu.right<18&&
        Math.abs(menu.top+menu.height/2-(back.top+back.height/2))<2;
    }),'the existing back key stays on the left and the menu is aligned on the right');
  };
  const open=async()=>{
    await rightMenu();
    await menu.click();
    await drawer.getByText(username,{exact:true}).waitFor();
    assert.equal(await menu.getAttribute('aria-expanded'),'true');
    assert.ok(await drawer.locator('nav button').first().evaluate(el=>
      globalThis.getComputedStyle(el).fontSize===globalThis.getComputedStyle(el.ownerDocument.querySelector('.phone')).getPropertyValue('--font-size')),'menu follows system size');
    assert.deepEqual(await drawer.locator('nav button').evaluateAll(rows=>rows.map(b=>[b.dataset.hubPage,b.disabled])),
      [['data',false],['plugins',false],['keys',false],['notifications',false],['tokenBill',false],['accent',false]]);
    assert.equal(await drawer.locator('[aria-current="page"]').count(),0,'no duplicate home or false selection');
    assert.equal(await drawer.locator('nav hr').count(),0);
    assert.equal(await drawer.locator('nav button:disabled').getByText(/^(待开放|Coming soon)$/).count(),0);
    assert.equal(await drawer.locator('footer [data-account-exit]').count(),1);
    assert.ok(await drawer.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  };
  const back=()=>find('.sp-top [data-action="back"]').click();
  const fits=async()=>assert.ok(await find('#view').evaluate(node=>
    node.scrollWidth<=node.clientWidth+1&&node.ownerDocument.body.scrollWidth<=globalThis.innerWidth+1));
  await open();
  await page.keyboard.press('Escape');
  // Wait for the close event to remove the dialog and restore the trigger.
  await find('.sp-drawer').waitFor({state:'detached'});
  assert.ok(await menu.evaluate(node=>node===node.ownerDocument.activeElement));
  await open();
  await drawer.locator('[data-hub-page="data"]').click();
  await find('[data-transfer="export"]').waitFor();
  assert.deepEqual(await find('[data-transfer]').evaluateAll(nodes=>nodes.map(b=>b.dataset.transfer)),['export','import','clear','reset']);
  assert.equal(await find('[data-transfer="clear"]').isDisabled(),true);
  await fits();
  await find('[data-transfer="reset"]').click();
  await find('.sp-dialog').getByText(username,{exact:true}).waitFor();
  await find('.sp-dialog form [data-hub-close]').click();
  await back();
  await open();
  await drawer.locator('[data-hub-page="accent"]').click();
  await find('#accentPreview').waitFor();
  await page.emulateMedia({colorScheme:'light'});
  await find('[data-theme-choice=dark]').click();
  assert.equal(await find('.phone').evaluate(el=>globalThis.getComputedStyle(el).colorScheme),'dark');
  await page.emulateMedia({colorScheme:'dark'});
  await find('[data-theme-choice=light]').click();
  assert.equal(await find('.phone').evaluate(el=>globalThis.getComputedStyle(el).colorScheme),'light');
  await find('[data-theme-choice=system]').click();
  assert.equal(await find('.phone').evaluate(el=>globalThis.getComputedStyle(el).colorScheme),'dark');
  await page.emulateMedia({colorScheme:'light'});
  await find('.page-heading .back-key').click();
  await open();
  await drawer.locator('[data-hub-page="tokenBill"]').click();
  await find('[data-bill-empty]').waitFor();
  await back();

  const config=(label,model,capability)=>({id:randomUUID(),base:'https://models.example/v1',
    protocol:'openai-compatible',model,label,hasKey:true,capability});
  const text=config('11b3.8','ais-gemini-3.8-flash'),tts=config('Voice studio','voice-a','tts'),
    stt=config('Dictation','voice-b','stt'),picture=config('Studio','image-model');
  tts.protocol='elevenlabs-native';
  stt.protocol='openai-compatible-stt';
  const configs={
    '/settings':{revision:5,configs:[text],activeId:text.id},
    '/voice/settings':{revision:2,configs:[tts,stt],active:{tts:tts.id,stt:null}},
    '/image/settings':{revision:3,configs:[picture],activeId:null}
  };
  const endpoint=path=>'**/api/v1/b2'+path;
  const stray=[];
  const inspect=req=>{
    if(req.postData()?.includes('fixture-value')||req.headers()['x-sp-device'])stray.push(req.method());
  };
  page.on('request',inspect);
  for(const [path,json] of Object.entries(configs))await page.route(endpoint(path),r=>r.fulfill({json}));
  await open();
  await drawer.locator('[data-hub-page="keys"]').click();
  const textRow=find('[data-key-kind="text"] [data-key-row]'),voiceRows=find('[data-key-kind="voice"] [data-key-row]');
  await textRow.waitFor();
  await fits();
  assert.equal(await textRow.getAttribute('data-active'),'true');
  assert.equal(await textRow.getAttribute('data-local'),'false');
  assert.deepEqual(await voiceRows.evaluateAll(rows=>rows.map(r=>r.dataset.active)),['true','false']);
  assert.equal(await find('[data-key-kind="image"] [data-key-row]').count(),1);
  const keyInput=find('.sp-dialog input[type=password]');
  const edit=async value=>{
    await textRow.locator('[data-key-edit]').click();
    assert.equal(await keyInput.inputValue(),'');
    await keyInput.fill(value);
    await find('.sp-dialog [type=submit]').click();
    await find('.sp-dialog[open]').waitFor({state:'detached'});
    await find('[data-key-kind="text"] [data-local=true]').waitFor();
    assert.doesNotMatch(await page.content(),/fixture-value/);
  };
  // A stale view must not bind a new key to a changed endpoint.
  await textRow.locator('[data-key-edit]').click();
  const originalBase=text.base;
  text.base='https://other.example/v1/';
  await keyInput.fill('fixture-value-stale');
  await find('.sp-dialog [type=submit]').click();
  await find('.sp-dialog [role=alert]').getByText(/配置已变更|profile changed/i).waitFor();
  assert.equal(await page.evaluate(id=>{
    const owner=globalThis.document.querySelector('meta[name="snow-account"]').content;
    return !!JSON.parse(globalThis.localStorage.getItem('snow.device.v1.'+owner+'.text'))[id];
  },text.id),false);
  text.base=originalBase;
  await page.keyboard.press('Escape');
  const discard=find('dialog[data-phone-question=confirm][open]');
  await discard.locator('[value=cancel]').click();
  assert.equal(await keyInput.inputValue(),'fixture-value-stale');
  await page.keyboard.press('Escape');
  await discard.locator('[value=accept]').click();
  await edit('fixture-value-1');
  await edit('fixture-value-2');
  const localValue=()=>page.evaluate(id=>{
    const owner=globalThis.document.querySelector('meta[name="snow-account"]').content;
    const value=JSON.parse(globalThis.localStorage.getItem('snow.device.v1.'+owner+'.text'));
    return [value?.[id]?.key==='fixture-value-2',value.active.includes(id)];
  },text.id);
  assert.deepEqual(await localValue(),[true,true]);
  await textRow.locator('[data-key-edit]').click();
  await find('[data-key-remove]').click();
  await find('[data-key-confirm]').click();
  await find('[data-key-kind="text"] [data-local=false]').waitFor();
  assert.deepEqual(await localValue(),[false,true]);
  assert.deepEqual(stray,[]);
  page.off('request',inspect);
  for(const path of Object.keys(configs))await page.unroute(endpoint(path));
  // Navigate the original editors using the gateway's own empty settings responses.
  for(const [kind,editor] of [['text','core'],['voice','voice'],['image','image']]){
    await find('[data-key-kind="'+kind+'"] .sp-manage').click();
    await find('[data-'+editor+'-model=new]').click();
    await find('#'+editor+'ModelForm input[name=key]').waitFor();
    await find('.page-heading [data-action=back]').click();
    await find('[data-'+editor+'-model=new]').waitFor();
    await find('.page-heading [data-action=back]').click();
    await find('[data-key-kind="'+kind+'"] .sp-manage').waitFor();
    assert.equal(await find('[data-key-row]').count(),0);
  }
  await back();

  const rows=Array.from({length:30},(_,i)=>({
    id:randomUUID(),task:randomUUID(),round:1,at:new Date(2026,11,23,9,23-i).getTime(),
    scene:['character-schedule','account-wake','character-diary'][i%3],
    source:['automatic','idle','mcp'][i%3],role:'Ghost',alias:text.label,
    model:i%2?'example-long-model-name-'.repeat(4):text.model,tool:i===2,
    trace:i===0?{trigger:'tools',offered:5,selected:2,packages:0,receipts:2,connectedMs:10,sentMs:15,headersMs:2400,modelMs:5990,toolMs:112}:undefined,
    bytes:i===1?57344:20480,duration:i===1?5200:6000,http:i===3?504:200,
    status:i===3?'unknown':'ok',outcome:['saved','skipped','save_failed'][i]??null,
    parts:i===2?{}:{current:6380},usage:i===2?{}:i===1?{input:13676,output:111,total:13787}:
      {input:4794,output:522,total:5316,cacheRead:0,cacheWrite:0}
  }));
  rows[2].saveReason='conflict';
  Object.assign(rows[4],{outcome:'pending',saveReason:'unconfirmed'});
  Object.assign(rows[5],{outcome:'save_failed',saveReason:'PRIVATE NOTE'});
  await page.route(endpoint('/token-bill'),r=>r.fulfill({json:{rows}}));
  await open();
  await drawer.locator('[data-hub-page="tokenBill"]').click();
  const cards=find('[data-bill-entry]');
  await cards.first().waitFor();
  assert.equal(await cards.count(),30);
  assert.match(await find('[data-bill-count]').innerText(),/30/);
  assert.match(await cards.first().innerText(),/5,316/);
  assert.match(await cards.nth(1).innerText(),/未发送|Not sent/i);
  assert.match(await cards.nth(2).innerText(),/保存失败|save failed/i);
  assert.match(await cards.nth(2).innerText(),/存档已更新|Saved data changed/i);
  assert.match(await cards.nth(4).innerText(),/回执待确认|Awaiting confirmation/i);
  assert.doesNotMatch(await cards.nth(4).innerText(),/保存失败|save failed/i);
  assert.doesNotMatch(await cards.nth(5).innerText(),/PRIVATE NOTE/);
  assert.match(await cards.nth(3).innerText(),/结果未知|unknown outcome/i);
  await cards.first().locator('summary').click();
  await cards.first().locator('details[open] .sp-part').waitFor();
  assert.match(await cards.first().innerText(),/6,380/);
  assert.match(await cards.first().innerText(),/模型选用 2|Selected 2/);
  assert.match(await cards.first().innerText(),/2,400 ms/);
  assert.equal(await cards.nth(1).locator('[data-round-details]').count(),0);
  await fits();
  rows[0].duration=7160;
  await find('[data-bill-refresh]').click();
  await cards.first().getByText('7.2s').waitFor();
  await cards.first().locator('details[open] .sp-part').waitFor();
  assert.equal(await cards.count(),30);
  await find('[data-bill-help]').click();
  await find('.sp-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:320,height:568});
  await page.emulateMedia({colorScheme:'dark'});
  await fits();
  const filters=find('[data-bill-function]');
  await filters.click();
  const popup=find('#snow-select-options');
  await popup.waitFor();
  for(const el of [filters,popup]){
    assert.ok(await el.evaluate(node=>{
      const color=globalThis.getComputedStyle(node).backgroundColor;
      return Number(color.match(/\d+/)?.[0])<100;
    }),'dark filters and their menu must have a dark background');
  }
  await popup.getByRole('option',{name:/^(日程|Schedule)$/}).click();
  assert.equal(await filters.inputValue(),'character-schedule');
  await find('[data-bill-model]').selectOption(text.model);
  assert.equal(await cards.count(),5);
  assert.match(await find('[data-bill-count]').innerText(),/^5\b/);
  await find('[data-bill-function]').selectOption('tool');
  assert.equal(await cards.count(),1);
  assert.match(await cards.first().locator('dd').first().textContent(),/未知|Unknown/);
  await cards.first().locator('summary').click();
  await cards.first().getByText(/没有可用|No text estimate/).waitFor();
  rows[2].duration=3333;
  await find('[data-bill-refresh]').click();
  await cards.first().getByText('3.3s').waitFor();
  assert.equal(await cards.count(),1);
  assert.equal(await find('[data-bill-model]').inputValue(),text.model);
  assert.equal(await find('[data-bill-function]').inputValue(),'tool');
  await back();
  await page.unroute(endpoint('/token-bill'));
  await open();
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({colorScheme:'light'});
}
