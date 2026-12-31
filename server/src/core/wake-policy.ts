import {z} from 'zod';

const minute=60_000, hour=60*minute, late=2*minute;
const signalNames=['schedule','memory','interaction','activity','mood'] as const;
const eventNames=['calendar','sense','reminder'] as const;
type Signal=typeof signalNames[number];
type External=typeof eventNames[number];
type Mode='normal'|'low'|'silent'|'custom';
type Override<T>={value:T;expiresAt:number;reason:string};
type Appointment={id:string;at:number;note:string};
type Trigger={id:string;at:number;kind:'natural'|'self'|External;note?:string};
type Opportunity=Trigger&{companions?:Trigger[]};
type Audit={at:number;kind:string;detail?:string};

const reason=z.string().min(1).max(160).regex(/\S/u);
const duration=z.int().min(1).max(43_200);
const target=z.enum(['mode',...signalNames,...eventNames]);
const profile=z.strictObject({
  rate:z.number().min(.01).max(24),gapMinutes:z.number().min(0).max(1440),
  quiet:z.number().min(0).max(1),recoveryMinutes:z.number().min(1).max(1440),
  slowHours:z.number().min(.25).max(168),slowAmplitude:z.number().min(0).max(2),
  fastMinutes:z.number().min(1).max(1440),fastAmplitude:z.number().min(0).max(2),
  minRate:z.number().min(0).max(24),maxRate:z.number().min(.01).max(24)
});
const defaults:z.infer<typeof profile>={
  rate:1.5,gapMinutes:0,quiet:.10,recoveryMinutes:12,slowHours:6,slowAmplitude:.10,
  fastMinutes:25,fastAmplitude:.18,minRate:.15,maxRate:8
};
const rhythm=[
  z.strictObject({action:z.literal('inclination'),influence:z.number().min(.5).max(1.5),minutes:duration,reason}),
  z.strictObject({action:z.literal('mode'),mode:z.enum(['normal','low','silent','custom']),minutes:duration,reason}),
  z.strictObject({action:z.literal('factor'),source:z.enum(signalNames),factor:z.number().min(0).max(2),minutes:duration,reason}),
  z.strictObject({action:z.literal('source'),source:z.enum(eventNames),enabled:z.boolean(),minutes:duration,reason}),
  z.strictObject({action:z.literal('extend'),target,minutes:duration,reason}),
  z.strictObject({action:z.literal('end'),target,reason}),
  z.strictObject({action:z.literal('custom'),profile:profile.partial(),reason}),
  z.strictObject({action:z.literal('reset'),reason}),
] as const;
export const cancelCommand=z.strictObject({action:z.literal('cancel'),id:z.string().min(1).max(128)});
const plan=[
  z.strictObject({action:z.literal('schedule'),afterMinutes:z.int().min(1).max(525_600),note:z.string().min(1).max(240).regex(/\S/u)}),
  cancelCommand
] as const;
export const planCommand=z.discriminatedUnion('action',plan);
export const rhythmCommand=z.discriminatedUnion('action',rhythm);
export const wakeCommand=z.discriminatedUnion('action',[...rhythm,...plan]);
export type WakeCommand=z.infer<typeof wakeCommand>;
export type WakeState={
  mode?:Override<Mode>;
  inclination?:Override<number>;
  factors:Partial<Record<Signal,Override<number>>>;
  sources:Partial<Record<External,Override<boolean>&{since:number}>>;
  blocked:{source:External;since:number;until:number}[];
  custom:z.infer<typeof profile>;
  pending:Appointment[];missed:Appointment[];history:Audit[];
  evaluation?:Audit;dispatch?:Audit;
  sequence:number;lastTick:number;lastRun?:number;slow:number;fast:number;
  // Keep terminal event IDs past their execution window. Old events cannot be replayed.
  seen:{key:string;at:number}[];
  claimed:string[];
};
export type WakeInput={
  active:boolean;since:number;signals:Partial<Record<Signal,number>>;
  allowedAt?:(at:number)=>boolean;combine?:boolean;deferRun?:boolean;preciseOnly?:boolean;
  events:{id:string;at:number;kind:External;origin?:'calendar'}[];random?:()=>number;
};

export function newWake(now:number):WakeState{
  return {custom:{...defaults},factors:{},sources:{},pending:[],missed:[],history:[],
    sequence:0,lastTick:now,slow:0,fast:0,seen:[],claimed:[],blocked:[]};
}
function record(s:WakeState,at:number,kind:string,detail?:string){
  s.history.unshift({at,kind,...(detail?{detail:detail.slice(0,300)}:{})});
  if(s.history.length>80)s.history.length=80;
}
export {record as recordWake};
function valid<T>(o:Override<T>|undefined,now:number){
  return o&&o.expiresAt>now?o:undefined;
}
// Journal entries can remain eligible for a day after receipt. Other sources
// use the short clock tolerance. Never replay an event muted when it arrived.
const retention=(source:External)=>source==='sense'?24*hour:late;
export function preciseEnabled(s:WakeState,source:External,at:number){
  const off=s.sources[source];
  if(off&&at>=off.since&&at<off.expiresAt)return false;
  return !s.blocked.some(b=>b.source===source&&at>=b.since&&at<b.until);
}
function stopSource(s:WakeState,source:External,now:number){
  const entry=s.sources[source];
  if(!entry)return;
  const until=Math.min(entry.expiresAt,now);
  if(until>=now-retention(source))s.blocked.push({source,since:entry.since,until});
  delete s.sources[source];
}
export function clearWakeRhythm(s:WakeState,now:number){
  for(const source of eventNames)stopSource(s,source,now);
  s.factors={};delete s.mode;delete s.inclination;
}
function expire(s:WakeState,now:number){
  s.blocked=s.blocked.filter(b=>b.until>=now-retention(b.source));
  if(s.inclination&&!valid(s.inclination,now)){
    record(s,s.inclination.expiresAt,'expired','inclination');
    delete s.inclination;
  }
  if(s.mode&&!valid(s.mode,now)){
    record(s,s.mode.expiresAt,'expired','mode');
    delete s.mode;
  }
  for(const name of signalNames){
    const entry=s.factors[name];
    if(entry&&entry.expiresAt<=now){
      record(s,entry.expiresAt,'expired',name);
      delete s.factors[name];
    }
  }
  for(const name of eventNames){
    const entry=s.sources[name];
    if(entry&&entry.expiresAt<=now){
      record(s,entry.expiresAt,'expired',name);
      stopSource(s,name,now);
    }
  }
}
export function wakeView(state:WakeState,now:number){
  const s=structuredClone(state);
  expire(s,now);
  return {...(s.evaluation&&{evaluation:s.evaluation}),...(s.dispatch&&{dispatch:s.dispatch}),mode:s.mode?.value??'normal',modeExpiresAt:s.mode?.expiresAt,modeReason:s.mode?.reason,
    inclination:s.inclination,factors:s.factors,sources:s.sources,custom:s.custom,pending:s.pending,missed:s.missed,history:s.history};
}

// Keep plans and delivery evidence separate. Never send internal rate inputs,
// sensor identifiers, arbitrary audit strings or other roles' settings to a model.
export function wakeModelProfile(view:ReturnType<typeof wakeView>){
  if(view.mode==='custom')return view.custom;
  const changes=Object.entries(view.custom).filter(([name,value])=>defaults[name as keyof typeof defaults]!==value);
  if(changes.length)return Object.fromEntries(changes);
}
export function wakeModelRecords(view:ReturnType<typeof wakeView>,now:number,aware:boolean){
  const project=({id,at,note}:Appointment)=>({id,note,...(aware&&{at})});
  return {
    pending:view.pending.map(item=>({...project(item),inMinutes:Math.max(0,Math.ceil((item.at-now)/minute))})),
    missed:view.missed.map(item=>({...project(item),lateMinutes:Math.floor((now-item.at)/minute)}))
  };
}
export function wakeDiagnostics(view:ReturnType<typeof wakeView>,now:number,aware:boolean){
  const recent=[];
  for(const event of view.history){
    if(!['result','missed','policy_suppressed'].includes(event.kind))continue;
    const result=event.kind==='result'?event.detail?.split(' · ').at(-1):event.kind;
    if(!result||!/^[a-z_]{1,30}$/.test(result))continue;
    recent.push({result,...(aware?{at:event.at}:{minutesAgo:Math.floor((now-event.at)/minute)})});
    if(recent.length===3)break;
  }
  const [latest,...earlier]=recent;
  if(latest)return {...latest,...(earlier.length&&{earlier})};
}

export function controlWake(s:WakeState,command:WakeCommand,now:number):void{
  const cmd=wakeCommand.parse(command);
  expire(s,now);
  const override=<T>(value:T,minutes:number,reason:string)=>({value,expiresAt:now+minutes*minute,reason});
  switch(cmd.action){
    case 'inclination':
      if(cmd.influence===1)delete s.inclination;
      else s.inclination=override(cmd.influence,cmd.minutes,cmd.reason);
      record(s,now,cmd.action,cmd.influence+' · '+cmd.reason);
      break;
    case 'mode':
      if(cmd.mode==='normal')delete s.mode;
      else s.mode=override(cmd.mode,cmd.minutes,cmd.reason);
      record(s,now,cmd.action,cmd.mode+' · '+cmd.reason);
      break;
    case 'factor':
      if(cmd.factor===1)delete s.factors[cmd.source];
      else s.factors[cmd.source]=override(cmd.factor,cmd.minutes,cmd.reason);
      record(s,now,cmd.action,cmd.source+' '+cmd.factor+' · '+cmd.reason);
      break;
    case 'source':
      if(cmd.enabled)stopSource(s,cmd.source,now);
      else s.sources[cmd.source]={...override(false,cmd.minutes,cmd.reason),since:s.sources[cmd.source]?.since??now};
      record(s,now,cmd.action,cmd.source+' '+cmd.enabled+' · '+cmd.reason);
      break;
    case 'extend':
    case 'end': {
      const entry=cmd.target==='mode'?s.mode:{...s.factors,...s.sources}[cmd.target];
      if(!entry)throw new Error('Wake control is not active.');
      if(cmd.action==='extend'){
        entry.expiresAt+=cmd.minutes*minute;
        entry.reason=cmd.reason;
      }else if(cmd.target==='mode')delete s.mode;
      else {
        Reflect.deleteProperty(s.factors,cmd.target);
        if(cmd.target in s.sources)stopSource(s,cmd.target as External,now);
      }
      record(s,now,cmd.action,cmd.target+' · '+cmd.reason);
      break;
    }
    case 'custom': {
      const next=profile.parse({...s.custom,...cmd.profile});
      if(!Object.keys(cmd.profile).length||next.minRate>next.rate||next.maxRate<next.rate)
        throw new Error('Check the custom wake rate and its limits.');
      s.custom=next;
      record(s,now,cmd.action,cmd.reason);
      break;
    }
    case 'reset':
      s.custom={...defaults};
      record(s,now,cmd.action,cmd.reason);
      break;
    case 'schedule': {
      if(s.pending.length>=32)throw new Error('Too many pending wake appointments.');
      const at=now+cmd.afterMinutes*minute,id='self-'+(++s.sequence);
      s.pending.push({id,at,note:cmd.note});
      s.pending.sort((a,b)=>a.at-b.at);
      record(s,now,cmd.action,id+' · '+new Date(at).toISOString());
      break;
    }
    case 'cancel': {
      const index=s.pending.findIndex(a=>a.id===cmd.id);
      if(index<0||s.pending[index].at<=now)throw new Error('Wake appointment is not pending.');
      s.pending.splice(index,1);
      record(s,now,cmd.action,cmd.id);
      break;
    }
  }
}

// The signal owner provides a multiplier. A factor acts on its distance from neutral,
// including inhibitory signals. A character's own declaration has narrower bounds.
function rate(s:WakeState,signals:WakeInput['signals'],now:number){
  const mode=s.mode?.value;
  const p=mode==='custom'?s.custom:defaults;
  const sinceRun=s.lastRun===undefined?Infinity:Math.max(0,now-s.lastRun);
  if(mode==='silent'||sinceRun<(mode==='low'?90:p.gapMinutes)*minute)return 0;
  let influence=1;
  for(const name of signalNames){
    const declared=name==='mood'&&signals.mood===undefined;
    const value=declared?s.inclination?.value:signals[name];
    if(value===undefined||!Number.isFinite(value))continue;
    const factor=s.factors[name]?.value??1;
    const limit=declared?.5:1;
    const clamp=(v:number)=>Math.max(-limit,Math.min(limit,v));
    influence*=1+clamp(clamp(value-1)*factor);
  }
  const quiet=1-p.quiet*Math.exp(-sinceRun/(minute*p.recoveryMinutes));
  const variation=Math.exp(s.slow*p.slowAmplitude+s.fast*p.fastAmplitude);
  const value=p.rate*quiet*variation*influence*(mode==='low'?.25:1);
  return Math.min(p.maxRate,Math.max(p.minRate,value));
}

// A mean-reverting process keeps each trajectory continuous between observations.
function evolve(previous:number,steps:number,rng:()=>number){
  const persistence=Math.exp(-steps);
  const noise=Math.sqrt(-2*Math.log(Math.max(Number.EPSILON,1-rng())))*Math.cos(2*Math.PI*rng());
  return persistence*previous+Math.sqrt(1-persistence*persistence)*noise;
}

export function advanceWake(s:WakeState,now:number,input:WakeInput):Opportunity|undefined{
  if(!Number.isSafeInteger(now)||now<s.lastTick||!Number.isSafeInteger(input.since))return;
  const previous=s.lastTick;
  const active=input.active&&input.since<=now;
  const eligible=(at:number)=>active&&at>=input.since&&now-at<=late&&input.allowedAt?.(at)!==false;
  const grant=(o:Opportunity)=>{
    if(!input.deferRun)s.lastRun=now;
    s.claimed.push(o.id);
    if(s.claimed.length>32)s.claimed.shift();
    record(s,now,o.kind,o.id);
    for(const companion of o.companions??[])record(s,now,companion.kind,companion.id);
    if(input.preciseOnly)record(s,now,'sense','combined');
    return o;
  };
  const rng=input.random??Math.random;
  const dt=Math.max(0,now-Math.max(previous,input.since));
  s.lastTick=now;
  expire(s,now);
  // Evolve only for a live interval. A restart or long suspension earns no
  // natural opportunities for elapsed offline time.
  const live=active&&dt>0&&dt<=late;
  if(live){
    const p=s.mode?.value==='custom'?s.custom:defaults;
    s.slow=evolve(s.slow,dt/(p.slowHours*hour),rng);
    s.fast=evolve(s.fast,dt/(p.fastMinutes*minute),rng);
  }
  let next:Opportunity|undefined;
  s.pending=s.pending.filter(item=>{
    if(item.at>now)return true;
    if(!eligible(item.at)){
      s.missed.push(item);
      record(s,now,'missed',item.id);
      return false;
    }
    if(next){
      if(!input.combine)return true;
      (next.companions??=[]).push({kind:'self',...item});
    }else next={kind:'self',...item};
    return false;
  });

  // The caller can present the same source event on each poll and across restarts.
  // Do not mark a concurrent eligible event as delivered while another owns the turn.
  s.seen=s.seen.filter(e=>e.at>=now-late);
  for(const event of [...input.events].sort((a,b)=>a.at-b.at)){
    if(!event.id||!Number.isSafeInteger(event.at)||event.at>now||!eventNames.includes(event.kind))continue;
    // Calendar and reminder labels can change, the source occurrence cannot.
    const key=(event.origin??event.kind)+'-'+event.id;
    if(s.seen.some(e=>e.key===key||event.origin==='calendar'&&e.key==='reminder-'+event.id)||event.at<previous-late)continue;
    // Check the policy at the event's instant, even when the poll itself was delayed.
    if(!preciseEnabled(s,event.kind,event.at))
      record(s,now,'policy_suppressed',event.kind);
    else if(!eligible(event.at))record(s,now,'missed',event.kind);
    else if(next){
      if(!input.combine)continue;
      (next.companions??=[]).push({kind:event.kind,id:event.id,at:event.at});
    }
    else next={kind:event.kind,id:event.id,at:event.at};
    s.seen.push({key,at:event.at});
  }
  if(next)return grant(next);
  if(live&&!input.preciseOnly&&rng() < -Math.expm1(-rate(s,input.signals,now)*dt/hour))
    return grant({kind:'natural',id:'natural-'+(++s.sequence),at:now});
  return;
}

export function finishWake(s:WakeState,id:string,now:number,result:string):void{
  const index=s.claimed.indexOf(id);
  if(index<0)return;
  s.claimed.splice(index,1);
  record(s,now,'result',id+' · '+result);
}

export function acknowledgeWake(s:WakeState,ids:string[],now:number):void{
  const delivered=new Set(ids);
  const before=s.missed.length;
  s.missed=s.missed.filter(item=>!delivered.has(item.id));
  const count=before-s.missed.length;
  if(count)record(s,now,'acknowledged',String(count));
}
