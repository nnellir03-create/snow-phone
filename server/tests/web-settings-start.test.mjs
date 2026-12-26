import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {accountClient} from '../src/core/account-page.ts';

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

test('reading model routes uses the latest matching device profiles without rewriting either storage area',async t=>{
  const a=randomUUID(),b=randomUUID();
  const row=id=>({id,base:'https://model.example.test/v1',protocol:'openai-compatible',model:'synthetic',label:'Sample'});
  const profile={...row(b),key:'synthetic-only'};
  const key='snow.device.v1.test.text';
  const vault={active:[a],memoryModels:{organize:a},[a]:{...row(a),base:'https://previous.example.test/',key:'unused'},[b]:profile};
  const sent=[];
  const page=await fixture(t,(url,route)=>{
    if(url.pathname.endsWith('/settings'))return route.fulfill({json:{configs:[row(a),row(b)],activeId:b}});
    if(url.pathname==='/api/v1/b2/private-chat'){
      const header=route.request().headers()['x-sp-device'];
      sent.push(header?JSON.parse(Buffer.from(header,'base64').toString()).map(item=>item.id):[]);
      return route.fulfill({json:{}});
    }
    return route.abort();
  });
  await page.evaluate(({key,vault})=>{
    localStorage.setItem(key,JSON.stringify(vault));
    sessionStorage.setItem('snow.account.reopening','1');
  },{key,vault});
  const read=()=>page.evaluate(()=>({local:{...localStorage},session:{...sessionStorage}}));
  const initial=await read();
  for(let i=0;i<2;i++){
    if(i)await page.reload();
    await page.evaluate(()=>{
      const prototype=globalThis.Storage.prototype;
      globalThis.changes=[];
      for(const method of ['setItem','removeItem','clear']){
        const original=prototype[method];
        prototype[method]=function(...args){
          globalThis.changes.push(method);
          return original.apply(this,args);
        };
      }
    });
    await page.addScriptTag({content:accountClient});
    await page.addScriptTag({content:client});
    await page.evaluate(async()=>{
      const api=globalThis.SnowPhoneModelClient;
      for(const path of ['/settings','/voice/settings','/image/settings'])await api.modelSettings(path);
      await api.modelSettings('/private-chat',{method:'POST',body:{}});
    });
    assert.deepEqual(await page.evaluate(()=>globalThis.changes),[]);
    assert.deepEqual(await read(),initial);
  }
  assert.deepEqual(sent,[[b],[b]]);
  await page.evaluate(({row})=>globalThis.snowAccount.update('text',row,'synthetic-replacement'),{row:row(b)});
  const saved=JSON.parse((await read()).local[key]);
  assert.deepEqual(saved.active,[b]);
  assert.equal(saved.memoryModels,undefined);
  assert.equal(saved[a],undefined);
  assert.equal(saved[b].key,'synthetic-replacement');
  // A refreshed route and an explicit device edit must not outlive the page.
  const edited=await read();
  const stopped=await page.evaluate(async()=>{
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true}));
    try{
      await globalThis.SnowPhoneModelClient.modelSettings('/private-chat',{method:'POST',body:{}});
      return false;
    }catch(error){return error.name==='AbortError';}
  });
  assert.equal(stopped,true);
  assert.deepEqual(sent,[[b],[b]]);
  assert.deepEqual(await read(),edited);
});

test('timed work is an account read without model credentials and stops with its page',async t=>{
  const requests=[];
  const page=await fixture(t,(url,route)=>{
    if(url.pathname!=='/api/v1/b2/timed-work')return route.abort();
    const headers=route.request().headers();
    requests.push([headers['x-sp-account'],Boolean(headers['x-sp-device'])]);
    return route.fulfill({json:{tasks:[]}});
  });
  await page.addScriptTag({content:accountClient});
  await page.addScriptTag({content:client});
  const stopped=await page.evaluate(async()=>{
    localStorage.setItem('snow.device.v1.test.text',JSON.stringify({active:['synthetic'],synthetic:{id:'synthetic'}}));
    const poll=()=>globalThis.SnowPhoneModelClient.modelSettings('/timed-work',{method:'POST',body:{openedAt:1,zone:'UTC'}});
    await poll();
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true}));
    try{await poll();return false;}catch(error){return error.name==='AbortError';}
  });
  assert.deepEqual(requests,[['test',false]]);
  assert.equal(stopped,true);
});

test('automatic daily retry reads require the exact opening timestamp from the service',async t=>{
  const requests=[],openedAt=1763000000000;
  const page=await fixture(t,(url,route)=>{
    if(url.pathname!=='/api/accounts/daily-retries')return route.abort();
    requests.push(route.request().postDataJSON());
    const echo=[undefined,openedAt-1,openedAt,undefined][requests.length-1];
    return route.fulfill({json:{openedAt:echo,tasks:[{role:'a',kind:'diary'}]}});
  });
  await page.addScriptTag({content:accountClient});
  const results=await page.evaluate(async at=>{
    localStorage.setItem('snow.device.v1.test.text',JSON.stringify({active:['x'],x:{}}));
    const result=[];
    for(const stamp of [at,at,at,undefined])result.push((await globalThis.snowDailyRetries(stamp)).length);
    return result;
  },openedAt);
  assert.deepEqual(requests,[{openedAt},{openedAt},{openedAt},{}]);
  assert.deepEqual(results,[0,0,1,1]);
});
