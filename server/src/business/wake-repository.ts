import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {HabitReport} from './life-repository.ts';
import {fail} from '../contracts.ts';

type Items=HabitReport['consumed'];
type Data=Record<string,unknown>;
type Window={policyEpoch?:number;profileRevision?:number;token:string;at:number;due:number;until:number;tries:number;retry:number};
export type Control={high:number;cool:number;idle?:Window&{id:string};habit?:Window&{items:Items}};
export type WakeHost={now:()=>number;desktop:()=>string|undefined};
export const hosts=new WeakMap<DatabaseSync,WakeHost>();
const dayMs=86400000;
export function settings(db:DatabaseSync){
  const row=db.prepare("SELECT payload,revision FROM app_records WHERE domain='remaining-app' AND id='settings' AND deleted=0").get();
  const s=JSON.parse(String(row?.payload??'{}'));
  return {enabled:s.toggle0===true,interval:Math.min(1440,Math.max(1,Number(s.interval)||60))*60000,
    language:s.language,revision:row?.revision};
}
export function readControl(db:DatabaseSync,role:string):Control{
  const row=db.prepare('SELECT payload FROM wake_control WHERE role=?').get(role);
  return row?JSON.parse(String(row.payload)):{high:0,cool:0};
}
export function saveControl(db:DatabaseSync,role:string,state:Control){
  db.prepare('INSERT INTO wake_control VALUES(?,?) ON CONFLICT(role) DO UPDATE SET payload=excluded.payload')
    .run(role,JSON.stringify(state));
}
function window(at:number,interval:number,db:DatabaseSync,role:string){
  const row=db.prepare("SELECT revision FROM profiles WHERE kind='char' AND id=?").get(role);
  const policy=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='managed_policy'").get()?
    db.prepare('SELECT epoch FROM managed_policy ORDER BY version DESC LIMIT 1').get():undefined;
  return {policyEpoch:policy?Number(policy.epoch):undefined,profileRevision:row?Number(row.revision):undefined,at,token:randomUUID(),due:at+interval,until:at+interval+dayMs,tries:0,retry:0};
}
export function userActivity(db:DatabaseSync,role:string,id:string,p:Data){
  const host=hosts.get(db);
  if(!host)return;
  if(p.kind==='habitCheckin'||p.kind==='proactive')return fail(409,'wake_managed');
  if(p.author!=='user'||p.revoked||p.kind&&!['voiceMessage','text'].includes(String(p.kind))||
    !(typeof p.text==='string'&&p.text.trim()||p.kind!=='voiceMessage'&&p.photo))return;
  const s=readControl(db,role),now=host.now(),{interval,enabled}=settings(db);
  delete s.idle;
  if(!enabled||!Number.isSafeInteger(now)||now<s.high){delete s.habit}
  else{
    s.high=now;
    s.idle={...window(now,interval,db,role),id};
    if(s.habit)s.habit.due=Math.max(s.habit.due,now+s.habit.until-s.habit.at-dayMs);
  }
  saveControl(db,role,s);
}
export function pending(db:DatabaseSync,role:string){
  const row=db.prepare("SELECT payload FROM app_records WHERE domain='habit-wakeup' AND id=? AND role_id=? AND deleted=0").get(role,role);
  return JSON.parse(String(row?.payload??'{}'));
}
const fields={waterCups:'habit-water',mealsLogged:'habit-meals',steps:'habit-steps'};
export function confirmed(db:DatabaseSync,day:string,k:string,v:unknown):v is number{
  const row=db.prepare("SELECT payload FROM app_records WHERE domain='habit-checkin' AND id=? AND deleted=0").get(day);
  return !!row&&Object.hasOwn(fields,k)&&typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=999999&&
    JSON.parse(String(row.payload))[fields[k as keyof typeof fields]]===v;
}
// The page sends check-ins and queues as separate commands in one transaction.
// Compare each field with its persisted value before the first write, never with queue absence.
export type CheckinSources=Map<string,Data>;
export function habitChange(db:DatabaseSync,role:string,sources:CheckinSources,next?:Data){
  const host=hosts.get(db);
  if(!host)return;
  if(!next||role!==host.desktop())return fail(409,'wake_role_mismatch');
  const old=pending(db,role),prior=old.updates??{},updates=next.updates as Record<string,Data>;
  if(!updates||old.attempted!==next.attempted)return fail(409,'wake_managed');
  for(const [date,values] of Object.entries(prior)){
    if(Object.keys(values as Data).some(k=>!Object.hasOwn(updates[date]??{},k)))return fail(409,'wake_managed');
  }
  const s=readControl(db,role);
  let items=s.habit?.items??[],changed=false;
  for(const [day,values] of Object.entries(updates)){
    for(const [k,v] of Object.entries(values)){
      if(prior[day]?.[k]===v)continue;
      const field=k as keyof typeof fields;
      if(!confirmed(db,day,k,v))return fail(409,'wake_batch_mismatch');
      const source=sources.get(day);
      if(!source||source[fields[field]]===v)continue;
      changed=true;
      items=items.filter(i=>i.day!==day||i.field!==field);
      items.push({day,field,value:v});
    }
  }
  if(!changed)return;
  const now=host.now(),{enabled,interval}=settings(db);
  if(!enabled||!Number.isSafeInteger(now)||now<s.high)delete s.habit;
  else{
    if(s.habit&&now>=s.habit.until)items=items.filter(i=>prior[i.day]?.[i.field]!==i.value);
    const days=new Set([...new Set(items.map(i=>i.day))].slice(-14));
    s.habit={...window(now,interval,db,role),items:items.filter(i=>days.has(i.day))};
    s.high=now;
  }
  saveControl(db,role,s);
}
