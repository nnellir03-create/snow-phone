import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import type {Profile,ProfileRow} from '../business/profile-repository.ts';
import {textInput} from '../contracts.ts';

export type DailyKind='schedule'|'diary';
export function localClock(zone:string){
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  return (ms:number)=>{
    const {year,month,day,hour,minute}=Object.fromEntries(fmt.formatToParts(ms).map(p=>[p.type,p.value]));
    const date=year+'-'+month+'-'+day;
    return {day:date,hour:Number(hour),minute:Number(hour)*60+Number(minute),diary:diaryDay(date,Number(hour))};
  };
}
export function calendar(zone:string,account?:AccountLifeClock){
  const clock=account?(ms:number)=>account.at(zone,ms):localClock(zone);
  return (ms:number)=>{
    const {day,diary}=clock(ms);
    return {schedule:day,diary};
  };
}
const diaryDay=(day:string,hour:number)=>hour<20?new Date(Date.parse(day)-86400000).toISOString().slice(0,10):day;
const name=(p:Profile)=>p.nickname||p.name||'Char';
const parse=(row:Record<string,unknown>|undefined):Profile=>row?JSON.parse(String(row.payload)):{};
import {languages,roleProfileFields} from './wake-context.ts';
const scheduleHours=['00','05','08','11','14','17','20','23'];
function periodAt(clock:ReturnType<typeof localClock>,now:number){
  const {day,hour,diary}=clock(now);
  const index=scheduleHours.findLastIndex(h=>Number(h)<=hour);
  return {day,index,slot:scheduleHours[index]+':00',diary};
}

// The eight daily periods are common to all schedules in a zone. Keep only time, never
// a role, grant, task payload, device session or database, after its host goes idle.
const quarter=15*60000;
type ZoneTime={clock:ReturnType<typeof localClock>;period:ReturnType<typeof periodAt>;tick:number};
export class AccountLifeClock {
  private zones=new Map<string,ZoneTime>();
  private timer?:NodeJS.Timeout;
  watch(zone:unknown){
    if(typeof zone!=='string'||zone.length>80||!/^[a-z]/i.test(zone))return;
    const now=Date.now();
    const key=zone.toLowerCase();
    let state=this.zones.get(key);
    if(!state){
      let clock;
      try{clock=localClock(zone);}catch{return;}
      state={clock,period:periodAt(clock,now),tick:Math.floor(now/quarter)};
      this.zones.set(key,state);
    }
    if(!this.timer)this.arm(now);
    return state;
  }
  at(zone:string,now:number){
    const state=this.zones.get(zone.toLowerCase());
    // Re-project immediately after sleep or a wall clock change, even before a late timer runs.
    if(!state||state.tick!==Math.floor(now/quarter))return periodAt(state?.clock??localClock(zone),now);
    return state.period;
  }
  private arm(now:number){
    // Modern local hours, including half-hour and quarter-hour offsets, start on this grid.
    this.timer=setTimeout(()=>{
      this.timer=undefined;
      const at=Date.now();
      for(const state of this.zones.values()){
        state.period=periodAt(state.clock,at);
        state.tick=Math.floor(at/quarter);
      }
      this.arm(at);
    },quarter-now%quarter).unref();
  }
  close(){clearTimeout(this.timer);this.timer=undefined;this.zones.clear();}
}

export function activeSchedule(db:DatabaseSync,role:string,zone:string,now:number,today:string,clock?:AccountLifeClock){
  const row=db.prepare('SELECT payload FROM role_schedules WHERE role_id=? AND deleted=0').get(role);
  const life=roleLifeAt(parse(row),zone,now,clock);
  if(life?.day===today)return life.activity;
}

// Only explicit labels in the current period affect availability. Keep the
// original activity intact for the schedule and any authorized app reads.
export function scheduleInfluence(activity?:string){
  if(!activity)return;
  const label=activity.normalize('NFKC').trim().replace(/[.。!]$/u,'').toLowerCase();
  if(/[?？]|\b(?:maybe|might|or|not|if|cancelled|canceled|unsure)\b/u.test(label))return;
  if(/^(?:sleep(?:ing)?|asleep|nap(?:ping)?|(?:正在)?(?:睡[觉覺]|睡眠|午睡|熟睡|仮眠)中?|就寝中|수면 중|낮잠)$/u.test(label))return .12;
  if(/^(?:(?:in a )?meeting|in class|(?:正在)?(?:[开開][会會]|上[课課]|[会會]議|会议|授業)中?|회의 중|수업 중)$/u.test(label))return .3;
  if(/^(?:work(?:ing)?|working on [\p{L} '’-]+|study(?:ing)?|(?:正在)?(?:工作|学[习習]|學習|勉強|仕事)中?|근무 중|공부 중)$/u.test(label))return .65;
  if(/^(?:break|on a break|relax(?:ing)?|free time|(?:正在)?(?:休息|自由活[动動]|休憩)中?|休み|휴식 중|자유 시간)$/u.test(label))return 1.2;
}

// Project a saved schedule at one instant. This is safe to run without a page or model.
export function roleLifeAt(schedule:{day?:unknown;text?:unknown}|undefined,zone:string,now:number,clock?:AccountLifeClock){
  if(!schedule||typeof schedule.text!=='string'||!validSchedule(schedule.text))return;
  const {day,index,slot}=clock?.at(zone,now)??periodAt(localClock(zone),now);
  if(day!==schedule.day)return;
  const activity=schedule.text.trim().split(/\r?\n/)[index]?.slice(6).trim();
  if(activity&&activity.length<=512)return {day,slot,activity};
}
export function validSchedule(text:string){
  const lines=text.trim().split(/\r?\n/);
  return lines.length===scheduleHours.length&&scheduleHours.every((h,i)=>
    lines[i]!.startsWith(h+':00 ')&&Boolean(lines[i]!.slice(6).trim()));
}

function selfOrder(db:DatabaseSync,id:string){
  const order=parse(db.prepare("SELECT payload FROM orders WHERE domain='shopping' AND id=? AND deleted=0").get(id));
  if(order.recipientId)return order.recipientId==='user';
  const user=parse(db.prepare("SELECT payload FROM profiles WHERE kind='user'").get());
  const recipient=typeof order.roleId==='string'?db.prepare("SELECT payload FROM profiles WHERE kind='char' AND id=?").get(order.roleId):undefined;
  return ['User',user.nickname,user.name].filter(Boolean).includes(order.recipient)&&
    (!recipient||name(parse(recipient))!==order.recipient);
}

export function dailyInput(db:DatabaseSync,row:ProfileRow,kind:DailyKind,zone:string,now:number,grant:string,memory:boolean){
  const role=row.id,local=calendar(zone),day=local(now)[kind];
  const existing=db.prepare('SELECT revision,payload,deleted FROM role_schedules WHERE role_id=?').get(role);
  const old=parse(existing);
  if(kind==='schedule'&&existing?.deleted===0&&typeof old.day==='string'&&old.day>=day&&
    (old.day>day||typeof old.text==='string'&&validSchedule(old.text)))return;
  if(kind==='diary'&&db.prepare('SELECT 1 FROM role_diaries WHERE role_id=? AND local_day=? AND deleted=0').get(role,day))return;
  const char=parse(row);
  const settings=parse(db.prepare("SELECT payload FROM app_records WHERE domain='remaining-app' AND id='settings' AND deleted=0").get());
  const items=[];
  const rows=db.prepare(`SELECT id,payload,revision,created_at,source_ordinal,0 AS source,ordinal,bubble,'' AS parent
    FROM messages WHERE role_id=? AND deleted=0
    UNION ALL SELECT t.id,t.payload,c.revision,t.created_at,c.source_ordinal,1,c.ordinal,t.ordinal,c.id
    FROM call_sessions c JOIN call_turns t ON c.id=t.call_id WHERE c.role_id=?
    ORDER BY created_at DESC,source DESC,ordinal DESC,bubble DESC,id DESC`).iterate(role,role);
  for(const item of rows){
    const p=parse(item),at=p.createdAt;
    if(memory&&item.source_ordinal!=null||p.author==='system'||p.revoked||typeof p.text!=='string'||!p.text||p.text.length>16000||
      p.kind&&p.kind!=='voiceMessage'||typeof at!=='number'||!Number.isFinite(at)||at>now||Math.abs(at)>8640000000000000)continue;
    if(kind==='diary'&&local(at).schedule!==day)continue;
    if(!item.source&&typeof p.shopOrderId==='string'&&selfOrder(db,p.shopOrderId))continue;
    items.push({id:item.id,parent:item.parent,revision:item.revision,at,text:p.text,author:p.author,kind:p.kind});
    if(items.length===(kind==='schedule'?12:40))break;
  }
  if(!items.length)return;
  const persona=roleProfileFields({name:char.name||name(char),nickname:char.nickname,gender:char.gender,
    personality:char.personality,identity:char.identity,behavior:char.behavior,chatPrompt:char.chatPrompt,relation:char.relation,prompt:char.prompt,background:char.bs,
    foodLikes:char.foodLikes,foodDislikes:char.foodDislikes,foodReview:char.foodReview},20000);
  const responseLanguage=languages.get(String(settings.language));
  const clock=kind==='schedule'&&settings.behavior2===true?localClock(zone):undefined;
  const hm=({hour,minute}:{hour:number;minute:number})=>
    String(hour).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
  const latest=clock?.(items[0]!.at);
  const input=textInput.parse({current:{text:'Write the character’s '+kind+' for the supplied day.'},persona,
    history:items.reverse().map(i=>({role:i.author==='user'?'user':'assistant',text:i.text})),
    app:{day,...responseLanguage?{responseLanguage}:{},...latest&&{lastMessageAt:latest.day+' '+hm(latest)}}});
  const revision=kind==='schedule'?Number(existing?.revision??0):0;
  const fingerprint=createHash('sha256').update(JSON.stringify([role,row.revision,grant,zone,kind,revision,items,input])).digest('hex');
  // A minute boundary during generation must not invalidate an otherwise unchanged day.
  if(clock)input.app!.localTime=hm(clock(now));
  return {input,day,revision,fingerprint};
}


// Eligibility and source validation use the same account archive boundaries.
function* dailyMessages(db:DatabaseSync,role:string,zone:string,now:number,from?:string,to?:string,ordered=false){
  const local=calendar(zone);
  const start=from?Date.parse(from)-14*3600000:-8640000000000000;
  const end=to?Math.min(now,Date.parse(to)+38*3600000):now;
  const rows=db.prepare(`SELECT payload,0 AS voice,created_at,ordinal,bubble,id,revision FROM messages WHERE role_id=? AND deleted=0
    AND replaced_by_attempt IS NULL AND source_ordinal IS NULL AND created_at BETWEEN ? AND ?
    UNION ALL SELECT t.payload,1,t.created_at,c.ordinal,t.ordinal,t.id,c.revision FROM call_sessions c JOIN call_turns t ON c.id=t.call_id
    WHERE c.role_id=? AND c.source_ordinal IS NULL AND t.created_at BETWEEN ? AND ?
    ${ordered?'ORDER BY created_at DESC,voice DESC,ordinal DESC,bubble DESC,id DESC':''}`).iterate(role,start,end,role,start,end);
  for(const row of rows){
    const p=parse(row),at=p.createdAt;
    if((p.author!=='user'&&p.author!=='char')||p.revoked||typeof p.text!=='string'||!p.text.trim()||
      p.text.length>16000||p.kind&&p.kind!=='voiceMessage'||typeof at!=='number'||!Number.isSafeInteger(at))continue;
    const day=local(at).schedule;
    if(from&&day<from||to&&day>to)continue;
    if(!row.voice&&typeof p.shopOrderId==='string'&&selfOrder(db,p.shopOrderId))continue;
    yield {day,id:row.id,revision:row.revision,role:p.author==='user'?'user':'assistant',text:p.text};
  }
}
export function dailySource(db:DatabaseSync,role:string,kind:DailyKind,day:string,zone:string,
  history:readonly {role:string;text:string}[]){
  const date=kind==='diary'?day:undefined,limit=date?40:12;
  if(!history.length||history.length>limit)return;
  const stamps=[];
  for(const item of dailyMessages(db,role,zone,Date.now(),date,date,true)){
    const turn=history[history.length-1-stamps.length];
    if(item.role!==turn.role||item.text!==turn.text)return;
    stamps.push([item.id,item.revision]);
    if(stamps.length===history.length)return stamps;
  }
}
export function conversationDays(db:DatabaseSync,role:string,zone:string,now:number,from?:string,to?:string){
  const days=new Set<string>();
  for(const {day} of dailyMessages(db,role,zone,now,from,to)){
    days.add(day);
    if(!from||from===to)break;
  }
  return days;
}
