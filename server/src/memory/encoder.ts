import {fork,type ChildProcess} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

export type Encoder={version:string;dimensions:number;
  encode:(inputs:string[],signal:AbortSignal)=>Promise<Float32Array[]>};
type Job={id:number;inputs:string[];signal:AbortSignal;resolve:(v:Float32Array[])=>void;
  reject:()=>void;abort:()=>void};

// A single stateless CPU process shares only model weights. Requests never share a batch.
// No text in argv, env, exceptions, stderr, logs, or a cross-turn input cache.
export class LocalEncoder implements Encoder{
  readonly version='multilingual-e5-small:dd476dd0c251:0b44a9d7b51c:a1d6bc8734a6:ort1.31.1:tok0.3.0:v1';
  readonly dimensions=384;
  private worker?:ChildProcess;
  private ready=false;
  private sequence=0;
  private queue:Job[]=[];
  private running?:Job;
  private watchdog?:NodeJS.Timeout;
  private cooldown=0;

  constructor(private folder:string){}
  private stop(failed:boolean){
    clearTimeout(this.watchdog);
    const child=this.worker;
    this.worker=undefined;
    this.ready=false;
    this.cooldown=failed?Date.now()+30000:0;
    child?.kill();
    this.running?.reject();
    this.running=undefined;
    for(const job of this.queue.splice(0))job.reject();
  }
  close(){this.stop(false)}
  private dispatch(){
    if(this.running||!this.ready||!this.worker)return;
    clearTimeout(this.watchdog);
    const job=this.queue.shift();
    if(!job){
      this.watchdog=setTimeout(()=>this.close(),300000).unref();
      return;
    }
    this.running=job;
    this.watchdog=setTimeout(()=>this.stop(true),15000).unref();
    const child=this.worker;
    child.send({id:job.id,inputs:job.inputs},error=>{
      if(error&&child===this.worker)this.stop(true);
    });
    job.inputs=[];
  }
  private start(){
    // Do not inherit keys, HTTP configuration, or runtime injection flags.
    const env:NodeJS.ProcessEnv={ORT_DISABLE_TELEMETRY:'1'};
    for(const key of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR','LANG'])
      if(process.env[key])env[key]=process.env[key];
    const path=fileURLToPath(new URL('../../memory-runtime/encoder.mjs',import.meta.url));
    const child=fork(path,['--isolated-encoder',this.folder],{env,execArgv:[],serialization:'advanced',
      stdio:['ignore','ignore','ignore','ipc']});
    this.worker=child;
    child.unref();
    child.channel?.unref();
    this.watchdog=setTimeout(()=>this.stop(true),30000).unref();
    const fail=()=>{if(child===this.worker)this.stop(true)};
    child.once('error',fail);
    child.once('exit',fail);
    child.on('message',(reply:{ready?:boolean;id:number;vectors?:Float32Array[]})=>{
      if(child!==this.worker)return;
      if(!this.ready&&reply.ready){
        this.ready=true;
      }else{
        const job=this.running;
        if(!job||reply.id!==job.id)return fail();
        this.running=undefined;
        if(reply.vectors&&!job.signal.aborted)job.resolve(reply.vectors);
        else job.reject();
      }
      this.dispatch();
    });
  }
  async encode(inputs:string[],signal:AbortSignal){
    signal.throwIfAborted();
    if(!inputs.length||inputs.length>16||this.queue.length>=8||Date.now()<this.cooldown)
      throw Error('Local encoder busy');
    if(!this.worker)this.start();
    return new Promise<Float32Array[]>((resolve,reject)=>{
      // Keep this request alive while waiting for IPC, but do not pin idle servers.
      const timer=setTimeout(()=>job.abort(),45000);
      const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',job.abort)};
      const job:Job={id:++this.sequence,inputs:[...inputs],signal,
        resolve:v=>{cleanup();resolve(v)},reject:()=>{cleanup();reject(Error('Local encoder unavailable'))},
        abort:()=>{
          this.queue=this.queue.filter(entry=>entry!==job);
          job.inputs=[];
          job.reject();
        }};
      signal.addEventListener('abort',job.abort,{once:true});
      this.queue.push(job);
      this.dispatch();
    });
  }
}

let shared:LocalEncoder|undefined;
export function configuredEncoder(){
  const folder=process.env.SNOW_PHONE_MEMORY_MODEL_DIR;
  if(!folder||!isAbsolute(folder))return;
  return shared??=new LocalEncoder(folder);
}
