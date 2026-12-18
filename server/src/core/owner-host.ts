import {randomUUID,createHash,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {request} from 'node:http';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {LocalAccess} from '../security.ts';
import {fail,parse} from '../contracts.ts';
import {ManagedBudget,type Policy} from '../business/managed-budget.ts';
import type {openAuthority} from '../business/authority.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {evidence,room} from './isolated-host.ts';
import {providerTransport} from './production-host.ts';
import {foreground} from './foreground.ts';
import type {Transport} from '../upstream.ts';
import type {BackgroundRegistry} from './background.ts';
import type {DailyOptions} from './character-daily.ts';
import type {WakeOptions} from './character-wake.ts';

const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const zone='Asia/Hong_Kong';
const bits={habit:0,event:0,idle:0,schedule:11,diary:12,memory:13};
type Task=keyof typeof bits;
type Authority=Awaited<ReturnType<typeof openAuthority>>;
const tasks=Object.keys(bits) as Task[];
const money=z.int().positive().max(1000000000);
const grant=z.strictObject({version:z.int().nonnegative(),config:z.int().nonnegative(),scope:z.string().length(64),
 roles:z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)).min(1).max(100),
 perRequest:money,money,calls:z.int().min(1).max(10000),expires:z.int().positive(),
 confirmed:z.literal(true),resume:z.boolean(),
 reads:z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),z.enum(['calendar.read','memory.read'])).optional()});
const switches=z.strictObject({
 version:z.int().nonnegative(),config:z.int().nonnegative(),scope:z.string().length(64),
 access:z.array(z.strictObject({role:z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
   tasks:z.array(z.enum(['habit','event','idle','memory','schedule','diary'])).min(1).max(6)})).min(1).max(100),
 reads:grant.shape.reads,
 unlimited:z.literal(true),confirmed:z.literal(true),resume:z.boolean()
});
function post(dir:string,path:string,body:object){
 return new Promise<void>((resolve,reject)=>{
  const req=request({socketPath:dir+'/activity.sock',agent:false,path,method:'POST',signal:AbortSignal.timeout(3000)},res=>{
   res.resume();res.once('end',()=>res.statusCode===204?resolve():reject(Error('Owner control denied')));
   res.once('error',reject);
  });
  req.once('error',reject);req.end(JSON.stringify(body));
 });
}
export async function ownerHost(authority:Authority,models:ConfigRepository,root:string,dir='/run/sp-activity'){
 const {repo,generation}=authority;
 repo.assertBackgroundAuthority(authority.guard,generation);
 if(repo.conversations.hasImportedHistory())throw Error('Imported history not authorized');
 const id=randomUUID(),pub=readFileSync(dir+'/pub');
 const command=(path:string,data={})=>post(dir,path,{id,...data});
 let changing=false,paused=false,cancel=0;
 function read(){
  const {body,signature}=JSON.parse(readFileSync(dir+'/lease','utf8'));
  const now=Date.now();
  if(!verify(null,Buffer.from(JSON.stringify(body)),pub,Buffer.from(signature,'base64'))||body.id!==id||
    !Number.isSafeInteger(body.now)||body.now>now||body.until!==body.now+4500||body.until<=now)throw Error('Stale activity');
  return body;
 }
 function matched(p:Policy){
  try{
   const s=models.snapshot(p.config);
   return p.source===generation&&s.model===p.model&&s.base===p.base&&s.protocol===p.protocol&&models.isApproved(s.base);
  }catch{return false}
 }
 function lease(p:Policy):string|false{
  try{
   if(changing||paused||gate.stopped||!p.enabled||p.expires<=Date.now()||!matched(p))return false;
   const body=read();
   return body.offline===true&&body.digest===hash(p)&&body.epoch;
  }catch{return false}
 }
 const gate:ManagedBudget=new ManagedBudget(repo,models,Date.now,()=>room(root,generation),()=>authority.guard(),
   (role,task,p)=>{
    const proof=lease(p),row=proof&&repo.get('char',role);
    if(!row||JSON.parse(row.payload).permissions?.[bits[task]]!==true)return false;
    return proof+'-'+row.revision;
   },true);
 const pending=()=>gate.db.prepare("SELECT 1 FROM managed_calls WHERE state='sent'").get();
 if(pending())throw Error('Unsettled ledger');
 const checkpoint=evidence(gate);
 await command('/boot',{seal:hash(checkpoint)});
 read();
 const relay=foreground(dir);
 const transport:Transport=async(url,req)=>{
  const p=gate.read()?.p;
  if(!p||!req.beforeSend||!gate.consume(req.beforeSend)||!lease(p))throw Error('Unreserved request');
  return providerTransport(models,p,()=>!!lease(p),relay.transport)(url,req);
 };
 function candidates(){
  return gate.db.prepare("SELECT id,payload,revision FROM profiles WHERE kind='char' ORDER BY ordinal,id").all().flatMap(row=>{
   const profile=JSON.parse(String(row.payload)),id=String(row.id);
   const allowed=tasks.filter(t=>profile.permissions?.[bits[t]]===true);
   const organize=allowed.includes('memory')&&gate.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_settings'").get()?
     !!gate.db.prepare("SELECT 1 FROM memory_settings WHERE role_id=? AND json_extract(value,'$.organize')=1").get(id):false;
   return allowed.length&&/^[a-zA-Z0-9_-]{1,64}$/.test(id)?[{id,name:String(profile.remark||profile.nickname||profile.name||id).slice(0,120),tasks:allowed,organize,revision:row.revision}]:[];
  });
 }
 function status(){
  const saved=gate.read(),p=saved?.p,roles=candidates(),config=models.read();
  const current=config.configs.find(c=>c.id===config.activeId);
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const totals=gate.db.prepare('SELECT count(*) used,coalesce(sum(charged),0) spent FROM managed_calls WHERE day=?').get(date)!;
  const guard=gate.db.prepare('SELECT * FROM managed_guard').get()!;
  const blocked=guard.blocked===config.revision||Number(guard.failures)>=3||Number(guard.until_ms)>Date.now();
  let valid=false,lost=0,recovery='',pages=0;
  try{const proof=read();valid=!!p&&proof.digest===hash(p);({lost,recovery,pages}=proof)}catch{}
  const enabled=!!p?.enabled&&valid&&matched(p)&&p.expires>Date.now()&&!paused;
  return {...totals,lost,recovery,pages,version:saved?.version??0,scope:hash(roles),roles,config:config.revision,
    model:current?.model??'',host:current?new URL(current.base).hostname:'',enabled,blocked,
    configured:!!p?.enabled,expires:p?.expires,calls:p?.calls,money:p?.money,perRequest:p?.tariff.perRequest,
    reads:Object.fromEntries(Object.entries(p?.agent??{}).filter(([,v])=>v.read).map(([k,v])=>[k,v.read])),
    unlimited:p?.risk==='explicit-unlimited',access:p?.enabled?p.roles:{},
    selected:p?Object.keys(p.roles):[],changed:!!p&&!matched(p)};
 }
 function register(app:FastifyInstance,access:LocalAccess){
  const path='/api/v1/b2/background-budget';
  app.get(path,async(req,reply)=>{access.authorize(req);reply.header('Cache-Control','no-store');return status()});
  app.post(path,async(req,reply)=>{
   access.authorize(req);reply.header('Cache-Control','no-store');
   const disabling=(req.body as {disable?:boolean})?.disable===true;
   if(disabling){
    cancel++;paused=true;
    const old=gate.read();
    if(old?.p.enabled)gate.update(old.version,{...old.p,enabled:false});
    await command('/revoke');
    return status();
   }
   if(changing)return fail(409,'config_changed');
   const stamp=cancel;
   changing=true;
   try{
    const old=gate.read(),v=old?.version??0;
    if((req.body as {recover?:boolean})?.recover===true){
     const data=parse(z.strictObject({recover:z.literal(true),recovery:z.string().length(64)}),req.body);
     await command('/recover',{recovery:data.recovery});return status();
    }
    const x=parse(z.union([grant,switches]),req.body),s=status();
    if(x.version!==v||x.config!==s.config||x.scope!==s.scope||pending())return fail(409,'config_changed');
    if(('money' in x&&(x.money<x.perRequest||x.expires<=Date.now()||x.expires>Date.now()+366*86400000))||s.blocked&&!x.resume)
      return fail(422,'invalid_request');
    const model=models.snapshot(x.config);
    if(!models.isApproved(model.base)||!model.key)return fail(422,'upstream_approval_required');
    const selections='access' in x?x.access:x.roles.map(role=>({role,tasks:s.roles.find(r=>r.id===role)?.tasks??[]}));
    if(selections.some(a=>!a.tasks.length||new Set(a.tasks).size!==a.tasks.length||
      !s.roles.some(r=>r.id===a.role&&a.tasks.every(k=>r.tasks.includes(k)))))return fail(422,'invalid_request');
    const roles=Object.fromEntries(selections.map(r=>[r.role,r.tasks]));
    if(Object.keys(roles).length!==selections.length)return fail(422,'invalid_request');
    for(const [role,kind] of Object.entries(x.reads??{})){
      if(!Object.hasOwn(roles,role)||!roles[role].includes('idle')||
        kind==='memory.read'&&!roles[role].includes('memory'))return fail(422,'invalid_request');
    }
    const agent=Object.keys(x.reads??{}).length?Object.fromEntries(Object.entries(roles)
      .filter(([,allowed])=>allowed.includes('idle')).map(([role])=>[role,{send:true,read:x.reads?.[role]}])):undefined;
    const limits='access' in x?{expires:Number.MAX_SAFE_INTEGER,money:null,calls:null,risk:'explicit-unlimited'}:
      {expires:x.expires,money:x.money,calls:x.calls};
    const p=gate.preview({enabled:true,zone,source:generation,tasks,roles,config:x.config,base:model.base,
      model:model.model,protocol:model.protocol,...limits,
      tariff:{kind:'access' in x?'unknown':'request',confirmed:!('access' in x),noFallback:true,version:v+1,currency:'CNY',
       input:0,output:0,cached:0,reasoning:0,tier:0,minimum:0,perRequest:'access' in x?0:x.perRequest},agent});
    paused=true;
    await command('/revoke');
    access.authorize(req);
    if(cancel!==stamp||!matched(p)||hash(candidates())!==x.scope)return fail(409,'config_changed');
    const version=gate.update(v,p);
    if(x.resume&&s.blocked)gate.resume(version);
    try{
     await command('/grant',{digest:hash(p),host:new URL(p.base).hostname,expires:p.expires});
     if(stamp!==cancel||read().digest!==hash(p))throw Error('Unconfirmed policy');
     access.authorize(req);
     repo.transaction(()=>{
       if(!matched(p)||hash(candidates())!==x.scope||gate.read()?.version!==version)throw Error('Grant changed');
       if('access' in x)for(const r of selections)if(r.tasks.includes('memory')){
         const row=gate.db.prepare('SELECT value FROM memory_settings WHERE role_id=? AND role_id IN (SELECT role_id FROM memory_runtime_registry WHERE archived=0)').get(r.role);
         if(!row)throw Error('Memory unavailable');
         const value=JSON.parse(String(row.value));
         if(value.organize!==true)gate.db.prepare('UPDATE memory_settings SET value=? WHERE role_id=?').run(JSON.stringify({...value,organize:true}),r.role);
       }
     });
     paused=false;
    }catch{
     if(gate.read()?.version===version)gate.update(version,{...p,enabled:false});
     await command('/revoke');return fail(503,'activity_unavailable');
    }
    return status();
   }finally{changing=false}
  });
 }
 const common={verifiedHead:checkpoint.head,zone,drained:true,managed:gate,now:Date.now};
 const daily:DailyOptions={...common,modes:{diary:'server',schedule:'server'},permission:(r,k)=>gate.grant(r,k)};
 const wake:WakeOptions={...common,grant:r=>gate.grant(r,'habit')??gate.grant(r,'event')??gate.grant(r,'idle'),
   desktop:()=>candidates().find(r=>gate.grant(r.id,'habit'))?.id,
   protection:{enabled:true,tariff:'managed-request',unlimitedFor:r=>gate.read()?.p.risk==='explicit-unlimited'&&
     !!(gate.grant(r,'habit')||gate.grant(r,'event')||gate.grant(r,'idle')),approvedModel:s=>{
    const p=gate.read()?.p;return !!p&&matched(p)&&p.model===s.model&&p.base===s.base&&p.protocol===s.protocol;
   },seal:checkpoint.wake}};
 const backgroundDispatch:BackgroundRegistry=new Map([['memory-receipt',{
    enabled:profile=>!!gate.grant(profile.id,'memory'),
    allows:(profile,_action,event)=>!!gate.db.prepare("SELECT 1 FROM managed_calls WHERE role=? AND task='memory' AND token=?").get(profile.id,event),
    run:job=>gate.db.prepare("SELECT 1 FROM managed_calls WHERE role=? AND token=? AND state='settled'").get(job.role,job.event)?'done':'cancelled'
 }]]);
 return {options:{ownerRegister:register,managed:gate,daily,wake,backgroundDispatch,transport},stop:()=>{gate.stopped=true},close:async()=>{
   gate.stopped=true;authority.guard();
   if(pending()||changing)throw Error('Drain required');
   await command('/clean',{seal:hash(evidence(gate))});
 }};
}
