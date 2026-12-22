import {z} from 'zod';
import {fail} from '../contracts.ts';
import {amberPrivateV1} from '../prompts.ts';

export const amberRequest=z.strictObject({
  role:z.string().min(1).max(512),
  turnSource:z.string().min(1).max(512).optional(),
  chatSession:z.uuid().optional(),
  eventId:z.string().min(1).max(128).optional()
});

export interface AmberSnapshot {
  context:unknown;
  canInvite:boolean;
  history?:{role:'user'|'assistant';text:string}[];
  event?:'drink'|'game'|'invite'|'say';
  current():boolean;
  invite():unknown;
  settle(choice:'drink'|'decline'|'accept'|'react',bubbles?:string[]):unknown;
}

export interface AmberModel {
  gameSnapshot?(role:string,sessionId:string,eventId:string,turnId:string,text:string):AmberSnapshot|undefined;
  snapshot(role:string,turnId:string,source:'private'|'proactive',eventId?:string,turnSource?:string,text?:string):AmberSnapshot|undefined;
}

export function amberGuidance(state:AmberSnapshot,canOffer:boolean){
  return amberPrivateV1.shared+(state.event?amberPrivateV1[state.event]:canOffer?amberPrivateV1.offer:'');
}

// The provider can select only a decision. The server owns all IDs, scores and card data.
export function commitAmber(state:AmberSnapshot,choice:unknown,canOffer:boolean,bubbles?:string[]){
  if(!state.current())return fail(403,'app_tool_permission_denied');
  if(!state.event)return canOffer&&state.canInvite&&choice==='invite'?state.invite():undefined;
  if(state.event==='say'&&bubbles?.length)return state.settle('react',bubbles);
  if(state.event==='drink'&&(choice==='drink'||choice==='decline'))return state.settle(choice,bubbles);
  if(state.event==='invite'&&(choice==='accept'||choice==='decline'))return state.settle(choice,bubbles);
  if(state.event==='game'&&choice==='react')return state.settle(choice,bubbles);
  return fail(502,'invalid_structured_output');
}
