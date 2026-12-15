import {record,sequence,validId} from './conversation-import.ts';
import type {ImportRow,Profile} from './profile-repository.ts';

export const lifeDomains=['diary','schedule','calendar','desktop-note','relationship-date','habit-checkin',
  'habit-wakeup','desktop-note-plan','daily-attempt'] as const;
export type LifeDomain=typeof lifeDomains[number];
export type LifeEntry={domain:LifeDomain;id:string;role:string|null;ordinal:number;legacyId:string|null;payload:Profile};
export type LifeImport={entries:LifeEntry[];issues:{code:string;path:string;payload:unknown}[];summary:object};

export function planLifeImport(data:Profile,digest:string,profiles:ImportRow[]):LifeImport{
  const entries:LifeEntry[]=[];
  const issues:LifeImport['issues']=[];
  const roles=new Map<string,string|null>();
  for(const {row,legacyId} of profiles){
    if(row.kind==='char'&&legacyId!==null&&validId(JSON.parse(legacyId)))
      roles.set(JSON.parse(legacyId),roles.has(JSON.parse(legacyId))?null:row.id);
  }
  const append=(domain:LifeDomain,id:string,role:string|null,payload:Profile,legacyId:string|null=null)=>{
    entries.push({domain,id,role,ordinal:entries.length,legacyId,payload});
  };
  const bad=(path:string,payload:unknown,code='invalid_life_record')=>issues.push({path,payload,code});
  const list=(value:unknown,path:string)=>{
    if(value===undefined)return [];
    if(Array.isArray(value))return value as unknown[];
    bad(path,value);
    return [];
  };
  for(const {row} of profiles){
    if(row.kind!=='char')continue;
    const profile=JSON.parse(row.payload) as Profile;
    const daily=profile.chatDaily;
    const path='roles.'+row.ordinal+'.chatDaily';
    if(daily===undefined||daily===null)continue;
    if(!record(daily)){bad(path,daily);continue;}
    const values=list(daily.diaries,path+'.diaries');
    const diaryId=sequence(values,digest,'diary:'+row.id);
    values.forEach((value,index)=>{
      if(!record(value)){bad(path+'.diaries.'+index,value);return;}
      const note=diaryId(value,index);
      // Diary IDs need only be unique within the character.
      append('diary',note.id,row.id,note.payload,note.legacyId);
    });
    if(record(daily.schedule))append('schedule',row.id,row.id,daily.schedule);
    else if(daily.schedule!==undefined&&daily.schedule!==null)bad(path+'.schedule',daily.schedule);
  }
  const events=list(data.events,'events');
  const eventId=sequence(events,digest,'calendar');
  events.forEach((value,index)=>{
    const path='events.'+index;
    if(!record(value)){bad(path,value);return;}
    const role=value.role===undefined||value.role===null||value.role===''?null:
      validId(value.role)?roles.get(value.role)??undefined:undefined;
    if(role===undefined){bad(path,value,'unresolved_life_role');return;}
    const entry=eventId(value,index);
    append('calendar',entry.id,role,entry.payload,entry.legacyId);
  });
  const notes=list(data.desktopNotes,'desktopNotes');
  const noteId=sequence(notes,digest,'desktop-note');
  notes.forEach((value,index)=>{
    const path='desktopNotes.'+index;
    if(!record(value)){bad(path,value);return;}
    const role=validId(value.roleId)?roles.get(value.roleId):undefined;
    if(!role){bad(path,value,'unresolved_life_role');return;}
    const entry=noteId(value,index);
    append('desktop-note',entry.id,role,entry.payload,entry.legacyId);
  });
  if(Object.hasOwn(data,'date'))append('relationship-date','date',null,{date:data.date});
  if(record(data.desktopNotePlan)){
    const role=validId(data.desktopNotePlan.roleId)?roles.get(data.desktopNotePlan.roleId):undefined;
    if(role)append('desktop-note-plan','plan',role,data.desktopNotePlan);
    else bad('desktopNotePlan',data.desktopNotePlan,'unresolved_life_role');
  }else if(data.desktopNotePlan!==undefined&&data.desktopNotePlan!==null)bad('desktopNotePlan',data.desktopNotePlan);

  for(const [domain,source,value] of [
    ['habit-checkin','habitCheckins',data.habitCheckins],
    ['habit-wakeup','habitWakeups',data.habitWakeups],
    ['daily-attempt','settings.dailyGenAttempts',record(data.settings)?data.settings.dailyGenAttempts:undefined]
  ] as const){
    if(value===undefined)continue;
    if(!record(value)){bad(source,value);continue;}
    for(const [key,payload] of Object.entries(value)){
      if(!record(payload)){bad(source+'.'+key,payload);continue;}
      if(domain==='habit-checkin'){append(domain,key,null,payload);continue;}
      const roleKey=domain==='daily-attempt'?/^(.*)\|(diary|schedule)\|\d{4}-\d{2}-\d{2}$/.exec(key)?.[1]:key;
      const role=roleKey?roles.get(roleKey):undefined;
      if(role)append(domain,domain==='habit-wakeup'?role:key,role,payload,JSON.stringify(key));
      else bad(source+'.'+key,payload,'unresolved_life_role');
    }
  }
  const counts=Object.fromEntries(lifeDomains.map(domain=>[domain,0]));
  for(const entry of entries)counts[entry.domain]++;
  return {entries,issues,summary:{counts,quarantined:issues.length}};
}
