import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

test('reviewed frosted center, library, settings and archive use the account gateway',async t=>{
  const {page,failures}=await openAccount(t,{roles:[{id:'a',name:'林舟',permissions:{}}],user:{name:'User'},messages:[],settings:{behavior0:true,behavior1:true}});
  page.setDefaultTimeout(7000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const tap=k=>page.locator('[data-mem="'+k+'"]').tap();
  const back=()=>page.locator('.page-heading [data-action=back]').tap();
  const shot=async key=>{
    await page.waitForTimeout(300);
    assert.ok(await page.locator('#snow-space').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.MEMORY_SHOTS)await page.screenshot({path:'/tmp/glass-'+key+'.png'});
  };
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=settings]');await page.tap('[data-go=language]');
  await page.selectOption('[data-setting=systemLanguage]','zh-CN');
  await page.waitForTimeout(700);
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=messages]');await page.tap('[data-role=a]');
  await page.tap('[data-menu=chatInsights]');await tap('memory');
  await page.locator('.account-glass .tiles').waitFor();
  assert.equal(await page.locator('.memdock:visible').count(),0);
  assert.equal(await page.locator('#snow-space .identity .stats b').count(),2);
  assert.equal(await page.locator('#snow-space .tiles .tile').count(),5);
  await shot('home');
  for(const [key,selector] of [['spacesView','[data-fact=binding]'],['vector','[data-panel=vector]'],['indexer','[data-panel=indexer]'],['ranking','[data-mem=rankTest]']]){
    await tap(key);await page.locator(selector).first().waitFor();await shot(key);
    if(key==='vector'){
      assert.match(await page.locator('[data-panel=vector]').innerText(),/输出维度/);
      assert.equal(await page.locator('[data-mem=catEnableVector]').count(),0);
    }
    if(key==='ranking'){await tap('rankTest');await shot('trial');await back();}
    await back();await page.locator('.account-glass .tiles').waitFor();
  }
  await tap('preferences');await page.locator('[data-mem-field=read]').waitFor();
  assert.equal(await page.locator('.role-pair [role=switch]').count(),4);
  await shot('settings');await tap('advanced');await page.locator('[data-mem-field=retrieve]').waitFor();await shot('rules');await back();await back();
  await tap('library');await page.locator('.segments').waitFor();
  await tap('addMenu');await tap('noteForm');await page.fill('[data-fact=title]','列车座位');
  await page.fill('[data-fact=content]','坐火车时喜欢靠窗。');await page.fill('[data-fact=tags]','旅行, 靠窗');
  await page.fill('[data-fact=folder]','旅行/冬日');await shot('note');await tap('catWrite');
  await page.locator('.record').filter({hasText:'列车座位'}).waitFor();
  await shot('library');await page.locator('.record').filter({hasText:'列车座位'}).tap();await shot('detail');await back();
  await tap('spaceGraph');await page.locator('[data-mem=glassList]').waitFor();await shot('graph');await tap('glassList');
  await tap('glassDirectory');await shot('directory');await tap('glassClose');
  await tap('filters');await page.locator('.sp-layer .sheet').waitFor();
  await shot('filters');await tap('glassClose');
  await tap('dock:organizer');await page.locator('[data-mem=phase]').waitFor();
  await shot('organizer');await tap('dock:catalog');await page.locator('[data-mem=documents]').waitFor();
  assert.equal(await page.locator('[data-mem=catMove],[data-mem=noteForm]').count(),0);
  await shot('profile');await tap('documents');await page.locator('[data-mem=docForm]').waitFor();
  await shot('documents');
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
});
