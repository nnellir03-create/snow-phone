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
  const order={id,policy,configId,desktop,seal,offlineRoles:['a'],ip:'1.1.1.1',origin:'https://provider.example',limit:17};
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

test('R4 unreserved traffic and forged callbacks never reach TLS',async t=>{
  const {a,send}=await setup(t);
  send();const h=a.open();
  try{
    for(const request of [a.request,{...a.request,beforeSend:()=>true}]){
      await assert.rejects(h.options.transport(a.url,request));
    }
    assert.equal(a.requests.length,0);
  }finally{h.stop();h.close()}
});
test('R4 independent journal authenticates the clean budget seal before opening',async t=>{
  const {a,send,trust}=await setup(t);
  send();
  const file=join(trust.journal,'tip.json');
  writeFileSync(file,JSON.stringify({...JSON.parse(readFileSync(file)),seal:'0'.repeat(64)}));
  assert.throws(a.open,/Unconfirmed budget seal/);
  assert.equal(existsSync(join(trust.state,'running')),false);
});
test('R4 tunnel refuses stale authorization before dialing',async t=>{
  const {a,send,trust,order,op}=await setup(t);
  send();const dir=join(a.root,'out');mkdirSync(dir,{mode:0o700});
  const calls=[];
  const server=tunnel(trust,packet(op,order),dir,x=>{calls.push(x);return connect(a.paths.socket)});
  t.after(()=>server.close());await once(server,'listening');
  writeFileSync(join(trust.journal,'publishing'),'');
  await assert.rejects(socketTransport(join(dir,'provider.sock'))(a.url,a.request));
  assert.equal(calls.length,0);assert.equal(a.requests.length,0);
});
import {authorize,observe} from './private-sign.mjs';
function signedFlow(ctx){
  const {a,op,order,sensor,trust}=ctx;
  order.foreground=true;
  const review={reviewed:true,digest:hash(order),generation:order.policy.source,
    ledger:order.seal.evidence.ledger,floor:0,maximum:order.policy.money,calls:order.policy.calls,
    currency:order.policy.tariff.currency,price:17};
  const signed=authorize(op.privateKey,order,review);
  const report={order:hash(order),healthy:true,complete:true,serial:1,revision:1,
    observed:a.clock(),pages:1,state:'online',offline:[]};
  const sense=x=>observe(sensor.privateKey,trust.operator,signed,{...report,...x},a.clock());
  const issue=(x={},install=false)=>publish(trust,signed,sense(x),install,a.clock());
  return {review,report,signed,sense,issue};
}
test('R4 separate signing authorities, positive online evidence and shared limit across restart',async t=>{
  const ctx=await setup(t),{a,order,op,sensor,trust}=ctx;
  const {review,report,signed,sense,issue}=signedFlow(ctx);
  for(const patch of [{maximum:16},{calls:0},{ledger:'x'},{floor:1},{reviewed:false},{price:18}])
    assert.throws(()=>authorize(op.privateKey,order,{...review,...patch}));
  assert.throws(()=>authorize(op.privateKey,{...order,ip:'8.8.8.8'},review));
  for(const patch of [{complete:false},{healthy:false},{observed:a.clock()-5000},{state:'unknown'},
    {order:'other'},{pages:0},{offline:['a']},{serial:0}])assert.throws(()=>sense(patch));
  assert.throws(()=>observe(op.privateKey,trust.operator,signed,report,a.clock()));
  issue({},true);
  const h=a.open(),g=h.options.managed;
  assert.equal(g.grant('a','memory'),undefined);
  const response=await h.options.transport(a.url,a.request);
  assert.equal(response.status,200);await response.text();
  assert.equal(a.requests[0].headers.cookie,undefined);
  assert.equal(g.db.prepare("SELECT charged FROM managed_calls WHERE task='foreground'").get().charged,17);
  await assert.rejects(h.options.transport(a.url,a.request),/Budget exhausted/);
  h.stop();h.close();
  assert.throws(a.open,/Unconfirmed budget seal/);
  a.advance(1);
  const seal=JSON.parse(readFileSync(a.seal));
  const renewal={...order,seal};
  assert.throws(()=>authorize(op.privateKey,renewal,review));
  const next=authorize(op.privateKey,renewal,{...review,digest:hash(renewal),floor:1,ledger:seal.evidence.ledger});
  const off=observe(sensor.privateKey,trust.operator,next,{...report,order:hash(renewal),
    pages:0,state:'offline',offline:['a'],revision:2,serial:2,observed:a.clock()},a.clock());
  publish(trust,next,off,false,a.clock());
  const reboot=a.open(),gate=reboot.options.managed;
  assert.ok(gate.grant('a','memory'));
  assert.throws(()=>a.repo.transaction(()=>gate.ticket('a','memory','more',a.snapshot,512).reserve(100)),/Budget exhausted/);
  assert.equal(a.requests.length,1);
  reboot.stop();reboot.close();
});
test('R4 online loss during handshake retains charge without sending HTTP',async t=>{
  const ctx=await setup(t),{a}=ctx,{issue}=signedFlow(ctx);
  issue({},true);
  const h=a.open();
  a.server.once('connection',()=>{
    a.advance(1);
    issue({serial:2,revision:2,observed:a.clock(),pages:0,state:'offline',offline:[]});
  });
  await assert.rejects(h.options.transport(a.url,a.request));
  assert.equal(a.requests.length,0);
  assert.equal(h.options.managed.db.prepare("SELECT charged FROM managed_calls WHERE state='unknown'").get().charged,17);
  h.stop();h.close();
});
test('R4 partial foreground body and cancellation keep the reservation conservative',async t=>{
  const ctx=await setup(t),{a}=ctx,{issue}=signedFlow(ctx);
  issue({},true);
  const h=a.open(),g=h.options.managed;
  const response=await h.options.transport(a.url,a.request);
  const state=()=>g.db.prepare("SELECT state,charged FROM managed_calls").get();
  assert.equal(state().state,'sent');
  await response.body.cancel();
  assert.equal(state().state,'unknown');assert.equal(state().charged,17);
  await assert.rejects(h.options.transport(a.url,a.request));
  assert.equal(a.requests.length,1);
  h.stop();h.close();
});

import {parseOpenAIStream as readEvents} from '../server/dist/b1/openai-stream.js';
import {authorizedBodies} from '../server/dist/upstream.js';
for(const mode of ['success','incomplete','revoke','buffered','cancel']){
  test('foreground SSE waits for EOF and checks authorization: '+mode,async t=>{
    const ctx=await setup(t),{a,order}=ctx;
    order.policy.money=34;
    const {issue}=signedFlow(ctx);
    issue({},true);
    const h=a.open(),g=h.options.managed;
    let end,received=0;
    a.server.removeAllListeners('request');
    a.server.on('request',(req,res)=>{
      received++;
      req.resume();
      res.setHeader('content-type','text/event-stream');
      res.write('data: {"choices":[{"delta":{"content":"yes"}}]}\n\n'+(mode==='incomplete'?'':'data: [DONE]\n\n'));
      end=()=>res.end();
      if(received>1)end();
    });
    const send=()=>h.options.transport(a.url,{...a.request,body:Buffer.from(JSON.stringify({model:a.snapshot.model,stream:true}))});
    const row=()=>g.db.prepare('SELECT state,charged,blocked FROM managed_calls,managed_guard ORDER BY managed_calls.rowid').get();
    const revoke=()=>{
      a.advance(1);
      issue({serial:2,revision:2,observed:a.clock(),pages:0,state:'offline',offline:[]});
    };
    try{
      const response=await send();
      const events=readEvents(response,a.request.signal);
      assert.deepEqual((await events.next()).value,{delta:'yes'});
      if(mode==='buffered')revoke();
      if(mode==='cancel'){
        await events.return();
        end();
      }else{
        const terminal=events.next();
        const checked=mode==='success'?terminal:assert.rejects(terminal);
        if(mode!=='buffered'){
          await new Promise(r=>setTimeout(r,25));
          assert.equal(row().state,'sent');
          await assert.rejects(send());
          assert.equal(received,1);
        }
        if(mode==='revoke')revoke();
        end();
        const result=await checked;
        if(mode==='success'){
          assert.deepEqual(result.value,{done:true});
          assert.equal(row().state,'settled');
          assert.equal(row().blocked,-1);
          const next=await send();
          const delivered=[];
          for await(const event of readEvents(next,a.request.signal))delivered.push(event);
          assert.deepEqual(delivered,[{delta:'yes'},{done:true}]);
          await assert.rejects(send(),/Budget exhausted/);
          assert.equal(received,2);
          assert.equal(g.db.prepare("SELECT sum(charged) total FROM managed_calls WHERE state='settled'").get().total,34);
          revoke();
          assert.throws(authorizedBodies.get(response).check,/revoked/);
          return;
        }
      }
      assert.equal(row().state,'unknown');assert.equal(row().charged,17);
      assert.equal(row().blocked,a.snapshot.revision);
      await assert.rejects(send());assert.equal(received,1);
    }finally{end?.();h.stop();h.close()}
  });
}

test('signed live model change preserves spend, disables the old binding and rejects replay',async t=>{
 const {a,order,send,sensor,trust,op}=await setup(t);
 order.foreground=true;order.policy.money=34;
 const online={pages:1,state:'online',offline:[]};
 send(online);
 const dir=join(a.root,'switch-out'),calls=[],local=a.paths.socket;
 mkdirSync(dir,{mode:0o700});
 const relay=tunnel(trust,packet(op,order),dir,opts=>{calls.push(opts.host);return connect(local)});
 t.after(()=>relay.close());
 await once(relay,'listening');
 a.paths.socket=join(dir,'provider.sock');
 const h=a.open(),g=h.options.managed;
 await (await h.options.transport(a.url,a.request)).text();
 const {seal,...binding}=order;
 const old=a.snapshot;
 const saved={...old,model:'next-1',protocol:'anthropic-native'};
 a.models.save(saved,old.revision,old.id);
 await assert.rejects(h.options.transport(a.url,a.request));
 const after=a.models.snapshot();
 a.advance(10);
 const next={...order,ip:'8.8.8.8',replaces:hash(binding),policy:{...order.policy,config:after.revision,
  model:after.model,protocol:after.protocol,tariff:{...order.policy.tariff,version:order.policy.tariff.version+1}}};
 const r={...online,serial:2,revision:2};
 assert.throws(()=>send(r,{...next,replaces:'wrong'},sensor,false));
 assert.throws(()=>send(r,{...next,policy:{...next.policy,money:51}},sensor,false));
 send(r,next,sensor,false);
 const url=new URL('messages',after.base);
 const request={...a.request,headers:{'x-api-key':after.key,'anthropic-version':'2023-06-01'},body:Buffer.from(JSON.stringify({model:after.model}))};
 await (await h.options.transport(url,request)).text();
 assert.equal(a.requests.length,2);
 assert.equal(a.requests[1].path,'/v1/messages');
 assert.deepEqual(calls,['1.1.1.1','8.8.8.8']);
 assert.equal(a.requests[1].headers.authorization,undefined);
 assert.equal(g.db.prepare('SELECT sum(charged) AS n FROM managed_calls').get().n,34);
 await assert.rejects(h.options.transport(url,request),/Budget exhausted/);
 assert.throws(()=>send({...r,serial:3},order,sensor,false));
 h.stop();h.close();
});

test('a configuration change invalidates a buffered response and preserves the charge',async t=>{
 const {a,order,send}=await setup(t);
 order.foreground=true;
 send({pages:1,state:'online',offline:[]});
 const h=a.open(),g=h.options.managed;
 const late=await h.options.transport(a.url,a.request);
 const old=a.snapshot;
 a.models.save({...old,model:'replacement'},old.revision,old.id);
 await assert.rejects(late.text());
 await assert.rejects(h.options.transport(a.url,a.request));
 assert.equal(a.requests.length,1);
 const row=g.db.prepare('SELECT charged,state FROM managed_calls').get();
 assert.equal(row.state,'unknown');assert.equal(row.charged,17);
 h.stop();h.close();
});

import {evidence as currentEvidence} from '../server/dist/core/isolated-host.js';
test('drained expiry-only renewal retains spend and rejects extra charge',async t=>{
 const ctx=await setup(t),{a,op,order,sensor,trust}=ctx;
 order.policy={...order.policy,tasks:[],roles:{},expires:a.clock()+60000}
 const {review,report,issue}=signedFlow(ctx);
 issue({},true);
 const h=a.open(),g=h.options.managed;
 await (await h.options.transport(a.url,a.request)).text();
 h.stop();h.close();
 const clean=JSON.parse(readFileSync(a.seal));
 a.advance(61000);
 const old=g.read(),p={...old.p,expires:old.p.expires+60000};
 g.resume(old.version);
 g.update(old.version,p);
 const seal={...clean,evidence:currentEvidence(g)};
 writeFileSync(a.seal,JSON.stringify(seal),{mode:0o600});
 const next={...order,policy:p,seal,replaces:JSON.parse(readFileSync(join(trust.journal,'tip.json'))).binding};
 const signed=authorize(op.privateKey,next,{...review,digest:hash(next),floor:seal.floor,ledger:seal.evidence.ledger});
 const active=observe(sensor.privateKey,trust.operator,signed,{...report,pages:0,state:'offline',order:hash(next),observed:a.clock(),revision:2,serial:2},a.clock());
 const tip=JSON.parse(readFileSync(join(trust.journal,'tip.json')));
 const renewal={tip:hash(tip),clean:hash(seal),next:hash(next)};
 const run=(pin=renewal)=>publish({...trust,renewal:pin},signed,active,false,a.clock());
 assert.throws(()=>publish(trust,signed,active,false,a.clock()));
 for(const key of ['tip','next','clean'])assert.throws(()=>run({...renewal,[key]:'x'}));
 const lease=join(trust.state,'running');writeFileSync(lease,'x',{flag:'wx'});
 assert.throws(()=>run());unlinkSync(lease);
 for(const policy of [{calls:99},{money:200},{expires:a.clock()+900001},{roles:{a:['memory']}},{tasks:['idle']}]){
  const modified={...next,policy:{...p,...policy}};
  const act=packet(sensor,{...active.body,order:hash(modified)});
  assert.throws(()=>publish({...trust,renewal:{...renewal,next:hash(modified)}},packet(op,modified),act,false,a.clock()));
 }
 run();assert.throws(()=>run());
 a.advance(1);
 const online=observe(sensor.privateKey,trust.operator,signed,{...report,order:hash(next),observed:a.clock(),revision:3,serial:3},a.clock());
 publish(trust,signed,online,false,a.clock());
 const after=a.open();
 await assert.rejects(after.options.transport(a.url,a.request),/Budget exhausted/);
 after.stop();after.close();
})

// The activity host publishes on a separate event loop.
for(const mode of ['refresh','revoked','stalled','cancelled','expired']){
 test('foreground publication boundary '+mode,async t=>{
  const ctx=await setup(t),{a,trust}=ctx;
  const {issue}=signedFlow(ctx);
  issue({},true);
  const h=a.open(),flag=join(trust.journal,'publishing'),abort=new AbortController();
  writeFileSync(flag,'');
  try{
   const pending=h.options.transport(a.url,{...a.request,signal:abort.signal}).then(r=>r.text());
   const checked=mode==='refresh'?pending:assert.rejects(pending);
   if(mode==='cancelled')abort.abort();
   if(mode!=='stalled'){
    await new Promise(r=>setTimeout(r,12));
    assert.equal(a.requests.length,0);
    unlinkSync(flag);
    a.advance(mode==='expired'?6000:1);
    if(mode==='refresh'||mode==='revoked')issue({serial:2,observed:a.clock(),...(mode==='revoked'?{revision:2,pages:0,state:'offline',offline:[]}:{})});
   }
   await checked;
   const count=mode==='refresh'?1:0;
   assert.equal(a.requests.length,count);
   assert.equal(h.options.managed.db.prepare('select count(*) n from managed_calls').get().n,count);
  }finally{if(existsSync(flag))unlinkSync(flag);h.stop();h.close()}
 });
}


test('foreground SSE stays single flight across renewed evidence and stops on withdrawal',async t=>{
 const ctx=await setup(t),{a}=ctx;
 const {issue}=signedFlow(ctx);
 issue({},true);
 const h=a.open();
 let upstream,received=0;
 a.server.removeAllListeners('request');
 a.server.on('request',(req,res)=>{
  received++;req.resume();upstream=res;
  res.setHeader('content-type','text/event-stream');
  res.write('data: first\n\n');
 });
 try{
  const r=await h.options.transport(a.url,a.request);
  const reader=r.body.getReader();
  assert.equal((await reader.read()).done,false);
  for(let serial=2;serial<=4;serial++){
   a.advance(1500);issue({serial,observed:a.clock()});
   await new Promise(r=>setTimeout(r,210));
   upstream.write('data: part\n\n');
   assert.equal((await reader.read()).done,false);
  }
  a.advance(1);issue({serial:5,revision:2,observed:a.clock(),pages:0,state:'offline',offline:[]});
  upstream.end('data: [DONE]\n\n');
  await assert.rejects(reader.read());
  assert.equal(received,1);
  assert.equal(h.options.managed.db.prepare("select count(*) n from managed_calls where state='unknown' and charged=17").get().n,1);
 }finally{upstream?.end();h.stop();h.close()}
});


for(const phase of ['headers','monitor','read','withdraw','stuck','cancel']){
 test('music result follow-up: publication during '+phase,async t=>{
  const ctx=await setup(t),{a,order,trust}=ctx;
  order.policy.money=34;
  const {issue}=signedFlow(ctx);issue({},true);
  const h=a.open(),db=h.options.managed.db,flag=join(trust.journal,'publishing');
  const abort=new AbortController();
  let count=0,up;
  a.server.removeAllListeners('request');
  a.server.on('request',(req,res)=>{
   req.resume();count++;
   res.setHeader('content-type','text/event-stream');
   if(count===1)res.end('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"one","type":"function","function":{"name":"music_next","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n');
   else {up=res;if(phase!=='headers')res.flushHeaders()}
  });
  const ask=async body=>h.options.transport(a.url,{...a.request,signal:abort.signal,body:Buffer.from(JSON.stringify({model:a.snapshot.model,stream:true,messages:body}))});
  try{
   let actions=0;
   for await(const x of readEvents(await ask([]),abort.signal))if(x.toolFragments)actions++;
   assert.equal(actions,1);
   const response=ask([{role:'tool',tool_call_id:'one',content:'ok'}]);
   if(phase==='headers'){
    const checked=response.catch(e=>e);
    for(let i=0;i<500&&!up;i++)await new Promise(r=>setTimeout(r,2));assert.ok(up);
    await new Promise(r=>setTimeout(r,145));
    writeFileSync(flag,'');
    await new Promise(r=>setTimeout(r,90));
    unlinkSync(flag);
    a.advance(1);issue({serial:2,observed:a.clock()});
    up.flushHeaders();
    const result=await checked;
    if(result instanceof Error)throw result;
   }
   const second=await response;
   const events=[];
   const consume=async()=>{for await(const x of readEvents(second,abort.signal))events.push(x)};
   const ok=['read','monitor','headers'].includes(phase);
   const outcome=consume().then(()=>null,e=>e);
   if(phase!=='headers'){
   if(phase==='monitor')await new Promise(r=>setTimeout(r,160));
   writeFileSync(flag,'');
   if(phase!=='monitor')up.write('data: {"choices":[{"delta":{"content":"done"}}]}\n\n');
   if(phase==='cancel')abort.abort();
   await new Promise(r=>setTimeout(r,phase==='monitor'?75:35));
   assert.deepEqual(events,[]);
   if(phase!=='stuck'){
    unlinkSync(flag);a.advance(1);
    issue({serial:2,observed:a.clock(),...(phase==='withdraw'?{revision:2,pages:0,state:'offline',offline:[]}:{})});
   }
   }
   up.end((phase==='monitor'||phase==='headers'?'data: {"choices":[{"delta":{"content":"done"}}]}\n\n':'')+'data: [DONE]\n\n');
   const err=await outcome;
   if(ok){assert.ifError(err);assert.deepEqual(events,[{delta:'done'},{done:true}])}
   else {assert.ok(err);assert.deepEqual(events,[])}
   assert.equal(count,2);
   assert.deepEqual(db.prepare('select state,charged from managed_calls order by rowid').all().map(r=>[r.state,r.charged]),[['settled',17],[ok?'settled':'unknown',17]]);
  }finally{if(existsSync(flag))unlinkSync(flag);up?.end();h.stop();h.close()}
 });
}


test('a prior page call leaves no budget for the follow-up and returns a typed error without replay',async t=>{
 const ctx=await setup(t),{a,order}=ctx;
 order.policy.money=34; order.policy.calls=2;
 const {issue}=signedFlow(ctx);issue({},true);
 const h=a.open();
 try{
  for(let i=0;i<2;i++)await (await h.options.transport(a.url,a.request)).text();
  await assert.rejects(h.options.transport(a.url,a.request),e=>e.status===429&&e.code==='model_budget_exhausted');
  assert.equal(a.requests.length,2);
  assert.equal(h.options.managed.db.prepare("select count(*) n from managed_calls where state='settled'").get().n,2);
 }finally{h.stop();h.close()}
});

test('offline signatures and publication require the explicit operator list',async t=>{
 const {a,order,op,sensor,trust,send}=await setup(t);
 const attempt=o=>observe(sensor.privateKey,trust.operator,packet(op,o),{order:hash(o),healthy:true,complete:true,
   observed:a.clock(),pages:0,state:'offline',serial:1,revision:1,offline:['a']},a.clock());
 for(const offlineRoles of [undefined,[],['other']]){
  const o={...order,foreground:false,offlineRoles};
  assert.throws(()=>attempt(o));assert.throws(()=>send({},o));
 }
 const valid={...order,foreground:false,offlineRoles:['a']};
 assert.deepEqual(attempt(valid).body.offline,['a']);
 send({},valid);
});
