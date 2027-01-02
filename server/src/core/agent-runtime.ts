import type {AppChange} from '../business/role-changes.ts';
export type {AppChange} from '../business/role-changes.ts';
import {z} from 'zod';
import type {ContactReply,ProfileRepository} from '../business/profile-repository.ts';
import type {ConversationRepository} from '../business/conversation-repository.ts';
import {AgentGate,type AgentLimits} from './agent-resources.ts';
import type {DailyProof} from './account-daily.ts';
import {calendar,localClock} from './daily-input.ts';
import type {Control,WakeHost} from '../business/wake-repository.ts';
import type {WakeEvents} from '../business/wake-events.ts';

export const contactText=(limit:number)=>z.string().trim().min(1).max(limit)
  .refine(s=>!/[<>\u0000-\u001f\u007f\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s));
export const sendContact=z.strictObject({decision:z.literal('send'),text:contactText(300)});
export const skipContact=z.strictObject({decision:z.literal('skip')});

const changeTools={
  calendar:'get_upcoming_events',garden:'get_garden_status',reading:'leave_reading_bubble',
  activity:'get_character_schedule',diary:'read_character_diary',moments:'read_visible_moments',
  shopping:'read_shopping_orders',takeout:'read_takeout_orders',notes:'search_signed_notes',music:'manage_shared_music'
} satisfies Record<AppChange,string>;
export const invitationMinute=17*60;

// One repository per open account generation. All tabs use that host's gate.
const accounts=new WeakMap<ProfileRepository,AgentGate>();
export function accountAgents(repo:ProfileRepository,limits?:AgentLimits):AgentGate{
  let gate=accounts.get(repo);
  if(!gate){
    gate=new AgentGate(limits);
    accounts.set(repo,gate);
  }
  return gate;
}

// Remember only the reply issued by an overlapping sibling request. Never trust
// a page-supplied batch ID to exclude newer user messages from validation.
type Activity='sense'|'idle';
type Pair=Partial<Record<Activity,{reply?:ContactReply}>>;
const siblings=new WeakMap<ProfileRepository,Map<string,Pair>>();
export function siblingReply(repo:ProfileRepository,role:string,kind:Activity){
  return siblings.get(repo)?.get(role)?.[kind]?.reply;
}
export function duringOutreach<T>(repo:ProfileRepository,role:string,kind:Activity|'exclusive',run:(signal:AbortSignal)=>Promise<T>){
  return accountAgents(repo).duringContact(role,async signal=>{
    if(kind==='exclusive')return run(signal);
    const users=siblings.get(repo)??new Map<string,Pair>();
    siblings.set(repo,users);
    const pair=users.get(role)??{};
    users.set(role,pair);
    pair[kind]={};
    try{
      const result=await run(signal);
      const peer=pair[kind==='sense'?'idle':'sense'];
      const delivered=result as {message?:{id:string;createdAt:number;text:string};following?:string[]};
      const m=delivered?.message;
      if(peer&&m)peer.reply={id:m.id,at:m.createdAt,text:[m.text,...delivered.following??[]]};
      return result;
    }finally{
      delete pair[kind];
      if(!pair.idle&&!pair.sense)users.delete(role);
    }
  },kind);
}
// A persisted reservation covers the event across attempts, tabs and restarts.
// It is independent of the business receipt and never marks a write as saved.
export function timedEffect(repo:ProfileRepository,role:string,scene:string,source:string|number){
  return repo.turnEffects(role,JSON.stringify(['timed',scene,source]));
}
function once(repo:ProfileRepository,role:string,scene:string,source:string|number,current:()=>boolean){
  const effect=timedEffect(repo,role,scene,source);
  if(!effect.sent().has('send'))return {current,dispatch:()=>current()&&effect.claim('send')};
}

// A turn reads the existing repository, never a second copy of the role. Each
// check reads the current grant and source so another tab can invalidate work.
export const roleEvents={
  apps(granted:readonly {name:string}[],changes:readonly AppChange[]|undefined,reading:boolean){
    return [...new Set(changes)].filter(key=>(key!=='reading'||reading)&&granted.some(tool=>tool.name===changeTools[key]));
  },
  managed(role:string,now:number,s:Control,host:WakeHost,idleOnly:boolean,events?:WakeEvents,prior?:{event?:{token:string};s:Control}){
    // Reconstruct the occupied candidate only for commit validation. New input invalidates the response.
    if(prior){
      if(s.idle&&s.idle.token!==prior.s.idle?.token||s.habit&&s.habit.token!==prior.s.habit?.token)return;
      s.idle=prior.s.idle;
      s.habit=prior.s.habit;
    }
    const h=s.habit;
    const habit=!idleOnly&&h&&h.due<=now&&now<h.until&&role===host.desktop()?h:undefined;
    const event=idleOnly||habit||prior&&!prior.event?undefined:events?.pick(role,now,prior?.event?.token);
    if(events?.blocked(role)||prior?.event&&!event)return;
    const candidate=habit??event??s.idle;
    if(!candidate||candidate.due>now||now>=candidate.until||candidate.tries>=2||now<candidate.retry)return;
    return {candidate,habit,event,trigger:habit?'habit':event?'event':'idle'} as const;
  },
  // Pin a decision to the originating request and configuration. Only dated
  // work expires at local midnight. An ordinary private chat may span midnight.
  eligible(signal:AbortSignal,active:()=>boolean,source?:{current:()=>boolean|undefined},dated?:{zone:string;now:number}){
    const date=dated&&calendar(dated.zone),day=dated&&date?.(dated.now).schedule;
    return ()=>!signal.aborted&&(!date||date(Date.now()).schedule===day)&&active()&&(!source||!!source.current());
  },
  timed(repo:ProfileRepository,scene:'desktop-note-plan'|'together-invite-generate'|'habit-wake-up',
    {role,day,zone,habitAt,openedAt}:{role:string;day:string;zone:string;habitAt?:number;openedAt?:number},
    app?:{invitationKind?:string;today?:string;habitCheckins?:string}){
    const clock=localClock(zone);
    const inWindow=()=>{
      const local=clock(Date.now());
      return local.day===day&&(scene!=='together-invite-generate'||local.minute>=invitationMinute);
    };
    if(!inWindow())return;
    if(scene==='habit-wake-up'){
      if(!habitAt||!openedAt||app?.today!==day)return;
      const habit=roleEvents.habit(repo,role,habitAt,openedAt);
      if(habit&&app.habitCheckins===JSON.stringify(habit.state.records))
        return {current:()=>inWindow()&&habit.current(),dispatch:()=>inWindow()&&habit.dispatch()};
      return;
    }
    if(habitAt||openedAt)return;
    const stamp=repo.timedStamp(scene,role,day,zone,app?.invitationKind);
    if(stamp)return once(repo,role,scene,day,()=>inWindow()&&stamp===repo.timedStamp(scene,role,day,zone,app?.invitationKind));
  },
  daily(repo:ProfileRepository,proof:DailyProof,history:readonly {role:string;text:string}[]){
    if(!repo.dailyDispatch?.(proof,'ready'))return;
    const stamp=repo.dailyStamp(proof,history);
    if(!stamp)return;
    let sent=false;
    const current=()=>repo.dailyDispatch?.(proof,sent?'sent':'ready')&&(!sent||stamp===repo.dailyStamp(proof,history));
    return {current,dispatch(){
      if(sent||stamp!==repo.dailyStamp(proof,history)||!repo.dailyDispatch?.(proof,'send'))return false;
      sent=true;
      return true;
    }};
  },
  chat(repo:ConversationRepository,source:{role:string;id:string},turn:string,text:string,history:number|undefined,limit:number){
    const context=repo.chatContext(source,turn,text,history,limit);
    return {context,current:()=>repo.chatSourceCurrent(source,turn,text)&&(!context?.verify||context.verify())};
  },
  idle(repo:ProfileRepository,role:string){
    const state=repo.contactCandidate(role);
    if(!state)return;
    const current=()=>{
      const next=repo.contactCandidate(role,siblingReply(repo,role,'idle'));
      return next?.key===state.key&&next.fingerprint===state.fingerprint;
    };
    return {state,current};
  },
  sense(repo:ProfileRepository,role:string){
    const state=repo.senseCandidate(role);
    if(state)return {state,current:()=>repo.senseCandidate(role,siblingReply(repo,role,'sense'))?.key===state.key};
  },
  habit(repo:ProfileRepository,role:string,stamp:number,openedAt=0){
    const read=()=>repo.habitCandidate(role,stamp,Date.now(),openedAt);
    const state=read();
    if(!state)return;
    const event=once(repo,role,'habit-wake-up',stamp,()=>read()?.key===state.key);
    if(event)return {state,...event};
  }
};
