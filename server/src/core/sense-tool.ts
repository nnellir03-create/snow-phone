import {z} from 'zod';
import {callModel} from '../b1/client.ts';
import {runToolTurns} from '../b1/tool-turns.ts';
import {privateSenseV1} from '../prompts.ts';
import {groups} from './sense-store.ts';
import type {SenseAccess} from './sense.ts';

export const query=z.strictObject({category:z.enum(groups),mode:z.enum(['latest','history','live']),
  endingHoursAgo:z.number().int().min(0).max(23).optional(),hours:z.number().int().min(1).max(24).optional()})
  .refine(q=>q.mode==='history'||!q.endingHoursAgo)
  .refine(q=>q.mode!=='live'||q.category==='body'||q.category==='location');

export const senseToolV1={
  name:'get_user_status',
  description:'Read authorized observations for the user in this conversation. Choose one category. Request a live reading only when a current heart rate or location matters.',
  inputSchema:{type:'object',additionalProperties:false,required:['category','mode'],properties:{
    category:{type:'string',enum:[...groups],description:'Select body for heart rate and related measurements, sleep for rest, activity for exercise, location for nearby places, or weather for local conditions.'},
    mode:{type:'string',enum:['latest','history','live'],description:'Read the latest known observations, review recent history, or ask the phone for a new heart rate or location reading.'},
    endingHoursAgo:{type:'integer',minimum:0,maximum:23,description:'For history, end the window this many hours ago. Each query returns up to twelve recent records and can never look beyond the last 24 hours.'},
    hours:{type:'integer',minimum:1,maximum:24,description:'Limit the lookback to this many hours. The default is 24 hours.'}
  }},
  validateArguments:(value:unknown)=>query.safeParse(value).success
};

export type SenseReader=NonNullable<ReturnType<SenseAccess['bind']>>;

// Reuse the same bounded tool loop on a visible, authorized proactive turn.
// No scheduled sensor job starts a model call.
export async function callOutreach(request:Parameters<typeof callModel>[0],reader?:SenseReader){
  if(!reader)return callModel(request);
  const messages=request.messages?.map(m=>m.role==='system'?{...m,content:m.content+privateSenseV1}:m);
  const result=await runToolTurns({...request,messages},[senseToolV1],async(calls,signal)=>{
    const responses=[];
    for(const call of calls)responses.push({callId:call.callId,value:await reader.read(call.arguments,signal)});
    return responses;
  },()=>{},{},()=>{reader.verify();return [senseToolV1.name]});
  reader.verify();
  return result;
}
