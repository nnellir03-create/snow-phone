import {randomInt,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {DirectFailure} from '../b1/client.ts';
import {ServiceError} from '../contracts.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {Transport} from '../upstream.ts';
import {dreamGardenV3} from '../prompts.ts';
import {accountAgents,roleEvents,sendContact} from './agent-runtime.ts';
import {AgentBudget} from './agent-resources.ts';
import {calendar} from './daily-input.ts';
import {dreamPlant,dreamSpecies} from './couple-reading-tools.ts';
import {decideOutreach} from './sense-tool.ts';
import {notePrivacyBoundary} from './tool-selection.ts';

const ask=z.strictObject({role:z.string().min(1).max(128),page:z.uuid(),zone:z.string().min(1).max(80),
  head:z.strictObject({generation:z.uuid(),sequence:z.int().nonnegative(),digest:z.string().length(64)}).optional()});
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

const seedNames={
  pinkrose:'blush rose',lilybell:'lily of the valley',sweetpea:'sweet pea',cosmos:'white cosmos',
  ranunculus:'apricot ranunculus',forgetmenot:'forget-me-not',hydrangea:'blue hydrangea',tulip:'pink tulip',
  alyssum:'sweet alyssum',pansy:'pansy',fuchsia:'fuchsia',muscari:'grape hyacinth',delphinium:'delphinium',
  daffodil:'daffodil',peony:'pink peony',anemone:'Japanese anemone',camellia:'white camellia',poppy:'Iceland poppy'
} satisfies Record<z.infer<typeof dreamSpecies>,string>;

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
export function gardenVisits(repo:ProfileRepository,models:ConfigRepository,transport:Transport,
    draw:(limit:number)=>number=randomInt){
  const pages=new Map<string,number>();
  // Completed requests release their HTTP signal. Keep only the facts needed
  // to recheck a single page write, never the model key or the request.
  const pending=new Map<string,{session:string;role:string;stamp:string;revision:number;zone:string;day:string;until:number}>();
  function consume(id:string,session:string,role:string){
    const entry=pending.get(id);
    if(!entry||entry.session!==session||role!==entry.role)return false;
    pending.delete(id);
    const now=Date.now();
    return now<entry.until&&calendar(entry.zone)(now).schedule===entry.day&&
      models.read().revision===entry.revision&&permission(repo,role,entry.zone,entry.day,now)?.stamp===entry.stamp;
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
      const access=permission(repo,role,zone,day,at);
      if(!access)return {};
      const space=repo.social.read(role,'garden').couples?.find(row=>row.role===role&&row.id===role);
      if(!space?.payload.acceptedAt||space.revision!==access.revision)return {};
      const parsed=eligibleGarden.safeParse(space.payload.garden);
      if(!parsed.success)return {};
      const garden=parsed.data.dream;
      const plan=planGardenVisit(garden,day,draw);
      const brief=letter(plan);
      const {actions,focus,foundSeed}=brief;
      const request=JSON.stringify({character:access.character,actions,foundSeed,focus});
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
        // This route has truncated a single short note at both 256 and 512 tokens.
        const gardenLimit=snap.protocol==='openai-compatible'&&snap.model==='ais-gemini-3.8-flash'&&
          new URL(snap.base).origin==='https://11lab.cn'?2048:512;
        const output=await decideOutreach({snap,meter,signal:active,current,transport,request,agentBudget:budget,
          system:brief.system,gardenLimit,sent(){}});
        if(!current()){meter?.result('discarded');return {};}
        const note=sendContact.safeParse({decision:'send',text:output.trim()});
        if(!note.success||!matchesLetter(note.data.text,brief)){meter?.result('invalid');return {};}
        const receipt={id,role,tool,day,at,...plan,note:note.data.text};
        budget.result(receipt);
        if(session){
          while(pending.size>=128)pending.delete(pending.keys().next().value!);
          pending.set(id,{session,role,zone,day,stamp:access.stamp,revision:snap.revision,until:at+40000});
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
    })??{};
  }
  return {issue,visit,consume};
}
