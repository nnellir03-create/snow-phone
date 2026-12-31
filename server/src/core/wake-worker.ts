import {existsSync} from 'node:fs';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import type {FastifyInstance} from 'fastify';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {Transport} from '../upstream.ts';
import {dueNotes,evaluateNote} from './independent-notes.ts';
import {contact,type ModelQueue} from './account-jobs.ts';
import {wakeService,WakePaused} from './wake-service.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {outreachContext} from '../context.ts';
import {systemPrompt} from '../prompts.ts';
import {activityContext,invitationHistory} from './activity-context.ts';
import {duringOutreach,invitationMinute,timedEffect} from './agent-runtime.ts';
import {localClock} from './daily-input.ts';
import {decideOutreach} from './sense-tool.ts';

export const wakeFile='wake-v2.sqlite3';
type Host={repo:ProfileRepository;models:ConfigRepository;transport:Transport};
type Use=(owner:string,work:(host:Host)=>Promise<void>)=>Promise<void>;

const invitation=z.strictObject({kind:z.enum(['answer','photo']),question:z.string().trim().min(1).max(500)});
const scene='together-invite-generate';

// A page and the background worker compete for the same daily dispatch receipt.
async function invite({repo,models,transport}:Host,role:string,zone:string,signal:AbortSignal,
  valid:(sent:boolean)=>boolean){
  const clock=localClock(zone),{day,minute}=clock(Date.now());
  if(minute<invitationMinute)return;
  const wake=wakeService(repo),grant=wake?.invitationGrant(role),wakeBudget=wake?.budget(role);
  if(!grant||!wakeBudget)return;
  const effect=timedEffect(repo,role,scene,day);
  if(effect.sent().size)return;
  const read=()=>{
    const source=repo.invitationSource(role,day);
    if(!source)return;
    const bound=invitationHistory(repo,role,source.context.history);
    const {revision,context:{character,responseLanguage},...provenance}=source;
    const context={character,responseLanguage,history:bound.history};
    return {revision,context,stamp:JSON.stringify({...provenance,stamp:bound.stamp,context})};
  };
  const source=read();
  if(!source)return;
  const input=outreachContext(source.context);
  if(!input)return;
  const snap=models.snapshot();
  const evidence=await activityContext(repo,role,input.request,source.context.history,signal,32000);
  let sent=false;
  const validatedSource=()=>{
    const at=clock(Date.now());
    if(signal.aborted||!valid(sent)||!grant()||at.day!==day||at.minute<invitationMinute||
      !evidence.valid()||models.read().revision!==snap.revision)return;
    const latest=read();
    if(latest?.stamp===source.stamp)return latest;
  };
  const current=()=>!!validatedSource();
  if(!current())return;
  const id=randomUUID(),meter=models.bill?.task(scene,snap,{id,role,source:'automatic'});
  let output;
  try{
    output=await decideOutreach({snap,meter,signal,current,transport,wakeBudget,request:evidence.request,
      system:systemPrompt(scene,{}),dispatch:()=>effect.claim('send'),sent(){sent=true;}});
  }catch(error){
    if(error instanceof WakePaused||!current())return;
    // No provider dispatch: suppress the background loop but allow a page to catch up.
    if(!sent){effect.claim('background_failed');return;}
  }
  const latest=validatedSource();
  if(!latest){meter?.result('discarded');return;}
  let value;
  try{value=invitation.parse(JSON.parse((output??'').trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')));}
  catch{value={generationError:'invitation_unavailable'};}
  try{
    repo.social.saveRecord(id,{domain:'couple',role,id:role,expectedRevision:latest.revision,
      value:{invitation:{day,generationAttempted:true,...value}}});
    meter?.result('generationError' in value?'invalid':'saved');
  }catch(error){meter?.result('save_failed');throw error;}
}

// A background turn may deliver a chat message, a desktop note or a couple invitation.
// Browser-bound actions and device keys never enter this route.
export async function backgroundTick(host:Host,queue:ModelQueue,active:()=>boolean,signal:AbortSignal){
  const {repo,models}=host;
  const wake=wakeService(repo);
  const background=wake?.background();
  if(!background||!wake||!active()||signal.aborted)return;
  const transport=wake.monitor(host.transport);
  const monitored={repo,models,transport};
  const {roles,couple}=repo.timedSources();
  let position=0;
  async function processRole({role,idle}:typeof roles[number]){
    if(!wake||!background)return;
    let sent=false;
    const valid=()=>!signal.aborted&&active()&&background.current(sent,role);
    if(!valid())return;
    if(!idle||!wake.workerReady(role,Date.now()))return;
    const release=await queue.acquire(false,signal);
    try{
      if(!valid()||!wake.workerReady(role,Date.now()))return;
      const limit=repo.contactLimit();
      const format=limit>1?{limit,texting:true,media:[]}:undefined;
      await background.run(()=>contact({role,zone:background.zone,format},repo,models,transport,
        ()=>false,valid,undefined,signal,undefined,undefined,undefined,true,true,()=>{sent=true;}));
    }catch{
      // The persisted opportunity cannot be retried after a provider failure.
      if(signal.aborted)return;
    }finally{release();}
  }
  async function runRoles(){
    while(position<roles.length&&!signal.aborted)await processRole(roles[position++]!);
  }
  await Promise.all([runRoles(),runRoles()]);
  if(!wake.invitationReady(Date.now())||!background.current()||signal.aborted||!active())return;
  // Existing invitations get first use of the shared request budget.
  await runInvitation();
  for(const {role,contact} of roles){
    if(!contact)continue;
    for(const task of dueNotes(repo,role,Date.now())){
      const release=await queue.acquire(false,signal);
      try{
        await background.run(()=>evaluateNote(monitored,task,signal,sent=>active()&&background.current(sent)));
      }catch{
        // A failed note must not cancel the other channel.
        if(signal.aborted)return;
      }finally{release();}
    }
  }
  async function runInvitation(){
    if(!wake||!background||!wake.invitationReady(Date.now())||!couple||!wake.enabled(couple.role)||!active()||signal.aborted||!background.current())return;
    const {role}=couple;
    const at=localClock(background.zone)(Date.now());
    if(at.minute<invitationMinute||couple.invitation?.day===at.day&&couple.invitation.question||
      timedEffect(repo,role,scene,at.day).sent().size)return;
    const release=await queue.acquire(false,signal);
    try{
      if(!active()||signal.aborted||!background.current())return;
      await background.run(()=>duringOutreach(repo,role,'exclusive',stop=>
        invite(monitored,role,background.zone,AbortSignal.any([stop,signal]),sent=>active()&&background.current(sent))));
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
