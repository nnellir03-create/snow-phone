import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import * as daily from '../dist/core/daily-input.js';

const day='2032-03-28';
const schedule=Object.freeze({day,text:['00','05','08','11','14','17','20','23'].map(h=>h+':00 原文 '+h).join('\n')});

test('a caller retaining yesterday’s date cannot carry a stale activity over midnight',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE role_schedules(role_id TEXT,deleted INTEGER,payload TEXT)');
  db.prepare('INSERT INTO role_schedules VALUES(?,0,?)').run('a',JSON.stringify(schedule));
  assert.equal(daily.activeSchedule(db,'a','Asia/Shanghai',Date.parse(day+'T16:00:00Z'),day),undefined);
});

test('life projection is deterministic across a DST change and never synthesizes a missing schedule',()=>{
  const at=Date.parse(day+'T03:00:00Z');
  const project=(source,ms)=>daily.roleLifeAt(source,'Europe/Berlin',ms);
  assert.deepEqual(project(schedule,at-1),{day,slot:'00:00',activity:'原文 00'});
  assert.deepEqual(project(schedule,at),{day,slot:'05:00',activity:'原文 05'});
  assert.equal(project(undefined,at),undefined);
  assert.equal(project({day,text:'00:00 incomplete'},at),undefined);
  assert.equal(project(schedule,at+86400000),undefined);
});

test('the account clock advances saved activity and diary windows without any tab, model, or database handle',t=>{
  const start=Date.parse(day+'T13:59:59.999Z');
  t.mock.timers.enable({apis:['Date','setTimeout'],now:start});
  assert.equal(typeof daily.AccountLifeClock,'function');
  const clock=new daily.AccountLifeClock();
  t.after(()=>clock.close());
  const utc=clock.watch('UTC'),nepal=clock.watch('Asia/Kathmandu');
  assert.equal(clock.watch('UTC'),utc);
  assert.equal(clock.watch('invalid-zone'),undefined);
  assert.equal(utc.period.slot,'11:00');
  assert.equal(nepal.period.slot,'17:00');
  t.mock.timers.tick(1);
  // Observe the already advanced state before sending any new request.
  assert.equal(utc.period.slot,'14:00');
  assert.equal(nepal.period.slot,'17:00');
  t.mock.timers.tick(15*60000);
  assert.equal(nepal.period.slot,'20:00');
  assert.equal(nepal.period.diary,day);
  assert.notEqual(utc.period.diary,day);
  assert.equal(daily.roleLifeAt(schedule,'UTC',Date.now(),clock).activity,'原文 14');
  t.mock.timers.tick(10*3600000);
  assert.equal(utc.period.day,'2032-03-29');
  assert.equal(daily.roleLifeAt(schedule,'UTC',Date.now(),clock),undefined);
  assert.equal(daily.roleLifeAt(undefined,'UTC',Date.now(),clock),undefined);
});

test('an account clock never caches a role or yesterday’s activity across sleep, edits and host retirement',t=>{
  const start=Date.parse(day+'T02:59:59.999Z'),zone='Europe/Berlin';
  t.mock.timers.enable({apis:['Date','setTimeout'],now:start});
  assert.equal(typeof daily.AccountLifeClock,'function');
  const clock=new daily.AccountLifeClock(),local=clock.watch(zone);
  t.after(()=>clock.close());
  assert.equal(local.period.slot,'00:00');
  t.mock.timers.tick(1);
  assert.equal(local.period.slot,'05:00');
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE role_schedules(role_id TEXT,deleted INTEGER,payload TEXT)');
  db.prepare('INSERT INTO role_schedules VALUES(?,0,?)').run('a',JSON.stringify(schedule));
  const read=()=>daily.activeSchedule(db,'a',zone,Date.now(),day,clock);
  assert.equal(read(),'原文 05');
  db.prepare('UPDATE role_schedules SET payload=?').run(JSON.stringify({...schedule,text:schedule.text.replace('原文 05','新活动')}));
  assert.equal(read(),'新活动');
  t.mock.timers.setTime(start+9*3600000+1);
  assert.equal(read(),'原文 14');
  db.exec('UPDATE role_schedules SET deleted=1');
  assert.equal(read(),undefined);
  clock.close();
  const stopped=local.period;
  t.mock.timers.tick(3*3600000);
  assert.equal(local.period,stopped);
});
