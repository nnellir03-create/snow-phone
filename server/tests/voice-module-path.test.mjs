import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {openAccount,origin} from './web-account-fixture.mjs';

const segmenter='voice-runtime/speech-segmenter.mjs';
const segments=['This is a synthetic line used only for the first half of the speech segmentation test!',
  'Here is a different synthetic sentence for the second half of the same test!'];

async function musicEntry(t){
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const port=server.address().port;
  const previous=process.env.SNOW_PHONE_MUSIC_PORT;
  process.env.SNOW_PHONE_MUSIC_PORT=String(port);
  try{
    const {handleLegacyRequest}=await import('../../snow-phone-music.cjs');
    server.on('request',handleLegacyRequest);
  }finally{
    if(previous===undefined)delete process.env.SNOW_PHONE_MUSIC_PORT;
    else process.env.SNOW_PHONE_MUSIC_PORT=previous;
  }
  return 'http://127.0.0.1:'+port+'/';
}

// Keep application scripts external. Inlining a test copy would hide the module base URL.
for(const entry of ['http','file','account'])test('voice segmentation resolves from the '+entry+' entry',async t=>{
  let page,url;
  if(entry==='account'){
    ({page}=await openAccount(t,{user:{name:'Synthetic'},roles:[{id:'demo',name:'Demo',permissions:{}}],
      settings:{},messages:[{id:'first',role:'demo',author:'char',text:'Synthetic start'}]}));
    url=origin+'/';
  }else{
    const browser=await chromium.launch();
    t.after(()=>browser.close());
    page=await browser.newPage();
    page.setDefaultTimeout(6000);
    url=entry==='http'?await musicEntry(t):new URL('../../小手机.html',import.meta.url).href;
    await page.route(/^https?:/,route=>route.request().url().startsWith(url)?route.continue():route.abort());
  }
  const requests=[],errors=[],failures=[];
  let corsBlocked=false;
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{
    if(msg.text().includes(segmenter)&&msg.text().includes('blocked by CORS policy'))corsBlocked=true;
  });
  page.on('request',req=>{if(req.url().endsWith(segmenter))requests.push(req.url());});
  page.on('requestfailed',req=>{if(req.url().endsWith(segmenter))failures.push(req.failure().errorText);});
  await page.goto(url);
  const scripts=await page.locator('script[src]').evaluateAll(tags=>tags.map(tag=>tag.getAttribute('src')));
  assert.ok(scripts.includes(entry==='file'?'frontend/calls.js':'frontend/phone-chat.js'));
  await page.evaluate(reply=>{
    globalThis.segments=[];
    const client=globalThis.SnowPhoneModelClient;
    client.language=async path=>{
      if(path!=='/language/voice-call-text')throw Error('Unexpected scene');
      return {text:reply,requestId:crypto.randomUUID()};
    };
    client.modelSettings=async(path,options)=>{
      if(path==='/voice/settings')return {active:{tts:'local'},configs:[{id:'local',voiceId:'fixture'}],revision:1};
      if(path==='/voice/tts'){
        globalThis.segments.push(options.body.text);
        return {audio:'SUQzQUJDRA==',mime:'audio/mpeg',detail:{requestId:crypto.randomUUID()}};
      }
      throw Error('Unexpected request');
    };
  },segments.join(' '));
  await page.click('#dock [data-go=messages]');
  await page.click('[data-go=chat][data-role=demo]');
  await page.click('[data-action=extras]');
  await page.click('[data-extra="语音通话"]');
  await page.click('[data-call-start]');
  const call=page.locator('.voice-call');
  await call.locator('.call-composer input').fill('Synthetic input');
  await call.locator('.call-composer button').click();
  await call.locator('.call-composer button:enabled').waitFor();
  assert.equal(await call.locator('.call-message:not(.mine)').textContent(),segments.join(' '));
  const status=await call.locator('[role=status]').textContent();
  assert.equal(await page.locator('dialog[open]').count(),0);
  assert.deepEqual(requests,[new URL(segmenter,url).href]);
  // Stock Chromium blocks ESM on file: even at the right address. Preserve the text response.
  if(entry==='file'&&corsBlocked){
    assert.deepEqual(failures,['net::ERR_FAILED']);
    assert.ok(status.includes(segmenter));
    assert.deepEqual(await page.evaluate(()=>globalThis.segments),[]);
  }else{
    assert.deepEqual(failures,[]);
    assert.deepEqual(await page.evaluate(()=>globalThis.segments),segments);
    assert.equal(status,'');
  }
  await call.locator('[data-end]').click();
  assert.deepEqual(errors,[]);
});
