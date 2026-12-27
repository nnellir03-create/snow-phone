import {z} from 'zod';
import {createHash} from 'node:crypto';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {observation} from '../business/role-changes.ts';
import {roleEvents,type AppChange} from './agent-runtime.ts';
import {fail} from '../contracts.ts';
import {calendar,scheduleInfluence} from './daily-input.ts';
import {dailyKind} from './daily-tools.ts';
import {classify,consistentResult} from './app-tool-policy.ts';
import {dreamPlant} from './couple-reading-tools.ts';
import {musicWrite,reservations} from './account-package-tools.ts';
import {notePrivacyBoundary,spendsFunds} from './tool-selection.ts';

export type Care={started:number;slot:number;task:string};
export type ContactContext={owner:string;history:readonly {author:string;text:string}[]};
const log=z.array(z.object({at:z.number().int().min(0).max(8640000000000000),task:z.string()}));
const activeSlot=z.object({
  started:z.int().nonnegative(),slot:z.int().nonnegative(),careEpoch:z.int().nonnegative().optional(),
  done:z.union([z.string(),z.boolean()]).optional(),careSlots:z.record(z.string(),z.int()).optional()
});
const gardenSchema=z.object({
  active:z.object({species:z.string(),health:z.number(),care:z.number(),careLog:log.optional()}),
  careHistory:log.optional()
});
const dreamGarden=z.object({active:z.null().optional(),dream:z.object({active:dreamPlant,enabled:z.unknown().optional()})});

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
  const dream=dreamGarden.safeParse(space.payload.garden);
  if(dream.success){
    const {species,days}=dream.data.dream.active;
    const tasks=days.length===7?[]:[{task:'care',goal:1,completed:Number(days.some(row=>row.day===day))}];
    const status={status:'ok',data:{species,health:100,care:days.length,careGoal:7,source:'saved_state'}};
    // Use the shared daily goal as a signal only. A Dream Garden never
    // exposes a legacy care slot or starts a visit from a wake check.
    const pendingDreamCare=dream.data.dream.enabled===true&&dream.data.dream.active.started<=now&&tasks[0]?.completed===0;
    return {revision:space.revision,care:undefined,careUntil:undefined,pendingDreamCare,status,
      progress:{status:tasks.length?'ok':'empty',data:{tasks}}};
  }
  const parsed=gardenSchema.safeParse(space.payload.garden);
  if(!parsed.success)return;
  const {active,careHistory}=parsed.data;
  const status={status:'ok',data:{species:active.species,health:Math.min(100,Math.max(0,active.health)),
    care:Math.min(8,Math.max(0,active.care)),careGoal:8,source:'saved_state'}};
  if(!consistentResult('get_garden_status',{},status))return;
  const recent=(careHistory??active.careLog??[]).filter(entry=>entry.at<=now&&local(entry.at).schedule===day);
  const tasks=['water','sun','dust','prune'].filter((_,i)=>i!==gardenRandom(day)%4).map(task=>{
    const goal=1+gardenRandom(day+task)%2;
    return {task,goal,completed:Math.min(goal,recent.filter(entry=>entry.task===task).length)};
  });
  const plant=activeSlot.safeParse((space.payload.garden as {active:unknown}).active);
  let care:Care|undefined,careUntil:number|undefined;
  if(plant.success&&active.health>=20&&active.care<8){
    const {started,slot,careEpoch,careSlots,done}=plant.data;
    const start=(careEpoch??started)+slot*10800000;
    const task=['water','sun','dust'][gardenRandom(started+'/'+slot)%3]!;
    if(!done&&now>=start&&now<start+1200000&&careSlots?.[task]!==slot){
      care={started,slot,task};
      careUntil=start+1200000;
    }
  }
  return {revision:space.revision,care,careUntil,status,progress:{status:'ok',data:{tasks}}};
}

// Rebuild activities, goals and unfinished work from the current account generation.
// Never store a pending tool selection as a completed business action.
export function roleState(repo:ProfileRepository,role:string,zone:string,now:number,context?:ContactContext,chatScopes?:ReadonlySet<string>){
  if(!repo.outreachAccess||!Number.isSafeInteger(now))return;
  let local:ReturnType<typeof calendar>,day:string;
  try{local=calendar(zone);day=local(now).schedule;}catch{return;}
  const access=repo.outreachAccess(role,zone,now,day,chatScopes);
  if(!access)return;
  const stamp=JSON.stringify(access);
  const garden=access.garden?savedGarden(repo,role,local,day,now):undefined;
  if(garden&&garden.revision!==access.gardenRevision)return;
  const writable=!!chatScopes||context?.owner&&!context.history.some(m=>m.author==='user'&&notePrivacyBoundary(m.text));
  const mayAct=!!chatScopes||writable&&context?.history.at(-1)?.author==='user';
  const care=mayAct?garden?.care:undefined;
  const daily=writable&&(!chatScopes||chatScopes.has('character.schedule.read'))&&repo.accountDailyTargets?repo.accountDailyTargets(role,zone,now):undefined;
  // Receipt verification may run inside the save transaction. Compare revisions
  // directly instead of opening a nested transaction to read the garden again.
  const verify=(at=now,changed?:string)=>{
    const current=repo.outreachAccess(role,zone,at,day,chatScopes);
    // A validated receipt may advance its own source, never another app's snapshot.
    if(current&&changed==='calendar')current.calendar=access.calendar;
    if(current&&changed==='garden')current.gardenRevision=access.gardenRevision;
    if(current&&changed==='schedule')current.activity=access.activity;
    if(changed==='theme'){
      if(!current||current.settingsRevision!==access.settingsRevision+1)return fail(409,'tool_result_invalid');
      current.settingsRevision=access.settingsRevision;
    }
    if(at<now||chatScopes?.size!==0&&local(at).schedule!==day||care&&garden?.careUntil&&at>=garden.careUntil||
       JSON.stringify(current)!==stamp)fail(403,'app_tool_permission_denied');
  }
  return {day,access,activity:access.activity,garden,care,daily,notes:mayAct&&access.notes,verify};
}

// Waking needs only the granted source signals, never the activity text.
export function wakeSources(repo:ProfileRepository,role:string,zone:string,now:number){
  const state=roleState(repo,role,zone,now);
  if(state)return {schedule:scheduleInfluence(state.activity),
    gardenCare:!!(state.garden?.care||state.garden?.pendingDreamCare),calendar:!!state.access.calendar};
}

export const turnLocks=(name:string,action?:unknown)=>spendsFunds(name)?['gift']:reservations(name,action);
// Discovery must keep the list action visible after a music write. Execution
// checks the actual action against the same locks.
export const canOffer=(name:string,held:ReadonlySet<string>)=>!turnLocks(name,'list').some(lock=>held.has(lock));
export type PageAction={toolName:string;arguments:Record<string,unknown>;pageReceipt?:boolean};

// A private chat can only narrow the tools already bound to this role and page.
// Daily tasks keep their own dated claim and retry protocol.
export function chatTasks(repo:ProfileRepository,role:string,turn:string,zone:string|undefined,tools:readonly {name:string}[]){
  const names=new Set(tools.map(t=>t.name));
  const scopes=new Set<string>();
  for(const name of names){
    if(name==='get_character_schedule'||name==='read_character_diary'||dailyKind(name))scopes.add('character.schedule.read');
    if(name==='get_garden_status'||name==='get_garden_tasks'||turnLocks(name).includes('garden')||name==='couple_question')scopes.add('garden.read');
    if(name==='get_calendar_events'||name==='get_upcoming_events'||name==='create_calendar_event')scopes.add('calendar.read');
  }
  const ledger=repo.turnEffects(role,turn);
  const sent=ledger.sent();
  const read=()=>zone&&names.size?roleState(repo,role,zone,Date.now(),undefined,scopes):undefined;
  let state=read();
  let otherSettings:string|undefined;
  const verify=()=>state?.verify(Date.now());
  function available(name:string){
    if(sent.has(name)||sent.size&&!canOffer(name,sent))return false;
    const kind=dailyKind(name);
    if(kind&&state?.daily)return state.daily[kind].length>0;
    if(name==='tend_shared_plant'&&state?.access.garden)return !!state.care;
    return true;
  }
  function dispatch({toolName,arguments:args,pageReceipt}:PageAction){
    verify();
    const kind=dailyKind(toolName);
    if(!available(toolName)||kind&&state?.daily&&!state.daily[kind].includes(String(args.day))||
      toolName==='tend_shared_plant'&&state?.care&&state.care.task!==args.task)
      return fail(409,'tool_state_conflict');
    // A legacy daily request has its own dated claim. Inline text is already
    // a write when dispatched, even if the page never returns its daily receipt.
    if(kind&&args.text===undefined||toolName==='invite_star_trail'||musicWrite(toolName)&&toolName!=='song_like')return;
    const {risk,action}=classify(toolName,args);
    if(risk<3)return;
    if(toolName==='change_chat_theme'&&pageReceipt)otherSettings=repo.otherSettingsStamp();
    if(toolName==='use_x_forum'){
      if(!ledger.claim('forum:'+action,args.postId??args.authorId))return fail(409,'tool_write_limit');
      return;
    }
    const effect=turnLocks(toolName,action)[0]??toolName;
    if(!ledger.claim(effect))return fail(409,'tool_write_limit');
    sent.add(effect);
  }
  function receipt(name:string,value:Record<string,unknown>){
    const kind=dailyKind(name);
    if(value.status!==(kind?'saved':'ok'))return;
    let changed:string|undefined=kind;
    if(name==='create_calendar_event')changed='calendar';
    if(name==='change_chat_theme'&&state){
      // Only the bridge can arm a page receipt. Its committed result must
      // still refer to one revision and leave every other setting unchanged.
      if(!otherSettings||repo.otherSettingsStamp()!==otherSettings)return fail(409,'tool_result_invalid');
      changed='theme';
    }
    if(name==='couple_question'||turnLocks(name).includes('garden'))changed='garden';
    if(!changed)return;
    state?.verify(Date.now(),changed);
    const next=read();
    if(state&&!next||kind&&repo.accountDailyState(role,kind,String(value.day),{now:Date.now(),mcp:true})!=='saved')
      return fail(409,'tool_result_invalid');
    state=next;
  }
  function stamp(){
    if(!state)return;
    verify();
    // Process-local revocation counters still protect verify(). Across restarts,
    // compare the committed grant version and the actual business revisions.
    const access={...state.access,revision:state.access.revision[0]};
    return createHash('sha256').update(JSON.stringify([role,turn,zone,state.day,access,repo.workflowVersion(role),state.daily,
      state.care,[...names].filter(name=>!dailyKind(name)).sort()])).digest('hex');
  }
  // The request still checks that it has a shared reading position before
  // selecting a reading hint. The bound catalog can only narrow account grants.
  const changes=names.size?roleEvents.apps(tools,repo.roleChanges?.(role,turn),true):[];
  function observed(attemptId:string,selected:readonly AppChange[]){
    if(!attemptId||!changes.length||!selected.length)return;
    const live=repo.roleChanges(role,turn)?.filter(name=>changes.includes(name)&&selected.includes(name));
    if(live?.length)ledger.claim(observation(attemptId,live));
  }
  return {available,dispatch,receipt,verify,stamp,ledger,sent,changes,observed};
}
