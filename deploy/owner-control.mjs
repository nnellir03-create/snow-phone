import {createHash,generateKeyPairSync,sign,randomUUID,createPublicKey} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,openSync,closeSync,fsyncSync,chmodSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {connect,Socket} from 'node:net';
import {EndpointPolicy} from '../server/dist/upstream.js';
import {listen} from './foreground.mjs';

function atomic(dir,name,value){
 const tmp=join(dir,randomUUID());
 writeFileSync(tmp,value,{mode:0o600,flag:'wx',flush:true});
 renameSync(tmp,join(dir,name));
 const fd=openSync(dir,'r');try{fsyncSync(fd)}finally{closeSync(fd)}
}
const valid=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
function check(ok){if(!ok)throw Error('Owner authority denied')}
export function start(state,run,serve=true){
 process.umask(0o077);
 const file=join(state,'journal'),key=join(state,'signer');
 let record=existsSync(file)?JSON.parse(readFileSync(file)):undefined;
 if(!existsSync(key)){
  check(!record);
  atomic(state,'signer',generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'}));
 }
 const secret=readFileSync(key);
 atomic(run,'pub',createPublicKey(secret).export({type:'spki',format:'pem'}));
 const persist=next=>{atomic(state,'journal',JSON.stringify(next));record=next};
 let stableSince=Date.now();
 let clock=Date.now(),epoch=randomUUID(),closed=false,broken=false;
 const pages=new Map(record?.pages??[]);
 const peers=new Set();
 const stale=()=>[...pages].filter(([,p])=>Date.now()-p.at>90000).map(([id])=>id);
 const fingerprint=ids=>createHash('sha256').update(JSON.stringify(ids)).digest('hex');
 function block(){
  epoch=randomUUID();closed=false;
  for(const peer of peers)peer.destroy();
 }
 function allowed(){
  return !broken&&record?.id&&closed&&!pages.size&&record.digest&&record.expires>Date.now();
 }
 function pulse(){
  const now=Date.now();
  if(now<clock||now-clock>=5000){block();stableSince=now;}
  clock=now;
  // Only expire a completely silent set of pages after a continuous observation window.
  if(!broken&&record?.id&&pages.size&&now-stableSince>=300000&&
     [...pages.values()].every(page=>Number.isSafeInteger(page.at)&&now-page.at>=300000)){
   block();
   try{persist({...record,pages:[]});pages.clear();closed=true}
   catch(error){broken=true;throw error}
  }
  const lost=stale();
  const body={pages:pages.size,lost:lost.length,recovery:fingerprint(lost),id:record?.id,digest:record?.digest||'',epoch,offline:!!allowed(),now,until:now+4500};
  const signature=sign(null,Buffer.from(JSON.stringify(body)),secret).toString('base64');
  try{atomic(run,'lease',JSON.stringify({body,signature}))}catch(e){broken=true;block();throw e}
 }
 function initial(seal){check(!record&&valid(seal));persist({seal,digest:''})}
 function command(path,x){
  check(!broken&&record);
  if(path==='/boot'){
   check(!record.id&&valid(x.seal)&&record.seal===x.seal&&typeof x.id==='string'&&x.id.length===36);
   block();closed=record.resume===true&&!pages.size;
   persist({...record,id:x.id,resume:false});
  }else if(path==='/event'){
   check(record.id&&typeof x.id==='string'&&/^[0-9a-f-]{36}$/.test(x.id));
   if(x.type==='open'){
    block();check(!pages.has(x.id)&&pages.size<64);pages.set(x.id,{seq:0,at:Date.now()});
   }else{
    check(pages.has(x.id)&&x.seq===pages.get(x.id).seq+1);
    if(x.type==='close'){
     pages.delete(x.id);epoch=randomUUID();closed=!pages.size;
    }else{check(x.type==='beat');pages.set(x.id,{seq:x.seq,at:Date.now()})}
   }
   try{persist({...record,pages:[...pages]})}catch(e){broken=true;block();throw e}
  }else{
   check(record.id&&record.id===x.id);
   const resume=!!allowed();
   block();
   if(path==='/recover'){
    const lost=stale();
    check(lost.length>0&&pages.size>lost.length&&fingerprint(lost)===x.recovery);
    for(const key of lost)pages.delete(key);
    persist({...record,pages:[...pages]});
   }else if(path==='/clean'){
    check(valid(x.seal));persist({...record,id:null,seal:x.seal,resume});
   }else if(path==='/grant'){
    check(pages.size&&valid(x.digest)&&typeof x.host==='string'&&/^[a-z0-9.-]{1,253}$/.test(x.host)&&
      Number.isSafeInteger(x.expires)&&x.expires>Date.now());
    persist({...record,digest:x.digest,host:x.host,expires:x.expires});
   }else{check(path==='/revoke');persist({...record,digest:'',host:'',expires:0})}
  }
  pulse();
 }
 if(!serve)return {command,initial,pulse,stop:block};
 check(record);
 for(const name of ['activity.sock','control.sock'])rmSync(join(run,name),{force:true});
 const events=createServer({requestTimeout:3000,headersTimeout:2000,maxHeaderSize:2048},async(req,res)=>{
  try{
   check(req.method==='POST');
   let data='';for await(const chunk of req){data+=chunk;check(data.length<2048)}
   command(req.url,JSON.parse(data));res.writeHead(204).end();
  }catch{res.writeHead(403).end()}
 });
 events.listen(join(run,'activity.sock'),()=>chmodSync(join(run,'activity.sock'),0o600));
 const policy=new EndpointPolicy();
 const relay=listen(run,{base:s=>policy.base(s),async connect(url,signal){
  const version=epoch;
  check(allowed()&&url.hostname===record.host);
  const target=await policy.connect(url,signal);
  check(allowed()&&version===epoch);
  pins.set(target.address,version);return target;
 }},opts=>{
  if(!allowed()||pins.get(opts.host)!==epoch)return new Socket().destroy();
  const peer=connect(opts);peers.add(peer);peer.once('close',()=>peers.delete(peer));return peer;
 });
 const pins=new Map();
 pulse();const timer=setInterval(pulse,1500);
 return {stop(){clearInterval(timer);block();relay.close();events.close()}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const state='/journal',run='/run/sp-activity';
 if(process.argv[2]==='init')start(state,run,false).initial(readFileSync(join(state,'initial'),'utf8').trim());
 else start(state,run);
}
