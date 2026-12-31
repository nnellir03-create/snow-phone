import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {wakeService} from '../dist/core/wake-service.js';
import {openAccount,origin} from './web-account-fixture.mjs';

async function phone(t,prepare){
  const {page,context,authority:{repo},failures}=await openAccount(t,{
    roles:['a','b'].map(id=>({id,name:'Synthetic '+id,permissions:{0:true}})),
    messages:[],settings:{systemLanguage:'zh-CN',toggle0:true}
  });
  prepare?.(repo);
  const changes=[],calls=[];
  page.on('request',r=>{
    const path=new URL(r.url()).pathname;
    if(path==='/api/v1/b2/wake-v2')calls.push(r.postDataJSON());
    if(path==='/api/v1/business/page'&&r.method()==='PUT'||path==='/api/v1/b2/account-wake')changes.push(path);
  });
  const q=s=>page.locator(s);
  const input=name=>q('.wake-page [name='+name+']');
  const ready=()=>q('.wake-page[aria-busy=false] form').waitFor();
  const settings=async()=>{
    await q('#dock [data-go=settings]').click();
    await Promise.all([page.waitForResponse('**/api/v1/b2/settings'),q('[data-go=general]').click()]);
    await page.getByText(/^(主动唤醒|Proactive wake-up)$/).click();
    await q('[data-go=wakeSettings]').click();
    await ready();
  };
  const save=async()=>{
    await q('.wake-page [type=submit]').click();
    await q('.wake-page form output').getByText(/^(已保存|Saved)$/).waitFor();
  };
  const role=async id=>{await q('[data-go=wakeRole][data-role='+id+']').click();await ready();};
  const back=async()=>{await q('.back-key').click();await ready();};
  await page.goto(origin);
  await q('#dock [data-go=messages]').waitFor();
  assert.deepEqual(calls,[],'no startup wake settings requests');
  return {page,context,changes,calls,q,input,ready,settings,save,role,back,failures};
}

test('switching fixed intervals off preserves an existing natural grant after reload',async t=>{
  const {page,q,settings,role,input}=await phone(t,repo=>{
    wakeService(repo).configure({role:'a',settings:{enabled:true,background:false,zone:'UTC',quietStart:'',quietEnd:''},
      grants:{enabled:true,plan:false,rhythm:false}});
  });
  await q('#dock [data-go=settings]').click();
  await Promise.all([page.waitForResponse('**/api/v1/b2/settings'),q('[data-go=general]').click()]);
  await page.getByText(/^(主动唤醒|Proactive wake-up)$/).click();
  const fixed=q('[data-setting=toggle0]');
  assert.equal(await fixed.isChecked(),true);
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/v1/business/page')&&r.request().method()==='PUT');
  assert.equal(await q('#parameter-interval').isEnabled(),true);
  await fixed.uncheck();
  assert.equal(await q('#parameter-interval').isDisabled(),true);
  assert.ok((await saved).ok());
  await page.reload();
  await settings();
  assert.equal(await input('enabled').isChecked(),true);
  await role('a');
  assert.match(await q('.wake-page').innerText(),/自然节律已启用|Natural rhythm is on/);
});

test('account wake settings are explicit, validated and isolated by role, with no browser archive writes',async t=>{
  const {page,context,changes,calls,q,input,settings,role,save,back}=await phone(t);
  const storage=async()=>(await context.storageState({indexedDB:true})).origins;
  const before=await storage();
  await page.setViewportSize({width:320,height:740});
  await settings();
  assert.ok(await q('#view').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  assert.deepEqual(calls,[{}]);
  assert.equal(await input('enabled').isChecked(),false);
  assert.equal(await input('background').isChecked(),false);
  assert.equal(await input('key').count(),0);
  await input('enabled').check();
  assert.equal(await input('keyMode').count(),0);
  assert.match(await q('.wake-page form').innerText(),/共用当前文字模型|current text model/i);
  assert.equal(await input('authorizeKey').isChecked(),false);
  await input('background').check();
  await q('.wake-page [type=submit]').click();
  assert.match(await q('.wake-page output').innerText(),/当前文字模型|current text model/i);
  await input('background').uncheck();
  await input('quietStart').fill('22:30');
  await q('.wake-page [type=submit]').click();
  assert.match(await q('.wake-page output').innerText(),/起止时间|two different times/);
  assert.deepEqual(calls,[{}]);
  await input('quietEnd').fill('07:45');
  assert.equal(await q('.wake-page [name=dailyRequests], .wake-page [name=dailyTokens]').count(),0);
  assert.doesNotMatch(await q('.wake-page form').innerText(),/每日限额|今日已用|daily limits|used today/i);
  await save();
  assert.deepEqual(calls.at(-1),{revision:0,settings:{enabled:true,background:false,
    quietStart:'22:30',quietEnd:'07:45',zone:'Asia/Hong_Kong'}});
  await role('a');
  assert.equal(await input('enabled').isChecked(),false);
  for(const name of ['enabled','rhythm','plan'])await input(name).check();
  await save();
  assert.deepEqual(calls.at(-1),{role:'a',roleRevision:0,grants:{enabled:true,rhythm:true,plan:true}});
  await back();
  assert.equal(await input('quietStart').inputValue(),'22:30');
  assert.equal(await input('quietEnd').inputValue(),'07:45');
  assert.equal(await q('.wake-page input[type=number]').count(),0);
  await role('b');
  assert.equal(await input('enabled').isChecked(),false);
  await page.reload();
  await settings();
  await role('a');
  assert.equal(await input('plan').isChecked(),true);
  assert.equal(await input('rhythm').isChecked(),true);
  for(const name of ['enabled','rhythm','plan'])await input(name).uncheck();
  await save();
  assert.deepEqual(calls.at(-1),{role:'a',roleRevision:1,grants:{enabled:false,rhythm:false,plan:false}});
  await back();
  await role('a');
  assert.equal(await input('enabled').isChecked(),false);
  assert.equal(await input('plan').isChecked(),false);
  assert.deepEqual(changes,[]);
  assert.deepEqual(await storage(),before);
});

test('character permissions expose safe plans, control details, history and a confirmed cancellation',async t=>{
  const note='<img src=x onerror=alert(1)> 保留原文';
  let service,plan;
  const {page,q,ready,calls,changes}=await phone(t,repo=>{
    const id=randomUUID();
    repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,
      profile:{id,role:'a',author:'user',text:'Talk later',turnId:randomUUID(),createdAt:Date.now()}}]});
    service=wakeService(repo);
    service.configure({settings:{enabled:true,background:false,zone:'UTC',quietStart:'',quietEnd:'',dailyRequests:10,dailyTokens:100000},
      role:'a',grants:{enabled:true,rhythm:true,plan:true}});
    for(const cmd of [{action:'mode',mode:'silent',reason:'休息',minutes:40},
      {action:'factor',source:'memory',factor:1.5,reason:'Keep this in mind',minutes:30},
      {action:'schedule',afterMinutes:15,note}]){
      assert.equal(service.turn('a')?.complete(cmd),true);
    }
    plan=service.configure({role:'a'}).view.pending[0].id;
  });
  await q('#dock [data-go=messages]').click();
  await q('[data-role=a][data-go=chat]').click();
  await q('[data-go=profileFromChat]').click();
  await page.getByText(/^(角色权限|Char permissions)$/).click();
  await q('[data-go=wakeRole]').click();
  await ready();
  assert.deepEqual(calls,[{role:'a'}]);
  assert.match(await q('.wake-page').innerText(),/静默|Silent/);
  await page.getByText(/^(影响与事件来源|Influences and events)$/).click();
  await q('.wake-page').getByText(/× 1\.5/).waitFor();
  await page.getByText(/^(唤醒记录|Wake history)$/).click();
  await q('.wake-entry').getByText(/调整影响|Influence/).waitFor();
  await page.getByText(/(已安排唤醒|Upcoming wakes) · 1/).click();
  await q('[data-wake-cancel]').waitFor();
  assert.ok((await q('.wake-page').innerText()).includes(note));
  assert.equal(await q('.wake-page img').count(),0);
  await q('[data-wake-cancel]').click();
  await q('dialog[open] button[value=cancel]').click();
  assert.equal(calls.length,1);
  await q('[data-wake-cancel]').click();
  await q('dialog[open] button[value=accept]').click();
  await page.getByText(/(已安排唤醒|Upcoming wakes) · 0/).waitFor();
  assert.deepEqual(calls.at(-1),{role:'a',cancel:plan});
  assert.deepEqual(service.configure({role:'a'}).view.pending,[]);
  assert.deepEqual(changes,[]);
});

test('due times and page resume refresh role records without losing a focused edit or rebasing its grant revision',async t=>{
  const now=Date.now();
  t.mock.timers.enable({apis:['Date'],now});
  let service;
  const {page,q,input,calls,changes,settings,role,failures}=await phone(t,repo=>{
    const id=randomUUID();
    repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,
      profile:{id,role:'a',author:'user',text:'Later',createdAt:now}}]});
    service=wakeService(repo);
    service.configure({settings:{enabled:true,background:false,zone:'UTC',quietStart:'',quietEnd:''},
      role:'a',grants:{enabled:true,rhythm:true,plan:true}});
    assert.equal(service.turn('a').complete({action:'mode',mode:'silent',minutes:1,reason:'Rest'}),true);
    assert.equal(service.turn('a').complete({action:'schedule',afterMinutes:1,note:'Check later'}),true);
  });
  await page.route('**/api/v1/b2/timed-work',route=>route.fulfill({json:{
    now:Date.now(),day:new Date(Date.now()+8*3600000).toISOString().slice(0,10),tasks:[]
  }}));
  await page.clock.install({time:new Date(now)});
  await settings();await role('a');
  const revision=service.configure({role:'a'}).roleRevision;
  await page.getByText(/(已安排唤醒|Upcoming wakes) · 1/).click();
  await q('[data-wake-cancel]').waitFor();
  await input('rhythm').uncheck();
  await input('rhythm').focus();
  t.mock.timers.tick(61000);
  await page.clock.fastForward(61000);
  await q('.wake-entry').getByText(/^(已到时，等待处理|Due)$/).waitFor();
  assert.equal(await q('[data-wake-cancel]').count(),0);
  assert.match(await q('.wake-page').innerText(),/正常|Normal/);
  assert.equal(await input('rhythm').isChecked(),false);
  assert.equal(await input('rhythm').evaluate(el=>el.matches(':focus')),true);
  assert.deepEqual(calls,[{},{role:'a'},{role:'a'}]);
  assert.equal(service.turn('a').complete({action:'schedule',afterMinutes:10,note:'Other page'}),true);
  t.mock.timers.tick(121000);
  await page.evaluate(()=>globalThis.document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText(/(错过的安排|Missed wakes) · 1/).waitFor();
  await q('[data-wake-cancel]').waitFor();
  assert.equal(await input('rhythm').isChecked(),false);
  assert.equal(calls.length,4);
  const response=page.waitForResponse('**/api/v1/b2/wake-v2');
  await q('.wake-page [type=submit]').click();
  assert.equal((await response).status(),409);
  assert.deepEqual(failures.shift(),['/api/v1/b2/wake-v2',409]);
  assert.equal(calls.find(c=>c.grants).roleRevision,revision);
  assert.equal(service.configure({role:'a'}).grants.rhythm,true);
  await q('.wake-page form output').getByText(/已更新|changed/i).waitFor();
  assert.deepEqual(changes,[]);
});

test('two open views cannot restore a revoked role grant or erase a newer plan',async t=>{
  let service;
  const {page,q,input,settings,role,failures}=await phone(t,repo=>{
    service=wakeService(repo);
    const id=randomUUID();
    repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,
      profile:{id,role:'a',author:'user',text:'Ready',createdAt:Date.now()}}]});
    service.configure({settings:{enabled:true,background:false,quietStart:'',quietEnd:'',zone:'UTC'},
      role:'a',grants:{enabled:true,rhythm:true,plan:true}});
  });
  await settings();await role('a');
  const stale=async()=>{
    const response=page.waitForResponse('**/api/v1/b2/wake-v2');
    await q('.wake-page [type=submit]').click();
    assert.equal((await response).status(),409);
    assert.deepEqual(failures.shift(),['/api/v1/b2/wake-v2',409]);
    await q('.wake-page form output').getByText(/已更新|changed/i).waitFor();
  };
  service.configure({role:'a',grants:{enabled:true,rhythm:false,plan:true}});
  await input('plan').uncheck();await stale();
  assert.equal(await input('rhythm').isChecked(),false);
  assert.equal(await input('plan').isChecked(),true);
  assert.equal(service.turn('a').complete({action:'schedule',afterMinutes:5,note:'Newer'}),true);
  await input('plan').uncheck();await stale();
  assert.equal(service.configure({role:'a'}).view.pending[0].note,'Newer');
  assert.equal(service.configure({role:'a'}).grants.rhythm,false);
  await page.getByText(/^(影响与事件来源|Influences and events)$/).click();
  await q('.wake-page').getByText(/未授权|不可用|未连接|Unavailable|Not connected/).first().waitFor();
  assert.match(await q('.wake-page').innerText(),/未授权|不可用|未连接|Unavailable|Not connected/);
});

test('only explicit sharing without a supplied key needs the foreground binding',async t=>{
  const {page}=await phone(t);
  const attached=[];
  await page.route('**/api/v1/b2/wake-v2',async route=>{
    attached.push(!!(await route.request().allHeaders())['x-sp-device']);
    await route.fulfill({json:{}});
  });
  await page.evaluate(async()=>{
    const user=globalThis.document.querySelector('meta[name=snow-account]').content;
    const id='synthetic-profile',profile={id,base:'https://provider.example/v1',protocol:'openai-compatible',key:'fixture-only'};
    localStorage.setItem('snow.device.v1.'+user+'.text',JSON.stringify({active:[id],[id]:profile}));
    for(const data of [{},{role:'a'},{role:'a',cancel:'example'},{key:''},{key:'different-fixture'},{authorizeKey:'independent',key:'obsolete'},{authorizeKey:'shared',key:'obsolete'},{authorizeKey:'shared'}]){
      await fetch('/api/v1/b2/wake-v2',{method:'POST',body:JSON.stringify(data)});
    }
  });
  assert.deepEqual(attached,[false,false,false,false,false,false,false,true]);
});

test('the account form requires fresh consent for replacement and explains a rejected key',async t=>{
  const {page,q,input,settings,ready}=await phone(t);
  await settings();
  const calls=[];
  await page.route('**/api/v1/b2/wake-v2',async route=>{
    const body=route.request().postDataJSON();
    calls.push(body);
    if(calls.length===1)return route.fulfill({status:502,json:{error:'upstream_authentication_failed'}});
    await route.fulfill({json:{...body,revision:1,configured:true,keyMode:'shared',keyStored:true,hasKey:true}});
  });
  await input('enabled').check();
  await input('background').check();
  await input('authorizeKey').check();
  const submit=async()=>{
    await Promise.all([page.waitForResponse('**/api/v1/b2/wake-v2'),q('.wake-page [type=submit]').click()]);
    await ready();
  };
  await submit();
  assert.match(await q('.wake-page output').innerText(),/401/);
  assert.equal(await input('authorizeKey').isChecked(),false);
  assert.equal(calls[0].authorizeKey,'shared');
  assert.ok(!('key' in calls[0]));
  assert.equal(await input('keyMode').count(),0);
  assert.equal(await input('key').count(),0);
  await input('authorizeKey').check();
  await submit();
  assert.equal(calls[1].authorizeKey,'shared');
  assert.ok(!('key' in calls[1]));
  assert.equal(await input('authorizeKey').isChecked(),false);
  assert.match(await q('.wake-page form').innerText(),/已保存共用密钥副本|Shared key copy saved/);
  await submit();
  assert.ok(!('key' in calls[2])&&!('authorizeKey' in calls[2]));
});

test('legacy status is read-only and a disabled legacy grant requires explicit sharing to restart',async t=>{
  const {page,q,input,settings,save,calls,changes}=await phone(t);
  let current={enabled:true,background:true,zone:'UTC',quietStart:'',quietEnd:''};
  let revision=1,mode='independent';
  await page.route('**/api/v1/b2/wake-v2',async route=>{
    const data=route.request().postDataJSON();
    if(data.settings){current=data.settings;revision++;}
    if(data.authorizeKey==='shared')mode='shared';
    await route.fulfill({json:{settings:current,revision,configured:true,keyMode:mode,keyStored:true,hasKey:true}});
  });
  await settings();
  assert.equal(await input('key').count()+await input('keyMode').count(),0);
  assert.match(await q('.wake-page form').innerText(),/旧版独立密钥|Legacy separate key/);
  assert.equal(await input('authorizeKey').isChecked(),false);
  await input('background').uncheck();
  await save();
  assert.equal(calls.length,2);
  assert.ok(!('key' in calls[1])&&!('authorizeKey' in calls[1]));
  await input('background').check();
  await q('.wake-page [type=submit]').click();
  assert.match(await q('.wake-page output').innerText(),/当前文字模型|current text model/i);
  assert.equal(calls.length,2);
  await input('authorizeKey').check();
  await save();
  assert.equal(calls[2].authorizeKey,'shared');
  assert.ok(!('key' in calls[2]));
  assert.deepEqual(changes,[]);
});
