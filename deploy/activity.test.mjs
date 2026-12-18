import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import {pages,checkpoint} from './activity.mjs';
function resumed(){
 const key=generateKeyPairSync('ed25519');
 const a=pages(4,9,key.publicKey.export({format:'pem',type:'spki'}));
 const body={...a.challenge(),complete:true,observed:9,ids:[]};
 a.reconcile({body,signature:sign(null,Buffer.from(JSON.stringify(body)),key.privateKey).toString('base64')},9);
 return a;
}
test('no boot inference, tabs, stale signals and replay',()=>{
 const a=resumed(),id=randomUUID(),b=randomUUID();
 assert.throws(()=>a.sample(10));
 a.event(id,'open',11);a.event(b,'open',12);
 assert.equal(a.sample(13).pages,2);
 a.event(id,'close',14);
 assert.equal(a.sample(15).pages,1);
 assert.throws(()=>a.sample(6000));
 assert.throws(()=>a.event(b,'close',6001));
 assert.throws(()=>a.sample(6002));
});
test('explicit close, increasing serial and no stale close replay',()=>{
 const a=resumed(),id=randomUUID();
 a.event(id,'open',20);const x=a.sample(21);
 a.event(id,'beat',22);a.event(id,'close',23);
 const y=a.sample(24);
 assert.equal(y.pages,0);assert.ok(y.revision>x.revision&&y.serial>x.serial);
 assert.throws(()=>a.event(id,'close',25));assert.throws(()=>a.sample(26));
});
test('drained backup requires independently pinned ledger, tip and generation',()=>{
 const c={drained:true,install:false,floor:5,id:'x',evidence:{head:{generation:'g'},ledger:'a'.repeat(64)}};
 const t={revision:5,serial:7,route:{body:{id:'x',policy:{source:'g'}}}};
 const p=checkpoint(c,t);
 assert.throws(()=>checkpoint({...c,floor:4},t));
 assert.throws(()=>checkpoint({...c,drained:false},t));
 assert.throws(()=>checkpoint(c,{...t,revision:6}));
 assert.throws(()=>checkpoint({...c,evidence:{...c.evidence,ledger:'b'.repeat(64)}},t,p));
 assert.deepEqual(checkpoint(c,t,p),p);
});
import {activity} from './activity.mjs';
test('only signed offline roles after the last explicit close, never on stale or foreground signals',()=>{
 const op=generateKeyPairSync('ed25519'),sensor=generateKeyPairSync('ed25519');
 const pub=op.publicKey.export({format:'pem',type:'spki'});
 const source=pages(0,0),one=randomUUID(),two=randomUUID();
 const base={foreground:false,seal:{floor:0},policy:{expires:99999,enabled:true,tasks:['memory'],roles:{a:['memory'],b:['memory']}}};
 function sample(t,extra={}){
  const body={...base,...extra},signature=sign(null,Buffer.from(JSON.stringify(body)),op.privateKey).toString('base64');
  return activity(source,sensor.privateKey,pub,{body,signature},t).body.offline;
 }
 const allow={offlineRoles:['a']};
 assert.throws(()=>sample(1,allow));
 source.event(one,'open',2);source.event(two,'open',3);
 assert.deepEqual(sample(4,allow),[]);
 source.event(one,'close',5);assert.deepEqual(sample(6,allow),[]);
 source.event(two,'close',7);
 assert.deepEqual(sample(8),[]);
 assert.deepEqual(sample(9,allow),['a']);
 assert.deepEqual(sample(10,{...allow,foreground:true}),[]);
 assert.throws(()=>sample(11,{offlineRoles:['other']}));
 source.event(randomUUID(),'open',12);
 assert.throws(()=>sample(5012,allow));
});
