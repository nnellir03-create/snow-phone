import {probePhone} from '../../tests/phone-fixture.cjs';
import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
import {routeGateway} from './gateway-route.mjs';
import {chromium} from 'playwright';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {appReadContract} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {accountGateway} from '../dist/core/account-gateway.js';
import {randomUUID} from 'node:crypto';
import {request,Agent} from 'node:http';

test('outreach exposes only approved read contracts and validates their arguments',()=>{
  for(const name of ['get_calendar_events','get_upcoming_events','get_character_schedule','get_garden_status','get_garden_tasks']){
    const tool=appReadContract(name);
    assert.equal(tool.name,name);
    assert.equal(tool.validateArguments({role:'another'}),false);
    assert.equal(tool.validateArguments(name==='get_calendar_events'?{startDate:'2026-01-02',endDate:'2026-01-03'}:{}),true);
  }
  for(const name of ['read_notes','create_signed_note','read_daily_checkins','unknown']){
    assert.throws(()=>appReadContract(name),{code:'app_tool_permission_denied'});
  }
});

test('account tools persist per character, respect opt-outs and expose all app handlers without owner jobs',async t=>{
  // Observe the actual bridge attached to this account without contacting a model.
  const register=BrowserToolBridge.prototype.register;
  let turn;
  let turnId=randomUUID();
  t.mock.method(BrowserToolBridge.prototype,'register',function(owner,reference){
    const receipt=register.call(this,owner,reference);
    turn=this.begin(owner,receipt.connectionId,{turnId,attemptId:randomUUID()},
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
      `globalThis.testPage={state,save,go,roleAppScopes:probe.roleAppScopes,restoreAppToolBinding,appToolRequest:probe.appToolRequest,ensureAppToolClientId:probe.ensureAppToolClientId,
        read:()=>[...appToolGranted.keys()].sort(),
        grant:changeAppToolPermission,
        saveInvite:async id=>{
          const job=chatJobs.get(id),turnId=job.message.turnId;
          const game=await trailRequest({action:'offer',turnId,strategy:job.trailStrategy});
          state.messages.push({role:id,author:'char',text:'一起玩吧',createdAt:Date.now(),turnId,
            attemptId:crypto.randomUUID(),gameInvite:{id:game.id}});
          chatJobs.delete(id);
          if(!await save())throw Error('Synthetic reply not saved');
          render();
        },
        inspect:async (id,turnId)=>{
          const message={id:crypto.randomUUID(),role:id,author:'user',text:'明天要带图书证',createdAt:Date.now(),turnId};
          state.messages.push(message);
          if(!await save())throw Error('Synthetic turn not saved');
          chatJobs.set(id,{message,listening:{}});
          await probe.appToolRequest('/bridge/connections','POST',probe.appToolBinding);
          const handlers=appToolHandlers(id,probe.appToolBinding,()=>true,turnId);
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
      state.settings.behavior0=true; state.settings.behavior4=true;
      return {ok:await save(),owner:!!globalThis.SnowPhoneModelClient.ownerBudget,tools:!!globalThis.SnowPhoneModelClient.accountTools};
    });
    assert.deepEqual(init,{ok:true,owner:false,tools:true});
    await t.test('account gateway returns the committed memory space for each binding',async()=>{
      const states=await page.evaluate(async role=>{
        const client=globalThis.SnowPhoneModelClient;
        const ref=await client.memoryRequest('bind',{role,channel:globalThis.crypto.randomUUID(),order:1});
        const act=async operation=>{
          const result=await client.memoryRequest('action',{ref,operation});
          return operation.card?result:result.spaces;
        };
        await act({action:'spaceCreate',name:'East'});
        const {choices}=await act({action:'spaceCreate',name:'West'});
        const [east,west]=choices;
        const replies=[
          await act({action:'spaceBind',target:'follow',expected:'private',expectedActive:east.id}),
          await act({action:'spaceSelect',id:west.id,expectedActive:east.id}),
          await act({action:'spaceBind',target:east.id,expected:'follow'}),
          await act({action:'spaceSelect',id:east.id,expectedActive:west.id}),
          await act({action:'spaceBind',target:west.id,card:true,expected:east.id}),
          await act({action:'spaceBind',target:'private',expected:west.id})
        ];
        return replies.map(r=>[r.target===r.space?'fixed':r.target,r.choices.find(c=>c.id===r.space).name]);
      },'actor-a');
      assert.deepEqual(states,[['follow','East'],['follow','West'],['fixed','East'],['fixed','East'],['fixed','West'],['private','']]);
    });
    await t.test('authenticated memory management round trips and legacy failures leave the page usable',async()=>{
      const result=await page.evaluate(async()=>{
        const api=globalThis.SnowPhoneModelClient;
        const ref=await api.memoryRequest('bind',{role:'actor-a',channel:crypto.randomUUID(),order:1});
        const act=operation=>api.memoryRequest('action',{ref,operation});
        const shared=(await act({action:'spaceCreate',name:'Disposable'})).spaces.choices.find(x=>x.name==='Disposable');
        const {id,revision}=shared;
        const renamed=await act({action:'spaceRename',id,revision,name:'Renamed'});
        const retired=await act({action:'spaceRetire',id,revision:revision+1,confirm:true});
        const restore=await act({action:'spaceRestore',id,revision:revision+2,confirm:true});
        const rejected=[];
        for(const action of ['pin','anchor','forget']){
          try{await act({action,id:'missing',value:true})}catch{rejected.push(action)}
        }
        const progress=await act({action:'historyProgress'});
        const reviews=await act({action:'toolReviews'});
        const summary=await act({action:'view',summary:true});
        return [renamed.spaces.choices.find(c=>c.id===id).name,retired.spaces.retired.some(x=>x.id===id),
          restore.spaces.choices.some(x=>x.id===id),rejected,progress.groups,reviews.items,Object.hasOwn(summary.summary,'anchors')];
      });
      assert.deepEqual(result,['Renamed',true,true,['pin','anchor','forget'],[],[],false]);
      assert.deepEqual(errors,Array.from({length:3},()=>['/api/v1/business/memory/action',403]));
      errors.splice(0,3);
    });
    await t.test('account space works without an OB runtime',async()=>{
      const result=await page.evaluate(async()=>{
        const api=globalThis.SnowPhoneModelClient;
        const bind=role=>api.memoryRequest('bind',{role,channel:crypto.randomUUID(),order:1});
        const run=(ref,operation)=>api.memoryRequest('action',{ref,operation});
        const a=await bind('actor-a'),b=await bind('actor-b');
        await run(a,{action:'writeNote',request:crypto.randomUUID(),title:'Cedar',content:'Cedar garden',category:1,folder:'Books',tags:['green']});
        const summary=async ref=>(await run(ref,{action:'view',summary:true})).summary.count;
        return [await summary(a),await summary(b)];
      });
      assert.deepEqual(result,[1,0]);
      await page.evaluate(()=>globalThis.testPage.go('chat','actor-a'));
      await page.click('[data-menu=chatInsights]');
      await page.click('[data-mem=memory]');
      await page.locator('.account-glass .identity').waitFor();
      assert.doesNotMatch(await page.locator('.account-glass .identity').innerText(),/Ombre-Brain/);
      await page.click('[data-mem=library]');
      await page.click('[data-mem=glassDirectory]');
      await page.click('[data-mem=foldersView]');
      await page.fill('[data-fact=folderName]','Travel');
      await page.click('[data-mem=catFolderCreate]');
      await page.locator('[data-mem^="catFolderEdit:"]').filter({hasText:'Travel'}).waitFor();
      const back=()=>page.click('.page-heading [data-action=back]');
      await back();
      await page.click('[data-mem=glassDirectory]');
      await page.locator('[data-mem^="glassFolder:"]').filter({hasText:'Travel'}).waitFor();
      await page.click('[data-mem=glassClose]');
      await back();
      await page.click('[data-mem=ranking]');
      assert.equal(await page.inputValue('[data-ranking-weight=lexical]'),'10');
      assert.equal(await page.inputValue('[data-ranking-weight=semantic]'),'0');
      await page.selectOption('[data-mem-field=mode]','keyword',{timeout:5000});
      await page.click('[data-mem=rankTest]');
      await page.fill('[data-mem-preview]','Cedar');
      await page.click('[data-mem=rankPreview]');
      await page.locator('[data-ranking-counts]').waitFor({timeout:5000});
      assert.equal(await page.locator('[data-ranking-order]').count(),1);
      const debug=await page.locator('[data-space-debug]').innerText();
      assert.match(debug,/0\.02500/);
      assert.match(debug,/13\.000/);
      assert.match(debug,/cedar/i);
      await back();
      await page.click('[data-mem=resetWeights]');
      assert.equal(await page.inputValue('[data-mem-field=mode]'),'balanced');
      assert.equal(await page.inputValue('[data-ranking-weight=links]'),'0.4');
      await page.locator('[data-ranking-weight=lexical]').evaluate(input=>{
        input.value='1';
        input.dispatchEvent(new Event('input',{bubbles:true}));
      });
      await page.click('[data-mem=saveWeights]');
      await page.click('[data-mem=ranking]',{timeout:5000});
      assert.equal(await page.inputValue('[data-ranking-weight=lexical]'),'1');
      await page.click('[data-mem=rankTest]');
      await page.fill('[data-mem-preview]','garden');
      await page.click('[data-mem=rankPreview]');
      const saved=await page.locator('[data-space-debug]').innerText({timeout:5000});
      assert.match(saved,/0\.02500/);
      assert.match(saved,/0 \/ 1 \/ 1/);
    });
    const open=async id=>page.evaluate(async id=>{
      globalThis.testPage.go('profile',id);
      await globalThis.testPage.restoreAppToolBinding(id,true);
      return globalThis.testPage.read();
    },id);
    const defaults=['character.schedule.read','garden.read'];
    assert.deepEqual(await open('actor-a'),defaults);
    const set=async (permission,enabled)=>page.evaluate(async({permission,enabled})=>{
      const input=globalThis.document.querySelector('[data-app-permission="'+permission+'"]');
      input.checked=enabled;
      await globalThis.testPage.grant(input);
      return input.checked;
    },{permission,enabled});
    await page.locator('details:has([data-app-batch]) > summary').click();
    await page.locator('[data-app-batch]').click();
    await page.locator('.select-float-option').filter({hasText:/摘星径|Star Trail/}).click();
    await page.waitForFunction(()=>globalThis.testPage.read().includes('game.play')&&globalThis.testPage.read().includes('book.annotate'));
    assert.deepEqual(await page.evaluate(()=>globalThis.testPage.read()),['book.annotate','character.schedule.read','game.play','garden.read']);
    const scopes=await page.evaluate(()=>globalThis.testPage.roleAppScopes().map(row=>row[0]));
    assert.ok(scopes.includes('habits.read'));
    for(const scope of scopes)if(![...defaults,'game.play','book.annotate'].includes(scope))assert.equal(await set(scope,true),true,scope);
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    assert.deepEqual(await open('actor-b'),defaults);
    assert.deepEqual(await open('actor-a'),scopes.sort());
    const begin=()=>page.evaluate(async turnId=>{
      globalThis.testPage.go('chat','actor-a');
      await globalThis.testPage.restoreAppToolBinding('actor-a',true);
      return globalThis.testPage.inspect('actor-a',turnId);
    },turnId);
    const handlers=await begin();
    const offered=turn.beforeRound();
    const restored=['place_shopping_order','place_takeout_order','read_daily_checkins','publish_character_moment','draft_user_moment','draft_user_reply','change_chat_theme','create_calendar_event','create_signed_note','append_shared_note','read_relationship_date','read_shared_reading_position','read_visible_moments','read_character_diary','read_notes','invite_star_trail','search_shared_music'];
    for(const name of restored){
      assert.ok(handlers.includes(name),'missing handler for '+name);
      assert.ok(offered.includes(name),'missing bridge tool '+name);
    }
    for(const retired of ['tend_shared_plant','manage_shared_garden'])assert.ok(!handlers.includes(retired));
    assert.equal(new Set(offered).size,29);
    const resolve=async(name,args)=>{
      try{
        const [result]=await turn.resolve([{name,callId:randomUUID(),arguments:args}]);
        return result.value;
      }finally{turn.close()}
    };
    const next=async(name,args)=>{
      turnId=randomUUID();
      await begin();
      return resolve(name,args);
    };
    const signed={title:'Tomorrow',text:'Bring the library card.'};
    assert.equal((await resolve('create_signed_note',signed)).noteId,turnId);
    const transfer=await next('give_user_simulated_money',{cents:200});
    assert.equal(transfer.status,'ok');
    const order=await next('place_takeout_order',{dish:'soy-milk'});
    assert.equal(order.status,'ok');
    const post='Private synthetic draft';
    let requested=false;
    await oncePhoneDialog(page,async dialog=>{requested=dialog.message().includes(post);await dialog.dismiss()});
    await assert.rejects(next('draft_user_moment',{text:post}),/tool_cancelled/);
    assert.equal(requested,true);
    assert.equal((await next('invite_star_trail',{strategy:'careful'})).status,'ready');
    await page.evaluate(()=>globalThis.testPage.saveInvite('actor-a'));
    await page.locator('[data-trail-accept]').click();
    await page.locator('[data-trail-status="playing"]').waitFor();
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    const notes=await page.evaluate(()=>globalThis.testPage.state.notes);
    assert.equal(notes.length,1);
    assert.equal(notes[0].body,signed.text);
    assert.equal(notes[0].authorRole,'actor-a');
    const persisted=await page.evaluate(({post,orderId})=>({
      posts:globalThis.testPage.state.posts?.filter(p=>p.text===post).length??0,
      transfer:globalThis.testPage.state.wallet?.ledger.filter(r=>r.kind==='transfer').map(r=>r.cents),
      payment:globalThis.testPage.state.deliveryOrders?.[orderId]?.payment
    }),{post,orderId:order.orderId});
    assert.deepEqual(persisted,{posts:0,transfer:[200],payment:'character'});
    await open('actor-a');
    assert.equal(await set('character.schedule.read',false),false);
    assert.equal(await set('notes.read',false),false);
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    assert.deepEqual(await open('actor-a'),scopes.filter(key=>!['character.schedule.read','notes.read'].includes(key)));
    assert.deepEqual(await open('actor-b'),defaults);
    await page.evaluate(()=>globalThis.testPage.appToolRequest('/enabled','PUT',{enabled:false}));
    assert.deepEqual(await open('actor-a'),[]);
    assert.deepEqual(await open('actor-b'),[]);
    assert.deepEqual(errors,[]);
  }catch(e){console.error(errors.slice(0,8));throw e}
});
