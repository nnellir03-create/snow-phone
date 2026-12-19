import {ProfileRepository} from '../business/profile-repository.ts';
import {fail} from '../contracts.ts';
import {calendarRange,consistentResult} from './app-tool-policy.ts';

export const calendarRole='synthetic-f3-calendar';

export function readRoleCalendar(repo:ProfileRepository,role:string,args:Record<string,unknown>){
  if(repo.source()!=='sqlite'||!calendarRange.safeParse(args).success)return fail(400,'invalid_tool_arguments');
  const view=repo.life.read(role,'calendar');
  if(view.role!==role||!view.collections.calendar)return fail(409,'business_revision_conflict');
  const events=view.collections.calendar.filter(row=>row.role===role&&row.id!=='anniversary')
    .map(row=>({...row.payload,id:row.id}));
  return projectRange(events,args);
}

// Only the in-memory host may opt in. A successful business transaction invalidates
// pending reads even if a record was deleted and recreated with the same contents.
export class CalendarTrialRepository extends ProfileRepository {
  private serial=0;
  constructor(){super(':memory:');}
  override transaction<T>(run:()=>T):T{
    const result=super.transaction(run);
    // The base constructor also runs migrations before subclass fields are initialized.
    if(this.serial!==undefined)this.serial++;
    return result;
  }
  pin(role:string){
    if(role!==calendarRole)return fail(403,'app_tool_permission_denied');
    if(this.source()!=='sqlite')return fail(409,'business_character_life_legacy');
    const version=this.serial;
    const verify=()=>{
      this.assertActive();
      if(this.serial!==version)return fail(409,'business_revision_conflict');
    };
    return {verify,execute:(args:Record<string,unknown>)=>{
      verify();
      if(!calendarRange.safeParse(args).success)return fail(400,'invalid_tool_arguments');
      const result=readRoleCalendar(this,role,args);
      verify();
      return result;
    }};
  }
}

const validDay=(date:unknown):date is string=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&
  Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;

// The bridge validates the inclusive range before calling this function. Dates are
// civil labels, never instants in the server's time zone. Originals precede repeats.
function projectRange(events:Record<string,unknown>[],args:Record<string,unknown>){
  const start=String(args.startDate),end=String(args.endDate);
  const month=(day:string)=>Number(day.slice(0,4))*12+Number(day.slice(5,7))-1;
  const matches=new Map<string,{date:string;time:string;title:string}>();
  for(let i=month(start);i<=month(end);i++){
    const label=String(Math.floor(i/12)).padStart(4,'0')+'-'+String(i%12+1).padStart(2,'0');
    for(const repeat of [false,true])for(const event of events){
      if(!validDay(event.date)||typeof event.title!=='string')continue;
      const original=event.date.slice(0,7);
      if(repeat){
        if(label<=original||label<'1000-01'||(event.repeat!=='monthly'&&
          !(event.repeat==='yearly'&&label.slice(5)===original.slice(5))))continue;
      }else if(original!==label)continue;
      const date=label+event.date.slice(7);
      if(date<start||date>end||!validDay(date))continue;
      const title=event.title.trim().slice(0,60).replace(/[\uD800-\uDBFF]$/u,'');
      if(!title)continue;
      const time=typeof event.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(event.time)?event.time:'';
      matches.set(JSON.stringify([event.id,date,time,title]),{date,time,title});
    }
  }
  const entries=[...matches.values()].sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  const selected=entries.slice(0,Number(args.limit??5));
  while(selected.length&&Buffer.byteLength(JSON.stringify(selected))>600)selected.pop();
  const value={status:selected.length?'ok':'empty',data:{events:selected},truncated:selected.length<entries.length};
  if(!consistentResult('get_calendar_events',args,value))return fail(400,'invalid_tool_result_schema');
  return value;
}
