import {existsSync} from 'node:fs';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import type {FastifyInstance} from 'fastify';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {Transport} from '../upstream.ts';
import {contact,type ModelQueue} from './account-jobs.ts';
import {wakeService} from './wake-service.ts';

export const wakeFile='wake-v2.sqlite3';
type Host={repo:ProfileRepository;models:ConfigRepository;transport:Transport};
type Use=(owner:string,work:(host:Host)=>Promise<void>)=>Promise<void>;

// A background turn can only send a plain, saved message or stay silent.
// Browser-bound actions and device keys never enter this route.
export async function backgroundTick(host:Host,queue:ModelQueue,active:()=>boolean,signal:AbortSignal){
  const {repo,models,transport}=host;
  const wake=wakeService(repo);
  const background=wake?.background();
  if(!background||!wake||!active()||signal.aborted)return;
  for(const {role,idle} of repo.timedSources().roles){
    let sent=false;
    const valid=()=>!signal.aborted&&active()&&background.current(sent);
    if(!valid())return;
    if(!idle||!wake.ready(role,Date.now()))continue;
    const release=await queue.acquire(false,signal);
    try{
      if(!valid())return;
      await background.run(()=>contact({role,zone:background.zone},repo,models,transport,
        ()=>false,valid,undefined,signal,undefined,undefined,undefined,true,true,()=>{sent=true;}));
    }catch{
      // The persisted opportunity cannot be retried after a provider failure.
      if(signal.aborted)return;
    }finally{release();}
  }
}

export async function wakeWorker(app:FastifyInstance,root:string,queue:ModelQueue,use:Use,active:(id:string)=>boolean){
  const enabled=new Set<string>(),jobs=new Map<string,Promise<void>>();
  let started=Date.now();
  const stop=new AbortController();
  const changed=(id:string,on:boolean)=>{if(on)enabled.add(id);else enabled.delete(id);};
  for(const entry of await readdir(root,{withFileTypes:true})){
    if(entry.isDirectory()&&/^[a-f0-9-]{36}$/.test(entry.name)&&existsSync(join(root,entry.name,wakeFile)))
      enabled.add(entry.name);
  }
  function tick(){
    for(const id of enabled){
      if(stop.signal.aborted||jobs.has(id)||!active(id))continue;
      const job=use(id,async host=>{
        const service=wakeService(host.repo);
        if(!service?.backgroundEnabled()){enabled.delete(id);return;}
        service.workerStarted(started);
        await backgroundTick(host,queue,()=>active(id),stop.signal);
      }).catch(()=>{if(!stop.signal.aborted)app.log.warn('Background wake suspended');}).finally(()=>jobs.delete(id));
      jobs.set(id,job);
    }
  }
  let timer:NodeJS.Timeout|undefined;
  app.addHook('onReady',async()=>{started=Date.now();timer=setInterval(tick,30000).unref();});
  app.addHook('preClose',async()=>{
    clearInterval(timer);stop.abort();
    await Promise.allSettled(jobs.values());
  });
  return changed;
}
