import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {openAccount,origin} from './web-account-fixture.mjs';

for(const mode of ['idle','sense','habit'])for(const race of ['permission','message','note','avatar',...mode==='idle'?['background']:[]])
test(mode+' checks the committed conversation and permissions after a concurrent '+race,async t=>{
  const {page,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}}],settings:{},messages:[]
  },html=>probePhone(html,'globalThis.fixture={state,save,checkAccountContact,flushHabitWakeup}'));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(async ({mode,race})=>{
    const {state,save}=globalThis.fixture;
    Object.assign(state.settings,{toggle0:true,interval:1});
    state.roles[0].permissions={0:true,14:mode!=='idle'};
    if(race==='avatar'||race==='background'){
      const image=globalThis.document.createElement('canvas');
      image.width=image.height=4;
      if(race==='avatar')state.roles[0].avatar=image.toDataURL('image/png');
      else state.settings.chatWallpaper=image.toDataURL('image/png');
    }
    state.messages.push({id:crypto.randomUUID(),role:'a',author:'user',text:'Original',createdAt:Date.now()-300000});
    state.coupleDesktopRoleId='a';
    if(mode==='habit'){
      state.habitCheckins={'2026-10-01':{'habit-water':2}};
      state.habitWakeups={a:{updatedAt:Date.now()-120000,updates:{'2026-10-01':{waterCups:2}}}};
    }
    if(!await save())throw Error('Unable to save fixture');
  },{mode,race});
  let calls=0;
  const task=randomUUID();
  await page.route('**/api/v1/b2/'+(mode==='idle'?'account-wake':'sense-contact'),async route=>{
    calls++;
    if(race==='permission'){
      const row=repo.get('char','a'),data=JSON.parse(row.payload);
      data.permissions[mode==='idle'?0:14]=false;
      repo.save('char','a',row.revision,data,randomUUID(),randomUUID());
    }else if(race==='message'){
      const id=randomUUID();
      repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[
        {id,profile:{id,role:'a',author:'user',text:'Concurrent message',createdAt:Date.now()}}
      ]});
    }else{
      const id=randomUUID();
      repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id,revision:0,value:{id,body:'Concurrent note'}});
    }
    const message={id:task,role:'a',author:'char',kind:'proactive',text:'Original reply',createdAt:Date.now()};
    await route.fulfill({json:{message,...(mode!=='idle'&&{handled:true})}});
  });
  const ack=page.waitForRequest(r=>r.url().endsWith('/token-bill/result')&&r.postDataJSON().task===task);
  await page.evaluate(mode=>mode==='habit'?globalThis.fixture.flushHabitWakeup(Date.now()+120000):
    globalThis.fixture.checkAccountContact(),mode);
  const invoice=(await ack).postDataJSON();
  assert.equal(calls,1);
  const delivered=repo.conversations.list('a',10).items.filter(row=>row.profile.text==='Original reply');
  const accepted=race==='note'||race==='avatar'||race==='background';
  assert.equal(delivered.length,accepted?1:0);
  assert.deepEqual(invoice,accepted?{task,outcome:'saved'}:
    {task,outcome:'save_failed',reason:race==='permission'?'permission':'conflict'});
  if(accepted)assert.equal(repo.apps.read().notes[0].value.body,'Concurrent note');
  if(race==='avatar')assert.match(JSON.parse(repo.get('char','a').payload).avatar,/^snow-phone-media:/);
  if(race==='background')assert.ok(repo.apps.read().apps.find(row=>row.id==='settings').value.chatWallpaper);
  if(race==='message')assert.equal(repo.conversations.list('a',10).items.at(-1).profile.text,'Concurrent message');
});
