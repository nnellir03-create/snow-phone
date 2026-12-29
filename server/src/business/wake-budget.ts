import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {Usage} from '../contracts.ts';
import type {ProfileRepository} from './profile-repository.ts';

// Preserve the sealed ledger's historical minimum per attempt.
const minimumCharge=34816;
type Guard={enabled:number;epoch:number;failures:number;high:number;zone:string;boundary:number;
  period:number;next_send:number;policy:string};
type Model={protocol:string;model:string;base:string};
export type Protection={
  // Supplied by the isolated host from independently sealed evidence, not by the page.
  seal:string;
  enabled:boolean;
  tariff:'mock-v1'|'managed-request';
  approvedModel?:(model:Model)=>boolean;
  unlimitedFor?:(role:string)=>boolean;
  managedFixture?:boolean;
  // Only for the pre-existing F2-04 stress fixtures on the reserved mock origin.
  legacyFixture?:boolean;
  interruptedToken?:string;
  dailyUnits?:number;
};
export function wakeSeal(db:DatabaseSync){
  const hash=createHash('sha256');
  for(const [table,key] of [['wake_guard','id'],['wake_cost','token'],['wake_runs','role,token'],['wake_control','role'],['wake_events','id'],['wake_states','object'],['wake_receipts','id']] as const){
    hash.update(table);
    if(db.prepare('SELECT 1 FROM sqlite_schema WHERE type=\'table\' AND name=?').get(table))
      for(const row of db.prepare('SELECT * FROM '+table+' ORDER BY '+key).iterate())hash.update(JSON.stringify(row));
  }
  return hash.digest('hex');
}

function local(zone:string,now:number){
  if(typeof zone!=='string'||!/^[A-Za-z]/.test(zone)||!Number.isSafeInteger(now)||now<=0)return;
  try{
    const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
    const date=(at:number)=>{
      const p=Object.fromEntries(fmt.formatToParts(at).map(x=>[x.type,x.value]));
      return {day:p.year+'-'+p.month+'-'+p.day,hour:Number(p.hour)};
    };
    const {day,hour}=date(now);
    return {quiet:hour>=23||hour<8,next:()=>{
      // Find the real local day boundary, including short/long days and skipped midnight.
      let lo=now,hi=now+48*3600000;
      if(date(hi).day===day)throw Error('Unverified day boundary');
      while(hi-lo>1){
        const mid=lo+Math.floor((hi-lo)/2);
        if(date(mid).day===day)lo=mid;else hi=mid;
      }
      return hi;
    }};
  }catch{return}
}

// Native adapters may normalize malformed totals to undefined. Only a genuinely
// absent total may be inferred from the two independently validated counts.
export function nativeTotalValid(protocol:string,bytes:Uint8Array){
  try{
    const data=JSON.parse(Buffer.from(bytes).toString('utf8'));
    const gemini=protocol==='gemini-native';
    const usage=gemini?data.usageMetadata:data.usage??data.message?.usage;
    const field=gemini?'totalTokenCount':'total_tokens';
    if(!usage||typeof usage!=='object')return false;
    if(!Object.hasOwn(usage,field))return true;
    const total=usage[field];
    return Number.isSafeInteger(total)&&total>0&&total===(gemini?
      usage.promptTokenCount+usage.candidatesTokenCount:usage.input_tokens+usage.output_tokens);
  }catch{return false}
}

export class WakeBudget{
  private readonly policy:string;
  private readonly limit:number;
  private readonly fixture:boolean;
  private valid=false;
  constructor(private repo:ProfileRepository,private db:DatabaseSync,private proof:Protection){
    this.fixture=proof.legacyFixture===true;
    this.limit=proof.dailyUnits??(this.fixture?minimumCharge*32:174080);
    this.policy=JSON.stringify([proof.tariff,this.fixture,this.limit]);
    if((proof.tariff!=='mock-v1'&&!(proof.tariff==='managed-request'&&proof.approvedModel&&!this.fixture&&!proof.managedFixture))||!Number.isSafeInteger(this.limit)||this.limit<0||
      !this.fixture&&this.limit>174080||wakeSeal(db)!==proof.seal)return;
    repo.transaction(()=>{
      // An earlier scheduler's attempts without a certified ledger are never free.
      if(db.prepare('SELECT 1 FROM wake_runs r LEFT JOIN wake_cost c ON c.token=r.token AND c.role=r.role WHERE c.token IS NULL LIMIT 1').get())return;
      const old=this.guard();
      if(!old){
        if(db.prepare('SELECT 1 FROM wake_cost LIMIT 1').get())return;
        db.prepare("INSERT INTO wake_guard VALUES(1,?,1,0,0,'',0,0,0,?)").run(proof.enabled===true?1:0,this.policy);
      }else if(old.policy!==this.policy)return;
      const active=db.prepare("SELECT token FROM wake_runs WHERE state='sent'").get();
      if(active&&active.token===proof.interruptedToken){
        db.prepare("UPDATE wake_runs SET state='unknown' WHERE token=?").run(proof.interruptedToken!);
        db.exec('UPDATE wake_guard SET failures=failures+1');
      }
      if(proof.enabled!==true)db.exec('UPDATE wake_guard SET enabled=0,epoch=epoch+1 WHERE enabled=1');
      this.valid=true;
    });
  }
  private guard(){return this.db.prepare('SELECT * FROM wake_guard WHERE id=1').get() as Guard|undefined}
  // Trusted operator actions only. Reopening does not clear the failure lock.
  switch(enabled:boolean){
    if(!this.valid)throw Error('Unverified wake budget');
    this.repo.transaction(()=>this.db.prepare('UPDATE wake_guard SET enabled=?,epoch=epoch+1').run(enabled===true?1:0));
  }
  resume(){
    if(!this.valid)throw Error('Unverified wake budget');
    this.repo.transaction(()=>this.db.exec('UPDATE wake_guard SET failures=0,epoch=epoch+1 WHERE failures>=3'));
  }
  observe(now:number,zone:string){
    if(!this.valid||this.db.prepare('PRAGMA query_only').get()?.query_only!==0)return false;
    const time=local(zone,now);
    if(!time)return false;
    return this.repo.transaction(()=>{
      const g=this.guard();
      if(!g||g.policy!==this.policy||now<g.high)return false;
      let boundary=g.boundary,period=g.period;
      if(zone!==g.zone){
        // Carry the original quota to the later of both next midnights.
        boundary=Math.max(boundary,time.next(),g.zone?local(g.zone,now)!.next():0);
      }else if(now>=boundary){
        boundary=time.next();period++;
      }
      if(g.high!==now||g.zone!==zone)this.db.prepare(
        'UPDATE wake_guard SET high=?,zone=?,boundary=?,period=?,epoch=epoch+(zone<>?)')
        .run(now,zone,boundary,period,zone);
      return true;
    });
  }
  admission(now:number,zone:string,role:string,commit:boolean,privateOwner:boolean){
    if(!this.valid)return;
    const g=this.guard(),time=local(zone,now);
    if(!g||!g.enabled||g.policy!==this.policy||!time||(time.quiet&&!privateOwner)||now<g.high||zone!==g.zone||
      now>=g.boundary||g.failures>=(this.fixture?32:3))return;
    if(!commit){
      if(now<g.next_send||this.db.prepare("SELECT 1 FROM wake_runs WHERE state='sent'").get())return;
      const r=this.db.prepare(`SELECT count(*) AS total,coalesce(sum(role=?),0) AS per_role,
        coalesce(sum(charged),0) AS used FROM wake_cost WHERE period=?`).get(role,g.period)!;
      const unlimited=this.proof.tariff==='managed-request'&&this.proof.unlimitedFor?.(role)===true;
      if(!unlimited&&(Number(r.total)>=(this.fixture?32:5)||Number(r.per_role)>=(this.fixture?32:2)||
        Number(r.used)+minimumCharge>this.limit))return;
    }
    return {epoch:g.epoch,idleOnly:time.quiet};
  }
  admit(role:string,token:string,now:number,model:Model,bytes:number,output:number|undefined){
    // mock-v1 counts at most one input token per serialized byte, including all protocol fields.
    if(!this.db.isTransaction||bytes<=0||bytes>32768||(this.proof.tariff==='managed-request'?!this.proof.approvedModel?.(model):
      !(model.model==='mock'||this.proof.managedFixture&&model.model==='mock-alt')||
      !(new URL(model.base).origin==='https://wake.example'||this.proof.managedFixture&&model.base==='https://second.example/')||!['openai-compatible','gemini-native','anthropic-native'].includes(model.protocol)))
      throw Error('Unverified wake pricing');
    const g=this.guard()!;
    const unlimited=this.proof.tariff==='managed-request'&&this.proof.unlimitedFor?.(role)===true;
    // Only the synthetic, sealed mock or explicitly unlimited owner can lack an output bound.
    if(output===undefined&&!unlimited&&!this.fixture)throw Error('Unknown wake allowance');
    const reserve=Math.max(minimumCharge,bytes+4*(output??0));
    const used=this.db.prepare('SELECT coalesce(sum(charged),0) AS n FROM wake_cost WHERE period=?').get(g.period)!;
    if(!unlimited&&Number(used.n)+reserve>this.limit)throw Error('Wake allowance exhausted');
    this.db.prepare('INSERT INTO wake_cost VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)')
      .run(token,role,g.period,model.protocol,model.model,this.proof.tariff==='managed-request'?new URL(model.base).hostname:'wake.example',bytes,reserve,reserve);
    this.db.prepare('UPDATE wake_guard SET high=?,next_send=?').run(now,now+60000);
  }
  finish(token:string,state:string,usage?:Usage){
    const {input,output,total}=usage??{};
    if(typeof input==='number'&&Number.isSafeInteger(input)&&input>0&&input<=32768&&
      typeof output==='number'&&Number.isSafeInteger(output)&&output>0&&output<=128000&&
      (total===undefined||total===input+output)){
      this.db.prepare('UPDATE wake_cost SET input=?,output=?,charged=? WHERE token=?')
        .run(input,output,input+4*output,token);
    }
    if(state==='saved'||state==='skip')this.db.exec('UPDATE wake_guard SET failures=0');
    else if(state!=='discarded')this.db.exec('UPDATE wake_guard SET failures=failures+1');
  }
}
