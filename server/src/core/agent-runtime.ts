import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConversationRepository} from '../business/conversation-repository.ts';
import {AgentGate,type AgentLimits} from './agent-resources.ts';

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
