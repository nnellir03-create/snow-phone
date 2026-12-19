import {setTimeout as delayPublication} from 'node:timers/promises';
import {closeSync,fsyncSync,lstatSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ManagedBudget,type Policy} from '../business/managed-budget.ts';
import type {openAuthority} from '../business/authority.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {configBase,target,modelsTarget} from '../b1/client.ts';
import {nativeHeaders} from '../b1/native.ts';
import {socketTransport,type Transport} from '../upstream.ts';
import {evidence,room} from './isolated-host.ts';
import type {BackgroundRegistry} from './background.ts';
import type {DailyOptions} from './character-daily.ts';
import type {WakeOptions} from './character-wake.ts';

type Authority=Awaited<ReturnType<typeof openAuthority>>;
export function productionRequested(env:NodeJS.ProcessEnv){
  if(env.SP_BACKGROUND===undefined)return false;
  if(env.SP_BACKGROUND!=='private-v1'||env.SP_SCOPE!=='prod'||env.SP_PRIVATE_MODE!=='unix'||
    !env.SP_PRIVATE_ORIGIN||env.SP_F2_TEST!==undefined||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||
    [env.SNOW_PHONE_CORE_TAILNET,env.NELLIE_CORE_TAILNET].includes('1')||
    Object.keys(env).some(k=>k.startsWith('SNOW_PHONE_SYNTHETIC_')))throw Error('Incompatible background mode');
  return true;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function read(path:string,mode:number){
  const s=lstatSync(path);
  if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid?.()||(s.mode&0o7777)!==mode||s.size>65536)
    throw Error('Unsafe control file');
  return JSON.parse(readFileSync(path,'utf8'));
}
function sync(dir:string){
  const fd=openSync(dir,'r');
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function write(path:string,data:unknown){
  const fd=openSync(path,'wx',0o600);
  try{writeFileSync(fd,JSON.stringify(data));fsyncSync(fd)}finally{closeSync(fd)}
}
const consent=z.strictObject({foreground:z.boolean().optional(),serial:z.int().positive(),id:z.string().uuid(),policy:z.unknown(),desktop:z.string().min(1),
  configId:z.string().min(1),offline:z.array(z.string()),revision:z.int().positive(),pages:z.int().nonnegative(),observed:z.int().positive(),until:z.int().positive()});

export function providerTransport(models:ConfigRepository,p:Policy,allowed:()=>boolean,send:Transport):Transport{
  const base=configBase(p.base,p.protocol);
  if(base.href!==p.base)throw Error('Unsupported endpoint');
  return async(url,request)=>{
    const s=models.snapshot(p.config);
    const headers=new Headers(request.headers);
    const credentials:Record<string,string>=p.protocol==='openai-compatible'
      ?{Authorization:'Bearer '+s.key}:nativeHeaders(p.protocol,s.key);
    const list=request.method==='GET';
    const deny=()=>{throw Error('Outbound denied')};
    if(!allowed()||s.base!==p.base||s.model!==p.model||s.protocol!==p.protocol||!models.isApproved(p.base)||
       !s.key||Object.entries(credentials).some(([k,v])=>headers.get(k)!==v))deny();
    if(list){
      if(request.body!==undefined||request.beforeSend||url.href!==modelsTarget(p.base,p.protocol).href)deny();
    }else{
      if(request.method!=='POST'||!request.body||request.body.length>131072)return deny();
      const body=JSON.parse(Buffer.from(request.body).toString());
      if(!body||typeof body!=='object'||Array.isArray(body))deny();
      const gemini=p.protocol==='gemini-native';
      if(gemini?('model' in body||!Array.isArray(body.contents)):body.model!==s.model)deny();
      const stream=gemini?url.search==='?alt=sse':body.stream===true;
      if(url.href!==target(p.base,p.protocol,p.model,stream).href)deny();
    }
    if(request.beforeSend&&!request.beforeSend())throw Error('Outbound grant invalidated');
    request.signal.throwIfAborted();
    return send(url,{...request,headers:list?credentials:{...credentials,'Content-Type':'application/json'}});
  };
}

export function productionHost(authority:Authority,models:ConfigRepository,root:string,
  paths={journal:'/run/sp-journal',control:'/run/sp-consent',state:'/run/sp-seal',socket:'/run/sp-out/provider.sock'},now=Date.now){
  authority.repo.assertBackgroundAuthority(authority.guard,authority.generation);
  if(authority.repo.conversations.hasImportedHistory())throw Error('Imported history not authorized');
  const {state,control,socket,journal}=paths;
  const dir=lstatSync(state);
  if(!dir.isDirectory()||dir.uid!==process.getuid?.()||(dir.mode&0o7777)!==0o700||
    !lstatSync(control).isDirectory()||!lstatSync(socket).isSocket())throw Error('Unsafe control paths');
  const lease=join(state,'running'),seal=join(state,'clean.json');
  const directory=lstatSync(journal);
  if(!directory.isDirectory()||directory.uid!==process.getuid?.()||(directory.mode&0o7777)!==0o700)
    throw Error('Unsafe authorization journal');
  const busy=()=>!!lstatSync(join(journal,'publishing'),{throwIfNoEntry:false});
  const tip=()=>read(join(journal,'tip.json'),0o600);
  let boundSeal:string|undefined;
  const approval=()=>{
    if(busy())throw Error('Publication pending');
    const before=tip(),raw=read(join(control,'approval.json'),0o400);
    const value=consent.parse(raw);
    if(boundSeal!==undefined&&before.seal!==boundSeal)throw Error('Unconfirmed budget seal');
    if(!Number.isSafeInteger(before.serial)||before.serial!==value.serial||before.revision!==value.revision||
       before.observed!==value.observed||before.until!==value.until||
       before.grant!==createHash('sha256').update(JSON.stringify(raw)).digest('hex')||
       !same(before,tip())||busy())throw Error('Unconfirmed publication');
    return value;
  };
  let initial=approval();
  // A split deployment must never charge interactive traffic to the offline ledger.
  if(process.env.SP_FOREGROUND!==undefined&&(initial.foreground!==false||process.env.SP_PAGE_ACTIVITY!=='unix'))
    throw Error('Separate offline authorization required');
  const record=read(seal,0o600);
  // Every clean shutdown consumes the latest observed revision, including
  // apparently valid ones. A fresh pulse alone cannot renew a consumed grant.
  if(!Number.isSafeInteger(record.floor)||record.floor<0||record.drained!==true||record.id!==initial.id||record.evidence?.head?.generation!==authority.generation)
    throw Error('Missing independent approval');
  const sealHash=createHash('sha256').update(JSON.stringify(record)).digest('hex');
  if(tip().seal!==sealHash||busy())throw Error('Unconfirmed budget seal');
  boundSeal=sealHash;
  if(!same(initial,approval()))throw Error('Changed during startup');
  write(lease,{id:initial.id,generation:authority.generation});
  sync(state);
  // A replacement requires a newer signed policy and an idle ledger.
  const identity=({observed,until,offline,revision,pages,serial,...rest}:typeof initial)=>rest;
  let revoked=false,latest=initial;
  let floor:number=record.floor;
  const active=()=>{
    if(revoked)return false;
    try{
      authority.guard();
      // A healthy concurrent publication pauses dispatch until it is durable.
      if(busy())return false;
      const current=approval(),stamp=now();
      if(!same(identity(current),identity(initial))){
        // Journal publication authenticates this transition. Do not mutate the
        // ledger during another transaction or while an old request is settling.
        if(gate.stopped||gate.db.isTransaction||pending())return false;
        const old=gate.read(),next=gate.preview(current.policy);
        const scope=({model,base,protocol,config,tariff,...rest}:Policy)=>rest;
        if(!old||!same(old.p,p)||!same(next,current.policy)||!same(scope(next),scope(p))||
           current.id!==initial.id||current.desktop!==initial.desktop||current.foreground!==initial.foreground||
           current.revision<=Math.max(latest.revision,floor)||current.serial<=latest.serial||
           current.observed<=latest.observed||current.observed>stamp||current.until<=stamp||
           current.until-current.observed>6000||next.expires<=stamp||next.config<=p.config||
           next.tariff.version<=p.tariff.version)throw Error('Unapproved transition');
        const snapshot=models.snapshot(next.config);
        if(snapshot.id!==current.configId||snapshot.base!==next.base||snapshot.model!==next.model||
           snapshot.protocol!==next.protocol||!models.isApproved(next.base)||!same(current,approval()))
          throw Error('Unbound transition');
        gate.update(old.version,next);
        floor=Math.max(floor,latest.revision);
        initial=current;p=next;
      }
      if(models.read().revision!==(initial.policy as Policy).config)return false;
      if(same(identity(current),identity(initial))&&current.observed>=latest.observed&&
         ((current.observed>latest.observed&&current.serial>latest.serial)||same(current,latest))&&current.observed<=stamp&&
         current.until>current.observed&&current.until-current.observed<=6000&&current.revision>=latest.revision&&
         models.snapshot().id===initial.configId){
        if(stamp>=latest.until||current.observed>=latest.until)floor=Math.max(floor,latest.revision);
        if(current.pages||current.until<=stamp)floor=Math.max(floor,current.revision);
        if(current.revision===latest.revision&&!same(current.offline,latest.offline))floor=Math.max(floor,current.revision);
        latest=current;
        return true;
      }
    }catch{/* Lost authority or activity source. */}
    revoked=true;
    return false;
  };
  const gate:ManagedBudget=new ManagedBudget(authority.repo,models,now,()=>room(root,authority.generation),
    ()=>{if(!active())throw Error('Approval expired')},
    (role,task,p)=>{
      if(!active()||now()>=latest.until||latest.pages!==0||latest.revision<=floor||
         !latest.offline.includes(role)||!same(initial.policy,p))return false;
      const row=authority.repo.get('char',role);
      if(!row)return false;
      // Match the stable role switches. Changing a profile invalidates outstanding tickets.
      const flag={habit:0,event:0,idle:0,schedule:11,diary:12,memory:13}[task];
      const permissions=JSON.parse(row.payload).permissions;
      return permissions?.[flag]===true&&latest.revision+'-'+row.revision;
    });
  const pending=()=>gate.db.prepare("SELECT 1 FROM managed_calls WHERE state='sent'").get();
  if(!active()||now()>=latest.until||!same(record.evidence,evidence(gate))||pending())
    throw Error('Offline reconciliation required');
  let p=gate.preview(initial.policy);
  if(!same(initial.policy,p)||!p.enabled||p.expires<=now()||p.source!==authority.generation)
    throw Error('Invalid production authorization');
  const match=(s:{model:string;base:string;protocol:string})=>s.model===p.model&&s.base===p.base&&s.protocol===p.protocol;
  if(!match(models.snapshot(p.config))||!models.isApproved(p.base))throw Error('Configuration mismatch');
  const online=()=>!gate.stopped&&active()&&now()<p.expires&&now()<latest.until&&latest.pages>0&&
    initial.foreground===true&&latest.offline.length===0&&models.isApproved(p.base)&&match(models.snapshot(p.config));
  // Waiting grants no authority. The caller must revalidate the original
  // policy and revision before admission, further reads or delivery.
  const waitPublication=async(signal:AbortSignal)=>{
    const deadline=performance.now()+150,until=latest.until;
    while(busy()){
      signal.throwIfAborted();
      if(gate.stopped||performance.now()>=deadline||now()>=until)throw Error('Outbound denied');
      await delayPublication(5,undefined,{signal});
    }
    signal.throwIfAborted();
    if(performance.now()>=deadline||now()>=until)throw Error('Outbound denied');
  };
  const wire=socketTransport(socket);
  const transport:Transport=async(url,request)=>{
    if(!request.beforeSend&&initial.foreground===true&&busy()){
      const revision=latest.revision,policy=p;
      await waitPublication(request.signal);
      if(!online()||p!==policy||latest.revision!==revision)throw Error('Outbound denied');
    }
    if(!active())throw Error('Outbound denied');
    const bound=p;
    return providerTransport(models,bound,()=>!gate.stopped&&active()&&bound===p&&now()<latest.until&&now()<p.expires,async(url,request)=>{
      if(request.beforeSend){
        if(!gate.consume(request.beforeSend))throw Error('Unreserved transport');
        return wire(url,request);
      }
      const revision=latest.revision;
      if(!online())throw Error('Foreground not authorized');
      return gate.foreground(randomUUID(),bound,()=>online()&&bound===p&&latest.revision===revision,wire,url,request,signal=>busy()?waitPublication(signal):undefined);
    })(url,request);
  };
  // First activation needs an independent, pre-provisioned empty-ledger seal.
  // Never bootstrap from an unverified DB or reset an existing policy.
  if(record.install===true){
    if(gate.read()||authority.repo.wakeManaged()||authority.repo.dailyManaged()||
       gate.db.prepare('SELECT 1 FROM managed_calls').get())throw Error('Not a new ledger');
    gate.update(0,p);
  }else if(!same(gate.read()?.p,p))throw Error('Policy mismatch');
  const common={verifiedHead:record.install===true?authority.repo.watermark():record.evidence.head,zone:p.zone,drained:true,managed:gate,now};
  const daily:DailyOptions={...common,modes:{diary:'server',schedule:'server'},permission:(role,kind)=>gate.grant(role,kind)};
  const wake:WakeOptions={...common,scheduleGrant:r=>gate.grant(r,'schedule'),grant:role=>gate.grant(role,'habit')??gate.grant(role,'event')??gate.grant(role,'idle'),
    desktop:()=>initial.desktop,protection:{enabled:true,tariff:'managed-request',approvedModel:match,seal:record.evidence.wake}};
  // Only local reconciliation of a known receipt. Never initiate a second model call.
  const backgroundDispatch:BackgroundRegistry=new Map([['memory-receipt',{
    enabled:profile=>!!gate.grant(profile.id,'memory'),
    allows:(profile,_action,event)=>!!gate.db.prepare("SELECT 1 FROM managed_calls WHERE role=? AND task='memory' AND token=?").get(profile.id,event),
    run:job=>gate.db.prepare("SELECT 1 FROM managed_calls WHERE role=? AND token=? AND state='settled'").get(job.role,job.event)?'done':'cancelled'
  }]]);
  return {options:{managed:gate,daily,wake,backgroundDispatch,transport},stop:()=>{gate.stopped=true},close:()=>{
    gate.stopped=true;
    authority.guard();
    if(pending()||!same(read(seal,0o600),record))throw Error('Reconciliation required');
    active();
    const consumed=Math.max(floor,latest.revision);
    const temp=join(state,randomUUID());
    write(temp,{...record,floor:consumed,install:false,evidence:evidence(gate)});
    renameSync(temp,seal);
    sync(state);
    unlinkSync(lease);
    sync(state);
  }};
}
