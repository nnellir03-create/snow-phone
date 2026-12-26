import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {calendar,type DailyKind} from './daily-input.ts';

export const dailyTask=z.strictObject({
  role:z.string().min(1).max(128),kind:z.enum(['diary','schedule']),time:z.int(),
  day:z.iso.date().optional(),zone:z.string().min(1).max(80).optional(),
  manual:z.boolean().optional(),mcp:z.boolean().optional(),confirmUnknown:z.boolean().optional(),
  token:z.uuid().optional(),result:z.enum(['saved','failed','unknown','check']).optional()
});
type Task=z.infer<typeof dailyTask>&{day:string};
export const dailyProof=dailyTask.omit({result:true,confirmUnknown:true}).required({day:true,token:true,zone:true});
export type DailyProof=z.infer<typeof dailyProof>;
const sourceOf=(task:Task)=>task.manual?'manual':task.mcp?'mcp':'auto';
export type DailyScope={now:number;zone?:string;mcp:boolean};
export type DailyState='saved'|'disabled'|'no_history'|'missing';
export type DailyAvailability=(role:string,kind:DailyKind,day:string,today:string,regular:string)=>boolean;
const keyOf=(role:string,kind:DailyKind,day:string)=>JSON.stringify([kind,role,day]);
const retryDelay=600000;
const lease=120000;
const live=(updated:unknown,now:number)=>Number(updated)<=now&&now-Number(updated)<=lease;
const offsetDay=(day:string,n:number)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);

export function dailyWindow(task:Task,now:number){
  const {day,kind,time,manual,mcp,zone}=task;
  const nominal=Date.parse(day+'T'+(kind==='schedule'?'00':'20')+':00:00Z');
  if(!Number.isSafeInteger(nominal)||Math.abs(nominal-time)>14*3600000||manual&&mcp)return;
  // Older tabs used a local timestamp without a zone. They can still run the regular task only.
  if(!zone&&(mcp||time>now||now-time>25*3600000))return;
  let local;
  try{
    local=zone?calendar(zone)(now):calendar('UTC')(now+nominal-time);
    if(zone&&calendar(zone)(time).schedule!==day)return;
  }catch{return;}
  const today=local.schedule,regular=local[kind];
  if(kind==='schedule'?day!==today:day>today)return;
  if(!manual&&day!==regular&&(!mcp||day>=today||day<offsetDay(today,-7)))return;
  return {today,regular};
}

// The identity store owns leases for all tabs and devices. The content and
// permissions stay in the account's business archive.
export function accountDaily(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS daily_sources(
    owner TEXT NOT NULL,task TEXT NOT NULL,role TEXT NOT NULL,kind TEXT NOT NULL,day TEXT NOT NULL,
    source TEXT NOT NULL,extra_day TEXT,PRIMARY KEY(owner,task),
    FOREIGN KEY(owner,task) REFERENCES daily_runs(owner,task) ON DELETE CASCADE) STRICT;
    CREATE INDEX IF NOT EXISTS daily_extra ON daily_sources(owner,role,extra_day);`);
  const row=db.prepare(`SELECT r.status,r.attempts,r.updated,r.token,s.source FROM daily_runs r
    LEFT JOIN daily_sources s USING(owner,task) WHERE r.owner=? AND r.task=?`);
  const issued=db.prepare('SELECT 1 FROM claims WHERE owner=? AND task=? AND at=?');
  function activeLease(owner:string,task:Task,now:number){
    const {role,kind,day,token,time}=task;
    if(!token||task.manual&&task.mcp)return;
    const record=row.get(owner,keyOf(role,kind,day));
    if(record?.token!==token||record.status!=='running'||record.source!==sourceOf(task)||!live(record.updated,now))return;
    if(issued.get(owner,JSON.stringify([kind,role,time]),record.updated))return record;
  }
  const extra=db.prepare(`SELECT 1 FROM daily_sources s JOIN daily_runs r USING(owner,task)
    WHERE s.owner=? AND s.role=? AND s.extra_day=? AND r.status IN ('running','saved','unknown') LIMIT 1`);
  const status=(owner:string,key:string,now:number,manual=false)=>{
    const prior=row.get(owner,key);
    if(!prior)return;
    const state=prior.status==='running'&&!live(prior.updated,now)?'unknown':String(prior.status);
    if(state==='failed'&&(manual||prior.source!=='manual'&&Number(prior.attempts)<2&&now-Number(prior.updated)>=retryDelay))return;
    return state;
  };
  function available(owner:string,role:string,kind:DailyKind,day:string,today:string,regular:string){
    return !status(owner,keyOf(role,kind,day),Date.now())&&(day===regular||!extra.get(owner,role,today));
  }
  function retries(owner:string,openedAt=0):Pick<Task,'role'|'kind'|'day'>[]{
    // A legacy retry row has no time zone. Prune only dates outside every
    // supported local window. The claimant must still prove its exact date.
    const now=Date.now(),first=new Date(now-14*3600000).toISOString().slice(0,10);
    const last=new Date(now+14*3600000).toISOString().slice(0,10);
    return db.prepare(`SELECT s.role,s.kind,s.day FROM daily_sources s JOIN daily_runs r USING(owner,task)
      WHERE s.owner=? AND s.source='mcp' AND r.status='failed' AND r.attempts<2 AND r.updated>? AND r.updated<=?
      AND s.day BETWEEN CASE s.kind WHEN 'schedule' THEN ? ELSE ? END AND ?
      ORDER BY r.updated`).all(owner,openedAt,now-retryDelay,first,offsetDay(first,-7),last) as Pick<Task,'role'|'kind'|'day'>[];
  }
  // The existing account claim store survives tab changes and server restarts.
  // A dispatch marker contains no credential and expires well after the lease.
  function dispatch(owner:string,task:DailyProof,phase:'ready'|'send'|'sent'){
    const {role,kind,day,token}=task,now=Date.now(),key=keyOf(role,kind,day);
    const record=activeLease(owner,task,now);
    if(!record||!dailyWindow(task,now))return false;
    const marker=JSON.stringify([kind,role,day,'dispatch',record.attempts]);
    if(phase!=='send')return !!db.prepare('SELECT 1 FROM claims WHERE owner=? AND task=?').get(owner,marker)===(phase==='sent');
    return db.prepare(`INSERT OR IGNORE INTO claims SELECT owner,?,? FROM daily_runs
      WHERE owner=? AND task=? AND token=? AND status='running' AND updated=?`)
      .run(marker,now,owner,key,token,record.updated).changes===1;
  }
  function take(owner:string,task:Task,actual:DailyState|undefined,now:number){
    const {role,kind,day,time,manual,token,result}=task;
    const key=keyOf(role,kind,day),legacy=JSON.stringify([kind,role,time]);
    const window=dailyWindow(task,now);
    if(result||token){
      if(!result||!token||!activeLease(owner,task,now))return {accepted:false};
      if(result==='check')return {accepted:!!window&&(!actual||actual==='missing')};
      if(result==='saved'&&actual&&actual!=='saved')return {accepted:false};
      const changed=db.prepare("UPDATE daily_runs SET status=?,updated=? WHERE owner=? AND task=? AND token=? AND status='running'")
        .run(actual==='saved'?'saved':result,now,owner,key,token);
      return {accepted:changed.changes===1};
    }
    if(actual&&actual!=='missing')return {claimed:false,status:actual};
    if(!window)return {claimed:false,status:'invalid'};
    const {today,regular}=window;
    const backfill=!manual&&day!==regular;
    db.exec('BEGIN IMMEDIATE');
    try{
      const prior=row.get(owner,key);
      let state=status(owner,key,now,manual);
      if(!prior&&db.prepare('SELECT 1 FROM claims WHERE owner=? AND task=? AND at>=?').get(owner,legacy,now-86400000))state='unknown';
      if(state&&!(manual&&state==='unknown'&&(!task.zone||task.confirmUnknown===true)))return {claimed:false,status:state};
      if(backfill&&extra.get(owner,role,today))return {claimed:false,status:'quota'};
      const ticket=randomUUID();
      db.prepare("INSERT OR REPLACE INTO daily_runs VALUES(?,?,?,'running',?,?)")
        .run(owner,key,ticket,Number(prior?.attempts??0)+1,now);
      db.prepare('INSERT INTO daily_sources VALUES(?,?,?,?,?,?,?)')
        .run(owner,key,role,kind,day,sourceOf(task),backfill?today:null);
      db.prepare('INSERT OR REPLACE INTO claims VALUES(?,?,?)').run(owner,legacy,now);
      db.exec('COMMIT');
      return {claimed:true,token:ticket};
    }finally{if(db.isTransaction)db.exec('ROLLBACK');}
  }
  return {take,available,retries,dispatch};
}
