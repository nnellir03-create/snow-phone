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

const manage=z.strictObject({action:z.enum(['status','summary','pairing','unpair'])});
const decision=z.strictObject({proactiveActions:z.literal(true).optional(),mcp:z.literal(true).optional(),voiceCall:z.literal(true).optional(),role:z.string().min(1).max(128),zone:z.string().min(1).max(80).refine(zone=>{
  try{new Intl.DateTimeFormat('en',{timeZone:zone});return true}catch{return false}
})});
export class SenseAccess {
  constructor(private hub:SenseHub,private owner:string,private profiles:ProfileRepository,
    private active:(req:FastifyRequest)=>boolean){}
  bind(req:FastifyRequest,turn:string,expected?:string){
    const role=this.profiles.senseTurnRole(turn);
    if(!role||expected&&expected!==role)return;
    return this.reader(req,role,()=>this.profiles.senseTurnRole(turn)===role);
  }
  outreach(req:FastifyRequest,role:string){
    const candidate=this.profiles.senseCandidate(role);
    if(candidate)return this.reader(req,role,()=>this.profiles.senseCandidate(role)?.key===candidate.key);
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
  register(app:FastifyInstance,access:LocalAccess,repo:ConfigRepository,transport:Transport,memory?:MemoryService,plugins?:PluginSource){
    app.post('/api/v1/b2/sense',async req=>{
      access.authorize(req);
      return this.hub.manage(this.owner,parse(manage,req.body).action,req);
    });
    app.post('/api/v1/b2/sense-contact',async(req,reply)=>{
      access.authorize(req);
      const {role,zone,...options}=parse(decision,req.body);
      const device=this.hub.find(this.owner);
      const reader=device&&this.outreach(req,role);
      if(!device||!reader)return {};
      if(device.journal.isDeciding(role))return {handled:true};
      const stop=new AbortController();
      reply.raw.once('close',()=>stop.abort());
      const current=()=>this.active(req)&&device===this.hub.find(this.owner)&&!stop.signal.aborted;
      const response=await device.journal.decide(role,async(events,valid,attempt)=>{
        const result=await decideSense(role,zone,events,this.profiles,repo,transport,memory,
          ()=>valid()&&current(),stop.signal,reader,attempt,options.mcp&&options.proactiveActions?
            {...options,owner:access.authorizedSession(req).id}:options,plugins);
        if(!current())return fail(409,'sense_access_revoked');
        return {...result,handled:true};
      });
      return response??{};
    });
  }
}
