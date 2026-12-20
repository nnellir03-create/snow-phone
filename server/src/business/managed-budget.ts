import {ServiceError,languageModelIdSchema} from '../contracts.ts';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import type {ProfileRepository} from './profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {authorizedBodies,readBody,type Transport} from '../upstream.ts';

export const managedTables=['managed_policy','managed_guard','managed_calls'];
export const managedSchema=`
CREATE TABLE IF NOT EXISTS managed_policy(version INTEGER PRIMARY KEY,epoch INTEGER NOT NULL,body TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS managed_guard(id INTEGER PRIMARY KEY CHECK(id=1),high INTEGER NOT NULL,failures INTEGER NOT NULL,blocked INTEGER NOT NULL,until_ms INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS managed_calls(
 token TEXT PRIMARY KEY,task TEXT NOT NULL,role TEXT NOT NULL,stamp INTEGER NOT NULL,day TEXT NOT NULL,
 version INTEGER NOT NULL,config INTEGER NOT NULL,amount INTEGER,charged INTEGER,state TEXT NOT NULL,
 input INTEGER,output INTEGER,bytes INTEGER NOT NULL,cap INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS managed_flight ON managed_calls(state) WHERE state='sent';
CREATE INDEX IF NOT EXISTS managed_day ON managed_calls(day);`;
const tasks=z.enum(['schedule','diary','habit','event','idle','memory']);
type Task=z.infer<typeof tasks>;
const n=z.int().min(0).max(1000000000);
const name=z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const tariff=z.strictObject({
  kind:z.enum(['official','custom','request','free','local','unknown']),
  version:n,confirmed:z.boolean(),noFallback:z.boolean(),currency:z.enum(['USD','CNY']),
  input:n,output:n,cached:n,reasoning:n,tier:n,minimum:n,perRequest:n
});
const agentScope=z.strictObject({read:z.enum(['calendar.read','memory.read']).optional(),send:z.boolean()});
const policy=z.strictObject({
  enabled:z.boolean(),zone:z.string().max(64),expires:z.int().positive(),
  source:name,tasks:z.array(tasks).max(6),roles:z.record(name,z.array(tasks).max(6)),
  model:z.enum(['mock','mock-alt']),base:z.enum(['https://wake.example/','https://second.example/']),
  protocol:z.enum(['openai-compatible','gemini-native','anthropic-native']),config:n,
  calls:n.max(10000),money:n.nullable(),risk:z.literal('count-only-cost-unbounded').optional(),tariff,
  agent:z.record(name,agentScope).optional()
});
const productionPolicy=policy.extend({
  model:languageModelIdSchema,base:z.string().max(256),
  protocol:policy.shape.protocol,money:n.positive(),risk:z.never().optional(),
  tariff:tariff.extend({kind:z.literal('request'),confirmed:z.literal(true),noFallback:z.literal(true),
    version:n.positive(),perRequest:n.positive()})
});
const ownerPolicy=z.union([productionPolicy,productionPolicy.extend({
  calls:z.null(),money:z.null(),expires:z.literal(Number.MAX_SAFE_INTEGER),
  risk:z.literal('explicit-unlimited'),
  tariff:tariff.extend({kind:z.literal('unknown'),confirmed:z.literal(false),noFallback:z.literal(true),
    version:n.positive(),perRequest:z.literal(0)})
})]);
export type Policy=z.infer<typeof policy>|z.infer<typeof ownerPolicy>;
type Snapshot=ReturnType<ConfigRepository['snapshot']>;
const day=(zone:string,ms:number)=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(ms);
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function price(p:Policy,input:number,output:number){
  const t=p.tariff;
  if(p.money===null){
    if(p.risk!=='count-only-cost-unbounded'&&p.risk!=='explicit-unlimited')throw Error('Unconfirmed cost risk');
    return null;
  }
  if(!t.confirmed||t.kind==='unknown')throw Error('Unverified tariff');
  if(t.kind==='free'||t.kind==='local'){
    if(!t.noFallback)throw Error('Unverified fallback');
    return 0;
  }
  if(t.kind==='request'){
    if(!t.perRequest)throw Error('Missing ceiling');
    return t.perRequest;
  }
  // Synthetic contract: integer microcurrency per 1000 tokens. The highest
  // tier covers the entire request; hidden reasoning is inside the output cap.
  if(!t.input||!t.output)throw Error('Missing rate');
  const cost=Math.ceil(input*Math.max(t.input,t.cached,t.tier)/1000)+Math.ceil(output*Math.max(t.output,t.reasoning,t.tier)/1000);
  if(!Number.isSafeInteger(cost))throw Error('Unsafe price');
  return Math.max(t.minimum,cost);
}

export class ManagedBudget{
  readonly db;
  stopped=false;
  constructor(readonly repo:ProfileRepository,readonly models:ConfigRepository,readonly now:()=>number,
    readonly capacity:()=>boolean=()=>true,readonly checkpoint:()=>void=()=>{},
    readonly permit?:(role:string,task:Task,p:Policy)=>string|false,readonly owner=false){
    this.db=repo.enableManaged();
    repo.transaction(()=>this.db.exec('INSERT OR IGNORE INTO managed_guard VALUES(1,0,0,-1,0)'));
  }
  preview(value:unknown){
    const p=this.owner&&this.permit?ownerPolicy.parse(value):this.permit?productionPolicy.parse(value):policy.parse(value);
    if(!/^[A-Za-z]/.test(p.zone))throw Error('Invalid zone');
    day(p.zone,this.now());
    if(p.enabled)price(p,32768,512);
    return p;
  }
  read(){
    const row=this.db.prepare('SELECT * FROM managed_policy ORDER BY version DESC LIMIT 1').get();
    if(row)return {version:Number(row.version),epoch:Number(row.epoch),p:(this.owner&&this.permit?ownerPolicy:this.permit?productionPolicy:policy).parse(JSON.parse(String(row.body)))};
  }
  update(expected:number,value:unknown){
    const p=this.preview(value);
    return this.repo.transaction(()=>{
      const old=this.read();
      if((old?.version??0)!==expected)throw Error('Revision conflict');
      if(old&&(old.p.zone!==p.zone||old.p.tariff.currency!==p.tariff.currency))throw Error('Separate ledger required');
      if(old&&hash(old.p.tariff)!==hash(p.tariff)&&p.tariff.version<=old.p.tariff.version)throw Error('Stale tariff');
      const grant=(v:Policy)=>hash({...v,tariff:undefined});
      const epoch=old&&grant(old.p)===grant(p)?old.epoch:(old?.epoch??0)+1;
      this.db.prepare('INSERT INTO managed_policy VALUES(?,?,?)').run(expected+1,epoch,JSON.stringify(p));
      return expected+1;
    });
  }
  resume(version:number){
    this.repo.transaction(()=>{
      if(this.read()?.version!==version)throw Error('Revision conflict');
      this.db.exec('UPDATE managed_guard SET failures=0,blocked=-1');
    });
  }
  grant(role:string,task:Task){
    const a=this.read(),p=a?.p;
    if(!this.stopped&&a&&p?.source===this.repo.watermark()?.generation&&p?.enabled&&p.expires>this.now()&&p.tasks.includes(task)&&
      Object.hasOwn(p.roles,role)&&p.roles[role].includes(task)&&this.repo.get('char',role)){
      if(!this.permit)return String(a.epoch);
      const lease=this.permit(role,task,p);
      if(lease)return a.epoch+'-'+lease;
    }
  }
  seal(){
    const digest=createHash('sha256');
    for(const table of managedTables){
      digest.update(table);
      for(const row of this.db.prepare('SELECT * FROM '+table+' ORDER BY 1').iterate())digest.update(JSON.stringify(row));
    }
    return digest.digest('hex');
  }
  private quote(task:string,p:Policy,config:number,bytes:number,cap:number){
      const stamp=this.now(),date=day(p.zone,stamp),g=this.db.prepare('SELECT * FROM managed_guard').get()!;
      if(stamp<Number(g.high)||stamp<Number(g.until_ms)||Number(g.failures)>=3||g.blocked===config)
        throw Error('Background paused');
      const totals=this.db.prepare('SELECT count(*) n,sum(charged) used,count(charged) known FROM managed_calls WHERE day=?').get(date)!;
      const amount=price(p,bytes,cap);
      if(p.calls!==null&&Number(totals.n)>=p.calls||amount!==null&&(totals.n!==totals.known||Number(totals.used)+amount>p.money!))
        throw task==='foreground'
          ? Object.assign(new ServiceError(429,'model_budget_exhausted'),{message:'Budget exhausted'})
          : Error('Budget exhausted');
      return {stamp,date,amount};
  }
  private reserveCharge(token:string,task:string,role:string,p:Policy,version:number,config:number,bytes:number,cap:number){
      const {stamp,date,amount}=this.quote(task,p,config,bytes,cap);
      this.db.prepare("INSERT INTO managed_calls VALUES(?,?,?,?,?,?,?,?,?,'sent',NULL,NULL,?,?)")
        .run(token,task,role,stamp,date,version,config,amount,amount,bytes,cap);
      this.db.prepare('UPDATE managed_guard SET high=?').run(stamp);
  }
  // Explicit online requests use the same limits and one-flight lock. A fixed
  // price is debited in full even for SSE, disconnects and uncertain outcomes.
  async foreground(token:string,p:Policy,live:()=>boolean,send:Transport,url:URL,req:Parameters<Transport>[1],
    waitPublication?:(signal:AbortSignal)=>Promise<void>|undefined){
    const bytes=req.method==='GET'&&!req.body?Buffer.byteLength(url.href):req.body?.byteLength;
    if(!bytes||bytes>131072||!this.permit||this.db.isTransaction||p.tariff.kind!=='request'||!p.money)
      throw Error('Foreground admission denied');
    const valid=()=>{
      try{return !this.stopped&&live()&&hash(this.read()?.p)===hash(p)}
      catch{return false}
    };
    this.repo.transaction(()=>{
      this.checkpoint();
      const a=this.read();
      if(!a||!valid()||!this.capacity())throw Error('Foreground paused');
      this.reserveCharge(token,'foreground','',p,a.version,p.config,bytes,0);
    });
    const stop=new AbortController();
    let finished=false;
    const signal=AbortSignal.any([req.signal,stop.signal]);
    // The independent publisher can briefly fence a normal heartbeat.
    // Never retry the request or extend its deadline while the fence is up.
    const monitor=setInterval(async()=>{
      try{
        const pause=waitPublication?.(signal);
        if(pause)await pause;
        if(!finished&&!valid())stop.abort();
      }catch{if(!finished)stop.abort()}
    },200).unref();
    const settle=(ok:boolean)=>{
      if(finished)return;
      finished=true;
      clearInterval(monitor);
      this.repo.transaction(()=>{
        if(this.db.prepare("UPDATE managed_calls SET state=? WHERE token=? AND state='sent'").run(ok?'settled':'unknown',token).changes!==1)
          throw Error('Missing reservation');
        if(!ok)this.db.prepare('UPDATE managed_guard SET blocked=?').run(p.config);
      });
    };
    const beforeSend=()=>{
      try{return !finished&&valid()&&!!this.db.prepare("SELECT 1 FROM managed_calls WHERE token=? AND state='sent'").get(token)}
      catch{return false}
    };
    try{
      if(!beforeSend())throw Error('Foreground revoked');
      const response=await send(url,{...req,beforeSend,signal});
      if(!response.ok||!response.body){settle(false);return response}
      const reader=response.body.getReader();
      let output:ReadableStreamDefaultController<Uint8Array>|undefined;
      const streaming=response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream');
      let complete=false;
      const check=()=>{
        if(signal.aborted||!valid())throw Error('Foreground revoked');
      };
      signal.addEventListener('abort',()=>{
        if(finished)return;
        output?.error(Error('Foreground revoked'));
        void reader.cancel().catch(()=>{});
        settle(false);
      },{once:true});
      signal.throwIfAborted();
      // Hold the single-flight reservation until the stream drains or is cancelled.
      const guarded=new Response(new ReadableStream<Uint8Array>({
        start(controller){output=controller},
        async pull(controller){
          try{
            const before=waitPublication?.(signal);
            if(before)await before;
            if(signal.aborted||!beforeSend())throw Error('Foreground revoked');
            const item=await reader.read();
            const after=waitPublication?.(signal);
            if(after)await after;
            if(signal.aborted||!beforeSend())throw Error('Foreground revoked');
            if(item.done){settle(!streaming||complete);controller.close()}
            else controller.enqueue(item.value);
          }catch(error){settle(false);stop.abort();controller.error(error)}
        },
        cancel(){settle(false);stop.abort();return reader.cancel()}
      },{highWaterMark:0}),{status:response.status,headers:response.headers});
      authorizedBodies.set(guarded,{check,protocolDone(){check();complete=true}});
      return guarded;
    }catch(error){settle(false);stop.abort();throw error}
  }
  readonly #permits=new WeakSet<()=>boolean>();
  consume(check:()=>boolean){return this.#permits.delete(check)}
  ticket(role:string,task:Task,token:string,snap:Snapshot,cap:number){
    const a=this.read(),p=a?.p,now=this.now;
    const issued=this.permit?this.grant(role,task):String(a?.epoch);
    let invalid=false,started=false;
    const current=()=>{
      try{return !invalid&&!!a&&!!issued&&issued===this.grant(role,task)&&
        this.models.snapshot(snap.revision).id===snap.id&&this.models.isApproved(snap.base)}
      catch{return false}
    };
    const reserve=(bytes:number)=>{
      if(!a||!p||!current()||!this.db.isTransaction||this.read()?.version!==a.version||
        snap.revision!==p.config||snap.protocol!==p.protocol||snap.base!==p.base||snap.model!==p.model||
        !Number.isSafeInteger(bytes)||bytes<1||bytes>131072||!Number.isSafeInteger(cap)||cap<1||cap>65536||
        !this.capacity())throw Error('Background admission denied');
      this.reserveCharge(token,task,role,p,a.version,snap.revision,bytes,cap);
    };
    const wrap=(send:Transport):Transport=>async(url,request)=>{
      if(this.db.isTransaction||started)throw Error('Duplicate or nested dispatch');
      started=true;
      let monitor:NodeJS.Timeout|undefined;
      let status=0,success=false,input:number|null=null,output:number|null=null,delay=0;
      try{
        this.checkpoint();
        if(!p||!current()||this.read()?.version!==a?.version||!this.db.prepare("SELECT 1 FROM managed_calls WHERE token=? AND state='sent'").get(token))
          throw Error('Dispatch invalidated');
        if(this.permit){
          const stop=new AbortController();
          monitor=setInterval(()=>{if(!current())stop.abort()},200).unref();
          // Bind the live reservation to this task, role, policy and activity epoch.
          const beforeSend=()=>{
            try{
              return current()&&this.read()?.version===a.version&&!!this.db.prepare(
                "SELECT 1 FROM managed_calls WHERE token=? AND role=? AND task=? AND version=? AND config=? AND state='sent'"
              ).get(token,role,task,a.version,snap.revision);
            }catch{return false}
          };
          this.#permits.add(beforeSend);
          request={...request,beforeSend,signal:AbortSignal.any([request.signal,stop.signal])};
        }
        const res=await send(url,request);
        status=res.status;
        if(status===429){
          const seconds=Number(res.headers.get('retry-after'));
          delay=Number.isSafeInteger(seconds)&&seconds>0&&seconds<=86400?seconds*1000:86400000;
        }
        if(!res.ok)return res;
        const raw=await readBody(res,256*1024,request.signal);
        const body=JSON.parse(Buffer.from(raw).toString());
        // The frozen protocol alone determines the usage envelope and counters.
        const gemini=snap.protocol==='gemini-native',anthropic=snap.protocol==='anthropic-native';
        const u=gemini?body.usageMetadata:body.usage;
        const i=gemini?u?.promptTokenCount:anthropic?u?.input_tokens:u?.prompt_tokens;
        const o=gemini?u?.candidatesTokenCount:anthropic?u?.output_tokens:u?.completion_tokens;
        const total=gemini?u?.totalTokenCount:u?.total_tokens;
        if(Number.isSafeInteger(i)&&i>0&&Number.isSafeInteger(o)&&o>0&&(total===undefined||total===i+o)){
          input=i;output=o;
        }
        success=true;
        return new Response(Uint8Array.from(raw),{headers:res.headers,status});
      }finally{
        clearInterval(monitor);
        this.repo.transaction(()=>{
          const row=this.db.prepare("SELECT * FROM managed_calls WHERE token=? AND state='sent'").get(token);
          if(!row||!p)throw Error('Missing reservation');
          const excess=input!==null&&(input>Number(row.bytes)||output!>cap);
          invalid=excess||Boolean(this.permit&&(!success||input===null));
          const charged=input===null||row.amount===null?row.amount:excess?Math.max(Number(row.amount),price(p,input,output!)??0):price(p,input,output!);
          const state=excess?'overrun':!success||input===null?'unknown':'settled';
          this.db.prepare('UPDATE managed_calls SET state=?,charged=?,input=?,output=? WHERE token=?')
            .run(state,charged,input,output,token);
          this.db.prepare('UPDATE managed_guard SET failures=CASE WHEN ? THEN 0 ELSE failures+1 END,blocked=CASE WHEN ? THEN ? ELSE blocked END,until_ms=max(until_ms,?)')
            .run(+(state==='settled'),+(invalid||status===401||status===403),snap.revision,delay?now()+delay:0);
        });
      }
    };
    // No reservation here. Dispatch repeats admission atomically with the actual wire size.
    const preflight=()=>{
      if(!a||!p||!current()||this.read()?.version!==a.version||!this.capacity()||
        (p.money===null&&!(this.owner&&this.permit&&task==='idle'&&p.risk==='explicit-unlimited'))||snap.revision!==p.config||snap.protocol!==p.protocol||snap.base!==p.base||snap.model!==p.model||
        this.db.prepare("SELECT 1 FROM managed_calls WHERE state='sent'").get())throw Error('Inactive agent');
      this.quote(task,p,snap.revision,32768,cap);
    };
    return {reserve,wrap,current,preflight};
  }
}
