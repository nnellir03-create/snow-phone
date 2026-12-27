import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {advanceWake,controlWake,newWake} from '../dist/core/wake-policy.js';
import {openAccount,origin} from './web-account-fixture.mjs';
import {wakeService} from '../dist/core/wake-service.js';
import {createCore} from '../dist/core/app.js';
import {mock} from './sdk-provider.mjs';

test('explicit reminder prefixes in the original calendar form select an independent wake source',async t=>{
  const now=Date.parse('2026-06-06T04:00:00Z'),due=now+60000;
  t.mock.timers.enable({apis:['Date'],now});
  const packets=[],text='How is your afternoon going?',protocol='openai-compatible';
  const {page,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    settings:{systemLanguage:'zh-CN',toggle0:true,behavior4:true,interval:1440},
    messages:[],
    events:[{id:'ordinary',title:'Remember the Reminder: rehearsal',role:'a',date:'2026-06-06',time:'12:01'}]
  },undefined,options=>{
    const models=options.repository,base='https://provider.example/v1/';
    models.approve(base,0);
    models.activate(models.save({base,key:'synthetic',label:'Offline',model:'Test',protocol,parameters:{}},1),2);
    return createCore({...options,chat:{...options.chat,transport:async(_,request)=>{
      assert.equal(request.beforeSend(),true);
      packets.push(JSON.parse(request.body));
      return new Response(mock(protocol,false,false,false,{text:JSON.stringify({decision:'send',text})}),
        {headers:{'content-type':'application/json'}});
    }}});
  });
  repo.appGrants(true).allow('a','calendar.read');
  const id=randomUUID();
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,
    profile:{id,role:'a',author:'user',turnId:randomUUID(),text:'See you soon',createdAt:now-60000}}]});
  await page.clock.setFixedTime(new Date(now));
  await page.goto(origin);
  const open=async()=>{
    await page.locator('#dock [data-go=messages]').waitFor();
    const calendar=page.locator('[data-desktop-app="日历"]');
    for(let i=1;i<=3&&!await calendar.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
    await calendar.tap();
  };
  const form=page.locator('#calendarForm'),title=form.locator('[name=title]');
  const edit=async id=>{
    await page.locator('[data-calendar-event="'+id+'"]').tap();
    await form.waitFor();
  };
  const save=async()=>{
    await form.locator('button.primary').tap();
    await form.waitFor({state:'detached'});
    await page.reload();
    await open();
  };
  const entries=()=>repo.life.read().collections.calendar;
  const read=()=>repo.wakeInput('a','Asia/Hong_Kong',due);
  await open();
  await edit('');
  await title.fill('提醒：Rehearsal');
  await form.locator('[name=time]').fill('12:01');
  await form.locator('.calendar-picker summary').first().tap();
  await form.locator('[name=role][value=a]').check();
  await save();
  const created=entries().find(row=>row.id!=='ordinary');
  assert.equal(created.payload.title,'提醒：Rehearsal');
  assert.equal(created.payload.role,'a');
  assert.equal(Object.hasOwn(created.payload,'reminder'),false);
  assert.deepEqual(read().events.map(e=>e.kind).sort(),['calendar','reminder']);
  assert.doesNotMatch(JSON.stringify(read()),/Rehearsal/);
  for(const [muted,expected] of [['calendar','reminder'],['reminder','calendar']]){
    const state=newWake(now);
    controlWake(state,{action:'source',source:muted,enabled:false,minutes:10,reason:'Rest'},now);
    const input={...read(),active:true,since:now,random:()=>1};
    assert.equal(advanceWake(state,due,input)?.kind,expected);
    assert.equal(advanceWake(state,due,input),undefined);
  }
  for(const text of ['提醒我：去排练','[提醒] 排练','Reminder: Go to rehearsal']){
    await edit(created.id);
    assert.equal(await form.locator('[name=reminder]').count(),0);
    await title.fill(text);
    await save();
    assert.equal(entries().find(row=>row.id===created.id).payload.title,text);
    assert.deepEqual(read().events.map(e=>e.kind).sort(),['calendar','reminder']);
  }
  await edit(created.id);
  await title.fill('记得提醒我去排练');
  await save();
  assert.deepEqual(read().events.map(e=>e.kind),['calendar','calendar']);
  await edit(created.id);
  assert.equal(await title.inputValue(),'记得提醒我去排练');
  await title.fill('提醒：Rehearsal');await save();
  const wake=wakeService(repo);
  wake.configure({settings:{enabled:true,background:false,zone:'Asia/Hong_Kong',quietStart:'',quietEnd:''},
    role:'a',grants:{enabled:true,rhythm:true,plan:true}});
  assert.ok(wake.turn('a').complete({action:'mode',mode:'silent',minutes:10,reason:'Rest'}));
  t.mock.timers.tick(61000);await page.clock.setFixedTime(new Date(due+1000));
  const done=page.waitForResponse('**/api/v1/b2/account-wake');
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
  assert.equal((await done).status(),200);
  assert.equal(packets.length,1);
  const {wake:{trigger}}=JSON.parse(packets[0].messages.find(m=>m.role==='user').content);
  assert.deepEqual([trigger,...trigger.companions].map(x=>x.kind).sort(),['calendar','reminder']);
  assert.doesNotMatch(JSON.stringify(trigger),/Rehearsal/);
  await page.locator('.incoming-card').getByText(text,{exact:true}).waitFor();
  assert.equal(repo.conversations.list('a',10).items.filter(m=>m.profile.text===text).length,1);
});
