import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';

export const day=86_400_000;
const minute=60_000;
const time=z.number().int().positive();
const label=(n:number)=>z.string().trim().min(1).max(n).regex(/^[^\p{Cc}\p{Cf}<>]+$/u);
const positive=(max:number)=>z.number().nonnegative().max(max);
const score=positive(100);
const duration=positive(1440);
const source=z.enum(['xiaomi','ble','phone']);
const body=z.strictObject({heartRate:positive(300).min(1),spo2:score,stress:score,hrv:positive(2000)}).partial();
const sleep=z.strictObject({sleepMinutes:duration,sleepScore:score,sleepStart:time,sleepEnd:time,napMinutes:duration}).partial();
const activity=z.strictObject({steps:positive(200000).int(),distanceMeters:positive(1e6),calories:positive(1e5),
  workout:label(80),workoutMinutes:duration}).partial();
const sample=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('body'),at:time,source,data:body}),
  z.strictObject({kind:z.literal('sleep'),at:time,source,data:sleep}),
  z.strictObject({kind:z.literal('activity'),at:time,source,data:activity})
]).refine(s=>Object.keys(s.data).length>0);
export const syncInput=z.strictObject({samples:z.array(sample).max(64),liveId:z.uuid().optional(),
  fix:z.strictObject({latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),
    accuracy:positive(100000),at:time,resolve:z.boolean().optional(),place:label(120).optional(),moving:z.boolean().optional(),home:z.boolean().optional()})
    .refine(f=>f.resolve!==false||f.place===undefined&&f.home===undefined&&f.moving===undefined).optional()});
export type Fix=NonNullable<z.infer<typeof syncInput>['fix']>;
export const groups=['body','sleep','activity','location','weather'] as const;
export type Group=typeof groups[number];
type Measure={kind:Group;source:string;at:number;data:Record<string,string|number|boolean>};
type Observation={source:string;measuredAt:string;data:Measure['data']};
type Entry=Measure&{id:string;reason?:string;receivedAt:number};
type Excluded=(id:string,receivedAt:number)=>boolean;
export type SenseAttempt={failure:'unknown'|'unsent'|'invalid_reply';sentAt?:number;result?:'send'|'skip'|'invalid'|'discarded'};
type Request={id:string;kind:'location'|'heart'};
type Waiter={request:Request;timer:NodeJS.Timeout;listeners:Set<(at?:number)=>void>;work:AbortController};
const fingerprint=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const wet=(v:unknown)=>/rain|drizzle|shower|thunderstorm/i.test(String(v));
const shortSleep=(v:unknown)=>typeof v==='number'&&v>0&&v<360;
// The mainland Xiaomi feed reports a cumulative total for a UTC+8 calendar day.
const beijingMidnight=(now:number)=>now-(now+8*60*minute)%day;
const currentSteps=(row:Measure,midnight:number)=>row.source==='xiaomi'&&row.at>=midnight;
function visibleData(row:Measure,midnight:number){
  if(row.kind!=='activity'||row.data.steps===undefined||currentSteps(row,midnight))return row.data;
  const data={...row.data};
  delete data.steps;
  return data;
}
function change(row:Measure,previous:Entry[],live:boolean){
  const {kind,data:d,at}=row;
  const prior=previous[0];
  if(prior&&at<=prior.at)return;
  const last=prior?.data;
  if(kind==='location'){
    const home=previous.find(p=>typeof p.data.home==='boolean')?.data.home;
    if(d.home===true&&home===false)return 'arrived_home';
    if(d.home===false&&home===true)return 'left_home';
    if(d.place&&d.place!==previous.find(p=>p.data.place)?.data.place&&!d.moving)return 'place_changed';
    if(last&&last.moving!==d.moving&&d.moving===true)return 'started_moving';
  }
  if(kind==='weather'&&last){
    if(!wet(last.condition)&&wet(d.condition))return 'rain_started';
    if(Number(last.temperatureC)-Number(d.temperatureC)>=5)return 'temperature_dropped';
  }
  if(kind==='sleep'){
    if(d.napMinutes)return 'nap_recorded';
    if(d.sleepEnd&&d.sleepEnd!==last?.sleepEnd)return shortSleep(d.sleepMinutes)?'short_sleep_recorded':'sleep_ended';
    if(d.sleepStart&&d.sleepStart!==last?.sleepStart)return 'sleep_started';
    if(d.sleepMinutes&&d.sleepMinutes!==last?.sleepMinutes)return 'sleep_summary';
  }
  if(kind==='activity'){
    if(d.workoutMinutes)return 'workout_recorded';
    if(d.workout&&d.workout!==last?.workout)return 'workout_started';
    if(d.steps&&row.source==='xiaomi'&&previous.some(p=>p.at>=beijingMidnight(at)&&at-p.at<=30*minute&&Number(d.steps)-Number(p.data.steps)>=2000)&&
      !previous.some(p=>p.reason==='walking_increased'&&at-p.at<30*minute))return 'walking_increased';
  }
  if(kind==='body'&&!live){
    // Sustained differences from recent readings, never a diagnosis or a medical alarm.
    for(const key of ['heartRate','stress','hrv','spo2']){
      if(typeof d[key]!=='number')continue;
      const history=previous.filter(p=>at-p.at<=120*minute&&typeof p.data[key]==='number');
      if(history.length<3||history.some(p=>p.reason==='body_change'&&at-p.at<30*minute))continue;
      const base=Number(history[2].data[key]);
      const delta=Number(d[key])-base;
      if(Math.abs(delta)>=Math.max(key==='spo2'?4:15,base*(key==='spo2'?0.04:0.25))&&
        (Number(history[0].data[key])-base)/delta>=0.65)return 'body_change';
    }
  }
}

// One bounded, transient journal per account. No health history in persistent business archives.
export class SenseJournal {
  private rows:Entry[]=[];
  private pending?:Waiter;
  private notify?:()=>void;
  private onlineUntil=0;
  private readonly handled=new Map<string,{at:number;count:number;retryAt:number}>();
  private readonly running=new Set<string>();
  constructor(private readonly now=Date.now){}
  prune(){
    const cutoff=this.now()-day;
    this.rows=this.rows.filter(row=>{
      if(row.at<=cutoff)return false;
      if(row.kind==='sleep'){
        for(const field of ['sleepStart','sleepEnd'])if(Number(row.data[field])<=cutoff)delete row.data[field];
      }
      return Object.keys(row.data).length>0;
    });
    for(const [k,{at}] of this.handled)if(at<=cutoff)this.handled.delete(k);
  }
  add(row:Measure,live=false){
    this.prune();
    const now=this.now();
    if(row.at<=now-day||row.at>now+60_000)return;
    // Device time identifies the sample. The local display time can change on redelivery.
    const id=fingerprint([row.kind,row.source,row.at,Object.entries(row.data).sort()]);
    if(this.rows.some(p=>p.id===id))return;
    if(row.kind==='sleep'){
      const {sleepStart:start,sleepEnd:end}=row.data;
      if(Number(start)>now+minute||Number(end)>now+minute||Number(start)>Number(end))return;
      row={...row,data:{...row.data}};
      for(const k of ['sleepStart','sleepEnd'])if(Number(row.data[k])<=now-day)delete row.data[k];
      if(!Object.keys(row.data).length)return;
    }
    if(row.at>now)row={...row,at:now};
    const source=this.rows.filter(p=>p.kind===row.kind&&p.source===row.source);
    const reason=change(row,source,live);
    this.rows.push({...row,id,reason,receivedAt:now});
    this.rows.sort((a,b)=>b.at-a.at);
    if(this.rows.length>2048){
      // Frequent measurements can otherwise evict both daily reports, even on replay.
      const midnight=beijingMidnight(now);
      const steps=this.rows.find(p=>p.kind==='activity'&&currentSteps(p,midnight)&&p.data.steps!==undefined);
      const sleep=this.rows.find(p=>p.kind==='sleep'&&p.data.sleepMinutes!==undefined);
      let oldest=this.rows.length-1;
      while(this.rows[oldest]===steps||this.rows[oldest]===sleep)oldest--;
      this.rows.splice(oldest,1);
    }
    return row.at;
  }
  status(){
    this.prune();
    return {latest:this.rows[0]?.at,ready:groups.filter(g=>this.rows.some(p=>p.kind===g)),online:this.onlineUntil>this.now()};
  }
  summary(){
    const status=this.status();
    const midnight=beijingMidnight(this.now());
    const records:Record<Group,Observation[]>={body:[],sleep:[],activity:[],location:[],weather:[]};
    // Keep the bounded journal's newest-first order. Do not reconstruct a place or
    // forecast by filling in missing fields from an older observation.
    for(const row of this.rows){
      const {kind,source,at}=row;
      if(kind==='activity'&&at<midnight)continue;
      if((kind==='location'||kind==='weather')&&records[kind].length)continue;
      const data=visibleData(row,midnight);
      if(Object.keys(data).length)records[kind].push({source,measuredAt:new Date(at).toISOString(),data});
    }
    return {...status,records};
  }
  read(group:Group,hours:number,latest:boolean,endingHoursAgo=0){
    this.prune();
    const now=this.now(),midnight=beijingMidnight(now);
    const end=now-endingHoursAgo*3600000;
    const start=end-hours*3600000;
    const fields=new Set<string>();
    const result=[];
    for(const row of this.rows){
      const {at,source}=row;
      if(at<=start)break;
      if(row.kind!==group||at>end)continue;
      const data=Object.fromEntries(Object.entries(visibleData(row,midnight)).filter(([key])=>!latest||!fields.has(key)));
      if(!Object.keys(data).length)continue;
      Object.keys(data).forEach(k=>fields.add(k));
      result.push({measuredAt:new Date(at).toISOString(),ageMinutes:Math.max(0,Math.floor((this.now()-at)/minute)),source,data});
      // A past street or forecast must not be combined with a new location.
      if(result.length>=12||latest&&(group==='location'||group==='weather'))break;
    }
    return result;
  }
  isDeciding(role:string){return this.running.has(role)}
  private select(role:string,openedAt:number,sent?:Excluded){
    if(this.running.has(role))return;
    const key=(e:Entry)=>role+':'+e.id;
    const now=this.now(),midnight=beijingMidnight(now);
    const pending=this.rows.filter((e):e is Entry&{reason:string}=>e.at>now-day&&Boolean(e.reason)&&this.handled.get(key(e))?.retryAt!==Infinity&&
      (e.kind!=='sleep'||Object.keys(e.data).some(k=>k!=='sleepStart'&&k!=='sleepEnd'||Number(e.data[k])>now-day))&&
      (e.reason!=='walking_increased'||currentSteps(e,midnight)));
    // Coalesce before applying backoff so an older reading cannot bypass it.
    // The companion can deliver an older measurement for the first time after navigation.
    const seen=new Set<string>();
    const events:typeof pending=[];
    for(const e of pending){
      if(seen.has(e.reason))continue;
      seen.add(e.reason);
      if(e.receivedAt<=openedAt||(this.handled.get(key(e))?.retryAt??0)>now||sent?.(e.id,e.receivedAt))continue;
      events.push(e);
      if(events.length===8)break;
    }
    if(events.length)return {key,midnight,pending,events};
  }
  due(role:string,openedAt:number,sent:Excluded){
    return !!this.select(role,openedAt,sent);
  }
  // A read-only due check never settles work. Only an execution pass can close
  // suppressed observations, without touching their availability to other roles.
  settle(role:string,openedAt:number,closed:(id:string,at:number,covered:boolean)=>boolean){
    if(this.running.has(role))return;
    const cutoff=this.now()-day;
    const covered=new Set<string>();
    for(const e of this.rows){
      if(!e.reason||e.at<=cutoff||e.receivedAt<=openedAt)continue;
      const key=role+':'+e.id;
      if(this.handled.get(key)?.retryAt!==Infinity&&closed(e.id,e.receivedAt,covered.has(e.reason))){
        covered.add(e.reason);
        this.handled.set(key,{at:e.at,count:0,retryAt:Infinity});
      }
    }
  }
  async decide<T>(role:string,run:(events:(Entry&{reason:string})[],valid:()=>boolean,attempt:SenseAttempt)=>Promise<T>,openedAt=0,sent?:Excluded){
    this.prune();
    const batch=this.select(role,openedAt,sent);
    if(!batch)return;
    const {events,pending,midnight,key}=batch;
    const selected=new Set(events.map(e=>e.reason));
    const attempt:SenseAttempt={failure:'unknown'};
    let completed=false;
    this.running.add(role);
    try{
      const visible=events.map(e=>({...e,data:visibleData(e,midnight)}));
      const valid=()=>events.every(e=>e.at>this.now()-day&&this.rows.includes(e))&&
        (!visible.some(e=>e.data.steps!==undefined)||midnight===beijingMidnight(this.now()));
      const response=await run(visible,valid,attempt);
      completed=true;
      if(valid())return response;
    }finally{
      this.running.delete(role);
      // Only the selected snapshot and the older readings it covers are settled.
      // Unknown delivery is final. Safe failures can retry after one and two minutes.
      const finished=this.now();
      for(const e of pending){
        if(!this.rows.length||!selected.has(e.reason)||e.at<=finished-day)continue;
        const id=key(e),count=(this.handled.get(id)?.count??0)+1;
        const retry=!completed&&attempt.failure!=='unknown'&&events.includes(e)&&count<3;
        this.handled.set(id,{at:e.at,count,retryAt:retry?finished+count*minute:Infinity});
      }
    }
  }
  async poll(signal:AbortSignal){
    if(this.notify)throw Error('Already polling');
    this.onlineUntil=this.now()+25000;
    if(!this.pending)await new Promise<void>(resolve=>{
      const end=()=>{clearTimeout(timer);signal.removeEventListener('abort',end);this.notify=undefined;resolve()};
      const timer=setTimeout(end,20000);
      this.notify=end;
      signal.addEventListener('abort',end,{once:true});
      if(signal.aborted)end();
    });
    return this.pending?.request;
  }
  get request(){return this.pending?.request}
  liveSignal(id:string){return this.pending?.request.id===id?this.pending.work.signal:undefined}
  async refresh(kind:Request['kind'],signal:AbortSignal){
    if(this.onlineUntil<=this.now()||signal.aborted)return;
    if(!this.pending){
      const request={kind,id:randomUUID()};
      const timer=setTimeout(()=>this.complete(request.id),18000);
      this.pending={request,timer,listeners:new Set(),work:new AbortController()};
      this.notify?.();
    }
    if(this.pending.request.kind!==kind)return;
    const pending=this.pending;
    return new Promise<number|undefined>(finish=>{
      // Several live pages can share one device request. Withdraw it before another poll sees it.
      const cancel=()=>{
        pending.listeners.delete(done);
        if(!pending.listeners.size)this.complete(pending.request.id);
        finish(undefined);
      };
      const done=(at?:number)=>{signal.removeEventListener('abort',cancel);finish(at);};
      pending.listeners.add(done);
      signal.addEventListener('abort',cancel,{once:true});
    });
  }
  complete(id?:string,measuredAt?:number){
    if(id&&this.pending?.request.id===id){
      const {timer,listeners,work}=this.pending;
      this.pending=undefined;
      clearTimeout(timer);
      work.abort();
      for(const done of listeners)done(measuredAt);
    }
  }
  close(){
    this.complete(this.request?.id);
    this.notify?.();
    this.rows=[];
    this.handled.clear();
    this.onlineUntil=0;
  }
}
