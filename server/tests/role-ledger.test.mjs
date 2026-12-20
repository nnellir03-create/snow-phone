import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {auditCandidate,importCandidate} from '../dist/business/migration-audit.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {createCore} from '../dist/core/app.js';

function accountHistory(){
  const start=Date.now()-3600000;
  const receipt=delta=>({role:'a',bank:10000,savings:500,cash:200,delta});
  const gift={roleId:'a',recipientId:'user',recipient:'小禾',payment:'character'};
  const transfers=Array.from({length:12},(_,i)=>{
    const cents=i%2?100+i:-(100+i);
    return {id:'transfer:'+(cents>0?'char-gift:a:':'user-')+i,kind:'transfer',
      createdAt:start+(i+2)*60000,cents,roleFunds:receipt(-cents)};
  });
  return {user:{name:'小禾'},roles:[{id:'a',name:'晴川',permissions:{}}],messages:[],notes:[],
    settings:{systemLanguage:'zh-CN',language:'简体中文'},
    desktopNotes:[{id:'today',roleId:'a',author:'晴川',text:'读书。',createdAt:Date.now()}],
    wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',kind:'opening',cents:10000,createdAt:start},...transfers]},
    shopping:{cart:[],orders:[{...gift,id:'book',lines:[{title:'赠书',qty:1,cents:301}],createdAt:start,
      arrivesAt:start+1000,notifiedAt:start+1000,roleFunds:receipt(-301)}]},
    deliveryOrders:{meal:{...gift,id:'meal',shop:'赠餐小店',status:'completed',items:[{name:'豆浆',quantity:1,price:2.02}],
      total:2.02,createdAt:start+60000,roleFunds:receipt(-202)}}};
}

test('PRIVATE role wallet scrolls to older transfers and gifts independently of five simulated expenses',async t=>{
  const root=await mkdtemp(join(tmpdir(),'sp-role-ledger-')),base=join(root,'base'),live=join(root,'live');
  let browser,app;
  const errors=[];
  t.after(async()=>{
    await browser?.close();
    await app?.close();
    await rm(root,{recursive:true,force:true});
    assert.deepEqual(errors,[]);
  });
  const state=accountHistory();
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  const seed=new ProfileRepository(join(root,'seed'),join(root,'media'));
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,root));
  const authority=await openAuthority(live);
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  app=createCore({port,authority,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
    transport:()=>{errors.push('unexpected upstream');throw Error('unexpected upstream');}});
  const url=await app.listen({host:'127.0.0.1',port});
  browser=await chromium.launch();
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844},locale:'zh-CN'});
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort());
  await page.goto(url,{waitUntil:'networkidle'});
  const peek=page.locator('[data-desktop-app="查手机"]');
  if(!await peek.count())await page.locator('[data-desktop-page="1"]').tap();
  await peek.tap();
  await page.locator('[data-action="peekPicker"]').tap();
  await page.locator('[data-peek-role="a"]').tap();
  await page.locator('[data-phone="wallet"]').tap();
  await page.locator('.inspect-bank').waitFor();
  const panel=title=>page.locator('.inspect-panel').filter({has:page.getByRole('heading',{name:title})});
  const assets=panel(/^(总资产|Total assets)$/);
  assert.equal(await assets.locator('li').filter({hasText:/银行卡余额|Card balance/}).locator('b').innerText(),'¥94.91');
  assert.equal(await assets.locator(':scope > strong').innerText(),'¥101.91');
  const recent=panel(/^(近期 5 笔消费|Last 5 purchases)$/).locator('li');
  assert.equal(await recent.count(),5);
  const rows=panel(/^(模拟账户流水|Simulated account activity)$/).locator('li');
  assert.equal(await rows.count(),14,'all 12 transfers and both gifts must be visible in the account history');
  assert.deepEqual(await rows.locator('strong').allTextContents(),[
    '−¥1.11','+¥1.10','−¥1.09','+¥1.08','−¥1.07','+¥1.06','−¥1.05','+¥1.04',
    '−¥1.03','+¥1.02','−¥1.01','+¥1.00','−¥2.02','−¥3.01'
  ]);
  for(const [index,title] of [[10,/^(转账|Transfer)$/],[11,/^(转账|Transfer)$/],[12,/^赠餐小店$/],[13,/^赠书$/]]){
    const row=rows.nth(index);
    await row.scrollIntoViewIfNeeded();
    assert.match(await row.locator('b').innerText(),title);
    assert(await row.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      return el.contains(el.ownerDocument.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
    }),'the older row must be reachable on a mobile viewport');
  }
  await recent.last().scrollIntoViewIfNeeded();
  assert.doesNotMatch((await recent.allInnerTexts()).join('\n'),/赠餐小店|赠书|转账|Transfer/);
  assert.equal(authority.repo.apps.read().wallet.balance,10006);
});
