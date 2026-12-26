import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {account,origin,routeAccount} from './web-account-fixture.mjs';

async function openAccount(t,state){
  const root=await mkdtemp(join(tmpdir(),'web-arrival-'));
  let app,browser,close;
  t.after(async()=>{
    try{await close?.();}
    finally{
      await browser?.close();
      await app?.close();
      await rm(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const target=await account(root,state);
  app=target.app;
  const {socketPath,authority}=target;
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
  const channel=await routeAccount(context,socketPath);
  close=channel.close;
  const {failures}=channel;
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>failures.push(e.message));
  return {context,page,authority};
}

test('account opening, reload and reads preserve overdue orders until selected while new arrivals settle once',async t=>{
  const now=Date.parse('2026-06-06T10:00:00Z'),createdAt=now-600000;
  t.mock.timers.enable({apis:['Date'],now});
  const meal=(id,deliverAt)=>({id,roleId:'a',createdAt,deliverAt,status:'delivering',payment:'character',
    shop:id,recipient:'Synthetic',total:5,packing:0,fee:0,items:[{name:'Tea',quantity:1,price:5}]});
  const box=(id,arrivesAt)=>({id,roleId:'a',createdAt,arrivesAt,recipientId:'char:a',recipient:'Synthetic',
    lines:[{id,title:id,cents:50,qty:1,category:'Books'}]});
  const state={user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}}],messages:[],notes:[],
    settings:{systemLanguage:'zh-CN'},shopping:{cart:[],addresses:{},recommendations:{},orders:[
      box('old-box',now-1),box('new-box',now+600000)]},
    deliveryOrders:{old:meal('old',now),fresh:meal('fresh',now+600000)},
    desktopNotePlan:{day:'2026-06-06',roleId:'a',minute:18*60+10,text:'Due during this session'}};
  const {context,page,authority}=await openAccount(t,state);
  const requests=[];
  page.on('request',r=>{
    if(r.method()==='PUT' || /\/(?:language|settings|sense-contact|account-wake)\b/.test(new URL(r.url()).pathname.replace('settings-session','session')))
      requests.push([r.method(),new URL(r.url()).pathname]);
  });
  await page.clock.install({time:new Date(now-1000)});
  await page.clock.pauseAt(new Date(now));
  const advance=ms=>{t.mock.timers.tick(ms);return page.clock.fastForward(ms);};
  const initial=authority.repo.watermark();
  const openApp=async label=>{
    const entry=page.locator('[data-desktop-app="'+label+'"]');
    for(let i=1;i<=3&&!await entry.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
    await entry.tap();
  };
  const go=async()=>{
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.locator('#dock [data-go="messages"]').waitFor();
  };
  await go();
  const before=await context.storageState({indexedDB:true});
  for(let pass=0;pass<2;pass++){
    if(pass)await page.reload({waitUntil:'networkidle'});
    await openApp(pass?'购物':'外卖');
    await page.locator(pass?'[data-shop=orders]':'[data-delivery=orders]').first().tap();
    await advance(125000);
    await page.waitForLoadState('networkidle');
    assert.deepEqual(requests,[]);
    assert.deepEqual(await context.storageState({indexedDB:true}),before);
    assert.deepEqual(authority.repo.watermark(),initial);
    assert.equal(await page.locator('[data-order-id][data-'+(pass?'shop':'delivery')+'=confirm-arrival]').count(),1);
  }
  const confirm=async (app,id)=>{
    const button=page.locator('[data-'+app+'=confirm-arrival][data-order-id="'+id+'"]');
    const committed=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/v1/business/page');
    await button.tap();
    assert.equal((await committed).status(),200);
    await button.waitFor({state:'detached'});
    await page.waitForLoadState('networkidle');
  };
  await confirm('shop','old-box');
  const orders=()=>Object.fromEntries(authority.repo.apps.read().orders.map(row=>[row.id,row.value]));
  assert.ok(orders()['old-box'].notifiedAt);
  assert.equal(orders().old.status,'delivering');
  await go();
  await openApp('外卖');
  await page.locator('[data-delivery=orders]').first().tap();
  await confirm('delivery','old');
  assert.equal(orders().old.status,'completed');
  await page.evaluate(()=>Object.defineProperty(globalThis.document,'hidden',{value:true,configurable:true}));
  const published=page.waitForResponse(r=>r.request().method()==='PUT'&&r.request().postData().includes('Due during this session'));
  const due=page.waitForResponse(r=>r.request().method()==='PUT'&&r.request().postData().includes('new-box'));
  await advance(400000);
  assert.equal((await due).status(),200);
  assert.equal((await published).status(),200);
  assert.deepEqual(authority.repo.life.read().collections['desktop-note'].map(n=>n.payload.text),['Due during this session']);
  await page.waitForLoadState('networkidle');
  assert.ok(orders()['new-box'].notifiedAt);
  assert.equal(orders().fresh.status,'completed');
  const final=authority.repo.watermark();
  await go();
  await advance(61000);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(authority.repo.watermark(),final);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.locator('#thread').waitFor();
  assert.equal(await page.locator('#thread .takeout-chat-card').count(),4);
});

test('opening and paging a chat preserves the character name in archived titles',async t=>{
  const {page,authority}=await openAccount(t,{
    roles:[{id:'a',name:'设置',permissions:{}}],settings:{systemLanguage:'en'},
    messages:Array.from({length:101},(_,i)=>({id:'m'+i,role:'a',text:'消息',author:'char',createdAt:1700000000000+i}))
  });
  const before=authority.repo.watermark();
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const rows=page.locator('#thread [data-archived-id]');
  await rows.nth(99).waitFor({state:'attached'});
  await page.locator('#thread [data-older]').tap();
  await rows.nth(100).waitFor({state:'attached'});
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.equal(await rows.count(),101);
  assert.equal(await rows.evaluateAll(nodes=>nodes.filter(row=>row.title.startsWith('设置 · ')&&row.textContent==='消息').length),101);
  assert.deepEqual(authority.repo.watermark(),before);
});

test('a missing calendar receipt cannot replay the event with a later manual post',async t=>{
  const {page,authority}=await openAccount(t,{
    roles:[{id:'a',name:'Synthetic',permissions:{}}],user:{name:'User'},settings:{systemLanguage:'zh-CN'},messages:[]
  });
  const writes=[];
  await page.route('**/api/v1/business/page',route=>{
    const request=route.request();
    if(request.method()==='PUT'){
      writes.push(request.postDataJSON().changes);
      if(writes.length===1)return route.abort();
    }
    return route.fallback();
  });
  const create=async()=>{
    const calendar=page.locator('[data-desktop-app="日历"]');
    for(let i=1;i<=3&&!await calendar.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
    await calendar.tap();
    await page.locator('[data-calendar-event=""]').tap();
    await page.locator('#calendarForm [name=title]').fill('原日程 Original');
    await page.locator('#calendarForm button.primary').tap();
  };
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').waitFor();
  await create();
  await page.locator('dialog[data-phone-question=alert] [value=accept]').tap();
  assert.equal(await page.locator('#calendarForm [name=title]').inputValue(),'原日程 Original');
  const back=page.locator('#view [data-action=back]').first();
  await back.tap();
  await back.tap();
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('#dock [data-go=feed]').tap();
  await page.locator('[data-go=composeMoment]').tap();
  await page.locator('#postForm [name=text]').fill('手动动态 Original');
  await page.locator('#postForm button.primary').tap();
  await page.locator('#postForm').waitFor({state:'detached'});
  assert.equal(writes.length,2);
  assert.ok(writes[0].some(change=>change.type==='life'));
  assert.ok(!writes[1].some(change=>change.type==='life'));
  const calendar=()=>authority.repo.life.read().collections.calendar.map(row=>row.payload.title);
  assert.deepEqual(calendar(),[]);
  assert.deepEqual(authority.repo.social.read().moments.map(row=>row.payload.text),['手动动态 Original']);
  await page.reload();
  await page.locator('#dock [data-go=messages]').waitFor();
  assert.equal(writes.length,2);
  await create();
  await page.locator('#calendarForm').waitFor({state:'detached'});
  assert.deepEqual(calendar(),['原日程 Original']);
  assert.equal(writes.length,3);
});
