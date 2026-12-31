import {probePhone} from '../../tests/phone-fixture.cjs';
import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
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

async function accountPage(t){
  const root=mkdtempSync(join(tmpdir(),'sp-ui-')),origin='https://phone.example';
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const codes={};
  const gateway=await accountGateway({root,deliver:async(_,purpose,value)=>{codes[purpose]=value},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:r=>r.headers.host==='phone.example'}});
  await gateway.listen({path:socketPath});

  const pool=new Agent({keepAlive:true,maxSockets:3});
  let browser,context;
  // Drain intercepted browser requests before closing the gateway's pipe.
  let disposeRoute;
  t.after(async()=>{
    try{await disposeRoute?.();}
    finally{
      try{await browser?.close();}
      finally{pool.destroy();await gateway.close();rmSync(root,{recursive:true,force:true});}
    }
  });
  browser=await chromium.launch();
  context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,locale:'zh-CN'});
  const errors=[];
  t.after(()=>{if(errors.length)t.diagnostic(JSON.stringify(errors.slice(0,6)))});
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
      'globalThis.testPage={state,save,go,attachMusicAudio:probe.attachMusicAudio,senseRest:probe.senseRest,checkAccountContact,flushHabitWakeup,busy:()=>probe.checkingContact,ready:()=>!!state.wallet&&!probe.walletSalaryPending&&!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave};'));
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message.slice(0,90)));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const field=(name,value)=>page.locator('input[name='+name+']').fill(value);
  const form=()=>page.locator('button[type=submit]').click();
  const username='synthetic',password='短';
  await page.goto(origin);
  await click('注册账号');
  await field('username',username);
  await field('email','sense@example.org');
  await click('获取验证码');
  await page.locator('output').getByText(/10 分钟/).waitFor();
  await field('code',codes.register);await field('password',password);await form();
  await page.getByText('操作成功，请登录。').waitFor();
  await field('username',username);await field('password',password);await form();
  const ready=async()=>{
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    // Restoring a page with an unconfirmed startup save deliberately forces a reload.
    await page.waitForFunction(()=>globalThis.testPage?.ready());
  };
  await ready();
  const roles=await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    for(const name of ['Synthetic A','Synthetic B']){
      state.roles.push({id:globalThis.crypto.randomUUID(),name,nickname:name,permissions:{}});
    }
    if(!await save())throw Error('Synthetic profile save failed');
    return state.roles.slice(-2).map(r=>r.id);
  });
  return {page,roles,ready,errors,gateway,origin};
}

test('A cached return keeps the player and permits a new account save without a reload',async t=>{
  const {page,ready,errors}=await accountPage(t);
  await page.evaluate(async()=>{
    const w=globalThis;
    // A 30-second PCM clip generated in memory, with no music provider or remote URL.
    const n=8000*30,b=new ArrayBuffer(44+n),v=new DataView(b);
    for(const [p,name] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
      new Uint8Array(b,p,name.length).set(new TextEncoder().encode(name));
    for(const [p,x] of [[4,n+36],[16,16],[24,8000],[28,8000],[40,n]])v.setUint32(p,x,true);
    for(const [p,x] of [[20,1],[22,1],[32,1],[34,8]])v.setUint16(p,x,true);
    new Uint8Array(b,44).fill(128);
    const audio=w.clip=new w.Audio(URL.createObjectURL(new Blob([b],{type:'audio/wav'})));
    w.testPage.attachMusicAudio(audio,{title:'Fixture',artist:'Synthetic'},[]);
    await audio.play();
    w.testPage.go('home');
  });
  assert.equal(await page.evaluate(()=>globalThis.clip.paused),false);
  await page.evaluate(()=>{
    for(const type of ['pagehide','pageshow'])globalThis.dispatchEvent(new globalThis.PageTransitionEvent(type,{persisted:true}));
  });
  await page.waitForFunction(()=>!globalThis.document.documentElement.hidden);
  assert.equal(await page.evaluate(async()=>{
    const {clip,testPage}=globalThis;
    if(!clip||clip.paused||!testPage)return false;
    clip.pause();
    testPage.state.roles.at(-1).nickname='Restored role';
    return testPage.save();
  }),true);
  await page.reload();
  await ready();
  assert.equal(await page.evaluate(()=>globalThis.testPage.state.roles.at(-1).nickname),'Restored role');
  assert.deepEqual(errors,[]);
});

test('Reopening Sense after a partial sync picks up new Xiaomi steps and main sleep immediately',async t=>{
  const {page,errors}=await accountPage(t);
  const now=Date.UTC(2026,0,5,12);
  await page.clock.setFixedTime(now);
  const sample=(data,age=0)=>({source:'xiaomi',measuredAt:new Date(now-age).toISOString(),data});
  const records={body:[sample({heartRate:71,spo2:98})],
    activity:[sample({calories:205})],sleep:[sample({napMinutes:20})]};
  await page.route('**/api/v1/b2/sense',route=>route.fulfill({json:{paired:true,records}}));
  await page.evaluate(()=>{
    globalThis.testPage.go('sense');
    globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  });
  const dashboard=page.locator('[data-sense-dashboard]');
  const steps=dashboard.locator('[data-sense-steps]'),sleep=dashboard.locator('.sense-night .sense-value');
  await dashboard.locator('.sense-metrics').filter({hasText:'205'}).waitFor();
  assert.match(await steps.innerText(),/等待同步|Waiting/);
  assert.match(await steps.getAttribute('aria-label'),/等待同步|Waiting/);
  assert.equal(await steps.locator('text').first().textContent(),'—');
  assert.equal(await sleep.innerText(),'—');
  await page.evaluate(()=>globalThis.testPage.go('home'));
  records.activity.push(sample({steps:6280},60000));
  records.sleep.push(sample({sleepMinutes:441},3600000));
  await page.evaluate(()=>globalThis.testPage.go('sense'));
  await steps.filter({hasText:/6,?280/}).waitFor();
  assert.match(await sleep.innerText(),/7.*21/);
  const text=await dashboard.innerText();
  assert.match(text,/71/);
  assert.match(text,/98/);
  assert.deepEqual(errors,[]);
});

test('Latest sleep displays only the score recorded with its duration',async t=>{
  const {page,errors}=await accountPage(t);
  const render=score=>page.evaluate(score=>{
    const card=globalThis.document.createElement('div');
    card.innerHTML=globalThis.testPage.senseRest([
      {data:{sleepMinutes:390,sleepScore:score}},
      {data:{sleepMinutes:300,sleepScore:95}}
    ],[]);
    return card.querySelector('.sense-night').textContent;
  },score);
  const missing=await render(null);
  assert.match(missing,/6.*30/);
  assert.doesNotMatch(missing,/95|Score|评分/);
  assert.match(await render(84),/6.*30.*84/);
  assert.deepEqual(errors,[]);
});

async function openSense(page){
  assert.equal(await page.locator('[data-go="sense"]').count(),0);
  await page.locator('[data-desktop-page="1"]').click();
  assert.equal(await page.locator('[data-app-slot]').count(),28);
  await page.locator('[data-go="sense"]').click();
}

async function revealUndo(page,id){
  const undo=page.locator('[data-action="undoHabit"]');
  assert.equal(await undo.count(),0);
  await page.locator('[data-habit="habit-'+id+'"]').click({delay:600});
  await undo.waitFor();
  return undo;
}

test('Account home hides undo and preserves the second desktop page for Sense',async t=>{
  const {page,errors}=await accountPage(t);
  await page.evaluate(()=>globalThis.testPage.go('home'));
  const meals=page.locator('[data-habit="habit-meals"]');
  await meals.click();
  const popup=await revealUndo(page,'meals');
  assert.equal(await meals.locator('strong').innerText(),'1');
  await page.locator('#clock').click();
  assert.equal(await popup.count(),0);
  await openSense(page);
  await page.locator('[data-action="back"]').first().click();
  assert.equal(await page.locator('[data-desktop-page="1"]').getAttribute('aria-current'),'page');
  await page.locator('[data-desktop-page="0"]').click();
  await (await revealUndo(page,'meals')).click();
  assert.equal(await meals.locator('strong').innerText(),'0');
  assert.deepEqual(errors,[]);
});

test('Pairing status uses small type beside the phone above a full-width connection check',async t=>{
  const {page,errors}=await accountPage(t);
  await page.evaluate(()=>globalThis.testPage.go('senseSettings'));
  await page.locator('[data-sense-state] strong').filter({hasText:/尚未配对|Not paired/}).waitFor();
  const card=page.locator('.sense-device-row');
  const status=await card.locator('[data-sense-state]').boundingBox();
  const icon=await card.locator('svg').first().boundingBox();
  const check=await card.locator('[data-action="senseStatus"]').boundingBox();
  assert.ok(icon.x>status.x&&check.y>=icon.y+icon.height-1);
  assert.ok(check.width>=(await card.boundingBox()).width*.85);
  assert.ok(await card.locator('strong').evaluate(el=>parseFloat(globalThis.getComputedStyle(el).fontSize)<=16));
  assert.match(await page.locator('.sense-role-note').innerText(),/角色权限|Character permissions/);
  assert.equal(await page.locator('[data-sense-panel] details').count(),0);
  assert.equal(await page.locator('[data-action="senseUnpair"]').isVisible(),false);
  assert.deepEqual(errors,[]);
});

test('Account pairing codes are ephemeral and reality access is opt-in per character',async t=>{
  const {page,roles,ready,errors,gateway,origin}=await accountPage(t);
  const permission=page.locator('[data-feature-id="sense.read"]');
  async function profile(id){
    await page.evaluate(id=>globalThis.testPage.go('profile',id),id);
    await page.locator('details').filter({has:permission}).locator('summary').click();
    await permission.waitFor();
  }
  async function toggle(enabled){
    await permission.locator('..').click();
    await page.waitForFunction(value=>{
      const box=globalThis.document.querySelector('[data-feature-id="sense.read"]');
      return box&&!box.disabled&&box.checked===value;
    },enabled);
  }
  await profile(roles[0]);
  assert.equal(await permission.isChecked(),false);
  await toggle(true);
  await profile(roles[1]);
  assert.equal(await permission.isChecked(),false);
  await page.reload();await ready();
  await profile(roles[0]);
  assert.equal(await permission.isChecked(),true);
  await toggle(false);
  await page.evaluate(()=>globalThis.testPage.go('settings'));
  await page.locator('[data-go="behavior"]').click();
  assert.equal(await page.locator('[data-sense-panel],[data-weather-enabled],[data-weather-city]').count(),0);
  await page.evaluate(()=>globalThis.testPage.go('home'));
  await openSense(page);
  await page.locator('[data-go="senseSettings"]').click();
  await page.locator('[data-action="sensePair"]').click();
  const code=page.locator('[data-sense-code]');
  await code.waitFor();
  const validCode=await code.evaluate(el=>/[0-9A-F]{16}/.test((el.value||el.textContent).replace(/[\s-]/g,'')));
  assert.equal(validCode,true);
  const headers={origin,host:new URL(origin).host};
  const pair=await gateway.inject({method:'POST',url:'/api/sense/pair',headers,payload:{code:(await code.textContent()).trim()}});
  assert.equal(pair.statusCode,200);
  const sync=()=>gateway.inject({method:'POST',url:'/api/sense/sync',headers:{...headers,'x-sp-sense':pair.json().token},
    payload:{samples:[{kind:'activity',source:'phone',at:Date.now(),data:{steps:1234}}]}});
  assert.equal((await sync()).statusCode,200);
  const nextUpload=Date.now()+1000;
  assert.equal(await page.evaluate(()=>{
    const value=globalThis.document.querySelector('[data-sense-code]');
    const token=(value.value||value.textContent).replace(/[\s-]/g,'').match(/[0-9A-F]{16}/)[0];
    return [globalThis.testPage.state,globalThis.localStorage,globalThis.sessionStorage].every(data=>!JSON.stringify(data).includes(token));
  }),true);
  await page.reload();await ready();
  await profile(roles[0]);
  assert.equal(await permission.isChecked(),false);
  await page.evaluate(()=>globalThis.testPage.go('senseSettings'));
  await page.locator('[data-action="sensePair"]').waitFor();
  assert.equal(await code.isVisible(),false);
  const feedback=page.locator('[data-sense-feedback]');
  await page.locator('[data-action="senseStatus"]').click();
  await feedback.filter({hasText:/已配对|Paired/}).waitFor();
  assert.match(await feedback.innerText(),/无需重新配对|No need to pair again/i);
  assert.match(await feedback.innerText(),/运动|Activity/);
  await page.evaluate(()=>globalThis.testPage.go('sense'));
  await page.locator('[data-sense-steps]').filter({hasText:/等待同步|Waiting/}).waitFor();
  // Respect the companion endpoint's one-second upload interval.
  if(nextUpload>Date.now())await new Promise(resolve=>setTimeout(resolve,nextUpload-Date.now()));
  const now=Date.now();
  const upload=await gateway.inject({method:'POST',url:'/api/sense/sync',headers:{...headers,'x-sp-sense':pair.json().token},
    payload:{samples:[
      {kind:'body',source:'xiaomi',at:now,data:{heartRate:71,spo2:98,stress:22,hrv:53}},
      {kind:'sleep',source:'xiaomi',at:now,data:{sleepMinutes:441,sleepScore:84}},
      {kind:'activity',source:'xiaomi',at:now,data:{steps:6280,calories:205,distanceMeters:4200}},
      {kind:'activity',source:'phone',at:now+1,data:{steps:8123}}
    ]}});
  assert.equal(upload.statusCode,200);
  await page.reload();await ready();
  const steps=page.locator('[data-habit="habit-steps"]');
  await steps.filter({hasText:/6,?280/}).waitFor();
  await page.locator('[data-habit="habit-water"]').click();
  await openSense(page);
  await page.locator('[data-sense-steps]').filter({hasText:/6,?280/}).waitFor();
  assert.match(await page.locator('[data-habit="habit-water"]').innerText(),/1/);
  assert.match(await page.locator('[data-sense-dashboard]').innerText(),/71/);
  await page.locator('[data-habit="habit-meals"]').click();
  await page.locator('[data-action="back"]').first().click();
  await page.locator('[data-desktop-page="0"]').click();
  assert.match(await page.locator('[data-habit="habit-meals"]').innerText(),/1/);
  await (await revealUndo(page,'meals')).click();
  assert.match(await page.locator('[data-habit="habit-meals"]').innerText(),/0/);
  assert.equal(await page.evaluate(()=>
    Object.values(globalThis.testPage.state.habitCheckins||{}).some(row=>row['habit-steps']===6280)),false);
  await openSense(page);
  await page.locator('[data-go="senseSettings"]').click();
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await page.locator('[data-action="senseUnpair"]').click();
  await feedback.filter({hasText:/尚未配对|Disconnected/}).waitFor();
  assert.equal((await sync()).statusCode,401);
  assert.deepEqual(errors,[]);
});

test('Undoing the first check-in stays undone after reloading the account',async t=>{
  const {page,ready,errors}=await accountPage(t);
  const goHome=()=>page.evaluate(()=>globalThis.testPage.go('home'));
  const saved=()=>page.evaluate(()=>globalThis.testPage.save());
  await goHome();
  await page.locator('[data-habit="habit-water"]').click();
  assert.equal(await saved(),true);
  await openSense(page);
  await (await revealUndo(page,'water')).click();
  assert.equal(await saved(),true);
  await page.reload();await ready();await goHome();
  assert.equal(await page.locator('[data-habit="habit-water"] strong').innerText(),'0');
  assert.equal(await page.evaluate(()=>Object.values(globalThis.testPage.state.habitWakeups||{})
    .some(queue=>Object.values(queue.updates).some(change=>change.waterCups===1))),false);
  assert.deepEqual(errors,[]);
});

test('Leaving settings during disconnect cannot keep the previous readings on screen',async t=>{
  const {page,errors}=await accountPage(t);
  const disconnect=Promise.withResolvers();
  let connected=true;
  await page.route('**/api/v1/b2/sense',async route=>{
    const {action}=route.request().postDataJSON();
    if(action==='unpair'){
      await disconnect.promise;
      connected=false;
    }
    const row={measuredAt:new Date().toISOString(),source:'xiaomi',data:{steps:0}};
    await route.fulfill({json:{paired:connected,records:{activity:connected?[row]:[]}}});
  });
  await page.evaluate(()=>{
    globalThis.testPage.go('sense');
    globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  });
  await page.locator('[data-sense-steps] text').first().filter({hasText:/^0$/}).waitFor();
  await page.locator('[data-go="senseSettings"]').click();
  await oncePhoneDialog(page,dialog=>dialog.accept());
  const pending=page.waitForRequest(req=>req.url().endsWith('/sense')&&req.postDataJSON().action==='unpair');
  await page.locator('[data-action="senseUnpair"]').click();
  await pending;
  await page.locator('[data-action="back"]').first().click();
  disconnect.resolve();
  await page.locator('[data-sense-steps]').filter({hasText:/等待同步|Waiting/}).waitFor();
  assert.deepEqual(errors,[]);
});

test('Unpaired sense falls through to idle only for a timed conversation, ignoring unrelated system notices',async t=>{
  const {page,roles,errors}=await accountPage(t);
  const attempts=[];
  await page.route('**/api/v1/b2/account-wake',async route=>{
    attempts.push(route.request().postDataJSON().role);
    await route.fulfill({json:{}});
  });
  await page.evaluate(async ids=>{
    const {state,checkAccountContact}=globalThis.testPage;
    Object.assign(state.settings,{toggle0:true,interval:1});
    for(const id of ids)state.roles.find(r=>r.id===id).permissions={0:true,14:true};
    state.messages.push({role:ids[0],author:'user',text:'Earlier',createdAt:Date.now()-120000},
      {role:ids[0],author:'system',text:'Notice',createdAt:Date.now()},
      {role:ids[1],author:'char',text:'Untimed archive'});
    await checkAccountContact();
    state.settings.toggle0=false;
  },roles);
  assert.deepEqual(attempts,[roles[0]]);
  assert.deepEqual(errors,[]);
});

test('Account ignores pending replies when a relevant permission changes mid-turn',async t=>{
  const {page,roles,errors}=await accountPage(t);
  const role=roles[0];
  let delivered=0;
  await page.route('**/api/v1/b2/sense-contact',route=>route.fulfill({json:{}}));
  await page.route('**/api/v1/b2/account-wake',async route=>{
    await page.evaluate(id=>{globalThis.testPage.state.roles.find(r=>r.id===id).permissions[14]=false;},role);
    delivered++;
    await route.fulfill({json:{message:{id:randomUUID(),role,author:'char',kind:'proactive',text:'Obsolete',createdAt:Date.now()}}});
  });
  await page.route('**/api/v1/b2/language/habit-wake-up',async route=>{
    await page.evaluate(id=>{globalThis.testPage.state.roles.find(r=>r.id===id).permissions[0]=false;},role);
    delivered++;
    await route.fulfill({json:{text:'Obsolete',requestId:randomUUID()}});
  });
  await page.evaluate(async id=>{
    const {state,save,checkAccountContact,go}=globalThis.testPage;
    state.roles.find(r=>r.id===id).permissions={0:true,14:true};
    Object.assign(state.settings,{toggle0:true,interval:1,behavior2:true});
    state.messages.push({id:globalThis.crypto.randomUUID(),role:id,author:'user',text:'Synthetic',createdAt:Date.now()-120000});
    if(!await save())throw Error('Synthetic conversation failed');
    await checkAccountContact();
    go('home',id);
  },role);
  await page.locator('[data-habit="habit-water"]').click();
  await page.evaluate(()=>globalThis.testPage.flushHabitWakeup(Date.now()+120000));
  assert.equal(delivered,2);
  assert.deepEqual(await page.evaluate(()=>globalThis.testPage.state.messages.filter(m=>m.text==='Obsolete').map(m=>m.kind)),[]);
  assert.deepEqual(errors,[]);
});

test('Account idle replies recheck local edits, grants and interval without cancelling unrelated roles',async t=>{
  const {page,roles,ready,errors}=await accountPage(t);
  const ids=[...roles,randomUUID(),randomUUID(),randomUUID()],attempts=[];
  await page.route('**/api/v1/b2/account-wake',async route=>{
    const {role}=route.request().postDataJSON();
    attempts.push(role);
    await page.evaluate(({id,step})=>{
      const {state}=globalThis.testPage;
      if(step===0)state.messages.findLast(m=>m.role===id).text='Edited during generation';
      if(step===1){
        const char=state.roles.find(r=>r.id===id);
        char.permissions={0:false};
        char.permissions={0:true};
      }
      if(step===2)state.roles.find(r=>r.id!==id).nickname='Other role';
      if(step===3)state.settings.interval=30;
      if(step===4)state.user={...state.user,name:'Changed during generation'};
    },{id:role,step:ids.indexOf(role)});
    await route.fulfill({json:{message:{id:randomUUID(),role,author:'char',kind:'proactive',text:'Idle result',createdAt:Date.now()}}});
  });
  await page.evaluate(async ids=>{
    const {state,save,checkAccountContact}=globalThis.testPage;
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:true});
    state.roles.push(...ids.slice(2).map((id,i)=>({id,name:'Extra '+i})));
    Object.assign(state.settings,{toggle0:true,interval:1});
    for(const id of ids){
      state.roles.find(r=>r.id===id).permissions={0:true};
      state.messages.push({id:globalThis.crypto.randomUUID(),role:id,author:'user',text:'Synthetic',createdAt:Date.now()-(id===ids[4]?3600000:120000)});
    }
    if(!await save())throw Error('Conversation fixture save failed');
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:false});
    await checkAccountContact();
  },ids);
  assert.deepEqual(attempts,ids);
  const replies=()=>page.evaluate(()=>globalThis.testPage.state.messages.filter(m=>m.text==='Idle result').map(m=>m.role));
  assert.deepEqual(await replies(),[ids[2]]);
  await page.reload();await ready();
  assert.deepEqual(await replies(),[ids[2]]);
  assert.deepEqual(errors,[]);
});

test('scheduled account contact can finish while hidden but never starts after page exit',async t=>{
  const {page,roles,errors}=await accountPage(t);
  const attempts=[];
  await page.route('**/api/v1/b2/account-wake',route=>{
    const {role}=route.request().postDataJSON();
    attempts.push(role);
    return route.fulfill({json:{message:{id:randomUUID(),role,author:'char',kind:'proactive',text:'Background reply',createdAt:Date.now()}}});
  });
  const saved=await page.evaluate(async id=>{
    const {state,save,checkAccountContact}=globalThis.testPage;
    state.roles.find(r=>r.id===id).permissions={0:true};
    Object.assign(state.settings,{toggle0:true,interval:1});
    state.messages.push({id:globalThis.crypto.randomUUID(),role:id,author:'user',text:'Earlier message',createdAt:Date.now()-120000});
    if(!await save())throw Error('Fixture not saved');
    Object.defineProperty(globalThis.document,'hidden',{value:true,configurable:true});
    Object.defineProperty(globalThis.document,'visibilityState',{value:'hidden',configurable:true});
    globalThis.document.dispatchEvent(new Event('visibilitychange'));
    await checkAccountContact({scheduled:true});
    const reply=state.messages.find(m=>m.text==='Background reply');
    globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide'));
    if(reply)reply.createdAt-=120000;
    await checkAccountContact({scheduled:true});
    return reply?.role;
  },roles[0]);
  assert.equal(saved,roles[0]);
  assert.deepEqual(attempts,[roles[0]]);
  assert.deepEqual(errors,[]);
});

test('overlapping scheduled checks coalesce into one follow-up while hidden',async t=>{
  const {page,roles,errors}=await accountPage(t);
  let attempts=0;
  await page.route('**/api/v1/b2/account-wake',async route=>{
    if(++attempts===1)await page.evaluate(async()=>{
      const {checkAccountContact}=globalThis.testPage;
      await checkAccountContact({scheduled:true});
      await checkAccountContact({scheduled:true});
    });
    await route.fulfill({json:{}});
  });
  await page.evaluate(async id=>{
    const {state,save,checkAccountContact}=globalThis.testPage;
    state.roles.find(r=>r.id===id).permissions={0:true};
    Object.assign(state.settings,{toggle0:true,interval:1});
    state.messages.push({id:crypto.randomUUID(),role:id,author:'user',text:'Earlier',createdAt:Date.now()-120000});
    if(!await save())throw Error('Fixture not saved');
    Object.defineProperty(globalThis.document,'hidden',{value:true,configurable:true});
    await checkAccountContact({scheduled:true});
  },roles[0]);
  await page.waitForFunction(()=>!globalThis.testPage.busy());
  assert.equal(attempts,2);
  assert.deepEqual(errors,[]);
});

test('Visible account checks recent conversations independently after a failed sense decision',async t=>{
  const {page,roles,ready,errors,gateway,origin}=await accountPage(t);
  const attempts=[],idle=[],id=randomUUID();
  await page.route('**/api/v1/b2/timed-work',route=>{
    const {zone,openedAt}=route.request().postDataJSON(),now=Date.now();
    assert.ok(openedAt>0&&openedAt<=now);
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(now);
    return route.fulfill({json:{day,now,tasks:roles.map(role=>({role,day,kind:'sense'}))}});
  });
  await page.route('**/api/v1/b2/account-wake',async route=>{
    idle.push(route.request().postDataJSON().role);
    await route.fulfill({json:{}});
  });
  await page.route('**/api/v1/b2/sense-contact',async route=>{
    const {role}=route.request().postDataJSON();
    attempts.push(role);
    if(role===roles[0])return route.fulfill({status:503,json:{ok:false}});
    await route.fulfill({json:{handled:true,message:{id,role,author:'char',kind:'proactive',text:'Synthetic outreach',createdAt:Date.now()}}});
  });
  await page.evaluate(async ids=>{
    const {state,save,checkAccountContact}=globalThis.testPage;
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:true});
    Object.assign(state.settings,{toggle0:true,interval:1440});
    for(const role of ids){
      state.roles.find(r=>r.id===role).permissions={0:true,14:true};
      state.messages.push({id:globalThis.crypto.randomUUID(),role,author:'user',text:'Synthetic recent chat',createdAt:Date.now()});
    }
    if(!await save())throw Error('Conversation fixture save failed');
    await checkAccountContact();
  },roles);
  assert.deepEqual(attempts,[]);
  await page.evaluate(()=>{
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:false});
    globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  });
  await page.waitForFunction(messageId=>globalThis.testPage.state.messages.some(m=>m.id===messageId),id);
  await page.waitForFunction(()=>!globalThis.testPage.busy());
  assert.deepEqual(attempts,roles);
  assert.deepEqual(idle,[]);
  await page.reload();await ready();
  const saved=await page.evaluate(messageId=>globalThis.testPage.state.messages.filter(m=>m.id===messageId).map(m=>m.role),id);
  assert.deepEqual(saved,[roles[1]]);
  assert.deepEqual(errors,[]);
});

for(const hidden of [false,true])test('One account pass combines an eligible habit with a concurrent sense and idle check, saving one report, hidden='+hidden,async t=>{
  const {page,roles,ready,errors}=await accountPage(t),id=roles[0],messageId=randomUUID(),requests=[];
  await page.route('**/api/v1/b2/sense-contact',async route=>{
    const body=route.request().postDataJSON();
    requests.push(['sense',body]);
    await route.fulfill({json:{handled:true,message:{id:messageId,author:'char',role:id,kind:'proactive',text:'Shared care',createdAt:Date.now()}}});
  });
  for(const path of ['account-wake','language/habit-wake-up'])await page.route('**/api/v1/b2/'+path,async route=>{
    requests.push([path]);
    await route.fulfill({json:{text:'Second call',requestId:randomUUID()}});
  });
  await page.evaluate(async ({id,hidden})=>{
    const {state,save,flushHabitWakeup,checkAccountContact,go}=globalThis.testPage;
    Object.assign(state.settings,{toggle0:true,interval:1});
    for(const char of state.roles)char.permissions={0:char.id===id,14:true};
    state.coupleDesktopRoleId=id;
    state.messages.push({id:crypto.randomUUID(),role:id,author:'user',text:'Earlier',createdAt:Date.now()-300000});
    go('home',id);
    const day='2026-10-01';
    (state.habitCheckins??={})[day]={'habit-water':2};
    (state.habitWakeups??={})[id]={updatedAt:Date.now()-120000,updates:{[day]:{waterCups:2}}};
    if(!await save())throw Error('No synthetic fixture');
    if(hidden)Object.defineProperty(globalThis.document,'hidden',{value:true,configurable:true});
    await Promise.all([flushHabitWakeup(Date.now()+120000),checkAccountContact({scheduled:hidden})]);
    state.settings.toggle0=false;
  },{id,hidden});
  assert.equal(requests.length,1);
  assert.equal(requests[0][0],'sense');
  assert.ok(Number.isSafeInteger(requests[0][1].habitAt));
  assert.doesNotMatch(JSON.stringify(requests),/waterCups|habit-water/);
  await page.reload();await ready();
  const saved=await page.evaluate(id=>({queue:globalThis.testPage.state.habitWakeups[id].updates,
    messages:globalThis.testPage.state.messages.filter(m=>m.text==='Shared care').map(m=>[m.id,m.kind])}),id);
  assert.deepEqual(saved,{queue:{},messages:[[messageId,'habitCheckin']]});
  assert.deepEqual(errors,[]);
});

for(const [combined,conflict] of [[false,false],[true,false],[true,true]])
test('a sense reply waits for an unrelated local save without requesting a second response, habit='+combined+' concurrent check-in='+conflict,async t=>{
  const {page,roles,ready,errors}=await accountPage(t),id=roles[0],messageId=randomUUID();
  await page.evaluate(async ({id,combined})=>{
    const {state,save,go}=globalThis.testPage;
    Object.assign(state.settings,{toggle0:true,interval:1});
    for(const char of state.roles)char.permissions={0:char.id===id,14:true};
    state.coupleDesktopRoleId=id;
    state.messages.push({id:crypto.randomUUID(),role:id,author:'user',text:'Earlier',createdAt:Date.now()-300000});
    go('home',id);
    if(combined){
      (state.habitCheckins??={})['2026-10-01']={'habit-water':2};
      (state.habitWakeups??={})[id]={updatedAt:Date.now()-120000,updates:{'2026-10-01':{waterCups:2}}};
    }
    if(!await save())throw Error('Conversation fixture save failed');
  },{id,combined});
  const request=Promise.withResolvers(),release=Promise.withResolvers(),writes=[];
  let calls=0;
  await page.route('**/business/page',async route=>{
    if(route.request().method()==='PUT'){
      const body=route.request().postDataJSON();
      writes.push(body);
      if(JSON.stringify(body).includes('Concurrent note')){
        request.resolve();await release.promise;
      }
      if(conflict&&JSON.stringify(body).includes(messageId)){
        await page.evaluate(id=>{
          const {state}=globalThis.testPage,queue=state.habitWakeups[id];
          state.habitCheckins['2026-10-01']['habit-meals']=1;
          queue.updates['2026-10-01']={...queue.updates['2026-10-01'],mealsLogged:1};
          queue.updatedAt=Date.now();
        },id);
        return route.fulfill({status:409,json:{error:'business_generation_conflict'}});
      }
    }
    await route.fallback();
  });
  await page.route('**/sense-contact',async route=>{
    calls++;
    await page.evaluate(()=>{
      const {state,save}=globalThis.testPage;
      state.notes=[{id:'other',body:'Concurrent note'}];
      globalThis.otherWrite=save();
    });
    await request.promise;
    await route.fulfill({json:{handled:true,message:{id:messageId,author:'char',role:id,kind:'proactive',text:'Shared care',createdAt:Date.now()}}});
  });
  const response=page.waitForResponse('**/sense-contact'),ack=page.waitForRequest('**/token-bill/result');
  const work=page.evaluate(combined=>combined?globalThis.testPage.flushHabitWakeup(Date.now()+120000):globalThis.testPage.checkAccountContact(),combined);
  try{
    await (await response).finished();
    await page.evaluate(()=>new Promise(resolve=>globalThis.requestAnimationFrame(()=>resolve())));
  }finally{release.resolve();}
  assert.equal(await page.evaluate(()=>globalThis.otherWrite),true);
  await work;
  const invoice=(await ack).postDataJSON();
  assert.equal(calls,1);
  assert.equal(writes.filter(w=>JSON.stringify(w).includes(messageId)).length,1);
  if(conflict){
    assert.deepEqual(invoice,{task:messageId,outcome:'save_failed',reason:'conflict'});
    assert.deepEqual(await page.evaluate(({id,messageId})=>{
      const {state}=globalThis.testPage;
      return [state.messages.some(m=>m.id===messageId),state.habitWakeups[id].updates];
    },{id,messageId}),[false,{'2026-10-01':{waterCups:2,mealsLogged:1}}]);
    assert.deepEqual(errors,[]);
    return;
  }
  assert.equal(invoice.outcome,'saved');
  await page.reload();await ready();
  assert.deepEqual(await page.evaluate(({messageId,id})=>{
    const {state}=globalThis.testPage;
    return [state.messages.filter(m=>m.id===messageId).map(m=>m.kind),state.notes[0].body,state.habitWakeups?.[id]?.updates];
  },{messageId,id}),[[combined?'habitCheckin':'proactive'],'Concurrent note',combined?{}:undefined]);
  assert.deepEqual(errors,[]);
});

test('reading Sense settings reuses a legacy location identifier without creating another key',async t=>{
  const {page,errors}=await accountPage(t);
  const legacy=randomUUID();
  await page.evaluate(value=>localStorage.setItem('nellie-location-device',value),legacy);
  await openSense(page);
  const status=page.waitForResponse(r=>r.url().endsWith('/location/'+legacy)&&r.request().method()==='GET');
  await page.locator('[data-go=senseSettings]').click();
  assert.equal((await status).status(),200);
  assert.deepEqual(await page.evaluate(()=>[localStorage.getItem('nellie-location-device'),
    localStorage.getItem('snow-phone-location-device')]),[legacy,null]);
  assert.deepEqual(errors,[]);
});

test('automatic Sense polls keep the server opening time across old and new services',async t=>{
  const {page,roles,errors}=await accountPage(t);
  const role=roles[0],requests=[],messageId=randomUUID();
  await page.route('**/api/v1/b2/sense-contact',route=>{
    requests.push(route.request().postDataJSON());
    if(requests.length===1)return route.fulfill({status:400,json:{error:'unknown_field'}});
    return route.fulfill({json:{handled:true,message:{id:messageId,author:'char',role,kind:'proactive',text:'Fresh event',createdAt:Date.now()}}});
  });
  const result=await page.evaluate(async role=>{
    const {state,checkAccountContact,save}=globalThis.testPage;
    const since=Date.now()-1000;
    for(const char of state.roles)char.permissions={0:char.id===role,14:char.id===role};
    state.messages.push({id:crypto.randomUUID(),role,author:'user',text:'Earlier',createdAt:Date.now()});
    Object.assign(state.settings,{toggle0:true,interval:1440});
    if(!await save())throw Error('No synthetic fixture');
    const count=()=>state.messages.filter(m=>m.text==='Fresh event').length;
    await checkAccountContact({scheduled:true,since});
    const first=count();
    await checkAccountContact({scheduled:true,since});
    state.settings.toggle0=false;
    return {first,second:count(),openedAt:globalThis.snowAccount.openedAt??since};
  },role);
  assert.equal(result.first,0);
  assert.equal(result.second,1);
  assert.deepEqual(requests.map(r=>r.openedAt),[result.openedAt,result.openedAt]);
  assert.deepEqual(errors,[]);
});
test('Independent scheduled sense and idle start together and both saved replies survive',async t=>{
  const {page,roles,errors}=await accountPage(t),role=roles[0],seen=[];
  const first=Promise.withResolvers(),release=Promise.withResolvers(),both=Promise.withResolvers();
  const ids=[randomUUID(),randomUUID()];
  await page.evaluate(async role=>{
    Object.defineProperty(globalThis.navigator,'onLine',{configurable:true,value:true});
    const {state,save}=globalThis.testPage;
    Object.assign(state.settings,{toggle0:true,interval:1440});
    for(const char of state.roles)char.permissions={0:char.id===role,14:true};
    state.coupleDesktopRoleId=role;
    globalThis.testPage.go('home',role);
    state.messages.push({id:globalThis.crypto.randomUUID(),role,author:'user',text:'Earlier',createdAt:Date.now()});
    if(!await save())throw Error('Cannot prepare contact');
  },role);
  for(const [index,name] of ['sense-contact','account-wake'].entries())await page.route('**/'+name,async route=>{
    seen.push(name);first.resolve();
    if(seen.length===2)both.resolve();
    if(!index)await release.promise;
    await route.fulfill({json:{handled:true,message:{id:ids[index],role,author:'char',kind:'proactive',text:name,createdAt:Date.now()}}});
  });
  const work=page.evaluate(role=>globalThis.testPage.checkAccountContact({scheduled:true,tasks:[{role,kind:'sense'},{role,kind:'idle'}]}),role);
  await Promise.race([first.promise,new Promise(resolve=>setTimeout(resolve,2000))]);
  await Promise.race([both.promise,new Promise(resolve=>setTimeout(resolve,2000))]);
  const concurrent=seen.length;
  try{
    await page.waitForFunction(id=>globalThis.testPage.state.messages.some(m=>m.id===id),ids[1],{timeout:2500});
  }finally{release.resolve();}
  await work;
  assert.equal(concurrent,2);
  assert.deepEqual(await page.evaluate(ids=>globalThis.testPage.state.messages.filter(m=>ids.includes(m.id)).map(m=>m.id).sort(),ids),ids.sort());
  assert.deepEqual(errors,[]);
});
for(const scenario of ['sense fails','idle fails','revoke sense','revoke used sense','change profile'])
test('Independent receipt isolation: '+scenario,async t=>{
  const {page,roles,errors}=await accountPage(t),role=roles[0],ids=[randomUUID(),randomUUID()];
  const receipts=[],responses=Promise.withResolvers(),seen=[];
  await page.evaluate(async role=>{
    const {state,save}=globalThis.testPage;
    Object.assign(state.settings,{toggle0:true,interval:1440});
    for(const char of state.roles)char.permissions={0:char.id===role,14:true};
    state.messages.push({id:globalThis.crypto.randomUUID(),role,author:'user',text:'Earlier',createdAt:Date.now()});
    if(!await save())throw Error('Cannot prepare contact');
  },role);
  await page.route('**/token-bill/result',async route=>{
    receipts.push(route.request().postDataJSON());
    await route.fulfill({json:{updated:true}});
  });
  for(const [index,name] of ['sense-contact','account-wake'].entries())await page.route('**/'+name,async route=>{
    seen.push(name);
    if(seen.length===2)responses.resolve();
    await responses.promise;
    if(!index&&scenario==='sense fails'||index&&scenario==='idle fails')return route.fulfill({status:503,json:{}});
    if(!scenario.endsWith('fails'))await page.evaluate(({role,scenario})=>{
      const char=globalThis.testPage.state.roles.find(r=>r.id===role);
      char.permissions={...char.permissions,14:false};
      if(scenario==='change profile')char.name='Changed';
    },{role,scenario});
    await route.fulfill({json:{handled:true,senseUsed:!index||scenario==='revoke used sense',
      message:{id:ids[index],role,author:'char',kind:'proactive',text:name,createdAt:Date.now()}}});
  });
  await page.evaluate(role=>globalThis.testPage.checkAccountContact({scheduled:true,tasks:[{role,kind:'sense'},{role,kind:'idle'}]}),role);
  const expected=scenario==='idle fails'?[ids[0]]:['sense fails','revoke sense'].includes(scenario)?[ids[1]]:[];
  assert.deepEqual(await page.evaluate(ids=>globalThis.testPage.state.messages.filter(m=>ids.includes(m.id)).map(m=>m.id),ids),expected);
  const reported=scenario.endsWith('fails')?expected:ids;
  for(let i=0;i<50&&receipts.length<reported.length;i++)await new Promise(resolve=>setTimeout(resolve,20));
  assert.deepEqual(receipts.map(r=>[r.task,r.outcome]).sort(),reported.map(id=>[id,expected.includes(id)?'saved':'discarded']).sort());
  assert.deepEqual(errors,[]);
});
