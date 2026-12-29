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
      // Hold one reply at the client boundary while the original page and persistence code run.
      const html=probePhone(await response.text(),'globalThis.pendingReply=()=>chatJobs.has("a");',{
        'model-requests.js':source=>source.replace('return globalThis.SnowPhoneModelClient;',`
        return {...globalThis.SnowPhoneModelClient, privateChat:async(body,signal,emit)=>{
          await new Promise(resolve=>{globalThis.finishReply=resolve;});
          globalThis.interrupted=signal.aborted;
          emit('delta',{text:'pending'});
          return {...body,requestId:crypto.randomUUID(),reply:{bubbles:['雨停以后去散步。']}};
        }};`)});
      await route.fulfill({response,body:html});
    });
    await page.goto(origin,{waitUntil:'networkidle'});
    return page;
  }
  return {repo,open};
}
async function chat(page){
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role="a"][data-go="chat"]').first().tap();
  await page.locator('#chatForm').waitFor();
}

for(const destination of ['messages','other','home','cancel'])test('PRIVATE chat navigation '+destination,async t=>{
  const {open}=await setup(t);
  const page=await open();
  await chat(page);
  await page.locator('#chatForm textarea[name=message]').fill('明天做什么？');
  await page.locator('#chatForm button[type=submit]').tap();
  await page.waitForFunction(()=>Boolean(globalThis.finishReply));
  if(destination==='cancel')await page.locator('[data-action=cancelChat]').tap();
  else await page.locator('.chat-header [data-action=back]').tap();
  if(destination==='other'){
    await page.locator('[data-role=b][data-go=chat]').first().tap();
    await page.locator('#chatForm textarea[name=message]').fill('保留草稿');
  }
  if(destination==='home')await page.locator('#view [data-action=back]').first().tap();
  await page.evaluate(()=>globalThis.finishReply());
  await page.waitForFunction(()=>!globalThis.pendingReply());
  assert.equal(await page.evaluate(()=>globalThis.interrupted),destination==='cancel');
  const answer=page.getByText('雨停以后去散步。',{exact:true});
  if(destination==='other'){
    assert.equal(await answer.count(),0);
    assert.equal(await page.locator('#chatForm textarea[name=message]').inputValue(),'保留草稿');
  }
  if(destination==='messages')await page.locator('[data-role=a][data-go=chat]').first().filter({hasText:'雨停以后去散步。'}).waitFor();
  await page.reload({waitUntil:'networkidle'});
  await chat(page);
  assert.equal(await answer.count(),destination==='cancel'?0:1);
});
