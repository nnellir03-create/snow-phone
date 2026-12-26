import {z} from 'zod';
import {callModel} from '../b1/client.ts';
import {abortable} from '../upstream.ts';
import {ModelTrace} from '../b1/round-trace.ts';
import {runToolTurns,type ToolCall} from '../b1/tool-turns.ts';
import {localTimeToolV1,type timeReader} from './time-tool.ts';
import {fail} from '../contracts.ts';
import type {pluginAgent} from './plugin-agent.ts';
import {privateSenseV1,packagePromptsV1,pluginPromptsV1} from '../prompts.ts';
import {AgentBudget} from './agent-resources.ts';
import {voiceInvitation,pendingCall,amberInvitation} from './app-mcp.ts';
import {groups} from './sense-store.ts';
import type {SenseAccess} from './sense.ts';

export const query=z.strictObject({category:z.enum(groups),mode:z.enum(['latest','history','live']),
  endingHoursAgo:z.number().int().min(0).max(23).optional(),hours:z.number().int().min(1).max(24).optional()})
  .refine(q=>q.mode==='history'||!q.endingHoursAgo)
  .refine(q=>q.mode!=='live'||q.category==='body'||q.category==='location');

export const senseToolV1={
  name:'get_user_status',
  description:'Read authorized observations for the user in this conversation. Choose one category. Request a live reading only when a current heart rate or location matters. Step counts are cumulative Xiaomi readings for the current day in mainland China. Do not add them together.',
  inputSchema:{type:'object',additionalProperties:false,required:['category','mode'],properties:{
    category:{type:'string',enum:[...groups],description:'Select body for heart rate and related measurements, sleep for rest, activity for exercise, location for nearby places, or weather for local conditions.'},
    mode:{type:'string',enum:['latest','history','live'],description:'Read the latest known observations, review recent history, or ask the phone for a new heart rate or location reading.'},
    endingHoursAgo:{type:'integer',minimum:0,maximum:23,description:'For history, end the window this many hours ago. Each query returns up to twelve recent records and can never look beyond the last 24 hours.'},
    hours:{type:'integer',minimum:1,maximum:24,description:'Limit the lookback to this many hours. The default is 24 hours.'}
  }},
  validateArguments:(value:unknown)=>query.safeParse(value).success
};

export type SenseReader=NonNullable<ReturnType<SenseAccess['bind']>>;
type Clock=ReturnType<typeof timeReader>;

// These reads have separate grants. Neither requires an unrelated browser app.
export function contextTools(reader?:SenseReader,clock?:Clock){
  const definitions=[...(reader?[senseToolV1]:[]),...(clock?[localTimeToolV1]:[])];
  const names=definitions.map(t=>t.name);
  return {
    definitions,names,
    verify(){reader?.verify();clock?.verify()},
    async read(call:ToolCall,signal:AbortSignal){
      if(clock&&call.name===localTimeToolV1.name)return clock.read();
      if(reader&&call.name===senseToolV1.name)return reader.read(call.arguments,signal);
      return fail(403,'app_tool_permission_denied');
    }
  };
}

// Reuse the same bounded tool loop on a visible, authorized proactive turn.
// No scheduled sensor job starts a model call.
type Outreach={plugins?:ReturnType<typeof pluginAgent>;voice?:()=>void;bar?:()=>void;apps?:{
  firstReads?:readonly string[];available?:(name:string)=>boolean;definitions:Parameters<typeof runToolTurns>[1];verify:(at?:number)=>void;read:(call:ToolCall)=>Record<string,unknown>
}};
export async function callOutreach(request:Parameters<typeof callModel>[0],reader?:SenseReader,clock?:Clock,outreach?:Outreach){
  const trace=new ModelTrace();
  try{return await runOutreach({...request,trace},reader,clock,outreach);}
  finally{request.meter?.trace(trace.rounds);}
}

async function runOutreach(request:Parameters<typeof callModel>[0],reader?:SenseReader,clock?:Clock,outreach?:Outreach){
  request.signal.throwIfAborted();
  if(!reader&&!clock&&!outreach)return abortable(callModel(request),request.signal);
  const tools=contextTools(reader,clock);
  const apps=outreach?.apps,plugins=outreach?.plugins;
  let voice=outreach?.voice,bar=outreach?.bar;
  const definitions=[...tools.definitions,...(apps?.definitions??[]),...(plugins?.definitions??[]),...(voice?[voiceInvitation]:[]),...(bar?[amberInvitation]:[])];
  const guidance=(reader?privateSenseV1:'')+(outreach?packagePromptsV1.wake:'')+(plugins?pluginPromptsV1.guidance:'');
  const messages=request.messages?.map(m=>m.role==='system'?{...m,content:m.content+guidance}:m);
  const verify=()=>{tools.verify();apps?.verify(Date.now());plugins?.verify();};
  const controller=new AbortController();
  const budget=outreach?AgentBudget.forOutreach(controller):undefined;
  const signal=budget?AbortSignal.any([controller.signal,request.signal]):request.signal;
  try{
    const result=await runToolTurns({...request,messages,signal,firstReads:apps?.firstReads,agentBudget:budget??request.agentBudget},definitions,async(calls,signal)=>{
      budget?.batch(calls);
      verify();
      if(plugins&&calls.some(c=>plugins.has(c.name)))return plugins.run(calls,signal,budget!);
      if(calls.some(c=>c.name===voiceInvitation.name||c.name===amberInvitation.name)){
        const voiceCall=calls[0].name===voiceInvitation.name;
        const invite=voiceCall?voice:bar;
        if(calls.length!==1||!invite)return fail(403,'app_tool_permission_denied');
        invite();
        voice=bar=undefined;
        const value=voiceCall?pendingCall():{status:'pending_delivery',instruction:packagePromptsV1.selected};
        budget?.result(value);
        return [{callId:calls[0].callId,value}];
      }
      const responses=[];
      for(const call of calls){
        const value=apps?.definitions.some(d=>d.name===call.name)?apps.read(call):await tools.read(call,signal);
        budget?.result(value);
        responses.push({callId:call.callId,value});
      }
      return responses;
    },()=>{},{},()=>{
      verify();
      if(plugins?.done())return [];
      return definitions.filter(t=>apps?.available?.(t.name)!==false&&(t.name!==voiceInvitation.name||voice)&&(t.name!==amberInvitation.name||bar)).map(t=>t.name);
    },outreach?new Set():undefined,(calls,results)=>{
      budget?.batch(calls);
      for(const result of results)budget?.result(result.value);
    });
    verify();
    return result;
  }finally{budget?.close();}
}
