import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {Transport} from '../upstream.ts';
import {repeatedNote} from '../business/note-window.ts';
import {independentNoteV1} from '../prompts.ts';
import {accountAgents,contactText,skipContact} from './agent-runtime.ts';
import {localClock} from './daily-input.ts';
import {independentGarden} from './dream-garden.ts';
import {decideOutreach} from './sense-tool.ts';
import {boardPrivacyBoundary} from '../policy/privacy.ts';
import {wakeService} from './wake-service.ts';

const kinds=['desktop-note-evaluate','garden-note-evaluate'] as const;
export const noteRequest=z.strictObject({role:z.string().min(1).max(256),day:z.iso.date(),
  kind:z.enum(kinds),zone:z.string().max(80).optional()});
type Task=z.infer<typeof noteRequest>;
type Host={repo:ProfileRepository;models:ConfigRepository;transport:Transport};
const channel=(kind:Task['kind'])=>kind==='desktop-note-evaluate'?'desktop':'garden';

function source(repo:ProfileRepository,role:string,kind:'desktop'|'garden',zone:string,now:number){
  const visitor=repo.gardenVisitor(role,true);
  if(!visitor?.allowed||visitor.history.some(boardPrivacyBoundary))return;
  const window=repo.life.noteWindow(role,kind,zone,now);
  if(!window.available)return;
  const garden=kind==='garden'?independentGarden(repo,role,zone,now):undefined;
  if(kind==='garden'&&!garden)return;
  const access=repo.outreachAccess(role,zone,now,localClock(zone)(now).day);
  const currentActivity=access?.activity&&access.activity.length<=240?access.activity:undefined;
  const stamp=JSON.stringify([visitor.selection,visitor.revision,visitor.messages,garden?.stamp,window.recent,
    currentActivity,access?.revision,access?.settingsRevision]);
  return {stamp,currentActivity,garden:garden?.context,character:garden?.character??visitor.character,recent:window.recent,save(text:string){
    if(garden)return garden.save(text);
    repo.life.mutate(randomUUID(),[{domain:'desktop-note',action:'save',role,id:randomUUID(),expectedRevision:0,
      payload:{roleId:role,author:visitor.author,source:'independent-note',text,createdAt:Date.now()}}]);
    return true;
  }};
}

export function dueNotes(repo:ProfileRepository,role:string,now:number):Task[]{
  const wake=wakeService(repo);
  if(!wake?.enabled(role))return [];
  const zone=wake.noteZone(),tasks:Task[]=[];
  for(const kind of kinds){
    const name=channel(kind);
    if(wake.noteReady(role,name,now)&&source(repo,role,name,zone,now))
      tasks.push({kind,role,day:localClock(zone)(now).day});
  }
  return tasks;
}

export async function evaluateNote({repo,models,transport}:Host,task:Task,signal:AbortSignal,
  active:(sent:boolean)=>boolean){
  const {role,day}=task,kind=channel(task.kind),wake=wakeService(repo);
  if(!wake||signal.aborted||!active(false))return;
  await accountAgents(repo).duringContact(role,async stop=>{
    const zone=wake.noteZone(),clock=localClock(zone),now=Date.now(),at=clock(now);
    const grant=wake.noteGrant(role),wakeBudget=wake.budget(role);
    if(day!==at.day||!grant||!wakeBudget||!wake.noteReady(role,kind,now))return;
    const initial=source(repo,role,kind,zone,now);
    if(!initial||!models.read().activeId)return;
    const request=JSON.stringify({character:initial.character,localDate:day,localTime:[at.hour,at.minute%60].map(n=>String(n).padStart(2,'0')).join(':'),
      currentActivity:initial.currentActivity,garden:initial.garden,recentNotes:initial.recent});
    if(Buffer.byteLength(request)>24000)return;
    const abort=AbortSignal.any([signal,stop]);
    let sent=false;
    const defer=wake.startNote(role,kind,now);
    if(!defer)return;
    const snap=models.snapshot();
    const current=()=>!abort.aborted&&active(sent)&&grant()&&wake.noteZone()===zone&&clock(Date.now()).day===day&&
      models.read().revision===snap.revision&&source(repo,role,kind,zone,Date.now())?.stamp===initial.stamp;
    const meter=models.bill?.task(task.kind,snap,{id:randomUUID(),role,source:'automatic'});
    const raw=await decideOutreach({snap,transport,meter,request,system:independentNoteV1(kind),
      wakeBudget,signal:abort,current,sent(){sent=true;}});
    if(!current()){meter?.result('discarded');return;}
    let parsed:unknown;
    try{parsed=JSON.parse(raw);}catch{meter?.result('invalid');return;}
    const later=skipContact.extend({afterMinutes:z.int().min(120).max(1440).optional()}).safeParse(parsed);
    if(later.success){
      if(later.data.afterMinutes)defer(later.data.afterMinutes);
      meter?.result('skipped');return;
    }
    const result=z.strictObject({decision:z.literal('send'),text:contactText(kind==='garden'?199:120)}).safeParse(parsed);
    if(!result.success){meter?.result('invalid');return;}
    if(repeatedNote(result.data.text,initial.recent)){meter?.result('skipped');return;}
    try{const saved=initial.save(result.data.text);meter?.result(saved?'saved':'discarded');}
    catch(error){meter?.result('save_failed');throw error;}
  },kind);
}
