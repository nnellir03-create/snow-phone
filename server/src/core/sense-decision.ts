import {contactFields,contactFormat,type ChatFormat} from './contact-format.ts';
import {pluginAgent,type PluginSource} from './plugin-agent.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail,ServiceError} from '../contracts.ts';
import type {SenseAttempt} from './sense-store.ts';
import {decideOutreach,type SenseReader} from './sense-tool.ts';
import {roleEvents} from './agent-runtime.ts';
import {WakePaused,wakeBudget,wakeService,type WakeService} from './wake-service.ts';
import {readWakeReply,wakeGuidance,wakeRequest} from './wake-model.ts';
import {outreachContext} from '../context.ts';
import {activityContext} from './activity-context.ts';
import {outreachTime} from './time-tool.ts';
import {outreachApps,type Delivery} from './outreach-apps.ts';
import {declinesCall} from './tool-selection.ts';
import {DirectFailure} from '../b1/client.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {MemoryService} from '../memory/service.ts';
import {wakeHeartV1,habitContactV1,sensePromptV2} from '../prompts.ts';
import type {Transport} from '../upstream.ts';

type Observation={id:string;kind:string;at:number;reason:string;data:unknown};
type Outreach=Delivery&{heart?:ReturnType<WakeService['heart']>;voiceCall?:true;message?:{id:string;role:string;author:'char';kind:'proactive';text:string;createdAt:number}};
const plain=(limit:number)=>z.string().trim().min(1).max(limit)
  .refine(s=>!/[<>\u0000-\u001f\u007f\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s));
const suggestion=z.strictObject({event:z.int().positive(),summary:plain(240)}).optional();
const decision=z.discriminatedUnion('decision',[
  z.strictObject({decision:z.literal('skip'),memory:suggestion}),
  z.strictObject({decision:z.literal('send'),...contactFields,memory:suggestion})
]);

export async function decideSense(role:string,zone:string,events:Observation[],repo:ProfileRepository,
  models:ConfigRepository,transport:Transport,memory:MemoryService|undefined,valid:()=>boolean,
  signal:AbortSignal,reader?:SenseReader,attempt:SenseAttempt={failure:'unknown'},options?:{independent?:true;format?:ChatFormat;inlineGeneration?:true;mcp?:true;voiceCall?:true;proactiveActions?:true;owner?:string;idle?:boolean;habit?:{date:string}[];dispatch?:()=>boolean;run?:ReturnType<WakeService['take']>},plugins?:PluginSource,singleDecision=false):Promise<Outreach>{
  attempt.failure='unsent';
  if(signal.aborted||!valid()||!events.length)return {};
  const event=roleEvents.sense(repo,role);
  if(!event)return {};
  const candidate=event.state;
  const recent=()=>{
    const now=Date.now();
    return events.every(event=>Number.isSafeInteger(event.at)&&event.at<=now&&now-event.at<86400000);
  };
  if(!recent())return {};
  const now=Date.now();
  const service=wakeService(repo);
  if(service&&!service.canSense(role))return {};
  // A combined habit check-in has an existing, mandatory send-only contract.
  // It must never consume missed notes or accept a new self-wake command.
  const run=options?.run;
  const authority=run?.turn??service?.turn(role,{kind:'sense',at:now},undefined,options?.independent);
  const turn=singleDecision&&!options?.habit?authority:undefined;
  const localTime=candidate.timeAware?new Intl.DateTimeFormat('en-GB',{timeZone:zone,dateStyle:'full',timeStyle:'short'}):undefined;
  const observations=events.map(({kind,at,reason,data},index)=>({
    event:index+1,kind,observedAt:localTime?.format(at)??new Date(at).toISOString(),reason,data
  }));
  if(memory&&!memory.writer.account)memory.writer.initialize();
  const memoryAllowed=!options?.habit&&memory?.writer.active(role)===true&&memory.writer.permissions(role).auto;
  const triggers=['sense',...(run?[run.opportunity.kind]:[]),...(options?.idle?['idle']:[]),...(options?.habit?['habit']:[])];
  const payload={localTime:localTime?.format(now),triggers,habitCheckins:options?.habit,observations,memoryAllowed,
    ...candidate.context,...(options?.format?.stickers&&{stickers:options.format.stickers})};
  const projection=turn&&wakeRequest(payload,turn,32000);
  const input=turn?projection:outreachContext(payload,undefined,!!options?.habit);
  if(!input)return {};
  const {request,valid:memoryCurrent}=await activityContext(repo,role,input.request,
    options?.habit?[]:candidate.context.history??[],signal,32000);
  const snap=models.snapshot();
  // The current request may have used the final budget slot. Recheck the
  // quiet window independently so that crossing into it drops pending work.
  const authorized=run?.current??(authority&&(()=>authority.current()&&!service?.senseQuiet()));
  const current=roleEvents.eligible(signal,()=>valid()&&memoryCurrent()&&recent()&&(!authorized||authorized())&&models.read().revision===snap.revision&&
    (!candidate.timeAware||repo.timeAware()),event,{zone,now});
  if(!current())return {};
  const history=candidate.recent??candidate.context.history??[];
  const pluginTurn=options?.mcp?pluginAgent(plugins,role,current,true,
    history.slice(-4).filter(m=>m.author==='user').map(m=>m.text)):undefined;
  const clock=!options?.habit&&candidate.timeAware?outreachTime(now,zone,current):undefined;
  const apps=options?.mcp?outreachApps(repo,role,zone,now,options.proactiveActions&&options.owner?
    {owner:options.owner,history,...singleDecision&&{inlineGeneration:!!options.inlineGeneration}}:undefined,options.owner):undefined;
  let received=false,invited=false;
  const voice=options?.mcp&&options.voiceCall&&!history.slice(-4).some(m=>m.author==='user'&&declinesCall(m.text))?
    ()=>{invited=true;}:undefined;
  const id=randomUUID();
  const meter=models.bill?.task('sense-contact',snap,{id,role,source:'sense'});
  const style=contactFormat(options?.format,history);
  const system=options?.habit?habitContactV1:sensePromptV2(memoryAllowed,singleDecision&&!!(options?.mcp||turn?.plan||turn?.rhythm),!!options?.format)+
    (turn?wakeGuidance(turn):'');
  const output=await decideOutreach({snap,meter,signal,current,transport,request,system:system+style.prompt+(options?.habit?'':wakeHeartV1),dispatch:options?.dispatch,wakeBudget:run??wakeBudget(repo,role),
    sent(){attempt.failure='unknown';attempt.sentAt??=Date.now();},received(ok){received=ok;}},
    reader,clock,options?.mcp?{validateFormat:choice=>!!style.parse(choice),voice,apps,plugins:pluginTurn}:undefined,singleDecision?history:undefined).catch(error=>{
      if(signal.aborted||error instanceof WakePaused)return;
      if(!singleDecision&&received&&(error instanceof DirectFailure||error instanceof ServiceError)&&
        ['invalid_upstream_json','invalid_upstream_reply','empty_upstream_reply'].includes(error.code))attempt.failure='invalid_reply';
      throw error;
    });
  attempt.result='discarded';
  if(output===undefined||!current()){meter?.result('discarded');return {};}
  const invalid=()=>{attempt.result='invalid';meter?.result('invalid');if(!singleDecision)attempt.failure='invalid_reply';return fail(502,'invalid_upstream_reply')};
  let parsed;
  try{parsed=readWakeReply(output,turn,!options?.habit)}catch{return invalid()}
  const result=decision.safeParse(parsed.answer);
  if(!result.success||result.data.memory&&result.data.memory.event>events.length)return invalid();
  const choice=result.data;
  if(options?.habit&&(choice.decision!=='send'||choice.memory))return invalid();
  const rendered=choice.decision==='send'?style.parse(choice):undefined;
  if(choice.decision==='send'&&!rendered)return invalid();
  if(choice.memory&&memoryAllowed&&memory){
    const event=events[choice.memory.event-1];
    if(event)await memory.rememberSense(role,event.id,event.at,choice.memory.summary,current);
  }
  if(!current()){meter?.result('discarded');return {};}
  if(choice.decision==='skip'){
    const accepted=!turn||turn.complete(parsed.command,projection?.shownMissed);
    if(accepted)attempt.result='skip';
    meter?.result(accepted?'skipped':'discarded');
    return accepted?service?.rememberHeart(role,parsed.heart)??{}:{};
  }
  const delivery=apps?.delivery?.(id,Date.now());
  if(apps?.delivery&&!delivery){meter?.result('skipped');return {}}
  if(turn&&!turn.complete(parsed.command,projection?.shownMissed)){meter?.result('discarded');return {};}
  attempt.result='send';
  meter?.result('pending');
  return {...service?.rememberHeart(role,parsed.heart),...rendered!.extras,...delivery,...(invited?{voiceCall:true as const}:{}),message:{id,role,author:'char',kind:'proactive',text:rendered!.text,createdAt:Date.now()}};
}
