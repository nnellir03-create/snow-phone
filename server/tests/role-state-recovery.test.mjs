import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {accountDaily} from '../dist/core/account-daily.js';
import {outreachApps} from '../dist/core/outreach-apps.js';
import {chatTasks} from '../dist/core/role-state.js';

const day='2026-06-02',zone='UTC',now=Date.parse(day+'T13:59:59Z');
const task={role:'a',kind:'schedule',day,time:Date.parse(day),zone,mcp:true};
const schedule=['00','05','08','11','14','17','20','23'].map(h=>h+':00 活动 '+h).join('\n');
const call=(name,args={})=>({name,arguments:args,callId:randomUUID()});
const names=turn=>turn.definitions.map(tool=>tool.name);
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now});
  const root=mkdtempSync(join(tmpdir(),'agent-restart-'));
  const open=()=>{
    const identity=new DatabaseSync(join(root,'id.sqlite'));
    identity.exec(`CREATE TABLE IF NOT EXISTS daily_runs(owner TEXT,task TEXT,token TEXT,status TEXT,attempts INTEGER,updated INTEGER,PRIMARY KEY(owner,task));
      CREATE TABLE IF NOT EXISTS claims(owner TEXT,task TEXT,at INTEGER,PRIMARY KEY(owner,task))`);
    const daily=accountDaily(identity),repo=new ProfileRepository(join(root,'business.sqlite'));
    repo.appGrants(true);
    repo.dailyAvailable=(...args)=>daily.available('account',...args);
    const apps=()=>outreachApps(repo,'a',zone,Date.now(),{owner:'session',history:[{author:'user',text:'近况'}]});
    const save=()=>repo.life.fromPage(randomUUID(),[{domain:'schedule',role:'a',action:'save',id:'a',expectedRevision:0,payload:{day,text:schedule}}]);
    const take=extra=>daily.take('account',{...task,...extra},repo.accountDailyState('a','schedule',day,{zone,mcp:true,now:Date.now()}),Date.now());
    return {repo,daily,apps,take,save,close(){repo.close();identity.close();}};
  };
  let current=open();
  t.after(()=>{current.close();rmSync(root,{recursive:true,force:true});});
  const {repo}=current;
  repo.db.prepare("INSERT INTO imports(digest,summary,apps_summary,life_summary,conversation_summary,social_summary) VALUES('mock','{}','{}','{}','{}','{}')").run();
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,behavior4:true}});
  repo.save('char','a',0,{name:'a',permissions:{0:true,11:true}},randomUUID(),randomUUID());
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:'a',
    profile:{role:'a',author:'user',text:'近况',createdAt:now-10000}}]});
  return {first:current,restart(){current.close();current=open();return current;}};
}
test('a staged schedule is not an activity until the role save commits, including restart before settlement',t=>{
  const {first,restart}=fixture(t);
  const turn=first.apps(),id=randomUUID();
  assert.ok(!names(turn).includes('get_character_schedule'));
  assert.equal(turn.read(call('generate_character_schedule',{day})).status,'pending_delivery');
  assert.deepEqual(turn.delivery(id),{daily:{kind:'schedule',day}});
  const {token}=first.take();
  assert.equal(first.daily.dispatch('account',{...task,token},'send'),true);
  assert.ok(!names(first.apps()).includes('generate_character_schedule'));
  first.save();
  const second=restart();
  assert.equal(second.take().status,'saved');
  assert.equal(second.apps().read(call('get_character_schedule')).data.activity,'活动 11');
  assert.ok(!names(second.apps()).includes('generate_character_schedule'));
  t.mock.timers.tick(1000);
  assert.equal(second.apps().read(call('get_character_schedule')).data.activity,'活动 14');
});
test('an expired lease cannot turn a lost result into a retry after restart',t=>{
  const {first,restart}=fixture(t);
  const {token}=first.take();
  assert.ok(first.daily.dispatch('account',{...task,token},'send'));
  const second=restart();
  assert.equal(second.daily.dispatch('account',{...task,token},'send'),false);
  t.mock.timers.tick(120001);
  assert.equal(second.take().status,'unknown');
  assert.equal(second.take({token,result:'check'}).accepted,false);
  assert.equal(second.take({token,result:'failed'}).accepted,false);
  t.mock.timers.tick(600001);
  assert.deepEqual(second.daily.retries('account'),[]);
  assert.equal(second.take().status,'unknown');
  assert.ok(!names(second.apps()).includes('generate_character_schedule'));
});
test('the active schedule must still be current before the next tool round',t=>{
  const {first}=fixture(t);
  first.save();
  const turn=first.apps();
  assert.equal(turn.read(call('get_character_schedule')).data.activity,'活动 11');
  t.mock.timers.tick(1000);
  assert.throws(()=>turn.verify(Date.now()),{code:'app_tool_permission_denied'});
});

test('a pending care action never completes a goal, and a saved action survives re-opening',t=>{
  const {first,restart}=fixture(t);
  const active={species:'lemon',started:now-5000,slot:0,health:70,care:1,done:''};
  const save=(garden,expectedRevision)=>first.repo.social.saveRecord(randomUUID(),{
    domain:'couple',id:'a',role:'a',expectedRevision,value:{acceptedAt:1,garden}});
  save({active},0);
  const turn=first.apps();
  const getTasks=apps=>apps.read(call('get_garden_tasks')).data.tasks;
  const goals=getTasks(turn);
  const tool=turn.definitions.find(t=>t.name==='tend_shared_plant');
  const task=['water','sun','dust'].find(task=>tool.validateArguments({task}));
  assert.equal(turn.read(call(tool.name,{task})).status,'pending_delivery');
  assert.deepEqual(getTasks(first.apps()),goals);
  const next={...active,done:'char',health:75,care:2,careSlots:{[task]:0},careLog:[{task,at:now}]};
  save({active:next},1);
  assert.throws(()=>turn.delivery(randomUUID(),Date.now()),{code:'app_tool_permission_denied'});
  const after=restart().apps();
  assert.equal(after.read(call('get_garden_status')).data.care,2);
  assert.deepEqual(getTasks(after),goals.map(g=>g.task===task?{...g,completed:1}:g));
  assert.ok(!names(after).includes('tend_shared_plant'));
});

test('a late tool result cannot propose care after the current care window',t=>{
  const {first}=fixture(t);
  const active={species:'lemon',started:now-1199999,slot:0,health:70,care:1,done:''};
  first.repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:0,value:{acceptedAt:1,garden:{active}}});
  const turn=first.apps();
  const tool=turn.definitions.find(t=>t.name==='tend_shared_plant');
  const task=['water','sun','dust'].find(task=>tool.validateArguments({task}));
  turn.read(call(tool.name,{task}));
  t.mock.timers.tick(1);
  assert.throws(()=>turn.delivery(randomUUID(),Date.now()),{code:'app_tool_permission_denied'});
});

test('a partial tool catalog still checks calendar revisions and eligible diary days',t=>{
  const {first:{repo}}=fixture(t);
  repo.appGrants(true).allow('a','calendar.read');
  const work=name=>chatTasks(repo,'a','turn',zone,[{name}]);
  const events=work('get_upcoming_events');
  repo.life.fromPage(randomUUID(),[{domain:'calendar',role:'a',action:'save',id:'later',expectedRevision:0,
    payload:{date:day,time:'18:00',title:'散步'}}]);
  assert.throws(events.verify,{code:'app_tool_permission_denied'});
  assert.equal(work('generate_character_diary').available('generate_character_diary'),false);
});

test('goal progress excludes future records even on the same local day',t=>{
  const {first,restart}=fixture(t);
  const active={species:'lemon',started:now-5000,slot:0,health:70,care:1,done:''};
  const careLog=['water','sun','dust','prune'].map(task=>({at:now+1000,task}));
  first.repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:0,
    value:{acceptedAt:1,garden:{active:{...active,careLog}}}});
  const counts=apps=>apps.read(call('get_garden_tasks')).data.tasks.map(goal=>goal.completed);
  assert.deepEqual(counts(first.apps()),[0,0,0]);
  t.mock.timers.tick(1000);
  assert.deepEqual(counts(restart().apps()),[1,1,1]);
});

test('reopening a verified snapshot preserves its fingerprint until a tool, source or local day changes',t=>{
  const {first,restart}=fixture(t);
  const snapshot=(repo,...names)=>chatTasks(repo,'a','turn',zone,names.map(name=>({name}))).stamp();
  const names=['get_character_schedule','change_chat_theme'];
  const stamp=snapshot(first.repo,...names);
  assert.match(stamp,/^[a-f0-9]{64}$/);
  assert.match(snapshot(first.repo,'change_chat_theme','create_signed_note'),/^[a-f0-9]{64}$/);
  const next=restart();
  assert.equal(snapshot(next.repo,...names.toReversed()),stamp);
  assert.notEqual(snapshot(next.repo,names[0]),stamp);
  next.save();
  const changed=snapshot(next.repo,...names);
  assert.notEqual(changed,stamp);
  t.mock.timers.tick(86400000);
  assert.notEqual(snapshot(next.repo,...names),changed);
});

test('without a recovery log only an actual committed revocation updates the workflow version',t=>{
  const {first:{repo},restart}=fixture(t);
  const grants=repo.appGrants(true);
  const versions=()=>repo.db.prepare("SELECT id,digest FROM operations WHERE id LIKE 'role-grants:%'").all();
  const snapshot=repository=>chatTasks(repository,'a','turn',zone,[{name:'get_character_schedule'}]).stamp();
  const before=snapshot(repo);
  assert.deepEqual(versions(),[]);
  assert.throws(()=>repo.transaction(()=>{grants.remove('a','garden.read');throw Error('abort');}),/abort/);
  assert.deepEqual(versions(),[]);
  grants.remove('a','garden.read');
  const changed=versions();
  assert.equal(changed.length,1);
  grants.remove('a','garden.read');
  grants.allow('a','garden.read');
  const after=snapshot(repo);
  assert.deepEqual(versions(),changed);
  assert.notEqual(after,before);
  assert.equal(snapshot(restart().repo),after);
});

test('a private conversation without dated tools can finish across midnight',t=>{
  const {first:{repo}}=fixture(t);
  const work=chatTasks(repo,'a','turn',zone,[{name:'read_notes'}]);
  t.mock.timers.tick(86400000);
  assert.doesNotThrow(work.verify);
});
