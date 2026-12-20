import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {before,test} from 'node:test';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

function orders(){
  const now=Date.now(),earlier=now-40*86400000;
  const product=(id,cents,qty,category,createdAt,recipient,extra={})=>({
    id,createdAt,recipient,notifiedAt:now,arrivesAt:now,
    lines:[{id,title:id,cents,qty,category}],...extra
  });
  const meal=(id,roleId,recipient,total,payment,status='completed')=>({
    id,roleId,recipient,total,payment,status,createdAt:now,shop:id,items:[{name:id,quantity:1,price:total}]
  });
  const meals=[
    meal('self','a','云桥',12.35,'self'),
    meal('proxy','a','云桥',30,'proxy'),
    meal('waiting','a','云桥',20,'proxy','pending'),
    meal('declined','a','云桥',15,'proxy','declined'),
    meal('legacy','b','南原',10,undefined),
    meal('from-role','c','小禾',25,'character')
  ];
  return {
    user:{name:'小禾'},roles:['云桥','南原','青岩'].map((name,i)=>({id:'abc'[i],name,permissions:{}})),
    notes:[],messages:[],desktopNotes:[{id:'today',roleId:'a',author:'云桥',text:'早安。',createdAt:now}],
    settings:{language:'简体中文'},
    wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',kind:'opening',cents:50000}]},
    shopping:{cart:[],addresses:{},recommendations:{},orders:[
      product('from-char',4999,1,'角色赠品',now,'小禾',{payment:'character',roleId:'c',recipientId:'user'}),
      product('to-char',1200,2,'文具',now,'云桥',{roleId:'a',recipientId:'char:a'}),
      product('to-self',357,1,'文具',now,'小禾',{recipientId:'user'}),
      product('old',1000,1,'图书',earlier,'小禾')
    ]},
    deliveryOrders:Object.fromEntries(meals.map(order=>[order.id,order]))
  };
}

let browser,origin;
before(async t=>{
  const dir=await mkdtemp(join(tmpdir(),'synthetic-payment-stats-'));
  let app;
  const unexpected=[];
  t.after(async()=>{
    await browser?.close();
    await app?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:3});
    assert.deepEqual(unexpected,[]);
  });
  const data=orders();
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(data),books:async()=>[]},'synthetic');
  const seed=new ProfileRepository(join(dir,'seed'),join(dir,'media'));
  const base=join(dir,'base'),live=join(dir,'live');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,dir));
  const authority=await openAuthority(live);
  // Imports omit device preferences. Choose the display language on the live synthetic profile.
  const settings=authority.repo.apps.read().apps.find(app=>app.id==='settings');
  authority.repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',
    revision:settings.revision,value:{...settings.value,systemLanguage:'zh-CN'}});
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  app=createCore({port,authority,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
    transport:()=>{unexpected.push('upstream');throw Error('unexpected upstream');}});
  origin=await app.listen({host:'127.0.0.1',port});
  browser=await chromium.launch();
});
async function open(t,label){
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN'});
  const errors=[];
  t.after(async()=>{await context.close();assert.deepEqual(errors,[]);});
  const page=await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin,{waitUntil:'networkidle'});
  const entry=page.locator('[data-desktop-app="'+label+'"]');
  for(let i=1;i<=3&&!await entry.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
  await entry.tap();
  return page;
}

test('PRIVATE shopping counts purchases for self and characters, keeps earlier orders and excludes incoming gifts',async t=>{
  const page=await open(t,'购物');
  await page.locator('.shop-tabs [data-shop=profile]').tap();
  await page.locator('.shop-stats').waitFor();
  assert.deepEqual(await page.locator('.shop-stats b').allTextContents(),['¥37.57','¥27.57','3']);
  assert.deepEqual(await page.locator('.shop-category span').allTextContents(),['文具','图书']);
  assert.deepEqual(await page.locator('.shop-category small').allTextContents(),['3 件 · ¥27.57','1 件 · ¥10.00']);
  await page.locator('[data-shop=allOrders]').tap();
  await page.locator('[data-shop-order="from-char"]').waitFor();
  assert.equal(await page.locator('[data-shop-order]').count(),4);
});

test('PRIVATE takeout excludes character gifts and preserves proxy, pending, declined and legacy order rules',async t=>{
  const page=await open(t,'外卖');
  await page.locator('[data-delivery=mine]').tap();
  await page.locator('.takeout-stats').waitFor();
  assert.deepEqual(await page.locator('.takeout-stats strong').allTextContents(),['¥12.35','¥52.35','5','3','云桥','2']);
  assert.deepEqual(await page.locator('.takeout-item span').allTextContents(),['云桥','南原']);
  assert.deepEqual(await page.locator('.takeout-item b').allTextContents(),['2 单','1 单']);
  await page.locator('[data-delivery=orders]').tap();
  await page.locator('[data-order-id="from-role"]').waitFor();
  assert.equal(await page.locator('.takeout-history [data-order-id]').count(),6);
});
