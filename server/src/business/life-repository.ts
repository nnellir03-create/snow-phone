import type {NoteKind,NoteWindows} from './note-window.ts';
import {readSnapshot,applyOperation,canonicalDigest} from './operation.ts';
import {hosts,habitChange,readControl,saveControl,type CheckinSources} from './wake-repository.ts';
import type {DatabaseSync,StatementSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {fail} from '../contracts.ts';
import {validSchedule} from '../core/daily-input.ts';
import type {ConversationRepository} from './conversation-repository.ts';
import {record} from './conversation-import.ts';
import {lifeDomains,type LifeDomain,type LifeEntry,type LifeImport} from './life-import.ts';
import type {Profile} from './profile-repository.ts';

const tables:Record<LifeDomain,string>={
  diary:'role_diaries',schedule:'role_schedules',calendar:'calendar_events','desktop-note':'desktop_notes',
  'relationship-date':'app_records','habit-checkin':'app_records','habit-wakeup':'app_records',
  'desktop-note-plan':'app_records','daily-attempt':'app_records'
};
const viewDomains={
  all:lifeDomains,
  calendar:['calendar'],
  activity:['schedule'],
  chat:['schedule','habit-checkin']
} as const;
const shared=new Set<LifeDomain>(['relationship-date','habit-checkin']);
type DataRow={id:string;role_id:string|null;ordinal:number;revision:number;deleted:number;payload:string};
export type LifeChange={domain:LifeDomain|'insights';id:string;role:string|null;expectedRevision:number;
  action:'save'|'delete';payload?:Profile};
export type HabitReport={role:string;id:string;message:Profile;
  consumed:{day:string;field:'waterCups'|'mealsLogged'|'steps';value:number}[]};

export function localDate(value:unknown):value is string{
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value))return false;
  const date=new Date(value+'T00:00:00.000Z');
  return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
}
const publicEntry=(row:DataRow)=>({id:row.id,role:row.role_id,revision:row.revision,payload:JSON.parse(row.payload) as Profile});
const domainClause=(domain:LifeDomain)=>tables[domain]==='app_records'?{sql:'domain=? AND ',params:[domain]}:{sql:'',params:[]};

export class LifeRepository{
  private readonly imported;
  private readonly character;

  // Only table and visibility shape vary. Bind role and domain on every read.
  private readonly collectionQueries=new Map<string,StatementSync>();

  constructor(private readonly db:DatabaseSync,private readonly write:<T>(run:()=>T)=>T,
    private readonly conversations:ConversationRepository,private readonly hasNoteGrant:(id:string)=>boolean,
    private readonly windows:NoteWindows){
    this.imported=db.prepare('SELECT 1 FROM imports WHERE life_summary IS NOT NULL');
    this.character=db.prepare("SELECT revision,payload FROM profiles WHERE kind='char' AND id=?");
  }

  noteZone?:(fallback?:string)=>string|undefined;
  noteNow(){return hosts.get(this.db)?.now()??Date.now();}
  noteWindow(role:string,kind:NoteKind,zone?:string,now=this.noteNow()){
    const {available,recent}=this.windows.read(role,kind,this.noteZone?.()||hosts.get(this.db)?.zone||zone||'UTC',now);
    return {available,recent};
  }
  canGenerateDesktopPlan(role:string,day:string,zone:string){
    const local=this.noteZone?.(zone)||hosts.get(this.db)?.zone||zone;
    const window=this.windows.read(role,'desktop',local,this.noteNow());
    // Only legacy generation needs an empty day. A saved draft uses the ordinary publication window.
    return window.today===day&&window.count===0&&window.available;
  }

  recordNote(role:string,kind:NoteKind,text:string,at:number){
    const host=hosts.get(this.db);
    // The non-account archive editor also accepts historical batches. Live account
    // writes always use the server clock, never a supplied publication time.
    const now=this.noteNow();
    if(!this.noteZone&&!host&&at<now-7*86400000)return;
    this.windows.save(role,kind,this.noteZone?.()||host?.zone||'UTC',now,text);
  }

  import(digest:string,plan:LifeImport){
    const existing=this.db.prepare('SELECT life_summary FROM imports WHERE digest=?').get(digest);
    if(typeof existing?.life_summary==='string')return {summary:JSON.parse(existing.life_summary),replayed:true};
    for(const entry of plan.entries)this.insert(entry);
    const issue=this.db.prepare("INSERT INTO import_issues VALUES(?,'character_life',?,?,?)");
    plan.issues.forEach(({path,code,payload},index)=>issue.run(digest,index,code,JSON.stringify({path,payload})));
    this.db.prepare('UPDATE imports SET life_summary=? WHERE digest=?').run(JSON.stringify(plan.summary),digest);
    return {summary:plan.summary,replayed:false};
  }

  private ready(){
    if(!this.imported.get())return fail(409,'business_character_life_legacy');
  }

  private profile(role:string){
    const row=this.character.get(role);
    if(!row)return fail(404,'business_role_missing');
    return {revision:Number(row.revision),payload:JSON.parse(String(row.payload)) as Profile};
  }

  private insert(entry:LifeEntry){
    const app=tables[entry.domain]==='app_records';
    this.db.prepare(`INSERT INTO ${tables[entry.domain]}(id,role_id,ordinal,revision,legacy_id,payload${app?',domain':''})
      VALUES(?,?,?,?,?,?${app?',?':''})`).run(entry.id,entry.role,entry.ordinal,1,entry.legacyId,
      JSON.stringify(entry.payload),...(app?[entry.domain]:[]));
  }

  calendarStamp(role:string){
    this.ready();
    const hash=createHash('sha256');
    for(const row of this.db.prepare('SELECT id,revision FROM calendar_events WHERE role_id=? AND deleted=0 ORDER BY id').iterate(role))
      hash.update(JSON.stringify(row));
    return hash.digest('hex');
  }
  read(role?:string,view:keyof typeof viewDomains='all',desktop=false){
    return readSnapshot(this.db,()=>{
      this.ready();
      const actor=role===undefined?undefined:this.profile(role);
      const profile=view==='all'||view==='chat'?actor:undefined;
      const roleParams=role===undefined?[]:[role];
      const domains=desktop?(['diary','schedule','habit-wakeup','daily-attempt'] as const):viewDomains[view];
      const collections=Object.fromEntries(domains.map(domain=>{
        const filter=domainClause(domain);
        const sharedBoard=['calendar','desktop-note','desktop-note-plan'].includes(domain);
        let condition='(role_id=? OR role_id IS NULL)';
        if(role===undefined)condition=sharedBoard?'1=1':'role_id IS NULL';
        const recent=desktop&&domain==='diary';
        const sql=`SELECT * FROM ${tables[domain]} WHERE ${filter.sql}deleted=0 AND ${condition}
          ORDER BY ${recent?'ordinal DESC,id DESC LIMIT 2':'ordinal,id'}`;
        let query=this.collectionQueries.get(sql);
        if(!query){
          query=this.db.prepare(sql);
          this.collectionQueries.set(sql,query);
        }
        const rows=query.all(...filter.params,...roleParams) as DataRow[];
        return [domain,(recent?rows.reverse():rows).map(publicEntry)];
      }));
      return {role:role??null,collections,insights:profile?{revision:profile.revision,
        payload:profile.payload.chatInsights??null}:null};
    });
  }

  fromPage(operationId:string,changes:LifeChange[],report?:HabitReport,sources?:CheckinSources){
    return this.write(()=>{
      if(this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='daily_control'").get()){
        for(const {domain,id} of changes){
          const kind=domain==='daily-attempt'?id.split('|').at(-2):domain;
          if(kind&&this.db.prepare('SELECT 1 FROM daily_control WHERE kind=?').get(kind))
            return fail(409,'daily_managed');
        }
      }
      if(report&&hosts.has(this.db))return fail(409,'wake_managed');
      return this.mutate(operationId,changes,report,sources);
    });
  }

  mutate(operationId:string,changes:LifeChange[],report?:HabitReport,sources:CheckinSources=new Map()){
    const digest=canonicalDigest({kind:'character-life',changes,report});
    return this.write(()=>{
      this.ready();
      return applyOperation(this.db,operationId,digest,()=>({
        changes:changes.map(change=>this.change(change,sources)),
        message:report?this.consumeHabitReport(report,changes):null
      }));
    });
  }

  private consumeHabitReport(report:HabitReport,changes:LifeChange[]){
    const {role,id,message,consumed}=report;
    if(message.author!=='char'||message.kind!=='habitCheckin'||(message.role!==undefined&&message.role!==role)||
        (message.id!==undefined&&message.id!==id)||changes.some(change=>change.domain==='habit-wakeup'&&change.role===role))
      return fail(400,'business_habit_report_invalid');
    const row=this.db.prepare(`SELECT * FROM app_records WHERE domain='habit-wakeup'
      AND id=? AND role_id=? AND deleted=0`).get(role,role) as DataRow|undefined;
    const payload=row?JSON.parse(row.payload) as Profile:undefined;
    if(!row||!payload||!record(payload.updates))return fail(409,'business_habit_report_stale');
    const updates=payload.updates;
    let removed=0;
    for(const {day,field,value} of consumed){
      if(!localDate(day))return fail(400,'business_habit_report_invalid');
      const pending=updates[day];
      if(!record(pending)||!Object.hasOwn(pending,field)||pending[field]!==value)continue;
      delete pending[field];
      if(Object.keys(pending).length===0)delete updates[day];
      removed++;
    }
    if(!removed)return fail(409,'business_habit_report_stale');
    this.db.prepare(`UPDATE app_records SET payload=?,revision=revision+1 WHERE domain='habit-wakeup' AND id=?`)
      .run(JSON.stringify(payload),role);
    return this.conversations.appendHabitReport(role,id,message);
  }

  private change(change:LifeChange,sources:CheckinSources){
    const {domain,id,role,expectedRevision,action}=change;
    const profile=role===null?undefined:this.profile(role);
    if(domain==='insights'){
      if(!profile||role!==id||action!=='save'||!change.payload)return fail(400,'business_life_scope_invalid');
      if(profile.revision!==expectedRevision)return fail(409,'business_revision_conflict');
      const payload={...record(profile.payload.chatInsights)&&profile.payload.chatInsights,...change.payload};
      this.db.prepare("UPDATE profiles SET payload=?,revision=revision+1 WHERE kind='char' AND id=?")
        .run(JSON.stringify({...profile.payload,chatInsights:payload}),role);
      // A reply can update chat insights after the user message queued its idle turn.
      // Advance only the exact preceding revision, never rebase across a profile or grant edit.
      if(hosts.get(this.db)?.managed?.owner===true&&this.hasNoteGrant(role)){
        const state=readControl(this.db,role);
        if(state.idle&&!state.idle.follow&&state.idle.profileRevision===expectedRevision){
          state.idle.profileRevision=expectedRevision+1;
          saveControl(this.db,role,state);
        }
      }
      return {id,role,revision:expectedRevision+1,payload};
    }
    if((shared.has(domain)&&role!==null)||(!shared.has(domain)&&domain!=='calendar'&&role===null))
      return fail(400,'business_life_scope_invalid');
    if((['schedule','habit-wakeup'].includes(domain)&&id!==role)||
      (domain==='relationship-date'&&id!=='date')||(domain==='desktop-note-plan'&&id!=='plan')||
      (domain==='habit-checkin'&&!localDate(id))||(domain==='daily-attempt'&&
        (!role||!['diary','schedule'].some(task=>id===role+'|'+task+'|'+id.slice(-10))||!localDate(id.slice(-10)))))
      return fail(400,'business_life_key_invalid');
    const table=tables[domain],filter=domainClause(domain);
    const key=filter.sql+'id=?'+(domain==='diary'?' AND role_id=?':'');
    const params=[...filter.params,id,...(domain==='diary'?[role]:[])];
    const row=this.db.prepare(`SELECT * FROM ${table} WHERE ${key}`).get(...params) as DataRow|undefined;
    if(row&&row.role_id!==role&&domain!=='calendar'&&domain!=='desktop-note-plan')
      return fail(404,'business_life_record_missing');
    if((row?.revision??0)!==expectedRevision)return fail(409,'business_revision_conflict');

    if(domain==='habit-checkin'&&hosts.has(this.db)&&!sources.has(id))
      sources.set(id,row&&!row.deleted?JSON.parse(row.payload):{});
    if(domain==='habit-wakeup'&&role)habitChange(this.db,role,sources,action==='save'?change.payload:undefined);
    if(action==='delete'){
      if(!row||row.deleted||row.role_id!==role)return fail(404,'business_life_record_missing');
      this.db.prepare(`UPDATE ${table} SET deleted=1,revision=revision+1 WHERE ${key}`).run(...params);
      return {id,role,revision:expectedRevision+1,deleted:true};
    }
    if(!change.payload)return fail(400,'business_life_payload_invalid');
    const previous=row?JSON.parse(row.payload) as Profile:{};
    // A new day's placeholder must not inherit the previous note, time or dispatch marker.
    const payload=domain==='desktop-note-plan'&&previous.day!==change.payload.day?
      {...change.payload}:{...previous,...change.payload};
    this.validate(domain,role,id,payload,previous,row?.deleted!==0);
    if(domain==='desktop-note'&&role&&(!row||row.deleted||previous.text!==payload.text)){
      this.recordNote(role,'desktop',String(payload.text),Number(payload.createdAt));
    }
    const newOrdinal=!row||domain==='calendar'||row.deleted;
    const ordinal=newOrdinal?this.ordinal(domain):row.ordinal;
    if(row)this.db.prepare(`UPDATE ${table} SET role_id=?,ordinal=?,revision=revision+1,deleted=0,payload=? WHERE ${key}`)
      .run(role,ordinal,JSON.stringify(payload),...params);
    else this.insert({domain,id,role,ordinal,payload,legacyId:null});
    if(domain==='desktop-note'||domain==='daily-attempt')this.trim(domain);
    return {id,role,revision:expectedRevision+1,payload};
  }

  private ordinal(domain:LifeDomain){
    const filter=domainClause(domain);
    const direction=domain==='desktop-note'?'MIN':'MAX';
    const row=this.db.prepare(`SELECT COALESCE(${direction}(ordinal),0) AS current FROM ${tables[domain]}
      WHERE ${filter.sql}1=1`).get(...filter.params);
    return Number(row?.current)+(domain==='desktop-note'?-1:1);
  }

  private trim(domain:'desktop-note'|'daily-attempt'){
    const filter=domainClause(domain);
    const table=tables[domain],order=domain==='desktop-note'?'ASC':'DESC';
    this.db.prepare(`DELETE FROM ${table} WHERE rowid IN
      (SELECT rowid FROM ${table} WHERE ${filter.sql}deleted=0 ORDER BY ordinal ${order},id LIMIT -1 OFFSET ?)`)
      .run(...filter.params,domain==='desktop-note'?30:120);
  }

  private validate(domain:LifeDomain,role:string|null,id:string,payload:Profile,previous:Profile,activate:boolean){
    if(domain==='diary'||domain==='schedule'){
      if(!localDate(payload.day)||typeof payload.text!=='string'||!payload.text.trim())
        return fail(400,'business_life_payload_invalid');
      if(domain==='schedule'&&!validSchedule(payload.text))return fail(400,'business_schedule_format_invalid');
      if(domain==='schedule'&&localDate(previous.day)&&payload.day<previous.day)
        return fail(409,'business_schedule_stale');
      if(domain==='diary'&&(activate||previous.day!==payload.day)&&this.db.prepare(`SELECT 1 FROM role_diaries
          WHERE role_id=? AND id<>? AND local_day=? AND deleted=0`).get(role,id,payload.day))
        return fail(409,'business_diary_day_exists');
    }
    if(domain==='calendar'){
      if(!localDate(payload.date)||typeof payload.title!=='string'||!payload.title.trim()||
        (payload.time!==''&&(typeof payload.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(payload.time))))
        return fail(400,'business_life_payload_invalid');
      payload.id=id;
      payload.role=role??'';
    }
    if(domain==='relationship-date'&&payload.date!==''&&!localDate(payload.date))
      return fail(400,'business_life_payload_invalid');
    if(domain==='desktop-note'||domain==='desktop-note-plan'){
      if((domain==='desktop-note'&&(typeof payload.text!=='string'||!payload.text.trim()))||
        (domain==='desktop-note-plan'&&!localDate(payload.day)))return fail(400,'business_life_payload_invalid');
      payload.roleId=role;
    }
    if(domain==='habit-checkin'&&['habit-water','habit-meals','habit-steps'].some(key=>
      Object.hasOwn(payload,key)&&(!Number.isSafeInteger(payload[key])||Number(payload[key])<0||Number(payload[key])>999999)))
      return fail(400,'business_life_payload_invalid');
    if(domain==='habit-wakeup'&&!record(payload.updates))return fail(400,'business_life_payload_invalid');
    if(domain==='daily-attempt'&&(!Number.isSafeInteger(payload.attempts)||Number(payload.attempts)<0))
      return fail(400,'business_life_payload_invalid');
  }
}
