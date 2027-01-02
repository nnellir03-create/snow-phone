import {z} from 'zod';
import type {ProfileRepository} from './profile-repository.ts';
import {fail} from '../contracts.ts';
import {calendar,scheduleInfluence} from './daily-input.ts';
import {dreamPlant} from './garden.ts';
import {notePrivacyBoundary} from '../policy/privacy.ts';

export type ContactContext={owner:string;history:readonly {author:string;text:string}[]};
const dreamGarden=z.object({dream:z.object({active:dreamPlant,enabled:z.unknown().optional()})});

function savedGarden(repo:ProfileRepository,role:string,day:string,now:number){
  const space=repo.social.read(role,'garden').couples?.find(row=>row.role===role&&row.id===role);
  if(!space?.payload.acceptedAt)return;
  const dream=dreamGarden.safeParse(space.payload.garden);
  if(dream.success){
    const {species,days:records}=dream.data.dream.active;
    const days=records.filter(row=>(row.user?.at??Infinity)<=now||(row.char?.at??Infinity)<=now);
    const tasks=days.length===7?[]:[{task:'care',goal:1,completed:Number(days.some(row=>row.day===day))}];
    const status={status:'ok',data:{species,health:100,care:days.length,careGoal:7,source:'saved_state'}};
    // Use the shared daily goal as a signal only. A Dream Garden never
    // exposes a legacy care slot or starts a visit from a wake check.
    const pendingDreamCare=dream.data.dream.enabled===true&&dream.data.dream.active.started<=now&&tasks[0]?.completed===0;
    return {revision:space.revision,pendingDreamCare,status,
      progress:{status:tasks.length?'ok':'empty',data:{tasks}}};
  }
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
  const garden=access.garden?savedGarden(repo,role,day,now):undefined;
  if(garden&&garden.revision!==access.gardenRevision)return;
  const writable=!!chatScopes||context?.owner&&!context.history.some(m=>m.author==='user'&&notePrivacyBoundary(m.text));
  const mayAct=!!chatScopes||writable&&context?.history.at(-1)?.author==='user';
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
    if(at<now||chatScopes?.size!==0&&local(at).schedule!==day||
       JSON.stringify(current)!==stamp)fail(403,'app_tool_permission_denied');
  }
  return {day,access,activity:access.activity,garden,daily,notes:mayAct&&access.notes,verify};
}

// Waking needs only the granted source signals, never the activity text.
export function wakeSources(repo:ProfileRepository,role:string,zone:string,now:number){
  const state=roleState(repo,role,zone,now);
  if(state)return {schedule:scheduleInfluence(state.activity),
    gardenCare:!!state.garden?.pendingDreamCare,calendar:!!state.access.calendar};
}
