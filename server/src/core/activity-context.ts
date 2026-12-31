import {contactBubbles,contactSources} from '../business/chat-context.ts';
import {activityHistory,activityProjection,declinesActivityLookup} from '../memory/scene-context.ts';
import {settings} from '../business/wake-repository.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {canonicalDigest} from '../business/operation.ts';
import type {MemoryService} from '../memory/service.ts';

// The HTTP handlers and the background timer share this exact account host.
// No role ID or text is cached across accounts or requests.
const services=new WeakMap<ProfileRepository,MemoryService>();
export function bindActivityMemory(memory:MemoryService){
  services.set(memory.writer.repo,memory);
}

// Use the same private scene sources as the foreground invitation. Keep row ids local.
export function invitationHistory(repo:ProfileRepository,role:string,fallback:{author:string;text:string}[]=[]){
  const service=services.get(repo);
  if(!service)return {history:declinesActivityLookup(contactSources(fallback))?[]:fallback};
  const w=service.writer;
  if(!w.active(role))return {history:[]};
  const {read,value}=w.permissions(role);
  if(!read||!value.retrieve||!value.budget)return {history:[]};
  const rows=activityHistory(w,role,settings(w.db).history??12);
  if(!rows)return {history:[]};
  const {visible}=activityProjection(rows,[],Math.min(value.budget,8000));
  return {stamp:canonicalDigest([w.activeSpace(role),value,visible.map(({row})=>[row.id,row.revision])]),
    history:visible.flatMap(({row,messages})=>contactBubbles(row.author==='user'?'user':'char',messages.map(m=>m.text)))};
}

// A page receipt may outlive its HTTP request. Keep only the authorization
// fingerprint, never the query, memory contents or a closed request signal.
export function activityAuthorization(repo:ProfileRepository,role:string){
  const service=services.get(repo);
  if(!service||!service.writer.active(role))return;
  const policy=service.writer.permissions(role);
  if(!policy.read||!policy.value.retrieve)return;
  return canonicalDigest([service.writer.activeSpace(role),service.revision(role),policy]);
}

export async function activityContext(repo:ProfileRepository,role:string,request:string,
    history:readonly {author:string;text:string}[],signal:AbortSignal,limit:number){
  const unchanged={request,valid:()=>true};
  const service=services.get(repo);
  if(!service||!history.length)return unchanged;
  const evidence=await service.activityRecall(role,contactSources(history),signal);
  if(!evidence)return unchanged;
  const input={...JSON.parse(request),characterMemory:evidence.value};
  const enriched=JSON.stringify(input);
  if(Buffer.byteLength(enriched)>limit||input.wake&&Buffer.byteLength(JSON.stringify({...input,wake:undefined}))>32000)
    return unchanged;
  return {request:enriched,valid:evidence.valid};
}
