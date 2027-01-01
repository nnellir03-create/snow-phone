import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {calendarClock} from '../core/notification-events.ts';
import {chatId} from './chat-timeline.ts';

export const chatZone=z.string().min(1).max(80).refine(zone=>{
  try{new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}
});
export type SparkScope={role:string;source?:string};
type Spark={role:string;count:number;state:'lit'|'waiting'|'gray'|'recovering';progress:number;today:boolean};
const dayMs=86400000;

// The standalone archive is browser-owned. Accept only the result of a new
// send and construct the model fact afresh, without identity or free text.
const localFact=z.strictObject({
  role:z.string().min(1).max(256),turnId:z.uuid(),days:z.int().min(1).max(36525),
  state:z.enum(['lit','recovering']),chattedToday:z.literal(true),
  rekindlingDays:z.union([z.literal(1),z.literal(2)]).optional()
});
export function standaloneSpark(raw:string|undefined,turnId:string,matchesRole:(role:string)=>boolean){
  if(!raw||raw.length>1024)return;
  let data:unknown;
  try{data=JSON.parse(raw);}catch{return;}
  const parsed=localFact.safeParse(data);
  if(!parsed.success)return;
  const fact=parsed.data;
  if(fact.turnId!==turnId||!matchesRole(fact.role)||(fact.state==='recovering')!==(fact.rekindlingDays!==undefined))return;
  return {days:fact.days,state:fact.state,chattedToday:true,
    ...fact.rekindlingDays&&{rekindlingDays:fact.rekindlingDays,daysRequired:3}};
}

// Newest first, with one date per successful send day. A full week away
// ends this run. Partial recovery days are credited only on the third day.
function summarize(role:string,days:number[],today:number):Spark|undefined{
  if(!days.length)return;
  const age=(today-days[0])/dayMs;
  let count=1,progress=0;
  for(let i=days.length-2;i>=0;--i){
    if(days[i]-days[i+1]>dayMs)progress=1;
    else if(!progress)count++;
    else if(++progress===3){count+=3;progress=0;}
  }
  if(age>1)progress=0;
  return {role,count,today:age===0,progress,state:progress?'recovering':age>1?'gray':age?'waiting':'lit'};
}

export function chatSparks(db:DatabaseSync,zone:string,now:number,scope?:SparkScope){
  const clock=calendarClock(zone);
  const today=clock.day(now),day=new Date(today).toISOString().slice(0,10);
  const sparks:Spark[]=[];
  const result={zone,day,sparks};
  // Account history promotion preserves the provenance outside the editable
  // payload and leaves messages.source_ordinal empty. Older archives lack it.
  const liveSource=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_message_origins'").get()
    ? 'AND NOT EXISTS(SELECT 1 FROM account_message_origins p WHERE p.message_id=m.id AND p.role_id=m.role_id)' : '';
  // A reply to an older turn cannot learn about a later send, even if the
  // later message was backdated. Omit the optional fact on a historical turn.
  if(scope?.source){
    const row=db.prepare(`SELECT m.created_at FROM messages m WHERE m.role_id=? AND m.id=? AND m.author='user' AND m.deleted=0
      AND m.source_ordinal IS NULL ${liveSource} AND NOT EXISTS(SELECT 1 FROM messages later WHERE later.role_id=m.role_id
        AND later.deleted=0 AND later.ordinal>m.ordinal AND later.source_ordinal IS NULL)`).get(scope.role,scope.source);
    if(typeof row?.created_at!=='number'||row.created_at>now||row.created_at<=0||clock.day(row.created_at)!==today)return result;
  }
  // Drive the lookup by the existing time index. Once a day qualifies, jump
  // directly to its preceding day; never load message bodies into JavaScript.
  const last=db.prepare(`SELECT e.sent_at FROM chat_entries e INDEXED BY chat_time
    CROSS JOIN messages m ON m.id=substr(e.entry_id,9) AND m.role_id=e.role_id
    WHERE e.chat_id=? AND e.sent_at BETWEEN ? AND ? AND substr(e.entry_id,1,8)='message:'
      AND m.author='user' AND m.deleted=0 AND m.source_ordinal IS NULL ${liveSource}
      AND m.replaced_by_attempt IS NULL AND typeof(m.created_at)='integer' AND m.created_at=e.sent_at
      AND NOT coalesce(m.payload->>'revoked',0) AND m.payload->>'imageSourceId' IS NULL
      AND m.payload->>'importOrigin' IS NULL
      AND coalesce(m.payload->>'kind','text') IN ('text','voiceMessage','sticker','photo','image','shopGift',
        'virtualLocation','transfer','togetherInvite','musicShare')
      AND (trim(m.payload->>'text',char(9,10,11,12,13,32,160,12288))<>'' OR m.payload->>'photo'<>'' OR m.payload->>'recording' IS NOT NULL
        OR m.payload->>'gift' IS NOT NULL OR m.payload->>'musicShare' IS NOT NULL OR m.payload->>'transferCents'>0)
    ORDER BY e.sent_at DESC LIMIT 1`);
  const midnight=new Map<number,number>();
  function before(date:number,at:number){
    let start=midnight.get(date);
    if(start===undefined){
      start=clock.instant(new Date(date).toISOString().slice(0,10)+'T00:00');
      if(start===undefined||start>at){
        // Some time zones skip local midnight when clocks move forward.
        let lo=at-2*dayMs,hi=at;
        while(hi-lo>1){
          const mid=Math.floor((hi+lo)/2);
          if(clock.day(mid)<date)lo=mid;else hi=mid;
        }
        start=hi;
      }
      midnight.set(date,start);
    }
    return Math.min(start,at)-1;
  }
  const roles=scope?[scope.role]:db.prepare("SELECT id FROM profiles WHERE kind='char' ORDER BY ordinal,id").all().map(r=>String(r.id));
  for(const role of roles){
    const days:number[]=[],chat=chatId(role);
    let until=now,previous=today;
    while(until>0){
      const row=last.get(chat,Math.max(1,previous-9*dayMs),until);
      if(!row)break;
      const at=Number(row.sent_at),date=clock.day(at);
      if(previous-date>=8*dayMs)break;
      if(days.at(-1)!==date)days.push(date);
      previous=date;
      until=before(date,at);
    }
    const spark=summarize(role,days,today);
    if(spark)sparks.push(spark);
  }
  return result;
}

// Model context contains no identifiers, transcript, or instructions. Only
// an already authorized, time-aware outreach may see the late-evening cue.
export function sparkFact(snapshot:ReturnType<typeof chatSparks>,outreachAt?:number){
  const spark=snapshot.sparks[0];
  if(!spark)return;
  let remaining:number|undefined;
  if(outreachAt!==undefined&&!spark.today){
    const local=new Intl.DateTimeFormat('en-GB',{timeZone:snapshot.zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const [hour,minute]=local.format(outreachAt).split(':').map(Number);
    if(hour>=22){
      const next=new Date(Date.parse(snapshot.day)+dayMs).toISOString().slice(0,10);
      const midnight=calendarClock(snapshot.zone).instant(next+'T00:00');
      remaining=midnight===undefined?1440-hour*60-minute:Math.ceil((midnight-outreachAt)/60000);
    }
  }
  return {days:spark.count,state:spark.state,chattedToday:spark.today,
    ...spark.progress&&{rekindlingDays:spark.progress,daysRequired:3},
    ...remaining&&{minutesUntilMidnight:remaining,...remaining<=30&&{lastHalfHour:true}}};
}
