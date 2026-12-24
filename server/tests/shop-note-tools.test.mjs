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
    if(requestInfo.isNavigationRequest())result.body=Buffer.from(result.body.toString().replace('async function save(avatarUpdate){',
      `globalThis.testPage={state,save,go,roleAppScopes,restoreAppToolBinding,appToolRequest,ensureAppToolClientId,
        read:()=>[...appToolGranted.keys()].sort(),
        grant:changeAppToolPermission,
        inspect:async (id,turnId)=>{
          const message={id:crypto.randomUUID(),role:id,author:'user',text:'想吃甜品，再帮我找一本笔记本',createdAt:Date.now(),turnId};
          state.messages.push(message);
          if(!await save())throw Error('Synthetic turn not saved');
          chatJobs.set(id,{message});
          await appToolRequest('/bridge/connections','POST',appToolBinding);
          const handlers=appToolHandlers(id,appToolBinding,()=>true,turnId);
          globalThis.testPage.receive=async event=>{
            const {connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision}=event;
            const value=await handlers.get(event.toolName)(event.arguments,AbortSignal.timeout(8000),event);
            await appToolRequest('/bridge/results','POST',{connectionId,operationId,turnId,attemptId,
              toolCallId,permissionRevision,result:{status:'success',value}});
          };
          return [...handlers.keys()];
        }};
        async function save(avatarUpdate){`));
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
    const begin=async()=>{
      turnId=randomUUID();
      await page.evaluate(async turnId=>{
        globalThis.testPage.go('chat','actor-a');
        await globalThis.testPage.restoreAppToolBinding('actor-a',true);
        await globalThis.testPage.inspect('actor-a',turnId);
      },turnId);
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
    await begin();
    const gift=(await run('read_shopping_orders')).rows[0];
    assert.equal(gift.title,'Travel pen × 1');
    assert.equal((await run('expedite_shopping_gift',{ref:gift.ref})).status,'ok');
    turn.close();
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
    assert.deepEqual(errors,[]);
  }catch(e){console.error(errors.slice(0,8));throw e}
});
