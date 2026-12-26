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
