import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {chromium} from 'playwright';

const client=readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8');
const origin='http://127.0.0.1:8765';
async function fixture(t,handle){
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<meta name="snow-account" content="test">'});
    if(url.pathname==='/api/v1/b2/session')return route.fulfill({json:{csrf:'synthetic'}});
    return handle(url,route);
  });
  await page.goto(origin);
  return page;
}

test('recovery verifies transaction markers without consuming them during startup or reload',async t=>{
  const generation=randomUUID(),confirmed=randomUUID(),missing=randomUUID(),changed=randomUUID();
  const current='snow-phone-page-ack:'+generation+':',legacy='nellie-page-ack:'+generation+':';
  const marker={sequence:3,digest:'a'.repeat(64)},raw=JSON.stringify(marker);
  const seed={[current+confirmed]:raw,[current+missing]:raw,[legacy+changed]:raw};
  const requests=[];
  let receipt=marker,heads=0,sequence=3;
  const page=await fixture(t,(url,route)=>{
    assert.equal(route.request().method(),'GET');
    if(url.pathname==='/api/v1/business/page'){heads++;return route.fulfill({json:{generation,sequence}});}
    assert.equal(url.pathname,'/api/v1/business/page-receipt');
    const id=url.searchParams.get('id');
    requests.push(id);
    return route.fulfill({json:{receipt:id===missing?null:receipt}});
  });
  await page.evaluate(values=>Object.assign(localStorage,values),seed);
  const read=()=>page.evaluate(()=>({...localStorage}));
  for(let i=0;i<2;i++){
    if(i)await page.reload();
    await page.addScriptTag({content:client});
    await page.evaluate(id=>globalThis.SnowPhoneModelClient.reconcile(id),generation);
    assert.deepEqual(await read(),seed);
  }
  assert.equal(heads,2,'one authoritative check per navigation');
  assert.deepEqual(requests.sort(),[confirmed,missing,changed,confirmed,missing,changed].sort());
  await page.evaluate(key=>{
    localStorage.setItem(key,'newer');
    globalThis.SnowPhoneModelClient.clearConfirmedReceipts();
  },legacy+changed);
  assert.deepEqual(await read(),{[current+missing]:raw,[legacy+changed]:'newer'});
  await page.evaluate(values=>Object.assign(localStorage,values),seed);
  sequence=2;
  await assert.rejects(page.evaluate(id=>globalThis.SnowPhoneModelClient.reconcile(id),generation),/business_generation_conflict/);
  receipt={...marker,digest:'b'.repeat(64)};
  await assert.rejects(page.evaluate(id=>globalThis.SnowPhoneModelClient.reconcile(id),generation),/business_operation_conflict/);
  assert.deepEqual(await read(),seed);
});
