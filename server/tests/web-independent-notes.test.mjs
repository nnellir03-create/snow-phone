import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';

import {wakeService} from '../dist/core/wake-service.js';
import {createCore} from '../dist/core/app.js';
import {mock} from './sdk-provider.mjs';
import {openAccount,origin} from './web-account-fixture.mjs';

test('account foreground evaluates both notes without a chat, coalesces retries and adopts the server result',async t=>{
  const now=Date.now(),day=new Date(now).toLocaleDateString('sv-SE',{timeZone:'Asia/Hong_Kong'}),role='a';

  const {page,authority,failures}=await openAccount(t,{
    user:{name:'Synthetic'},roles:[{id:role,name:'Alex',permissions:{0:true}}],messages:[],
    settings:{toggle0:true},coupleDesktopRoleId:role,togetherRoleId:role,
    couples:{a:{acceptedAt:now-86400000,garden:{dream:{enabled:true}}}}
  });
  const repo=authority.repo;

  const requests=[],kinds=['desktop-note-evaluate','garden-note-evaluate'];
  await page.route('**/api/v1/b2/timed-work',route=>route.fulfill({json:{now:Date.now(),day,
    tasks:kinds.map(kind=>({kind,role,day})),pageHead:repo.pageHead()}}));
  const release=Promise.withResolvers();
  t.after(()=>release.resolve());
  await page.route('**/api/v1/b2/note-evaluate',async route=>{
    requests.push(route.request().postDataJSON());
    await release.promise;
    await route.fulfill({json:{pageHead:repo.pageHead()}});
  });
  await page.addInitScript(()=>Object.defineProperty(globalThis.navigator,'onLine',{value:true}));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('[data-go=desktopBoard]').tap();

  const poll=async()=>{
    const response=page.waitForResponse('**/api/v1/b2/timed-work');
    await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
    await (await response).finished();
  };
  const dispatched=kinds.map(kind=>page.waitForRequest(r=>r.url().endsWith('/note-evaluate')&&r.postDataJSON().kind===kind));
  await poll();
  await Promise.all(dispatched);
  await poll();
  assert.deepEqual(requests.map(r=>r.kind).sort(),kinds);
  for(const r of requests)assert.deepEqual(r,{kind:r.kind,day,role,zone:'Asia/Hong_Kong'});
  const text='A folded star for you.';
  repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role,action:'save',expectedRevision:0,
    payload:{roleId:role,author:'Alex',text,createdAt:now}}]);
  const space=repo.social.read().couples[0],dream=space.payload.garden.dream;
  dream.lastVisit=randomUUID();
  dream.recent=[{at:now,note:'The pond is still.',actions:['note']}];
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:space.revision,value:space.payload});
  release.resolve();
  await page.locator('.desktop-board article p').waitFor();
  assert.equal(await page.locator('.desktop-board article p').innerText(),text);
  await page.locator('[data-action=back]').first().tap();
  const garden=page.locator('[data-desktop-app="情侣空间"]');
  for(let i=1;i<=3&&!await garden.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
  await garden.tap();
  await page.locator('[data-together-tab=plant]').tap();
  await page.locator('.dg-letter').tap();
  assert.equal(await page.locator('[data-couple-dialog=dream-notes] blockquote p').first().innerText(),dream.recent[0].note);
  assert.deepEqual(repo.conversations.list(role,10).items,[]);
  assert.deepEqual(failures,[]);
});

test('a real account heartbeat can post both notes without prior messages or a natural wake',async t=>{
  const now=Date.parse('2026-12-08T04:00:00Z'),role='a',text='I saved a corner of the page for you.';
  t.mock.timers.enable({apis:['Date'],now});
  const packets=[];
  const {page,authority:{repo},failures}=await openAccount(t,{
    user:{name:'Synthetic'},roles:[{id:role,name:'Alex',permissions:{0:true}}],messages:[],
    settings:{toggle0:true,behavior4:true,interval:1440},coupleDesktopRoleId:role,togetherRoleId:role,
    couples:{a:{acceptedAt:now-86400000,garden:{dream:{enabled:true,active:{species:'pinkrose',started:now-60000,days:[]}}}}}
  },undefined,options=>{
    const {repository}=options,base='https://model.example.test/v1/';
    repository.approve(base,0);
    const id=repository.save({base,key:'mock-only',label:'Local',model:'mock',protocol:'openai-compatible',parameters:{}},1);
    repository.activate(id,2);
    options.chat.transport=async(_url,input)=>{
      if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
      packets.push(JSON.parse(input.body.toString()));
      const garden=packets.at(-1).messages.some(row=>row.content.includes('shared garden board'));
      const answer=JSON.stringify({decision:'send',text:garden?'An evening moth landed on a rose.':text});
      return new Response(mock('openai-compatible',false,false,false,{text:answer}),{headers:{'content-type':'application/json'}});
    };
    return createCore(options);
  });
  wakeService(repo).configure({role,grants:{enabled:true,plan:false,rhythm:false},
    settings:{enabled:true,background:false,zone:'America/Los_Angeles',quietStart:'',quietEnd:''}});
  await page.addInitScript(()=>Object.defineProperty(globalThis.navigator,'onLine',{value:true}));
  await page.clock.setFixedTime(new Date(now));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('[data-go=desktopBoard]').tap();
  const poll=async()=>{
    const response=page.waitForResponse('**/api/v1/b2/timed-work');
    await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
    return (await response).json();
  };
  repo.appGrants(true).allow(role,'garden.read');
  assert.equal((await poll()).tasks.some(task=>task.kind.endsWith('-note-evaluate')),false);
  t.mock.timers.tick(16*60000);
  await page.clock.setFixedTime(new Date(Date.now()));
  const kinds=['desktop-note-evaluate','garden-note-evaluate'];
  const responses=kinds.map(kind=>page.waitForResponse(r=>r.url().endsWith('/note-evaluate')&&r.request().postDataJSON().kind===kind));
  const due=await poll();
  assert.deepEqual(due.tasks.filter(task=>task.kind.endsWith('-note-evaluate')),
    kinds.map(kind=>({role,kind,day:'2026-12-07'})));
  assert.deepEqual((await Promise.all(responses)).map(r=>r.status()),[200,200]);
  await page.locator('.desktop-board article p').waitFor();
  assert.equal(await page.locator('.desktop-board article p').innerText(),text);
  assert.deepEqual(repo.life.read().collections['desktop-note'].map(row=>row.payload.text),[text]);
  const dream=repo.social.read().couples[0].payload.garden.dream;
  assert.equal(dream.recent[0].note,'An evening moth landed on a rose.');
  assert.deepEqual(dream.active.notes,dream.recent);
  assert.equal((await poll()).tasks.some(task=>task.kind.endsWith('-note-evaluate')),false);
  assert.equal(packets.length,2);
  assert.deepEqual(repo.conversations.list(role,10).items,[]);
  assert.deepEqual(failures,[]);
});

for(const detached of [false,true])test('a rejected optional note preserves the '+(detached?'recovered':'live')+' reply',async t=>{
  const role='a',text='Is the train late?',answer='It left on time.',requestId=randomUUID();
  const {page,authority:{repo},failures}=await openAccount(t,{
    roles:[{id:role,name:'Alex',permissions:{}}],messages:[],settings:{systemLanguage:'en'},coupleDesktopRoleId:role
  });
  const sourceId=randomUUID(),turnId=randomUUID(),attemptId=randomUUID();
  if(detached)repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:sourceId,
    profile:{id:sourceId,role,turnId,text,author:'user',createdAt:Date.now()}}]});
  const body=({turnId,attemptId})=>'event: done\ndata: '+JSON.stringify({turnId,attemptId,requestId,
    reply:{bubbles:[answer],desktopNote:'Remember your ticket.'}})+'\n\n';
  let calls=0,rejections=0;
  await page.route('**/api/v1/b2/private-chat',route=>{
    calls++;
    return route.fulfill({contentType:'text/event-stream',body:body(route.request().postDataJSON())});
  });
  await page.route('**/api/v1/business/page',route=>{
    const request=route.request();
    if(request.method()!=='PUT'||!request.postDataJSON().changes.some(c=>c.type==='life'&&JSON.stringify(c).includes('Remember your ticket.')))return route.fallback();
    rejections++;
    return route.fulfill({status:409,json:{error:'note_unavailable'}});
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  if(detached){
    const task={path:'/api/v1/b2/private-chat',id:randomUUID(),status:200,type:'text/event-stream; charset=utf-8',
      context:{sourceId,turnId,attemptId,role,textHash:createHash('sha256').update(text).digest('hex')},body:body({turnId,attemptId})};
    assert.equal(await page.evaluate(data=>globalThis.snowRecoverTask(data),task),true);
  }else{
    const ack=page.waitForRequest(r=>r.url().endsWith('/token-bill/result')&&r.postDataJSON().task===requestId);
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').tap();
    assert.equal((await ack).postDataJSON().outcome,'saved');
  }
  assert.equal(calls,detached?0:1);
  assert.equal(rejections,1);
  assert.deepEqual(repo.conversations.list(role,10).items.map(row=>row.profile.text),[text,answer]);
  assert.deepEqual(repo.life.read().collections['desktop-note'],[]);
  assert.deepEqual(failures,[]);
});

test('a due saved plan can follow an earlier note but cannot publish twice',async t=>{
  const now=Date.parse('2026-12-08T06:00:00Z'),role='a',day='2026-12-08';
  t.mock.timers.enable({apis:['Date'],now});
  const {page,authority:{repo},failures}=await openAccount(t,{
    roles:[{id:role,name:'Alex',permissions:{0:true}}],messages:[],settings:{systemLanguage:'en'},coupleDesktopRoleId:role,
    desktopNotes:[{id:randomUUID(),roleId:role,author:'Alex',text:'A paper boat.',createdAt:now-7*3600000}],
    desktopNotePlan:{day,roleId:role,minute:841,text:'Look up at the white clouds.'}
  });
  await page.addInitScript(()=>Object.defineProperty(globalThis.navigator,'onLine',{value:true}));
  await page.clock.setFixedTime(new Date(now));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('[data-go=desktopBoard]').tap();
  t.mock.timers.tick(61000);
  await page.clock.setFixedTime(new Date(Date.now()));
  const poll=async()=>{
    const response=page.waitForResponse('**/api/v1/b2/timed-work');
    await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
    return (await response).json();
  };
  assert.ok((await poll()).tasks.some(task=>task.kind==='desktop-note-plan'));
  await page.locator('.desktop-board article p').nth(1).waitFor();
  assert.equal((await poll()).tasks.some(task=>task.kind==='desktop-note-plan'),false);
  assert.deepEqual(repo.life.read().collections['desktop-note'].map(n=>n.payload.text),['Look up at the white clouds.','A paper boat.']);
  assert.deepEqual(failures,[]);
});

for(const kind of ['together-invite-generate','idle','sense','habit-wake-up']){
  test('a slow '+kind+' keeps priority over both note channels through another heartbeat',async()=>{
    const {pageTimers}=await import('./schedule-fixture.mjs');
    const session=new AbortController(),pending=Promise.withResolvers(),calls=[];
    const ctx={openedAt:1,navigator:{onLine:true},AbortSignal,snowAccount:{signal:session.signal,openedAt:1}};
    const priority=()=>{calls.push(kind);return pending.promise;};
    const {pollAccount}=pageTimers(ctx,{
      accountMode:true,openedAt:1,state:{togetherRoleId:'a'},desktopChar:()=>({id:'a'}),
      pageWrites:{bindBackgroundContacts(){},deferContact(){return false;}},
      accountWork:(_,apply)=>tasks=>apply(2,'today',tasks,1,true),
      checkAccountContact:priority,refreshDailyInvitation:priority,flushHabitWakeup:priority,
      coreModelRequest:async(_,options)=>{calls.push(options.body.kind);return {};}
    });
    ctx.document.hidden=false;
    const notes=['desktop-note-evaluate','garden-note-evaluate'].map(kind=>({role:'a',kind,day:'today'}));
    pollAccount([{role:'a',kind,day:'today'},...notes]);
    pollAccount(notes);
    assert.deepEqual(calls,[kind]);
    pending.resolve();
    await new Promise(resolve=>setImmediate(resolve));
    pollAccount(notes);
    assert.deepEqual([...new Set(calls)],[kind,...notes.map(n=>n.kind)]);
  });
}

const liveCases=[false,true].flatMap(withInsights=>[false,true].flatMap(reaction=>[false,true].map(attach=>
  ({withInsights,reaction,attach,detached:false}))));
for(const {withInsights,reaction,attach,detached} of [...liveCases,{detached:true,attach:true}])
for(const race of ['before-save','during-save',...(withInsights&&attach?['with a changed profile']:[]),
  ...(reaction&&withInsights?['with a changed reaction']:[])])
test((race==='with a changed reaction'?'a simultaneous board arrival cannot overwrite a newer reaction':race==='with a changed profile'?'a simultaneous board arrival cannot overwrite newer insights':
  'an independent note arriving '+race+' preserves the '+(detached?'recovered':'live')+' private turn and wins the board'+
  (withInsights?' with new insights':''))+(reaction?' with reaction':'')+(attach?'':' without attachment'),async t=>{
  const insights={thought:'A train.',perspective:'We are early.',wish:'Catch the train.'};
  const role='a',answer='The last train is at nine.',requestId=randomUUID(),text='A folded map for the walk home.';
  const {page,authority:{repo},failures}=await openAccount(t,{
    roles:[{id:role,name:'Alex',permissions:{0:true}}],messages:[],settings:{systemLanguage:'en',behavior8:!!reaction},coupleDesktopRoleId:role
  });
  const sourceId=randomUUID(),turnId=randomUUID(),attemptId=randomUUID(),question='Is the train late?';
  if(detached)repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:sourceId,
    profile:{id:sourceId,role,turnId,text:question,author:'user',createdAt:Date.now()}}]});
  const post=()=>repo.life.mutate(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role,action:'save',expectedRevision:0,
    payload:{roleId:role,author:'Alex',text,createdAt:Date.now(),source:'independent-note'}}]);
  let calls=0,puts=0;
  await page.route('**/api/v1/b2/private-chat',route=>{
    calls++;
    const {turnId,attemptId}=route.request().postDataJSON();
    if(race==='before-save')post();
    const data={turnId,attemptId,requestId,reply:{bubbles:[answer],...(attach&&{desktopNote:'Remember your ticket.'}),
      ...(reaction&&{reaction:'❤️'}),...(withInsights&&{insights})}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.route('**/api/v1/business/page',route=>{
    const request=route.request();
    if(request.method()==='PUT'&&request.postDataJSON().changes.some(c=>c.type==='messages'&&JSON.stringify(c).includes(answer))){
      if(++puts===1&&race!=='before-save'){
        post();
        if(race==='with a changed reaction'){
          const {id,revision}=repo.conversations.list(role,1).items[0];
          repo.conversations.saveMessages(role,randomUUID(),{action:'edit',target:{id,revision},patch:{aiReaction:'🫶'}});
        }
        if(race==='with a changed profile'){
          repo.save('char',role,repo.get('char',role).revision,{chatInsights:{thought:'Newer thought.'}},randomUUID(),randomUUID());
        }
      }
    }
    return route.fallback();
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  let saved;
  if(detached){
    if(race==='before-save')post();
    const result={turnId,attemptId,requestId,reply:{bubbles:[answer],desktopNote:'Remember your ticket.'}};
    const task={path:'/api/v1/b2/private-chat',id:randomUUID(),status:200,type:'text/event-stream; charset=utf-8',
      context:{sourceId,turnId,attemptId,role,textHash:createHash('sha256').update(question).digest('hex')},
      body:'event: done\ndata: '+JSON.stringify(result)+'\n\n'};
    saved=await page.evaluate(data=>globalThis.snowRecoverTask(data),task);
  }else{
    const ack=page.waitForRequest(r=>r.url().endsWith('/token-bill/result')&&r.postDataJSON().task===requestId);
    await page.locator('#chatForm textarea[name=message]').fill(question);
    await page.locator('#chatForm .chat-send[type=submit]').tap();
    saved=(await ack).postDataJSON().outcome==='saved';
  }
  if(race!=='before-save')assert.deepEqual(failures.shift(),['/api/v1/business/page',409]);
  if(race==='with a changed reaction'){
    assert.equal(saved,false);
    assert.equal(calls,1);
    assert.equal(puts,1);
    assert.deepEqual(repo.conversations.list(role,10).items.map(row=>[row.profile.text,row.profile.aiReaction]),[[question,'🫶']]);
    assert.deepEqual(repo.life.read().collections['desktop-note'].map(row=>row.payload.text),[text]);
    assert.deepEqual(failures,[]);
    return;
  }
  if(race==='with a changed profile'){
    assert.equal(saved,false);
    assert.equal(calls,1);
    assert.equal(puts,1);
    assert.deepEqual(JSON.parse(repo.get('char',role).payload).chatInsights,{thought:'Newer thought.'});
    assert.deepEqual(repo.conversations.list(role,10).items.map(row=>row.profile.text),[question]);
    assert.deepEqual(repo.life.read().collections['desktop-note'].map(row=>row.payload.text),[text]);
    assert.deepEqual(failures,[]);
    return;
  }
  assert.equal(saved,true);
  assert.equal(calls,detached?0:1);
  assert.equal(puts,race==='before-save'?1:2);
  assert.equal(repo.conversations.list(role,10).items[0].profile.aiReaction,reaction?'❤️':undefined);
  if(withInsights)assert.deepEqual(JSON.parse(repo.get('char',role).payload).chatInsights,insights);
  assert.deepEqual(repo.conversations.list(role,10).items.map(row=>row.profile.text),['Is the train late?',answer]);
  assert.deepEqual(repo.life.read().collections['desktop-note'].map(row=>row.payload.text),[text]);
  assert.deepEqual(failures,[]);
});
