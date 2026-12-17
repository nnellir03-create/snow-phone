import test from 'node:test';
import assert from 'node:assert/strict';
import {auditTrail} from '../dist/core/app-tool-audit.js';

test('F303 audit permits only registered identifiers and bounded reason codes',()=>{
  const rows=[];
  const audit=auditTrail(r=>rows.push(r));
  const secret='CANARY_PRIVATE_USER_TOKEN';
  audit('requested',{name:'use_x_forum',arguments:{action:'publish',text:secret,authorization:secret}});
  audit('rejected',{name:secret,arguments:{action:secret}},secret);
  audit('rejected',{name:'use_x_forum',arguments:{action:secret}},'tool_confirmation_denied');
  assert.doesNotMatch(JSON.stringify(rows),/CANARY|authorization/);
  assert.equal(rows[0].action,'publish');
  assert.equal(rows[0].risk,4);
  assert.equal(rows[1].reason,'denied');
  assert.equal(rows[2].reason,'tool_confirmation_denied');
  assert.equal(new Set(rows.map(x=>x.trace)).size,1);
  assert.ok(rows.every(Object.isFrozen));
  assert.doesNotThrow(()=>auditTrail(()=>{throw Error(secret);})('completed'));
});
