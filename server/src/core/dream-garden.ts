import {repeatedNote} from '../business/note-window.ts';
import {canonicalDigest} from '../business/operation.ts';
import {randomInt,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {DirectFailure} from '../b1/client.ts';
import {fail,ServiceError} from '../contracts.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {Transport} from '../upstream.ts';
import {dreamGardenV3} from '../prompts.ts';
import {activityAuthorization,activityContext} from './activity-context.ts';
import {accountAgents,roleEvents,sendContact} from './agent-runtime.ts';
import {AgentBudget} from './agent-resources.ts';
import {calendar} from './daily-input.ts';
import {dreamPlant,dreamSpecies,seedNames} from './couple-reading-tools.ts';
import {decideOutreach} from './sense-tool.ts';
import {notePrivacyBoundary} from '../policy/privacy.ts';

const ask=z.strictObject({role:z.string().min(1).max(128),page:z.uuid(),zone:z.string().min(1).max(80),
  head:z.strictObject({generation:z.uuid(),sequence:z.int().nonnegative(),digest:z.string().length(64)}).optional()});
const eligibleGarden=z.object({
  dream:z.object({
    enabled:z.literal(true),active:dreamPlant.optional(),
    beds:z.array(z.object({species:dreamSpecies})).optional(),
    found:z.array(dreamSpecies).max(dreamSpecies.options.length).optional(),
    gift:dreamSpecies.optional(),seedDay:z.iso.date().optional(),
    invite:z.object({at:z.int(),note:z.string().optional()}).optional(),inviteDay:z.iso.date().optional()
  })
});
type Garden=z.infer<typeof eligibleGarden>['dream'];
const tasks=['water','sun','dust'] as const;
const descriptions={
  water:'Water the plant',sun:'Let the plant bathe in moonlight',dust:'Gently dust the leaves',
  note:'Leave a personal note',touch:'Touch a drifting jellyfish',
  invite:'Invite your partner to tap a glowing jellyfish together'
};

// The tool has no model-selected arguments. Only the short text comes from the model.
export function planGardenVisit(garden:Garden,day:string,draw:(limit:number)=>number=randomInt){
  const {active,gift,seedDay,invite,inviteDay}=garden;
  const today=active?.days.find(row=>row.day===day);
  const choices=['note','touch'];
  if(active&&!today?.char&&(active.days.length<7||today))choices.push('care');
  const locked=dreamSpecies.options.slice(3).filter(id=>!garden.found?.includes(id)).slice(garden.beds?.length??0);
  if(!gift&&seedDay!==day&&locked.length&&draw(5)===0)choices.push('seed');
  if(!invite&&inviteDay!==day)choices.push('invite');
  const count=1+draw(Math.min(3,choices.length));
  const actions=Array.from({length:count},()=>choices.splice(draw(choices.length),1)[0]!);
  return {actions,started:active?.started??null,
    ...(actions.includes('care')&&{task:tasks[draw(tasks.length)]!}),
    ...(actions.includes('seed')&&{seed:locked[draw(locked.length)]!})};
}

function letter(plan:ReturnType<typeof planGardenVisit>){
  const foundSeed=plan.seed&&seedNames[plan.seed];
  const focus=plan.actions.includes('invite')?'invitation':foundSeed?'seed':plan.task?'care':
    plan.actions.includes('touch')?'touch':'note';
  const actions=plan.actions.map(action=>action==='seed'?'Found a '+foundSeed+' seed for my partner':
    descriptions[(action==='care'?plan.task:action) as keyof typeof descriptions]);
  return {actions,focus,foundSeed,system:dreamGardenV3(focus,foundSeed)};
}

// Discard contradictions. Never patch words into a character's note or request another generation.
function matchesLetter(text:string,{focus,foundSeed}:ReturnType<typeof letter>){
  if(text.length>=200||/[\u2028\u2029]|\b(?:visit_dream_garden|manage_shared_garden|tend_shared_plant)\b/iu.test(text))return false;
  const jellyfish=/\bjellyfish\b/i.test(text);
  const together=/\b(?:together|with me|shall we|let['’]s|join me)\b/i.test(text);
  if(focus==='invitation')return jellyfish&&together&&/\btap\b/i.test(text)&&!/\bseeds?\b/i.test(text);
  if(jellyfish&&together)return false;
  if(focus==='seed')return text.toLowerCase().includes(foundSeed!.toLowerCase()+' seed');
  if(/\bseeds?\b/i.test(text))return false;
  return !/\b(?:gift|bouquet)\b|\b(?:leave|left|bring|brought|give|gave|pick|picked)\b[^.!?]{0,45}\b(?:roses?|flowers?|blooms?)\b/i.test(text);
}

function permission(repo:ProfileRepository,role:string){
  const access=repo.gardenAccess(role);
  if(!access?.gardenRevision)return;
  const visitor=repo.gardenVisitor(role);
  if(!visitor||visitor.history.some(notePrivacyBoundary))return;
  const {selection,character}=visitor;
  const stamp=JSON.stringify([selection,access.revision,access.gardenRevision]);
  return {stamp,revision:access.gardenRevision,character,history:visitor.query?visitor.history:[],query:visitor.query};
}

export function independentGarden(repo:ProfileRepository,role:string,zone:string,now:number){
  const access=permission(repo,role);
  if(!access||!repo.life.noteWindow(role,'garden',zone,now).available)return;
  const space=repo.social.read(role,'garden').couples?.find(row=>row.role===role&&row.id===role);
  const parsed=eligibleGarden.safeParse(space?.payload.garden);
  if(!space?.payload.acceptedAt||space.revision!==access.revision||!parsed.success)return;
  const date=calendar(zone),day=date(now).schedule;
  const {active,gift,beds,invite}=parsed.data.dream;
  const today=active?.days.find(item=>item.day===day);
  const context={plant:active?seedNames[active.species]:null,growthDays:active?.days.length??0,
    plantedBeds:beds?.length??0,seedAwaitingPickup:gift?seedNames[gift]:undefined,
    characterCareToday:today?.char?.task,userCareToday:today?.user?.task,pendingJellyfishInvitation:!!invite};
  const stamp=canonicalDigest([access.stamp,access.history,day]);
  return {character:access.character,context,stamp,save(text:string){
    const note=sendContact.safeParse({decision:'send',text});
    if(!note.success||note.data.text.length>=200)return false;
    return repo.transaction(()=>{
      const at=Date.now(),latest=permission(repo,role);
      if(!latest||canonicalDigest([latest.stamp,latest.history,date(at).schedule])!==stamp)return false;
      const window=repo.life.noteWindow(role,'garden',zone,at);
      if(!window.available||repeatedNote(note.data.text,window.recent))return false;
      const id=randomUUID();
      const garden=visitValue(space.payload,{id,at,day,actions:['note'],note:note.data.text}).garden;
      repo.social.saveRecord(id,{domain:'couple',role,id:role,expectedRevision:space.revision,value:{garden}});
      return true;
    });
  }};
}

const tool='visit_dream_garden';
// Bind a receipt to the complete resulting couple record, including unknown archive fields.
function visitValue(space:Record<string,unknown>,receipt:{id:string;at:number;day:string;task?:string;seed?:string;actions?:string[];note?:string}){
  const {id,at,day,task,seed,actions,note}=receipt;
  const value=structuredClone(space);
  const garden=value.garden as Record<string,unknown>;
  const dream=garden.dream as Record<string,unknown>;
  const plant=dream.active as Record<string,unknown>|undefined;
  if(task&&plant){
    const days=plant.days as Array<{day:string;char?:{task:string;at:number}}>;
    const today=days.find(row=>row.day===day);
    if(today)today.char={task,at};
    else days.push({day,char:{task,at}});
    garden.cared={...(garden.cared as object),[task]:true};
  }
  dream.lastVisit=id;
  if(actions){
    if(actions.includes('seed'))Object.assign(dream,{gift:seed,seedDay:day});
    if(actions.includes('invite'))Object.assign(dream,{invite:{at,...note&&{note}},inviteDay:day});
    if(actions.includes('touch'))dream.touchedAt=at;
    if(note){
      const entry={at,note,actions,task,seed};
      dream.recent=[entry,...Array.isArray(dream.recent)?dream.recent:[]].slice(0,12);
      if(plant)plant.notes=[...Array.isArray(plant.notes)?plant.notes:[],entry].slice(-12);
    }
  }
  return value;
}
function expectedWrite(...args:Parameters<typeof visitValue>){
  return canonicalDigest(visitValue(...args));
}
// One short-lived admission per delivered HTML document, scoped to this account host.
// Consume before any asynchronous work so double delivery and failed calls cannot retry.
export function gardenVisits(repo:ProfileRepository,models:ConfigRepository,transport:Transport,
    draw:(limit:number)=>number=randomInt){
  const pages=new Map<string,number>();
  // Completed requests release their HTTP signal. Keep only the facts needed
  // to recheck a single page write, never the model key or the request.
  const pending=new Map<string,{session:string;role:string;stamp:string;silentVisit?:boolean;query?:string;memory?:string;revision?:number;zone:string;day:string;until:number;expected:string}>();
  function consume(id:string,session:string,role:string,value?:unknown,explain=false){
    const denied=(code:string)=>explain?fail(409,code):false;
    const entry=pending.get(id);
    if(!entry||entry.session!==session||role!==entry.role)return denied('tool_result_invalid');
    pending.delete(id);
    const now=Date.now();
    if(now>=entry.until||calendar(entry.zone)(now).schedule!==entry.day)return denied('garden_visit_expired');
    if(!value||canonicalDigest(value)!==entry.expected)return denied('garden_target_changed');
    const valid=entry.silentVisit?permission(repo,role)?.stamp===entry.stamp:
      entry.revision===undefined?JSON.stringify(repo.gardenAccess(role))===entry.stamp:
      models.read().revision===entry.revision&&permission(repo,role)?.stamp===entry.stamp&&
      (!entry.query||repo.gardenVisitor(role)?.query===entry.query&&
        !!entry.memory&&activityAuthorization(repo,role)===entry.memory);
    return valid||denied('garden_permission_changed');
  }
  function consumeWrite(id:string,session:string,role:string,value:unknown){
    return consume(id,session,role,value,true);
  }
  // Daily care is a local, role-authorized action. No model or wake session is needed.
  function care(body:unknown,session:string){
    const {role,zone,head}=ask.omit({page:true}).parse(body);
    const latest=repo.pageHead(),access=repo.gardenAccess(role);
    if(!access||!head||!latest||latest.generation!==head.generation||latest.sequence!==head.sequence||latest.digest!==head.digest)return {};
    const at=Date.now();
    let day:string;
    try{day=calendar(zone)(at).schedule;}catch{return {};}
    const space=repo.social.read(role,'garden').couples?.find(row=>row.role===role&&row.id===role);
    const parsed=z.object({dream:z.object({active:dreamPlant})}).safeParse(space?.payload.garden);
    if(!parsed.success||space?.revision!==access.gardenRevision)return {};
    const plant=parsed.data.dream.active,today=plant.days.find(row=>row.day===day);
    if(plant.started>at||today?.char||!today&&plant.days.length>=7)return {};
    const id=randomUUID();
    while(pending.size>=128)pending.delete(pending.keys().next().value!);
    const receipt={id,role,at,day,started:plant.started,task:tasks[draw(tasks.length)]!};
    pending.set(id,{session,role,zone,day,stamp:JSON.stringify(access),until:at+40000,expected:expectedWrite(space.payload,receipt)});
    return receipt;
  }
  function issue(){
    const id=randomUUID();
    while(pages.size>=128)pages.delete(pages.keys().next().value!);
    pages.set(id,Date.now()+5*60000);
    return id;
  }
  async function visit(body:unknown,valid:()=>boolean,signal:AbortSignal,session?:string){
    const {role,page,zone,head}=ask.parse(body);
    const expires=pages.get(page);
    if(!expires)return {};
    pages.delete(page);
    const at=Date.now();
    if(at>expires||signal.aborted||!valid())return {};
    if(session){
      const latest=repo.pageHead();
      if(!head||!latest||latest.generation!==head.generation||latest.sequence!==head.sequence||latest.digest!==head.digest)return {};
    }
    const agents=accountAgents(repo);
    return await agents.duringContact(role,async superseded=>{
      let day:string;
      try{day=calendar(zone)(at).schedule;}catch{return {};}
      const access=permission(repo,role);
      if(!access)return {};
      const space=repo.social.read(role,'garden').couples?.find(row=>row.role===role&&row.id===role);
      if(!space?.payload.acceptedAt||space.revision!==access.revision)return {};
      const parsed=eligibleGarden.safeParse(space.payload.garden);
      if(!parsed.success)return {};
      const garden=parsed.data.dream;
      const plan=planGardenVisit(garden,day,draw);
      const today=garden.active?.days.find(row=>row.day===day);
      if(garden.active&&!today?.char&&(today||garden.active.days.length<7)&&!plan.actions.includes('care')){
        if(plan.actions.length===3)plan.actions.splice(Math.max(0,plan.actions.findIndex(a=>a==='touch'||a==='note')),1);
        plan.actions.push('care');plan.task=tasks[draw(tasks.length)]!;
      }
      const window=repo.life.noteWindow(role,'garden',zone,at);
      if(repo.naturalWake?.(role)||!window.available){
        const actions=plan.actions.filter(action=>action!=='note');
        if(!actions.length)return {};
        const id=randomUUID(),receipt={id,role,tool,day,at,...plan,actions};
        if(session){
          while(pending.size>=128)pending.delete(pending.keys().next().value!);
          pending.set(id,{session,role,zone,day,silentVisit:true,stamp:access.stamp,
            until:at+40000,expected:expectedWrite(space.payload,receipt)});
        }
        return receipt;
      }
      const brief=letter(plan);
      const {actions,focus,foundSeed}=brief;
      const base=JSON.stringify({character:access.character,actions,foundSeed,focus,...window.recent.length&&{recentGardenNotes:window.recent}});
      if(Buffer.byteLength(base)>24000)return {};
      const config=models.read();
      if(!config.activeId)return {};
      const snap=models.snapshot(config.revision);
      const controller=new AbortController();
      const active=AbortSignal.any([signal,superseded,controller.signal]);
      const {request,valid:memoryCurrent}=await activityContext(repo,role,base,
        access.history.slice().reverse().map(text=>({author:'user',text})),active,24000);
      const query=request===base?undefined:access.query;
      const current=roleEvents.eligible(active,()=>{
        if(!valid()||!memoryCurrent()||models.read().revision!==snap.revision)return false;
        const latest=permission(repo,role);
        return latest?.stamp===access.stamp&&(!query||latest.query===query);
      },undefined,{zone,now:at});
      const id=randomUUID();
      const meter=models.bill?.task('garden-visit',snap,{id,role,source:'idle'});
      const budget=AgentBudget.forWake(agents.limits,controller);
      try{
        if(!current())return {};
        budget.batch([{callId:id,name:tool,arguments:plan}]);
        const output=await decideOutreach({snap,meter,signal:active,current,transport,request,agentBudget:budget,
          system:brief.system,sent(){}});
        if(!current()){meter?.result('discarded');return {};}
        const note=sendContact.safeParse({decision:'send',text:output.trim()});
        if(!note.success||!matchesLetter(note.data.text,brief)||repeatedNote(note.data.text,window.recent)){meter?.result('invalid');return {};}
        const receipt={id,role,tool,day,at,...plan,note:note.data.text};
        budget.result(receipt);
        if(session){
          while(pending.size>=128)pending.delete(pending.keys().next().value!);
          pending.set(id,{session,role,zone,day,stamp:access.stamp,query,memory:query?activityAuthorization(repo,role):undefined,
            revision:snap.revision,until:at+40000,expected:expectedWrite(space.payload,receipt)});
        }
        meter?.result('pending');
        return receipt;
      }catch(error){
        if((error instanceof DirectFailure||error instanceof ServiceError)&&
           ['invalid_upstream_reply','upstream_output_truncated','empty_upstream_reply','invalid_upstream_json'].includes(error.code)){
          meter?.result('invalid');
          return {};
        }
        throw error;
      }finally{budget.close();}
    },'garden')??{};
  }
  return {issue,visit,consume,consumeWrite,care};
}
