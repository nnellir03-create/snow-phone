import {repeatedNote} from '../business/note-window.ts';
import {boardPrivacyBoundary,notePrivacyBoundary} from '../policy/privacy.ts';
import {roleEvents,sendContact,skipContact} from './agent-runtime.ts';
import {messageParts,contactBubbles} from '../business/chat-context.ts';
import {outreachContext} from '../context.ts';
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
import {systemPrompt,wakeActivityV1,followUpV1,wakeAgentPromptV1,wakePromptV1,wakeNotePromptV1} from '../prompts.ts';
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
const decision=z.discriminatedUnion('decision',[skipContact,sendContact]);
const noteField=z.string().trim().min(1).refine(s=>!/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\[\]{}`]|:\/\/|www\.|(?:javascript|data|mailto):/iu.test(s));
const noteDecision=z.strictObject({decision:z.literal('note'),title:noteField.max(120),text:noteField.max(400)});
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
    const admission=this.budget?.admission(now,host.zone,role,!!prior,host.managed?.owner===true);
    if(!admission)return;
    const {epoch,idleOnly}=admission;
    // Only an explicitly authorized PRIVATE idle turn can run during quiet hours.
    if(idleOnly&&!host.managed?.grant(role,'idle'))return;
    const today=calendar(host.zone)(now).schedule;
    const row=this.repo.get('char',role),grant=host.grant(role);
    if(!row||!grant||typeof grant!=='string')return;
    const lease=host.activity?.(role);
    if(lease&&lease.observed<=now&&lease.until>now&&lease.until-lease.observed<=90000)return;
    const selected=roleEvents.managed(role,now,s,host,idleOnly,this.events,prior);
    if(!selected)return;
    const {candidate,event,habit,trigger}=selected;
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
    const history=this.history(role);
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
      trigger,activity:event?.summary,records:habit?.items,history:history.flatMap(m=>
        contactBubbles(m.author,m.parts??[m.text]))};
    const context=outreachContext(data,trigger);
    if(!context)return;
    const content=context.request;
    // Notes use the existing idle request only. Never take over a reminder, check-in or event.
    const refused=history.some(m=>m.author==='user'&&(notePrivacyBoundary(m.text)||
      /不要|别(?:写|记|存|留|保存|记录|放|加|把)|不(?:准|许|用|必|想|要|记录)|无需|禁止|保密|只看|只查|仅查看|只读|do not|don['’]t|never|no notes?|off the record|keep (?:this|it) private|read.only/iu.test(m.text)));
    const active=host.managed?.owner&&!event&&!habit&&!follow&&!refused&&p.permissions?.[0]===true&&
      s.idle?.profileRevision===row.revision&&s.idle?.policyEpoch===managed?.epoch&&
      host.managed.grant(role,'idle')&&this.db.prepare(
        "SELECT 1 FROM app_records WHERE domain='remaining-app' AND id='settings' AND deleted=0 AND json_type(payload,'$.behavior4')='true'"
      ).get();
    const noteGrant=active?this.repo.noteGrant(role):undefined;
    const noteAuthor=noteGrant===undefined?undefined:[p.nickname,p.name].map(plain).find(v=>v?.trim())||'Char';
    const fingerprint=digest([epoch,role,grant,noteGrant,noteAuthor,scheduleGrant,...(scope?[row.revision]:[]),host.zone,prefs.revision,event?.revision,candidate.token,s.idle?.token,s.habit?.token,content]);
    return {candidate,event,habit,trigger,noteAuthor,characterActivity:context.payload.characterActivity,content,fingerprint,s,now,interval:prefs.interval};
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
    const budget=scope?AgentBudget.forWake(this.agents.limits,controller):undefined;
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
    const {candidate,event,habit,trigger,content,fingerprint}=before;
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
      const reservation=p.tokens??(snap.protocol==='anthropic-native'?4096:p.contextWindow??65536);
      ticket=this.host.managed?.ticket(role,trigger,token,snap,reservation);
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
      const rules=before.noteAuthor?wakeNotePromptV1:wakePromptV1;
      const send=()=>callModel({agentBudget:budget,url:target(snap.base,snap.protocol,snap.model,false),
        model:snap.model,key:snap.key,protocol:snap.protocol,stream:false,signal,strictSingle:true,onUsage:value=>{if(validTotal)usage=value},
        messages:[{role:'system',content:(scope?rules+' '+wakeAgentPromptV1:rules)+(before.characterActivity&&Object.hasOwn(JSON.parse(context),'characterActivity')?' '+wakeActivityV1:'')+(!habit&&!event&&before.s.idle?.follow?' '+followUpV1:'')},{role:'user',content:context}],
        nativeParameters:{top_k:p.topK,stop:p.stop},
        parameters:{frequency_penalty:p.frequency,presence_penalty:p.presence,temperature:p.temperature,top_p:p.topP,max_tokens:p.tokens},
        onHeaders(){},onProgress(){},transport:async(url,request)=>{
          if(this.db.isTransaction)throw Error('Nested wake dispatch');
          this.repo.transaction(()=>{
            const cur=this.select(role);
            if(!cur||cur.fingerprint!==fingerprint||signal.aborted||!valid())throw Error('Inactive wake');
            const {s,now,interval}=cur;
            this.db.prepare("INSERT INTO wake_runs VALUES(?,?,'sent',?,?,?)")
              .run(role,token,now,id,JSON.stringify({fingerprint,kind:trigger,idle:s.idle?.token,items:habit?.items}));
            if(event)this.events!.occupy(token);
            ticket?.reserve(request.body?.byteLength??0);
            this.budget!.admit(role,token,now,snap,request.body?.byteLength??0,
              p.tokens??(snap.protocol==='anthropic-native'?4096:p.contextWindow??undefined));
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
        try{
          const raw=JSON.parse(output);
          result=before.noteAuthor&&raw?.decision==='note'?noteDecision.parse(raw):decision.parse(raw);
        }catch{finish('failed');return}
        if(result.decision==='skip'){finish('skip');return}
        if(result.decision==='note'){
          if(!before.noteAuthor||!ticket?.current()||!this.db.prepare(
            "SELECT 1 FROM managed_calls WHERE token=? AND role=? AND task='idle' AND state='settled'"
          ).get(token,role)){finish('discarded');return}
          budget?.batch([{name:'create_signed_note',arguments:{},callId:id}]);
          this.saveNote(role,token,id,before.noteAuthor,result,now);
          return finish('saved');
        }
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

  private saveNote(role:string,token:string,id:string,author:string,note:z.infer<typeof noteDecision>,now:number){
    const existing=this.db.prepare('SELECT id FROM notes WHERE deleted=0 ORDER BY ordinal,id').all().map(r=>String(r.id));
    const add=(key:string,value:Record<string,unknown>)=>this.repo.apps.apply(key,
      {action:'edit',kind:'note',id:key,revision:0,value:{id:key,...value}},'wake');
    // Preserve the original single-note archive when creating the first collection.
    if(!existing.length&&!this.db.prepare("SELECT 1 FROM app_records WHERE domain='remaining-app' AND id='notes-present'").get()){
      const row=this.db.prepare("SELECT payload FROM app_records WHERE domain='remaining-app' AND id='note' AND deleted=0").get();
      const body=row&&plain(JSON.parse(String(row.payload)));
      if(body?.trim()){
        const key=randomUUID();
        add(key,{body});
        existing.push(key);
      }
    }
    add(id,{title:note.title,body:note.text,authorName:author,authorRole:role,updatedAt:now,sourceTurn:id,source:'idle'});
    this.repo.apps.orderNotes([id,...existing]);
    this.db.prepare("UPDATE wake_runs SET snapshot=json_set(snapshot,'$.action','note') WHERE role=? AND token=?")
      .run(role,token);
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

  private history(role:string,since?:number,limit=8){
    const history=[];
    if(!limit)return [];
    const rows=this.db.prepare(`SELECT id,payload FROM messages WHERE role_id=? AND deleted=0
      AND author IN ('user','char') AND source_ordinal IS NULL ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT ?`).iterate(role,limit*4);
    for(const r of rows){
      const m=JSON.parse(String(r.payload));
      if(since!==undefined&&(!Number.isSafeInteger(m.createdAt)||m.createdAt<=since||m.createdAt>this.host.now()))continue;
      if(m.revoked||!plain(m.text)||m.kind&&!['voiceMessage','text','habitCheckin','proactive'].includes(m.kind))continue;
      history.push({author:m.author,text:m.text,...(m.author==='user'&&m.bubbleParts?{parts:messageParts(m)}:{}),...since!==undefined&&{source:String(r.id)}});
      if(history.length===limit)break;
    }
    return history;
  }

  private async board(){
    const {host,db,repo}=this,gate=host.managed;
    if(!gate?.owner||this.stop.signal.aborted||!settings(db).enabled)return;
    const date=calendar(host.zone),day=date(host.now()).schedule;
    const record=(domain:string,id:string)=>{
      const row=db.prepare("SELECT payload FROM app_records WHERE domain=? AND id=? AND deleted=0").get(domain,id);
      return row&&JSON.parse(String(row.payload));
    };
    const selected=()=>{
      const plan=record('desktop-note-plan','plan');
      return plain(plan?.day===day&&!plan.attempt?plan.roleId:record('social-settings','selection')?.coupleDesktopRoleId)||host.desktop();
    };
    const role=selected();
    if(!role)return;
    const grant=gate.grant(role,'idle');
    if(!grant)return;
    const exists=(key:string)=>db.prepare("SELECT 1 FROM managed_calls WHERE token=?").get(key);
    let claimed:string|undefined;
    const read=()=>{
      if(this.stop.signal.aborted||!settings(db).enabled||selected()!==role||gate.grant(role,'idle')!==grant||
        date(host.now()).schedule!==day)return;
      const plan=record('desktop-note-plan','plan');
      const window=repo.life.noteWindow(role,'desktop',host.zone,host.now());
      if(!window.available)return;
      const row=repo.get('char',role);
      if(!row)return;
      const profile=JSON.parse(row.payload);
      // A blank same-day plan is a pending or uncertain foreground request. Never retry it.
      if(claimed&&(plan?.day!==day||plan.roleId!==role||plan.text||plan.attempt!==claimed))return;
      if(plan?.day===day&&plan.attempt==='desktop-note-'+day)return;
      if(plan?.day===day&&!claimed&&!plan.attempt){
        if(plan.roleId!==role||typeof plan.text!=='string'||!plan.text.trim()||!Number.isInteger(plan.minute)||plan.minute<0||plan.minute>1439)return;
        if(db.prepare("SELECT payload FROM desktop_notes WHERE deleted=0 AND role_id=?").all(role)
          .some(row=>{const note=JSON.parse(String(row.payload));return note.text===plan.text&&Number.isSafeInteger(note.createdAt)&&date(note.createdAt).schedule===day}))return;
        const [h,m]=new Intl.DateTimeFormat('en-GB',{timeZone:host.zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(host.now())).split(':').map(Number);
        if(h!*60+m!<plan.minute)return;
        return {profile,draft:plan.text};
      }
      const previous=db.prepare("SELECT payload FROM desktop_notes WHERE deleted=0 AND role_id=?").all(role)
        .reduce((last,row)=>Math.max(last,Number(JSON.parse(String(row.payload)).createdAt)||0),0);
      const prefs=settings(db),rows=this.history(role,previous,prefs.history??32);
      const latest=rows.find(m=>m.author==='user'),source=latest?.source;
      if(!source||rows.some(m=>m.author==='user'&&boardPrivacyBoundary(m.text)))return;
      const history=rows.reverse().map(({author,text})=>({author,text}));
      const payload={day,...wakeContext(db,role,profile,prefs.language,history),...window.recent.length&&{recentDesktopNotes:window.recent},
        history:rows.flatMap(m=>contactBubbles(m.author,m.parts??[m.text]))};
      const fitted=outreachContext(payload,'idle');
      if(!fitted?.payload.history?.some(m=>(m as {author:string}).author==='user'))return;
      return {profile,content:fitted.request,source,history};
    };
    const initial=read();
    if(!initial)return;
    const token='desktop-note-'+digest([role,initial.source]);
    const fingerprint=digest(initial);
    let memoryCurrent=()=>true;
    const valid=()=>{repo.assertActive();const value=read();return value&&digest(value)===fingerprint&&memoryCurrent()};
    let text=initial.draft;
    if(!text){
      if(exists(token)||!initial.content)return;
      const snap=this.models.snapshot(),p=snap.parameters;
      const bound=p.tokens??(snap.protocol==='anthropic-native'?4096:p.contextWindow??undefined);
      if(!bound&&gate.read()?.p.risk!=='explicit-unlimited')return;
      const reservation=bound??65536;
      const ticket=gate.ticket(role,'idle',token,snap,reservation);
      ticket.preflight();
      const signal=AbortSignal.any([this.stop.signal,AbortSignal.timeout(35000)]);
      const recall=await this.memory?.activityRecall(role,initial.history,signal);
      const content=recall&&withWakeRead(initial.content,{kind:'memory.read',value:recall.value});
      if(content&&recall)memoryCurrent=recall.valid;
      text=await abortable(callModel({url:target(snap.base,snap.protocol,snap.model,false),model:snap.model,
        key:snap.key,protocol:snap.protocol,signal,stream:false,strictSingle:true,transport:ticket.wrap(this.transport),
        messages:[{role:'system',content:systemPrompt('desktop-note',{})},{role:'user',content:content??initial.content}],
        nativeParameters:{top_k:p.topK,stop:p.stop},
        parameters:{frequency_penalty:p.frequency,presence_penalty:p.presence,temperature:p.temperature,top_p:p.topP,max_tokens:p.tokens},
        onHeaders(){},onProgress(){},onDispatch:bytes=>repo.transaction(()=>{
          if(signal.aborted||exists(token)||!valid())throw Error('Stale board input');
          ticket.reserve(bytes);
          const revision=db.prepare("SELECT revision FROM app_records WHERE domain='desktop-note-plan' AND id='plan'").get()?.revision;
          repo.life.mutate(randomUUID(),[{domain:'desktop-note-plan',id:'plan',role,expectedRevision:Number(revision??0),
            action:'save',payload:{day,roleId:role,attempt:token}}]);
          claimed=token;
        })}),signal);
      if(signal.aborted||!ticket.current()||!db.prepare("SELECT 1 FROM managed_calls WHERE token=? AND role=? AND state='settled'").get(token,role))return;
    }
    const checked=decision.safeParse({decision:'send',text});
    if(!checked.success||checked.data.decision!=='send')return;
    const note=checked.data.text.slice(0,120);
    repo.transaction(()=>{
      if(!valid()||repeatedNote(note,repo.life.noteWindow(role,'desktop',host.zone,host.now()).recent))return;
      repo.life.mutate(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role,expectedRevision:0,action:'save',
        payload:{roleId:role,author:initial.profile.name||'Char',text:note,createdAt:host.now()}}]);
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
      await this.board();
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
