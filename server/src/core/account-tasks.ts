import {createHash} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import {z} from 'zod';

const uuid=z.uuid();
export const taskCommand=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('take'),reader:uuid}),
  z.strictObject({action:z.enum(['cancel','ack','release','renew','detach']),id:uuid,reader:uuid})
]);
type Context=Record<string,string|number|boolean>;
type Entry={
  id:string;owner:string;session:string;path:string;context:Context;stop:AbortController;
  detached:boolean;reader?:string;until:number;expires:number;result?:{status:number;type:string;body:Buffer};
};
const bindings=new WeakMap<IncomingMessage,(data:Context)=>Promise<void>>();
const field=(value:unknown)=>typeof value==='string'&&value.length<=256?value:undefined;
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'?v as Record<string,unknown>:{};

// Extract identifiers only after Fastify has parsed the original body. Never retain a request or its headers.
export function captureTaskContext(req:IncomingMessage,body:unknown,
  contact?:(role:string)=>{generation:string;digest:string;autonomous:boolean}|undefined){
  const set=bindings.get(req);
  if(!set)return;
  bindings.delete(req);
  const b=object(body),chat=object(b.chatSource),timed=object(b.timed),current=object(object(b.input).current);
  let role=field(chat.role)??field(timed.role)??field(b.role);
  try{role??=field(decodeURIComponent(field(req.headers['x-sp-bill-role'])??''))}catch{}
  const sourceId=chat.id??object(b.memory).message??object(object(b.personal).amber).turnSource;
  const text=current.text??b.text;
  const data:Context={};
  for(const [key,value] of Object.entries({role,sourceId,turnId:b.turnId,attemptId:b.attemptId,
    purpose:req.headers['x-sp-bill-purpose'],day:timed.day,zone:timed.zone,action:object(b.operation).action})){
    if(field(value))data[key]=String(value);
  }
  if(typeof text==='string')data.textHash=createHash('sha256').update(text).digest('hex');
  if(req.url==='/api/v1/b2/voice/tts'){
    for(const key of ['voiceId','voiceBase'])data[key+'Hash']=createHash('sha256').update(String(b[key]??'')).digest('hex');
  }
  if(typeof timed.habitAt==='number')data.habitAt=timed.habitAt;
  // Only plain contacts can be recovered without replaying a browser operation.
  if(role&&b.habitAt===undefined&&(req.url==='/api/v1/b2/account-wake'||req.url==='/api/v1/b2/sense-contact')){
    const source=contact?.(role);
    if(source)Object.assign(data,{generation:source.generation,digest:source.digest,autonomous:source.autonomous,
      ...(b.independent===true&&{independent:true})});
  }
  return set(data);
}

export class AccountTasks{
  private jobs=new Map<string,Entry>();
  private sweep=setInterval(()=>this.prune(),30000).unref();
  hasWork(owner:string,session:string){
    for(const job of this.jobs.values())if(job.owner===owner&&job.session===session)return true;
    return false;
  }
  private drop(job:Entry){
    this.jobs.delete(job.id);
    if(!job.result)job.stop.abort();
  }
  private prune(){
    const now=Date.now();
    for(const job of this.jobs.values())if(job.expires<=now)this.drop(job);
  }
  clear(owner:string,session?:string){
    for(const job of this.jobs.values())if(job.owner===owner&&(!session||session===job.session))this.drop(job);
  }
  close(){
    clearInterval(this.sweep);
    for(const job of this.jobs.values())this.drop(job);
  }
  start(owner:string,session:string,id:string,path:string,context:Context,reader?:string){
    this.prune();
    if(!uuid.safeParse(id).success||!session||this.jobs.has(id)||this.jobs.size>=256)return;
    let owned=0;
    for(const job of this.jobs.values()){
      if(job.owner!==owner)continue;
      owned++;
      if(owned>=32)return;
    }
    const job:Entry={owner,session,id,path,context,reader,stop:new AbortController(),detached:false,
      until:0,expires:Date.now()+30*60000};
    this.jobs.set(id,job);
    return {
      signal:job.stop.signal,
      discard:()=>{if(this.jobs.get(id)===job&&!job.result)this.drop(job);},
      bind:(req:IncomingMessage,admit:()=>Promise<void>)=>bindings.set(req,async data=>{
        await admit();
        job.context=data;
        if(data.turnId&&data.role&&data.attemptId)for(const old of this.jobs.values()){
          if(old.owner===owner&&old.path===path&&old.context.role===data.role&&old.context.turnId===data.turnId&&
            old.context.attemptId!==data.attemptId)old.context.superseded=true;
        }
      }),
      detach:()=>{if(!job.detached){job.detached=true;job.until=0;}},
      finish:(status:number,type:string,body:Buffer)=>{
        if(job.stop.signal.aborted||job.result)return;
        if(job.expires<=Date.now())return this.drop(job);
        let bytes=body.length;
        for(const j of this.jobs.values())bytes+=j.result?.body.length??0;
        job.result=bytes>128*1024*1024?{status:413,type:'text/plain',body:Buffer.alloc(0)}:{status,type,body};
        if(job.context.digest&&job.result.status===200)
          job.context.resultHash=createHash('sha256').update(body).digest('hex');
        // A browser can disappear between receiving the final byte and confirming a save.
        if(!job.detached)job.until=Date.now()+60000;
        job.expires=Date.now()+60*60000;
      }
    };
  }
  control(owner:string,session:string,cmd:z.infer<typeof taskCommand>){
    this.prune();
    const matches=(job:Entry)=>job.owner===owner&&job.session===session;
    if(cmd.action==='take'){
      let pending=false;
      for(const job of this.jobs.values()){
        if(!matches(job))continue;
        if(!job.result||job.until>Date.now()){
          if(job.reader!==cmd.reader||!job.result)pending=true;
          continue;
        }
        job.detached=true;
        job.reader=cmd.reader;
        job.until=Date.now()+60000;
        const {id,path,context,result:{status,type,body}}=job;
        return {task:{id,path,context,status,type,body:body.toString('utf8')}};
      }
      return {pending};
    }
    const job=this.jobs.get(cmd.id);
    if(job&&matches(job)&&job.reader===cmd.reader){
      if(cmd.action==='detach'&&!job.detached){job.detached=true;job.until=0;}
      if(cmd.action==='release')job.until=0;
      if(cmd.action==='renew'){job.until=Date.now()+60000;return {renewed:true};}
      if(cmd.action==='cancel'||cmd.action==='ack'&&job.result)this.drop(job);
    }
    return cmd.action==='renew'?{renewed:false}:{};
  }
}
