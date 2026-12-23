import {z} from 'zod';
import type {runToolTurns,ToolCall} from '../b1/tool-turns.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {sessionBinding} from '../security.ts';
import {fail} from '../contracts.ts';
import {readRoleCalendar} from './app-tool-executor.ts';
import {issueContactNote} from './contact-receipt.ts';
import {dailyKind,dailyDefinitions} from './daily-tools.ts';
import {dailyToolPromptsV1,packagePromptsV1 as prompt} from '../prompts.ts';
import {notePrivacyBoundary} from './tool-selection.ts';
import {appReadContract,consistentResult,proactiveNoteInput} from './app-tool-policy.ts';
import {calendar} from './daily-input.ts';

type Care={started:number;slot:number;task:string};
type ContactContext={owner:string;history:readonly {author:string;text:string}[]};
export type Delivery={note?:ReturnType<typeof issueContactNote>;care?:Care;daily?:{kind:'schedule'|'diary';day:string}};
type OutreachApps={
  firstReads?:readonly string[];
  available?:(name:string)=>boolean;
  delivery?:(id:string)=>Delivery;
  definitions:Parameters<typeof runToolTurns>[1];
  read:(call:ToolCall)=>Record<string,unknown>;
  verify:()=>void;
};
const denied=()=>fail(403,'app_tool_permission_denied');
const log=z.array(z.object({at:z.number().int().min(0).max(8640000000000000),task:z.string()}));
const activeSlot=z.object({
  started:z.int().nonnegative(),slot:z.int().nonnegative(),careEpoch:z.int().nonnegative().optional(),
  done:z.union([z.string(),z.boolean()]).optional(),careSlots:z.record(z.string(),z.int()).optional()
});
const gardenSchema=z.object({
  active:z.object({species:z.string(),health:z.number(),care:z.number(),careLog:log.optional()}),
  careHistory:log.optional()
});

// Same daily task order and selection as the browser, using only saved care
// records. Reading a plant never advances growth or schedules a care action.
function gardenRandom(key:string){
  let hash=2166136261;
  for(const letter of key)hash=Math.imul(hash^letter.charCodeAt(0),16777619);
  return hash>>>0;
}
function savedGarden(repo:ProfileRepository,role:string,local:ReturnType<typeof calendar>,day:string,now:number){
  const space=repo.social.read(role,'garden').couples?.find(row=>row.role===role&&row.id===role);
  if(!space?.payload.acceptedAt)return;
  const parsed=gardenSchema.safeParse(space.payload.garden);
  if(!parsed.success)return;
  const {active,careHistory}=parsed.data;
  const status={status:'ok',data:{species:active.species,health:Math.min(100,Math.max(0,active.health)),
    care:Math.min(8,Math.max(0,active.care)),careGoal:8,source:'saved_state'}};
  if(!consistentResult('get_garden_status',{},status))return;
  const recent=(careHistory??active.careLog??[]).filter(entry=>local(entry.at).schedule===day);
  const tasks=['water','sun','dust','prune'].filter((_,i)=>i!==gardenRandom(day)%4).map(task=>{
    const goal=1+gardenRandom(day+task)%2;
    return {task,goal,completed:Math.min(goal,recent.filter(entry=>entry.task===task).length)};
  });
  const plant=activeSlot.safeParse((space.payload.garden as {active:unknown}).active);
  let care:Care|undefined;
  if(plant.success&&active.health>=20&&active.care<8){
    const {started,slot,careEpoch,careSlots,done}=plant.data;
    const start=(careEpoch??started)+slot*10800000;
    const task=['water','sun','dust'][gardenRandom(started+'/'+slot)%3]!;
    if(!done&&now>=start&&now<start+1200000&&careSlots?.[task]!==slot)care={started,slot,task};
  }
  return {revision:space.revision,care,status,progress:{status:'ok',data:{tasks}}};
}

// Only successful read names survive across proactive turns. Never retain
// observations, arguments, credentials, grants, prompts or write capabilities.
type RecentRead={at:number;name:string};
const recent=new WeakMap<ProfileRepository,Map<string,RecentRead[]>>();
export function outreachApps(repo:ProfileRepository,role:string,zone:string,now:number,context?:ContactContext,session=context?.owner):OutreachApps{
  const empty={definitions:[],read:denied,verify(){}};
  if(!repo.outreachAccess||!Number.isSafeInteger(now))return empty;
  let local:ReturnType<typeof calendar>,day:string;
  try{local=calendar(zone);day=local(now).schedule;}catch{return empty;}
  const snapshot=()=>repo.outreachAccess(role,zone,now,day);
  const access=snapshot();
  if(!access)return empty;
  // Verify only revisions in a save transaction. The full garden reader
  // opens its own read transaction and is needed just once, during discovery.
  const stamp=JSON.stringify(access),activity=access.activity;
  const garden=access.garden?savedGarden(repo,role,local,day,now):undefined;
  if(garden&&garden.revision!==access.gardenRevision)return empty;
  const declarations=[
    ...(access.calendar?['get_calendar_events','get_upcoming_events']:[]),
    ...(access.activity&&access.activity.length<=240?['get_character_schedule']:[]),
    ...(garden?['get_garden_status','get_garden_tasks']:[])
  ].map(appReadContract);
  const definitions:OutreachApps['definitions'][number][]=[...declarations];
  const mayAct=context?.owner&&context.history.at(-1)?.author==='user'&&
    !context.history.some(m=>m.author==='user'&&notePrivacyBoundary(m.text));
  const care=mayAct?garden?.care:undefined;
  function offer(name:string,description:string,input:z.ZodType){
    const {$schema,...inputSchema}=z.toJSONSchema(input,{io:'input'});
    definitions.push({name,description,inputSchema,validateArguments:args=>input.safeParse(args).success});
  }
  if(mayAct&&access.notes)offer('create_signed_note',prompt.wakeNote,proactiveNoteInput);
  if(care)offer('tend_shared_plant',prompt.wakeCare,z.strictObject({task:z.enum([care.task]).describe(prompt.careTask)}));
  if(context?.owner&&repo.accountDailyTargets&&!context.history.some(m=>m.author==='user'&&notePrivacyBoundary(m.text)))
    definitions.push(...dailyDefinitions(repo.accountDailyTargets(role,zone,now),true));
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
  function delivery(id:string):Delivery{
    if(!staged||!context)return {};
    verify();
    const kind=dailyKind(staged.name);
    if(kind){
      const day=String(staged.arguments.day);
      if(!repo.accountDailyTargets(role,zone,Date.now())[kind].includes(day))return {};
      return {daily:{kind,day}};
    }
    if(staged.name==='tend_shared_plant')return {care};
    const args=proactiveNoteInput.parse(staged.arguments);
    return {note:issueContactNote(repo,context.owner,role,id,args,verify)};
  }
  function verify(){
    if(JSON.stringify(snapshot())!==stamp)denied();
  }
  function read(call:ToolCall){
    const {name,arguments:args}=call;
    verify();
    const contract=definitions.find(tool=>tool.name===name);
    if(!contract)return denied();
    if(!contract.validateArguments(args))return fail(400,'invalid_tool_arguments');
    if(write(name)){
      if(!available(name))return denied();
      staged=structuredClone(call);
      return {status:'pending_delivery',instruction:dailyKind(name)?dailyToolPromptsV1.pending:prompt.wakePending};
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
