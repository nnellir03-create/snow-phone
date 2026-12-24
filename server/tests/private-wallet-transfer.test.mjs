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
  const dir=await mkdtemp(join(tmpdir(),'snow-wallet-browser-'));
  let browser,app;
  const errors=[];
  t.after(async()=>{
    await browser?.close();
    await app?.close();
    await rm(dir,{recursive:true,force:true});
    assert.deepEqual(errors,[]);
  });
  const seed=new ProfileRepository(join(dir,'seed.sqlite'),join(dir,'media'));
  const state={user:{name:'小禾'},roles:[{id:'a',name:'晴川',permissions:{}}],notes:[],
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
      // Drive the same signed-in gift handler a validated model call uses. No provider requests.
      const html=(await response.text()).replace('async function save(avatarUpdate){',
        'globalThis.sendGift=()=>giveSimulatedGift("a","turn-one",{cents:500,note:"小礼物"},new AbortController().signal);async function save(avatarUpdate){');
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
async function me(page){
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('#dock [data-go=me]').tap();
}
async function wallet(page){
  await me(page);
  await page.locator('#view [data-go="钱包"]').tap();
  await page.locator('.wallet-balance').waitFor();
}
async function gift(page){
  return page.evaluate(()=>globalThis.sendGift());
}
async function exitChat(page){
  await page.locator('.chat-header [data-action=back]').tap();
  await page.locator('#view [data-action=back]').first().tap();
}
test('PRIVATE Me replaces old management links and keeps wallpaper and sticker sending after reload',async t=>{
  const {open}=await setup(t);
  const page=await open();
  const back=()=>page.locator('#view .page-heading [data-action=back]').tap();
  await page.locator('[data-desktop-page="1"]').tap();
  await page.locator('[data-desktop-app="通讯"]').waitFor();
  assert.equal(await page.locator('[data-desktop-app="钱包"]').count(),0);
  await page.locator('#dock [data-go=settings]').tap();
  assert.equal(await page.locator('[data-go=chatBackground]').count(),0);
  await page.locator('[data-go=general]').tap();
  assert.equal(await page.locator('#stickers,[data-action=chooseStickers]').count(),0);
  await back();await back();
  await me(page);
  await page.locator('[data-go=chatBackground]').tap();
  await page.locator('[data-bg-preset="暖杏色"]').tap();
  await back();
  await page.locator('[data-go=stickerManagement]').tap();
  const png=await page.evaluate(()=>globalThis.document.createElement('canvas').toDataURL().split(',')[1]);
  const file={name:'first.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')};
  const chooser=page.waitForEvent('filechooser');
  await page.locator('[data-action=chooseStickers]').tap();
  await (await chooser).setFiles([file,{...file,name:'duplicate.png'}]);
  await page.locator('#stickerStatus:not(:empty)').waitFor();
  assert.equal(await page.locator('#stickerStatus').textContent(),
    await page.locator('html').getAttribute('lang')==='en'?'Saved · 1 sticker':'已保存 1 张表情。');
  assert.equal(await page.locator('#stickerPreview img').count(),1);
  await back();
  await page.locator('[data-go="钱包"]').waitFor();
  await page.reload({waitUntil:'networkidle'});
  await chat(page);
  assert.equal(await page.locator('.phone').evaluate(el=>el.style.getPropertyValue('--chat-wallpaper')),'#FFF6ED');
  await page.locator('[data-action=extras]').tap();
  await page.locator('[data-extra="表情包"]').tap();
  await page.locator('.chat-sticker-tray button').tap();
  await page.locator('#thread .mine img.photo').waitFor();
});
test('PRIVATE salary credited with the wallet open updates income and balance once',async t=>{
  const now=new Date();
  const payday=new Date(now.getFullYear(),now.getMonth()-(now.getDate()<5?1:0),5,0,1);
  const {open,repo}=await setup(t,payday);
  const page=await open();
  await wallet(page);
  await page.locator('[data-wallet-category=income]').tap();
  assert.match(await page.locator('.wallet-balance').innerText(),/20\.00/);
  const receipt=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
  await page.clock.setFixedTime(payday);
  assert.equal((await receipt).status(),200);
  const saved=repo.apps.read().wallet;
  assert.equal(saved.ledger.filter(entry=>entry.kind==='salary').length,1);
  assert.equal(saved.balance,602000);
  t.diagnostic('Server salary entry and balance verified');
  await page.locator('.wallet-entry').filter({hasText:/6,?000\.00/}).waitFor();
  assert.match(await page.locator('.wallet-balance').innerText(),/6,?020\.00/);
  assert.equal(await page.locator('.wallet-entry').count(),2);
});
test('PRIVATE transfer cards use the original orange style in both directions and debit just once',async t=>{
  const {repo,open}=await setup(t);
  const page=await open();
  await chat(page);
  assert.equal(await page.locator('.chat-transfer-message').count(),0,'text alone never moves funds');
  await page.locator('[data-action=extras]').tap();
  await page.locator('[data-extra="转账"]').tap();
  await page.locator('#chatTransferAmount').fill('1.05');
  await page.locator('#chatTransfer [name=note]').fill('午茶');
  await page.locator('#chatTransfer button[type=submit]').tap();
  const out=page.locator('.mine.chat-transfer-message');
  await out.waitFor();
  assert.match(await out.innerText(),/1\.05[\s\S]*午茶/);
  assert.equal(repo.apps.read().wallet.balance,1895);
  assert.equal((await gift(page)).status,'ok');
  assert.equal((await gift(page)).status,'already_recorded');
  assert.equal(repo.apps.read().wallet.balance,2395);
  assert.deepEqual(repo.apps.read().wallet.ledger.slice(1).map(e=>[e.cents,e.roleFunds.delta]),[[-105,105],[500,-500]]);
  await page.reload({waitUntil:'networkidle'});
  await chat(page);
  const incoming=page.locator('.char-bubble.chat-transfer-message');
  assert.equal(await incoming.count(),1);
  assert.equal(await out.count(),1);
  assert.match(await incoming.innerText(),/5\.00[\s\S]*小礼物/);
  const style=card=>card.evaluate(el=>{
    const css=globalThis.getComputedStyle(el);
    return [css.backgroundColor,css.color,css.display,css.padding];
  });
  assert.deepEqual(await style(out),['rgb(255, 140, 0)','rgb(255, 255, 255)','grid','12px 14px 9px']);
  assert.deepEqual(await style(incoming),await style(out));
  await exitChat(page);
  await wallet(page);
  assert.match(await page.locator('.wallet-balance').innerText(),/23\.95/);
  await page.locator('[data-wallet-category=expense]').tap();
  assert.match(await page.locator('.wallet-entry').innerText(),/晴川[\s\S]*−¥1\.05/);
  await page.locator('[data-wallet-category=income]').tap();
  assert.match(await page.locator('.wallet-entry').first().innerText(),/晴川[\s\S]*\+¥5\.00/);
});
test('PRIVATE transfer form keeps a declined amount visible and double submit cannot duplicate a debit',async t=>{
  const {repo,open}=await setup(t);
  const page=await open();
  await chat(page);
  const walletWrites=[];
  page.on('request',request=>{
    if(request.method()==='PUT'&&new URL(request.url()).pathname.endsWith('/business/page'))
      walletWrites.push(...request.postDataJSON().changes.filter(row=>row.body.command?.action==='ledger'));
  });
  await page.locator('[data-action=extras]').tap();
  await page.locator('[data-extra="转账"]').tap();
  const amount=page.locator('#chatTransferAmount');
  await amount.fill('21');
  await page.locator('#chatTransfer button[type=submit]').tap();
  await page.locator('#chatTransfer [role=status]').filter({hasText:/不足|Insufficient/}).waitFor();
  assert.equal(await amount.inputValue(),'21');
  assert.equal(repo.apps.read().wallet.balance,2000);
  assert.equal(walletWrites.length,0);
  await amount.fill('3.25');
  await page.locator('#chatTransfer').evaluate(form=>{form.requestSubmit();form.requestSubmit();});
  await page.locator('.mine.chat-transfer-message').waitFor();
  assert.equal(walletWrites.length,1);
  assert.equal(repo.apps.read().wallet.balance,1675);
  assert.equal(await page.locator('.mine.chat-transfer-message').count(),1);
  await exitChat(page);
  await wallet(page);
  assert.equal(await page.locator('[data-wallet-category=expense]').getAttribute('aria-pressed'),'true');
  assert.match(await page.locator('.wallet-balance').innerText(),/16\.75/);
  assert.match(await page.locator('.wallet-entry').innerText(),/晴川[\s\S]*−¥3\.25/);
});
test('PRIVATE opening the wallet immediately after a gift displays the new transfer in income',async t=>{
  const {repo,open}=await setup(t);
  const page=await open();
  assert.equal((await gift(page)).status,'ok');
  await wallet(page);
  assert.equal(repo.apps.read().wallet.balance,2500);
  assert.match(await page.locator('.wallet-balance').innerText(),/25\.00/);
  assert.equal(await page.locator('[data-wallet-category=income]').getAttribute('aria-pressed'),'true');
  assert.match(await page.locator('.wallet-entry').first().innerText(),/晴川[\s\S]*\+¥5\.00/);
});
test('PRIVATE a page already open before a transfer reads the committed balance and matching entry',async t=>{
  const {repo,open}=await setup(t);
  const page=await open(),sender=await open();
  assert.equal((await gift(sender)).status,'ok');
  const watermark=repo.watermark();
  await wallet(page);
  await page.waitForFunction(()=>globalThis.document.querySelector('.wallet-balance')?.textContent==='¥25.00');
  assert.equal(await page.locator('[data-wallet-category=income]').getAttribute('aria-pressed'),'true');
  assert.match(await page.locator('.wallet-entry').first().innerText(),/晴川[\s\S]*\+¥5\.00/);
  await page.locator('[data-wallet-category=expense]').tap();
  assert.equal(await page.locator('.wallet-entry').count(),0);
  assert.deepEqual(repo.watermark(),watermark);
});
