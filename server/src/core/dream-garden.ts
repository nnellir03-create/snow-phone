import {randomInt,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {ConfigRepository} from '../b2/repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {Transport} from '../upstream.ts';
import {dreamGardenV1} from '../prompts.ts';
import {accountAgents,roleEvents,sendContact} from './agent-runtime.ts';
import {AgentBudget} from './agent-resources.ts';
import {calendar} from './daily-input.ts';
import {dreamPlant,dreamSpecies} from './couple-reading-tools.ts';
import {decideOutreach} from './sense-tool.ts';
import {notePrivacyBoundary} from './tool-selection.ts';

const ask=z.strictObject({role:z.string().min(1).max(128),page:z.uuid(),zone:z.string().min(1).max(80)});
const eligibleGarden=z.object({
  active:z.null().optional(),
  dream:z.object({
    enabled:z.literal(true),active:dreamPlant.optional(),
    beds:z.array(z.object({species:dreamSpecies})).optional(),
    found:z.array(dreamSpecies).max(dreamSpecies.options.length).optional(),
    gift:dreamSpecies.optional(),seedDay:z.iso.date().optional(),
    invite:z.object({at:z.int(),note:z.string()}).optional(),inviteDay:z.iso.date().optional()
  })
});
type Garden=z.infer<typeof eligibleGarden>['dream'];
const tasks=['water','sun','dust'] as const;
const descriptions={
  water:'Water the plant',sun:'Let the plant bathe in moonlight',dust:'Gently dust the leaves',
  note:'Leave a personal note',seed:'Find a new seed for your partner',touch:'Touch a drifting jellyfish',
  invite:'Invite your partner to watch a glowing jellyfish together'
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

function permission(repo:ProfileRepository,role:string,zone:string,day:string,at:number){
  const access=repo.outreachAccess(role,zone,at,day);
  if(!access?.garden||!access.gardenRevision)return;
  const visitor=repo.gardenVisitor(role);
  if(!visitor||visitor.history.some(notePrivacyBoundary))return;
  const {selection,character}=visitor;
  const stamp=JSON.stringify([selection,access.revision,access.settingsRevision,access.gardenRevision]);
  return {stamp,revision:access.gardenRevision,character};
}

const tool='visit_dream_garden';
// One short-lived admission per delivered HTML document, scoped to this account host.
// Consume before any asynchronous work so double delivery and failed calls cannot retry.
export function gardenVisits(repo:ProfileRepository,models:ConfigRepository,transport:Transport){
  const pages=new Map<string,number>();
  function issue(){
    const id=randomUUID();
    while(pages.size>=128)pages.delete(pages.keys().next().value!);
    pages.set(id,Date.now()+5*60000);
    return id;
  }
  async function visit(body:unknown,valid:()=>boolean,signal:AbortSignal){
    const {role,page,zone}=ask.parse(body);
    const expires=pages.get(page);
    if(!expires)return {};
    pages.delete(page);
    const at=Date.now();
    if(at>expires||signal.aborted||!valid())return {};
    const agents=accountAgents(repo);
    return await agents.duringContact(role,async superseded=>{
      let day:string;
      try{day=calendar(zone)(at).schedule;}catch{return {};}
      const access=permission(repo,role,zone,day,at);
      if(!access)return {};
      const space=repo.social.read(role,'garden').couples?.find(row=>row.role===role&&row.id===role);
      if(!space?.payload.acceptedAt||space.revision!==access.revision)return {};
      const parsed=eligibleGarden.safeParse(space.payload.garden);
      if(!parsed.success)return {};
      const garden=parsed.data.dream;
      const plan=planGardenVisit(garden,day);
      const actions=plan.actions.map(action=>descriptions[(action==='care'?plan.task:action) as keyof typeof descriptions]);
      const request=JSON.stringify({character:access.character,actions,flower:garden.active?.species,
        growthDays:garden.active?.days.length,foundSeed:plan.seed});
      if(Buffer.byteLength(request)>24000)return {};
      const config=models.read();
      if(!config.activeId)return {};
      const snap=models.snapshot(config.revision);
      const controller=new AbortController();
      const active=AbortSignal.any([signal,superseded,controller.signal]);
      const current=roleEvents.eligible(active,()=>valid()&&models.read().revision===snap.revision&&
        permission(repo,role,zone,day,Date.now())?.stamp===access.stamp,undefined,{zone,now:at});
      const id=randomUUID();
      const meter=models.bill?.task('garden-visit',snap,{id,role,source:'idle'});
      const budget=AgentBudget.forWake(agents.limits,controller);
      try{
        if(!current())return {};
        budget.batch([{callId:id,name:tool,arguments:plan}]);
        const output=await decideOutreach({snap,meter,signal:active,current,transport,request,agentBudget:budget,
          system:dreamGardenV1,sent(){}});
        if(!current()){meter?.result('discarded');return {};}
        const note=sendContact.safeParse({decision:'send',text:output.trim()});
        if(!note.success){meter?.result('invalid');return {};}
        const receipt={id,role,tool,day,at,...plan,note:note.data.text};
        budget.result(receipt);
        meter?.result('pending');
        return receipt;
      }finally{budget.close();}
    })??{};
  }
  return {issue,visit};
}
