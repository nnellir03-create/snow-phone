import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {WakeService} from '../dist/core/wake-service.js';

const start=Date.parse('2031-05-08T10:00:00Z'),minute=60000;
const config={enabled:true,background:false,quietStart:'',quietEnd:'',zone:'UTC'};
const grants={enabled:true,rhythm:true,plan:true};
function fixture(t,optIn=true){
  t.mock.timers.enable({apis:['Date'],now:start});
  const root=mkdtempSync(join(tmpdir(),'wake-gates-')),file=join(root,'wake-v2.sqlite3');
  const repo=new ProfileRepository(':memory:'),wake=new WakeService(repo,{},file);
  t.after(()=>{wake.close();repo.close();rmSync(root,{recursive:true,force:true});});
  repo.db.exec("INSERT INTO imports(digest,summary,apps_summary,conversation_summary) VALUES('fixture','{}','{}','{}')");
  const account=(enabled,splitFixed=false)=>repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',
    revision:repo.db.prepare("SELECT revision FROM app_records WHERE domain='remaining-app' AND id='settings'").get()?.revision??0,
    value:{toggle0:enabled,interval:60,splitFixed}});
  const authorize=(enabled,role='a')=>repo.save('char',role,repo.get('char',role)?.revision??0,
    {name:role,permissions:role==='b'?[enabled]:{0:enabled}},randomUUID(),randomUUID());
  account(true);
  for(const role of ['a','b']){
    authorize(true,role);
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:role,
      profile:{role,author:'user',text:'See you soon.',createdAt:start}}]});
    if(!optIn)continue;
    wake.configure({role,grants,settings:config});
    assert.ok(wake.turn(role).complete({action:'mode',mode:'silent',reason:'Focus',minutes:10}));
    assert.ok(wake.turn(role).complete({action:'schedule',afterMinutes:1,note:'Check in '+role}));
  }
  const take=(role='a')=>wake.take(role,Date.now(),start,false);
  const read=(role='a')=>wake.configure({role}).view;
  return {account,authorize,take,read,wake,file,repo};
}

test('fixed-only edits preserve the existing rhythm and never grant another role access',t=>{
  const f=fixture(t);
  f.wake.configure({role:'b',grants:{...grants,enabled:false}});
  const eligible=()=>f.repo.timedSources().roles.filter(r=>r.idle).map(r=>r.role);
  assert.deepEqual(eligible(),['a','b']);
  f.account(false,true);
  assert.deepEqual(eligible(),['a']);
  t.mock.timers.tick(minute);
  assert.equal(f.take()?.opportunity.kind,'self');
  f.wake.configure({settings:{...config,enabled:false}});
  assert.deepEqual(eligible(),[]);
  f.account(true,true);
  assert.deepEqual(eligible(),['a','b']);
  assert.equal(f.wake.enabled('a'),false);
});

test('a disabled legacy master stays dormant until natural rhythm is explicitly enabled',t=>{
  const f=fixture(t);
  f.account(false);
  assert.equal(f.wake.enabled('a'),false);
  f.account(true,true);
  assert.equal(f.wake.enabled('a'),false);
  f.account(false,true);
  const {revision}=f.wake.configure({});
  f.wake.configure({revision,settings:config},true);
  assert.equal(f.wake.enabled('a'),true);
  t.mock.timers.tick(minute);
  assert.equal(f.take()?.opportunity.kind,'self');
  f.authorize(false);
  assert.equal(f.repo.contactCandidate('a'),undefined);
});

for(const gate of ['account','role'])test('a plan due while the original '+gate+' switch is off is reported once after re-enabling',t=>{
  const f=fixture(t);
  const change=gate==='account'?f.account:f.authorize;
  t.mock.timers.tick(20000);
  change(false);
  t.mock.timers.tick(70000);
  change(true);
  assert.equal(f.take(),undefined);
  assert.equal(f.take(),undefined);
  assert.deepEqual(f.read().missed.map(p=>p.note),['Check in a']);
  assert.equal(f.read().history.filter(e=>e.kind==='missed').length,1);
  assert.equal(f.wake.senseAllowed('a',start+minute),false);
  assert.equal(f.wake.senseAllowed('b',start+minute),gate==='role');
  assert.equal(f.take('b')?.opportunity.kind,gate==='account'?undefined:'self');
  const turn=f.wake.turn('a');
  assert.deepEqual(turn.context.missed.map(p=>p.note),['Check in a']);
  assert.ok(turn.complete());
  assert.deepEqual(f.wake.turn('a').context.missed,[]);
});

test('the first private turn sees the missed plan even before a timer and respects array permissions',t=>{
  const f=fixture(t);
  t.mock.timers.tick(minute);
  f.authorize(false,'b');
  t.mock.timers.tick(30000);
  f.authorize(true,'b');
  assert.deepEqual(f.read('b').missed.map(p=>p.note),['Check in b']);
  assert.deepEqual(f.wake.turn('b').context.missed.map(p=>p.note),['Check in b']);
  assert.equal(f.take('a').opportunity.kind,'self');
});

test('rolled-back changes, unrelated saves and re-enabling exactly at the deadline leave a plan eligible',t=>{
  const f=fixture(t);
  t.mock.timers.tick(10000);
  f.authorize(false);
  t.mock.timers.tick(50000);
  f.authorize(true);
  assert.throws(()=>f.repo.transaction(()=>{f.account(false);f.authorize(false,'b');throw Error('rollback');}),/rollback/);
  t.mock.timers.tick(30000);
  f.account(true);f.authorize(true,'b');
  for(const role of ['a','b'])assert.equal(f.take(role)?.opportunity.kind,'self');
});

test('an account that never opted in changes ordinary switches without creating a Wake database',t=>{
  const f=fixture(t,false);
  f.account(false);f.account(true);f.authorize(false);f.authorize(true);
  assert.equal(existsSync(f.file),false);
  assert.equal(f.repo.db.prepare("SELECT 1 FROM sqlite_temp_schema WHERE name='wake_contact_gaps'").get(),undefined);
  assert.equal(f.repo.contactCandidate('a').context.history.at(-1).text,'See you soon.');
});
