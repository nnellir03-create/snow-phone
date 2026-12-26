import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConversationRepository} from '../business/conversation-repository.ts';
import {AgentGate,type AgentLimits} from './agent-resources.ts';
import type {DailyProof} from './account-daily.ts';
import {calendar} from './daily-input.ts';
import type {Control,WakeHost} from '../business/wake-repository.ts';
import type {WakeEvents} from '../business/wake-events.ts';

const changeTools={calendar:'get_upcoming_events',garden:'get_garden_status',reading:'leave_reading_bubble'};
export type AppChange=keyof typeof changeTools;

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
  timed(repo:ProfileRepository,scene:'desktop-note-plan'|'together-invite-generate',
    {role,day,zone}:{role:string;day:string;zone:string},kind?:string){
    const date=calendar(zone,repo.accountClock),now=Date.now();
    if(date(now).schedule!==day||scene==='together-invite-generate'&&
      Number(new Intl.DateTimeFormat('en',{timeZone:zone,hourCycle:'h23',hour:'2-digit'}).format(now))<17)return;
    const stamp=repo.timedStamp(scene,role,day,kind);
    if(stamp)return {current:()=>date(Date.now()).schedule===day&&stamp===repo.timedStamp(scene,role,day,kind)};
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
      const next=repo.contactCandidate(role);
      return next?.key===state.key&&next.fingerprint===state.fingerprint;
    };
    return {state,current};
  },
  sense(repo:ProfileRepository,role:string){
    const state=repo.senseCandidate(role);
    if(state)return {state,current:()=>repo.senseCandidate(role)?.key===state.key};
  },
  habit(repo:ProfileRepository,role:string,stamp:number){
    const state=repo.habitCandidate(role,stamp);
    if(state)return {state,current:()=>repo.habitCandidate(role,stamp)?.key===state.key};
  }
};
