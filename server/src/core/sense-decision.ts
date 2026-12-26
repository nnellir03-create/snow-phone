import {pluginAgent,type PluginSource} from './plugin-agent.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail,ServiceError} from '../contracts.ts';
import type {SenseAttempt} from './sense-store.ts';
import {callOutreach,type SenseReader} from './sense-tool.ts';
import {roleEvents} from './agent-runtime.ts';
import {outreachContext} from '../context.ts';
import {outreachTime} from './time-tool.ts';
import {outreachApps,type Delivery} from './outreach-apps.ts';
import {declinesCall} from './tool-selection.ts';
import {DirectFailure,target} from '../b1/client.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {MemoryService} from '../memory/service.ts';
import {habitContactV1,senseDecisionV1} from '../prompts.ts';
import type {Transport} from '../upstream.ts';

type Observation={id:string;kind:string;at:number;reason:string;data:unknown};
type Outreach=Delivery&{voiceCall?:true;message?:{id:string;role:string;author:'char';kind:'proactive';text:string;createdAt:number}};
const plain=(limit:number)=>z.string().trim().min(1).max(limit)
  .refine(s=>!/[<>\u0000-\u001f\u007f\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s));
const suggestion=z.strictObject({event:z.int().positive(),summary:plain(240)}).optional();
const decision=z.discriminatedUnion('decision',[
  z.strictObject({decision:z.literal('skip'),memory:suggestion}),
  z.strictObject({decision:z.literal('send'),text:plain(300),memory:suggestion})
]);

export async function decideSense(role:string,zone:string,events:Observation[],repo:ProfileRepository,
  models:ConfigRepository,transport:Transport,memory:MemoryService|undefined,valid:()=>boolean,
  signal:AbortSignal,reader?:SenseReader,attempt:SenseAttempt={failure:'unknown'},options?:{mcp?:true;voiceCall?:true;proactiveActions?:true;owner?:string;idle?:boolean;habit?:{date:string}[]},plugins?:PluginSource):Promise<Outreach>{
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
  const localTime=candidate.timeAware?new Intl.DateTimeFormat('en-GB',{timeZone:zone,dateStyle:'full',timeStyle:'short'}):undefined;
  const observations=events.map(({kind,at,reason,data},index)=>({
    event:index+1,kind,observedAt:localTime?.format(at)??new Date(at).toISOString(),reason,data
  }));
  memory?.writer.initialize();
  const memoryAllowed=!options?.habit&&memory?.writer.active(role)===true&&memory.writer.permissions(role).auto;
  const triggers=['sense',...(options?.idle?['idle']:[]),...(options?.habit?['habit']:[])];
  const payload={localTime:localTime?.format(now),triggers,habitCheckins:options?.habit,observations,memoryAllowed,...candidate.context};
  const input=outreachContext(payload);
  if(!input)return {};
  const {request}=input;
  const snap=models.snapshot(),p=snap.parameters;
  const sameDay=roleEvents.localDay(zone,now);
  const current=()=>!signal.aborted&&valid()&&sameDay()&&recent()&&models.read().revision===snap.revision&&
    event.current()&&(!candidate.timeAware||repo.timeAware());
  if(!current())return {};
  const pluginTurn=options?.mcp?pluginAgent(plugins,role,current,true,
    (candidate.context.history??[]).slice(-4).filter(m=>m.author==='user').map(m=>m.text)):undefined;
  const clock=!options?.habit&&candidate.timeAware?outreachTime(now,zone,current):undefined;
  const apps=options?.mcp?outreachApps(repo,role,zone,now,options.proactiveActions&&options.owner?
    {owner:options.owner,history:candidate.context.history??[]}:undefined,options.owner):undefined;
  let received=false,invited=false;
  const voice=options?.mcp&&options.voiceCall&&!(candidate.context.history??[]).slice(-4).some(m=>m.author==='user'&&declinesCall(m.text))?
    ()=>{invited=true;}:undefined;
  const guarded:Transport=async(url,req)=>{
    received=false;
    const response=await transport(url,{...req,beforeSend:()=>{
      try{
        apps?.verify(Date.now());
        pluginTurn?.verify();
        if(!current()||req.beforeSend&&!req.beforeSend())return false;
      }catch{return false;}
      // The transport can now send the body. A later tool round must never reset this boundary.
      attempt.failure='unknown';
      return true;
    }});
    attempt.failure='unknown';
    received=response.ok;
    return response;
  };
  const id=randomUUID();
  const meter=models.bill?.task('sense-contact',snap,{id,role,source:'sense'});
  const output=await callOutreach({meter,url:target(snap.base,snap.protocol,snap.model,false),model:snap.model,key:snap.key,
    protocol:snap.protocol,stream:false,signal:AbortSignal.any([signal,AbortSignal.timeout(35000)]),strictSingle:true,
    messages:[{role:'system',content:options?.habit?habitContactV1:senseDecisionV1},{role:'user',content:request}],
    nativeParameters:{top_k:p.topK,stop:p.stop},
    parameters:{frequency_penalty:p.frequency,presence_penalty:p.presence,temperature:p.temperature,top_p:p.topP,max_tokens:Math.min(512,p.tokens??256)},
    onHeaders(){},onProgress(){},transport:guarded},reader,clock,options?.mcp?{voice,apps,plugins:pluginTurn}:undefined).catch(error=>{
      if(signal.aborted)return;
      if(received&&(error instanceof DirectFailure||error instanceof ServiceError)&&
        ['invalid_upstream_json','invalid_upstream_reply','empty_upstream_reply'].includes(error.code))attempt.failure='invalid_reply';
      throw error;
    });
  if(output===undefined||!current()){meter?.result('discarded');return {};}
  const invalid=()=>{meter?.result('invalid');attempt.failure='invalid_reply';return fail(502,'invalid_upstream_reply')};
  let parsed:unknown;
  try{parsed=JSON.parse(output)}catch{return invalid()}
  const result=decision.safeParse(parsed);
  if(!result.success||result.data.memory&&result.data.memory.event>events.length)return invalid();
  const choice=result.data;
  if(options?.habit&&(choice.decision!=='send'||choice.memory))return invalid();
  if(choice.memory&&memoryAllowed&&memory){
    const event=events[choice.memory.event-1];
    if(event)await memory.rememberSense(role,event.id,event.at,choice.memory.summary,current);
  }
  if(choice.decision==='skip'||!current()){
    meter?.result(choice.decision==='skip'?'skipped':'discarded');
    return {};
  }
  meter?.result('pending');
  return {...apps?.delivery?.(id,Date.now()),...(invited?{voiceCall:true as const}:{}),message:{id,role,author:'char',kind:'proactive',text:choice.text,createdAt:Date.now()}};
}
