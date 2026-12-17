import {createHash,randomUUID} from 'node:crypto';
import {fail} from '../contracts.ts';
import {abortable} from '../upstream.ts';
import type {AuditSink} from './app-tool-audit.ts';
import type {Risk} from './app-tool-policy.ts';

type Reservation={digest:string;state:'waiting'|'sent'|'done'|'unknown';expires:number};
type Intent={
  confirmation?:object;generation?:'forum'|'optional_image'|'garden';targetDigest?:string;recipient?:'user';
  role:string;bindingId:string;revision:number;connectionId:string;turnId:string;attemptId:string;
  name:string;risk:Risk;args:Record<string,unknown>;deadline:number;
};
type Challenge=Intent&{id:string;digest:string;version:string};
export type SyntheticToolSecurity={
  audit?:AuditSink;
  version?:(role:string)=>string;
  confirm?:(challenge:Readonly<Challenge>,signal:AbortSignal)=>Promise<{id:string;digest:string;approved:boolean}>;
};

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// One instance per isolated host. No browser API can mint or redeem a decision.
export class AppToolGuard{
  private readonly writes=new Map<string,Reservation>();
  constructor(private readonly host:SyntheticToolSecurity){}

  async reserve(intent:Intent,signal:AbortSignal,expires:number){
    signal.throwIfAborted();
    const {confirm,version}=this.host;
    if(!confirm||!version)return fail(403,'tool_confirmation_required');
    const now=Date.now();
    if(intent.deadline<=now||expires<=now)return fail(409,'tool_confirmation_stale');
    // One write per role and business turn, including other pages and retries.
    const key=hash([intent.role,intent.turnId]);
    const digest=hash([intent.name,Object.entries(intent.args).sort(([a],[b])=>a.localeCompare(b))]);
    for(const [id,item] of this.writes)if(item.state==='done'&&item.expires<=now)this.writes.delete(id);
    const previous=this.writes.get(key);
    if(previous)return fail(409,previous.digest===digest?'tool_duplicate_write':'tool_write_conflict');
    if(this.writes.size>=1024)return fail(429,'tool_guard_capacity');
    const current=version(intent.role);
    if(!current)return fail(409,'tool_confirmation_stale');
    const entry:Reservation={digest,state:'waiting',expires};
    this.writes.set(key,entry);
    try{
      const id=randomUUID();
      const deadline=Math.min(now+60_000,intent.deadline,expires);
      const challenge={...intent,id,deadline,version:current,digest:hash([id,intent,deadline,current])};
      const decision=await abortable(confirm(structuredClone(challenge),signal),signal);
      if(decision?.approved!==true||decision.id!==id||decision.digest!==challenge.digest)
        return fail(403,'tool_confirmation_denied');
      const verify=()=>{
        signal.throwIfAborted();
        if(Date.now()>=deadline||version(intent.role)!==current)return fail(409,'tool_confirmation_stale');
      };
      verify();
      return {
        dispatch(){
          verify();
          if(entry.state!=='waiting')return fail(409,'tool_duplicate_write');
          entry.state='sent';
        },
        verify,
        settle:(success:boolean)=>{
          if(entry.state==='waiting'&&this.writes.get(key)===entry){entry.state='done';this.writes.delete(key);}
          else if(entry.state==='sent')entry.state=success?'done':'unknown';
        }
      };
    }catch(error){
      this.writes.delete(key);
      throw error;
    }
  }
}
