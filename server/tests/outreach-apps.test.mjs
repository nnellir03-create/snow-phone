import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {pendingCare} from './dream-care-fixture.mjs';
import {outreachApps} from '../dist/core/outreach-apps.js';

const now=Date.parse('2032-03-28T23:30:00Z'),zone='Asia/Shanghai',day='2032-03-29';
const names=apps=>apps.definitions.map(tool=>tool.name).sort();
const call=(name,args={})=>({name,arguments:args,callId:'test'});
function fixture(t,{loaded=true}={}){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const grants=repo.appGrants(true);
  repo.db.prepare("INSERT INTO imports(digest,summary,apps_summary,life_summary,social_summary) VALUES('mock','{}','{}',?,?)")
    .run(loaded?'{}':null,loaded?'{}':null);
  let revision=0;
  const settings=(behavior4=true,toggle0=true)=>{
    revision=repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{toggle0,behavior4}}).revision;
  };
  settings();
  const character=(role,enabled=true)=>repo.save('char',role,repo.get('char',role)?.revision??0,
    {name:role,permissions:{0:enabled}},randomUUID(),randomUUID());
  const calendar=(role,id,title,expectedRevision=0)=>repo.life.fromPage(randomUUID(),[
    {domain:'calendar',action:'save',role,id,expectedRevision,payload:{date:day,time:'09:00',title}}]);
  const garden={dream:{active:{species:'pinkrose',started:now-3*86400000,
    days:['2032-03-27','2032-03-28',day].map((day,i)=>({day,user:{task:'water',at:now-(2-i)*86400000}}))}}};
  for(const role of ['a','b'])character(role);
  if(loaded){
    for(const role of ['a','b']){
      calendar(role,role+'-event',role+' 原文');
      const text=['00','05','08','11','14','17','20','23'].map(h=>h+':00 '+role+' '+h+' 时段').join('\n');
      repo.life.fromPage(randomUUID(),[{domain:'schedule',role,id:role,expectedRevision:0,action:'save',payload:{day,text}}]);
    }
    calendar(null,'shared','private');
    repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:0,value:{acceptedAt:1,garden}});
  }
  const open=(role='a',clock=now,tz=zone)=>outreachApps(repo,role,tz,clock);
  return {repo,grants,settings,character,calendar,open,garden};
}

test('A proactive turn can inspect only today’s unlocked activity and its saved shared plant',t=>{
  const {repo,open,garden}=fixture(t);
  const apps=open();
  assert.deepEqual(names(apps),['get_character_schedule','get_garden_status','get_garden_tasks']);
  assert.deepEqual(apps.read(call('get_character_schedule')),{status:'ok',data:{activity:'a 05 时段'}});
  assert.deepEqual(apps.read(call('get_garden_status')),{status:'ok',data:{
    species:'pinkrose',health:100,care:3,careGoal:7,source:'saved_state'}});
  const {tasks}=apps.read(call('get_garden_tasks')).data;
  assert.deepEqual(tasks,[{task:'care',goal:1,completed:1}]);
  assert.ok(tasks.every(task=>task.completed===1));
  assert.deepEqual(repo.social.read('a','garden').couples[0].payload.garden,garden);
  assert.deepEqual(names(open('b')),['get_character_schedule']);
  assert.deepEqual(names(open('b',now+86400000)),[]);
  assert.throws(()=>apps.read(call('get_calendar_events',{startDate:day,endDate:day})));
  assert.throws(()=>apps.read(call('tend_shared_plant',{task:'water'})));
  assert.throws(()=>apps.read(call('get_character_schedule',{role:'b'})));
});

test('Calendar tools use browser-local dates and never return user-only or other role entries',t=>{
  const {grants,calendar,open}=fixture(t);
  grants.allow('a','calendar.read');
  const apps=open();
  const expected={status:'ok',data:{events:[{date:day,time:'09:00',title:'a 原文'}]},truncated:false};
  assert.deepEqual(apps.read(call('get_upcoming_events',{days:1})),expected);
  assert.deepEqual(apps.read(call('get_calendar_events',{startDate:day,endDate:day})),expected);
  assert.throws(()=>apps.read(call('get_calendar_events',{startDate:day,endDate:'2032-05-12'})));
  assert.throws(()=>apps.read(call('get_upcoming_events',{days:15})));
  assert.deepEqual(names(open('b')),['get_character_schedule']);
  calendar('b','b-event','other role edit',1);
  apps.verify();
  calendar('a','a-event','changed',1);
  assert.throws(()=>apps.verify());
});

for(const [label,revoke] of [
  ['durable role permission',({grants})=>grants.remove('a','garden.read')],
  ['a revoke followed by a re-grant',({grants})=>{grants.remove('a','garden.read');grants.allow('a','garden.read')}],
  ['the app tool switch',({settings})=>settings(false)],
  ['the global outreach switch',({settings})=>settings(true,false)],
  ['the character outreach switch',({character})=>character('a',false)]
])test('Outreach invalidates pending tool results after changes to '+label,t=>{
  const f=fixture(t),apps=f.open();
  assert.ok(apps.read(call('get_garden_status')));
  revoke(f);
  assert.throws(()=>apps.verify());
  assert.throws(()=>apps.read(call('get_garden_status')));
});

test('No saved app sources, missing roles, invalid zones and disabled behavior offer no tools',t=>{
  const {open,grants}=fixture(t,{loaded:false});
  grants.allow('a','calendar.read');
  assert.deepEqual(names(open()),[]);
  assert.deepEqual(names(open('missing')),[]);
  assert.deepEqual(names(outreachApps({},'a',zone,now)),[]);
  const f=fixture(t);
  assert.deepEqual(names(f.open('a',now,'not-a-zone')),[]);
  f.settings(false);
  assert.deepEqual(names(f.open()),[]);
  assert.throws(()=>f.open().read(call('get_garden_status')));
});

test('Only a live proactive turn may stage a signed note, never on a refusal or after a revoke',t=>{
  const {repo,grants}=fixture(t);
  const actions=text=>outreachApps(repo,'a',zone,now,{owner:'session',history:[{author:'user',text}]});
  assert.ok(!names(actions('Tomorrow')).includes('create_signed_note'));
  grants.allow('a','notes.read');
  assert.ok(!names(outreachApps(repo,'a',zone,now)).includes('create_signed_note'));
  assert.ok(!names(actions('不要记录')).includes('create_signed_note'));
  const turn=actions('明天要带泳帽');
  assert.ok(names(turn).includes('create_signed_note'));
  const note=call('create_signed_note',{title:'明天',text:'要带泳帽'});
  assert.throws(()=>turn.read(call(note.name,{...note.arguments,authorRole:'b'})));
  assert.equal(turn.read(note).status,'pending_delivery');
  assert.throws(()=>turn.read(note));
  grants.remove('a','notes.read');
  grants.allow('a','notes.read');
  assert.throws(()=>turn.verify());
  assert.throws(()=>turn.delivery(randomUUID()));
});

test('A care proposal is bound to the accepted Dream plant, session and unfilled character day',t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const {repo,open,garden}=fixture(t);
  assert.ok(!names(open()).includes('tend_shared_plant'));
  const changed=pendingCare(repo,zone,day);
  changed.garden.journal={pinkrose:{count:101}};
  assert.equal(changed.consume(),false);
  const forged=pendingCare(repo,zone,day);
  assert.equal(forged.service.consume(forged.receipt.id,'session','a',garden),false);
  const {service,request,receipt,consume}=pendingCare(repo,zone,day);
  assert.equal(receipt.started,garden.dream.active.started);
  assert.throws(()=>service.care({...request,task:'harvest'},'session'));
  assert.equal(service.consume(receipt.id,'other','a'),false);
  assert.equal(service.consume(receipt.id,'session','b'),false);
  assert.equal(consume(),true);
  assert.equal(consume(),false);
  assert.deepEqual(repo.social.read('a','garden').couples[0].payload.garden,garden);
  garden.dream.active.days.at(-1).char={task:'water',at:now};
  repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:1,value:{acceptedAt:1,garden}});
  assert.deepEqual(service.care(request,'session'),{});
});

test('Recent proactive reads keep names only within an authorized session and role',t=>{
  const {repo,grants}=fixture(t);
  const open=(owner='one',role='a',offset=0)=>outreachApps(repo,role,zone,now+offset,undefined,owner);
  assert.deepEqual(open().firstReads,[]);
  open().read(call('get_character_schedule'));
  open().read(call('get_garden_status'));
  assert.deepEqual(open().firstReads,['get_garden_status','get_character_schedule']);
  assert.deepEqual(open('two').firstReads,[]);
  assert.deepEqual(open('one','b').firstReads,[]);
  assert.deepEqual(open('one','a',3600001).firstReads,[]);
  grants.remove('a','garden.read');
  assert.deepEqual(open().firstReads,['get_character_schedule']);
});

test('Each proactive read expires independently an hour after its own use',t=>{
  const {repo}=fixture(t);
  const open=minutes=>outreachApps(repo,'a',zone,now+minutes*60000,undefined,'one');
  open(0).read(call('get_garden_status'));
  open(50).read(call('get_character_schedule'));
  assert.deepEqual(open(59).firstReads,['get_character_schedule','get_garden_status']);
  assert.deepEqual(open(60).firstReads,['get_character_schedule']);
  assert.deepEqual(open(70).firstReads,['get_character_schedule']);
  open(80).read(call('get_garden_status'));
  assert.deepEqual(open(110).firstReads,['get_garden_status']);
  assert.deepEqual(open(140).firstReads,[]);
});
