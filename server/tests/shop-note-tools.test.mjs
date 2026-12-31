import {probePhone} from '../../tests/phone-fixture.cjs';
import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
import {routeGateway} from './gateway-route.mjs';
import {chromium} from 'playwright';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {openPackages} from '../dist/core/app-mcp.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {accountGateway} from '../dist/core/account-gateway.js';
import {randomUUID} from 'node:crypto';
import {request,Agent} from 'node:http';

test('shop and note tools use strict schemas, live role grants and unforgeable selections',async()=>{
  const {shopNoteTools}=await import('../dist/core/shop-note-tools.js');
  assert.equal(new Set(shopNoteTools.map(t=>t.name)).size,11);
  for(const t of shopNoteTools){
    assert.equal(t.input.safeParse({role:'someone'}).success,false);
    assert.equal(t.output.safeParse({status:'ok',address:'private'}).success,false);
    assert.equal(t.input.safeParse({ref:randomUUID(),price:1}).success,false);
    assert.equal(t.permission,({meals:'takeout.order',presents:'shopping.order',notes:'notes.read'})[t.pack]);
  }
});
test('MCP role catalog, orders and signed note edits persist in the isolated account',async t=>{
  // Observe the actual bridge attached to this account without contacting a model.
  const register=BrowserToolBridge.prototype.register;
  let turn;
  let turnId=randomUUID();
  t.mock.method(BrowserToolBridge.prototype,'register',function(owner,reference){
    const receipt=register.call(this,owner,reference);
    turn=this.begin(owner,receipt.connectionId,{mcp:true,turnId,attemptId:randomUUID()},
      new AbortController().signal,async(event,value)=>{
        assert.equal(event,'tool_request');
        await page.evaluate(packet=>globalThis.testPage.receive(packet),value);
      });
    return receipt;
  });
  const root=mkdtempSync(join(tmpdir(),'sp-ui-')),origin='https://phone.example';
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const codes={};
  const gateway=await accountGateway({root,deliver:async(_,purpose,value)=>{codes[purpose]=value},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:r=>r.headers.host==='phone.example'}});
  await gateway.listen({path:socketPath});

  const browser=await chromium.launch();
  let disposeRoute;
  t.after(async()=>{await disposeRoute?.();await browser.close();pool.destroy();await gateway.close();rmSync(root,{recursive:true,force:true})});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,locale:'zh-CN'});
  const pool=new Agent({keepAlive:true,maxSockets:3});
  const errors=[];
  disposeRoute=await routeGateway(context,async route=>{
    const requestInfo=route.request(),url=new URL(requestInfo.url());
    if(url.origin!==origin)return route.abort();
    const headers=await requestInfo.allHeaders();
    // Playwright interception runs before Chromium appends Fetch Metadata.
    // Model the same-origin settings fetch only on the synthetic transport.
    if(url.pathname==='/api/v1/b2/settings-session'&&headers.origin===origin&&requestInfo.resourceType()==='fetch'){
      headers['sec-fetch-mode']='same-origin';
      headers['sec-fetch-site']='same-origin';
      headers['sec-fetch-dest']='empty';
    }
    delete headers['accept-encoding'];
    const result=await new Promise((resolve,reject)=>{
      const req=request({method:requestInfo.method(),socketPath,path:url.pathname+url.search,agent:pool,
        headers:{...headers,host:url.host}},res=>{
        const parts=[];res.on('data',p=>parts.push(p));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);req.end(requestInfo.postDataBuffer());
    });
    if(result.status>=400&&result.status!==401)errors.push([url.pathname,result.status]);
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(requestInfo.isNavigationRequest())result.body=Buffer.from(probePhone(result.body.toString(),
      `globalThis.testPage={state,save,go,roleAccount,roleAppScopes:probe.roleAppScopes,restoreAppToolBinding,appToolRequest:probe.appToolRequest,ensureAppToolClientId:probe.ensureAppToolClientId,
        read:()=>[...appToolGranted.keys()].sort(),
        grant:changeAppToolPermission,
        inspect:async (id,turnId,text='想吃甜品，再帮我找一本笔记本')=>{
          const message={id:crypto.randomUUID(),role:id,author:'user',text,createdAt:Date.now(),turnId};
          state.messages.push(message);
          if(!await save())throw Error('Synthetic turn not saved');
          chatJobs.set(id,{message,attempted:new Set(),notices:[]});
          if(probe.appToolBinding?.roleRef!==id)throw Error('Missing active role binding before connection');
          await probe.appToolRequest('/bridge/connections','POST',probe.appToolBinding);
          const handlers=appToolHandlers(id,probe.appToolBinding,()=>!document.hidden,turnId,undefined,undefined,()=>true);
          prepareTurnHandlers(handlers,chatJobs.get(id),true);
          globalThis.testPage.catalog=()=>characterCatalog(handlers,id);
          globalThis.testPage.background=[...handlers].filter(([,fn])=>fn.backgroundAppTool).map(([name])=>name);
          globalThis.testPage.receive=async event=>{
            const {connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision}=event;
            const value=await handlers.get(event.toolName)(event.arguments,AbortSignal.timeout(8000),event);
            await probe.appToolRequest('/bridge/results','POST',{connectionId,operationId,turnId,attemptId,
              toolCallId,permissionRevision,result:{status:'success',value}});
          };
          return [...handlers.keys()];
        }};
        `));
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message.slice(0,90)));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const field=(name,value)=>page.locator('input[name='+name+']').fill(value);
  const form=()=>page.locator('button[type=submit]').click();
  const username='synthetic',password='短';
  try{
    await page.goto(origin);
    await click('注册账号');
    await field('username',username);
    await field('email','sample@example.org');
    await click('获取验证码');
    await page.locator('output').getByText(/10 分钟/).waitFor();
    assert.ok(await page.locator('section + output').isVisible());
    await field('code',codes.register);await field('password',password);await form();
    await page.getByText('操作成功，请登录。').waitFor();
    await field('username',username);await field('password',password);await form();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await page.waitForLoadState('networkidle');
    const init=await page.evaluate(async()=>{
      const {state,save}=globalThis.testPage;
      state.roles.push(...['actor-a','actor-b'].map(id=>({id,name:id,permissions:{}})));
      state.settings.behavior4=true;
      // Persist the synthetic user's opening ledger so reload compares an actual saved wallet.
      state.wallet=structuredClone(state.wallet);
      state.generatedDeliveryShops=[{name:'TestCafe',category:'Pastry',fee:2,minutes:4,menu:[['Scone','Fresh',8]]}];
      state.shopping={cart:[],orders:[],recommendations:{
        'actor-a':[{id:'a-pick',title:'Travel pen',description:'Blue',category:'Stationery',cents:500}],
        'actor-b':[{id:'b-pick',title:'Other pen',description:'Private',category:'Stationery',cents:600}]
      }};
      return {ok:await save(),owner:!!globalThis.SnowPhoneModelClient.ownerBudget,tools:!!globalThis.SnowPhoneModelClient.accountTools};
    });
    assert.deepEqual(init,{ok:true,owner:false,tools:true});
    const open=async id=>page.evaluate(async id=>{
      globalThis.testPage.go('profile',id);
      await globalThis.testPage.restoreAppToolBinding(id,true);
      return globalThis.testPage.read();
    },id);
    await open('actor-a');
    await page.evaluate(async()=>{
      for(const key of ['shopping.order','takeout.order','notes.read']){
        const input=globalThis.document.querySelector('[data-app-permission="'+key+'"]');
        input.checked=true;
        await globalThis.testPage.grant(input);
      }
    });
    let session;
    const run=async(name,args={})=>{
      const tools=session.offer(turn.beforeRound());
      assert.ok(tools.some(tool=>tool.name===name&&tool.validateArguments(args)),name);
      return (await session.run([{name,callId:randomUUID(),arguments:args}],turn.signal))[0].value;
    };
    const begin=async text=>{
      turnId=randomUUID();
      await page.evaluate(async ({turnId,text})=>{
        await globalThis.testPage.go('chat','actor-a');
        await globalThis.testPage.restoreAppToolBinding('actor-a',true);
        await globalThis.testPage.inspect('actor-a',turnId,text);
      },{turnId,text});
      session=openPackages(turn.definitions,new Set(),turn.resolve);
      assert.equal(session.offer().some(item=>item.name==='browse_shopping'),false);
      await run('use_package',{packages:['meals','presents','notes']});
    };
    const approve=()=>oncePhoneDialog(page,dialog=>dialog.accept());
    await begin();
    assert.ok(turn.beforeRound().includes('browse_takeout'));
    const catalog=await run('browse_takeout');
    assert.equal(catalog.total,37);
    const coffee=await run('browse_takeout',{query:'燕麦拿铁'});
    assert.equal(coffee.rows[0].shop,'雾岛咖啡');
    assert.equal(coffee.rows[0].cents,2400+coffee.rows[0].deliveryCents+coffee.rows[0].packingCents);
    const food=await run('browse_takeout',{query:'Scone'});
    assert.equal(food.rows[0].cents,1200);
    assert.equal((await run('send_takeout_gift',{ref:food.rows[0].ref})).status,'ok');
    turn.close();
    await begin();
    assert.equal((await run('read_takeout_orders')).rows[0].title,'Scone × 1');
    await assert.rejects(run('send_takeout_gift',{ref:coffee.rows[0].ref}),/tool_permission_denied/);
    turn.close();
    await begin();
    const picks=await run('browse_shopping',{query:'pen'});
    assert.deepEqual(picks.rows.map(row=>row.title),['Travel pen']);
    assert.equal((await run('send_shopping_gift',{ref:picks.rows[0].ref})).status,'ok');
    turn.close();
    const showCards=async()=>page.evaluate(()=>globalThis.testPage.go('chat','actor-a'));
    const showOrders=async()=>{
      await page.evaluate(()=>globalThis.testPage.go('购物'));
      await page.locator('.shop-tabs [data-shop="orders"]').click();
    };
    const checkGiftCard=async card=>{
      assert.equal(await card.innerText(),'Travel pen');
      assert.equal(await card.locator('img,svg').count(),1);
      assert.equal(await card.locator('small,button,a,time').count(),0);
      assert.doesNotMatch(await card.innerText(),/模拟|simulated|配送中|已送达|5\.00/i);
    };
    await showCards();
    const card=page.locator('.shop-chat-card').filter({hasText:'Travel pen'});
    await card.first().waitFor();
    assert.equal(await card.count(),1);
    await checkGiftCard(card);
    await showOrders();
    const detail=page.locator('[data-shop-order]').filter({hasText:'Travel pen'});
    await detail.waitFor();
    assert.equal(await detail.locator('[data-shop-stage]').count(),1);
    assert.equal(await detail.locator('[data-shop-stage]').innerText(),'Preparing items');
    assert.match(await detail.locator('[data-shop-delivery-time]').innerText(),/Expected /);
    assert.match(await detail.innerText(),/5\.00/);
    assert.match(await detail.innerText(),/In-app gift\. No real payment or shipment\./);
    await detail.locator('summary').click();
    assert.equal(await detail.locator('details').evaluate(d=>d.open),true);
    assert.equal(await detail.locator('[data-shop="expedite"]').count(),1);
    await begin();
    const gift=(await run('read_shopping_orders')).rows[0];
    assert.equal(gift.title,'Travel pen × 1');
    assert.equal((await run('expedite_shopping_gift',{ref:gift.ref})).status,'ok');
    turn.close();
    await showCards();
    await checkGiftCard(card.last());
    await showOrders();
    assert.equal(await detail.locator('[data-shop-stage]').innerText(),'Delivered');
    await begin();
    const mug=await run('place_shopping_order',{product:'mug'});
    assert.equal(mug.status,'ok');
    turn.close();
    await showCards();
    assert.equal(await page.locator('[data-item-card="'+mug.orderId+'"]').count(),1);
    await showOrders();
    const mugDetail=page.locator('[data-shop-order="'+mug.orderId+'"]');
    await mugDetail.locator('[data-shop="expedite"]').click();
    await mugDetail.locator('[data-shop="expedite"]').waitFor({state:'detached'});
    await begin();
    await run('create_signed_note',{title:'Tomorrow',text:'Library card'});
    turn.close();
    await begin();
    await approve();
    const result=await run('search_signed_notes',{query:'Library'});
    assert.equal(result.rows.length,1);
    await approve();
    await run('edit_signed_note',{ref:result.rows[0].ref,text:'Bring a pen'});
    turn.close();
    await begin();
    await approve();
    const changed=await run('search_signed_notes',{query:'pen'});
    await approve();
    await run('set_signed_note_star',{ref:changed.rows[0].ref,starred:true});
    turn.close();
    const request=async role=>page.evaluate(async role=>{
      const {state,save}=globalThis.testPage;
      const id=crypto.randomUUID(),createdAt=Date.now();
      state.deliveryOrders[id]={id,shop:'Sample',items:[{name:'Tea',quantity:1,price:3}],total:5,
        packing:2,fee:0,minutes:3,createdAt,roleId:role,recipient:role,status:'pending',payment:'proxy'};
      state.messages.push({id:crypto.randomUUID(),role,deliveryOrderId:id,text:'Tea',author:'user',createdAt});
      if(!await save())throw Error('Synthetic order not saved');
      return id;
    },role);
    const other=await request('actor-b');
    const mine=await request('actor-a');
    await begin();
    const requests=await run('read_takeout_orders',{query:'pending'});
    assert.equal(requests.total,1);
    const reply=await run('respond_takeout_proxy',{ref:requests.rows[0].ref,decision:'accept'});
    assert.equal(reply.status,'ok');
    turn.close();
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    assert.deepEqual(await page.evaluate(ids=>ids.map(id=>globalThis.testPage.state.deliveryOrders[id].status),
      [mine,other]),['delivering','pending']);
    const persisted=await page.evaluate(()=>{
      const {notes,shopping,deliveryOrders}=globalThis.testPage.state;
      return [notes[0].body,notes[0].starred,notes[0].authorRole,shopping.orders[0].payment,
        !!shopping.orders[0].notifiedAt,Object.values(deliveryOrders)[0].payment];
    });
    assert.deepEqual(persisted,['Bring a pen',true,'actor-a','character',true,'character']);
    assert.equal(await page.evaluate(()=>Object.prototype.propertyIsEnumerable.call(globalThis.testPage.state,'wallet')),true);
    const walletBefore=await page.evaluate(()=>JSON.stringify(globalThis.testPage.state.wallet));
    await begin();
    await page.evaluate(()=>{
      const {background}=globalThis.testPage;
      if(!background.includes('send_shopping_gift')||!background.includes('send_takeout_gift')||
         background.includes('edit_signed_note'))throw Error('Incorrect background policy');
      Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:true});
      globalThis.testPage.go('购物');
    });
    const instant=await run('send_shopping_gift',{productName:'Travel pen',deliverNow:true});
    assert.equal(instant.status,'ok');
    assert.equal(instant.delivered,true);
    turn.close();
    await page.evaluate(()=>{delete globalThis.document.hidden;});
    await showCards();
    const instantCard=page.locator('.shop-chat-card[data-item-card="'+instant.orderId+'"]');
    assert.equal(await instantCard.count(),1);
    await checkGiftCard(instantCard);
    await showOrders();
    const delivered=page.locator('[data-shop-order="'+instant.orderId+'"] [data-shop-stage]');
    assert.equal(await delivered.count(),1);
    assert.equal(await delivered.innerText(),'Delivered');
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    await showCards();
    await instantCard.waitFor();
    await checkGiftCard(instantCard);
    await showOrders();
    assert.equal(await delivered.innerText(),'Delivered');
    await showCards();
    assert.equal(await page.evaluate(id=>globalThis.testPage.state.messages.find(m=>m.shopOrderId===id).text,instant.orderId),
      '送给你的礼物 · Travel pen');
    assert.equal(await instantCard.count(),1);
    assert.deepEqual(await page.evaluate(id=>{
      const {shopping,messages,wallet}=globalThis.testPage.state;
      const orders=shopping.orders.filter(o=>o.id===id);
      return [orders.length,orders[0].roleFunds.delta,orders[0].arrivesAt===orders[0].createdAt,
        !!orders[0].notifiedAt,messages.filter(m=>m.shopOrderId===id&&m.author==='char').length,JSON.stringify(wallet)];
    },instant.orderId),[1,-500,true,true,1,walletBefore]);
    // Each catalog snapshot uses the active turn and live bridge. It must select an item
    // beyond the default page without creating any order or consuming a different role's picks.
    const balances=()=>page.evaluate(()=>{
      const {state,roleAccount}=globalThis.testPage;
      return {user:JSON.stringify(state.wallet),actor:roleAccount('actor-a').balance,
        orders:state.shopping.orders.length+Object.keys(state.deliveryOrders).length};
    });
    for(const [domain,title,cents] of [['takeout','Scone',1200],['shopping','桌面玻璃花瓶',3290]]){
      await begin(domain==='takeout'?'帮我点一份 TestCafe 的 Scone 外卖':'送我一个桌面玻璃花瓶');
      try{
        await page.evaluate(()=>{
          globalThis.testPage.go('购物');
          Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:true});
        });
        const before=await balances();
        const quotedBalance=()=>page.evaluate(()=>globalThis.testPage.catalog().characterBalanceCents);
        assert.equal(await quotedBalance(),before.actor);
        assert.notEqual(before.actor,await page.evaluate(()=>globalThis.testPage.roleAccount('actor-b').balance));
        const lookup={name:'browse_'+domain,arguments:{},callId:'snapshot:0'};
        const [catalog]=await turn.resolve([lookup]);
        assert.equal(catalog.value.status,'ok');
        assert.equal(catalog.value.rows[0].title,title);
        assert.equal(catalog.value.rows[0].cents,cents);
        assert.doesNotMatch(JSON.stringify(catalog.value),/Other pen|Private/);
        if(domain==='shopping'){
          const titles=catalog.value.rows.map(row=>row.title);
          let offset=catalog.value.nextOffset;
          assert.ok(offset>0);
          while(offset!==undefined){
            assert.equal(offset,titles.length);
            const next=await run('browse_shopping',{offset});
            assert.ok(next.rows.length>0);
            titles.push(...next.rows.map(row=>row.title));
            offset=next.nextOffset;
          }
          assert.equal(titles.length,catalog.value.total);
          assert.equal(new Set(titles).size,titles.length,'The next page must not repeat the prioritized item');
          assert.ok(titles.includes('Travel pen'));
          assert.ok(!titles.includes('Other pen'));
        }
        assert.deepEqual(await balances(),before);
        const order={name:'send_'+domain+'_gift',arguments:{ref:catalog.value.rows[0].ref},callId:'0:0'};
        const [gift]=await turn.resolve([order]);
        assert.equal(gift.value.status,'ok');
        assert.equal(gift.value.title,title);
        assert.equal(gift.value.cents,cents);
        assert.equal(await quotedBalance(),before.actor-cents);
        await assert.rejects(turn.resolve([order]),{code:'duplicate_or_unknown_tool_call'});
        assert.deepEqual(await balances(),{user:before.user,actor:before.actor-cents,orders:before.orders+1});
        assert.equal(await page.evaluate(id=>globalThis.testPage.state.messages.filter(m=>
          m.role==='actor-a'&&m.author==='char'&&(m.shopOrderId===id||m.deliveryOrderId===id)).length,gift.value.orderId),1);
      }finally{
        turn.close();
        await page.evaluate(()=>{delete globalThis.document.hidden;});
      }
    }
    await begin('帮我查一下 Travel pen 的购物订单');
    try{
      const before=await balances();
      const [{value:first}]=await turn.resolve([{name:'read_shopping_orders',arguments:{},callId:'snapshot:0'}]);
      assert.equal(first.total,4);
      assert.equal(first.rows[0].title,'Travel pen × 1');
      assert.equal(first.nextOffset,3);
      const next=await run('read_shopping_orders',{offset:first.nextOffset});
      assert.deepEqual([...first.rows,...next.rows].map(item=>item.title),
        ['Travel pen × 1','Travel pen × 1','桌面玻璃花瓶 × 1','燕麦色保温杯 × 1']);
      assert.deepEqual(await balances(),before);
    }finally{turn.close();}
    assert.deepEqual(errors,[]);
  }catch(e){console.error(errors.slice(0,8));throw e}
});
