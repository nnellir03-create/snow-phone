import assert from 'node:assert/strict';
import {test} from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

const now=Date.parse('2026-06-06T04:00:00Z'); // Noon in Hong Kong.

async function manualPage(t,extra={}){
  t.mock.timers.enable({apis:['Date'],now});
  const {page,authority}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}}],
    settings:{systemLanguage:'zh-CN'},messages:[],...extra
  });
  const writes=[],modelCalls=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(request.method()==='PUT'&&path==='/api/v1/business/page')writes.push(request.postDataJSON());
    if(/^\/api\/v1\/b2\/(language\/|private-chat|account-wake|sense-contact)/.test(path))modelCalls.push(path);
  });
  await page.clock.setFixedTime(new Date(now));
  await page.goto(origin);
  const open=async label=>{
    await page.locator('#dock [data-go=messages]').waitFor();
    const app=page.locator('[data-desktop-app="'+label+'"]');
    for(let i=1;i<=3&&!await app.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
    await app.tap();
  };
  return {page,authority,open,writes,modelCalls};
}

test('manual watering saves one garden entry and reloading keeps the completed slot',async t=>{
  // This slot needs water and the first watering also completes the daily task.
  const started=now-2000;
  const active={species:'lemon',started,careEpoch:started,slot:0,done:'',health:80,care:0};
  const {page,authority,open,writes,modelCalls}=await manualPage(t,{
    togetherRoleId:'a',couples:{a:{acceptedAt:now-86400000,garden:{active}}}
  });
  const garden=()=>authority.repo.social.read('a','garden').couples[0].payload.garden;
  const visit=async()=>{
    await open('情侣空间');
    await page.locator('[data-together-tab=plant]').tap();
  };
  await visit();
  const water=page.locator('[data-garden-action=care][data-care-task=water]');
  assert.equal(await water.isEnabled(),true);
  assert.deepEqual(garden().active,active);
  assert.equal(writes.length,0);
  const committed=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/v1/business/page');
  await water.tap();
  assert.equal((await committed).status(),200);
  await page.evaluate(id=>globalThis.navigator.locks.request('snow-phone-page-'+id,()=>{}),authority.generation);
  const saved=garden();
  assert.deepEqual(saved.careHistory,[{who:'user',task:'water',at:now}]);
  assert.deepEqual(saved.active.careLog,saved.careHistory);
  assert.deepEqual([saved.active.done,saved.active.careSlots.water,saved.active.health,saved.active.care],['user',0,85,2]);
  const version=authority.repo.watermark();
  await page.reload();
  await visit();
  assert.equal(await water.isDisabled(),true);
  assert.equal(await page.locator('[data-garden-health]').innerText(),'85 / 100');
  assert.equal(await page.locator('.garden-log li').count(),1);
  assert.deepEqual(garden(),saved);
  assert.deepEqual(authority.repo.watermark(),version);
  assert.equal(writes.length,1);
  assert.deepEqual(modelCalls,[]);
});

test('manual calendar creation, editing and confirmed deletion survive separate reloads',async t=>{
  const {page,authority,open,writes,modelCalls}=await manualPage(t);
  const entries=()=>authority.repo.life.read().collections.calendar;
  const form=page.locator('#calendarForm'),title=form.locator('[name=title]'),note=form.locator('[name=note]');
  const text='Original line\n保留原文 🌿';
  const reload=async()=>{
    await form.waitFor({state:'detached'});
    const version=authority.repo.watermark();
    await page.reload();
    await open('日历');
    assert.deepEqual(authority.repo.watermark(),version);
  };
  await open('日历');
  await page.locator('[data-calendar-event=""]').tap();
  await title.fill('第一次见面');
  await note.fill(text);
  await form.locator('button.primary').tap();
  await reload();
  const [created]=entries();
  assert.equal(entries().length,1);
  assert.deepEqual([created.revision,created.payload.title,created.payload.note],[1,'第一次见面',text]);
  const row=page.locator('[data-calendar-event="'+created.id+'"]');
  await row.tap();
  assert.equal(await title.inputValue(),'第一次见面');
  assert.equal(await note.inputValue(),text);
  await title.fill('重新约定');
  await form.locator('button.primary').tap();
  await reload();
  assert.deepEqual(entries().map(item=>[item.id,item.revision,item.payload.title,item.payload.note]),
    [[created.id,2,'重新约定',text]]);
  await row.tap();
  assert.equal(await title.inputValue(),'重新约定');
  assert.equal(await note.inputValue(),text);
  await form.locator('[data-action=deleteEvent]').tap();
  await page.locator('dialog[data-phone-question=confirm] [value=accept]').tap();
  await reload();
  assert.deepEqual(entries(),[]);
  assert.equal(await row.count(),0);
  assert.equal(writes.length,3);
  assert.deepEqual(modelCalls,[]);
});
