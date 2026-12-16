import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {ProfileRepository} from './profile-repository.ts';
import {readControl,saveControl,settings} from './wake-repository.ts';

const minute=60000;
const hash=(...data:unknown[])=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const valid=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
type Source='alpha'|'beta';
type Policy={sources:Source[];family:string;ttl:number;delay:number;mode:'pulse'|'state'|'record';limit:number;version:number};
const registry=new Map<string,Policy>([
  ['pulse',{sources:['alpha'],family:'activity',ttl:30,delay:0,mode:'pulse',limit:12,version:1}],
  ['echo',{sources:['beta'],family:'activity',ttl:10,delay:0,mode:'pulse',limit:12,version:1}],
  ['status',{sources:['alpha','beta'],family:'status',ttl:30,delay:10000,mode:'state',limit:12,version:1}],
  ['audit',{sources:['alpha'],family:'audit',ttl:5,delay:0,mode:'record',limit:8,version:1}]
]);
// The isolated host owns capabilities. Neither identity nor routing is part of the wire data.
// Epochs are non-reusable, including after any revoked grant is restored.
export type EventHost={
  adapters:ReadonlyMap<symbol,Source>;
  binding:(source:Source,type:string,cap:symbol)=>{scope:string;object:string;roles:readonly string[];
    sourceEpoch:string;typeEpoch:string;version:number}|undefined;
};
type Row={id:string;source:Source;kind:string;role:string;grant_hash:string;deadline:number;
  due:number;state:string;revision:number;token:string;size:number};
type Input={id:string;type:string;at:number;seq?:number;active?:boolean};
function decode(raw:string):Input|undefined{
  if(typeof raw!=='string'||raw.length>512||Buffer.byteLength(raw)>512)return;
  let v;
  try{v=JSON.parse(raw)}catch{return}
  if(!v||!valid(v.id)||!valid(v.type)||!Number.isSafeInteger(v.at)||v.at<=0)return;
  const state=v.type==='status';
  if(state&&(!Number.isSafeInteger(v.seq)||v.seq<1||typeof v.active!=='boolean'))return;
  const keys=state?['active','at','id','seq','type']:['at','id','type'];
  if(Object.keys(v).sort().join()!==keys.join())return;
  return v;
}
const unavailable=Symbol('authorization unavailable');
export class WakeEvents{
  private paused=new Set<string>();
  blocked(role:string){return this.paused.has(role)}
  // Only host callbacks are fallible per binding. SQL and authority failures must escape.
  private lookup<T>(read:()=>T):T|typeof unavailable{
    try{return read()}catch(error){
      this.repo.assertActive();
      if(String((error as {code?:string})?.code).includes('SQLITE'))throw error;
      return unavailable;
    }
  }
  constructor(private repo:ProfileRepository,private db:DatabaseSync,private host:EventHost,
    private grant:(role:string)=>string|undefined){}
  desktopPriority(role:string,desktop:()=>string|undefined){
    const owner=this.lookup(desktop);
    if(owner===unavailable)this.paused.add(role);
    return owner===role;
  }
  private resolve(source:Source,type:string,cap:symbol){
    const b=this.lookup(()=>this.host.binding(source,type,cap));
    if(b===unavailable)return unavailable;
    const policy=registry.get(type),prefs=settings(this.db);
    const g=this.db.prepare('SELECT epoch,enabled FROM wake_guard').get();
    if(!policy?.sources.includes(source)||!b||!prefs.enabled||!g?.enabled||
      ![b.scope,b.object,b.sourceEpoch,b.typeEpoch].every(valid)||b.version!==policy.version||
      this.host.adapters.get(cap)!==source)return;
    let role,grant;
    for(const r of [...b.roles].sort()){
      if(!this.repo.get('char',r))continue;
      const value=this.lookup(()=>this.grant(r));
      if(value===unavailable)return unavailable;
      if(value){role=r;grant=value;break}
    }
    if(!role)return;
    const key=hash(b.scope,b.object,policy.family,policy.mode==='state'?source:null);
    const auth=hash(key,source,type,b.sourceEpoch,b.typeEpoch,b.version,role,grant,prefs.revision,g.epoch);
    return {key,auth,role,policy};
  }
  accept(cap:symbol,raw:string,now:number){
    const source=this.host.adapters.get(cap);
    if(!source)return 'denied';
    const v=decode(raw);
    if(!v)return 'invalid';
    if(!v.id.startsWith(source+'-'))return 'denied';
    return this.repo.transaction(()=>{
      const p=registry.get(v.type);
      if(!p?.sources.includes(source))return 'denied';
      const deadline=v.at+p.ttl*minute;
      if(!Number.isSafeInteger(deadline)||now<v.at||now>=deadline)return 'expired';
      const route=this.resolve(source,v.type,cap);
      if(route===unavailable)return 'paused';
      if(!route)return 'denied';
      const {key,auth,role}=route;
      const id=hash(source,v.id),content=hash(key,v.type,v.at,v.seq,v.active);
      const old=this.db.prepare('SELECT content FROM wake_receipts WHERE id=?').get(id);
      if(old)return old.content===content?'duplicate':'conflict';
      const rates=this.db.prepare('SELECT sum(source=?) s,sum(kind=?) k FROM wake_receipts WHERE received>?')
        .get(source,v.type,now-minute)!;
      if(Number(rates.s)>=24||Number(rates.k)>=16)return 'limited';
      const current=this.db.prepare('SELECT * FROM wake_events WHERE activity=? ORDER BY deadline DESC LIMIT 1').get(key) as Row|undefined;
      const same=current&&v.at<current.deadline;
      if(same&&now>=current.deadline)return 'expired';
      const activity=same?current.id:hash(key,v.at);
      const record=(result:string)=>{
        this.db.prepare('INSERT INTO wake_receipts VALUES(?,?,?,?,?,?)').run(id,content,source,v.type,now,activity);
        return result;
      };
      if(p.mode==='record')return record('recorded');
      if(p.mode==='state'){
        const last=this.db.prepare('SELECT * FROM wake_states WHERE object=?').get(key);
        if(last){
          if(v.seq! < Number(last.seq)||v.at<Number(last.at))return 'stale';
          if(v.seq===last.seq)return Number(v.active)===last.active&&v.at===last.at?record('equal'):'conflict';
          if(Number(v.active)===last.active){
            this.db.prepare('UPDATE wake_states SET seq=?,at=? WHERE object=?').run(v.seq!,v.at,key);
            return record('equal');
          }
        }
      }
      const waiting=same&&['waiting','covered'].includes(current.state);
      const size=Buffer.byteLength(raw);
      if(!same){
        const count=this.db.prepare(`SELECT count(*) n,sum(source=?) s,sum(kind=?) k,
          sum(size) total,sum(size*(source=?)) sb,sum(size*(kind=?)) kb FROM wake_events
          WHERE state IN ('waiting','covered','sent')`).get(source,v.type,source,v.type)!;
        if(Number(count.n)>=24||Number(count.s)>=16||Number(count.k)>=p.limit||
          Number(count.total)+size>6144||Number(count.sb)+size>4096||Number(count.kb)+size>3072)return 'full';
      }
      if(p.mode==='state'){
        this.db.prepare(`INSERT INTO wake_states VALUES(?,?,?,?) ON CONFLICT(object)
          DO UPDATE SET seq=excluded.seq,at=excluded.at,active=excluded.active`).run(key,v.seq!,v.at,Number(v.active));
      }
      const state=v.active===false?'covered':'waiting';
      if(same){
        if(p.mode==='state'){
          // A transition invalidates a dispatched revision even if the state later returns to A.
          this.db.prepare('UPDATE wake_events SET revision=revision+1,state=?,due=? WHERE id=?')
            .run(waiting&&auth===current.grant_hash?state:waiting?'revoked':current.state,now+p.delay,activity);
        }
        return record('aggregated');
      }
      if(!this.db.prepare('SELECT 1 FROM wake_control WHERE role=?').get(role))
        saveControl(this.db,role,readControl(this.db,role));
      this.db.prepare('INSERT INTO wake_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(activity,key,source,v.type,role,auth,deadline,now+p.delay,state,1,hash('event',activity),size,p.version);
      return record(state);
    });
  }
  private active(row:Row,now:number){
    if(now>=row.deadline)return false;
    let uncertain=false;
    for(const [cap,source] of this.host.adapters){
      if(source!==row.source)continue;
      const route=this.resolve(source,row.kind,cap);
      if(route===unavailable)uncertain=true;
      else if(route?.auth===row.grant_hash)return true;
    }
    if(uncertain){
      this.paused.add(row.role);
      return unavailable;
    }
    return false;
  }
  sweep(now:number){
    this.paused.clear();
    this.repo.transaction(()=>{
      this.db.exec(`UPDATE wake_events SET state='unknown',size=0 WHERE state='sent'
        AND token IN (SELECT token FROM wake_runs WHERE state='unknown')`);
      for(const row of this.db.prepare("SELECT * FROM wake_events WHERE state IN ('waiting','covered') LIMIT 24").all() as Row[]){
        if(this.active(row,now)===false)this.db.prepare('UPDATE wake_events SET state=?,size=0 WHERE id=?')
          .run(now>=row.deadline?'expired':'revoked',row.id);
      }
    });
  }
  pick(role:string,now:number,occupied?:string){
    const row=(occupied?this.db.prepare("SELECT * FROM wake_events WHERE token=? AND role=? AND state='sent'").get(occupied,role):
      this.db.prepare("SELECT * FROM wake_events WHERE role=? AND state='waiting' AND due<=? AND deadline>? ORDER BY deadline,id LIMIT 1").get(role,now,now)) as Row|undefined;
    if(!row||this.blocked(role)||this.active(row,now)!==true)return;
    return {token:row.token,due:row.due,until:row.deadline,tries:0,retry:0,revision:row.revision,
      summary:row.kind==='status'?'A synthetic state became active.':'A synthetic activity occurred.'};
  }
  occupy(token:string){
    if(!this.db.prepare("UPDATE wake_events SET state='sent' WHERE token=? AND state='waiting'").run(token).changes)
      throw Error('Event unavailable');
  }
  finish(token:string,state:string){
    this.db.prepare("UPDATE wake_events SET state=?,size=0 WHERE token=? AND state='sent'").run(state,token);
  }
}
