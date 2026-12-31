import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {notificationCalendar} from '../dist/core/notification-events.js';
import {advanceWake,newWake} from '../dist/core/wake-policy.js';
import {WakeService} from '../dist/core/wake-service.js';
import {SenseAccess} from '../dist/core/sense.js';
import {SenseJournal} from '../dist/core/sense-store.js';

const zone='Asia/Shanghai',day='2032-04-10',now=Date.parse(day+'T01:00:00Z'),minute=60000;
function fixture(t){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const grants=repo.appGrants(true);
  repo.db.exec("INSERT INTO imports(digest,summary,apps_summary,life_summary,social_summary,conversation_summary) VALUES('mock','{}','{}','{}','{}','{}')");
  let revision=0;
  function settings(flags={}){
    const value={toggle0:true,behavior4:true,behavior0:true,behavior2:true,...flags};
    revision=repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value}).revision;
  }
  settings();
  function character(role,on=true,memory=true){
    repo.save('char',role,repo.get('char',role)?.revision??0,{name:role,permissions:{0:on,13:memory,14:true}},randomUUID(),randomUUID());
  }
  for(const role of ['a','b'])character(role);
  const save=(domain,role,id,payload)=>repo.life.fromPage(randomUUID(),[
    {domain,role,id,action:'save',expectedRevision:0,payload}]);
  const event=(role,id,opts={})=>save('calendar',role,id,{title:'secret calendar',date:day,time:'09:00',...opts});
  const read=(at=now,role='a',tz=zone)=>repo.wakeInput(role,tz,at);
  const message=(role,author,at,kind='text',more={})=>{
    repo.db.prepare(`INSERT INTO messages (id,role_id,ordinal,revision,author,turn_id,attempt_id,payload)
      VALUES(?,?,(SELECT count(*) FROM messages),1,?,?,?,?)`)
      .run(randomUUID(),role,author,'turn','attempt',JSON.stringify({createdAt:at,kind,text:'secret chat',...more}));
  };
  return {repo,grants,read,event,settings,character,save,message};
}

test('local calendar and reminder events are exact, role scoped, payload free, read only, and independent of user notifications',t=>{
  const {repo,grants,read,event,settings,character}=fixture(t);
  event('a','private-1',{date:'2031-04-10',repeat:'yearly'});
  event('a','private-2',{date:'2032-03-10',repeat:'monthly',time:'',reminder:true});
  event('a','future',{time:'09:01'});
  event('b','private-3');
  event(null,'private-4');
  assert.deepEqual(read().events,[]);
  grants.allow('a','calendar.read');
  const alerts=()=>notificationCalendar(repo.db,zone,now-minute,now);
  const before=alerts();
  const changes=()=>repo.db.prepare('SELECT total_changes() AS n').get().n;
  const n=changes();
  const result=read();
  assert.deepEqual(result.events.map(e=>e.kind).sort(),['calendar','reminder']);
  assert.ok(result.events.every(e=>e.at===now));
  assert.doesNotMatch(JSON.stringify(result),/secret|private/);
  assert.deepEqual(read(now+1).events,result.events);
  assert.deepEqual(read(now-1).events,[]);
  assert.deepEqual(read(now+4*minute).events,[]);
  const state=newWake(now-minute);
  const input={...result,active:true,since:now-minute,random:()=>1};
  const ids=[advanceWake(state,now,input).id,advanceWake(state,now,input).id];
  assert.equal(new Set(ids).size,2);
  assert.equal(advanceWake(state,now,input),undefined);
  assert.deepEqual(alerts(),before);
  assert.equal(changes(),n);
  assert.deepEqual(read(now,'b').events,[]);
  settings({behavior4:false});assert.deepEqual(read().events,[]);
  settings();character('a',false);assert.deepEqual(read().events,[]);
  character('a');grants.remove('a','calendar.read');assert.deepEqual(read().events,[]);
});
function liveCalendar(t,text='secret chat'){
  t.mock.timers.enable({apis:['Date'],now:now-minute});
  const {repo,grants,event,message}=fixture(t);
  grants.allow('a','calendar.read');message('a','user',now-2*minute,'text',{text});
  const wake=new WakeService(repo,{});
  t.after(()=>wake.close());
  const role='a',allow={enabled:true,rhythm:true,plan:true};
  wake.configure({settings:{enabled:true,background:false,zone,quietStart:'',quietEnd:''},role,grants:allow});
  event(role,'first');
  event(role,'second',{title:'提醒：Private task'});
  return {repo,wake,role,allow,read:()=>wake.configure({role}).view};
}

test('reclassifying one calendar occurrence after delivery does not create a second request',t=>{
  const {repo,wake,role}=liveCalendar(t);
  t.mock.timers.tick(minute);
  const run=wake.take(role,now,now-minute,false);
  run.reserve(50,50);assert.ok(run.dispatch());run.finish('skip');
  repo.life.fromPage(randomUUID(),[{domain:'calendar',role,id:'first',action:'save',expectedRevision:1,
    payload:{title:'提醒：Same occurrence',date:day,time:'09:00'}}]);
  t.mock.timers.tick(30000);
  assert.equal(wake.takeWithSense(role,Date.now(),now-minute),undefined);
  assert.equal(wake.configure({role}).usage.requests,1);
});

test('calendar and reminder due with a device observation share its authorized decision',t=>{
  const {wake,role}=liveCalendar(t);t.mock.timers.tick(minute);
  const run=wake.takeWithSense(role,now,now-minute);
  assert.ok(run);
  assert.deepEqual([run.opportunity,...run.opportunity.companions].map(x=>x.kind).sort(),['calendar','reminder']);
  assert.equal(run.current(),true);
  run.reserve(100,100);assert.equal(run.dispatch(),true);run.finish('skip');
  const history=wake.configure({role}).view.history;
  assert.deepEqual(history.filter(x=>x.kind!=='result').map(x=>x.kind).sort(),['calendar','reminder','sense']);
  assert.equal(history.filter(x=>x.kind==='result').length,1);
  assert.equal(wake.take(role,now,now-minute,false),undefined);
});
test('a delayed authorized calendar poll records missed events once without replaying either source',t=>{
  const {wake,role,read}=liveCalendar(t);t.mock.timers.tick(7*minute);
  for(let i=0;i<2;i++)assert.equal(wake.take(role,Date.now(),now-minute,false),undefined);
  assert.deepEqual(read().history.filter(x=>x.kind==='missed').map(x=>x.detail).sort(),['calendar','reminder']);
  assert.equal(read().missed.length,0);
});
test('a private message stays protected when its author is stored only in the message column',t=>{
  const {wake,role}=liveCalendar(t);
  const turn=wake.turn(role);
  assert.equal(turn.rhythm,false);
  assert.equal(turn.complete({action:'source',source:'sense',enabled:false,minutes:5,reason:'rest'}),false);
});

test('revoking rhythm controls cannot replay a calendar event muted when it arrived',t=>{
  const {wake,role,allow,read}=liveCalendar(t,'Good morning');
  for(const source of ['calendar','reminder'])assert.equal(wake.turn(role).complete({action:'source',source,enabled:false,minutes:2,reason:'Quiet'}),true);
  t.mock.timers.tick(minute+1000);
  wake.configure({role,grants:{...allow,rhythm:false}});
  t.mock.method(Math,'random',()=>.99);
  assert.equal(wake.take(role,Date.now(),now-minute,false),undefined);
  assert.equal(read().history.filter(x=>x.kind==='policy_suppressed').length,2);
});

test('DST skips a nonexistent local minute, uses only the first repeated minute and respects the 120-second window',t=>{
  const {read,grants,event}=fixture(t);
  grants.allow('a','calendar.read');
  event('a','spring',{date:'2026-03-08',time:'02:30'});
  event('a','fall',{date:'2026-11-01',time:'01:30'});
  const check=iso=>read(Date.parse(iso),'a','America/New_York').events.length;
  assert.equal(check('2026-03-08T07:30:00Z'),0);
  assert.equal(check('2026-11-01T05:32:00Z'),1);
  assert.equal(check('2026-11-01T05:32:00.001Z'),0);
  assert.equal(check('2026-11-01T06:30:00Z'),0);
  assert.deepEqual(read(now,'a','invalid zone').events,[]);
});
test('calendar and reminder dispatch guards reject source changes, a revoke followed by re-grant, and unrelated IDs',t=>{
  const {repo,grants,read,event}=fixture(t);
  grants.allow('a','calendar.read');
  event('a','task',{reminder:true});
  const [entry]=read().events;
  const bind=()=>repo.wakeSourceCurrent('a',zone,now,entry);
  const current=bind();
  assert.equal(current(),true);
  assert.equal(repo.wakeSourceCurrent('b',zone,now,entry)(),false);
  assert.equal(repo.wakeSourceCurrent('a',zone,now,{...entry,id:'bogus'})(),false);
  grants.remove('a','calendar.read');
  assert.equal(current(),false);
  grants.allow('a','calendar.read');
  assert.equal(current(),false);
  const next=bind();
  assert.equal(next(),true);
  repo.life.fromPage(randomUUID(),[{domain:'calendar',role:'a',id:'task',action:'save',expectedRevision:1,
    payload:{title:'Change time',date:day,time:'09:30',reminder:true}}]);
  assert.equal(next(),false);
  assert.equal(bind()(),false);
});
test('a suppressed device event is never offered after the source opens, even on a later poll or a different device tab',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const {repo,message}=fixture(t);
  message('a','user',now-minute,'text',{text:'Good morning'});
  const wake=new WakeService(repo,{});
  t.after(()=>wake.close());
  wake.configure({settings:{enabled:true,background:false,zone,quietStart:'',quietEnd:'',dailyRequests:20,dailyTokens:100000},
    role:'a',grants:{enabled:true,rhythm:true,plan:true}});
  const journal=new SenseJournal(()=>Date.now());
  const sense=new SenseAccess({peek:()=>({journal})},'owner',repo,()=>true);
  assert.equal(wake.turn('a').complete({action:'source',source:'sense',enabled:false,minutes:5,reason:'rest'}),true);
  const observe=at=>journal.add({kind:'sleep',at,source:'xiaomi',data:{napMinutes:22}});
  t.mock.timers.tick(minute);
  observe(now-minute);
  t.mock.timers.tick(30*minute);
  // Roll the expired control into history, as a regular poll would.
  wake.take('a',Date.now(),now,false);
  assert.equal(wake.canSense('a'),true);
  assert.equal(sense.due('a',now),false);
  const sent=sense.dispatched('a');
  assert.equal(await journal.decide('a',()=>assert.fail('replayed suppressed event'),now,sent),undefined);
  assert.equal(sense.due('b',now),true);
  assert.equal(journal.summary().records.sleep.length,1);
  observe(Date.now());
  assert.equal(sense.due('a',now),true);
  assert.equal(await journal.decide('a',async events=>events.length,now,sent),1);
});
test('current schedule and retired pots use live app grants and never create or complete a task',t=>{
  const {repo,read,grants,save,settings}=fixture(t);
  const text=['00','05','08','11','14','17','20','23'].map(h=>h+':00 '+(h==='08'?'In a meeting':'Free time')).join('\n');
  save('schedule','a','a',{day,text});
  const active={slot:0,started:now-5000,done:'',species:'lemon',care:3,health:73,careLog:[]};
  repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:0,value:{acceptedAt:1,garden:{active}}});
  assert.deepEqual(read().signals,{schedule:.3});
  assert.deepEqual(read(now+3*60*minute).signals,{schedule:1.2});
  assert.deepEqual(read(now+24*60*minute).signals,{});
  assert.deepEqual(read(now,'b').signals,{});
  grants.remove('a','garden.read');assert.deepEqual(read().signals,{schedule:.3});
  grants.remove('a','character.schedule.read');assert.deepEqual(read().signals,{});
  settings({toggle0:false});assert.deepEqual(read().signals,{});
  assert.deepEqual(repo.social.read('a','garden').couples[0].payload.garden.active,active);
});
test('an opted-in Dream Garden contributes only an authorized unfinished day without visiting or changing the plant',t=>{
  const {repo,read,grants}=fixture(t);
  function plant(enabled,days=[]){
    const garden={dream:{enabled,active:{started:now-5000,species:'pinkrose',days}}};
    const revision=repo.social.read('a','garden').couples[0]?.revision??0;
    repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:revision,
      value:{acceptedAt:1,garden}});
    return garden;
  }
  grants.allow('a','garden.read');
  plant(false);
  assert.deepEqual(read().signals,{});
  const saved=plant(true);
  assert.deepEqual(read().signals,{activity:1.15});
  assert.deepEqual(read(now,'b').signals,{});
  assert.deepEqual(repo.social.read('a','garden').couples[0].payload.garden,saved);
  plant(true,[{day,user:{task:'water',at:now-1}}]);
  assert.deepEqual(read().signals,{});
  assert.deepEqual(read(now+24*60*minute).signals,{activity:1.15});
  grants.remove('a','garden.read');
  assert.deepEqual(read(now+24*60*minute).signals,{});
});
test('Only explicit schedule activities supply a numeric influence across supported languages',t=>{
  const {grants,save,read}=fixture(t);
  const periods=[
    ['00','睡眠中',.12],['05','회의 중',.3],['08','正在学习',.65],['11','休憩中',1.2],
    ['14','Working on a novel',.65],['17','工作还没开始'],['20','Meeting canceled'],['23','休息还是学习？']
  ];
  save('schedule','a','a',{day,text:periods.map(([hour,label])=>hour+':00 '+label).join('\n')});
  for(const [hour,label,value] of periods){
    const input=read(Date.parse(day+'T'+hour+':00:00+08:00'));
    assert.deepEqual(input.signals,value===undefined?{}:{schedule:value},label);
    assert.ok(!JSON.stringify(input).includes(label));
  }
  grants.remove('a','character.schedule.read');
  assert.deepEqual(read().signals,{});
});
test('timestamps suppress recent contact and each unanswered outreach reduces the rate until the user replies',t=>{
  const {read,message,character}=fixture(t);
  message('b','char',now,'proactive');
  assert.deepEqual(read().signals,{});
  message('a','user',now-360*minute);
  const baseline=read().signals.interaction;
  assert.ok(baseline>.99);
  message('a','char',now-358*minute,'proactive');
  message('a','char',now-357*minute,'proactive');
  message('a','user',now-20*minute,'text',{revoked:true});
  assert.ok(read().signals.interaction<.25);
  message('a','user',now);
  assert.ok(read().signals.interaction<.16);
  assert.ok(read(now+120*minute).signals.interaction>.99);
  character('a',false);
  assert.deepEqual(read(),{signals:{},events:[]});
});
test('only a confirmed and still authorized care receipt provides a transient memory cooldown',t=>{
  const {repo,read,settings,character,message}=fixture(t);
  const db=repo.enableMemory();
  db.prepare('INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)').run('a',randomUUID());
  db.prepare('INSERT INTO memory_settings VALUES(?,?)').run('a',JSON.stringify({read:true,retrieve:true,stage:{enabled:true,care:true}}));
  db.prepare('INSERT INTO memory_concerns VALUES(?,?,?,?,?,?)').run('a','secret topic','attempt','turn',now-1000,now);
  assert.equal(read().signals.memory,undefined);
  message('a','char',now);
  assert.equal(read().signals.memory,.75);
  assert.doesNotMatch(JSON.stringify(read()),/secret/);
  assert.equal(read(now+61*minute).signals.memory,undefined);
  settings({behavior0:false});assert.equal(read().signals.memory,undefined);
  settings({behavior2:false});assert.equal(read().signals.memory,undefined);
  settings();character('a',true,false);assert.equal(read().signals.memory,undefined);
  character('a');
  db.exec("UPDATE memory_settings SET value=json_set(value,'$.stage.care',json('false'))");
  assert.equal(read().signals.memory,undefined);
});

test('deleting the first proactive bubble retains a single unanswered delivery',t=>{
  const {repo,read}=fixture(t);
  const messages=['first','second','third'].map(id=>({id,profile:{id,author:'char',kind:'proactive',
    text:id,deliveryId:'first',createdAt:now-120*minute}}));
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages});
  const before=read().signals.interaction;
  repo.conversations.saveMessages('a',randomUUID(),{action:'delete',target:{id:'first',revision:1}});
  assert.equal(read().signals.interaction,before);
});

test('three deliveries decay independently and a new user message restores interaction',t=>{
  const {repo,read}=fixture(t);
  const at=now-120*minute;
  for(let i=1;i<=3;i++){
    const deliveryId='d'+i;
    const messages=[deliveryId,'tail'+i].map(id=>({id,profile:{id,role:'a',author:'char',kind:'proactive',deliveryId,text:'same',createdAt:at}}));
    repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages});
    assert.ok(Math.abs(read().signals.interaction-2**-i)<.001);
  }
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:'reply',profile:{author:'user',text:'reply',createdAt:at+1}}]});
  assert.ok(read().signals.interaction>.99);
});

test('regenerating a proactive delivery replaces all its rows and invalidates old references',t=>{
  const {repo}=fixture(t),chat=repo.conversations;
  const put=cmd=>chat.saveMessages('a',randomUUID(),cmd);
  put({action:'append',messages:[{id:'u',profile:{author:'user',text:'Start',turnId:'t',createdAt:now-3000}}]});
  put({action:'append',messages:['a1','a2'].map(id=>({id,profile:{author:'char',text:id,deliveryId:'a1',kind:'proactive',createdAt:now-2000}}))});
  const command={action:'regenerate',source:{id:'u',revision:1},replaces:['a1','a2'].map(id=>({id,revision:1})),
    messages:[{id:'a1',profile:{author:'char',turnId:'t',attemptId:'v2',text:'new',createdAt:now}}]};
  assert.throws(()=>put({...command,replaces:command.replaces.slice(0,1)}));
  put(command);
  const rows=chat.list('a',10).items;
  assert.deepEqual(rows.map(m=>m.profile.text),['Start','new']);
  assert.equal(rows[1].profile.deliveryId,undefined);
  assert.throws(()=>put({action:'append',messages:[{id:'u2',profile:{author:'user',text:'reply',quotes:[{id:'a1'}]}}]}));
});
