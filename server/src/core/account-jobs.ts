import {chatFormat,contactFields,contactFormat} from './contact-format.ts';
import {pluginAgent,type PluginSource} from './plugin-agent.ts';
import {backgroundFailure,WakePaused,wakeService,type WakeService} from './wake-service.ts';
import {readWakeReply,wakeGuidance,wakeRequest} from './wake-model.ts';
import {accountAgents,duringOutreach,roleEvents,sendContact,skipContact} from './agent-runtime.ts';
import {outreachContext} from '../context.ts';
import {activityContext} from './activity-context.ts';
import {chatZone,sparkFact} from '../business/chat-spark.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {decideOutreach,type SenseReader} from './sense-tool.ts';
import {outreachTime} from './time-tool.ts';
import {declinesTrail} from './app-tool-policy.ts';
import {outreachApps} from './outreach-apps.ts';
import {repeatedNote} from '../business/note-window.ts';
import {declinesCall,boardPrivacyBoundary} from './tool-selection.ts';
import {bodyInterrupted,type Transport} from '../upstream.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {ServiceError} from '../contracts.ts';
import {wakeHeartV1,wakePromptV1,amberWakeV1,amberPrivateV1,autonomousWakeV1,outreachPromptsV2,desktopChatNoteV1} from '../prompts.ts';
import type {AmberModel} from './amber-model.ts';

type ChatSlot={release:()=>void;resume:(signal:AbortSignal)=>Promise<()=>void>};
const chatSlots=new WeakMap<import('node:http').IncomingMessage,ChatSlot>();

// A browser daily tool can need the last slot even when other chats are queued for its parent role.
async function withoutModelSlot<T>(request:import('node:http').IncomingMessage,signal:AbortSignal,work:()=>Promise<T>){
  const slot=chatSlots.get(request);
  if(!slot)return work();
  slot.release();
  const result=await work();
  signal.throwIfAborted();
  if(chatSlots.get(request)!==slot)throw new DOMException('Chat closed','AbortError');
  const release=await slot.resume(signal);
  if(chatSlots.get(request)!==slot||signal.aborted){
    release();
    signal.throwIfAborted();
    throw new DOMException('Chat closed','AbortError');
  }
  slot.release=release;
  return result;
}
export {withoutModelSlot as waitForDaily};

export async function acquireChatRole(request:import('node:http').IncomingMessage,agents:ReturnType<typeof accountAgents>,
  role:string,signal:AbortSignal){
  if(!agents.mustWait(role)||!chatSlots.has(request))return agents.acquire(role,signal);
  let unlock:(()=>void)|undefined;
  try{
    return await withoutModelSlot(request,signal,async()=>unlock=await agents.acquire(role,signal));
  }catch(error){
    unlock?.();
    throw error;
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
    if(signal.aborted){release();signal.throwIfAborted();}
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
const ask=z.strictObject({independent:z.literal(true).optional(),format:chatFormat.optional(),openedAt:z.int().positive().optional(),inlineGeneration:z.literal(true).optional(),proactiveActions:z.literal(true).optional(),role:z.string().min(1).max(128),zone:z.string().max(80),mcp:z.literal(true).optional(),voiceCall:z.literal(true).optional()});
const formatted=sendContact.extend(contactFields);
const invitation=formatted.extend({amberAction:z.literal('invite').optional()});
export type IdleClaim=(key:string,time:number,interval:number)=>boolean|{release():void;skip():void};
export function duringContact<T>(repo:ProfileRepository,role:string,run:(signal:AbortSignal)=>Promise<T>){
  return accountAgents(repo).duringContact(role,run);
}
export function scheduledIdle(time:number,interval:number,now:number){
  return interval&&time<=now?now-(now-time)%interval:time;
}
export function idleSlot({time,interval}:{time:number;interval:number},now:number,openedAt=0){
  const slot=scheduledIdle(time,interval,now);
  if(slot>openedAt&&slot<=now)return slot;
}
function backgroundSaveReason(error:unknown){
  if(error instanceof ServiceError){
    if(error.status===409)return 'conflict';
    if(error.status===401||error.status===403)return 'permission';
    if(error.status===400||error.status===413)return 'invalid_data';
    if(error.status===408||error.status===504)return 'timeout';
  }
  if(error instanceof Error&&'code' in error&&error.code==='ERR_SQLITE_ERROR'&&'errcode' in error&&typeof error.errcode==='number'){
    // SQLite extended result codes keep the primary code in the low byte.
    const primary=error.errcode&255;
    if([5,6,8,10,13,14].includes(primary))return 'storage';
    if(primary===19)return 'invalid_data';
  }
  return 'unknown';
}
export async function contact(input:unknown,repo:ProfileRepository,models:ConfigRepository,transport:Transport,
  claim:IdleClaim,valid:()=>boolean,read?:(role:string)=>SenseReader|undefined,signal?:AbortSignal,amber?:AmberModel,owner?:string,plugins?:PluginSource,singleDecision=false,
  background=false,accepted?:()=>void){
  const task=ask.parse(input);
  return await duringOutreach(repo,task.role,'idle',async stop=>{
    const wake=wakeService(repo),now=Date.now();
    if(!valid()||signal?.aborted)return {};
    const enabled=wake?.enabled(task.role);
    if(background&&!enabled)return {};
    if(enabled&&(!repo.contactCandidate(task.role)||!wake!.ready(task.role,now)))return {};
    const run=enabled?wake!.take(task.role,now,task.openedAt??0,background):undefined;
    if(enabled&&!run)return {};
    let outcome='failed',response:Response|undefined;
    try{
      const observed:Transport=async(url,request)=>{
        try{return response=await transport(url,request);}
        catch(error){
          if(run)outcome=run.reserved()?'unknown':'not_sent';
          throw error;
        }
      };
      const result=await idleContact(task,repo,models,observed,claim,valid,read,
        signal?AbortSignal.any([signal,stop]):stop,amber,owner,plugins,singleDecision,run,accepted,background);
      outcome='message' in result?'send':run?.outcome??'skip';
      if(background&&'message' in result&&result.message){
        const message=z.strictObject({id:z.uuid(),role:z.literal(task.role),author:z.literal('char'),
          kind:z.literal('proactive'),text:z.string().min(1).max(task.format?16000:300),createdAt:z.int().positive()}).parse(result.message);
        if(!valid()||stop.aborted||signal?.aborted){outcome='discarded';return {};}
        try{
          const following='following' in result?result.following??[]:[];
          const messages=[message.text,...following].map((text,i)=>{
            const id=i?randomUUID():message.id;
            return {id,profile:{...message,id,text,...(following.length&&{deliveryId:message.id})}};
          });
          repo.conversations.saveMessages(task.role,message.id,{action:'append',messages});
        }catch(error){
          outcome='save_failed';
          try{models.bill?.result(message.id,'save_failed',false,backgroundSaveReason(error));}
          catch{/* Preserve the original write error. */}
          throw error;
        }
        outcome='saved';
        try{models.bill?.result(message.id,'saved');}
        catch{/* A missing acknowledgement must not invalidate a committed message. */}
      }
      if(background&&'board' in result&&result.board&&valid()&&!stop.aborted&&!signal?.aborted){
        const {sourceTurn,text}=result.board;
        const window=repo.life.noteWindow(task.role,'desktop',task.zone);
        if(window.available&&!repeatedNote(text,window.recent)&&repo.boardSource(task.role,boardPrivacyBoundary)===sourceTurn){
          const profile=JSON.parse(repo.get('char',task.role)!.payload);
          repo.life.mutate(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role:task.role,action:'save',expectedRevision:0,
            payload:{roleId:task.role,author:profile.name||profile.nickname||'Char',sourceTurn,text,createdAt:Date.now()}}]);
        }
      }
      if('heart' in result&&result.heart){
        const {heart,...rest}=result;
        return {...rest,...wake?.rememberHeart(task.role,heart,'message' in result?result.message?.createdAt:undefined)};
      }
      return result;
    }catch(error){
      if(error instanceof WakePaused){outcome='paused';return {};}
      if(response&&bodyInterrupted(response)&&run?.reserved())outcome='unknown';
      if(background&&response)outcome=backgroundFailure(response.status)??outcome;
      throw error;
    }finally{run?.finish(run.outcome==='invalid'?'invalid':outcome);}
  })??{};
}
async function idleContact({role,zone,independent,format,mcp,voiceCall,proactiveActions,inlineGeneration,openedAt}:z.infer<typeof ask>,repo:ProfileRepository,
  models:ConfigRepository,transport:Transport,claim:IdleClaim,valid:()=>boolean,read:((role:string)=>SenseReader|undefined)|undefined,
  signal:AbortSignal,amber?:AmberModel,owner?:string,plugins?:PluginSource,singleDecision=false,
  run?:ReturnType<WakeService['take']>,accepted?:()=>void,background=false){
  const now=Date.now();
  const event=roleEvents.idle(repo,role);
  if(!event||signal.aborted||!valid())return {};
  const {key,interval,context,timeAware,recent=context.history??[]}=event.state;
  const board=background?repo.life.noteWindow(role,'desktop',zone,now):undefined;
  const sourceTurn=board?.available&&!recent.some(m=>m.author==='user'&&boardPrivacyBoundary(m.text))?repo.boardSource(role,boardPrivacyBoundary):undefined;
  // Only the most recent scheduled check is eligible. Never replay missed ticks.
  const scheduled=run?run.opportunity.at:idleSlot(event.state,now,openedAt);
  if(scheduled===undefined)return {};
  const displayTime=(timeZone:string)=>new Intl.DateTimeFormat('en-GB',{timeZone,dateStyle:'full',timeStyle:'short'}).format(now);
  const localTime=timeAware?displayTime(zone):undefined;
  const id=randomUUID();
  const payload={localTime,trigger:'idle',...context,...sourceTurn&&board?.recent.length&&{recentDesktopNotes:board.recent},...(format?.stickers&&{stickers:format.stickers})};
  const projection=run&&wakeRequest(payload,run.turn,48000);
  const input=run?projection:outreachContext(payload);
  if(!input)return {};
  let {request}=input;
  let bar=amber?.snapshot(role,id,'proactive');
  if(bar){
    const withBar=JSON.stringify({...input.payload,amber:bar.context});
    if(Buffer.byteLength(withBar)<=(run?48000:32000)&&
      (!run||Buffer.byteLength(JSON.stringify({...input.payload,wake:undefined,amber:bar.context}))<=32000))request=withBar;
    else bar=undefined;
  }
  const evidence=await activityContext(repo,role,request,context.history??[],signal,run?48000:32000);
  request=evidence.request;
  const offerBar=bar?.canInvite&&!recent.slice(-4).some(m=>m.author==='user'&&declinesTrail(m.text));
  const snap=models.snapshot();
  const meter=models.bill?.task('account-wake',snap,{id,role,source:'idle'});
  const reserved=run?true:claim(key,scheduled,interval);
  if(!reserved)return {};
  const current=roleEvents.eligible(signal,()=>{
    const at=Date.now();
    return valid()&&evidence.valid()&&(!run||run.current())&&(!bar||bar.current())&&due(scheduled,at,0)&&at-now<86400000&&models.read().revision===snap.revision;
  },event,{zone,now});
  const style=contactFormat(format,recent);
  let dispatched=false,output:string,invited=false,invitedToBar=false,senseUsed=false;
  const voice=mcp&&voiceCall&&!recent.slice(-4).some(m=>m.author==='user'&&declinesCall(m.text))?
    ()=>{invited=true;}:undefined;
  let apps:ReturnType<typeof outreachApps>|undefined;
  try{
    if(!current())return {};
    // An optional topic cannot create a wake, displace another context item
    // or change the existing authorization and budget gates.
    if(repo.chatSparks&&chatZone.safeParse(zone).success){
      const snapshot=repo.chatSparks(zone,now,{role});
      // A travelling device may show a different time from the account day.
      const showTime=timeAware&&(snapshot.zone===zone||displayTime(snapshot.zone)===localTime);
      const chatSpark=sparkFact(snapshot,showTime?now:undefined);
      if(chatSpark){
        const enriched={...JSON.parse(request),chatSpark};
        const text=JSON.stringify(enriched);
        if(Buffer.byteLength(text)<=(run?48000:32000)&&
            (!run||Buffer.byteLength(JSON.stringify({...enriched,wake:undefined}))<=32000))request=text;
      }
    }
    const history=recent;
    apps=mcp?outreachApps(repo,role,zone,now,owner&&proactiveActions?
      {owner,history,...singleDecision&&{inlineGeneration:!!inlineGeneration}}:undefined,owner):undefined;
    const pluginTurn=mcp?pluginAgent(plugins,role,current,true,
      history.slice(-4).filter(m=>m.author==='user').map(m=>m.text)):undefined;
    const clock=timeAware?outreachTime(now,zone,current):undefined;
    const prompt=singleDecision&&mcp?outreachPromptsV2.idle:wakePromptV1;
    const system=format||run?autonomousWakeV1(!!bar,!!offerBar&&!mcp,!!format)+(run?wakeGuidance(run.turn):''):
      offerBar&&!mcp?amberWakeV1:bar?prompt+amberPrivateV1.shared:prompt;
    const reader=read?.(role);
    const tracked=independent&&reader?{...reader,read:(...args:Parameters<SenseReader['read']>)=>{
      senseUsed=true;
      return reader.read(...args);
    }}:reader;
    output=await decideOutreach({snap,meter,signal,current,transport,request,system:system+style.prompt+wakeHeartV1+(sourceTurn?desktopChatNoteV1:''),wakeBudget:run,sent(){dispatched=true;accepted?.();}},
      tracked,clock,mcp?{validateFormat:choice=>!!style.parse(choice),voice,apps,plugins:pluginTurn,bar:offerBar?()=>{invitedToBar=true;}:undefined}:undefined,
      singleDecision?history:undefined);
    dispatched=true;
  }finally{
    if(!dispatched&&typeof reserved!=='boolean')reserved.release();
  }
  if(!current()){meter?.result('discarded');return {};}
  let decision;
  try{decision=readWakeReply(output,run?.turn,true,background);}catch(error){
    if(run)run.outcome='invalid';
    meter?.result('invalid');throw error;
  }
  const {answer:parsed,command}=decision;
  const note=sourceTurn&&'desktopNote' in decision&&decision.desktopNote?{board:{sourceTurn,text:decision.desktopNote}}:{};
  if(skipContact.safeParse(parsed).success){
    if(run&&!run.turn.complete(command,projection?.shownMissed)){meter?.result('discarded');return {};}
    if(run)run.outcome='skip';
    meter?.result('skipped');
    if(typeof reserved!=='boolean')reserved.skip();
    return {...note,...decision.heart&&{heart:decision.heart}};
  }
  const result=(offerBar&&!mcp?invitation:formatted).safeParse(parsed);
  const rendered=result.success&&style.parse(result.data);
  if(!result.success||!rendered){if(run)run.outcome='invalid';meter?.result('invalid');return {};}
  // Revalidate the pending action before an invitation acquires any state.
  const delivery=apps?.delivery?.(id,Date.now());
  if(apps?.delivery&&!delivery){
    meter?.result('skipped');
    if(typeof reserved!=='boolean')reserved.skip();
    return {};
  }
  if(run&&!run.turn.complete(command,projection?.shownMissed)){meter?.result('discarded');return {};}
  const amberCard=bar&&offerBar&&!invited&&(invitedToBar||!mcp&&'amberAction' in result.data&&result.data.amberAction==='invite')?bar.invite():undefined;
  const message={id,role,author:'char',kind:'proactive',text:rendered.text,createdAt:Date.now(),...(amberCard?{amberCard}:{})};
  meter?.result('pending');
  return {message,...independent&&{senseUsed},...note,...(decision.heart&&{heart:decision.heart}),...rendered.extras,...delivery,...(invited&&!amberCard?{voiceCall:true}:{})};
}
