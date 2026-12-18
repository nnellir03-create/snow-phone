import {randomUUID,verify,createPublicKey} from 'node:crypto';
import {hash} from './private-control.mjs';
import {observe} from './private-sign.mjs';
const natural=x=>Number.isSafeInteger(x)&&x>=0;
function check(ok){if(!ok)throw Error('Incomplete activity or checkpoint')}
// Events and timestamps must come from the authenticated admission service.
// Strict mode requires independent reconciliation after a lost tab.
export function pages(revision,serial,authority,foregroundOnly=false){
 check(natural(revision)&&natural(serial));
 const live=new Map(),seen=new Set();
 const epoch=randomUUID();
 let complete=revision===0&&serial===0&&!authority;
 const valid=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
 let last=0,healthy=true,observed=0;
 const confirmed=new Set(),missing=new Set(),sequence=new Map();
 function guard(ok){if(!ok)healthy=false;check(healthy)}
 function clock(now){
   guard(natural(now)&&now>=last);
   for(const [id,at] of live){
     if(now-at<5000)continue;
     guard(foregroundOnly===true);
     if(!missing.has(id)){missing.add(id);confirmed.delete(id);revision++}
   }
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
  event(id,type,now,seq){
   clock(now);
   guard(typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id));
   if(type==='open'){
    guard(!seen.has(id)&&seen.size<10000);seen.add(id);live.set(id,now);revision++;
   }else{
    guard(live.has(id));
    if(foregroundOnly){
      // IDs are issued by SP on admission and cannot be reused within this epoch.
      const prior=sequence.get(id)??0;
      check(Number.isSafeInteger(seq)&&seq===prior+1);
      sequence.set(id,seq);
    }
    if(missing.delete(id))revision++;
    if(type==='close'){confirmed.delete(id);sequence.delete(id);live.delete(id);revision++}
    else{guard(type==='beat');confirmed.add(id);live.set(id,now)}
   }
  },
  sample(now){
   clock(now);check(complete&&seen.size&&now>observed);observed=now;
   // Incomplete observations cannot grant offline work. A live heartbeat
   // is required to resume a foreground-only lease after a gap.
   if(missing.size&&!confirmed.size)return;
   guard(natural(revision)&&natural(++serial));
   return {healthy:true,complete:true,observed,serial,revision,pages:live.size,state:live.size?'online':'offline'};
  }
 };
}
export function activity(source,key,operator,order,now=Date.now()){
 const report=source.sample(now);
 if(!report)return;
 // A closed page alone cannot authorize a role. Require an explicit operator-signed list.
 const o=order.body;
 const offline=report.pages===0&&o.foreground===false&&o.policy.enabled===true
   ?o.offlineRoles??[]:[];
 return observe(key,operator,order,{...report,order:hash(o),offline},now);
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
