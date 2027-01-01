/* global document,window,indexedDB,localStorage,MediaRecorder,createDesktopVideo */
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

let browser;
before(async()=>{browser=await chromium.launch();});
after(async()=>{await browser?.close();});

async function open(t){
  const context=await browser.newContext({viewport:{width:320,height:640},hasTouch:true});
  const errors=[],outbound=[];
  t.after(async()=>{await context.close();assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);});
  await context.route(/^https?:/,r=>{
    if(r.request().url()==='https://desktop.test/')return r.fulfill({contentType:'text/html',body:
      '<!doctype html><main class="desktop-view"><div class="desktop-video-slot"></div></main>'});
    outbound.push(r.request().url());return r.abort();
  });
  const p=await context.newPage();
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(6500);
  return async user=>{
    await p.goto('https://desktop.test/');
    for(const file of ['dialogs.js','desktop-video.js','desktop-video.css']){
      const path=fileURLToPath(new URL('../../frontend/'+file,import.meta.url));
      if(file.endsWith('.css'))await p.addStyleTag({path});else await p.addScriptTag({path});
    }
    await p.evaluate(user=>{
      if(user){
        const meta=document.createElement('meta');meta.name='snow-account';meta.content=user;document.head.append(meta);
        window.session=new AbortController();window.snowAccount={signal:window.session.signal};
      }
      window.firstSaves=0;
      window.clip=createDesktopVideo({view:document.querySelector('main'),phoneDialogs:window.SnowPhoneDialogs,
        systemLocale:()=> 'zh-CN',render:()=>window.clip.mount(),onFirstSave:()=>window.firstSaves++});
      window.clip.mount();
      return window.clip.ready;
    },user);
    return p;
  };
}
const dbNames=p=>p.evaluate(async()=>(await indexedDB.databases()).map(db=>db.name));
async function pick(p){
  await p.evaluate(()=>window.clip.edit());
  // Browser-created, video-only vertical fixture. Chromium records WebM with no duration field.
  const bytes=await p.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=144;canvas.height=256;
    const c=canvas.getContext('2d'),stream=canvas.captureStream(24),rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
    const done=new Promise(resolve=>{rec.ondataavailable=async e=>resolve([...new Uint8Array(await e.data.arrayBuffer())]);});
    rec.start();
    for(let i=0;i<32;i++){
      c.fillStyle='hsl('+i*10+' 70% 50%)';c.fillRect(0,0,144,256);c.fillStyle='white';c.fillRect(i*3,100,18,56);
      await new Promise(r=>setTimeout(r,44));
    }
    rec.stop();stream.getTracks().forEach(track=>track.stop());return done;
  });
  await p.locator('.desktop-video-editor input[type=file]').setInputFiles({
    name:'vertical.webm',mimeType:'video/webm',buffer:Buffer.from(bytes)
  });
  await p.waitForFunction(()=>!document.querySelector('[data-dv-save]').disabled);
}
test('Video selection and cancellation create no database or archive data',async t=>{
  const visit=await open(t),p=await visit();
  assert.deepEqual(await dbNames(p),[]);
  assert.equal(await p.locator('.desktop-video-open').count(),0);
  await pick(p);
  const rect=await p.locator('.dv-frame').boundingBox();
  assert.ok(Math.abs(rect.width/rect.height-960/440)<.03);
  const source=p.locator('.dv-frame video');
  const before=await source.boundingBox();
  await p.mouse.move(rect.x+30,rect.y+30);await p.mouse.down();
  await p.mouse.move(rect.x+30,rect.y+66,{steps:4});await p.mouse.up();
  assert.ok(Math.abs((await source.boundingBox()).y-before.y-36)<1);
  await p.locator('[data-dv-cancel]').click();
  await p.locator('.desktop-video-editor').waitFor({state:'detached'});
  assert.deepEqual(await dbNames(p),[]);
  assert.equal(await p.evaluate(()=>localStorage.length),0);
});
test('Saving a clip renders a muted local loop for its account only and releases it on exit',async t=>{
  const visit=await open(t),p=await visit('alpha');
  await pick(p);
  for(const [key,value] of [['length',1],['start',.1],['zoom',1.25]]){
    await p.locator('[data-dv-range='+key+']').evaluate((el,v)=>{
      el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));
    },value);
  }
  await p.locator('[data-dv-save]').click();
  const video=p.locator('.desktop-video-open video');
  await video.waitFor();
  await p.waitForFunction(()=>document.querySelector('.desktop-video-open video')?.currentTime>.15);
  assert.deepEqual(await video.evaluate(async v=>[v.videoWidth,v.videoHeight,v.muted,v.controls,v.loop,v.paused,
    (await (await fetch(v.src)).blob()).size<=3000000,window.firstSaves,localStorage.length]),[960,440,true,false,true,false,true,1,0]);
  assert.equal(await video.evaluate(v=>v.captureStream().getAudioTracks().length),0);
  await p.waitForFunction(()=>{
    const v=document.querySelector('.desktop-video-open video'),time=v.currentTime;
    if(window.lastPosition>.55&&time<.35&&!v.paused)return true;
    window.lastPosition=time;
    return false;
  });
  await p.evaluate(()=>{
    const slot=document.querySelector('.desktop-video-slot');
    window.previous=slot.querySelector('video');slot.remove();window.clip.mount();
  });
  assert.equal(await p.evaluate(()=>window.previous.paused),true);
  await visit('beta');
  assert.equal(await p.evaluate(()=>window.clip.hasVideo()),false);
  await visit();
  assert.equal(await p.evaluate(()=>window.clip.hasVideo()),false);
  await visit('alpha');
  await video.waitFor();
  assert.equal(await p.evaluate(()=>window.firstSaves),0);
  await video.click();
  await p.waitForFunction(()=>!document.querySelector('[data-dv-save]')?.disabled&&document.querySelector('.dv-frame video')?.readyState>=2);
  assert.equal(await video.evaluate(v=>v.paused),true);
  await p.locator('.desktop-video-editor input[type=file]').setInputFiles({
    name:'broken.mp4',mimeType:'video/mp4',buffer:Buffer.from('invalid media')
  });
  await p.locator('.desktop-video-editor [role=status]').filter({hasText:'无法读取'}).waitFor();
  await p.locator('[data-dv-cancel]').click();
  await p.waitForFunction(()=>!document.querySelector('.desktop-video-open video').paused);
  assert.equal(await p.evaluate(()=>window.clip.hasVideo()),true);
  await p.evaluate(()=>window.session.abort());
  assert.equal(await video.count(),0);
  assert.equal(await p.evaluate(()=>window.clip.hasVideo()),false);
  await visit('alpha');
  await video.click();
  await p.locator('[data-dv-remove]').click();
  await p.locator('[data-phone-question=confirm] button[value=accept]').click();
  await p.waitForFunction(()=>!window.clip.hasVideo());
  await visit('alpha');
  assert.equal(await video.count(),0);
});
test('Cancelling during processing leaves no device clip or partial archive',async t=>{
  const visit=await open(t),p=await visit('gamma');
  await pick(p);
  await p.locator('[data-dv-save]').click();
  await p.locator('.desktop-video-editor p').filter({hasText:'正在处理'}).waitFor();
  await p.locator('[data-dv-cancel]').click();
  await p.locator('.desktop-video-editor').waitFor({state:'detached'});
  assert.deepEqual(await dbNames(p),[]);
  assert.equal(await p.evaluate(()=>window.firstSaves),0);
  assert.equal(await p.evaluate(()=>localStorage.length),0);
});
