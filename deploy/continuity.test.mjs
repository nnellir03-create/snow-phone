import {test} from 'node:test';
import {randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import assert from 'node:assert/strict';
import {pages} from './activity.mjs';
import {watchPage} from './page-watch.mjs';
test('live A is not forgotten after restart and a complete B cycle',()=>{
 const a=randomUUID(),b=randomUUID(),first=pages(0,0);
 first.event(a,'open',10);const prior=first.sample(11);
 const after=pages(prior.revision,prior.serial);
 after.event(b,'open',12);after.event(b,'close',13);
 assert.throws(()=>after.sample(14));
});
test('failed heartbeat poisons close',async t=>{
 let beat,hide;const sent=[];
 t.mock.method(globalThis,'setInterval',f=>{beat=f});
 const old=globalThis.addEventListener;
 globalThis.addEventListener=(_,f)=>{hide=f};t.after(()=>{globalThis.addEventListener=old});
 watchPage(randomUUID(),async(_,o)=>{sent.push(o.body.type);throw Error('lost')});
 await beat();hide({persisted:false});await Promise.resolve();assert.deepEqual(sent,['beat']);
});
test('roster must be fresh, signed, epoch-bound, complete and single use',()=>{
 const op=generateKeyPairSync('ed25519'),pub=op.publicKey.export({format:'pem',type:'spki'});
 const a=pages(5,6,pub),id=randomUUID(),b=randomUUID();
 const packet=body=>({body,signature:sign(null,Buffer.from(JSON.stringify(body)),op.privateKey).toString('base64')});
 const proof={...a.challenge(),observed:10000,complete:true,ids:[id]};
 for(const delta of [{complete:false},{revision:4},{serial:2},{observed:1},{ids:[id,id]}])
  assert.throws(()=>a.reconcile(packet({...proof,...delta}),10000));
 assert.throws(()=>a.reconcile({...packet(proof),body:{...proof,ids:[]}},10000));
 assert.throws(()=>pages(5,6,pub).reconcile(packet(proof),10000));
 a.reconcile(packet(proof),10000);assert.throws(()=>a.reconcile(packet(proof),10000));
 a.event(b,'open',10001);a.event(b,'close',10002);assert.equal(a.sample(10003).pages,1);
 a.event(id,'close',10004);assert.equal(a.sample(10005).pages,0);
});
