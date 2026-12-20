import type {ManagedBudget} from '../business/managed-budget.ts';
import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {LocalAccess} from '../security.ts';
import {ContextBuilder,LanguageScenes} from '../context.ts';
import {callModel,DirectFailure,target} from '../b1/client.ts';
import {fail,parse} from '../contracts.ts';
import {abortable,type Transport} from '../upstream.ts';
import {calendar,dailyInput,validSchedule,type DailyKind} from './daily-input.ts';
import {z} from 'zod';

const kinds:DailyKind[]=['schedule','diary'];
type Owner='browser'|'paused'|'server';
type Control={owner:Owner;zone:string;epoch:string};
type Proof=NonNullable<ReturnType<ProfileRepository['watermark']>>;
export type DailyOptions={
  managed?:ManagedBudget;
  modes:Partial<Record<DailyKind,Owner>>;
  // Offline operator supplies the last independently sealed E3 tip, never inferred from a restored DB.
  verifiedHead?:Proof; drained:boolean; zone?:string;
  permission:(role:string,kind:DailyKind)=>string|undefined;
  now?:()=>number;
  attach?:(worker:CharacterDaily)=>void;
};
const clockValid=(zone:string)=>{try{if(typeof zone!=='string'||!/^[a-z]/i.test(zone))return false;calendar(zone)(0);return true}catch{return false}};
const builder=new ContextBuilder(),scenes=new LanguageScenes();
const browserInput=z.strictObject({zone:z.string().max(128)});
const key='role=? AND kind=? AND day=?';

export class CharacterDaily {
  private db;
  private epochs=new Map<DailyKind,string>();
  private stop=new AbortController();
  private running=new Map<DailyKind,Promise<void>>();
  private now;
  private verified=false;
  private configured:DailyKind[];
  constructor(private repo:ProfileRepository,private models:ConfigRepository,private transport:Transport,
    private options:DailyOptions,private memory:boolean){
    this.now=options.now??Date.now;
    this.configured=kinds.filter(k=>options.modes[k]!==undefined);
    if(!this.configured.length)throw Error('Missing daily scope');
    const tip=repo.watermark(),proof=options.verifiedHead;
    this.verified=!!(options.drained&&proof&&tip&&proof.generation===tip.generation&&proof.sequence===tip.sequence&&proof.digest===tip.digest);
    this.db=repo.enableDaily();
    for(const row of this.db.prepare('SELECT kind FROM daily_control').all()){
      if(!this.configured.includes(row.kind as DailyKind))throw Error('Daily ownership must be explicitly retained');
    }
    this.repo.transaction(()=>{
      if(this.verified){
        // Recovery cannot prove whether an interrupted send reached its provider.
        this.db.exec("UPDATE daily_runs SET state='unknown' WHERE state='sent'");
      }
      for(const kind of this.configured)this.configure(kind,this.verified?options.modes[kind]!:'paused',options.zone??'');
    });
  }

  private configure(kind:DailyKind,owner:Owner,zone:string){
    const epoch=randomUUID();
    if(!this.verified||!clockValid(zone))owner='paused';
    this.db.prepare(`INSERT INTO daily_control(kind,owner,zone,epoch) VALUES(?,?,?,?)
      ON CONFLICT(kind) DO UPDATE SET owner=excluded.owner,zone=excluded.zone,epoch=excluded.epoch`).run(kind,owner,zone,epoch);
    this.epochs.set(kind,epoch);
    const rows=this.db.prepare("SELECT role_id,id,payload FROM app_records WHERE domain='daily-attempt' AND deleted=0").all();
    for(const row of rows){
      const role=String(row.role_id),day=String(row.id).slice(-10);
      if(row.id!==role+'|'+kind+'|'+day)continue;
      const n=Number(JSON.parse(String(row.payload)).attempts);
      this.db.prepare(`INSERT INTO daily_runs(role,kind,day,state,failures) VALUES(?,?,?,'ready',?)
        ON CONFLICT(role,kind,day) DO UPDATE SET failures=excluded.failures WHERE failures<excluded.failures`)
        .run(role,kind,day,Number.isSafeInteger(n)&&n>=0?Math.min(n,3):3);
    }
  }
  private control(kind:DailyKind){
    const row=this.db.prepare('SELECT owner,zone,epoch FROM daily_control WHERE kind=?').get(kind) as Control|undefined;
    if(row&&row.epoch===this.epochs.get(kind))return row;
  }

  // Trusted, in-process synthetic operator only. An old owner may not reclaim a newer epoch.
  change(kind:DailyKind,owner:Owner,zone?:string){
    this.repo.transaction(()=>{
      const old=this.control(kind);
      if(!old||this.stop.signal.aborted||!this.verified)throw Error('Inactive daily controller');
      if(old.owner!=='paused'&&owner!=='paused')throw Error('Pause before handover');
      if(owner!=='paused'&&this.running.has(kind))throw Error('Drain before handover');
      this.configure(kind,owner,zone??old.zone);
    });
  }

  private read(role:string,kind:DailyKind,owner:Owner){
    const ctl=this.control(kind),now=this.now();
    if(!ctl||ctl.owner!==owner||owner==='paused'||this.stop.signal.aborted)return;
    const row=this.repo.get('char',role),grant=this.options.permission(role,kind);
    if(!row||typeof grant!=='string'||!grant)return;
    const value=dailyInput(this.db,row,kind,ctl.zone,now,grant,this.memory);
    if(!value)return;
    return {...value,epoch:ctl.epoch};
  }

  private async run(role:string,kind:DailyKind,owner:Owner,authorize:()=>void){
    const ctl=this.control(kind);
    if(!ctl||ctl.owner!==owner||owner==='paused')return;
    const time=this.now(),date=calendar(ctl.zone)(time)[kind];
    const prior=this.db.prepare('SELECT state,failures,retry_at FROM daily_runs WHERE '+key).get(role,kind,date);
    if(prior&&(prior.state!=='ready'||Number(prior.failures)>=3||Number(prior.retry_at)>time))return;
    let before;
    try{before=this.read(role,kind,owner)}
    catch{
      // Isolate role input and grant errors, but never suppress loss of authority.
      this.repo.assertActive();
      authorize();
      return;
    }
    if(!before||before.day!==date)return;
    const {day,fingerprint,epoch,input}=before,token=randomUUID(),args=[role,kind,day];
    const match=()=>{
      authorize();
      const latest=this.read(role,kind,owner);
      return latest?.epoch===epoch&&latest.fingerprint===fingerprint;
    };
    const name='character-'+kind,scene=scenes.get(name,'text');
    let built;
    try{built=builder.build(name,scene,input,{input:24000,settings:{}})}
    catch{return}
    // If no complete conversation turn fits, do not spend a request on an ungrounded task.
    if(!built.tokens.history)return;
    const snapshot=this.models.snapshot(),p=snapshot.parameters;
    const ticket=this.options.managed?.ticket(role,kind,token,snapshot,p.tokens??scene.defaultOutput??4096);
    const signal=AbortSignal.any([this.stop.signal,AbortSignal.timeout(35000)]);
    let sent=false,output:string,status=0;
    const failed=()=>this.db.prepare(
      "UPDATE daily_runs SET state='ready',failures=failures+1,retry_at=? WHERE "+key+" AND token=? AND state='sent'")
      .run(this.now()+60000,...args,token);
    const unknown=()=>this.repo.transaction(()=>this.db.prepare(
      "UPDATE daily_runs SET state='unknown' WHERE "+key+" AND token=? AND state='sent'").run(...args,token));
    try{
      output=await abortable(callModel({url:target(snapshot.base,snapshot.protocol,snapshot.model,false),
        model:snapshot.model,key:snapshot.key,protocol:snapshot.protocol,stream:false,signal,transport:ticket?.wrap(this.transport)??this.transport,
        nativeParameters:{top_k:p.topK,stop:p.stop},messages:built.messages,
        parameters:{temperature:p.temperature,top_p:p.topP,frequency_penalty:p.frequency,presence_penalty:p.presence,
          max_tokens:p.tokens??scene.defaultOutput??4096},
        onHeaders(value){status=value},onProgress(){},
        onDispatch:bytes=>{
          if(this.db.isTransaction)throw Error('Nested daily dispatch');
          // Claim and record sent in one commit. No await between this hook and transport.
          this.repo.transaction(()=>{
            if(!match()||signal.aborted)throw Error('Stale daily input');
            ticket?.reserve(bytes);
            this.db.prepare("INSERT OR IGNORE INTO daily_runs(role,kind,day,state,failures) VALUES(?,?,?,'ready',0)").run(...args);
            if(!this.db.prepare(`UPDATE daily_runs SET state='sent',token=?,fingerprint=?,epoch=?
              WHERE ${key} AND state='ready' AND failures<3 AND retry_at<=?`).run(token,fingerprint,epoch,...args,this.now()).changes)
              throw Error('Daily task not claimable');
          });
          sent=true;
        }}),signal);
    }catch(error){
      if(!sent)return;
      // Require an actual rejection response. A timeout, 5xx or broken success may already have executed.
      if(!ticket&&!signal.aborted&&error instanceof DirectFailure&&[401,402,403,404,429].includes(status)){
        this.repo.transaction(failed);
      }else unknown();
      return;
    }
    try{
      this.repo.transaction(()=>{
        const run=this.db.prepare("SELECT 1 FROM daily_runs WHERE "+key+" AND token=? AND state='sent'").get(...args,token);
        if(!run)return;
        if(signal.aborted||ticket&&!ticket.current()||!match()){unknown();return}
        const text=output.trim().slice(0,1800),createdAt=this.now();
        this.repo.library!.appendArchive(randomUUID(),{id:'model-output:'+name+':'+calendar(this.control(kind)!.zone)(createdAt).schedule+':'+token,
          recordType:'model-output',feature:name,kind:'text',output,requestId:token,createdAt:new Date(createdAt).toISOString()});
        if(!text||kind==='schedule'&&!validSchedule(text)){
          if(ticket)unknown();else failed();
          return;
        }
        this.repo.life.mutate(randomUUID(),[{domain:kind,role,id:kind==='schedule'?role:randomUUID(),
          expectedRevision:before.revision,action:'save',payload:{day,text,createdAt}}]);
        this.db.prepare("UPDATE daily_runs SET state='done' WHERE "+key).run(...args);
      });
    }catch{unknown()}
  }

  async tick(){
    return this.process('server',()=>this.repo.assertActive());
  }

  private async process(owner:Owner,authorize:()=>void){
    this.repo.assertActive();
    if(this.stop.signal.aborted)return;
    for(const kind of this.configured){
      if(this.control(kind)?.owner!==owner||this.running.has(kind))continue;
      const work=async()=>{
        for(const row of this.db.prepare("SELECT id FROM profiles WHERE kind='char' ORDER BY ordinal,id").all()){
          if(this.stop.signal.aborted)return;
          authorize();
          await this.run(String(row.id),kind,owner,authorize);
        }
      };
      const p=Promise.resolve().then(work);
      this.running.set(kind,p);
      try{await p}finally{this.running.delete(kind)}
    }
  }

  register(app:FastifyInstance,access:LocalAccess){
    const poll=()=>{void this.tick().catch(()=>app.log.warn('Daily generation paused'))};
    let timer:NodeJS.Timeout|undefined;
    app.addHook('onReady',async()=>{poll();timer=setInterval(poll,60000).unref()});
    app.addHook('preClose',async()=>{clearInterval(timer);this.stop.abort();await Promise.allSettled(this.running.values())});
    app.post('/api/v1/business/character-daily',async req=>{
      access.authorize(req);
      const {zone}=parse(browserInput,req.body);
      for(const kind of this.configured){
        const ctl=this.control(kind);
        if(!ctl)return fail(409,'daily_owner_changed');
        if(ctl.zone!==zone&&ctl.owner!=='paused')this.change(kind,'paused');
      }
      await this.process('browser',()=>{
        access.authorize(req);
        if(req.raw.aborted)throw Error('Cancelled browser task');
      });
      return {managed:this.configured};
    });
    this.options.attach?.(this);
  }
}
