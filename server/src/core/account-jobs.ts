import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {callOutreach,type SenseReader} from './sense-tool.ts';
import {outreachTime} from './time-tool.ts';
import {target} from '../b1/client.ts';
import type {Transport} from '../upstream.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {wakePromptV1} from '../prompts.ts';

export class ModelQueue {
  private busy=0;
  private pending:{priority:boolean;start:()=>void}[]=[];
  constructor(private slots=4){}
  async acquire(priority:boolean,signal:AbortSignal){
    signal.throwIfAborted();
    if(this.busy>=this.slots){
      await new Promise<void>((resolve,reject)=>{
        const job={priority,start:()=>{signal.removeEventListener('abort',cancel);resolve()}};
        const cancel=()=>{this.pending=this.pending.filter(x=>x!==job);reject(signal.reason)};
        signal.addEventListener('abort',cancel,{once:true});
        this.pending.push(job);
      });
    }else this.busy++;
    let done=false;
    return ()=>{
      if(done)return;
      done=true;
      const index=this.pending.findIndex(j=>j.priority);
      const next=this.pending.splice(Math.max(0,index),1)[0];
      if(next)next.start();else this.busy--;
    };
  }
}
export const due=(time:number,now:number,since:number)=>Number.isSafeInteger(time)&&time>=since&&time<=now&&now-time<=86400000;
const ask=z.strictObject({role:z.string().min(1).max(128),zone:z.string().max(80)});
const decision=z.strictObject({decision:z.literal('send'),text:z.string().trim().min(1).max(300)
  .refine(s=>!/[<>\u0000-\u001f\u007f\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s))});
export async function contact(input:unknown,repo:ProfileRepository,models:ConfigRepository,transport:Transport,
  claim:(key:string,time:number)=>boolean,valid:()=>boolean,read?:(role:string)=>SenseReader|undefined,signal?:AbortSignal){
  const {role,zone}=ask.parse(input);
  const now=Date.now();
  const before=repo.contactCandidate(role);
  if(!before||signal?.aborted||!valid())return {};
  const {key,time,context,timeAware,fingerprint}=before;
  const localTime=timeAware?new Intl.DateTimeFormat('en-GB',{timeZone:zone,dateStyle:'full',timeStyle:'short'}).format(now):undefined;
  const request=JSON.stringify({localTime,trigger:'idle',...context});
  if(Buffer.byteLength(request)>32000)return {};
  const snap=models.snapshot();
  if(!claim(key,time))return {};
  const p=snap.parameters;
  const current=()=>{
    if(signal?.aborted||!valid()||!due(time,Date.now(),0)||models.read().revision!==snap.revision)return false;
    const candidate=repo.contactCandidate(role);
    return candidate?.key===key&&candidate.fingerprint===fingerprint;
  };
  if(!current())return {};
  const clock=timeAware?outreachTime(now,zone,current):undefined;
  const output=await callOutreach({url:target(snap.base,snap.protocol,snap.model,false),model:snap.model,key:snap.key,
    protocol:snap.protocol,stream:false,signal:AbortSignal.any([AbortSignal.timeout(35000),...(signal?[signal]:[])]),strictSingle:true,
    messages:[{role:'system',content:wakePromptV1},{role:'user',content:request}],
    nativeParameters:{top_k:p.topK,stop:p.stop},
    parameters:{frequency_penalty:p.frequency,presence_penalty:p.presence,temperature:p.temperature,top_p:p.topP,max_tokens:Math.min(512,p.tokens??256)},
    onHeaders(){},onProgress(){},transport:(url,req)=>transport(url,{...req,beforeSend:()=>current()&&(!req.beforeSend||req.beforeSend())})},read?.(role),clock);
  if(!current())return {};
  const result=decision.safeParse(JSON.parse(output));
  if(!result.success)return {};
  const message={id:randomUUID(),role,author:'char',kind:'proactive',text:result.data.text,createdAt:Date.now()};
  return {message};
}
