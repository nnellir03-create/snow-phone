import {pluginAgent,type PluginSource} from './plugin-agent.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {callOutreach,type SenseReader} from './sense-tool.ts';
import {outreachTime} from './time-tool.ts';
import {declinesTrail} from './app-tool-policy.ts';
import {outreachApps} from './outreach-apps.ts';
import {declinesCall} from './tool-selection.ts';
import {target} from '../b1/client.ts';
import type {Transport} from '../upstream.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {wakePromptV1,amberWakeV1,amberPrivateV1} from '../prompts.ts';
import type {AmberModel} from './amber-model.ts';

type ChatSlot={release:()=>void;resume:(signal:AbortSignal)=>Promise<()=>void>};
const chatSlots=new WeakMap<import('node:http').IncomingMessage,ChatSlot>();

// A daily tool uses a second, independently queued language request. Do not
// hold the parent slot while waiting for its browser receipt.
export async function waitForDaily<T>(request:import('node:http').IncomingMessage,signal:AbortSignal,work:()=>Promise<T>){
  const slot=chatSlots.get(request);
  if(!slot)return work();
  slot.release();
  try{return await work();}
  finally{
    if(!signal.aborted&&chatSlots.get(request)===slot){
      const release=await slot.resume(signal);
      if(chatSlots.get(request)===slot)slot.release=release;
      else release();
    }
  }
}
export class ModelQueue {
  private busy=0;
  private pending:{priority:boolean;start:()=>void}[]=[];
  constructor(private slots=4){}
  async acquire(priority:boolean,signal:AbortSignal,chat?:import('node:http').IncomingMessage):Promise<()=>void>{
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
    const release=()=>{
      if(done)return;
      done=true;
      const index=this.pending.findIndex(j=>j.priority);
      const next=this.pending.splice(Math.max(0,index),1)[0];
      if(next)next.start();else this.busy--;
    };
    if(!chat)return release;
    const slot:ChatSlot={release,resume:turn=>this.acquire(true,AbortSignal.any([signal,turn]))};
    chatSlots.set(chat,slot);
    return ()=>{
      if(chatSlots.get(chat)!==slot)return;
      chatSlots.delete(chat);
      slot.release();
    };
  }
}
export const due=(time:number,now:number,since:number)=>Number.isSafeInteger(time)&&time>=since&&time<=now&&now-time<=86400000;
const ask=z.strictObject({proactiveActions:z.literal(true).optional(),role:z.string().min(1).max(128),zone:z.string().max(80),mcp:z.literal(true).optional(),voiceCall:z.literal(true).optional()});
const decision=z.strictObject({decision:z.literal('send'),text:z.string().trim().min(1).max(300)
  .refine(s=>!/[<>\u0000-\u001f\u007f\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s))});
const invitation=decision.extend({amberAction:z.literal('invite').optional()});
const skipped=z.strictObject({decision:z.literal('skip')});
export type IdleClaim=(key:string,time:number,interval:number)=>boolean|{release():void;skip():void};
// Fastify instances own separate repositories. Keep active work local to a
// single role, including calls arriving from another tab of the same account.
const ongoing=new WeakMap<ProfileRepository,Set<string>>();
export async function duringContact<T>(repo:ProfileRepository,role:string,run:()=>Promise<T>){
  const roles=ongoing.get(repo)??new Set<string>();
  if(roles.has(role))return;
  ongoing.set(repo,roles);
  roles.add(role);
  try{return await run()}finally{roles.delete(role)}
}
export function scheduledIdle(time:number,interval:number,now:number){
  return interval&&time<=now?now-(now-time)%interval:time;
}
export async function contact(...args:Parameters<typeof idleContact>){
  const {role}=ask.parse(args[0]);
  return await duringContact(args[1],role,()=>idleContact(...args))??{};
}
async function idleContact(input:unknown,repo:ProfileRepository,models:ConfigRepository,transport:Transport,
  claim:IdleClaim,valid:()=>boolean,read?:(role:string)=>SenseReader|undefined,signal?:AbortSignal,amber?:AmberModel,owner?:string,plugins?:PluginSource){
  const {role,zone,mcp,voiceCall,proactiveActions}=ask.parse(input);
  const now=Date.now();
  const before=repo.contactCandidate(role);
  if(!before||signal?.aborted||!valid())return {};
  const {key,time,interval,context,timeAware,fingerprint}=before;
  // Only the most recent scheduled check is eligible. Never replay missed ticks.
  const scheduled=scheduledIdle(time,interval,now);
  const localTime=timeAware?new Intl.DateTimeFormat('en-GB',{timeZone:zone,dateStyle:'full',timeStyle:'short'}).format(now):undefined;
  const id=randomUUID();
  const payload={localTime,trigger:'idle',...context};
  let request=JSON.stringify(payload);
  // Drop only whole older messages from this request. The eligibility fingerprint
  // still covers the original history, including any edits on another device.
  while(Buffer.byteLength(request)>32000&&payload.history?.length>1){
    payload.history=payload.history.slice(1);
    request=JSON.stringify(payload);
  }
  if(Buffer.byteLength(request)>32000)return {};
  let bar=amber?.snapshot(role,id,'proactive');
  if(bar){
    const withBar=JSON.stringify({...payload,amber:bar.context});
    if(Buffer.byteLength(withBar)<=32000)request=withBar;
    else bar=undefined;
  }
  const offerBar=bar?.canInvite&&!(context.history??[]).slice(-4).some(m=>m.author==='user'&&declinesTrail(m.text));
  const snap=models.snapshot();
  const meter=models.bill?.task('account-wake',snap,{id,role,source:'idle'});
  const reserved=claim(key,scheduled,interval);
  if(!reserved)return {};
  const p=snap.parameters;
  const current=()=>{
    const at=Date.now();
    if(signal?.aborted||!valid()||bar&&!bar.current()||!due(scheduled,at,0)||at-now>=86400000||models.read().revision!==snap.revision)return false;
    const candidate=repo.contactCandidate(role);
    return candidate?.key===key&&candidate.fingerprint===fingerprint;
  };
  let dispatched=false,output:string,invited=false,invitedToBar=false;
  const voice=mcp&&voiceCall&&!(context.history??[]).slice(-4).some(m=>m.author==='user'&&declinesCall(m.text))?
    ()=>{invited=true;}:undefined;
  let apps:ReturnType<typeof outreachApps>|undefined;
  try{
    if(!current())return {};
    apps=mcp?outreachApps(repo,role,zone,now,owner&&proactiveActions?{owner,history:context.history??[]}:undefined,owner):undefined;
    const pluginTurn=mcp?pluginAgent(plugins,role,current,true,
      (context.history??[]).slice(-4).filter(m=>m.author==='user').map(m=>m.text)):undefined;
    const clock=timeAware?outreachTime(now,zone,current):undefined;
    output=await callOutreach({meter,url:target(snap.base,snap.protocol,snap.model,false),model:snap.model,key:snap.key,
      protocol:snap.protocol,stream:false,signal:AbortSignal.any([AbortSignal.timeout(35000),...(signal?[signal]:[])]),strictSingle:true,
      messages:[{role:'system',content:offerBar&&!mcp?amberWakeV1:bar?wakePromptV1+amberPrivateV1.shared:wakePromptV1},{role:'user',content:request}],
      nativeParameters:{top_k:p.topK,stop:p.stop},
      parameters:{frequency_penalty:p.frequency,presence_penalty:p.presence,temperature:p.temperature,top_p:p.topP,max_tokens:Math.min(512,p.tokens??256)},
      onHeaders(){},onProgress(){},transport:(url,req)=>transport(url,{...req,beforeSend:()=>{
        try{
          apps?.verify();
          pluginTurn?.verify();
          if(!current()||req.beforeSend&&!req.beforeSend())return false;
        }catch{return false;}
        // The foreground transport calls this immediately before sending bytes.
        dispatched=true;
        return true;
      }})},read?.(role),clock,mcp?{voice,apps,plugins:pluginTurn,bar:offerBar?()=>{invitedToBar=true;}:undefined}:undefined);
    dispatched=true;
  }finally{
    if(!dispatched&&typeof reserved!=='boolean')reserved.release();
  }
  if(!current()){meter?.result('discarded');return {};}
  let parsed;
  try{parsed=JSON.parse(output);}catch(error){meter?.result('invalid');throw error;}
  if(skipped.safeParse(parsed).success){
    meter?.result('skipped');
    if(typeof reserved!=='boolean')reserved.skip();
    return {};
  }
  const result=(offerBar&&!mcp?invitation:decision).safeParse(parsed);
  if(!result.success){meter?.result('invalid');return {};}
  const amberCard=bar&&offerBar&&!invited&&(invitedToBar||!mcp&&'amberAction' in result.data&&result.data.amberAction==='invite')?bar.invite():undefined;
  const message={id,role,author:'char',kind:'proactive',text:result.data.text,createdAt:Date.now(),...(amberCard?{amberCard}:{})};
  meter?.result('pending');
  return {message,...apps?.delivery?.(id),...(invited&&!amberCard?{voiceCall:true}:{})};
}
