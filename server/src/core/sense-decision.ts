import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {callOutreach,type SenseReader} from './sense-tool.ts';
import {outreachTime} from './time-tool.ts';
import {target} from '../b1/client.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {MemoryService} from '../memory/service.ts';
import {senseDecisionV1} from '../prompts.ts';
import type {Transport} from '../upstream.ts';

type Observation={id:string;kind:string;at:number;reason:string;data:unknown};
type Outreach={message?:{id:string;role:string;author:'char';kind:'proactive';text:string;createdAt:number}};
const plain=(limit:number)=>z.string().trim().min(1).max(limit)
  .refine(s=>!/[<>\u0000-\u001f\u007f\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s));
const suggestion=z.strictObject({event:z.int().positive(),summary:plain(240)}).optional();
const decision=z.discriminatedUnion('decision',[
  z.strictObject({decision:z.literal('skip'),memory:suggestion}),
  z.strictObject({decision:z.literal('send'),text:plain(300),memory:suggestion})
]);

export async function decideSense(role:string,zone:string,events:Observation[],repo:ProfileRepository,
  models:ConfigRepository,transport:Transport,memory:MemoryService|undefined,valid:()=>boolean,
  signal:AbortSignal,reader?:SenseReader):Promise<Outreach>{
  if(signal.aborted||!valid()||!events.length)return {};
  const candidate=repo.senseCandidate(role);
  if(!candidate)return {};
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
  const memoryAllowed=memory?.writer.active(role)===true&&memory.writer.permissions(role).auto;
  const request=JSON.stringify({localTime:localTime?.format(now),observations,memoryAllowed,...candidate.context});
  if(Buffer.byteLength(request)>32000)return {};
  const snap=models.snapshot(),p=snap.parameters;
  const current=()=>!signal.aborted&&valid()&&recent()&&models.read().revision===snap.revision&&
    repo.senseCandidate(role)?.key===candidate.key&&(!candidate.timeAware||repo.timeAware());
  if(!current())return {};
  const clock=candidate.timeAware?outreachTime(now,zone,current):undefined;
  const output=await callOutreach({url:target(snap.base,snap.protocol,snap.model,false),model:snap.model,key:snap.key,
    protocol:snap.protocol,stream:false,signal:AbortSignal.any([signal,AbortSignal.timeout(35000)]),strictSingle:true,
    messages:[{role:'system',content:senseDecisionV1},{role:'user',content:request}],
    nativeParameters:{top_k:p.topK,stop:p.stop},
    parameters:{frequency_penalty:p.frequency,presence_penalty:p.presence,temperature:p.temperature,top_p:p.topP,max_tokens:Math.min(512,p.tokens??256)},
    onHeaders(){},onProgress(){},transport:(url,req)=>transport(url,{...req,beforeSend:()=>current()&&(!req.beforeSend||req.beforeSend())})},reader,clock).catch(error=>{
      if(signal.aborted)return;
      throw error;
    });
  if(output===undefined||!current())return {};
  let parsed:unknown;
  try{parsed=JSON.parse(output)}catch{return fail(502,'invalid_upstream_reply')}
  const result=decision.safeParse(parsed);
  if(!result.success||result.data.memory&&result.data.memory.event>events.length)return fail(502,'invalid_upstream_reply');
  const choice=result.data;
  if(choice.memory&&memoryAllowed&&memory){
    const event=events[choice.memory.event-1];
    if(event)await memory.rememberSense(role,event.id,event.at,choice.memory.summary,current);
  }
  if(choice.decision==='skip'||!current())return {};
  return {message:{id:randomUUID(),role,author:'char',kind:'proactive',text:choice.text,createdAt:Date.now()}};
}
