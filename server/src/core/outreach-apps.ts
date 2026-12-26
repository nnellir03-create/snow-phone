import {z} from 'zod';
import type {runToolTurns,ToolCall} from '../b1/tool-turns.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {sessionBinding} from '../security.ts';
import {fail} from '../contracts.ts';
import {readRoleCalendar} from './app-tool-executor.ts';
import {issueContactNote} from './contact-receipt.ts';
import {dailyKind,dailyDefinitions,singleDailyTool} from './daily-tools.ts';
import {dailyToolPromptsV1,packagePromptsV1 as prompt} from '../prompts.ts';
import {appReadContract,consistentResult,proactiveNoteInput} from './app-tool-policy.ts';
import {roleState,type Care,type ContactContext} from './role-state.ts';

export type Delivery={note?:ReturnType<typeof issueContactNote>;care?:Care;daily?:{kind:'schedule'|'diary';day:string;text?:string}};
type OutreachApps={
  firstReads?:readonly string[];
  available?:(name:string)=>boolean;
  delivery?:(id:string,at?:number)=>Delivery|undefined;
  definitions:Parameters<typeof runToolTurns>[1];
  read:(call:ToolCall)=>Record<string,unknown>;
  verify:(at?:number)=>void;
};
const denied=()=>fail(403,'app_tool_permission_denied');
// Only successful read names survive across proactive turns. Never retain
// observations, arguments, credentials, grants, prompts or write capabilities.
type RecentRead={at:number;name:string};
const recent=new WeakMap<ProfileRepository,Map<string,RecentRead[]>>();
export function outreachApps(repo:ProfileRepository,role:string,zone:string,now:number,context?:ContactContext&{inlineGeneration?:boolean},session=context?.owner):OutreachApps{
  const empty={definitions:[],read:denied,verify(){}};
  const state=roleState(repo,role,zone,now,context);
  if(!state)return empty;
  const {day,access,activity,garden,care,daily,notes,verify}=state;
  const declarations=[
    ...(access.calendar?['get_calendar_events','get_upcoming_events']:[]),
    ...(access.activity&&access.activity.length<=240?['get_character_schedule']:[]),
    ...(garden?['get_garden_status','get_garden_tasks']:[])
  ].map(appReadContract);
  const definitions:OutreachApps['definitions'][number][]=[...declarations];
  function offer(name:string,description:string,input:z.ZodType){
    const {$schema,...inputSchema}=z.toJSONSchema(input,{io:'input'});
    definitions.push({name,description,inputSchema,validateArguments:args=>input.safeParse(args).success});
  }
  if(notes)offer('create_signed_note',prompt.wakeNote,proactiveNoteInput);
  if(care)offer('tend_shared_plant',prompt.wakeCare,z.strictObject({task:z.enum([care.task]).describe(prompt.careTask)}));
  if(daily)for(const tool of dailyDefinitions(daily,true)){
    const offered=context?.inlineGeneration===undefined?tool:singleDailyTool(tool,context.inlineGeneration);
    if(offered)definitions.push(offered);
  }
  if(!definitions.length)return empty;
  const scope=session&&JSON.stringify([sessionBinding(session),role]);
  const cache=recent.get(repo)??new Map<string,RecentRead[]>();
  const eligible=(items:RecentRead[])=>items.filter(({at,name})=>
    at<=now&&now-at<3600000&&declarations.some(d=>d.name===name));
  const firstReads=scope?eligible(cache.get(scope)??[]).map(item=>item.name):[];
  function remember(name:string){
    if(!scope)return;
    const items=cache.get(scope)??[];
    if(items.some(item=>item.at>now))return;
    cache.delete(scope);
    if(cache.size>=128)cache.delete(cache.keys().next().value!);
    cache.set(scope,[{at:now,name},...eligible(items).filter(item=>item.name!==name)].slice(0,3));
    recent.set(repo,cache);
  }
  const write=(name:string)=>name==='create_signed_note'||name==='tend_shared_plant'||!!dailyKind(name);
  let staged:ToolCall|undefined;
  const available=(name:string)=>!staged||!write(name);
  function delivery(id:string,at=now):Delivery|undefined{
    if(!staged||!context)return {};
    verify(at);
    const kind=dailyKind(staged.name);
    if(kind){
      const day=String(staged.arguments.day);
      if(!repo.accountDailyTargets(role,zone,Date.now())[kind].includes(day))return;
      return {daily:{kind,day,...context.inlineGeneration&&{text:String(staged.arguments.text)}}};
    }
    if(staged.name==='tend_shared_plant')return {care};
    const args=proactiveNoteInput.parse(staged.arguments);
    return {note:issueContactNote(repo,context.owner,role,id,args,()=>verify(Date.now()))};
  }
  function read(call:ToolCall){
    const {name,arguments:args}=call;
    verify();
    const contract=definitions.find(tool=>tool.name===name);
    if(!contract)return denied();
    if(!contract.validateArguments(args))return fail(400,'invalid_tool_arguments');
    if(write(name)){
      if(!available(name))return denied();
      const kind=dailyKind(name);
      if(kind&&!repo.accountDailyTargets(role,zone,Date.now())[kind].includes(String(args.day)))return {status:'unavailable'};
      staged=structuredClone(call);
      return {status:'pending_delivery',instruction:kind?dailyToolPromptsV1.pending:prompt.wakePending};
    }
    let value:Record<string,unknown>;
    if(name==='get_calendar_events')value=readRoleCalendar(repo,role,args);
    else if(name==='get_upcoming_events'){
      const endDate=new Date(Date.parse(day)+(Number(args.days??7)-1)*86400000).toISOString().slice(0,10);
      value=readRoleCalendar(repo,role,{startDate:day,endDate,limit:args.limit??3});
    }else if(name==='get_character_schedule')value={status:'ok',data:{activity}};
    else if(name==='get_garden_status'&&garden)value=garden.status;
    else if(name==='get_garden_tasks'&&garden)value=garden.progress;
    else return denied();
    if(!consistentResult(name,args,value,day))return fail(400,'invalid_tool_result_schema');
    verify();
    remember(name);
    return structuredClone(value);
  }
  return {definitions,read,verify,delivery,available,firstReads};
}
