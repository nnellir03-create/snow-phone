import {fork,type ChildProcess} from 'node:child_process';
import {existsSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';

// The account release mounts dist read-only. Developer installations keep the
// optional worker outside dist and opt in with an explicit model directory.
const bundledWorker=fileURLToPath(new URL('../memory-runtime/encoder.mjs',import.meta.url));
const bundled=existsSync(bundledWorker);
const workerPath=bundled?bundledWorker:fileURLToPath(new URL('../../memory-runtime/encoder.mjs',import.meta.url));
const modelPath=fileURLToPath(new URL('../memory-runtime/e5',import.meta.url));
const packagedModel=bundled&&['model_qint8_avx512_vnni.onnx','tokenizer.json','tokenizer_config.json']
  .every(file=>existsSync(join(modelPath,file)))?modelPath:undefined;

export type Encoder={version:string;dimensions:number;
  prime?:()=>void;
  encode:(inputs:string[],signal:AbortSignal,background?:boolean,beforeDispatch?:()=>void)=>Promise<Float32Array[]>};
type Job={id:number;inputs:string[];signal:AbortSignal;resolve:(v:Float32Array[])=>void;
  reject:()=>void;abort:()=>void;background:boolean;beforeDispatch?:()=>void};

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
  // Opening a chat can reuse cached vectors after the CPU process has exited.
  // Load only the weights. Never queue a dummy query or retain user text.
  prime(){
    if(Date.now()<this.cooldown)return;
    if(!this.worker)this.start();
    else if(this.ready&&!this.running)this.dispatch();
  }
  private dispatch(){
    if(this.running||!this.ready||!this.worker)return;
    clearTimeout(this.watchdog);
    // Give chat the next CPU slot, even when several accounts are warming.
    const foreground=this.queue.findIndex(job=>!job.background);
    const job=this.queue.splice(Math.max(foreground,0),1)[0];
    if(!job){
      this.watchdog=setTimeout(()=>this.close(),300000).unref();
      return;
    }
    try{job.signal.throwIfAborted();job.beforeDispatch?.()}
    catch{job.abort();this.dispatch();return}
    job.beforeDispatch=undefined;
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
    const child=fork(workerPath,['--isolated-encoder',this.folder],{env,execArgv:[],serialization:'advanced',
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
  async encode(inputs:string[],signal:AbortSignal,background=false,beforeDispatch?:()=>void){
    signal.throwIfAborted();
    // Keep room for foreground requests while the worker loads its weights.
    if(!inputs.length||inputs.length>16||this.queue.length>=(background?4:8)||Date.now()<this.cooldown)
      throw Error('Local encoder busy');
    if(!this.worker)this.start();
    return new Promise<Float32Array[]>((resolve,reject)=>{
      // Keep this request alive while waiting for IPC, but do not pin idle servers.
      const timer=setTimeout(()=>job.abort(),45000);
      const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',job.abort)};
      const job:Job={id:++this.sequence,inputs:[...inputs],signal,background,beforeDispatch,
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
  const folder=process.env.SNOW_PHONE_MEMORY_MODEL_DIR??packagedModel;
  if(!folder||!isAbsolute(folder))return;
  return shared??=new LocalEncoder(folder);
}
