import {chatFormat} from './contact-format.ts';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail,parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {MemoryService} from '../memory/service.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {Transport} from '../upstream.ts';
import {query} from './sense-tool.ts';
import type {SenseHub} from './sense-device.ts';
import type {PluginSource} from './plugin-agent.ts';
import {decideSense} from './sense-decision.ts';
import {idleSlot,type IdleClaim} from './account-jobs.ts';
import {duringOutreach,roleEvents,timedEffect} from './agent-runtime.ts';
import {wakeService} from './wake-service.ts';

const manage=z.strictObject({action:z.enum(['status','summary','pairing','unpair'])});
const decision=z.strictObject({independent:z.literal(true).optional(),format:chatFormat.optional(),inlineGeneration:z.literal(true).optional(),openedAt:z.int().positive().optional(),habitAt:z.int().positive().optional(),proactiveActions:z.literal(true).optional(),mcp:z.literal(true).optional(),voiceCall:z.literal(true).optional(),role:z.string().min(1).max(128),zone:z.string().min(1).max(80).refine(zone=>{
  try{new Intl.DateTimeFormat('en',{timeZone:zone});return true}catch{return false}
})});
export class SenseAccess {
  constructor(private hub:SenseHub,private owner:string,private profiles:ProfileRepository,
    private active:(req:FastifyRequest)=>boolean){}
  private dispatched(role:string,checkClaim=true){
    const wake=wakeService(this.profiles);
    return (id:string,receivedAt:number)=>{
      if(wake?.senseAllowed(role,receivedAt)===false)return true;
      if(!checkClaim)return false;
      const effects=timedEffect(this.profiles,role,'sense-contact',id).sent();
      return effects.has('send')||effects.has('closed');
    };
  }
  due(role:string,openedAt:number):boolean{
    const device=this.hub.peek(this.owner);
    return !!device&&!!roleEvents.sense(this.profiles,role)&&
      device.journal.due(role,openedAt,this.dispatched(role));
  }
  bind(req:FastifyRequest,turn:string,expected?:string){
    const role=this.profiles.senseTurnRole(turn);
    if(!role||expected&&expected!==role)return;
    return this.reader(req,role,()=>this.profiles.senseTurnRole(turn)===role);
  }
  outreach(req:FastifyRequest,role:string){
    const event=roleEvents.sense(this.profiles,role);
    if(event)return this.reader(req,role,event.current);
  }
  private reader(req:FastifyRequest,role:string,granted:()=>boolean){
    const device=this.hub.find(this.owner);
    if(!device)return;
    const verify=()=>{
      if(!this.active(req)||!granted()||this.hub.find(this.owner)!==device)
        return fail(403,'sense_access_revoked');
    };
    let live=false;
    return {role,verify,read:async(args:unknown,signal:AbortSignal)=>{
      verify();
      const {category,mode,hours,endingHoursAgo}=parse(query,args);
      const journal=device.journal;
      const started=Date.now();
      let receivedAt:number|undefined;
      if(mode==='live'&&!live){
        live=true;
        receivedAt=await journal.refresh(category==='body'?'heart':'location',signal);
        signal.throwIfAborted();
        verify();
      }
      const records=journal.read(category,hours??24,mode!=='history',endingHoursAgo);
      const fresh=receivedAt!==undefined&&receivedAt>=started&&records.some(r=>Date.parse(r.measuredAt)===receivedAt&&
        (category==='location'?!!r.data.place||r.data.home!==undefined:r.source==='ble'&&r.data.heartRate!==undefined));
      return {category,status:!records.length?'unavailable':fresh?'live':'recorded',records};
    }};
  }
  register(app:FastifyInstance,access:LocalAccess,repo:ConfigRepository,transport:Transport,memory?:MemoryService,plugins?:PluginSource,claim?:IdleClaim,singleDecision=false){
    const service=wakeService(this.profiles);
    if(service)service.sweepSense=(role,openedAt,denied)=>{
      const device=this.hub.peek(this.owner);
      if(!device||!roleEvents.sense(this.profiles,role))return;
      const rejected=new Set<string>();
      device.journal.settle(role,openedAt,(id,at,covered)=>{
        const kind=covered?'policy_suppressed':denied(at);
        if(!kind)return false;
        // Save only an opaque per-role receipt. A repeated device sync after
        // re-pairing must not assign a new arrival time to a muted event.
        const effect=timedEffect(this.profiles,role,'sense-contact',id);
        if(!effect.sent().has('send')&&effect.claim('closed'))rejected.add(kind);
        return true;
      });
      return rejected;
    };
    app.post('/api/v1/b2/sense',async req=>{
      access.authorize(req);
      return this.hub.manage(this.owner,parse(manage,req.body).action,req);
    });
    app.post('/api/v1/b2/sense-contact',async(req,reply)=>{
      access.authorize(req);
      if(reply.raw.destroyed)return {};
      const {role,zone,habitAt,openedAt,independent,...options}=parse(decision,req.body);
      const wake=wakeService(this.profiles);
      const device=this.hub.find(this.owner);
      const reader=device&&this.outreach(req,role);
      if(!device||!reader)return {};
      if(device.journal.isDeciding(role))return {handled:true,busy:true};
      const habit=habitAt===undefined?undefined:roleEvents.habit(this.profiles,role,habitAt,openedAt);
      if(habitAt!==undefined&&!habit)return fail(409,'stale_habit_checkin');
      const stop=new AbortController();
      reply.raw.once('close',()=>stop.abort());
      return await duringOutreach(this.profiles,role,independent?'sense':'exclusive',async superseded=>{
        const signal=AbortSignal.any([stop.signal,superseded]);
        const current=()=>this.active(req)&&device===this.hub.find(this.owner)&&!signal.aborted;
        if(!current())return {};
        wake?.settleSense(role,openedAt??0);
        if(wake?.canSense(role)===false)return {};
        let sent=false;
        const response=await device.journal.decide(role,async(events,valid,attempt)=>{
          const now=Date.now(),idle=!independent&&claim&&!wake?.enabled(role)?roleEvents.idle(this.profiles,role):undefined;
          const due=idle?.state;
          const slot=due&&idleSlot(due,now,openedAt);
          const reserved=claim&&due&&slot!==undefined&&claim(due.key,slot,due.interval);
          const eligible=()=>valid()&&current()&&(!reserved||idle!.current())&&(!habit||habit.current());
          attempt.failure='unsent';
          const run=!independent&&singleDecision&&!habit?wake?.takeWithSense(role,now,openedAt??0):undefined;
          try{
            const tools=habit?{}:options.mcp?{...options,owner:access.authorizedSession(req).id}:{format:options.format};
            // Reserve the exact observations and check-in together, after the last grant check.
            const dispatch=singleDecision?()=>this.profiles.transaction(()=>{
              for(const {id} of events)if(!timedEffect(this.profiles,role,'sense-contact',id).claim('send'))throw Error('duplicate_observation');
              if(habit&&!habit.dispatch())throw Error('duplicate_checkin');
              return true;
            }):undefined;
            const result=await decideSense(role,zone,events,this.profiles,repo,transport,memory,
              eligible,signal,habit?undefined:reader,attempt,{...tools,independent,idle:!!reserved,habit:habit?.state.records,dispatch,run},plugins,singleDecision);
            if(!current())return fail(409,'sense_access_revoked');
            // If nothing fit the joint prompt, leave the mandatory check-in to
            // its original path. Never do this for a sent or uncertain request.
            if(habit&&!result.message&&attempt.failure==='unsent'&&eligible())return {};
            if(reserved&&typeof reserved!=='boolean'&&!result.message&&attempt.failure!=='unsent'&&eligible())reserved.skip();
            return {...result,handled:true};
          }finally{
            sent=attempt.failure!=='unsent';
            if(reserved&&typeof reserved!=='boolean'&&!sent)reserved.release();
            if(run)run.finish(attempt.result??'failed');
            else if(attempt.sentAt!==undefined&&wake?.enabled(role))wake.finishSense(role,attempt.sentAt,attempt.result??'failed',independent);
          }
        },openedAt,this.dispatched(role,singleDecision));
        // A stale observation drops the reply, not the fact that the model was called.
        return response??(sent?{handled:true}:{});
      })??{handled:true,busy:true};
    });
  }
}
