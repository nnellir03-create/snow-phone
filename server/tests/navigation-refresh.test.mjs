import {probePhone} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

async function setup(t,payday){
  const dir=await mkdtemp(join(tmpdir(),'snow-navigation-'));
  let browser,app;
  const errors=[];
  t.after(async()=>{
    await browser?.close();
    await app?.close();
    await rm(dir,{recursive:true,force:true});
    assert.deepEqual(errors,[]);
  });
  const seed=new ProfileRepository(join(dir,'seed.sqlite'),join(dir,'media'));
  const state={user:{name:'小禾'},roles:[{id:'a',name:'晴川',permissions:{}},{id:'b',name:'河流',permissions:{}}],notes:[],
    desktopNotes:[{id:'today',roleId:'a',author:'晴川',text:'读书。',createdAt:Date.now()}],
    messages:[{id:'ordinary',author:'char',role:'a',text:'转账 · ¥88.00',createdAt:Date.now()}],
    settings:{systemLanguage:'zh-CN',language:'简体中文'},
    wallet:{nextSalaryMonth:payday?payday.getFullYear()*12+payday.getMonth():25000,ledger:[{id:'opening',kind:'opening',cents:2000}]}};
  const base=join(dir,'base'),live=join(dir,'live');
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,dir));
  const authority=await openAuthority(live);
  const repo=authority.repo;
  repo.appGrants().allow('a','wallet.gift');
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  app=createCore({port,authority,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
    transport:()=>{errors.push('unexpected upstream');throw Error('unexpected upstream');}});
  const origin=await app.listen({host:'127.0.0.1',port});
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN'});
  async function open(){
    const page=await context.newPage();
    if(payday)await page.clock.setFixedTime(new Date(payday.getFullYear(),payday.getMonth(),4,23,59));
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',dialog=>{errors.push(dialog.message());return dialog.dismiss();});
    await page.route('**/*',async route=>{
      if(new URL(route.request().url()).origin!==origin)return route.abort();
      if(!route.request().isNavigationRequest())return route.continue();
      const response=await route.fetch();
      // Keep the original parameter list when inserting the synthetic text transport.
      const html=probePhone(await response.text(),`
        globalThis.navBack=()=>navigateBack();
        globalThis.savedRefresh=()=>!pageWrites.pendingStateSave&&!pageWrites.outstandingSaves;
        globalThis.readSample=()=>JSON.stringify([state.posts,state.forum,state.generatedDeliveryShops,state.shopping,state.inspectedPhones?.a?.mode]);
        `,{'model-requests.js':source=>source.replace(/async function requestGlobalText\([^)]*\)\{/,`$&
          if(globalThis.sample&&scene===globalThis.sample.scene){
            await new Promise(resolve=>{globalThis.releaseSample=resolve;});
            signal.throwIfAborted();
            return JSON.stringify(globalThis.sample.value);
          }`)});
      await route.fulfill({response,body:html});
    });
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.waitForFunction(()=>typeof globalThis.readSample==='function');
    return page;
  }
  return {repo,open};
}

const samples=[
  ['朋友圈','moment-update-with-image','[data-action=refreshMoments]',{text:'晴天样例'}],
  ['外卖','delivery-shops','[data-delivery=refresh]',[{name:'晴天样例',category:'点心',description:'新店',menu:[{name:'米糕',description:'手作',price:9}]}]],
  ['购物','shopping-recommendation','[data-shop=recommend]',[{title:'晴天样例',category:'文具',description:'手账',price:9}]],
  ['X 论坛','forum-generate','[data-forum=refresh]',[{name:'路人',text:'晴天样例'}]],
  ['查手机','phone-sync','[data-phone=sync]',{expenses:[]}]
];
for(const [title,scene,control,value] of samples)test('PRIVATE leave during '+scene,async t=>{
  const {open}=await setup(t);
  const page=await open();
  await page.evaluate(sample=>{globalThis.sample=sample;},{scene,value});
  // Hold the first forum write until the model has returned after navigation.
  const release=Promise.withResolvers();
  let held=false;
  const forum=scene==='forum-generate';
  const initialWrite=req=>req.method()==='PUT'&&req.url().endsWith('/business/page')&&
    req.postData().includes('forum-welcome')&&!req.postData().includes('晴天样例');
  if(forum)await page.route('**/business/page',async route=>{
    const req=route.request();
    if(initialWrite(req)){
      held=true;
      await release.promise;
    }
    await route.fallback();
  });
  if(title==='朋友圈'){
    await page.locator('#dock [data-go=messages]').tap();
    await page.locator('#dock [data-go=feed]').tap();
  }else{
    const entry=page.locator('[data-desktop-app="'+title+'"]');
    for(let i=1;i<=3&&!await entry.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
    await entry.tap();
    if(title==='查手机'){
      await page.locator('[data-action=peekPicker]').tap();
      await page.locator('[data-peek-role=a]').tap();
    }
  }
  const token=title==='查手机'?'"model"':'晴天样例';
  assert.ok(!await page.evaluate(token=>globalThis.readSample().includes(token),token));
  // The generated response and the first save start concurrently. Observe both before navigating.
  const writing=forum&&page.waitForRequest(initialWrite);
  await page.locator(control).first().tap();
  if(writing)await writing;
  await page.waitForFunction(()=>Boolean(globalThis.releaseSample));
  await page.evaluate(()=>globalThis.navBack());
  assert.equal(await page.locator(control).count(),0);
  if(forum)assert.ok(held,'missing initial forum save');
  const stored=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT'&&
    (!forum||r.request().postData().includes(token)));
  try{await page.evaluate(()=>globalThis.releaseSample());}finally{release.resolve();}
  assert.equal((await stored).status(),200);
  await page.waitForFunction(()=>globalThis.savedRefresh());
  await page.reload({waitUntil:'networkidle'});
  await page.waitForFunction(()=>typeof globalThis.readSample==='function');
  assert.ok(await page.evaluate(token=>globalThis.readSample().includes(token),token),'lost result after leaving');
});
