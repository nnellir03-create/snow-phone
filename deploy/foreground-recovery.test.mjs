import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pages} from './activity.mjs';
test('lost tab never implies offline; fresh authenticated beat restores foreground only',()=>{
 const s=pages(0,0,undefined,true),a=randomUUID(),b=randomUUID();
 s.event(a,'open',10);s.event(a,'beat',20,1);
 const x=s.sample(21);
 assert.equal(s.sample(5020),undefined);
 for(const seq of [undefined,0,1,3])assert.throws(()=>s.event(a,'beat',5021,seq));
 assert.equal(s.sample(5021),undefined);
 s.event(b,'open',5021);
 assert.equal(s.sample(5022),undefined);
 s.event(b,'beat',5023,1);
 const y=s.sample(5024);
 assert.ok(y.revision>x.revision&&y.pages>0&&y.serial===x.serial+1);
 s.event(b,'close',5025,2);
 assert.equal(s.sample(5026),undefined);
 s.event(a,'beat',5027,2);
 assert.equal(s.sample(5028).pages,1);
 s.event(a,'close',5029,3);
 assert.equal(s.sample(5030).pages,0);
 assert.throws(()=>s.event(a,'beat',5031));
});
test('foreground mode never accepts clock reversal or a fabricated beat',()=>{
 for(const attack of ['clock','fake']){
 const s=pages(0,0,undefined,true),a=randomUUID();
 s.event(a,'open',20);
 assert.throws(()=>s.event(attack==='fake'?randomUUID():a,'beat',attack==='fake'?6000:19));
 assert.throws(()=>s.sample(6001));
 }
});
