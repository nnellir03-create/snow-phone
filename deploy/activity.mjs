import {randomUUID,verify,createPublicKey} from 'node:crypto';
import {hash} from './private-control.mjs';
import {observe} from './private-sign.mjs';
const natural=x=>Number.isSafeInteger(x)&&x>=0;
function check(ok){if(!ok)throw Error('Incomplete activity or checkpoint')}
// Events and timestamps must come from the authenticated admission service.
// A lost tab or sequence poisons this epoch until independent reconciliation.
export function pages(revision,serial,authority){
 check(natural(revision)&&natural(serial));
 const live=new Map(),seen=new Set();
 const epoch=randomUUID();
 let complete=revision===0&&serial===0&&!authority;
 const valid=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
 let last=0,healthy=true,observed=0;
 function guard(ok){if(!ok)healthy=false;check(healthy)}
 function clock(now){
   guard(natural(now)&&now>=last);
   for(const at of live.values())guard(now-at<5000);
   last=now;
 }
 return {
  challenge(){return {epoch,revision,serial}},
  reconcile(packet,now=Date.now()){
   clock(now);
   const {body,signature}=packet;
   check(!complete&&authority&&!seen.size&&body.epoch===epoch&&body.revision===revision&&body.serial===serial&&
    body.complete===true&&natural(body.observed)&&body.observed<=now&&now-body.observed<2000&&
    Array.isArray(body.ids)&&body.ids.length<=64&&body.ids.every(valid)&&new Set(body.ids).size===body.ids.length);
   const pub=createPublicKey(authority);
   check(pub.asymmetricKeyType==='ed25519'&&verify(null,Buffer.from(JSON.stringify(body)),pub,Buffer.from(signature,'base64')));
   for(const id of body.ids){seen.add(id);live.set(id,body.observed)}
   complete=true;revision++;
  },
  event(id,type,now){
   clock(now);
   guard(typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id));
   if(type==='open'){
    guard(!seen.has(id)&&seen.size<10000);seen.add(id);live.set(id,now);revision++;
   }else{
    guard(live.has(id));
    if(type==='close'){live.delete(id);revision++}
    else{guard(type==='beat');live.set(id,now)}
   }
  },
  sample(now){
   clock(now);check(complete&&seen.size&&now>observed);observed=now;
   guard(natural(revision)&&natural(++serial));
   return {healthy:true,complete:true,observed,serial,revision,pages:live.size,state:live.size?'online':'offline'};
  }
 };
}
export function activity(source,key,operator,order,now=Date.now()){
 const report=source.sample(now);
 // Foreground-only rollout. No role grants inferred from configuration.
 return observe(key,operator,order,{...report,order:hash(order.body),offline:[]},now);
}
// Only call offline after writers and publishers have drained. A newly
// calculated manifest cannot authorize restore without a separate trusted pin.
export function checkpoint(clean,tip,pin){
 const order=tip.route.body;
 check(clean.drained===true&&clean.install===false&&natural(clean.floor)&&clean.floor>0&&
  clean.floor===tip.revision&&natural(tip.serial)&&tip.serial>0&&
  clean.id===order.id&&typeof order.id==='string'&&order.id.length&&
  typeof order.policy.source==='string'&&order.policy.source.length&&
  clean.evidence.head.generation===order.policy.source&&/^[a-f0-9]{64}$/.test(clean.evidence.ledger));
 const manifest={clean:hash(clean),tip:hash(tip)};
 if(arguments.length===3)check(pin?.clean===manifest.clean&&pin?.tip===manifest.tip);
 return manifest;
}
