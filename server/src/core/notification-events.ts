import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';

export type NotificationEvent={
  key:string;type:'chat'|'proactive'|'call'|'moments'|'diary'|'calendar'|'plugin';
  at:number;role?:string;preview?:string;sequence?:number;
};

type Delta={entity:string;prior:string|null;after:string|null};
type Payload=Record<string,unknown>;
const eventKey=(type:NotificationEvent['type'],...parts:string[])=>
  type+':'+createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
const preview=(text:unknown)=>typeof text==='string'?
  Array.from(text.replace(/[\u0000-\u001f\u007f]/g,' ').trim()).slice(0,120).join('')||undefined:undefined;

// Recovery envelopes identify new rows. Check the committed row again because
// a later transaction may already have replaced, revoked or removed it.
export function notificationChanges(db:DatabaseSync,after:number,through:number,now:number):NotificationEvent[]{
  if(through<=after)return [];
  const rows=db.prepare('SELECT sequence,body FROM history.envelopes WHERE sequence>? AND sequence<=? ORDER BY sequence');
  const messages=db.prepare(`SELECT role_id,payload,turn_id FROM messages
    WHERE id=? AND role_id=? AND author='char' AND bubble=0 AND deleted=0
      AND source_ordinal IS NULL AND legacy_id IS NULL AND replaced_by_attempt IS NULL AND replaces_attempt IS NULL`);
  const posts=db.prepare('SELECT role_id,payload FROM moments WHERE id=? AND role_id=? AND deleted=0 AND legacy_id IS NULL');
  const replies=db.prepare(`SELECT c.role_id,c.payload FROM moment_comments c JOIN moments m ON m.id=c.moment_id
    WHERE c.moment_id=? AND c.id=? AND c.deleted=0 AND m.deleted=0 AND c.legacy_id IS NULL`);
  const diaries=db.prepare('SELECT role_id,payload FROM role_diaries WHERE id=? AND role_id=? AND deleted=0 AND legacy_id IS NULL');
  const events=new Map<string,NotificationEvent>();
  for(const {sequence,body} of rows.iterate(after,through)){
    const changes=JSON.parse(String(body)) as Delta[];
    if(changes.some(c=>c.entity==='imports'))continue;
    for(const {entity,prior,after:encoded} of changes){
      if(prior!==null||!encoded)continue;
      const query=entity==='messages'?messages:entity==='moments'?posts:
        entity==='moment_comments'?replies:entity==='role_diaries'?diaries:undefined;
      if(!query)continue;
      // RecoveryLog uses PRAGMA table_info order, excluding virtual columns.
      // These four tables start with the lookup pair and end with payload.
      const row=JSON.parse(encoded);
      const [id,second]=row;
      if(typeof id!=='string'||typeof second!=='string')continue;
      const live=query.get(id,second);
      if(!live||typeof live.role_id!=='string'||!live.role_id)continue;
      const role=live.role_id;
      const original=JSON.parse(row.at(-1)) as Payload;
      const value=JSON.parse(String(live.payload)) as Payload;
      if(value.revoked||original.revoked||value.text!==original.text||value.createdAt!==original.createdAt||
         value.kind!==original.kind||value.voiceCall!==original.voiceCall)continue;
      // Older moment replies have no timestamp. Their insertion cursor is the
      // only indication of freshness. A diary's target day is not its write time.
      const at=entity==='moment_comments'&&value.createdAt===undefined?now:value.createdAt;
      if(typeof at!=='number'||!Number.isSafeInteger(at)||at<=now-900000||at>now+60000)continue;
      let type:NotificationEvent['type'],key:string;
      if(entity==='messages'){
        if(value.kind==='voiceCall'||value.kind==='demoCall'||value.author!=='char')continue;
        type=value.voiceCall===true?'call':value.kind==='proactive'||value.kind==='habitCheckin'?'proactive':'chat';
        key=eventKey(type,role,typeof live.turn_id==='string'&&live.turn_id?live.turn_id:id);
      }else if(entity==='role_diaries'){
        if(typeof value.day!=='string'||value.day!==original.day)continue;
        type='diary';
        key=eventKey(type,role,value.day);
      }else{
        type='moments';
        key=entity==='moments'?eventKey(type,id):eventKey(type,id,second);
      }
      if(!events.has(key))events.set(key,{key,type,role,at,sequence:Number(sequence),preview:preview(value.text)});
    }
  }
  return [...events.values()];
}

const dayMs=86400000;
function validDay(value:unknown):value is string{
  return typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}

// Resolve local wall times in the subscription's zone, independently of the
// server clock. Skip a spring-forward gap and choose the first repeated minute.
export function calendarClock(zone:string){
  const format=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const local=(at:number)=>{
    const p=Object.fromEntries(format.formatToParts(at).map(part=>[part.type,part.value]));
    return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
  };
  return {
    day:(at:number)=>Date.parse(local(at).slice(0,10)),
    instant(label:string){
      const wall=Date.parse(label+'Z');
      for(const sample of [wall-dayMs,wall+dayMs]){
        const offset=Date.parse(local(sample)+'Z')-sample;
        const at=wall-offset;
        if(local(at)===label)return at;
      }
    }
  };
}

export function notificationCalendar(db:DatabaseSync,zone:string,from:number,now:number):NotificationEvent[]{
  if(!(from<now)||Math.floor(from/60000)===Math.floor(now/60000))return [];
  let clock:ReturnType<typeof calendarClock>;
  try{clock=calendarClock(zone);}catch{return [];}
  const first=clock.day(from),last=clock.day(now);
  const events:NotificationEvent[]=[];
  const rows=db.prepare(`SELECT 'event' AS kind,id,role_id,payload FROM calendar_events
    WHERE deleted=0 AND id<>'anniversary'
    UNION ALL SELECT 'anniversary',id,role_id,payload FROM app_records
    WHERE domain='couple' AND role_id=id AND deleted=0`);
  for(const row of rows.iterate()){
    const value=JSON.parse(String(row.payload)) as Payload;
    const anniversary=row.kind==='anniversary';
    if(anniversary&&!(Number.isSafeInteger(value.acceptedAt)&&Number(value.acceptedAt)>0))continue;
    const date=anniversary?value.anniversary:value.date;
    const time=anniversary||value.time===''||value.time===undefined?'09:00':value.time;
    if(!validDay(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))continue;
    const repeat=anniversary?'yearly':value.repeat;
    const role=typeof row.role_id==='string'?row.role_id:undefined;
    for(let day=Math.max(first,Date.parse(date));day<=last;day+=dayMs){
      const occurrence=new Date(day).toISOString().slice(0,10);
      if(occurrence!==date&&!(repeat==='monthly'&&occurrence.slice(8)===date.slice(8))&&
         !(repeat==='yearly'&&occurrence.slice(5)===date.slice(5)))continue;
      const at=clock.instant(occurrence+'T'+time);
      if(at===undefined||at<=from||at>now)continue;
      const key=eventKey('calendar',String(row.kind),String(row.id),occurrence);
      events.push({key,type:'calendar',role,at,preview:anniversary?'纪念日':preview(value.title)});
    }
  }
  return events.sort((a,b)=>a.at-b.at||a.key.localeCompare(b.key));
}
