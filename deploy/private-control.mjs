// Linux host utility. No signing keys, network calls or database access.
// All directories and the public trust anchors are provisioned independently.
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto';
import {openSync,closeSync,fsyncSync,writeFileSync,renameSync,unlinkSync,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {isIPv4,BlockList} from 'node:net';
import {pathToFileURL} from 'node:url';

const reject=()=>{throw Error('Control evidence refused')};
const positive=x=>Number.isSafeInteger(x)&&x>0;
export const hash=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex');
const deny=new BlockList();
for(const s of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4']){
  const [address,width]=s.split('/');
  deny.addSubnet(address,Number(width));
}
export function pin(ip){
  if(!isIPv4(ip)||deny.check(ip))reject();
  return ip+':443';
}
function signed(key,packet){
  const data=Buffer.from(JSON.stringify(packet.body));
  if(data.length>65536||key.asymmetricKeyType!=='ed25519'||
     !verify(null,data,key,Buffer.from(packet.signature,'base64')))reject();
  return packet.body;
}
function check(path,mode,dir=false){
  const s=lstatSync(path);
  if(realpathSync(path)!==resolve(path)||s.uid!==process.getuid()||(s.mode&0o7777)!==mode||
     (dir?!s.isDirectory():!s.isFile()||s.nlink!==1||s.size>65536))reject();
}
function read(path,mode=0o600){
  check(path,mode);
  return JSON.parse(readFileSync(path,'utf8'));
}
function sync(dir){
  const fd=openSync(dir,'r');
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function write(dir,name,value,mode,first=false){
  const path=join(dir,name),tmp=first?path:join(dir,randomUUID());
  const bytes=Buffer.from(JSON.stringify(value));
  if(bytes.length>65536)reject();
  const fd=openSync(tmp,'wx',mode);
  try{writeFileSync(fd,bytes);fsyncSync(fd)}finally{closeSync(fd)}
  if(!first)renameSync(tmp,path);
  sync(dir);
}
// Only a signed successor may change a live provider. Same deployment, same
// authorization ceiling and role scopes, monotonically newer configuration.
function successor(o,prev,control,revision){
  const previous=read(join(control,'approval.json'),0o400);
  if(hash(previous)!==prev.grant||o.replaces!==prev.binding||revision<=prev.revision||
     o.id!==previous.id||o.desktop!==previous.desktop||o.foreground!==previous.foreground||
     !positive(o.policy.config)||o.policy.config<=previous.policy.config)reject();
  const scope=({model,base,protocol,config,tariff,...rest})=>rest;
  if(hash(scope(o.policy))!==hash(scope(previous.policy))||
     o.policy.tariff.currency!==previous.policy.tariff.currency||
     o.policy.tariff.version<=previous.policy.tariff.version)reject();
}
// Only a separately pinned, stopped foreground deployment may extend an expired
// lease. The operator approves the old tip AND the complete replacement order.
function renewForeground(trust,prev,o,a,now){
  const prior=prev.route.body,proof=trust.renewal;
  const clean=read(join(trust.state,'clean.json'));
  const oldGrant=read(join(trust.control,'approval.json'),0o400);
  const {seal:previousSeal,...binding}=prior;
  const day=stamp=>new Intl.DateTimeFormat('en-CA',{timeZone:o.policy.zone}).format(stamp);
  const scope=({seal,replaces,policy:{expires,...policy},...other})=>({policy,...other});
  if(!proof||proof.tip!==hash(prev)||proof.next!==hash(o)||proof.clean!==hash(clean)||
    lstatSync(join(trust.state,'running'),{throwIfNoEntry:false})||
    hash(binding)!==prev.binding||hash(previousSeal)!==prev.seal||hash(oldGrant)!==prev.grant||
    oldGrant.serial!==prev.serial||oldGrant.revision!==prev.revision||
    o.replaces!==prev.binding||hash(scope(prior))!==hash(scope(o))||
    o.foreground!==true||o.policy.tasks.length!==0||Object.keys(o.policy.roles).length||
    o.seal.install!==false||o.seal.floor!==prev.revision||hash(o.seal)!==hash(clean)||
    a.serial!==prev.serial+1||a.revision!==prev.revision+1||a.pages!==0||a.offline.length||
    !positive(prior.policy.expires)||prior.policy.expires>now||prev.until>now||
    day(now)!==day(prev.observed)||day(now)!==day(o.policy.expires)||
    o.policy.expires-now>900000)reject();
}

export function publish(trust,order,activity,first=false,now=Date.now()){
  const {control,state,journal}=trust;
  for(const dir of [control,state,journal])check(dir,0o700,true);
  if(new Set([control,state,journal].map(d=>lstatSync(d,{bigint:true}).ino+':'+lstatSync(d).dev)).size!==3)reject();
  const operator=createPublicKey(trust.operator),sensor=createPublicKey(trust.sensor);
  if(operator.equals(sensor))reject();
  const o=signed(operator,order),a=signed(sensor,activity);
  const {id,configId,desktop,policy,seal}=o,{revision,serial,pages,offline,observed,until}=a;
  const endpoint=pin(o.ip),base=new URL(policy.base),tariff=policy.tariff;
  if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash||base.port||
     base.origin!==o.origin||base.href!==policy.base||!base.pathname.endsWith('/')||
     !['openai-compatible','gemini-native','anthropic-native'].includes(policy.protocol)||policy.enabled!==true||!positive(policy.expires)||policy.expires<=now||
     !positive(policy.calls)||!positive(policy.money)||tariff.kind!=='request'||!positive(tariff.version)||
     tariff.noFallback!==true||tariff.confirmed!==true||!positive(tariff.perRequest)||
     !positive(o.limit)||tariff.perRequest>o.limit||tariff.perRequest>policy.money||
     !id||seal.id!==id||seal.drained!==true||seal.evidence.head.generation!==policy.source||
     !Number.isSafeInteger(seal.floor)||seal.floor<0||revision<=seal.floor)reject();
  if(a.order!==hash(o)||!positive(revision)||!positive(serial)||!positive(observed)||!positive(until)||
     observed>now||until<=now||until-observed>6000||!Number.isSafeInteger(pages)||pages<0||
     a.state!==(pages?'online':'offline')||!Array.isArray(offline)||pages&&offline.length||
     offline.some(r=>typeof r!=='string'||!Object.hasOwn(policy.roles,r))||
     offline.some(r=>!Array.isArray(o.offlineRoles)||!o.offlineRoles.includes(r)))reject();
  const lock=join(journal,'publishing');
  const fd=openSync(lock,'wx',0o600);
  closeSync(fd);
  let publishing=false;
  try{
    sync(journal);
    const live=join(state,'clean.json'),tip=join(journal,'tip.json');
    const grant={foreground:o.foreground===true,id,policy,desktop,configId,offline,revision,pages,observed,until,serial};
    const {seal:unused,...binding}=o;
    if(first){
      if(o.replaces!==undefined)reject();
      if(seal.install!==true||seal.floor!==0||['running','clean.json'].some(n=>lstatSync(join(state,n),{throwIfNoEntry:false}))||
         lstatSync(tip,{throwIfNoEntry:false})||lstatSync(join(control,'approval.json'),{throwIfNoEntry:false}))reject();
      publishing=true;
      write(state,'clean.json',seal,0o600,true);
    }else{
      const prev=read(tip);
      if(prev.binding!==hash(binding)){
        if(trust.renewal)renewForeground(trust,prev,o,a,now);
        else successor(o,prev,control,revision);
      }
      if(!positive(prev.serial)||!positive(prev.revision)||!positive(prev.observed)||!positive(prev.until)||serial<=prev.serial||observed<=prev.observed||
         revision<prev.revision||hash(read(live))!==hash(seal)||
         (prev.seal!==hash(seal)&&(seal.install!==false||seal.floor<prev.revision))||
         (revision===prev.revision&&!pages&&(observed>=prev.until||prev.activity!==hash([pages,offline]))))reject();
    }
    // Persist the fence before either output. Never remove it after a partial write.
    publishing=true;
    write(journal,'tip.json',{route:order,grant:hash(grant),binding:hash(binding),seal:hash(seal),revision,serial,observed,until,activity:hash([pages,offline])},0o600,first);
    write(control,'approval.json',grant,0o400,first);
    publishing=false;
    return endpoint;
  }finally{if(!publishing){unlinkSync(lock);sync(journal)}}
}

import {connect,createServer} from 'node:net';
import {chmodSync} from 'node:fs';

// Opaque TLS bytes only. Never parse CONNECT or infer a target from client input.
export function tunnel(trust,order,dir,dial=connect){
  check(dir,0o700,true);
  const o=signed(createPublicKey(trust.operator),order);
  pin(o.ip);
  const {seal,...binding}=o;
  const tip=read(join(trust.journal,'tip.json'));
  const expires=o.policy.expires;
  if(hash(binding)!==tip.binding||!positive(expires)||expires<=Date.now())reject();
  const path=join(dir,'provider.sock');
  if(lstatSync(path,{throwIfNoEntry:false}))reject();
  const server=createServer(client=>{
    let address;
    try{
      const current=read(join(trust.journal,'tip.json'));
      const grant=read(join(trust.control,'approval.json'),0o400);
      const now=Date.now();
      const route=signed(createPublicKey(trust.operator),current.route);
      const {seal:checkpoint,...next}=route;
      pin(route.ip);
      if(route.id!==o.id||route.policy.expires!==expires||now>=expires||
         current.binding!==hash(next)||current.seal!==hash(checkpoint)||current.seal!==hash(seal)||
         current.grant!==hash(grant)||!positive(grant.until)||grant.until<=now||grant.observed>now||
         lstatSync(join(trust.journal,'publishing'),{throwIfNoEntry:false}))reject();
      address=route.ip;
    }catch{client.destroy();return}
    const peer=dial({host:address,port:443,family:4});
    const close=()=>{client.destroy();peer.destroy()};
    for(const s of [client,peer]){
      s.on('error',close).on('close',close);
      s.setTimeout(90000,close);
    }
    client.pipe(peer).pipe(client);
  });
  server.maxConnections=4;
  server.listen(path,()=>chmodSync(path,0o600));
  return server;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [mode,trust,order,activity]=process.argv.slice(2);
    if(mode==='tunnel'){
      process.umask(0o077);
      tunnel(read(trust,0o400),read(order),activity);
    }else{
    if(!['install','refresh'].includes(mode))reject();
    console.log('Approved fixed destination',publish(read(trust,0o400),read(order),read(activity),mode==='install'));
    }
  }catch{console.error('Denied: verify signed inputs, time, external checkpoint and file ownership.');process.exitCode=1}
}
