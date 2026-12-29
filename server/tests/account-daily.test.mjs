import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountClient} from '../dist/core/account-page.js';
import Fastify from 'fastify';
import {readFileSync} from 'node:fs';
import {phoneFactory,phoneSource} from './schedule-fixture.mjs';
import {runInNewContext} from 'node:vm';
import {registerAccounts} from '../dist/core/accounts.js';

const schedule=['00','05','08','11','14','17','20','23'].map(h=>h+':00 walk').join('\n');
const day='2026-06-02',yesterday='2026-06-01';
const morning=new Date(day+'T08:00:00').getTime();
async function fixture(t){
  t.mock.timers.enable({apis:['Date'],now:morning});
  const origin='https://phone.example',app=Fastify();
  let code;
  registerAccounts(app,{file:':memory:',origin,deliver:async(_email,_purpose,value)=>{code=value}});
  t.after(()=>app.close());
  let cookie='';
  async function post(action,payload){
    const r=await app.inject({method:'POST',url:'/api/accounts/'+action,headers:{origin,host:'phone.example',cookie},payload});
    assert.equal(r.statusCode,200,r.body);
    if(action==='login')cookie=r.headers['set-cookie'].split(';')[0];
    return r.json();
  }
  const email='daily@example.org',credentials={username:'daily01',password:'synthetic passphrase'};
  await post('code',{email,purpose:'register'});
  await post('register',{...credentials,email,code});
  await post('login',credentials);
  const claim=(role,kind,time,options={})=>post('claim',{role,kind,time,...options});
  const requests=[];
  function tab(){
    const char={id:'a',permissions:{11:true,12:true}};
    const ctx={Date,AbortSignal,TextEncoder,navigator:{onLine:true},URLSearchParams,location:{search:''},accountMode:true,
      SnowPhoneModelClient:{},state:{roles:[char],settings:{}},route:{page:'home',roleId:'a'},addEventListener(){},
      modelConversation:()=>[{text:'hello',author:'user',createdAt:morning-12*3600000}],
      localDay:d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'),
      legacyStore:{readState:()=>({roles:[]})},requestGlobalText:async scene=>{requests.push(scene);return scene==='character-schedule'?schedule:'diary'},
      name:()=> 'A',textPersona:x=>x,textResponseLanguage:()=>({}),save:async()=>true,user:"synthetic",load:()=>({active:["a"],a:{}}),send:async(url,init)=>({ok:true,json:()=>post(url.split('/').at(-1),JSON.parse(init.body))})};
    ctx.saveState=async({dailyUpdate:{char,kind,entry,current}})=>{
      if(!current()||!await ctx.save())return false;
      char.chatDaily=ctx.withDailyEntry(char,kind,entry);
      return true;
    };
    ctx.window=ctx;
    const postAccount=accountClient.slice(accountClient.indexOf('function postAccount('),accountClient.indexOf('const accountState='));
    runInNewContext(postAccount+accountClient.slice(accountClient.indexOf('window.snowClaimDaily='),accountClient.indexOf('window.fetch=')),ctx);
    const scheduleApi=phoneFactory('schedule',ctx)(ctx),persona=phoneFactory('persona',ctx)(ctx);
    const daily=phoneFactory('daily-work',ctx)({...ctx,...scheduleApi,...persona,
      modelConversation:id=>ctx.modelConversation(id),requestGlobalText:(...args)=>ctx.requestGlobalText(...args),
      chatJobs:{has:id=>ctx.chatJobs.has(id)},save:()=>ctx.save()});
    Object.assign(ctx,daily);
    return {ctx,char,refresh:()=>ctx.refreshCharacterDaily(new Date(Date.now()))};
  }
  return {tab,claim,requests,post};
}

function timedDaily(tab){
  const {ctx,char}=tab();
  const after=ctx.dailyDates(new Date(Date.now()));
  ctx.state.messages=[];
  ctx.modelConversation=id=>[...ctx.state.messages.filter(m=>m.role===id),
    ...(ctx.state.callHistory??[]).filter(c=>c.role===id).flatMap(c=>c.turns)];
  Object.assign(ctx,{role:()=>char,permissionNames:[['schedule',11],['diary',12]],
    view:{querySelectorAll:()=>[],querySelector:()=>null},chatPlaybackApi:{},chatStaged:new Map(),
    chatQuoteDrafts:new Map(),chatRecordingDrafts:new Map(),draftQuotes:()=>[],
    pending:new Set(),sendingChat:new Set(),uuid:()=>String(Date.now()),phoneDialogs:{alert(){}},voiceAddressText:t=>t});
  ctx.legacyStore.readVersion=()=>({raw:ctx.state});
  ctx.legacyStore.withSaveLock=work=>work();
  ctx.legacyStore.commitRaw=async()=>({});
  const pageWrites=phoneFactory('persistence',ctx)({...ctx,legacy:{parseState:raw=>raw}},{ui:ctx});
  const {submitChat}=phoneFactory('chat-submit',ctx)({...ctx,save:()=>ctx.save()});
  return {ctx,char,
    tick:()=>ctx.refreshCharacterDaily(new Date(Date.now()),undefined,after),
    send:()=>submitChat({id:'chatForm',dataset:{}},{get:key=>key==='message'?'A new message':''}),
    allow:(key,enabled=true)=>pageWrites.changeRolePermission({dataset:{featureId:key===11?'schedule':'diary',permission:String(key)},checked:enabled})};
}

test('a saved chat can start this page’s missing schedule without backfilling yesterday or another role',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx,tick,send}=timedDaily(tab);
  ctx.state.roles.push({id:'b',permissions:{11:true,12:true}});
  ctx.state.messages.push({role:'b',author:'user',text:'Earlier',createdAt:morning-1},
    {role:'a',author:'user',text:'Yesterday',createdAt:morning-43200000},
    {role:'a',author:'user',text:'Old fast clock',createdAt:morning+1000});
  await tick();
  t.mock.timers.tick(60000);
  await tick();
  ctx.save=async()=>false;
  await send();
  await tick();
  assert.deepEqual(requests,[]);
  ctx.save=async()=>true;
  await send();
  await tick();
  await tick();
  assert.deepEqual(requests,['character-schedule']);
});

test('a timed read cannot start a second decision during the private turn that saved the new source',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx,send}=timedDaily(tab);
  const now=new Date(Date.now()),after=ctx.dailyDates(now);
  ctx.chatJobs=new Map([['a',{}]]);
  await send();
  await ctx.refreshCharacterDaily(now,undefined,after,[]);
  assert.deepEqual(requests,[]);
  ctx.chatJobs.clear();
  await ctx.refreshCharacterDaily(now,undefined,after,[]);
  assert.deepEqual(requests,['character-schedule']);
});

test('an omitted running task can retry its unsaved entry without generating again',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx,char}=tab(),now=new Date(Date.now()),after=ctx.dailyDates(now);
  ctx.chatJobs=new Map();
  let saves=0;
  ctx.save=async()=>++saves>1;
  await ctx.refreshCharacterDaily(now,undefined,after,[{kind:'schedule',role:'a',day}]);
  assert.equal(saves,1);
  await ctx.refreshCharacterDaily(now,undefined,after,[]);
  assert.equal(saves,2);
  assert.equal(char.chatDaily.schedule.text,schedule);
  assert.deepEqual(requests,['character-schedule']);
});

test('a private turn started during a retry read blocks the delayed claim',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx}=tab(),now=new Date(Date.now()),after=ctx.dailyDates(now);
  ctx.chatJobs=new Map();
  ctx.snowAccount={openedAt:now.getTime(),signal:new AbortController().signal};
  ctx.state.settings.behavior4=ctx.SnowPhoneModelClient.accountTools=true;
  const read=Promise.withResolvers();
  ctx.snowDailyRetries=()=>read.promise;
  let claims=0;
  ctx.snowClaimDaily=()=>{claims++;return {claimed:false};};
  const pending=ctx.refreshCharacterDaily(now,undefined,after,[]);
  ctx.chatJobs.set('a',{});
  read.resolve([{role:'a',kind:'schedule',day}]);
  await pending;
  assert.equal(claims,0);
  assert.deepEqual(requests,[]);
});

test('only a confirmed permission change can activate this page’s same-day schedule',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx,char,tick,allow}=timedDaily(tab);
  ctx.state.messages.push({role:'a',author:'user',text:'Earlier',createdAt:morning-1});
  char.permissions[11]=false;
  const commit=ctx.legacyStore.commitRaw;
  ctx.legacyStore.commitRaw=async()=>{throw Error('unconfirmed')};
  await allow(11);
  await tick();
  assert.equal(char.permissions[11],false);
  ctx.legacyStore.commitRaw=commit;
  await allow(11);
  assert.equal(char.permissions[11],true);
  await allow(11,false);
  await tick();
  assert.deepEqual(requests,[]);
  await allow(11);
  await tick();
  assert.deepEqual(requests,['character-schedule']);
});

test('granting access without usable history does not arm an old future message',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx,char,tick,allow}=timedDaily(tab);
  char.permissions[11]=false;
  ctx.state.messages.push({role:'a',author:'user',text:'Clock ahead',createdAt:morning+1000});
  await allow(11);
  t.mock.timers.tick(60000);
  await tick();
  assert.deepEqual(requests,[]);
});

test('only a committed archived call can make an empty role eligible on this page',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx,char,tick}=timedDaily(tab);
  const calls=phoneSource('calls');
  const start=calls.indexOf('if(callStarted||eventId){');
  const end=calls.indexOf("phone.querySelector('[data-action=extras]')",start);
  assert.ok(start>0&&end>start);
  const close=calls.slice(start,end);
  Object.assign(ctx,{char,callStarted:morning-1000,eventId:null,t:s=>s,preferences:{archive:false},
    sessionTurns:[{role:'user',text:'A call',createdAt:morning}]});
  runInNewContext('function finishCall(){'+close+'}',ctx);
  await ctx.finishCall();
  await tick();
  ctx.preferences.archive=true;
  ctx.save=async()=>false;
  await ctx.finishCall();
  await tick();
  assert.deepEqual(requests,[]);
  ctx.save=async()=>true;
  await ctx.finishCall();
  await tick();
  assert.deepEqual(requests,['character-schedule']);
});

test('an evening chat can start today’s diary but reopening or withdrawing the only new source cannot',async t=>{
  const {tab,requests}=await fixture(t);
  t.mock.timers.tick(13*3600000);
  const {ctx,char,tick,send}=timedDaily(tab);
  char.permissions[11]=false;
  ctx.state.messages.push({role:'a',author:'user',text:'Older',createdAt:morning});
  await send();
  ctx.state.messages.at(-1).revoked=true;
  await tick();
  await send();
  const other=timedDaily(tab);
  other.ctx.state.messages=ctx.state.messages;
  await other.tick();
  assert.deepEqual(requests,[]);
  await tick();
  assert.deepEqual(requests,['character-diary']);
});

test('reloading skips earlier failed daily claims but keeps failures from this page eligible',async t=>{
  const {claim,post}=await fixture(t);
  const options={day,mcp:true,zone:Intl.DateTimeFormat().resolvedOptions().timeZone};
  const time=new Date(day+'T00:00:00').getTime();
  async function fail(role){
    const {token}=await claim(role,'schedule',time,options);
    assert.ok(token);
    assert.equal((await claim(role,'schedule',time,{...options,result:'failed',token})).accepted,true);
  }
  await fail('before');
  const openedAt=Date.now();
  t.mock.timers.tick(1);
  await fail('after');
  t.mock.timers.tick(600000);
  const retry=body=>post('daily-retries',body);
  assert.deepEqual((await retry({})).tasks.map(x=>x.role),['before','after']);
  assert.deepEqual(await retry({openedAt}),{openedAt,tasks:[{role:'after',kind:'schedule',day}]});
  assert.deepEqual((await retry({openedAt:Date.now()})).tasks,[]);
});

test('a closed page cannot claim daily work, and closing the last tab stops the next task',async t=>{
  const {tab,requests}=await fixture(t);
  const closed=tab(),active=tab(),controller=new AbortController();
  closed.ctx.snowAccount={signal:AbortSignal.abort()};
  let claims=0;
  closed.ctx.snowClaimDaily=()=>{claims++;return {claimed:false};};
  await closed.refresh();
  assert.equal(claims,0);
  assert.deepEqual(requests,[]);
  active.ctx.snowAccount={signal:controller.signal};
  const generate=active.ctx.requestGlobalText;
  active.ctx.requestGlobalText=async scene=>{
    const reply=await generate(scene);
    controller.abort();
    return reply;
  };
  await active.refresh();
  assert.deepEqual(requests,['character-schedule']);
});

test('daily claims recover after morning login and serialize competing tabs',async t=>{
  const {tab,requests}=await fixture(t);
  const a=tab(),b=tab();
  await Promise.all([a.refresh(),b.refresh()]);
  assert.deepEqual(requests.sort(),['character-diary','character-schedule']);
  const saved=[a,b].map(x=>x.char.chatDaily);
  assert.ok(saved.some(d=>d?.schedule?.day===day));
  assert.ok(saved.some(d=>d?.diaries?.[0].day===yesterday));
  await tab().refresh();
  assert.equal(requests.length,2);
});

test('daily retry window survives refresh and stops after two sends',async t=>{
  const {tab}=await fixture(t);
  let sent=0;
  async function tick(){
    const a=tab();a.char.permissions[12]=false;
    a.ctx.requestGlobalText=async()=>{sent++;return 'bad format'};
    await a.refresh();
  }
  await tick();assert.equal(sent,1);
  t.mock.timers.tick(599999);await tick();assert.equal(sent,1);
  t.mock.timers.tick(1);await tick();assert.equal(sent,2);
  t.mock.timers.tick(600000);await tick();assert.equal(sent,2);
});

test('daily prechecks and retrying a failed save never send extra requests',async t=>{
  const {tab,requests}=await fixture(t);
  const a=tab();a.char.permissions[11]=false;
  const history=a.ctx.modelConversation;
  a.ctx.modelConversation=()=>[];await a.refresh();
  a.ctx.modelConversation=()=>[{...history()[0],text:'  '}];await a.refresh();
  assert.equal(requests.length,0);
  a.ctx.modelConversation=history;a.ctx.save=async()=>false;
  await a.refresh();assert.equal(requests.length,1);
  a.ctx.save=async()=>true;await a.refresh();
  assert.equal(a.char.chatDaily.diaries[0].text,'diary');
  assert.equal(requests.length,1);
});

test('lost response stays unknown until manual retry; only current receipt can finish',async t=>{
  const {tab,claim}=await fixture(t);
  let sent=0;
  const a=tab();a.char.permissions[11]=false;
  a.ctx.requestGlobalText=async()=>{sent++;throw Error('upstream_timeout')};
  await a.refresh();t.mock.timers.tick(600000);
  await a.refresh();assert.equal(sent,1);
  const due=new Date(yesterday+'T20:00:00').getTime();
  assert.equal((await claim('a','diary',due,{day:yesterday})).status,'unknown');
  const b=tab();b.char.permissions[11]=false;
  await b.ctx.refreshCharacterDaily(new Date(Date.now()),JSON.stringify(['a','diary',yesterday]));
  assert.equal(b.char.chatDaily.diaries.length,1);
  assert.equal((await claim('a','diary',due,{day:yesterday,manual:true})).status,'saved');
  const first=await claim('b','diary',due,{day:yesterday});
  t.mock.timers.tick(121000);
  const next=await claim('b','diary',due,{day:yesterday,manual:true});
  assert.ok(next.claimed);
  assert.equal((await claim('b','diary',due,{day:yesterday,token:first.token,result:'saved'})).accepted,false);
});

test('midnight and 20:00 change only the corresponding target',async t=>{
  const {tab,requests}=await fixture(t);
  const a=tab(),history=a.ctx.modelConversation();
  a.ctx.modelConversation=()=>[...history,{text:'today',createdAt:morning,author:'user'}];
  t.mock.timers.tick(new Date(day+'T19:59:59').getTime()-Date.now());
  await a.refresh();
  assert.equal(a.char.chatDaily.diaries[0].day,yesterday);
  t.mock.timers.tick(1000);await a.refresh();
  assert.equal(a.char.chatDaily.diaries[1].day,day);
  t.mock.timers.tick(4*3600000);await a.refresh();
  assert.equal(a.char.chatDaily.schedule.day,'2026-06-03');
  assert.equal(requests.length,4);
});

test('a gateway timeout wrapped as local 502 cannot trigger a paid retry',async t=>{
  const {tab}=await fixture(t);
  const core=readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8');
  let sent=0;
  const transport={location:{protocol:'http:',hostname:'127.0.0.1'},fetch:async()=>{
    sent++;
    return Response.json({error:{code:'upstream_failed',upstreamStatus:504}},{status:502});
  }};
  runInNewContext(core.slice(core.indexOf('  let csrf'),core.indexOf('  async function openSession')),transport);
  const a=tab();
  a.char.permissions[11]=false;
  a.ctx.requestGlobalText=()=>transport.send('/language/character-diary',{method:'POST'});
  await a.refresh();
  assert.equal(sent,1);
  t.mock.timers.tick(600000);
  await a.refresh();
  assert.equal(sent,1);
  assert.equal(runInNewContext('dailyUnknown.size',a.ctx),1);
});


function historical(tab,ages){
  const result=tab(),{ctx,char}=result;
  char.permissions[11]=false;
  ctx.state.settings.behavior4=true;
  ctx.SnowPhoneModelClient.accountTools=true;
  const at=age=>{const d=new Date(morning);d.setDate(d.getDate()-age);return d};
  ctx.modelConversation=id=>id==='a'?ages.map(age=>({role:'a',text:'source '+age,author:'user',createdAt:at(age).getTime()})):[];
  const date=age=>ctx.localDay(at(age));
  const run=(age,source='mcp')=>ctx.requestCharacterDaily(char,'diary',date(age),source,()=>{});
  return {...result,date,run};
}

test('day seven is eligible for a role, day eight is manual only and old entries keep their source day',async t=>{
  const {tab,requests}=await fixture(t);
  const {run,ctx,date,char}=historical(tab,[0,1,7,8,1000]);
  const inputs=[];
  ctx.requestGlobalText=async(scene,input)=>{requests.push(scene);inputs.push(input);return 'entry for '+input.app.day};
  assert.equal((await run(8)).status,'invalid');
  assert.equal((await run(6)).status,'no_history');
  assert.equal((await run(-1,'manual')).status,'invalid');
  assert.equal((await run(0)).status,'invalid');
  assert.equal((await run(7)).status,'saved');
  assert.equal((await run(8,'manual')).status,'saved');
  assert.equal((await run(1000,'manual')).status,'saved');
  assert.equal((await run(7,'manual')).status,'saved');
  assert.equal(requests.length,3);
  assert.deepEqual(inputs.map(x=>[x.app.day,x.history.length,x.history[0].text]),[7,8,1000].map(n=>[date(n),1,'source '+n]));
  assert.deepEqual(Array.from(char.chatDaily.diaries,d=>d.day).sort(),[date(1000),date(8),date(7)]);
});

test('two different automatic dates race across tabs, with independent normal and manual diaries',async t=>{
  const {tab,requests}=await fixture(t);
  const a=historical(tab,[1,2,3]),b=historical(tab,[1,2,3]);
  const statuses=await Promise.all([a.run(2),b.run(3)]);
  assert.deepEqual(statuses.map(r=>r.status).sort(),['quota','saved']);
  assert.equal((await historical(tab,[4]).run(4)).status,'quota');
  await a.refresh();
  assert.equal(requests.length,2);
  const other=statuses[0].status==='saved'?3:2;
  assert.equal((await b.run(other,'manual')).status,'saved');
  assert.equal(requests.length,3);
  t.mock.timers.tick(86400000);
  assert.equal((await historical(tab,[5]).run(5)).status,'saved');
});

test('manual fill at minute nine supersedes failed generation, automatic retry and later tool selection',async t=>{
  const {tab}=await fixture(t);
  const a=historical(tab,[1]);
  let sent=0;
  a.ctx.requestGlobalText=async()=>++sent===1?'   ':'manual result';
  await a.refresh();
  t.mock.timers.tick(540000);
  assert.equal((await a.run(1,'manual')).status,'saved');
  assert.equal(a.char.chatDaily.diaries[0].text,'manual result');
  t.mock.timers.tick(60000);
  await a.refresh();
  await a.run(1);
  const b=historical(tab,[1]);
  b.ctx.requestGlobalText=a.ctx.requestGlobalText;
  await b.run(1);
  assert.equal(sent,2);
});

test('daily tool refuses wrong role, old schedule, revoked permission and history disappearing during generation',async t=>{
  const {tab,requests}=await fixture(t);
  const {ctx,char,run,date}=historical(tab,[1,3]);
  char.permissions[11]=true;
  assert.equal((await ctx.requestCharacterDaily(char,'schedule',date(1),'mcp',()=>{})).status,'invalid');
  assert.equal((await ctx.requestCharacterDaily({...char,id:'b'},'diary',date(3),'mcp',()=>{})).status,'disabled');
  char.permissions[12]=false;
  assert.equal((await run(3)).status,'disabled');
  char.permissions[12]=true;
  assert.equal(requests.length,0);
  ctx.requestGlobalText=async()=>{char.permissions[12]=false;return 'revoked'};
  assert.notEqual((await run(3)).status,'saved');
  assert.equal(char.chatDaily,undefined);
  char.permissions[12]=true;
  ctx.requestGlobalText=async()=>{ctx.modelConversation=()=>[];return 'stale'};
  assert.notEqual((await run(1)).status,'saved');
  assert.equal(char.chatDaily,undefined);
});


test('explicit manual request bypasses the automatic ten minute cooldown for a failed normal task',async t=>{
  const {tab}=await fixture(t);
  const a=tab();
  a.char.permissions[11]=false;
  let sent=0;
  a.ctx.requestGlobalText=async()=>++sent===1?'  ':'recovered';
  await a.refresh();
  t.mock.timers.tick(540000);
  await a.ctx.refreshCharacterDaily(new Date(Date.now()),JSON.stringify(['a','diary',yesterday]));
  assert.equal(sent,2);
  assert.equal(a.char.chatDaily.diaries[0].text,'recovered');
  t.mock.timers.tick(60000);
  await a.refresh();
  assert.equal(sent,2);
});


test('failed historical choice retries once after reload but stops after manual recovery',async t=>{
  const {tab}=await fixture(t);
  let sent=0;
  const fresh=()=>{
    const a=historical(tab,[2,3]);
    a.ctx.requestGlobalText=async()=>{sent++;return ''};
    return a;
  };
  const first=fresh();
  assert.equal((await first.run(2)).status,'failed');
  t.mock.timers.tick(599999);await fresh().refresh();
  assert.equal(sent,1);
  t.mock.timers.tick(1);await fresh().refresh();
  assert.equal(sent,2);
  t.mock.timers.tick(600000);await fresh().refresh();
  assert.equal(sent,2);
  const other=fresh();
  assert.equal((await other.run(3)).status,'failed');
  t.mock.timers.tick(540000);
  const manual=fresh();
  manual.ctx.requestGlobalText=async()=>{sent++;return 'manual'};
  assert.equal((await manual.run(3,'manual')).status,'saved');
  t.mock.timers.tick(60000);await fresh().refresh();
  assert.equal((await fresh().run(3)).status,'saved');
  assert.equal(sent,4);
});

test('a historical timeout needs deliberate confirmation, including in a fresh tab',async t=>{
  const {tab,requests}=await fixture(t);
  const a=historical(tab,[5]);
  a.ctx.requestGlobalText=async()=>{throw Error('upstream_timeout')};
  assert.equal((await a.run(5)).status,'unknown');
  t.mock.timers.tick(610000);
  const b=historical(tab,[5]);
  await b.refresh();
  assert.equal((await b.run(5)).status,'unknown');
  assert.equal((await b.run(5,'manual')).status,'unknown');
  assert.equal(requests.length,0);
  assert.equal((await b.ctx.requestCharacterDaily(b.char,'diary',b.date(5),'manual',undefined,undefined,true)).created,true);
  assert.equal(requests.length,1);
});

test('account claim enforces calendar window, role-specific allowance and token ownership',async t=>{
  const {claim}=await fixture(t);
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const issue=(role,kind,day,extra={})=>claim(role,kind,new Date(day+'T'+(kind==='schedule'?'00':'20')+':00:00').getTime(),
    {day,zone,mcp:true,...extra});
  const seven='2026-05-26',eight='2026-05-25';
  assert.equal((await issue('a','schedule',yesterday)).claimed,false);
  assert.equal((await issue('a','diary',eight)).claimed,false);
  assert.equal((await issue('a','diary',day)).claimed,false);
  assert.equal((await issue('a','diary',seven,{manual:true})).claimed,false);
  const first=await issue('a','diary',seven);
  assert.ok(first.token);
  assert.equal((await issue('b','diary',seven,{token:first.token,result:'saved'})).accepted,false);
  assert.ok((await issue('b','diary',seven)).claimed);
  assert.equal((await issue('a','diary',seven,{token:first.token,result:'saved'})).accepted,true);
  assert.equal((await issue('a','diary','2026-05-30')).status,'quota');
  assert.ok((await issue('a','diary',yesterday)).claimed);
  assert.ok((await issue('a','diary',eight,{manual:true,mcp:false})).claimed);
});

for(const enabled of [false,true])test('Manual schedule uses only permitted local timing '+enabled,async t=>{
  const {tab}=await fixture(t);
  const {ctx,char}=tab();
  ctx.state.settings.behavior2=enabled;
  ctx.modelConversation=()=>[{text:'Still here',author:'user',createdAt:morning-60000}];
  let request;
  ctx.requestGlobalText=async(_scene,input)=>{request=input;return schedule};
  assert.equal((await ctx.requestCharacterDaily(char,'schedule',day,'manual')).status,'saved');
  assert.equal(request.history.at(-1).text,'Still here');
  assert.equal(request.app.localTime,enabled?'08:00':undefined);
  assert.equal(request.app.lastMessageAt,enabled?day+' 07:59':undefined);
});
