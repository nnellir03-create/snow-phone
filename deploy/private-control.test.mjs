import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {fixture} from '../server/tests/production-process.mjs';
import {connect} from 'node:net';
import {once} from 'node:events';
import {socketTransport} from '../server/dist/upstream.js';
import {publish,pin,hash,tunnel} from './private-control.mjs';

function packet(key,body){
  return {body,signature:sign(null,Buffer.from(JSON.stringify(body)),key.privateKey).toString('base64')};
}
function pem(key){return key.publicKey.export({type:'spki',format:'pem'})}
async function setup(t){
  const a=await fixture(t,Date.now(),true);
  const op=generateKeyPairSync('ed25519'),sensor=generateKeyPairSync('ed25519');
  const journal=join(a.root,'journal');
  mkdirSync(journal,{mode:0o700});
  a.paths.journal=journal;
  const trust={...a.paths,journal,operator:pem(op),sensor:pem(sensor)};
  const seal=JSON.parse(readFileSync(a.seal));
  unlinkSync(a.seal);unlinkSync(a.approval);
  const {id,policy,configId,desktop}=a.grant;
  const order={id,policy,configId,desktop,seal,ip:'1.1.1.1',origin:'https://provider.example',limit:17};
  const send=(override={},o=order,key=sensor,first=true)=>{
    const body={order:hash(o),revision:1,serial:1,observed:a.clock(),until:a.clock()+5000,
      state:'offline',pages:0,offline:['a'],...override};
    return publish(trust,packet(op,o),packet(key,body),first,a.clock());
  };
  return {a,op,sensor,send,order,trust};
}
test('external authorization bootstrap, replay fence, production grant and independent next boot',async t=>{
  const {a,send,order,sensor}=await setup(t);
  send();
  assert.throws(()=>send({},order,sensor,false));
  const h=a.open();
  assert.ok(h.options.managed.grant('a','memory'));
  a.advance(1);
  send({serial:2,pages:1,state:'online',offline:[]},order,sensor,false);
  assert.equal(h.options.managed.grant('a','memory'),undefined);
  a.advance(1);assert.throws(()=>send({serial:3},order,sensor,false));
  h.stop();h.close();
  const seal=JSON.parse(readFileSync(a.seal));
  assert.equal(seal.floor,1);
  a.advance(1);
  assert.throws(()=>send({serial:3,revision:2},order,sensor,false));
  send({serial:3,revision:2},{...order,seal},sensor,false);
  const next=a.open();
  assert.ok(next.options.managed.grant('a','memory'));
  next.stop();next.close();
});
test('foreign sensor, unpriced requests, mismatched checkpoint and unknown activity fail closed',async t=>{
  const {a,send,op,order}=await setup(t);
  assert.throws(()=>send({},order,op));
  for(const patch of [{pages:1},{state:'unknown'},{until:a.clock()},{until:a.clock()+6001},{offline:['absent']}]){
    assert.throws(()=>send(patch));
  }
  for(const patch of [{limit:16},{origin:'https://other.example'},{seal:{...order.seal,id:randomUUID()}}]){
    assert.throws(()=>send({},{...order,...patch}));
  }
  assert.equal(existsSync(a.seal),false);
  assert.equal(existsSync(a.approval),false);
});
test('only pinned public IPv4 on fixed TLS port',()=>{
  for(const value of ['127.0.0.1','169.254.169.254','10.1.2.3','::1','198.18.0.1','1.1.1.1:80','provider.example','100.64.0.1','224.0.0.1','192.0.2.1']){
    assert.throws(()=>pin(value));
  }
  assert.equal(pin('1.1.1.1'),'1.1.1.1:443');
});

test('signed destination cannot be substituted and opaque TLS reaches only a local synthetic provider',async t=>{
  const {a,trust,order,send,op}=await setup(t);
  send();
  const dir=join(a.root,'out');
  mkdirSync(dir,{mode:0o700});
  assert.throws(()=>tunnel(trust,packet(op,{...order,ip:'8.8.8.8'}),dir));
  const calls=[];
  const server=tunnel(trust,packet(op,order),dir,opts=>{
    calls.push(opts);
    return connect(a.paths.socket);
  });
  t.after(()=>server.close());
  await once(server,'listening');
  const response=await socketTransport(join(dir,'provider.sock'))(a.url,a.request);
  await response.text();
  assert.equal(response.status,200);
  assert.deepEqual(calls,[{host:'1.1.1.1',port:443,family:4}]);
  assert.equal(a.requests.length,1);
});

// Exercise the actual publisher in a disposable process. It may die between
// either durable write without running a finally handler.
import {spawnSync} from 'node:child_process';
const interrupt=`
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {publish} from './deploy/private-control.mjs';
const {order,activity,trust,now,step}=JSON.parse(fs.readFileSync(0,'utf8'));
const old=fs.renameSync,write=fs.writeFileSync;
fs.renameSync=(x,y)=>{
 if(y.endsWith('/approval.json')){
   if(step==='exit')process.exit(77);
   if(step==='rename')throw Error('EIO');
 }
 if(step==='tip'&&y.endsWith('/tip.json'))throw Error('EIO');
 return old(x,y);
};
fs.writeFileSync=(fd,data,...args)=>{
 if(step==='write'&&JSON.parse(data).pages===1)throw Error('EIO');
 return write(fd,data,...args);
};
syncBuiltinESMExports();
try{publish(trust,order,activity,false,now)}catch(e){if(e.message!=='EIO')throw e;process.exit(78)}
`;
for(const step of ['tip','write','rename','exit']){
  test('incomplete online publication blocks new and reserved work: '+step,async t=>{
    const {a,send,order,sensor,op,trust}=await setup(t);
    send();
    const h=a.open(),g=h.options.managed;
    assert.ok(g.grant('a','memory'));
    const ticket=g.ticket('a','memory','reserved',a.snapshot,512);
    a.repo.transaction(()=>ticket.reserve(200));
    a.advance(1);
    const activity=packet(sensor,{order:hash(order),revision:1,serial:2,observed:a.clock(),
      until:a.clock()+5000,state:'online',pages:1,offline:[]});
    const r=spawnSync(process.execPath,['--input-type=module','-e',interrupt],
      {input:JSON.stringify({trust,order:packet(op,order),activity,step,now:a.clock()})});
    assert.equal(r.status,step==='exit'?77:78,r.stderr.toString());
    assert.ok(existsSync(join(trust.journal,'publishing')));
    assert.equal(JSON.parse(readFileSync(join(trust.journal,'tip.json'))).serial,step==='tip'?1:2);
    assert.equal(JSON.parse(readFileSync(a.approval)).pages,0);
    assert.equal(g.grant('a','memory'),undefined);
    assert.throws(()=>a.repo.transaction(()=>g.ticket('a','memory','fresh',a.snapshot,512).reserve(200)),/admission denied/);
    assert.equal(g.db.prepare("SELECT count(*) n FROM managed_calls WHERE token='fresh'").get().n,0);
    const dispatch=ticket.wrap(h.options.transport);
    await assert.rejects(dispatch(a.url,a.request));
    await assert.rejects(dispatch(a.url,a.request));
    assert.equal(a.requests.length,0);
    assert.equal(g.db.prepare("SELECT charged FROM managed_calls WHERE state='unknown'").get().charged,17);
    h.stop();h.close();
    assert.throws(a.open,/Publication pending/);
    assert.equal(a.requests.length,0);
  });
}
for(const mismatch of [{serial:2},{grant:'0'.repeat(64)}])test('mismatched '+Object.keys(mismatch)[0]+' blocks dispatch and a restarted reader',async t=>{
  const {a,send,trust}=await setup(t);
  send();
  const h=a.open(),g=h.options.managed;
  const path=join(trust.journal,'tip.json'),old=JSON.parse(readFileSync(path));
  writeFileSync(path,JSON.stringify({...old,...mismatch}));
  assert.equal(g.grant('a','memory'),undefined);
  assert.throws(()=>a.repo.transaction(()=>g.ticket('a','memory','mismatch',a.snapshot,512).reserve(200)));
  assert.equal(a.requests.length,0);
  h.stop();h.close();
  assert.throws(a.open,/Unconfirmed publication/);
});
test('fresh signed renewal admits exactly one TLS request',async t=>{
  const {a,send,order,sensor}=await setup(t);
  send();const h=a.open(),g=h.options.managed;
  a.advance(1);send({serial:2},order,sensor,false);
  const ticket=g.ticket('a','memory','once',a.snapshot,512);
  a.repo.transaction(()=>ticket.reserve(200));
  const dispatch=ticket.wrap(h.options.transport);
  assert.equal((await dispatch(a.url,a.request)).status,200);
  await assert.rejects(dispatch(a.url,a.request));
  assert.equal(a.requests.length,1);
  h.stop();h.close();
});
