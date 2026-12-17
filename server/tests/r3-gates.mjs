import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const source=readFileSync(join(process.cwd(),'server/src/core/index.ts'),'utf8');
test('formal host has an isolated, verified TEST entry',()=>assert.match(source,/openTestHost\(/));
const load=()=>import('../src/core/test-gates.ts');
const head={generation:'g',sequence:1,digest:'d'};
const ticket={head,seal:'s',state:'CLEAN',scope:'test',drained:true};
test('no self-certification, dirty boot or replayed generation',async()=>{
 const {verifyClean}=await load();
 verifyClean(ticket,head,'s');
 for(const bad of [{scope:'prod'},{scope:'local'},{drained:false},{state:'RUNNING'},{seal:'other'},{head:{...head,sequence:0}},{head:{...head,digest:'old'}},{head:{...head,generation:'other'}}]){
  assert.throws(()=>verifyClean({...ticket,...bad},head,'s'));
 }
});
test('activity requires continuous fresh positive evidence, with revocation fences',async()=>{
 const {Activity}=await load();
 const ok={epoch:'round',serial:1,revision:1,state:'offline',pages:0,role:'a',stamp:10000};
 for(const patch of [{state:'active'},{state:'lost'},{pages:1},{epoch:'old'},{role:'b'},{serial:0},{stamp:3999},{stamp:10001},{stamp:NaN}]){
  const a=new Activity('round');
  assert.equal(a.grant('a',10000),undefined);
  a.update({...ok,...patch},10000);assert.equal(a.grant('a',10000),undefined);
 }
 const a=new Activity('round');a.update(ok,10000);
 const permit=a.grant('a',10000);assert.ok(permit);assert.equal(a.grant('b',10000),undefined);
 a.update({...ok,serial:2,revision:2,state:'active',pages:1},10001);
 assert.ok(permit.signal.aborted);
 a.update({...ok,serial:3,revision:3},10002);
 const next=a.grant('a',10002);assert.ok(next);assert.notEqual(next.id,permit.id);
 a.update(ok,10003);assert.ok(next.signal.aborted);assert.equal(a.grant('a',10003),undefined);
 const b=new Activity('round');b.update(ok,10000);
 assert.equal(b.grant('a',16001),undefined);
 b.update({...ok,serial:2,stamp:16002},16002);assert.equal(b.grant('a',16002),undefined);
});test('one remaining page, revoked grant and delayed responses cannot authorize',async()=>{
 const {Activity}=await load();
 const gate=new Activity('round');
 const live={epoch:'round',serial:1,revision:1,state:'active',pages:2,role:'a',stamp:10000};
 gate.update(live,10000);assert.equal(gate.grant('a',10000),undefined);
 const send=(n,state,pages)=>gate.update({...live,state,pages,serial:n,revision:n,stamp:10000+n},10000+n);
 send(2,'offline',1);assert.equal(gate.grant('a',10002),undefined);
 send(3,'offline',0);
 const pending=gate.grant('a',10003);assert.ok(pending);
 send(4,'lost',0);assert.ok(pending.signal.aborted);
 assert.equal(gate.grant('a',10004),undefined);
 send(5,'offline',0);assert.notEqual(gate.grant('a',10005).id,pending.id);
 const token=gate.grant('a',10005);
 assert.equal(gate.grant('a',9999),undefined);assert.ok(token.signal.aborted);
});
