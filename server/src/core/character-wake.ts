import type {ManagedBudget} from '../business/managed-budget.ts';
import {WakeEvents,type EventHost} from '../business/wake-events.ts';
import {WakeBudget,nativeTotalValid,type Protection} from '../business/wake-budget.ts';
import type {Usage} from '../contracts.ts';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {hosts,settings,readControl,saveControl,confirmed,pending,type WakeHost} from '../business/wake-repository.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {callModel,target,DirectFailure} from '../b1/client.ts';
import {abortable,readBody,type Transport} from '../upstream.ts';
import {wakeScope,wakeContext,withWakeRead} from './wake-context.ts';
import {AgentBudget,AgentGate} from './agent-resources.ts';
import {classify} from './app-tool-policy.ts';
import {readRoleCalendar} from './app-tool-executor.ts';
import type {MemoryService} from '../memory/service.ts';
import {wakeActivityV1,followUpV1,wakeAgentPromptV1,wakePromptV1} from '../prompts.ts';
import {activeSchedule,calendar} from './daily-input.ts';

export type WakeOptions=WakeHost&{
  managed?:ManagedBudget;
  events?:EventHost;
  protection?:Protection;
  zone:string;drained:boolean;verifiedHead?:ReturnType<ProfileRepository['watermark']>;
  // Grant changes on every disable/re-enable, ownership transfer and role replacement.
  grant:(role:string)=>string|undefined;
  scheduleGrant?:(role:string)=>string|undefined;
  activity?:(role:string)=>{observed:number;until:number}|undefined;
  attach?:(worker:CharacterWake)=>void;
};
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const decision=z.discriminatedUnion('decision',[
  z.strictObject({decision:z.literal('skip')}),
  z.strictObject({decision:z.literal('send'),text:z.string().trim().min(1).max(300)
    .refine(s=>!/[<>\u0000-\u001f\u007f\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s))})
]);
const plain=(v:unknown)=>typeof v==='string'?v:undefined;

export class CharacterWake{
  private db;
  private verified=false;
  private events?:WakeEvents;
  private budget?:WakeBudget;
  private stop=new AbortController();
  private running?:Promise<void>;
  constructor(private repo:ProfileRepository,private models:ConfigRepository,private transport:Transport,private host:WakeOptions,
    private agents=new AgentGate(),private memory?:MemoryService){
    const tip=repo.watermark(),proof=host.verifiedHead;
    this.verified=!!(host.drained&&tip&&proof&&tip.generation===proof.generation&&
      tip.sequence===proof.sequence&&tip.digest===proof.digest);
    this.db=repo.enableWake();
    hosts.set(this.db,host);
    if(this.verified&&host.protection)this.budget=new WakeBudget(repo,this.db,host.protection);
    if(this.budget&&host.events&&!host.protection?.legacyFixture)
      this.events=new WakeEvents(repo,this.db,host.events,r=>host.grant(r));
  }
  receive(cap:symbol,raw:string){
    const now=this.host.now();
    if(!this.host.events?.adapters.has(cap))return 'denied';
    if(!this.events||this.stop.signal.aborted||this.db.isTransaction||!this.budget?.observe(now,this.host.zone))return 'paused';
    return this.events.accept(cap,raw,now);
  }
  setEnabled(enabled:boolean){this.budget?.switch(enabled)}
  resume(){this.budget?.resume()}

  private select(role:string,prior?:{event?:{token:string};s:ReturnType<typeof readControl>}){
    const host=this.host,now=host.now(),s=readControl(this.db,role),prefs=settings(this.db);
    if(!this.verified||this.stop.signal.aborted||!prefs.enabled||!Number.isSafeInteger(now)||now<s.high||
      !prior&&now<s.cool||!host.zone||!/^[a-z]/i.test(host.zone))return;
    const epoch=this.budget?.epoch(now,host.zone,role,!!prior);
    if(epoch===undefined)return;
    const today=calendar(host.zone)(now).schedule;
    const row=this.repo.get('char',role),grant=host.grant(role);
    if(!row||!grant||typeof grant!=='string')return;
    const lease=host.activity?.(role);
    if(lease&&lease.observed<=now&&lease.until>now&&lease.until-lease.observed<=90000)return;
    if(prior){
      // Reconstruct the occupied candidate only for commit validation. New input invalidates the response.
      if(s.idle&&s.idle.token!==prior.s.idle?.token||s.habit?.token!==prior.s.habit?.token&&s.habit)return;
      s.idle=prior.s.idle;s.habit=prior.s.habit;
    }
    const h=s.habit;
    const habit=h&&h.due<=now&&now<h.until&&role===host.desktop()?h:undefined;
    const event=habit||prior&&!prior.event?undefined:this.events?.pick(role,now,prior?.event?.token);
    if(this.events?.blocked(role)||prior?.event&&!event)return;
    const candidate=habit??event??s.idle;
    if(!candidate||candidate.due>now||now>=candidate.until||candidate.tries>=2||now<candidate.retry)return;
    if(habit){
      const queue=pending(this.db,role);
      if(!habit.items.every(i=>queue.updates?.[i.day]?.[i.field]===i.value&&confirmed(this.db,i.day,i.field,i.value)))return;
    }else if(!event&&(!s.idle||!this.db.prepare("SELECT 1 FROM messages WHERE id=? AND role_id=? AND author='user' AND deleted=0 AND NOT COALESCE(json_extract(payload,'$.revoked'),0)")
      .get(s.idle.id,role)))return;
    const p=JSON.parse(row.payload);
    const managed=this.host.managed?.read(),agent=managed?.p.agent;
    const scope=wakeScope(agent,role,this.host.managed?.owner);
    if(scope){
      if(!scope?.send||p.permissions?.[0]!==true||scope.read==='memory.read'&&p.permissions?.[13]!==true)return;
      if(!event&&((habit??s.idle)?.profileRevision!==row.revision||(habit??s.idle)?.policyEpoch!==managed?.epoch))return;
    }
    const history=[];
    const rows=this.db.prepare(`SELECT payload FROM messages WHERE role_id=? AND deleted=0
      AND author IN ('user','char') AND source_ordinal IS NULL ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 32`).all(role);
    for(const r of rows){
      const m=JSON.parse(String(r.payload));
      if(m.revoked||!plain(m.text)||m.kind&&!['voiceMessage','text','habitCheckin','proactive'].includes(m.kind))continue;
      history.push({author:m.author,text:m.text});
      if(history.length===8)break;
    }
    if(!habit&&!event&&!history.length)return;
    history.reverse();
    const follow=!habit&&!event?s.idle?.follow:undefined;
    let followUp;
    if(follow){
      if(follow.zone!==host.zone)return;
      const original=(id:string)=>this.db.prepare(`SELECT json_extract(payload,'$.text') AS body FROM messages
        WHERE role_id=? AND id=? AND author='user' AND deleted=0 AND revision=1 AND source_ordinal IS NULL
        AND NOT COALESCE(json_extract(payload,'$.revoked'),0)`).get(role,id)?.body;
      const request=original(follow.source),update=original(follow.update);
      if(typeof request!=='string'||typeof update!=='string')return;
      followUp={request,update:follow.update===follow.source?undefined:update,due:new Date(follow.due).toISOString(),zone:host.zone};
    }
    const scheduleGrant=host.scheduleGrant?.(role);
    const characterActivity=scheduleGrant?activeSchedule(this.db,role,host.zone,now,today):undefined;
    const data={characterActivity,followUp,...wakeContext(this.db,role,p,prefs.language,history),today,
      trigger:habit?'habit':event?'event':'idle',activity:event?.summary,records:habit?.items,history};
    if(Buffer.byteLength(JSON.stringify(data))>16384)data.insights=undefined;
    if(Buffer.byteLength(JSON.stringify(data))>16384)data.characterActivity=undefined;
    // Optional lore must not displace the last turn or suppress an otherwise valid wake.
    if(Buffer.byteLength(JSON.stringify(data))>16384)data.worldbook=undefined;
    while(history.length>1&&Buffer.byteLength(JSON.stringify(data))>16384)history.shift();
    if(Buffer.byteLength(JSON.stringify(data))>16384)data.character.userPersona=undefined;
    if((habit||event)&&Buffer.byteLength(JSON.stringify(data))>16384)history.length=0;
    const content=JSON.stringify(data);
    if(Buffer.byteLength(content)>16384||!habit&&!event&&!history.length)return;
    const fingerprint=digest([epoch,role,grant,scheduleGrant,...(scope?[row.revision]:[]),host.zone,prefs.revision,event?.revision,candidate.token,s.idle?.token,s.habit?.token,content]);
    return {candidate,event,habit,characterActivity:data.characterActivity,content,fingerprint,s,now,interval:prefs.interval};
  }

  private async run(role:string){
    const before=this.select(role);
    if(!before)return;
    const agent=this.host.managed?.read()?.p.agent;
    const scope=wakeScope(agent,role,this.host.managed?.owner);
    // Without a permissible effect, do not spend a request or touch private context.
    if(scope&&!scope.send)return;
    const controller=new AbortController();
    const signal=AbortSignal.any([this.stop.signal,controller.signal,AbortSignal.timeout(35000)]);
    const budget=scope?new AgentBudget({...this.agents.limits,modelCalls:1,toolCalls:Math.min(this.agents.limits.toolCalls,2)},controller):undefined;
    let release:(()=>void)|undefined;
    try{
      if(scope){
        release=await this.agents.acquire(role,signal,false);
        if(this.select(role)?.fingerprint!==before.fingerprint)return;
      }
      await this.decide(role,before,signal,budget,scope);
    }finally{budget?.close();release?.();}
  }

  private async decide(role:string,before:NonNullable<ReturnType<CharacterWake['select']>>,signal:AbortSignal,
    budget?:AgentBudget,scope?:{read?:'calendar.read'|'memory.read';send:boolean}){
    const {candidate,event,habit,content,fingerprint}=before;
    const token=candidate.token,id='wake-'+digest([role,token]);
    let valid=()=>true;
    let sent=false,output:string;
    let ticket:ReturnType<ManagedBudget['ticket']>|undefined;
    let usage:Usage|undefined,validTotal=true;
    const finish=(state:string)=>{
      if(this.db.prepare("UPDATE wake_runs SET state=? WHERE role=? AND token=? AND state='sent'")
          .run(state,role,token).changes){
        if(event)this.events!.finish(token,state);
        this.budget!.finish(token,state,usage);
      }
    };
    try{
      const snap=this.models.snapshot(),p=snap.parameters;
      ticket=this.host.managed?.ticket(role,habit?'habit':event?'event':'idle',token,snap,Math.min(512,p.tokens??256));
      let context=content;
      if(scope&&budget){
        if(!ticket)return;
        ticket.preflight();
        signal.throwIfAborted();
        if(scope.read){
          const day=calendar(this.host.zone)(before.now).schedule;
          let value:unknown;
          if(scope.read==='calendar.read'){
            const args={startDate:day,endDate:day,limit:3};
            if(classify('get_calendar_events',args).risk!==2)return;
            budget.batch([{callId:token,name:'get_calendar_events',arguments:args}]);
            const stamp=this.repo.life.calendarStamp(role);
            value=readRoleCalendar(this.repo,role,args);
            valid=()=>calendar(this.host.zone)(this.host.now()).schedule===day&&this.repo.life.calendarStamp(role)===stamp;
          }else if(!event&&!habit&&before.s.idle&&this.memory){
            budget.batch([{callId:token,name:'recall_character_memory',arguments:{}}]);
            const recall=await abortable(this.memory.wakeRecall(role,before.s.idle.id,content,signal,()=>{
              ticket!.preflight();
              return !signal.aborted&&this.select(role)?.fingerprint===fingerprint;
            }),signal);
            if(recall){valid=recall.valid;value=recall.value;}
          }
          if(!valid()||!ticket.current()||this.select(role)?.fingerprint!==fingerprint)return;
          if(value!==undefined){
            budget.result(value);
            const enriched=withWakeRead(content,{kind:scope.read,value});
            if(!enriched)return;
            context=enriched;
          }
        }
      }
      const send=()=>callModel({agentBudget:budget,url:target(snap.base,snap.protocol,snap.model,false),
        model:snap.model,key:snap.key,protocol:snap.protocol,stream:false,signal,strictSingle:true,onUsage:value=>{if(validTotal)usage=value},
        messages:[{role:'system',content:(scope?wakePromptV1+' '+wakeAgentPromptV1:wakePromptV1)+(before.characterActivity&&Object.hasOwn(JSON.parse(context),'characterActivity')?' '+wakeActivityV1:'')+(!habit&&!event&&before.s.idle?.follow?' '+followUpV1:'')},{role:'user',content:context}],
        nativeParameters:{top_k:p.topK,stop:p.stop},
        parameters:{frequency_penalty:p.frequency,presence_penalty:p.presence,temperature:p.temperature,top_p:p.topP,max_tokens:Math.min(512,p.tokens??256)},
        onHeaders(){},onProgress(){},transport:async(url,request)=>{
          if(this.db.isTransaction)throw Error('Nested wake dispatch');
          this.repo.transaction(()=>{
            const cur=this.select(role);
            if(!cur||cur.fingerprint!==fingerprint||signal.aborted||!valid())throw Error('Inactive wake');
            const {s,now,interval}=cur;
            this.db.prepare("INSERT INTO wake_runs VALUES(?,?,'sent',?,?,?)")
              .run(role,token,now,id,JSON.stringify({fingerprint,kind:habit?'habit':event?'event':'idle',idle:s.idle?.token,items:habit?.items}));
            if(event)this.events!.occupy(token);
            ticket?.reserve(request.body?.byteLength??0);
            this.budget!.admit(role,token,now,snap,request.body?.byteLength??0);
            s.high=now;s.cool=now+interval;
            if(!s.idle?.follow||!habit&&!event)delete s.idle;
            if(habit)delete s.habit;
            saveControl(this.db,role,s);
          });
          sent=true;
          const response=await (ticket?.wrap(this.transport)??this.transport)(url,request);
          if(!response.ok||!response.body||snap.protocol==='openai-compatible')return response;
          // Inspect the original non-streaming envelope under the same limit as callModel.
          // Forward the exact bytes without a second upstream request.
          const bytes=await readBody(response,256*1024,signal);
          validTotal=nativeTotalValid(snap.protocol,bytes);
          return new Response(Uint8Array.from(bytes),{status:response.status,headers:response.headers});
        }});
      output=await abortable(scope?(await import('../b1/sdk-single-tool.ts')).wakeDecision(snap.model,signal,send):send(),signal);
    }catch(error){
      this.repo.transaction(()=>{
        if(sent){finish(error instanceof DirectFailure?'failed':'unknown');return}
        if(event||ticket)return;
        const cur=this.select(role);
        if(cur?.fingerprint!==fingerprint)return;
        cur.candidate.tries++;
        cur.candidate.retry=cur.now+60000;
        cur.s.high=cur.now;
        saveControl(this.db,role,cur.s);
      });
      return;
    }
    try{
      this.repo.transaction(()=>{
        if(!this.db.prepare("SELECT 1 FROM wake_runs WHERE role=? AND token=? AND state='sent'").get(role,token))return;
        const now=this.host.now();
        if(signal.aborted||!valid()||ticket&&!ticket.current()||!this.budget?.observe(now,this.host.zone)||this.select(role,before)?.fingerprint!==fingerprint){finish('discarded');return}
        let result;
        try{result=decision.parse(JSON.parse(output))}catch{finish('failed');return}
        if(result.decision==='skip'){finish('skip');return}
        if(scope){
          if(!scope.send||!ticket?.current()||!this.db.prepare("SELECT 1 FROM managed_calls WHERE token=? AND role=? AND state='settled'").get(token,role)){
            finish('discarded');return;
          }
          budget!.batch([{name:'send_proactive_message',arguments:{},callId:id}]);
        }
        const message={id,role,author:'char',kind:habit?'habitCheckin':'proactive',text:result.text,createdAt:now};
        if(habit)this.repo.life.mutate(randomUUID(),[],{role,id,message,consumed:habit.items});
        else this.repo.conversations.appendLinkedMessage(role,id,message);
        finish('saved');
      });
    }catch{
      // The message transaction rolled back. Retain the full reservation and
      // count the storage failure, unlike an explicit policy discard.
      usage=undefined;
      this.repo.transaction(()=>finish('failed'));
    }
  }

  private expire(role:string){
    const now=this.host.now(),s=readControl(this.db,role);
    if(!Number.isSafeInteger(now)||now<s.high||!s.habit&&!s.idle||now===s.high)return;
    this.repo.transaction(()=>{
      const current=readControl(this.db,role);
      if(now<=current.high)return;
      if(current.habit&&now>=current.habit.until)delete current.habit;
      if(current.idle&&now>=current.idle.until)delete current.idle;
      current.high=now;
      saveControl(this.db,role,current);
    });
  }

  tick(){
    if(this.running)return this.running;
    this.running=Promise.resolve().then(async()=>{
      if(!this.verified||this.stop.signal.aborted)return;
      this.repo.assertActive();
      if(!this.budget?.observe(this.host.now(),this.host.zone))return;
      const now=this.host.now();
      this.events?.sweep(now);
      const rows=this.db.prepare("SELECT role FROM wake_control ORDER BY role").all();
      if(this.events){
        const priority=(role:string)=>{
          const habit=readControl(this.db,role).habit;
          if(habit&&habit.due<=now&&habit.until>now&&this.events!.desktopPriority(role,()=>this.host.desktop()))return 0;
          return this.events!.pick(role,now)?.until??Infinity;
        };
        // Evaluate permissions once per role here, never inside the sort comparator.
        const ranks=new Map(rows.map(row=>[row.role,priority(String(row.role))]));
        rows.sort((a,b)=>ranks.get(a.role)!-ranks.get(b.role)!);
      }
      for(const row of rows){
        if(this.stop.signal.aborted)return;
        this.repo.assertActive();
        if(this.events?.blocked(String(row.role)))continue;
        try{this.expire(String(row.role));await this.run(String(row.role))}catch{this.repo.assertActive()}
      }
    }).finally(()=>{this.running=undefined});
    return this.running;
  }
  register(app:FastifyInstance){
    let timer:NodeJS.Timeout|undefined;
    const poll=()=>{void this.tick().catch(()=>app.log.warn('Wake polling paused'))};
    app.addHook('onReady',async()=>{poll();timer=setInterval(poll,60000).unref()});
    app.addHook('preClose',async()=>{clearInterval(timer);this.stop.abort();await this.running});
    this.host.attach?.(this);
  }
}
