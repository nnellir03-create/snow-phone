import {probePhone} from '../../tests/phone-fixture.cjs';
import {routeGateway} from './gateway-route.mjs';
import {chromium} from 'playwright';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {accountGateway} from '../dist/core/account-gateway.js';
import {randomUUID} from 'node:crypto';
import {request,Agent} from 'node:http';

import Fastify from 'fastify';
import {MemoryService} from '../dist/memory/service.js';
import {AmberService} from '../dist/business/amber.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';

// Use the real mobile account gateway. Only model transport is local to this test.
async function fixture(t){
  let service;
  const bindings=new Map(),bind=MemoryService.prototype.bind;
  t.mock.method(MemoryService.prototype,'bind',function(owner,...args){
    const ref=bind.call(this,owner,...args);
    bindings.set(ref.binding,{owner,memory:this});
    return ref;
  });
  const execute=AmberService.prototype.execute;
  t.mock.method(AmberService.prototype,'execute',function(input){
    service=this;
    return execute.call(this,input);
  });
  const models=new ConfigRepository(':memory:');
  const base='https://synthetic.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'mock-only',label:'Fixture',model:'mock',protocol:'openai-compatible',parameters:{}},1),2);
  const model=Fastify();
  let choice,gate;
  const pause=()=>{
    gate=Promise.withResolvers();
    return ()=>{gate.resolve();gate=undefined;};
  };
  const calls=[],deliveries=[],prompts=[];
  const transport=async(_,req)=>{
    req.beforeSend?.();
    calls.push(choice);
    prompts.push(JSON.parse(req.body).messages);
    if(gate)await gate.promise;
    const content=JSON.stringify({reply:'合成回应 '+calls.length,amberAction:choice});
    const chunk={choices:[{delta:{content},finish_reason:'stop'}]};
    return new Response('data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  };
  registerPrivateChat(model,{authorize:()=> 'synthetic'},models,transport,{},undefined,{privateOwner:false},
    Object.fromEntries(['bindScene','prepare','current','recall'].map(method=>[method,(_owner,ref,...args)=>{
      const {owner,memory}=bindings.get(ref.binding);
      return memory[method](owner,ref,...args);
    }])),...Array(16).fill(undefined),{
      snapshot:(...args)=>service.snapshot(...args),
      gameSnapshot:(...args)=>service.gameSnapshot(...args),
    },()=>true,undefined,{
      chatContext:(...args)=>service.repo.conversations.chatContext(...args),
      chatSourceCurrent:(...args)=>service.repo.conversations.chatSourceCurrent(...args)
    });
  t.after(async()=>{await model.close();models.close();});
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
    if(url.pathname==='/api/v1/b2/private-chat'){
      const reply=await model.inject({url:url.pathname,method:'POST',payload:requestInfo.postDataJSON()});
      if(reply.statusCode>=400)errors.push([url.pathname,reply.statusCode,reply.body.slice(-150)]);
      return route.fulfill({status:reply.statusCode,contentType:'text/event-stream',body:reply.body});
    }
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
    if(url.pathname==='/api/v1/business/amber'&&requestInfo.postDataJSON()?.action?.type==='serve'){
      deliveries.push(requestInfo.postDataJSON().operationId);
      if(deliveries.length===1)return route.abort('connectionreset');
    }
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(requestInfo.isNavigationRequest())result.body=Buffer.from(probePhone(result.body.toString(),
      'globalThis.testPage={state,save,go,pending,get barPending(){return barPending}};'));
    await route.fulfill(result);
  });
  const page=await context.newPage();
  const pageTimeout=12000;
  page.setDefaultTimeout(pageTimeout);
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
    await page.reload();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});

    await page.waitForFunction(()=>!!globalThis.testPage);
    const read=role=>service.execute({role,action:{type:'read'}});
    const finishGame=async(role,n)=>{
      const replies=()=>read(role).events.filter(e=>e.type==='reply'&&e.text==='合成回应 '+n);
      await t.waitFor(()=>assert.ok(replies().length>0,'game reply '+n+' has not arrived'),{timeout:pageTimeout});
      await page.waitForFunction(()=>!globalThis.testPage.barPending.size);
      assert.equal(replies().length,1,'one reply in the game journal per model turn');
    };
    const proactive=role=>service.snapshot(role,randomUUID(),'proactive')?.invite();
    return {page,errors,calls,pause,deliveries,prompts,read,finishGame,proactive,decide:value=>{choice=value;}};
  }catch(e){console.error(errors.slice(0,8));throw e;}
}

test('Amber in the account phone isolates chat, settles once and shares only a read-only recap',async t=>{
  const {page,errors,calls,pause,deliveries,decide,read,finishGame,prompts}=await fixture(t);
  const role='amber-synthetic';
  const go=(target)=>page.evaluate(([name,id])=>globalThis.testPage.go(name,id),[target,role]);
  const press=key=>page.locator('[data-amber="'+key+'"]').first().click();
  const to=key=>page.locator('button[data-page="'+key+'"][data-amber]').first().click();
  const waitReply=async n=>page.waitForFunction(expected=>globalThis.testPage.state.messages.some(m=>
    m.text==='合成回应 '+expected)&&!globalThis.testPage.pending.size,n);
  const privateRows=()=>page.evaluate(id=>globalThis.testPage.state.messages.filter(m=>m.role===id),role);
  const reopen=async()=>{
    await go('home');await go('游戏大厅');await to('roles');
    await page.locator('[data-amber=choose][data-role="'+role+'"]').click();
    await page.locator('[data-amber-chat]').waitFor();
  };
  const checkRecap=async()=>{
    await page.locator('#amber-game').getByText(/当晚回顾/).first().waitFor();
    assert.equal(await page.locator('[data-amber-chat]').count(),0);
    const journal=await page.locator('.a-journal').innerText();
    assert.match(journal,/吧台内的消息/);
    assert.match(journal,/喝下/);
    for(const n of [1,3,4,5])assert.ok(journal.includes('合成回应 '+n));
    assert.doesNotMatch(journal,/开局前的消息|微信里继续聊|合成回应 2/);
  };
  try{
    assert.equal(await page.evaluate(async id=>{
      const {state,save}=globalThis.testPage;
      state.roles.push({id,name:'合成角色',permissions:{}});
      state.messages.push({id:crypto.randomUUID(),author:'user',role:id,text:'开局前的消息',createdAt:Date.now()-1000});
      return save();
    },role),true);
    await go('游戏大厅');
    const hall=page.locator('#amber-game header');
    assert.match(await hall.locator('.a-page-name').innerText(),/^(游戏|Games)$/);
    assert.equal(await hall.locator('button').count(),1);
    assert.equal(await hall.locator('button').innerText(),'');
    assert.match(await hall.locator('button').getAttribute('aria-label'),/^(返回|Back)$/);
    const colors=await hall.evaluate(el=>{
      const root=el.ownerDocument.documentElement;
      const original=root.dataset.appearance;
      const values=['light','dark'].map(theme=>{
        root.dataset.appearance=theme;
        return globalThis.getComputedStyle(el.querySelector('button')).color;
      });
      root.dataset.appearance=original;
      return values;
    });
    assert.notEqual(colors[0],colors[1],'the back arrow follows the phone theme');
    for(const width of [320,736]){
      await page.setViewportSize({width,height:844});
      const ratio=await page.locator('.game-banner.amber').evaluate(el=>el.offsetWidth/el.offsetHeight);
      assert.ok(ratio>2.1&&ratio<2.5,String(ratio));
      assert.equal(await page.locator('.game-banner').count(),1);
    }
    await page.setViewportSize({width:390,height:844});
    await to('roles');
    await page.locator('[data-amber="choose"][data-role="'+role+'"]').click();
    await page.locator('[data-amber-chat]').waitFor();
    assert.ok(!(await page.locator('#amber-game').innerText()).includes('开局前的消息'));
    assert.deepEqual(await page.evaluate(id=>globalThis.testPage.state.messages.filter(m=>m.role===id).map(m=>m.text),role),
      ['开局前的消息'],'opening a game must not append a private-chat card');
    await page.locator('[data-amber-text]').fill('吧台内的消息');
    await page.locator('[data-amber-chat] button').click();
    await finishGame(role,1);
    const first=read(role).active;
    assert.deepEqual(first.events.map(e=>e.type),['start','say','reply']);
    assert.equal(first.events[2].source,first.events[1].id);
    await page.locator('.flow .talk.player').getByText('吧台内的消息').waitFor();
    await page.locator('.flow .talk:not(.player)').getByText('合成回应 1').waitFor();
    assert.doesNotMatch(JSON.stringify(prompts[0]),/开局前的消息/);
    // Enter the same person's ordinary chat from the desktop, not a game shortcut.
    await go('home');
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-go=chat][data-role="'+role+'"]').click();
    await page.locator('#thread').getByText('开局前的消息').waitFor();
    assert.deepEqual((await privateRows()).map(m=>m.text),['开局前的消息']);
    assert.doesNotMatch(await page.locator('#thread').innerText(),/吧台内的消息|合成回应 1/);
    await page.locator('#chatForm textarea[name=message]').fill('微信里继续聊');
    await page.locator('#chatForm').evaluate(form=>form.requestSubmit());
    await waitReply(2);
    assert.match(JSON.stringify(prompts[1]),/微信里继续聊/);
    assert.doesNotMatch(JSON.stringify(prompts[1]),/吧台内的消息|合成回应 1/);
    const ordinary=['开局前的消息','微信里继续聊','合成回应 2'];
    assert.deepEqual((await privateRows()).map(m=>m.text),ordinary);
    await reopen();
    assert.equal(read(role).active.id,first.id);
    assert.match(await page.locator('.flow').innerText(),/吧台内的消息/);
    assert.doesNotMatch(await page.locator('.flow').innerText(),/微信里继续聊|合成回应 2/);
    const release=pause();
    decide('drink');
    await to('menu');await press('detail');await press('order');
    await to('private');
    try{
      assert.deepEqual(await page.evaluate(()=>[globalThis.testPage.barPending.size,globalThis.testPage.pending.size]),[1,0]);
      assert.equal(await page.locator('#thread .amber-message').count(),0);
    }
    finally{release();}
    await finishGame(role,3);
    assert.equal(deliveries.length,2);
    assert.equal(deliveries[0],deliveries[1]);
    assert.deepEqual((await privateRows()).map(m=>m.text),ordinary);
    assert.equal(await page.locator('#thread .amber-message').count(),0);
    assert.doesNotMatch(JSON.stringify(prompts[2]),/微信里继续聊|合成回应 2/);
    await reopen();
    await page.locator('.flow').getByText(/喝下/).waitFor();
    assert.equal(read(role).events.filter(e=>e.type==='drink').length,1);
    decide('react');
    const finishDice=pause();
    await to('games');await page.locator('[data-gm="dice"]').click();await press('gmPlay');
    try{
      // The static header already has a back button while the roll is saving.
      // Wait for the committed result before testing the separate model-response queue.
      await page.locator('.gm-duo').waitFor();
      await page.waitForFunction(()=>globalThis.testPage.barPending.size===1);
      await to('bar');
      await to('flight');
      assert.equal(await page.locator('[data-amber=gmNew]').isEnabled(),true,'queue the next game while the character replies');
      await press('gmNew');
    }finally{finishDice();}
    await finishGame(role,4);
    await press('gmOpen');
    await finishGame(role,5);
    assert.deepEqual((await privateRows()).map(m=>m.text),ordinary);
    await to('bar');await to('close');await press('closeBar');
    await checkRecap();
    const closed=read(role).history.find(h=>h.id===first.id);
    assert.deepEqual(closed.messageIds,[]);
    const end=closed.events.at(-1);
    assert.equal(end.type,'end');
    assert.equal(end.drinks,1);
    assert.equal(end.interactions,4);
    const messages=await privateRows();
    assert.deepEqual(messages.map(m=>m.text),[...ordinary,end.text]);
    assert.deepEqual(messages.filter(m=>m.amberCard).map(m=>m.amberCard.id),[end.id]);
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    await go('chat');
    const recap=page.locator('#thread .amber-message .ticket.recap[data-amber=open]');
    await recap.waitFor();
    assert.match(await recap.innerText(),/饮品 1 杯 · 互动 4 次/);
    assert.equal(await page.locator('#thread .amber-message').count(),1);
    assert.doesNotMatch(await page.locator('#thread').innerText(),/吧台内的消息|合成回应 [1345]/);
    await recap.click();await checkRecap();
    await to('private');
    decide('invite');
    for(const n of [6,7]){
      await page.locator('#chatForm textarea[name=message]').fill('喝一杯吗 '+n);
      await page.locator('#chatForm').evaluate(form=>form.requestSubmit());
      await waitReply(n);
      await page.locator('[data-amber=accept]').waitFor();
      assert.match(await page.locator('#thread .amber-message').last().innerText(),/合成角色邀你喝一杯/);
      if(n===6){
        await press('decline');
        await page.locator('#thread').getByText('已婉拒').waitFor();
        assert.equal(await page.locator('[data-amber-chat]').count(),0);
      }else await press('accept');
    }
    await page.locator('[data-amber-chat]').waitFor();
    assert.doesNotMatch(await page.locator('.flow').innerText(),/微信里继续聊|吧台内的消息/);
    await to('flight');
    await page.locator('[data-amber=gmOpen]').first().waitFor();
    assert.equal(await page.locator('[data-amber=gmOpen]:disabled').count(),2);
    await to('bar');await to('private');
    await recap.click();await checkRecap();
    assert.deepEqual(calls,[undefined,undefined,'drink','react','react','invite','invite']);
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error('Synthetic bar test',errors,calls,(await page.locator('#view').innerText()).slice(-400));
    throw e;
  }
});

test('Amber duels move together, alternate the blind reveal and request only one reaction per round',async t=>{
  const {page,errors,calls,decide,finishGame}=await fixture(t);
  const press=key=>page.locator('[data-amber="'+key+'"]').first().click();
  const to=key=>page.locator('[data-amber=page][data-page="'+key+'"]').first().click();
  const phase=key=>page.locator('[data-phase="'+key+'"]').first().waitFor();
  const animations=selector=>page.locator(selector).evaluateAll(nodes=>nodes.map(node=>globalThis.getComputedStyle(node).animationName));
  const finish=n=>finishGame('duet',n);
  const game=k=>page.locator('[data-amber=gmChoose][data-gm="'+k+'"]').click();
  decide('react');
  assert.ok(await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    state.settings.interfaceMotion=true;
    state.user={...state.user,name:'小雪',nickname:'小雪'};
    state.roles.push({id:'duet',name:'南风',permissions:{}});
    return save();
  }));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.evaluate(()=>globalThis.testPage.go('游戏大厅','duet'));
  await to('roles');
  await page.locator('[data-amber=choose][data-role=duet]').click();
  await to('games');
  const entries=page.locator('[data-amber=gmChoose]');
  await entries.first().waitFor();
  assert.deepEqual(await entries.evaluateAll(nodes=>nodes.map(node=>node.dataset.gm)),['dice','rps','wheel','flight']);
  await game('dice');
  const names=()=>page.locator('.gm-seat-name').allTextContents();
  assert.deepEqual(await names(),['南风','小雪']);
  assert.equal(await page.locator('[data-amber=gmBet]').count(),4);
  await press('gmPlay');await phase('rolling');
  assert.equal(await page.locator('.gm-cube').count(),2);
  assert.deepEqual(await animations('.gm-cube'),['amber-roll','amber-roll']);
  assert.equal(calls.length,0);
  await finish(1);
  assert.equal(await page.locator('.gm-duo .gm-seat').count(),2);
  assert.ok(await page.locator('.gm-duo .gm-seat').evaluateAll(seats=>seats.every(seat=>{
    const cube=seat.querySelector('.gm-cube');
    const face=Number(cube.dataset.value);
    return cube.children.length===6 && seat.querySelector('.gm-caption').innerText.includes(face+' 点') &&
      cube.children[face-1].querySelectorAll('circle').length===face;
  })));
  await to('bar');await to('games');await game('rps');
  assert.deepEqual(await names(),['南风','小雪']);
  await page.locator('[data-amber=gmPlay][data-gm=scissors]').click();
  await phase('throwing');
  assert.equal(await page.locator('.gm-fist').count(),2);
  assert.deepEqual(await animations('.gm-fist>div'),['amber-pump','amber-pump']);
  assert.equal(calls.length,1);
  await finish(2);
  assert.match(await page.locator('.gm-duo .gm-seat').last().innerText(),/剪刀/);
  await to('bar');await to('flight');await press('gmNew');await press('gmOpen');
  await phase('player');
  assert.equal(await page.locator('.gm-cup[data-revealed]').count(),1);
  assert.equal(calls.length,2);
  await phase('choosing');
  const chosen=page.locator('.gm-cup.is-choosing');
  assert.equal(await chosen.count(),1);
  assert.match(await page.locator('[data-phase=choosing]').innerText(),/轮到 南风 选杯/);
  assert.deepEqual(await animations('.is-choosing svg'),['amber-select']);
  assert.equal(await chosen.getAttribute('data-revealed'),null);
  assert.equal(await page.locator('.gm-cup[data-revealed]').count(),1);
  assert.equal(calls.length,2);
  await phase('partner');
  assert.equal(await page.locator('.gm-cup[data-revealed]').count(),2);
  await finish(3);
  await page.locator('.gm-cup:enabled').first().click();
  await phase('player');
  await to('bar');
  await finish(4);
  await to('flight');
  await page.locator('.gm-cup:enabled').first().waitFor();
  assert.equal(await page.locator('.gm-cup[data-revealed]').count(),4);
  await page.locator('.gm-cup:enabled').first().click();
  await phase('player');
  assert.equal(await page.locator('.gm-cup[data-revealed]').count(),5);
  await phase('partner');
  assert.equal(await page.locator('.gm-cup[data-revealed]').count(),6);
  await finish(5);
  await page.emulateMedia({reducedMotion:'reduce'});
  await to('bar');await to('games');await game('dice');
  await press('gmPlay');await finish(6);
  assert.equal(await page.locator('.gm-duo .gm-seat').count(),2);
  assert.deepEqual(calls,Array(6).fill('react'));
  assert.equal(await page.evaluate(()=>globalThis.testPage.state.messages.filter(m=>m.role==='duet').length),0);
  assert.deepEqual(errors,[]);
});

test('A rapid double submit at the bar sends a single typed turn and no second chat request',async t=>{
  const {page,errors,calls,pause,read,finishGame}=await fixture(t);
  const turns=[];
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/v1/b2/private-chat')turns.push(r.postDataJSON())});
  assert.ok(await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    state.settings.behavior4=true;
    state.roles.push({id:'bar-one',name:'南风',permissions:{}});
    return save();
  }));
  await page.evaluate(()=>globalThis.testPage.go('游戏大厅','bar-one'));
  await page.locator('[data-page=roles]').first().click();
  await page.locator('[data-amber=choose][data-role="bar-one"]').click();
  const release=pause();
  try{
    await page.locator('[data-amber-text]').fill('这边有空位');
    await Promise.all([page.waitForRequest(r=>new URL(r.url()).pathname==='/api/v1/b2/private-chat'),
      page.locator('[data-amber-chat]').evaluate(form=>{form.requestSubmit();form.requestSubmit()})]);
  }finally{release()}
  await finishGame('bar-one',1);
  assert.equal(calls.length,1);
  assert.equal(turns.length,1);
  const saved=read('bar-one').events.filter(e=>e.type==='say'&&e.text==='这边有空位');
  assert.equal(saved.length,1);
  assert.ok(saved[0].sessionId);
  assert.deepEqual(turns[0].personal.amber,{role:'bar-one',chatSession:saved[0].sessionId,eventId:saved[0].id,turnSource:saved[0].id});
  assert.equal(turns[0].turnId,saved[0].turnId);
  assert.equal(turns[0].toolConnectionId,undefined);
  assert.equal(await page.evaluate(()=>globalThis.testPage.state.messages.filter(m=>m.role==='bar-one').length),0);
  assert.deepEqual(errors,[]);
});

test('A proactive invitation opens the game and a pre-isolation action card can still reopen its archive',async t=>{
  const {page,proactive,read,errors,calls}=await fixture(t);
  const role='bar-return';
  const go=target=>page.evaluate(([page,id])=>globalThis.testPage.go(page,id),[target,role]);
  const press=key=>page.locator('[data-amber="'+key+'"]').first().click();
  const to=key=>page.locator('[data-amber=page][data-page="'+key+'"]').first().click();
  const persist=async row=>assert.ok(await page.evaluate(async row=>{
    const {state,save}=globalThis.testPage;
    state.messages.push(row);
    return save();
  },row));
  assert.ok(await page.evaluate(async id=>{
    const {state,save}=globalThis.testPage;
    state.roles.push({id,name:'合成邀约',permissions:{}});
    return save();
  },role));
  await go('游戏大厅');await to('roles');
  await page.locator('[data-amber=choose][data-role="'+role+'"]').waitFor();
  // The browser consumes a persisted proactive message, as in a background contact.
  const offer=proactive(role);
  assert.equal(offer.origin,'proactive');
  await persist({id:offer.turnId,role,author:'char',text:'主动来问你一声',createdAt:offer.at,amberCard:offer});
  await go('chat');await press('accept');
  await page.locator('[data-amber-chat]').waitFor();
  assert.doesNotMatch(await page.locator('.flow').innerText(),/主动来问你一声/);
  const session=read(role).active;
  const oldCard=session.events.find(e=>e.type==='start');
  await to('close');await press('closeBar');
  await page.locator('.a-journal').waitFor();
  // Restore the shape of a message retained from an earlier shared-chat release.
  await persist({id:oldCard.id,role,author:'user',kind:'amber',amberSession:session.id,
    text:oldCard.text,createdAt:oldCard.at,amberCard:oldCard});
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.testPage);
  await go('chat');
  await page.locator('#thread [data-amber=open][data-id="'+oldCard.id+'"]').click();
  await page.locator('.a-journal').getByText(oldCard.text,{exact:true}).waitFor();
  assert.equal(await page.locator('[data-amber-chat]').count(),0);
  assert.equal(read(role).active,undefined);
  assert.deepEqual(calls,[]);
  assert.deepEqual(errors,[]);
});
