// Offline operator and live activity sensor run as separate principals.
// No access to SQLite, provider credentials, or the app's writable volumes.
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {readFileSync,lstatSync,realpathSync,openSync,writeFileSync,fsyncSync,closeSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {hash} from './private-control.mjs';

function requireEvidence(ok){
  if(!ok)throw Error('Invalid independent evidence');
}
function packet(key,body){
  requireEvidence(key.type==='private'&&key.asymmetricKeyType==='ed25519');
  return {body,signature:sign(null,Buffer.from(JSON.stringify(body)),key).toString('base64')};
}
// The digest is approved outside the service, including the complete clean
// checkpoint. Never obtain it by hashing a candidate database at startup.
export function authorize(key,order,approval){
  const {seal,policy}=order;
  requireEvidence(approval.reviewed===true&&approval.digest===hash(order)&&
    approval.generation===policy.source&&approval.ledger===seal.evidence.ledger&&
    /^[a-f0-9]{64}$/.test(approval.ledger)&&approval.floor===seal.floor&&
    seal.drained===true&&seal.id===order.id&&seal.evidence.head.generation===policy.source&&
    Number.isSafeInteger(seal.floor)&&seal.floor>=0&&seal.install===(seal.floor===0)&&
    policy.money<=approval.maximum&&policy.calls<=approval.calls&&
    policy.tariff.currency===approval.currency&&policy.tariff.kind==='request'&&
    policy.tariff.perRequest===approval.price&&policy.tariff.confirmed===true&&
    policy.tariff.noFallback===true&&typeof order.foreground==='boolean');
  return packet(key,order);
}
// Only a complete, affirmative observation from the trusted activity collector.
// Keep its original timestamp. Missing heartbeats never imply closed pages.
export function observe(key,operator,signed,report,now=Date.now()){
  const o=signed.body,pub=createPublicKey(operator);
  requireEvidence(pub.asymmetricKeyType==='ed25519'&&!pub.equals(createPublicKey(key))&&
    verify(null,Buffer.from(JSON.stringify(o)),pub,Buffer.from(signed.signature,'base64')));
  const {observed,serial,revision,pages,state,offline}=report;
  requireEvidence(report.healthy===true&&report.complete===true&&report.order===hash(o)&&
    Number.isSafeInteger(observed)&&observed<=now&&now-observed<5000&&
    Number.isSafeInteger(serial)&&serial>0&&Number.isSafeInteger(revision)&&revision>o.seal.floor&&
    Number.isSafeInteger(pages)&&pages>=0&&state===(pages?'online':'offline')&&
    Array.isArray(offline)&&(!pages||!offline.length)&&new Set(offline).size===offline.length&&
    offline.every(r=>typeof r==='string'&&Object.hasOwn(o.policy.roles,r)&&Array.isArray(o.offlineRoles)&&o.offlineRoles.includes(r))&&o.policy.expires>now);
  return packet(key,{order:hash(o),observed,until:Math.min(observed+5000,o.policy.expires),
    revision,serial,pages,state,offline});
}
function check(path,dir=false){
  const s=lstatSync(path);
  requireEvidence(realpathSync(path)===resolve(path)&&s.uid===process.getuid()&&
    (s.mode&0o7777)===(dir?0o700:0o400)&&(dir?s.isDirectory():s.isFile()&&s.nlink===1&&s.size<=65536));
}
function read(path){
  check(dirname(path),true);check(path);
  return readFileSync(path,'utf8');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [mode,keyPath,source,proof,out,publicPath]=process.argv.slice(2);
    requireEvidence(['authorize','observe'].includes(mode));
    const key=createPrivateKey(read(keyPath));
    const input=JSON.parse(read(source)),evidence=JSON.parse(read(proof));
    const result=mode==='authorize'?authorize(key,input,evidence):observe(key,read(publicPath),input,evidence);
    check(dirname(out),true);
    const fd=openSync(out,'wx',0o600);
    try{writeFileSync(fd,JSON.stringify(result));fsyncSync(fd)}finally{closeSync(fd)}
    const dir=openSync(dirname(out),'r');
    try{fsyncSync(dir)}finally{closeSync(dir)}
  }catch{console.error('Signing refused');process.exitCode=1}
}
