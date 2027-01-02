import {callModel,DirectFailure,target as modelTarget} from '../b1/client.ts';
import type {Transport} from '../upstream.ts';
import {siblingReply} from './agent-runtime.ts';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {z} from 'zod';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {fail,parse,type Usage} from '../contracts.ts';
import {openDatabase} from '../timed-sqlite.ts';
import type {LocalAccess} from '../security.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {WakeHeart} from './wake-model.ts';
import {turnDigest} from '../business/role-changes.ts';
import {acknowledgeWake,advanceWake,clearWakeRhythm,controlWake,finishWake,newWake,preciseEnabled,recordWake,wakeDiagnostics,wakeModelProfile,wakeModelRecords,wakeView,type WakeCommand,type WakeState} from './wake-policy.ts';
import {memoryPrivacyBoundary,notePrivacyBoundary} from '../policy/privacy.ts';

const time=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/);
const options=z.strictObject({
  enabled:z.boolean(),background:z.boolean(),dailyRequests:z.int().min(1).max(500).nullish().default(null),
  dailyTokens:z.int().min(1000).max(2_000_000).nullish().default(null),
  quietStart:time,quietEnd:time,zone:z.string().min(1).max(80).refine(zone=>{
    try{new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}
  })
}).refine(o=>!!o.quietStart===!!o.quietEnd&&(!o.quietStart||o.quietStart!==o.quietEnd));
const grants=z.strictObject({enabled:z.boolean(),rhythm:z.boolean(),plan:z.boolean()});
const body=z.strictObject({
  authorizeKey:z.literal('shared').optional(),
  revision:z.int().nonnegative().optional(),roleRevision:z.int().nonnegative().optional(),
  role:z.string().min(1).max(128).optional(),settings:options.optional(),grants:grants.optional(),
  key:z.literal('').optional(),cancel:z.string().min(1).max(128).optional()
}).refine(o=>(!o.grants&&!o.cancel||!!o.role)&&(!o.cancel||!o.grants&&!o.settings&&o.key===undefined));
type Options=z.infer<typeof options>;
type Grants=z.infer<typeof grants>;
type Config={keyMode?:'shared'|'independent';keyFailure?:{at:number;code:string};independent?:boolean;settings:Options;binding?:string;secret?:string;revision:number;authorization?:number;
  previous?:{until:number;settings:Options}[]};
type Role={noteChecks?:Partial<Record<'desktop'|'garden',number>>;heart?:WakeHeart&{at:number};grants:Grants;state:WakeState;revision:number;roleRevision?:number;authorization?:number;enabledSince?:number;pendingDispatch?:WakeState['pending']};
export function backgroundFailure(status:number){
  return ({401:'upstream_authentication_failed',402:'upstream_payment_required',403:'upstream_permission_denied',
    404:'upstream_endpoint_or_model_unknown'} as Record<number,string>)[status];
}
export class WakePaused extends Error {}
type PrivateTurn={id:string;cancelOnly:boolean};
export type WakeTurn={context:object;rhythm:boolean;plan:boolean;cancelOnly?:boolean;current:()=>boolean;
  expectTheme?:(theme:unknown)=>void;complete:(cmd?:WakeCommand,shownMissed?:readonly string[])=>boolean};
const initial:Options={enabled:false,background:false,dailyRequests:null,dailyTokens:null,quietStart:'',quietEnd:'',zone:'UTC'};
const disabled:Grants={enabled:false,rhythm:false,plan:false};
const services=new WeakMap<ProfileRepository,WakeService>();
export function wakeService(repo:ProfileRepository){return services.get(repo);}
export function wakeTurn(repo:ProfileRepository,role:string,chat?:PrivateTurn){return services.get(repo)?.turn(role,undefined,chat);}
export function wakeBudget(repo:ProfileRepository,role:string){return services.get(repo)?.budget(role);}
const wakeBoundary=(text:string)=>memoryPrivacyBoundary(text)||notePrivacyBoundary(text)||
  /只读|只讀|仅查看|只看|只查|\bread.only\b/iu.test(text);
// A request to remove a plan is not permission to store anything else.
export function requestsWakeCancellation(text:string){
  return !/[?？]|[不没沒未别別勿无無][^，。！？；\n]{0,12}取消|\b(?:not|never|won['’]t|can['’]t)\b/iu.test(text)&&
    /取消[^，。！？；\n]{0,24}(?:回访|回訪|唤醒|喚醒|提醒|约定|約定)|\bcancel\b[^.!?;\n]{0,40}\b(?:wake|follow.up|check.in|reminder)\b/iu.test(text)&&
    !wakeBoundary(text.replace(/取消|\bcancel\b/iu,''));
}
// An explicit cancellation in history is scoped to that plan, not future turns.
export const privateWakeText=(text:string)=>wakeBoundary(text)&&!requestsWakeCancellation(text);

function wakeTiming(view:ReturnType<typeof wakeView>,trigger:object|undefined,now:number,aware:boolean){
  const {modeExpiresAt,factors,sources,inclination}=view;
  const left=(at:number)=>Math.max(0,Math.ceil((at-now)/60_000));
  const relative=({value,expiresAt,reason}:{value:unknown;expiresAt:number;reason:string})=>({value,minutesLeft:left(expiresAt),reason,...(aware&&{expiresAt})});
  const companions=(trigger as {companions?:object[]}|undefined)?.companions?.map(item=>({...item,at:undefined}));
  return {...(aware&&{now,modeExpiresAt}),trigger:aware?trigger:trigger&&{...trigger,at:undefined,companions},modeMinutesLeft:modeExpiresAt&&left(modeExpiresAt),
    factors:Object.fromEntries(Object.entries(factors).map(([name,item])=>[name,relative(item)])),
    sources:Object.fromEntries(Object.entries(sources).map(([name,item])=>[name,relative(item)])),
    inclination:inclination&&relative(inclination)};
}
function clock(now:number,settings:Options){
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:settings.zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
  const at=local.slice(-5),a=settings.quietStart,b=settings.quietEnd;
  return {day:local.slice(0,10),quiet:!!a&&(a<b?at>=a&&at<b:at>=a||at<b)};
}

// Only an explicit settings write creates this private account sidecar. It is never part
// of a transferable archive. Bind the encrypted copy to the exact approved model.
export class WakeService{
  private db?:ReturnType<typeof openDatabase>;
  private started=Date.now();
  workerStarted(at:number){this.started=Math.min(this.started,at);}
  private memoryKey?:Buffer;
  private foregroundAt=0;
  private pagePriorityUntil=0;
  private handoffs=new Map<string,{opportunity:NonNullable<ReturnType<typeof advanceWake>>;valid:()=>boolean;expire:()=>void}>();
  private offers=new Map<string,{tick:number;until:number}>();
  offer(role:string,now:number){
    const tick=this.read(role)?.state.lastTick;
    if(tick!==undefined&&this.offers.get(role)?.tick!==tick)this.offers.set(role,{tick,until:now+15000});
  }
  workerReady(role:string,now:number){
    if(this.handoffs.has(role))return true;
    if(!this.ready(role,now))return false;
    if(now-this.foregroundAt>=75000)return true;
    const offer=this.offers.get(role);
    return !!offer&&offer.tick===this.read(role)?.state.lastTick&&offer.until<=now;
  }
  private pageSince=0;
  constructor(private repo:ProfileRepository,private models:ConfigRepository,private file=':memory:',
    private keyFile?:string,private changed?:(enabled:boolean)=>void){
    if(file!==':memory:'&&existsSync(file)){
      const db=this.open();
      // A host has one owner. A persisted pre-send claim can only be an interrupted
      // task. An already dispatched request has unknown results and must not repeat.
      for(const entry of db.prepare("SELECT role FROM wake_roles WHERE json_array_length(value,'$.state.claimed')>0").all()){
        const role=String(entry.role),row=this.read(role)!;
        if(row.grants.plan&&row.pendingDispatch)row.state.missed.push(...row.pendingDispatch);
        for(const id of [...row.state.claimed])finishWake(row.state,id,Date.now(),row.pendingDispatch?'missed':'unknown');
        delete row.pendingDispatch;
        this.put(role,row);
      }
    }
    repo.naturalWake=role=>this.enabled(role);
    repo.life.noteZone=fallback=>this.noteZone(fallback);
    services.set(repo,this);
  }
  private open(){
    if(this.db)return this.db;
    const db=openDatabase('accounts',this.file);
    try{
      db.exec(`PRAGMA busy_timeout=1000;
        CREATE TABLE IF NOT EXISTS wake_config(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS wake_roles(role TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS wake_turns(role TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(role,digest)) STRICT;
        CREATE TABLE IF NOT EXISTS wake_usage(day TEXT PRIMARY KEY,requests INTEGER NOT NULL,tokens INTEGER NOT NULL) STRICT;`);
      this.repo.watchContactGates();
    }catch(error){db.close();throw error;}
    this.db=db;
    return db;
  }
  close(){
    if(services.get(this.repo)===this){services.delete(this.repo);delete this.repo.naturalWake;delete this.repo.life.noteZone;}
    this.db?.close();this.db=undefined;
  }
  private config():Config{
    const row=this.db?.prepare('SELECT value FROM wake_config WHERE id=1').get();
    if(!row)return {settings:initial,revision:0};
    const cfg:Config=JSON.parse(String(row.value));
    // Existing disabled accounts stay dormant until an explicit rhythm save.
    if(!cfg.independent&&cfg.settings.enabled&&!this.repo.legacyNaturalEnabled())cfg.settings.enabled=false;
    return cfg;
  }
  private read(role:string):Role|undefined{
    const row=this.db?.prepare('SELECT value FROM wake_roles WHERE role=?').get(role);
    if(row)return JSON.parse(String(row.value));
  }
  heart(role:string){return this.read(role)?.heart;}
  rememberHeart(role:string,value?:WakeHeart,at=Date.now()){
    if(!value)return {};
    const heart={...value,at};
    // Updating the display alone must not invalidate an in-flight turn or form.
    try{
      const initial:Role={grants:disabled,state:newWake(heart.at),revision:0,heart};
      this.open().prepare("INSERT INTO wake_roles VALUES(?,?) ON CONFLICT(role) DO UPDATE SET value=json_set(value,'$.heart',json(?))")
        .run(role,JSON.stringify(initial),JSON.stringify(heart));
    }catch{return {};} // A failed display update cannot replay a paid turn.
    return {heart};
  }
  private put(role:string,row:Role){
    // A clock tick alone must not invalidate a form. Protect the grant and the
    // exact set of plans which the person saw before confirming a deletion.
    const previous=this.read(role);
    const scope=(r:Role)=>JSON.stringify([r.grants,r.state.pending.map(p=>p.id),
      r.state.missed.map(p=>p.id),r.pendingDispatch?.map(p=>p.id)]);
    if(previous?.noteChecks)row.noteChecks=previous.noteChecks;
    row.roleRevision=(previous?.roleRevision??0)+Number(!previous||scope(previous)!==scope(row));
    row.revision++;
    this.open().prepare('INSERT OR REPLACE INTO wake_roles VALUES(?,?)').run(role,JSON.stringify(row));
  }
  private master(create=false){
    if(!this.keyFile){
      if(this.file!==':memory:')throw Error('Missing background key store');
      return this.memoryKey??=randomBytes(32);
    }
    if(create&&!existsSync(this.keyFile))writeFileSync(this.keyFile,randomBytes(32),{flag:'wx',mode:0o600});
    return readFileSync(this.keyFile);
  }
  private target(){
    const {configs,activeId}=this.models.read(),config=configs.find(c=>c.id===activeId);
    if(!config||!this.models.isApproved(config.base))return;
    const {id,base,protocol,model}=config;
    return {id,base,protocol,binding:JSON.stringify([this.file,id,base,protocol,model])};
  }
  private usage(day:string){
    const row=this.db?.prepare('SELECT requests,tokens FROM wake_usage WHERE day=?').get(day);
    return {requests:Number(row?.requests??0),tokens:Number(row?.tokens??0)};
  }
  configure(input:unknown,fromPage=false,verifiedShared=false){
    const {role,settings,key,grants:grant,cancel,revision,roleRevision}=parse(body,input);
    const now=Date.now(),cfg=this.config();
    if(role&&!this.repo.get('char',role))return fail(404,'role_not_found');
    const row:Role|undefined=role?this.read(role)??{grants:disabled,state:newWake(now),revision:0}:undefined;
    if((settings||key!==undefined)&&(fromPage||revision!==undefined)&&revision!==cfg.revision||
       grant&&(fromPage||roleRevision!==undefined)&&roleRevision!==(row?.roleRevision??0))return fail(409,'wake_changed');
    if(settings){
      // Existing authorizations can keep running, but disabling either switch
      // retires the legacy credential for future starts without rewriting it.
      if(!verifiedShared&&cfg.secret&&cfg.keyMode!=='shared'&&settings.background&&
        (!cfg.settings.background||settings.enabled&&!cfg.settings.enabled))
        return fail(422,'background_authorization_required');
      const submitted=(input as {settings:object}).settings;
      if(!Object.hasOwn(submitted,'dailyRequests'))settings.dailyRequests=cfg.settings.dailyRequests;
      if(!Object.hasOwn(submitted,'dailyTokens'))settings.dailyTokens=cfg.settings.dailyTokens;
      if(settings.enabled!==cfg.settings.enabled)cfg.authorization=(cfg.authorization??0)+1;
      cfg.previous=[...(cfg.previous??[]).filter(x=>x.until>now-120000),{until:now,settings:cfg.settings}];
      cfg.settings=settings;
      if(fromPage)cfg.independent=true;
    }
    if(key!==undefined||verifiedShared){
      delete cfg.keyFailure;
      delete cfg.keyMode;
      if(!verifiedShared){delete cfg.binding;delete cfg.secret;}
      else{
        const target=this.target();
        if(!target)return fail(422,'llm_not_configured');
        const sharedKey=this.models.snapshot().key;
        const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.master(true),iv);
        cfg.keyMode='shared';
        cfg.binding=target.binding;
        cipher.setAAD(Buffer.from(target.binding));
        cfg.secret=Buffer.concat([iv,cipher.update(sharedKey,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
      }
    }
    const hasKey=!!cfg.secret&&!!cfg.binding&&cfg.binding===this.target()?.binding;
    if((settings||key!==undefined)&&cfg.settings.background&&!hasKey)return fail(422,'background_key_required');
    if(grant&&row){
      if(grant.enabled!==row.grants.enabled||grant.plan!==row.grants.plan||grant.rhythm!==row.grants.rhythm)
        row.authorization=(row.authorization??0)+1;
      if(!grant.plan){row.state.pending=[];row.state.missed=[];delete row.pendingDispatch;}
      if(!grant.rhythm)clearWakeRhythm(row.state,now);
      if(grant.enabled!==row.grants.enabled)row.enabledSince=row.state.lastTick=now;
      row.grants=grant;
    }
    if(cancel&&row){
      try{controlWake(row.state,{action:'cancel',id:cancel},now);}
      catch{return fail(409,'wake_not_pending');}
    }
    if(settings||key!==undefined||grant||cancel){
      this.repo.assertActive();
      const db=this.open();
      db.exec('BEGIN IMMEDIATE');
      try{
        if(settings||key!==undefined){
          cfg.revision++;
          db.prepare('INSERT OR REPLACE INTO wake_config VALUES(1,?)').run(JSON.stringify(cfg));
        }
        if(row&&role&&(grant||cancel))this.put(role,row);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
      this.changed?.(cfg.settings.enabled&&cfg.settings.background&&hasKey&&!cfg.keyFailure);
    }
    // Project elapsed appointments for a viewer without claiming or acknowledging them.
    if(role&&row)this.settleExpired(role,row,cfg,now);
    return {keyMode:cfg.keyMode??(cfg.secret?'independent':'shared'),keyFailure:cfg.keyFailure,configured:cfg.revision>0,revision:cfg.revision,settings:cfg.settings,hasKey,keyStored:!!cfg.secret,
      usage:this.usage(clock(now,cfg.settings).day),grants:row?.grants??disabled,
      ...(row&&{roleRevision:row.roleRevision??0,view:wakeView(row.state,now)})};
  }
  register(app:FastifyInstance,access:LocalAccess,active:(req:FastifyRequest)=>boolean,sense?:(req:FastifyRequest,role:string)=>boolean,transport?:Transport){
    let probing=false;
    app.post('/api/v1/b2/wake-v2',{bodyLimit:8192},async(req,reply)=>{
      access.authorize(req);
      if(!active(req))return fail(401,'session_required');
      const change=parse(body,req.body),mode=change.authorizeKey;
      let response;
      if(mode){
        if(!transport||change.role||change.cancel||!change.settings||change.key!==undefined)
          return fail(422,'background_authorization_required');
        if(change.revision!==this.config().revision)return fail(409,'wake_changed');
        if(probing)return fail(429,'test_in_progress');
        const approved=this.target();
        if(!approved)return fail(422,'llm_not_configured');
        const snapshot=this.models.snapshot(),key=snapshot.key;
        const current=()=>active(req)&&!reply.raw.destroyed&&this.config().revision===change.revision&&
          this.models.read().revision===snapshot.revision&&this.target()?.binding===approved.binding;
        const signal=AbortSignal.timeout(12000);
        probing=true;
        try{
          await callModel({url:modelTarget(snapshot.base,snapshot.protocol,snapshot.model,false),
            protocol:snapshot.protocol,model:snapshot.model,key,stream:false,signal,
            meter:this.models.bill?.task('model-test',snapshot,{id:req.id,source:'test'}),
            transport:(url,request)=>transport(url,{...request,beforeSend:()=>current()&&(request.beforeSend?.()??true)}),
            onHeaders(){},onProgress(){}});
        }catch(error){
          if(!current())return fail(409,'wake_changed');
          return fail(502,signal.aborted?'upstream_timeout':error instanceof DirectFailure?error.code:'upstream_connection_failed');
        }finally{probing=false;}
        if(!current())return fail(409,'wake_changed');
        response=this.configure(req.body,true,true);
      }else response=this.configure(req.body,true);
      const {role}=req.body as {role?:string};
      if(!role)return response;
      const now=Date.now(),zone=response.settings.zone;
      const calendar=!!this.repo.outreachAccess(role,zone,now,clock(now,response.settings).day)?.calendar;
      return {...response,now,available:{calendar,reminder:calendar,sense:!!sense?.(req,role)}};
    });
    app.addHook('onClose',async()=>this.close());
  }
  enabled(role:string){
    return this.config().settings.enabled&&this.read(role)?.grants.enabled===true;
  }
  noteZone(fallback='UTC'){
    const cfg=this.config();
    return cfg.revision?cfg.settings.zone:fallback;
  }
  noteGrant(role:string){
    const grant=this.invitationGrant(role),revision=this.config().revision;
    const current=()=>{
      const mode=this.read(role)?.state.mode;
      return !!grant?.()&&revision===this.config().revision&&
        !(mode?.value==='silent'&&mode.expiresAt>Date.now());
    };
    if(current())return current;
  }
  noteReady(role:string,kind:'desktop'|'garden',now:number){
    const row=this.read(role);
    if(!row?.grants.enabled||!this.noteGrant(role))return false;
    const deadline=row.noteChecks?.[kind];
    if(deadline!==undefined)return now>=deadline;
    // Opening or retiring an account host must never move the first deadline.
    const first=(row.enabledSince??0)+15*60000;
    if(now<first)return false;
    const {settings}=this.config();
    // A first check missed during quiet hours need not fire on waking up.
    return now-first>=86400000||!clock(first,settings).quiet||!clock(now-2*3600000,settings).quiet;
  }
  startNote(role:string,kind:'desktop'|'garden',now:number){
    if(!this.noteReady(role,kind,now))return false;
    const deadline=now+2*3600000;
    const path='$.noteChecks.'+kind;
    this.db!.prepare("UPDATE wake_roles SET value=json_set(value,?,?) WHERE role=?").run(path,deadline,role);
    return (afterMinutes:number)=>{
      this.db!.prepare("UPDATE wake_roles SET value=json_set(value,?,?) WHERE role=? AND json_extract(value,?)=?")
        .run(path,now+afterMinutes*60000,role,path,deadline);
    };
  }
  invitationGrant(role:string){
    const cfg=this.config(),row=this.read(role);
    if(!row?.grants.enabled||!cfg.settings.enabled||!this.allowedAt(Date.now(),cfg,role))return;
    return ()=>this.enabled(role)&&row.authorization===this.read(role)?.authorization&&
      !clock(Date.now(),cfg.settings).quiet&&!this.repo.contactPausedAt(role,Date.now(),cfg.independent);
  }
  observePage(now:number,openedAt=now){
    if(!this.pageSince||now-this.foregroundAt>75000){
      this.pageSince=openedAt;
      this.pagePriorityUntil=now+75000;
    }
    else this.pageSince=Math.min(this.pageSince,openedAt);
    this.foregroundAt=now;
  }
  invitationReady(now:number){
    return now-this.foregroundAt>=75000;
  }
  monitor(transport:Transport):Transport{
    const secret=this.config().secret;
    return async(url,request)=>{
      const response=await transport(url,request);
      const code=backgroundFailure(response.status);
      if(code&&secret)this.open().prepare(
        "UPDATE wake_config SET value=json_set(value,'$.keyFailure',json(?)) WHERE id=1 AND json_extract(value,'$.secret')=?"
      ).run(JSON.stringify({code,at:Date.now()}),secret);
      return response;
    };
  }
  backgroundEnabled(){
    const cfg=this.config();
    return cfg.settings.enabled&&cfg.settings.background&&!!cfg.secret&&!cfg.keyFailure;
  }
  background(){
    const cfg=this.config();
    if(cfg.keyFailure||!cfg.settings.enabled||!cfg.settings.background||!cfg.secret||!cfg.binding||this.pagePriorityUntil>Date.now()&&!this.handoffs.size)return;
    const target=this.target();
    if(!target||target.binding!==cfg.binding||!this.models.device)return;
    const bytes=Buffer.from(cfg.secret,'base64');
    const decipher=createDecipheriv('aes-256-gcm',this.master(),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(target.binding));decipher.setAuthTag(bytes.subarray(-16));
    const key=Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString('utf8');
    const {id,base,protocol}=target;
    const returned=new Set(this.handoffs.keys());
    const current=(sent=false,role?:string)=>this.config().revision===cfg.revision&&(sent||!this.config().keyFailure)&&
      (sent||this.pagePriorityUntil<=Date.now()||!!role&&returned.has(role))&&this.target()?.binding===cfg.binding;
    return {zone:cfg.settings.zone,current,run:<T>(work:()=>Promise<T>)=>this.models.device!.run([{key,id,base,protocol}],work)};
  }
  ready(role:string,now:number){
    const row=this.read(role);
    if(!row?.grants.enabled||!this.config().settings.enabled)return;
    return this.handoffs.has(role)||now>=row.state.lastTick&&(now-row.state.lastTick>=30000||row.state.pending.some(p=>p.at<=now));
  }
  private withinLimits(cfg:Options,day:string){
    if(cfg.dailyRequests===null&&cfg.dailyTokens===null)return true;
    const used=this.usage(day);
    return (cfg.dailyRequests===null||used.requests<cfg.dailyRequests)&&(cfg.dailyTokens===null||used.tokens<cfg.dailyTokens);
  }
  private allowedAt(at:number,cfg:Config,role:string){
    if(this.repo.contactPausedAt(role,at,cfg.independent))return false;
    const settings=cfg.previous?.find(x=>x.until>at)?.settings??cfg.settings;
    const {day,quiet}=clock(at,settings);
    return settings.enabled&&!quiet&&this.withinLimits(settings,day);
  }
  canSense(role:string,hasAnchor?:boolean){
    const row=this.read(role),cfg=this.config(),now=Date.now();
    return !row?.grants.enabled||!cfg.settings.enabled||
      this.allowedAt(now,cfg,role)&&preciseEnabled(row.state,'sense',now)&&(hasAnchor??!!this.repo.contactCandidate(role));
  }
  senseQuiet(){
    const {settings}=this.config();
    return !!settings.quietStart&&clock(Date.now(),settings).quiet;
  }
  private senseBlock(role:string,row:Role,cfg:Config,receivedAt:number,now:number){
    if(receivedAt<Math.max(now-120000,row.enabledSince??0))return 'missed';
    if(!preciseEnabled(row.state,'sense',receivedAt)||!this.allowedAt(receivedAt,cfg,role))return 'policy_suppressed';
  }
  senseAllowed(role:string,receivedAt:number){
    const row=this.read(role),cfg=this.config();
    return !row?.grants.enabled||!cfg.settings.enabled||!this.senseBlock(role,row,cfg,receivedAt,Date.now());
  }
  sweepSense?:(role:string,openedAt:number,denied:(at:number)=>string|undefined)=>Set<string>|undefined;
  settleSense(role:string,openedAt:number,existing?:Role,cfg=this.config()){
    const row=existing??this.read(role),now=Date.now();
    if(!row?.grants.enabled||!cfg.settings.enabled)return;
    const rejected=this.sweepSense?.(role,openedAt,at=>this.senseBlock(role,row,cfg,at,now));
    if(!rejected?.size)return;
    for(const kind of rejected)recordWake(row.state,now,kind,'sense');
    if(!existing)this.put(role,row);
  }
  takeWithSense(role:string,now:number,openedAt:number){
    return this.take(role,now,openedAt,false,true);
  }
  finishSense(role:string,sentAt:number,result:string,independent=false){
    const row=this.read(role);
    if(!row?.grants.enabled||!this.config().settings.enabled)return;
    const s=row.state,id='sense-'+(++s.sequence);
    if(!independent)s.lastRun=sentAt;
    recordWake(s,sentAt,'sense',id);
    recordWake(s,Date.now(),'result',id+' · '+result);
    // A parallel observation owns its audit, not the scheduler's cooldown or
    // active claim. Its history must survive an optional command in that claim.
    if(independent&&s.claimed.length){
      this.open().prepare("UPDATE wake_roles SET value=json_set(value,'$.state.history',json(?),'$.state.sequence',?) WHERE role=?")
        .run(JSON.stringify(s.history),s.sequence,role);
      return;
    }
    this.put(role,row);
  }
  private settleExpired(role:string,row:Role,cfg:Config,now:number){
    const s=row.state;
    const since=Math.max(this.started,cfg.settings.background?0:this.pageSince,now-120000,row.enabledSince??0);
    const expired=s.pending.filter(p=>p.at<=now&&(p.at<since||!row.grants.enabled||!this.allowedAt(p.at,cfg,role)));
    if(!expired.length)return false;
    s.pending=s.pending.filter(p=>!expired.includes(p));
    s.missed.push(...expired);
    for(const p of expired)recordWake(s,now,'missed',p.id);
    return true;
  }
  turn(role:string,trigger?:object,chat?:PrivateTurn,independentSense=false):WakeTurn|undefined{
    const cfg=this.config();
    if(!cfg.settings.enabled)return;
    const row=this.read(role);
    if(!row?.grants.enabled)return;
    const candidate=this.repo.contactCandidate(role);
    if(!candidate)return;
    const now=Date.now();
    const {state}=row,{plan,rhythm}=row.grants;
    if(chat&&!plan&&!rhythm)return;
    // A private chat may precede the first scheduled poll after a restart.
    // Settle only stale appointments, leaving still-runnable ones for the clock.
    if(this.settleExpired(role,row,cfg,now))this.put(role,row);
    const digest=chat&&turnDigest(role,chat.id);
    const delivered=!!(chat&&digest&&(this.db!.prepare('SELECT 1 FROM wake_turns WHERE role=? AND digest=?').get(role,digest)||
      this.repo.turnEffects(role,chat.id).sent().has('wake:control')));
    const cancelOnly=!!chat?.cancelOnly;
    const restricted=delivered||cancelOnly||candidate.recent.some(m=>m.author==='user'&&privateWakeText(m.text));
    if(cancelOnly&&(!plan||trigger||!state.pending.some(p=>p.at>now)))return;
    let themeCurrent:(()=>boolean)|undefined;
    const expectTheme=(theme:unknown)=>{if(!trigger)themeCurrent??=this.repo.wakeThemeChange(role,theme);};
    const current=()=>{
      const fresh=this.read(role),config=this.config();
      // The chat itself depends on permission to see this snapshot. An unrelated
      // scheduler edit must not invalidate an otherwise valid conversation.
      if(!fresh||!config.settings.enabled||!fresh.grants.enabled||
        config.authorization!==cfg.authorization||fresh.authorization!==row.authorization)return false;
      if(!chat&&(config.revision!==cfg.revision||!independentSense&&fresh.revision!==row.revision))return false;
      if(independentSense&&!preciseEnabled(fresh.state,'sense',Date.now()))return false;
      const peer=trigger?siblingReply(this.repo,role,independentSense?'sense':'idle'):undefined;
      return this.repo.contactCandidate(role,peer)?.fingerprint===candidate.fingerprint||themeCurrent?.()===true;
    };
    const view=wakeView(state,now);
    const {pending,missed}=wakeModelRecords(view,now,candidate.timeAware);
    const {inclination,...timing}=wakeTiming(view,trigger,now,candidate.timeAware);
    const context=cancelOnly?{pending:view.pending.filter(p=>p.at>now).map(p=>({id:p.id,inMinutes:Math.ceil((p.at-now)/60_000)}))}:
      {...timing,mode:view.mode,modeReason:view.modeReason,...(rhythm&&{custom:wakeModelProfile(view),inclination}),
        ...(plan&&{pending,missed}),diagnostics:wakeDiagnostics(view,now,candidate.timeAware)};
    let done=false;
    return {context,plan:plan&&!restricted,rhythm:rhythm&&!restricted,cancelOnly:cancelOnly&&!delivered,current,expectTheme,complete:(cmd,shownMissed)=>{
      if(done||!current())return false;
      const fresh=this.read(role)!;
      if((chat||independentSense)&&fresh.revision!==row.revision||independentSense&&fresh.state.claimed.length){
        // Keep the text, discard stale optional changes and never overwrite
        // another turn's plan or acknowledge an unseen note.
        done=true;
        return true;
      }
      // The display and an overlapping sense audit may have advanced without
      // changing the permissions, plans or chat snapshot used for this decision.
      row.heart=fresh.heart;
      state.sequence=fresh.state.sequence;
      state.history=fresh.state.history;
      state.dispatch=fresh.state.dispatch;
      state.evaluation=fresh.state.evaluation;
      if(cmd){
        if(delivered||(cancelOnly?cmd.action!=='cancel':restricted||(['schedule','cancel'].includes(cmd.action)?!plan:!rhythm)))return false;
        // A valid reply still stands if the optional transition is no longer
        // possible. Never claim its turn or persist a partially changed snapshot.
        const proposed=structuredClone(state);
        try{controlWake(proposed,cmd,Date.now());}catch{cmd=undefined;}
        if(cmd)row.state=proposed;
      }
      if(trigger&&state.claimed.length){
        delete row.pendingDispatch;
        row.state.lastRun=this.read(role)?.state.lastRun;
      }
      const shown=shownMissed&&new Set(shownMissed);
      const ids=missed.filter(m=>!shown||shown.has(m.id)).map(m=>m.id);
      const acknowledge=plan&&!cancelOnly&&ids.length>0;
      if(acknowledge)acknowledgeWake(row.state,ids,Date.now());
      if(cmd&&digest){
        // Rebuilding the business operations ledger for another role must not
        // lose the private turn marker. Commit it atomically with its effect.
        const db=this.db!;
        db.exec('BEGIN IMMEDIATE');
        try{
          const fresh=db.prepare('INSERT OR IGNORE INTO wake_turns VALUES(?,?)').run(role,digest);
          if(!fresh.changes){db.exec('ROLLBACK');return false;}
          this.put(role,row);
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error;}
      }else if(cmd||acknowledge)this.put(role,row);
      done=true;
      return true;
    }};
  }
  // All tabs and the background worker share this account host. No await may
  // intervene between reading the clock, consuming an opportunity and persisting it.
  take(role:string,now:number,openedAt:number,background:boolean,preciseOnly=false){
    const cfg=this.config(),row=this.read(role);
    if(!row?.grants.enabled||!cfg.settings.enabled||background&&!cfg.settings.background)return;
    const transfer=this.handoffs.get(role);
    if(transfer){
      if(!transfer.valid()){
        this.handoffs.delete(role);transfer.expire();return;
      }
      if(!background)return;
      this.handoffs.delete(role);
    }
    if(!background&&!preciseOnly)this.settleSense(role,openedAt,row,cfg);
    const {day}=clock(now,cfg.settings);
    const active=this.allowedAt(now,cfg,role);
    const data=this.repo.wakeInput(role,cfg.settings.zone,now,Math.min(now-120000,row.state.lastTick+1));
    const resumed=cfg.previous?.findLast(period=>!period.settings.enabled)?.until??0;
    const since=Math.max(this.started,resumed,row.enabledSince??0,cfg.settings.background?0:Math.max(openedAt,this.pageSince));
    const opportunity=transfer?.opportunity??advanceWake(row.state,now,{...data,active,since,combine:true,deferRun:true,preciseOnly,allowedAt:at=>this.allowedAt(at,cfg,role)});
    row.state.evaluation={at:now,kind:opportunity?'selected':active?'not_selected':'suppressed'};
    const triggers=opportunity?[opportunity,...opportunity.companions??[]]:[];
    const plans=triggers.flatMap(({kind,id,at,note})=>kind==='self'&&note?[{id,at,note}]:[]);
    if(plans.length)row.pendingDispatch=plans;
    this.put(role,row);
    if(!opportunity)return;
    const turn=this.turn(role,opportunity);
    if(!turn)return;
    const sourcesCurrent=this.repo.wakeSourceCurrent(role,cfg.settings.zone,now,triggers);
    let owns=true;
    const timely=()=>triggers.every(trigger=>Date.now()-trigger.at<=120000);
    const budget=this.budget(role,opportunity.id,background,()=>owns&&timely());
    if(!budget)return;
    const finish=(result:string)=>{
      const fresh=this.read(role);
      if(!fresh||!fresh.state.claimed.includes(opportunity.id))return;
      if(result==='not_sent'&&!background&&!preciseOnly&&cfg.settings.background&&!cfg.keyFailure&&cfg.secret&&cfg.binding&&
         !budget.reserved()&&timely()&&current()){
        owns=false;
        this.handoffs.set(role,{opportunity,valid:()=>timely()&&sourcesCurrent()&&turn.current()&&
          this.config().revision===cfg.revision&&this.allowedAt(Date.now(),cfg,role),expire:()=>finish('missed')});
        return;
      }
      owns=false;
      if(fresh.pendingDispatch&&fresh.grants.plan){
        fresh.state.missed.push(...fresh.pendingDispatch);
        result='missed';
      }
      delete fresh.pendingDispatch;
      finishWake(fresh.state,opportunity.id,Date.now(),result);
      this.put(role,fresh);
    };
    const current=()=>owns&&(budget.reserved()||timely())&&sourcesCurrent()&&turn.current()&&!clock(Date.now(),cfg.settings).quiet&&
      (budget.reserved()||clock(Date.now(),cfg.settings).day===day);
    return {turn,opportunity,finish,current,outcome:'discarded',...budget};
  }
  budget(role:string,claim?:string,background=false,valid=()=>true){
    if(!this.enabled(role))return;
    const cfg=this.config(),{day}=clock(Date.now(),cfg.settings);
    let reserved=0,sent=false,charge=0;
    const available=()=>{
      const at=clock(Date.now(),cfg.settings);
      if(cfg.revision!==this.config().revision||at.quiet||at.day!==day||!this.enabled(role))return false;
      const used=this.usage(day),{dailyRequests,dailyTokens}=cfg.settings;
      return (dailyRequests===null||used.requests<dailyRequests)&&(dailyTokens===null||used.tokens+reserved<=dailyTokens);
    };
    const reserve=(bytes:number,output:number|undefined)=>{
      if(output===undefined&&cfg.settings.dailyTokens!==null)throw new WakePaused();
      reserved=bytes+(output??4096);
      if(sent||!available())throw new WakePaused();
    };
    // Preflight does not charge. Persist the dispatch and its accounting together
    // at the final transport check. A refused connection never reaches this point.
    const dispatch=()=>{
      if(sent)return true;
      if(!reserved||!valid()||!available())return false;
      const db=this.db!;
      db.exec('BEGIN IMMEDIATE');
      try{
        if(claim){
          const live=this.read(role);
          if(!live?.state.claimed.includes(claim)){db.exec('ROLLBACK');return false;}
          const dispatch={at:Date.now(),kind:background?'background':'foreground'};
          db.prepare("UPDATE wake_roles SET value=json_set(value,'$.state.dispatch',json(?)) WHERE role=?")
            .run(JSON.stringify(dispatch),role);
          db.prepare("UPDATE wake_roles SET value=json_set(json_remove(value,'$.pendingDispatch'),'$.state.lastRun',?) WHERE role=?")
            .run(Date.now(),role);
        }
        db.prepare(`INSERT INTO wake_usage VALUES(?,1,?) ON CONFLICT(day)
          DO UPDATE SET requests=requests+1,tokens=tokens+excluded.tokens`).run(day,reserved);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
      charge=reserved;sent=true;
      return true;
    };
    const counters:Usage={};
    const observe=(usage:Usage)=>{
      if(!sent)return;
      for(const key of ['input','output','total'] as const){
        const n=usage[key];
        if(n!==undefined&&Number.isSafeInteger(n)&&n>=0)counters[key]=Math.max(counters[key]??0,n);
      }
      const {input,output,total}=counters;
      const actual=Math.max(total??0,(input??0)+(output??0));
      const complete=actual>0&&(total===actual||input!==undefined&&output!==undefined);
      const next=complete?actual:Math.max(actual,reserved);
      if(next!==charge)this.db!.prepare('UPDATE wake_usage SET tokens=tokens+? WHERE day=?').run(next-charge,day);
      charge=next;
    };
    return {reserve,dispatch,observe,reserved:()=>sent};
  }
}
