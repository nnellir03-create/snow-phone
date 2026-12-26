import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {chromium} from 'playwright';
import {accountClient} from '../dist/core/account-page.js';

const client=readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8');
async function tabs(t){
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.route('**/*',route=>route.fulfill({contentType:'text/html',
    body:'<!doctype html><meta name="snow-account" content="synthetic"><body>Test</body>'}));
  return Promise.all([1,2].map(async()=>{
    const page=await context.newPage();
    await page.goto('http://127.0.0.1:8765/');
    await page.evaluate(()=>{
      const w=globalThis;
      w.calls=[];
      w.fetch=async(path,options)=>{
        if(path==='/api/accounts/state')return Response.json({id:'synthetic'});
        if(path.endsWith('/session'))return new Promise(resolve=>{w.open=()=>resolve(Response.json({csrf:'test'}));});
        options.signal?.throwIfAborted();
        w.calls.push(options.signal);
        return Response.json({});
      };
      w.run=path=>fetch('/api/v1/b2/'+path,{method:'POST',body:'{}'}).then(()=>true,()=>false);
    });
    await page.addScriptTag({content:accountClient});
    return page;
  }));
}

test('a paired page owns one passive sense connection and releases it on departure',async t=>{
  const [page]=await tabs(t);
  assert.deepEqual(await page.evaluate(async()=>{
    const w=globalThis;
    await Promise.all([w.snowAccount.watchSense(),w.snowAccount.watchSense()]);
    const before=w.calls.filter(s=>!s.aborted).length;
    w.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true}));
    return [before,w.calls.filter(s=>!s.aborted).length];
  }),[1,0]);
});

test('two pages own separate work across capabilities, including diagnostics outside the chat queue',async t=>{
  const pages=await tabs(t);
  const paths=['private-chat','account-wake','sense-contact','account-organize','language/character-diary',
    'voice/tts','voice/stt','image/generate','voice/stt/test','probe','draft-models','voice/catalog','image/catalog'];
  for(const p of pages)await p.evaluate(async paths=>{
    const {document}=globalThis;
    Object.defineProperty(document,'hidden',{value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    for(const path of paths)await globalThis.run(path);
  },paths);
  const close=p=>p.evaluate(()=>globalThis.dispatchEvent(new Event('pagehide')));
  const count=p=>p.evaluate(()=>globalThis.calls.filter(signal=>!signal?.aborted).length);
  await close(pages[0]);
  assert.equal(await count(pages[0]),0);
  assert.equal(await count(pages[1]),paths.length);
  await close(pages[1]);
  assert.equal(await count(pages[1]),0);
  for(const p of pages){
    assert.deepEqual(await p.evaluate(paths=>Promise.all(paths.map(globalThis.run)),paths),paths.map(()=>false));
    assert.equal(await p.evaluate(()=>globalThis.calls.length),paths.length);
  }
});

test('a model request waiting for its session cannot resume as new work after page restoration',async t=>{
  const [page]=await tabs(t);
  await page.addScriptTag({content:client});
  await page.evaluate(()=>{
    const w=globalThis;
    w.SnowPhoneModelClient.confirmRestoredPage=async()=>true;
    w.late=w.SnowPhoneModelClient.modelSettings('/image/generate',{method:'POST',body:{}}).then(()=>true,()=>false);
    w.dispatchEvent(new w.PageTransitionEvent('pagehide',{persisted:true}));
    w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}));
  });
  await page.waitForFunction(()=>!globalThis.snowAccount.signal.aborted);
  assert.equal(await page.evaluate(()=>{globalThis.open();return globalThis.late;}),false);
  assert.equal(await page.evaluate(()=>globalThis.calls.length),0);
  assert.equal(await page.evaluate(()=>globalThis.run('image/generate')),true);
});
