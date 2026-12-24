import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import type {Profile,ProfileRow} from '../business/profile-repository.ts';
import {textInput} from '../contracts.ts';

export type DailyKind='schedule'|'diary';
export function calendar(zone:string){
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',hourCycle:'h23'});
  return (ms:number)=>{
    const {year,month,day,hour}=Object.fromEntries(fmt.formatToParts(ms).map(p=>[p.type,p.value]));
    const today=year+'-'+month+'-'+day;
    const yesterday=new Date(Date.UTC(+year!,+month!-1,+day!-1)).toISOString().slice(0,10);
    return {schedule:today,diary:Number(hour)<20?yesterday:today};
  };
}
const name=(p:Profile)=>p.nickname||p.name||'Char';
const parse=(row:Record<string,unknown>|undefined):Profile=>row?JSON.parse(String(row.payload)):{};
import {languages,roleProfileFields} from './wake-context.ts';
const scheduleHours=['00','05','08','11','14','17','20','23'];
export function activeSchedule(db:DatabaseSync,role:string,zone:string,now:number,today:string){
  const row=db.prepare('SELECT payload FROM role_schedules WHERE role_id=? AND deleted=0').get(role);
  const {day,text}=parse(row);
  if(day!==today||typeof text!=='string'||!validSchedule(text))return;
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(now));
  const index=scheduleHours.findLastIndex(h=>Number(h)<=hour);
  const activity=text.trim().split(/\r?\n/)[index]?.slice(6).trim();
  return activity&&activity.length<=512?activity:undefined;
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
    personality:char.personality,relation:char.relation,prompt:char.prompt,background:char.bs,
    foodLikes:char.foodLikes,foodDislikes:char.foodDislikes,foodReview:char.foodReview},20000);
  const responseLanguage=languages.get(String(settings.language));
  const input=textInput.parse({current:{text:'Write the character’s '+kind+' for the supplied day.'},persona,
    history:items.reverse().map(i=>({role:i.author==='user'?'user':'assistant',text:i.text})),
    app:{day,...responseLanguage?{responseLanguage}:{}}});
  const revision=kind==='schedule'?Number(existing?.revision??0):0;
  const fingerprint=createHash('sha256').update(JSON.stringify([role,row.revision,grant,zone,kind,revision,items,input])).digest('hex');
  return {input,day,revision,fingerprint};
}


// Only dates leave this check. The generator still uses the authorized browser
// transcript. A date without a qualifying, saved turn cannot be offered to MCP.
export function conversationDays(db:DatabaseSync,role:string,zone:string,now:number,from?:string,to?:string){
  const local=calendar(zone),days=new Set<string>();
  const start=from?Date.parse(from)-14*3600000:-8640000000000000;
  const end=to?Math.min(now,Date.parse(to)+38*3600000):now;
  const rows=db.prepare(`SELECT payload,0 AS voice FROM messages WHERE role_id=? AND deleted=0
    AND replaced_by_attempt IS NULL AND source_ordinal IS NULL AND created_at BETWEEN ? AND ?
    UNION ALL SELECT t.payload,1 FROM call_sessions c JOIN call_turns t ON c.id=t.call_id
    WHERE c.role_id=? AND c.source_ordinal IS NULL AND t.created_at BETWEEN ? AND ?`).iterate(role,start,end,role,start,end);
  for(const row of rows){
    const p=parse(row),at=p.createdAt;
    if((p.author!=='user'&&p.author!=='char')||p.revoked||typeof p.text!=='string'||!p.text.trim()||
      p.text.length>16000||p.kind&&p.kind!=='voiceMessage'||typeof at!=='number'||!Number.isSafeInteger(at))continue;
    const day=local(at).schedule;
    if(from&&day<from||to&&day>to||days.has(day))continue;
    if(!row.voice&&typeof p.shopOrderId==='string'&&selfOrder(db,p.shopOrderId))continue;
    days.add(day);
    if(!from||from===to)break;
  }
  return days;
}
