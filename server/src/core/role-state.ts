import {roleState} from '../business/role-state.ts';
export {roleState,wakeSources,type ContactContext} from '../business/role-state.ts';
import {createHash} from 'node:crypto';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {observation} from '../business/role-changes.ts';
import {roleEvents,type AppChange} from './agent-runtime.ts';
import {fail} from '../contracts.ts';
import {dailyKind} from './daily-tools.ts';
import {classify} from './app-tool-policy.ts';
import {musicWrite,reservations} from './account-package-tools.ts';
import {spendsFunds} from './tool-selection.ts';

export const turnLocks=(name:string,action?:unknown)=>spendsFunds(name)?['gift']:reservations(name,action);
// Discovery must keep the list action visible after a music write. Execution
// checks the actual action against the same locks.
export const canOffer=(name:string,held:ReadonlySet<string>)=>!turnLocks(name,'list').some(lock=>held.has(lock));
export type PageAction={toolName:string;arguments:Record<string,unknown>;pageReceipt?:boolean};

// Keep the original per-target ledger key. Neither the post nor author ID
// leaves the exact argument check or appears in the stored operation name.
export function forumEffect(args:Record<string,unknown>){
  const target=args.postId??args.authorId;
  return 'forum:'+args.action+(target===undefined?'':':'+createHash('sha256').update(String(target)).digest('hex'));
}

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
    if(name==='tend_shared_plant')return false;
    return true;
  }
  function dispatch({toolName,arguments:args,pageReceipt}:PageAction){
    verify();
    const kind=dailyKind(toolName);
    if(!available(toolName)||kind&&state?.daily&&!state.daily[kind].includes(String(args.day)))
      return fail(409,'tool_state_conflict');
    // A legacy daily request has its own dated claim. Inline text is already
    // a write when dispatched, even if the page never returns its daily receipt.
    if(kind&&args.text===undefined||toolName==='invite_star_trail'||musicWrite(toolName)&&toolName!=='song_like')return;
    const {risk,action}=classify(toolName,args);
    if(risk<3)return;
    if(toolName==='change_chat_theme'&&pageReceipt)otherSettings=repo.otherSettingsStamp();
    if(toolName==='use_x_forum'){
      const effect=forumEffect(args);
      if(!ledger.claim(effect))return fail(409,'tool_write_limit');
      sent.add(effect);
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
      null,[...names].filter(name=>!dailyKind(name)).sort()])).digest('hex');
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
