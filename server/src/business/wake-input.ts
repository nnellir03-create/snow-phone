import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {WakeInput} from '../core/wake-policy.ts';
import {calendarClock} from '../core/notification-events.ts';
import {wakeSources} from '../core/role-state.ts';
import {localDate} from './life-repository.ts';
import type {ProfileRepository} from './profile-repository.ts';
import {settings} from './wake-repository.ts';

type Inputs=Pick<WakeInput,'signals'|'events'>;
const minute=60_000,day=1440*minute;

function dueEvents(db:DatabaseSync,role:string,zone:string,now:number,since:number){
  const events:Inputs['events']=[];
  const clock=calendarClock(zone);
  const first=clock.day(since),last=clock.day(now);
  const rows=db.prepare(`SELECT id,local_day,
    payload->>'$.time' AS time, payload->>'$.repeat' AS repeat,
    json_type(payload,'$.reminder')='true' OR payload->>'$.kind'='reminder'
      OR substr(payload->>'$.title',1,3)='提醒：'
      OR substr(payload->>'$.title',1,4) IN ('提醒我：','[提醒]')
      OR lower(substr(payload->>'$.title',1,9))='reminder:' AS reminder
    FROM calendar_events WHERE role_id=? AND deleted=0 AND id<>'anniversary' AND local_day<=?`);
  for(const row of rows.iterate(role,new Date(last).toISOString().slice(0,10))){
    const date=row.local_day;
    const time=row.time===''||row.time==null?'09:00':row.time;
    if(!localDate(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))continue;
    const origin=Date.parse(date);
    const repeating=row.repeat==='monthly'||row.repeat==='yearly';
    // Inspect only matching dates across an offline gap. The role history
    // contains at most 80 entries, even after a long outage.
    const start=new Date(Math.max(first,origin));
    const stride=row.repeat==='yearly'?12:1;
    const cursor=new Date(origin);
    if(repeating){
      const end=new Date(last);
      const month=(end.getUTCFullYear()-cursor.getUTCFullYear())*12+end.getUTCMonth()-cursor.getUTCMonth();
      cursor.setUTCMonth(cursor.getUTCMonth()+stride*Math.floor(month/stride),1);
    }
    for(let step=0;step<120;step++){
      const d:number=repeating?Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth()-step*stride,Number(date.slice(8))):origin;
      if(d<start.valueOf()||!repeating&&step>0)break;
      if(d>last)continue;
      const occurrence:string=new Date(d).toISOString().slice(0,10);
      if(date!==occurrence&&!(row.repeat==='monthly'&&date.slice(8)===occurrence.slice(8))&&
          !(row.repeat==='yearly'&&date.slice(5)===occurrence.slice(5)))continue;
      const at=clock.instant(occurrence+'T'+time);
      if(at===undefined||at>now||at<since)continue;
      const id=createHash('sha256').update(JSON.stringify([role,row.id,occurrence])).digest('base64url');
      events.push({kind:row.reminder?'reminder':'calendar',origin:'calendar',id,at});
    }
  }
  return events;
}

// Only timestamps, authors and kinds are needed. A bubble in the same message
// does not count as another unanswered attempt.
function interaction(db:DatabaseSync,role:string,now:number){
  const rows=db.prepare(`SELECT author, payload->>'$.kind' AS kind, payload->>'$.createdAt' AS at
    FROM messages WHERE role_id=? AND deleted=0 AND replaced_by_attempt IS NULL
    AND author IN ('user','char') AND NOT COALESCE(payload->>'$.revoked',0)
    AND (bubble=0 OR (payload->>'$.deliveryId' IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM messages earlier WHERE earlier.role_id=messages.role_id AND earlier.ordinal=messages.ordinal
      AND earlier.bubble<messages.bubble AND earlier.deleted=0 AND earlier.replaced_by_attempt IS NULL
      AND NOT COALESCE(earlier.payload->>'$.revoked',0))))
    AND json_type(payload,'$.createdAt')='integer' AND payload->>'$.createdAt' BETWEEN 1 AND ?
    ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 16`).all(role,now);
  if(!rows.length)return;
  let unanswered=0;
  for(const row of rows){
    if(row.author==='user')break;
    if(row.kind==='proactive')unanswered++;
  }
  const elapsed=(now-Number(rows[0].at))/minute;
  return (1-.85*Math.exp(-elapsed/15))*Math.pow(.5,Math.min(3,unanswered));
}

// Reuse only a confirmed care receipt as a short cooldown. No topic, message
// contents, underlying memory, OB lookup or stage generation is needed here.
function recentCare(db:DatabaseSync,role:string,now:number){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_concerns'").get())return false;
  return !!db.prepare(`SELECT 1 FROM memory_concerns c
    JOIN memory_runtime_registry r ON r.role_id=c.role_id AND ${db.prepare("SELECT 1 FROM sqlite_temp_schema WHERE name='account_memory_scope'").get()?'1':'r.archived=0'}
    JOIN memory_settings m ON m.role_id=c.role_id
    WHERE c.role_id=? AND c.asked BETWEEN ? AND ?
    AND json_type(m.value,'$.read')='true' AND json_type(m.value,'$.retrieve')='true'
    AND json_type(m.value,'$.stage.enabled')='true' AND json_type(m.value,'$.stage.care')='true'
    AND coalesce(json_extract(m.value,'$.recallRole'),EXISTS (SELECT 1 FROM app_records WHERE domain='remaining-app' AND id='settings'
      AND deleted=0 AND json_type(payload,'$.behavior0')='true'))=1
    AND EXISTS (SELECT 1 FROM messages WHERE role_id=c.role_id AND turn_id=c.turn AND attempt_id=c.attempt
      AND author IN ('char','assistant') AND deleted=0 AND replaced_by_attempt IS NULL AND source_ordinal IS NULL
      AND NOT COALESCE(payload->>'$.revoked',0))
    LIMIT 1`).get(role,now-60*minute,now);
}

export function readWakeInput(db:DatabaseSync,repo:ProfileRepository,role:string,zone:string,now:number,since=now-2*minute):Inputs{
  const signals:Inputs['signals']={};
  const none:Inputs={signals,events:[]};
  const prefs=settings(db);
  const profile=repo.get('char',role);
  if(!profile||!Number.isSafeInteger(now)||!prefs.enabled&&!repo.naturalWake?.(role))return none;
  const permissions=JSON.parse(profile.payload).permissions;
  if(permissions?.[0]!==true)return none;
  const contact=interaction(db,role,now);
  if(contact!==undefined)signals.interaction=contact;
  const sources=wakeSources(repo,role,zone,now);
  if(sources?.schedule!==undefined)signals.schedule=sources.schedule;
  if(sources?.gardenCare)signals.activity=1.15;
  if(prefs.timeAware&&permissions?.[13]===true&&recentCare(db,role,now))signals.memory=.75;
  return {signals,events:sources?.calendar?dueEvents(db,role,zone,now,since):[]};
}
