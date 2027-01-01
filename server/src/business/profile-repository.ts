export type ContactReply={id:string;at:number;text:string[]};
import {readSnapshot,applyOperation} from './operation.ts';
import {noteSchema,NoteWindows} from './note-window.ts';
import {pluginSchemaSQL,pluginTables} from './plugin-schema.ts';
import {roleToolReceipt} from './role-tool-receipt.ts';
import {RoleChanges,turnDigest} from './role-changes.ts';
import {amberSchema,amberTables} from './amber-schema.ts';
import {managedSchema,managedTables} from './managed-budget.ts';
import {wakeSchema,wakeTables} from './wake-schema.ts';
import {contactHistory,messageParts,contactBubbles,contactSources} from './chat-context.ts';
import {readWakeInput} from './wake-input.ts';
import {dailySchema,dailyTables} from './daily-schema.ts';
import {backgroundSchema} from './background-schema.ts';
import {createHash} from 'node:crypto';
import {memoryTables,schemaForMemory,trackReplyEdits} from '../memory/schema.ts';
import {appGrantSchema,RecoveryLog} from './recovery.ts';
import type {DatabaseSync,StatementSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {ConversationRepository} from './conversation-repository.ts';
import {installTimeline} from './chat-timeline.ts';
import {chatSparks,type SparkScope} from './chat-spark.ts';
import {conversationMigration} from './conversation-schema.ts';
import type {ConversationImport} from './conversation-import.ts';
import {LifeRepository,localDate} from './life-repository.ts';
import {lifeMigration} from './life-schema.ts';
import type {LifeImport} from './life-import.ts';
import {SocialRepository,forumAuthorEnabled} from './social-repository.ts';
import {socialMigration} from './social-schema.ts';
import type {SocialPlan} from './social-import.ts';
import {LibraryRepository} from './library-repository.ts';
import {libraryMigration} from './library-schema.ts';
import type {LibraryImport} from './library-import.ts';
import {AppsRepository} from './apps-repository.ts';
import {appsMigration,toolSettings} from './apps-schema.ts';
import type {AppPlan} from './apps-import.ts';
import {fail} from '../contracts.ts';

export type Profile = Record<string, unknown>;
export type ProfileKind = 'user' | 'char';
export type ProfileRow = {kind:ProfileKind; id:string; ordinal:number; revision:number; payload:string};
export type ImportRow = {row:ProfileRow; legacyId:string|null};
export type ImportIssue = {kind:ProfileKind; ordinal:number; code:string; payload:unknown};
const migrations=[
  `CREATE TABLE profiles (
     kind TEXT NOT NULL CHECK(kind IN ('user','char')), id TEXT NOT NULL, ordinal INTEGER NOT NULL,
     revision INTEGER NOT NULL CHECK(revision>0), payload TEXT NOT NULL CHECK(json_valid(payload)),
     PRIMARY KEY(kind,id), CHECK(kind<>'user' OR id='user')
   ) STRICT;
   CREATE INDEX profiles_order ON profiles(kind,ordinal,id);
   CREATE TABLE imports (digest TEXT PRIMARY KEY, summary TEXT NOT NULL CHECK(json_valid(summary))) STRICT;
   CREATE TABLE legacy_map (
     digest TEXT NOT NULL REFERENCES imports(digest), kind TEXT NOT NULL, ordinal INTEGER NOT NULL,
     legacy_id TEXT CHECK(legacy_id IS NULL OR json_valid(legacy_id)), id TEXT NOT NULL, PRIMARY KEY(digest,kind,ordinal),
     FOREIGN KEY(kind,id) REFERENCES profiles(kind,id)
   ) STRICT;
   CREATE TABLE import_issues (
     digest TEXT NOT NULL REFERENCES imports(digest), kind TEXT NOT NULL, ordinal INTEGER NOT NULL,
     code TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(digest,kind,ordinal)
   ) STRICT;`,
  `CREATE TABLE operations (
     id TEXT PRIMARY KEY, digest TEXT NOT NULL, result TEXT NOT NULL CHECK(json_valid(result))
   ) STRICT;`,
  conversationMigration,
  lifeMigration,
  socialMigration,
  libraryMigration,
  appsMigration
];

import {settings as accountSettings,confirmed,pending} from './wake-repository.ts';
import {characterCard,roleProfileFields,wakeContext} from '../core/wake-context.ts';
import {activeSchedule,calendar,conversationDays,dailySource,validSchedule,type AccountLifeClock,type DailyKind} from '../core/daily-input.ts';
import type {DailyAvailability,DailyProof,DailyScope,DailyState} from '../core/account-daily.ts';
const bookkeeping=new Set<string>([...pluginTables,...amberTables,...managedTables,...wakeTables,...dailyTables,
  ...memoryTables,'note_success','role_game_matches','role_app_defaults','role_app_grants','background_jobs']);
const grantKey=(role?:string)=>'role-grants:'+(role?createHash('sha256').update(role).digest('hex'):'all');

// A garden visit advances the shared couple revision without changing the invitation source.
function invitationStamp({garden,...source}:Record<string,unknown>){
  return createHash('sha256').update(JSON.stringify(source)).digest('hex');
}

function affectsPage({entity,after}:{entity:string;after:string|null}){
  if(bookkeeping.has(entity))return false;
  // A dispatch claim is durable before the browser applies the actual edit.
  if(entity==='operations'&&after){
    const [id,digest,result]=JSON.parse(after);
    if(result==='{"dispatched":true}'&&id.startsWith('role:'+digest+':'))return false;
  }
  return true;
}

export class ProfileRepository {
  private readonly db:DatabaseSync;
  private readonly profileById;
  private readonly toolsEnabled;
  readonly conversations:ConversationRepository;
  readonly life:LifeRepository;
  readonly social:SocialRepository;
  readonly apps:AppsRepository;
  readonly library?:LibraryRepository;
  private recovery?:RecoveryLog;
  constructor(filename:string,mediaRoot?:string,recovery?:{path:string;generation:string;initialize?:boolean}){
    this.db=openDatabase('business',filename);
    try{
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
      this.transaction(()=>{
        const version=Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
        if(version>migrations.length)throw Error('Unsupported business database version.');
        for(let index=version;index<migrations.length;index++){
          this.db.exec(migrations[index]);
          this.db.exec('PRAGMA user_version='+String(index+1));
        }
        installTimeline(this.db);
        this.db.exec(trackReplyEdits);
      });
    }catch(error){this.db.close();throw error;}
    try{
      this.profileById=this.db.prepare('SELECT * FROM profiles WHERE kind=? AND id=?');
      this.toolsEnabled=this.db.prepare(`SELECT 1 ${toolSettings}`);
      if(recovery)this.recovery=new RecoveryLog(this.db,recovery.path,recovery.generation,recovery.initialize);
      else if(this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='recovery_head'").get())throw Error('Recovery log required');
    }catch(error){this.db.close();throw error;}
    this.conversations=new ConversationRepository(this.db,run=>this.transaction(run));
    this.life=new LifeRepository(this.db,run=>this.transaction(run),this.conversations,role=>!!this.noteGrant(role),
      new NoteWindows(this.db,()=>this.enableSchema(noteSchema)));
    this.social=new SocialRepository(this.db,run=>this.transaction(run),this.conversations,this.life);
    this.apps=new AppsRepository(this.db,run=>this.transaction(run),this.conversations);
    if(mediaRoot!==undefined)this.library=new LibraryRepository(this.db,run=>this.transaction(run),mediaRoot);
  }
  private checkWrite?:()=>void;
  guardWrites(guard:()=>void){
    if(this.checkWrite&&this.checkWrite!==guard)throw Error('Cannot replace business write guard');
    this.checkWrite=guard;
  }
  assertActive(){this.checkWrite?.();}
  chatSparks(zone:string,now=Date.now(),scope?:SparkScope){
    this.assertActive();
    return chatSparks(this.db,this.life.noteZone?.(zone)??zone,now,scope);
  }
  assertBackgroundAuthority(guard:()=>void,generation:string){
    if(!this.checkWrite||this.checkWrite!==guard)throw Error('Background authority guard mismatch');
    this.assertActive();
    if(this.watermark()?.generation!==generation)throw Error('Background generation mismatch');
  }
  pageReceipt(id:string){
    const row=this.db.prepare('SELECT digest,result FROM operations WHERE id=?').get('page:'+id);
    return row?{digest:String(row.digest),sequence:Number(JSON.parse(String(row.result)).sequence)}:null;
  }
  recordPage(id:string,digest:string,sequence:number){
    if(!this.db.isTransaction)throw Error('Page transaction required');
    this.db.prepare('INSERT INTO operations VALUES(?,?,?)').run('page:'+id,digest,JSON.stringify({sequence}));
  }
  // One dispatch per turn and effect. A marker never asserts that the operation succeeded.
  turnEffects(role:string,turn:string){
    const digest=turnDigest(role,turn);
    const prefix='role:'+digest+':';
    return {
      sent:()=>new Set(this.db.prepare('SELECT id FROM operations WHERE id GLOB ?').all(prefix+'*')
        .map(row=>String(row.id).slice(prefix.length))),
      claim:(effect:string,target?:unknown)=>{
        const key=target===undefined?effect:effect+':'+createHash('sha256').update(String(target)).digest('hex');
        return this.transaction(()=>this.db.prepare("INSERT OR IGNORE INTO operations VALUES(?,?,'{\"dispatched\":true}')")
          .run(prefix+key,digest).changes===1);
      }
    };
  }
  wakeManaged(){
    return !!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='wake_control'").get();
  }
  // Keep switch edges in the same transaction as the actual profile or page
  // write. The short execution window never needs to enter a user archive.
  private contactGaps?:StatementSync;
  watchContactGates(){
    if(this.contactGaps)return;
    this.db.exec('CREATE TEMP TABLE wake_contact_gaps(scope TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER) STRICT');
    this.contactGaps=this.db.prepare("SELECT 1 FROM wake_contact_gaps WHERE (scope=? OR (scope='' AND ?)) AND since<=? AND (until IS NULL OR until>?) LIMIT 1");
    this.apps.contactChanged=enabled=>this.contactEdge('',enabled);
  }
  private contactEdge(scope:string,enabled:boolean){
    const now=Date.now();
    this.db.prepare('DELETE FROM wake_contact_gaps WHERE until<=?').run(now-120000);
    if(!enabled)this.db.prepare('INSERT INTO wake_contact_gaps VALUES(?,?,NULL)').run(scope,now);
    else if(!this.db.prepare('UPDATE wake_contact_gaps SET until=? WHERE scope=? AND until IS NULL').run(now,scope).changes){
      // A lazy host may first observe an already-disabled switch.
      this.db.prepare('INSERT INTO wake_contact_gaps VALUES(?,0,?)').run(scope,now);
    }
  }
  naturalWake?: (role:string)=>boolean;
  legacyNaturalEnabled(){return accountSettings(this.db).legacyNatural;}
  contactPausedAt(role:string,at:number,independent=false){
    return !!this.contactGaps?.get(role,independent?0:1,at,at);
  }
  // Grants belong to this business database. Never serialize them into browser archives.
  private hasAppGrants=false;
  // In-flight wake decisions cannot survive a revoke and immediate re-grant.
  private noteEpoch=0;
  private noteRevocations=new Map<string,number>();
  private outreachEpoch=0;
  private outreachRevocations=new Map<string,number>();
  workflowVersion(role:string){
    const head=this.pageHead();
    if(head)return [head,this.changes.revokedAt(role)];
    return this.db.prepare('SELECT digest FROM operations WHERE id IN (?,?) ORDER BY id').all(grantKey(),grantKey(role));
  }
  noteGrant(role:string){
    if(this.hasAppGrants&&this.db.prepare("SELECT 1 FROM role_app_grants WHERE role=? AND scope='notes.read'").get(role))
      return [this.noteEpoch,this.noteRevocations.get(role)??0];
  }
  gameTransaction<T>(role:string,run:(db:DatabaseSync)=>T):T{
    return this.transaction(()=>{
      if(!this.hasAppGrants||!this.get('char',role)||
        !this.db.prepare("SELECT 1 FROM role_app_grants WHERE role=? AND scope='game.play'").get(role)||
        !this.toolsEnabled.get())
        return fail(403,'app_tool_permission_denied');
      return run(this.db);
    });
  }
  appGrants(accountTools=false){
    const db=this.db;
    const initialize=accountTools&&!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='role_app_defaults'").get();
    this.transaction(()=>db.exec(appGrantSchema));
    this.hasAppGrants=true;
    this.recovery?.watch();
    // Only seed defaults when the account store is created. Empty defaults after a revoke are intentional.
    if(initialize)this.transaction(()=>db.exec("INSERT INTO role_app_defaults VALUES ('character.schedule.read'),('garden.read')"));
    const enabled=()=>!accountTools||!!this.toolsEnabled.get();
    const scopesForRole=db.prepare(`SELECT scope FROM role_app_grants WHERE role=?
      AND EXISTS(SELECT 1 FROM profiles WHERE kind='char' AND id=?)`);
    return {
      accountTools,
      receipt:roleToolReceipt.bind(null,db,accountTools),
      dailyTargets:(role:string,zone:string)=>this.accountDailyTargets(role,zone,Date.now()),
      dailySaved:(role:string,kind:DailyKind,day:string)=>this.accountDailyState(role,kind,day,{now:Date.now(),mcp:true})==='saved',
      dailyEnabled:(role:string,kind:DailyKind)=>this.dailyEnabled(role,kind,true),
      forumAuthor:(role:string)=>forumAuthorEnabled(db,role),
      defaults:(scopes:string[])=>this.transaction(()=>{
        if(!enabled()||scopes.some(scope=>!['garden.read','character.schedule.read'].includes(scope)))return fail(403,'app_tool_permission_denied');
        db.exec('DELETE FROM role_app_defaults');
        for(const scope of new Set(scopes))db.prepare('INSERT INTO role_app_defaults VALUES(?)').run(scope);
      }),
      read:(role:string)=>!enabled()?[]:scopesForRole.all(role,role).map(row=>String(row.scope)),
      allow:(role:string,scope:string)=>this.transaction(()=>{
        if(!enabled()||!this.get('char',role))return fail(403,'app_tool_permission_denied');
        db.prepare('INSERT OR IGNORE INTO role_app_grants VALUES(?,?)').run(role,scope);
      }),
      remove:(role?:string,scope?:string)=>this.transaction(()=>{
        if(!role){
          this.outreachEpoch++;
          this.outreachRevocations.clear();
        }else if(!scope||['calendar.read','character.schedule.read','garden.read','notes.read'].includes(scope)){
          this.outreachRevocations.set(role,(this.outreachRevocations.get(role)??0)+1);
        }
        if(!role){
          this.noteEpoch++;
          this.noteRevocations.clear();
        }else if(!scope||scope==='notes.read'){
          this.noteRevocations.set(role,(this.noteRevocations.get(role)??0)+1);
        }
        if(!role)db.exec('DELETE FROM role_game_matches');
        else if(!scope||scope==='game.play')db.prepare('DELETE FROM role_game_matches WHERE role=?').run(role);
        if(!scope&&db.prepare("SELECT 1 FROM sqlite_schema WHERE name='role_plugin_grants'").get()){
          if(!role)db.exec('DELETE FROM role_plugin_grants');
          else db.prepare('DELETE FROM role_plugin_grants WHERE role=?').run(role);
        }
        const removed=!role?db.prepare('DELETE FROM role_app_grants').run():
          scope?db.prepare('DELETE FROM role_app_grants WHERE role=? AND scope=?').run(role,scope):
          db.prepare('DELETE FROM role_app_grants WHERE role=?').run(role);
        if(!role)db.exec('DELETE FROM role_app_defaults');
        // Without the account commit log, keep only the last committed revocation
        // per scope owner so a restart and re-grant cannot revive a stale workflow.
        if(!this.recovery&&removed.changes)db.prepare(`INSERT INTO operations VALUES(?,lower(hex(randomblob(16))),'{"revoked":true}')
          ON CONFLICT(id) DO UPDATE SET digest=excluded.digest`).run(grantKey(role));
      })
    };
  }
  timeAware(){
    return accountSettings(this.db).timeAware;
  }
  wakeInput(role:string,zone:string,now:number,since?:number){
    this.assertActive();
    return readWakeInput(this.db,this,role,zone,now,since);
  }
  wakeSourceCurrent(role:string,zone:string,instant:number,event:{kind:string;id:string;at:number}|{kind:string;id:string;at:number}[]){
    const external=(Array.isArray(event)?event:[event]).filter(e=>e.kind==='calendar'||e.kind==='reminder');
    if(!external.length)return ()=>true;
    const due=new Map(this.wakeInput(role,zone,instant).events.map(item=>[item.id,item]));
    if(!external.every(e=>due.get(e.id)?.kind===e.kind&&due.get(e.id)?.at===e.at))return ()=>false;
    const today=calendar(zone,this.accountClock)(instant).schedule;
    const stamp=()=>{
      const access=this.outreachAccess(role,zone,instant,today);
      return access?.calendar&&JSON.stringify([access.revision,access.settingsRevision,access.calendar]);
    };
    const original=stamp();
    return ()=>!!original&&original===stamp();
  }
  private idleAnchor(role:string,before=Number.MAX_SAFE_INTEGER){
    return this.db.prepare(`SELECT id,json_extract(payload,'$.createdAt') AS createdAt FROM messages
      WHERE role_id=? AND deleted=0 AND ordinal<? AND author IN ('user','char')
        AND COALESCE(json_extract(payload,'$.revoked'),0) IN (0,'')
        AND json_type(payload,'$.text')='text' AND json_extract(payload,'$.text')<>''
        AND json_type(payload,'$.createdAt')='integer'
        AND json_extract(payload,'$.createdAt') BETWEEN -9007199254740991 AND 9007199254740991
      ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 1`).get(role,before);
  }
  idleAvailable?:(task:string,time:number,interval:number)=>boolean;
  // Only project identifiers, timestamps and gates. A timer read does not need
  // conversation context, full profiles, device observations or note bodies.
  contactLimit(){return accountSettings(this.db).contactLimit;}
  timedSources(){
    this.assertActive();
    const prefs=accountSettings(this.db);
    const roles=this.db.prepare("SELECT id,payload->'permissions' AS grants FROM profiles WHERE kind='char' ORDER BY ordinal,id")
      .all().map(row=>{
        const permissions=JSON.parse(String(row.grants??'null'));
        const role=String(row.id),contact=permissions?.[0]===true&&(prefs.enabled||this.naturalWake?.(role)===true);
        const anchor=contact&&this.idleAnchor(role);
        return {role,invitationAllowed:permissions?.[0]===true,sense:contact&&permissions?.[14]===true,contact,
          idle:anchor?{time:Number(anchor.createdAt)+prefs.interval,interval:prefs.interval,
            key:JSON.stringify([role,anchor.id,anchor.createdAt])}:undefined};
      });
    const plan=this.db.prepare(`SELECT role_id AS role,json_extract(payload,'$.day') AS day,
      json_extract(payload,'$.minute') AS minute,json_extract(payload,'$.text') AS text
      FROM app_records WHERE domain='desktop-note-plan' AND id='plan' AND deleted=0`).get();
    const couple=this.db.prepare(`SELECT c.role_id AS role,c.payload->'invitation' AS invitation
      FROM app_records s JOIN app_records c ON c.id=json_extract(s.payload,'$.togetherRoleId')
      WHERE s.domain='social-settings' AND s.id='selection' AND s.deleted=0 AND c.domain='couple'
      AND c.deleted=0 AND c.role_id=c.id AND json_extract(c.payload,'$.acceptedAt')`).get();
    return {roles,plan,interval:prefs.interval,couple:couple&&{role:String(couple.role),
      invitation:JSON.parse(String(couple.invitation??'null'))}};
  }
  private outreach(role:string,sense:boolean,peer?:ContactReply){
    const p=this.get('char',role);
    const prefs=accountSettings(this.db);
    if(!p||!prefs.enabled&&!this.naturalWake?.(role))return;
    const profile=JSON.parse(p.payload);
    if(profile.permissions?.[0]!==true||sense&&profile.permissions?.[14]!==true)return;
    let before=Number.MAX_SAFE_INTEGER;
    if(peer){
      const tail=this.db.prepare(`SELECT id,ordinal,payload FROM messages WHERE role_id=? AND deleted=0
        AND author IN ('user','char') ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT ?`).all(role,peer.text.length).reverse();
      if(tail.length===peer.text.length&&tail[0]?.id===peer.id&&tail.every((row,i)=>{
        const item=JSON.parse(String(row.payload));
        return item.author==='char'&&item.kind==='proactive'&&!item.revoked&&
          item.createdAt===peer.at+i&&item.text===peer.text[i];
      }))before=Number(tail[0].ordinal);
    }
    const rows=this.db.prepare(`SELECT id,author,payload FROM messages WHERE role_id=? AND deleted=0 AND ordinal<?
      AND author IN ('user','char') ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 12`).all(role,before);
    const messages=rows.map(r=>({...JSON.parse(String(r.payload)),id:r.id,author:r.author})).filter(m=>!m.revoked&&typeof m.text==='string'&&m.text);
    // Keep the original context window, including untimed legacy text. Only idle
    // scheduling needs a dated anchor, which can precede the entire window.
    let last=sense?messages[0]:messages.find(m=>Number.isSafeInteger(m.createdAt));
    if(!sense&&!last&&rows.length===12){
      last=this.idleAnchor(role,before);
    }
    const visible=messages.reverse().filter(m=>m.kind!=='amber');
    const history=visible.map(m=>({author:m.author,text:m.text}));
    // Keep local refusal checks independent of the selected model history window.
    const selected=prefs.history===undefined?visible.flatMap((m,i)=>{
      const rows=contactBubbles(m.author,m.author==='user'?messageParts(m):[m.text]);
      if(m.deliveryId&&visible[i-1]?.deliveryId===m.deliveryId)Object.defineProperty(rows[0],'continuation',{value:true});
      return rows;
    }):contactHistory(this.db,role,prefs.history,before);
    return {last,interval:prefs.interval,revision:p.revision,settingsRevision:prefs.revision,timeAware:prefs.timeAware,
      recent:history,context:{...wakeContext(this.db,role,profile,prefs.language,contactSources(selected)),history:selected}};
  }
  gardenAccess(role:string){
    this.assertActive();
    if(!this.hasAppGrants)return;
    const row=this.db.prepare(`SELECT c.revision,p.revision AS profile FROM app_records c
      JOIN profiles p ON p.kind='char' AND p.id=c.role_id
      JOIN role_app_grants g ON g.role=p.id AND g.scope='garden.read'
      WHERE c.domain='couple' AND c.id=? AND c.role_id=? AND c.deleted=0
        AND json_extract(c.payload,'$.acceptedAt')>0`).get(role,role);
    if(row)return {gardenRevision:Number(row.revision),revision:[row.profile,this.outreachEpoch,this.outreachRevocations.get(role)??0]};
  }
  gardenVisitor(role:string,desktop=false){
    this.assertActive();
    const selection=this.db.prepare(`SELECT revision FROM app_records WHERE domain='social-settings'
      AND id='selection' AND deleted=0 AND json_extract(payload,'$.coupleDesktopRoleId')=?`).get(role);
    if(!selection&&(!desktop||this.db.prepare(`SELECT COALESCE(
      (SELECT NULLIF(json_extract(payload,'$.coupleDesktopRoleId'),'') FROM app_records
       WHERE domain='social-settings' AND id='selection' AND deleted=0),
      (SELECT id FROM profiles WHERE kind='char' ORDER BY ordinal,id LIMIT 1)) AS role`).get()?.role!==role))return;
    const row=this.get('char',role);
    if(!row)return;
    const p=JSON.parse(row.payload);
    const character=roleProfileFields(characterCard(p),12000);
    // Chat text stays local for refusals and authorized memory selection.
    const recent=this.db.prepare(`SELECT id,revision,author,payload FROM messages WHERE role_id=? AND deleted=0
      AND replaced_by_attempt IS NULL AND author IN ('user','char') ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 12`).all(role)
      .filter(m=>m.author==='user').map(m=>({...JSON.parse(String(m.payload)),id:m.id,revision:m.revision}))
      .filter(m=>!m.revoked&&m.kind!=='amber'&&typeof m.text==='string');
    const history=recent.map(m=>String(m.text));
    const source=accountSettings(this.db).history===0?undefined:recent[0];
    const query=source&&createHash('sha256').update(JSON.stringify([source.id,source.revision,source.text])).digest('hex');
    return {selection:selection?.revision,character,history,query,...(desktop&&{revision:row.revision,
      author:p.name||p.nickname||'Char',allowed:p.permissions?.[0]===true,
      messages:recent.map(m=>[m.id,m.revision])})};
  }
  boardSource(role:string,blocked:(text:string)=>boolean){
    const selected=this.db.prepare(`SELECT json_extract(payload,'$.coupleDesktopRoleId') AS role FROM app_records
      WHERE domain='social-settings' AND id='selection' AND deleted=0`).get()?.role||
      this.db.prepare("SELECT id FROM profiles WHERE kind='char' ORDER BY ordinal,id LIMIT 1").get()?.id;
    if(selected!==role)return;
    const row=this.db.prepare(`SELECT id,turn_id,payload FROM messages WHERE role_id=? AND author='user' AND deleted=0
      AND source_ordinal IS NULL AND replaced_by_attempt IS NULL ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 1`).get(role);
    if(!row)return;
    const source=JSON.parse(String(row.payload));
    if(source.revoked||source.kind==='amber'||!source.text||typeof source.text!=='string'||blocked(source.text))return;
    const sourceTurn=String(row.turn_id||row.id);
    if(this.db.prepare("SELECT 1 FROM desktop_notes WHERE deleted=0 AND role_id=? AND json_extract(payload,'$.sourceTurn')=?").get(role,sourceTurn))return;
    return sourceTurn;
  }
  invitationSource(role:string,day:string){
    const row=this.db.prepare(`SELECT c.revision,s.revision AS selection,c.payload
      FROM app_records c JOIN app_records s ON json_extract(s.payload,'$.togetherRoleId')=c.id
      WHERE s.domain='social-settings' AND s.id='selection' AND s.deleted=0 AND c.domain='couple'
      AND c.id=? AND c.role_id=c.id AND c.deleted=0 AND json_extract(c.payload,'$.acceptedAt')`).get(role);
    if(!row)return;
    const data=JSON.parse(String(row.payload)),invitation=data.invitation;
    if(invitation?.day===day&&(invitation.done||invitation.question||invitation.generationAttempted||invitation.generationError))return;
    const source=this.outreach(role,false);
    if(source)return {revision:Number(row.revision),couple:invitationStamp(data),selection:row.selection,profile:source.revision,
      settings:source.settingsRevision,context:source.context};
  }
  contactCandidate(role:string,peer?:ContactReply){
    const entry=this.outreach(role,false,peer);
    if(!entry?.last||!Number.isSafeInteger(entry.last.createdAt))return;
    const {last,interval,context,revision,settingsRevision,timeAware,recent}=entry;
    const time=last.createdAt+interval;
    // Keep the same claim across edits. Revisions catch a revoke followed by a re-grant
    // even when the current permissions and the model input look identical again.
    const key=JSON.stringify([role,last.id,last.createdAt]);
    const fingerprint=createHash('sha256').update(JSON.stringify([revision,settingsRevision,time,timeAware,context,recent])).digest('hex');
    return {key,time,interval,context,timeAware,fingerprint,recent};
  }
  accountClock?:AccountLifeClock;
  // An approved theme receipt increments settings exactly once. All other
  // account settings, role grants and contact context must remain unchanged.
  wakeThemeChange(role:string,theme:unknown){
    const background=theme==='lilac'?'浅紫色':theme==='apricot'?'暖杏色':undefined;
    const before=this.outreach(role,false),other=this.otherSettingsStamp();
    if(!background||!before||!other)return;
    const expected=JSON.stringify({...before,settingsRevision:Number(before.settingsRevision)+1});
    return ()=>this.otherSettingsStamp()===other&&JSON.stringify(this.outreach(role,false))===expected&&
      !!this.db.prepare(`SELECT 1 FROM app_records WHERE domain='remaining-app' AND id='settings' AND deleted=0
        AND payload->>'$.background'=?`).get(background);
  }
  // Only the background field belongs to a staged theme change.
  otherSettingsStamp(){
    this.assertActive();
    const row=this.db.prepare(`SELECT json_remove(payload,'$.background') AS rest FROM app_records
      WHERE domain='remaining-app' AND id='settings' AND deleted=0`).get();
    if(row)return createHash('sha256').update(String(row.rest)).digest('hex');
  }
  // A background read must not initialize account defaults or restore a revoked grant.
  outreachAccess(role:string,zone:string,now:number,day:string,chatScopes?:ReadonlySet<string>){
    this.assertActive();
    if(!this.hasAppGrants)return;
    const profile=this.get('char',role);
    if(!profile||!chatScopes&&JSON.parse(profile.payload).permissions?.[0]!==true)return;
    const settings=this.db.prepare(`SELECT revision ${toolSettings}
      AND (? OR json_type(payload,'$.toggle0')='true')`).get(chatScopes||this.naturalWake?.(role)?1:0);
    if(!settings)return;
    const grants=new Set(this.db.prepare('SELECT scope FROM role_app_grants WHERE role=?').all(role).map(row=>String(row.scope)));
    if(chatScopes)for(const key of grants)if(!chatScopes.has(key))grants.delete(key);
    const life=!!this.db.prepare('SELECT 1 FROM imports WHERE life_summary IS NOT NULL').get();
    const events=life&&grants.has('calendar.read')&&this.db.prepare(
      "SELECT 1 FROM calendar_events WHERE role_id=? AND deleted=0 AND id<>'anniversary'").get(role);
    return {
      revision:[profile.revision,this.outreachEpoch,this.outreachRevocations.get(role)??0],
      settingsRevision:Number(settings.revision),
      notes:grants.has('notes.read'),
      calendar:events?this.life.calendarStamp(role):undefined,
      activity:life&&grants.has('character.schedule.read')?activeSchedule(this.db,role,zone,now,day,this.accountClock):undefined,
      garden:grants.has('garden.read')&&!!this.db.prepare('SELECT 1 FROM imports WHERE social_summary IS NOT NULL').get(),
      gardenRevision:grants.has('garden.read')?this.db.prepare(
        "SELECT revision FROM app_records WHERE domain='couple' AND id=? AND role_id=? AND deleted=0").get(role,role)?.revision:undefined
    };
  }
  senseTurnRole(turnId:string):string|undefined{
    if(!turnId)return;
    const rows=this.db.prepare(`SELECT role_id FROM messages WHERE turn_id=? AND author='user'
      AND source_ordinal IS NULL AND deleted=0 AND replaced_by_attempt IS NULL
      AND NOT COALESCE(json_extract(payload,'$.revoked'),0) LIMIT 2`).all(turnId);
    if(rows.length!==1)return;
    const role=String(rows[0].role_id);
    const profile=this.get('char',role);
    return profile&&JSON.parse(profile.payload).permissions?.[14]===true?role:undefined;
  }
  habitCandidate(role:string,stamp:number|undefined,now=Date.now(),openedAt=0){
    const settings=accountSettings(this.db);
    const profile=this.get('char',role);
    if(!settings.enabled||!profile||JSON.parse(profile.payload).permissions?.[0]!==true)return;
    const queue=pending(this.db,role);
    const at=queue.updatedAt;
    if(!Number.isSafeInteger(at)||stamp!==undefined&&at!==stamp||!queue.updates||typeof queue.updates!=='object')return;
    const due=at+settings.interval;
    if(due<=openedAt||due>now||now-due>86400000)return;
    const batch:[string,Record<string,number>][]=[];
    for(const [day,data] of Object.entries(queue.updates)){
      if(!localDate(day)||!data||typeof data!=='object')return;
      const details:Record<string,number>={};
      for(const [key,value] of Object.entries(data)){
        if(key==='steps')continue;
        if(!['waterCups','mealsLogged'].includes(key)||!confirmed(this.db,day,key,value))return;
        details[key]=value;
      }
      if(Object.keys(details).length)batch.push([day,details]);
      if(batch.length===14)break;
    }
    const signature=JSON.stringify([at,batch]);
    // A list read precedes the page's save. Dispatch requires that exact saved batch.
    if(!batch.length||(queue.attempted===signature)!==(stamp!==undefined))return;
    return {stamp:Number(at),key:JSON.stringify([settings.revision,profile.revision,signature]),
      records:batch.map(([date,details])=>({date,...details}))};
  }
  senseCandidate(role:string,peer?:ContactReply){
    const entry=this.outreach(role,true,peer);
    if(!entry)return;
    const {last,revision,settingsRevision,context}=entry;
    return {key:JSON.stringify([revision,settingsRevision,last?.id,last?.createdAt,context,entry.recent]),context,recent:entry.recent,timeAware:entry.timeAware};
  }
  dailyAvailable?:DailyAvailability;
  timedStamp(scene:'desktop-note-plan'|'together-invite-generate',role:string,day:string,zone:string,kind?:string){
    this.assertActive();
    const profile=this.get('char',role);
    if(!profile)return;
    const note=scene==='desktop-note-plan';
    const row=this.db.prepare('SELECT revision,payload FROM app_records WHERE domain=? AND id=? AND role_id=? AND deleted=0')
      .get(note?'desktop-note-plan':'couple',note?'plan':role,role);
    if(!row)return;
    const data=JSON.parse(String(row.payload));
    if(note){
      if(data.day!==day||data.roleId!==role||data.text||data.minute!==undefined||
        !this.life.canGenerateDesktopPlan(role,day,zone))return;
      return [profile.revision,row.revision].join(':');
    }
    const invitation=data.invitation;
    if(invitation?.generationAutomatic===true&&JSON.parse(profile.payload).permissions?.[0]!==true)return;
    // An unfinished legacy reservation can still carry its old suggested format.
    const formatMatches=kind==='open'?[undefined,'answer','photo','guess'].includes(invitation?.kind):invitation?.kind===kind;
    if(!data.acceptedAt||invitation?.day!==day||!formatMatches||invitation.generationAttempted!==true||
      invitation.done||invitation.question||invitation.generationError)return;
    const selection=this.db.prepare(`SELECT revision FROM app_records WHERE domain='social-settings' AND id='selection'
      AND deleted=0 AND json_extract(payload,'$.togetherRoleId')=?`).get(role);
    if(selection)return [profile.revision,invitationStamp(data),selection.revision].join(':');
  }
  dailyDispatch?:(proof:DailyProof,phase:'ready'|'send'|'sent')=>boolean;
  dailyStamp(proof:DailyProof,history:readonly {role:string;text:string}[]){
    const {role,kind,day,zone,mcp}=proof;
    if(this.accountDailyState(role,kind,day,{now:Date.now(),mcp:!!mcp})!=='missing')return;
    const items=dailySource(this.db,role,kind,day,zone,history);
    if(items)return JSON.stringify([this.get('char',role)?.revision,items,
      mcp&&this.outreachEpoch,mcp&&this.outreachRevocations.get(role)]);
  }
  private dailyEnabled(role:string,kind:DailyKind,mcp:boolean){
    this.assertActive();
    const profile=this.get('char',role);
    if(!profile||JSON.parse(profile.payload).permissions?.[kind==='schedule'?11:12]!==true)return false;
    return !mcp||this.hasAppGrants&&!!this.db.prepare(`SELECT 1 FROM role_app_grants
      WHERE role=? AND scope='character.schedule.read' AND EXISTS(SELECT 1 ${toolSettings})`).get(role);
  }
  accountDailyState(role:string,kind:DailyKind,day:string,scope?:DailyScope):DailyState{
    if(!this.dailyEnabled(role,kind,!!scope?.mcp))return 'disabled';
    if(kind==='diary'){
      if(this.db.prepare('SELECT 1 FROM role_diaries WHERE role_id=? AND local_day=? AND deleted=0').get(role,day))return 'saved';
    }else{
      const row=this.db.prepare('SELECT payload FROM role_schedules WHERE role_id=? AND deleted=0').get(role);
      const value=row&&JSON.parse(String(row.payload));
      if(value?.day>=day&&typeof value.text==='string'&&validSchedule(value.text))return 'saved';
    }
    if(scope?.zone){
      const date=kind==='diary'?day:undefined;
      const days=conversationDays(this.db,role,scope.zone,scope.now,date,date);
      if(!days.size)return 'no_history';
    }
    return 'missing';
  }
  accountDailyTargets(role:string,zone:string,now:number){
    const {schedule:today,diary:regular}=calendar(zone,this.accountClock)(now);
    const first=new Date(Date.parse(today)-7*86400000).toISOString().slice(0,10);
    const available=(kind:DailyKind,day:string)=>this.dailyAvailable?.(role,kind,day,today,kind==='diary'?regular:today)!==false;
    const schedule=available('schedule',today)&&this.accountDailyState(role,'schedule',today,{zone,now,mcp:true})==='missing'?[today]:[];
    const diary=this.dailyEnabled(role,'diary',true)?[...conversationDays(this.db,role,zone,now,first,regular)]
      .filter(day=>available('diary',day)&&this.accountDailyState(role,'diary',day)==='missing').sort().reverse():[];
    return {schedule,diary};
  }
  dailyManaged(kind?:string){
    return Boolean(this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='daily_control'").get()&&
      (kind===undefined||this.db.prepare('SELECT 1 FROM daily_control WHERE kind=?').get(kind)));
  }
  private enableSchema(sql:string,onlyMemory=false){
    this.transaction(()=>this.db.exec(sql));
    this.recovery?.watch(onlyMemory);
    return this.db;
  }
  enableManaged(){return this.enableSchema(managedSchema);}
  enableWake(){return this.enableSchema(wakeSchema);}
  enableDaily(){return this.enableSchema(dailySchema);}
  enableBackground(){return this.enableSchema(backgroundSchema);}
  enablePlugins(){return this.enableSchema(pluginSchemaSQL);}
  enableAmber(){return this.enableSchema(amberSchema);}
  enableMemory(account=false){return this.enableSchema(schemaForMemory(account),true);}

  // Keep only bounded identifiers for verified append-only refreshes.
  private pageUpdates=new Map<number,{ids:{role:string;id:string}[];board:boolean;couple:boolean}|null>();
  private indexPageUpdate(batch:{entity:string;prior:string|null;after:string|null}[]){
    const update={ids:[] as {role:string;id:string}[],board:false,couple:false};
    for(const change of batch){
      const {entity,prior,after}=change;
      if(!affectsPage(change)||entity==='operations'||entity==='chat_entries'&&!prior&&after)continue;
      if(entity==='desktop_notes'){update.board=true;continue;}
      if(!after)return null;
      if(entity==='app_records'){
        const domain=JSON.parse(after)[8];
        if(domain==='desktop-note-plan')update.board=true;
        else if(domain==='couple')update.couple=true;
        else return null;
      }else if(entity==='messages'&&!prior){
        const [id,role,,,,revision,deleted,replaced,,author]=JSON.parse(after);
        if(author!=='char'||deleted||replaced||revision!==1||update.ids.length>=100)return null;
        update.ids.push({id,role});
      }else return null;
    }
    return update;
  }
  pageUpdatesSince(sequence:number){
    const head=this.pageHead();
    if(!head||sequence>=head.sequence||head.sequence-sequence>64)return null;
    const ids:{role:string;id:string}[]=[];
    let board=false,couple=false;
    for(let i=sequence+1;i<=head.sequence;i++){
      const update=this.pageUpdates.get(i);
      if(!update||ids.length+update.ids.length>100)return null;
      ids.push(...update.ids);board||=update.board;couple||=update.couple;
    }
    return {head,items:ids.map(({role,id})=>this.conversations.get(role,id)),
      ...(board&&{shared:this.life.read()}),...(couple&&{social:this.social.read(undefined,'all',true)})};
  }
  private pageCursor=0;
  private pageSequence=0;
  private pageDigest?:string;
  private changes=new RoleChanges();
  roleChanges(role:string,turn:string){
    if(!turn||!this.hasAppGrants||!this.pageHead())return;
    const rows=this.db.prepare(`SELECT scope FROM role_app_grants WHERE role=? AND EXISTS(SELECT 1 ${toolSettings})`).all(role);
    return this.changes.read(role,new Set(rows.map(row=>String(row.scope))),turn);
  }
  pageHead(){
    const head=this.watermark();
    if(!head)return;
    // Queue bookkeeping and memory-only changes do not invalidate the page.
    for(const row of this.db.prepare('SELECT * FROM history.envelopes WHERE sequence>? ORDER BY sequence').iterate(this.pageCursor)){
      const batch=JSON.parse(String(row.body));
      this.changes.observe(batch,Number(row.sequence));
      if(batch.some(affectsPage)){
        this.pageSequence++;
        this.pageUpdates.set(this.pageSequence,this.indexPageUpdate(batch));
        this.pageUpdates.delete(this.pageSequence-64);
        this.pageDigest=String(row.digest);
      }
      this.pageCursor=Number(row.sequence);
    }
    return {generation:head.generation,sequence:this.pageSequence,digest:this.pageDigest??createHash('sha256').update(JSON.stringify(head.generation)).digest('hex')};
  }
  watermark(){return this.recovery?.check();}
  close(){this.db.close();}
  backupTo(filename:string){this.db.prepare('VACUUM INTO ?').run(filename);}
  transaction<T>(run:()=>T):T{
    this.checkWrite?.();
    if(this.db.isTransaction)return run();
    this.db.exec('BEGIN IMMEDIATE');
    try{const result=run();this.recovery?.flush();this.checkWrite?.();this.db.exec('COMMIT');return result;}
    catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  source(){return this.db.prepare('SELECT digest FROM imports LIMIT 1').get()?'sqlite':'legacy';}
  snapshot(){
    return readSnapshot(this.db,()=>({source:this.source(),rows:this.all()}));
  }
  private all(){return this.db.prepare('SELECT * FROM profiles ORDER BY kind,ordinal,id').all() as ProfileRow[];}
  get(kind:ProfileKind,id:string){
    return this.profileById.get(kind,id) as ProfileRow|undefined;
  }
  import(digest:string,rows:ImportRow[],issues:ImportIssue[],summary:object,conversation?:ConversationImport,life?:LifeImport,social?:SocialPlan,library?:LibraryImport,apps?:AppPlan){
    return this.transaction(()=>{
      const existing=this.db.prepare('SELECT summary FROM imports WHERE digest=?').get(digest);
      if(!existing){
        if(this.source()==='sqlite')return fail(409,'business_source_already_imported');
        this.db.prepare('INSERT INTO imports(digest,summary) VALUES(?,?)').run(digest,JSON.stringify(summary));
        const insert=this.db.prepare('INSERT INTO profiles VALUES(?,?,?,?,?)');
        const map=this.db.prepare('INSERT INTO legacy_map VALUES(?,?,?,?,?)');
        const issue=this.db.prepare('INSERT INTO import_issues VALUES(?,?,?,?,?)');
        for(const {row,legacyId} of rows){
          insert.run(row.kind,row.id,row.ordinal,row.revision,row.payload);
          map.run(digest,row.kind,row.ordinal,legacyId,row.id);
        }
        for(const item of issues)issue.run(digest,item.kind,item.ordinal,item.code,JSON.stringify(item.payload));
      }
      return {
        summary:existing?JSON.parse(String(existing.summary)):summary,
        replayed:!!existing,
        ...(conversation&&{conversation:this.conversations.import(digest,conversation)}),
        ...(life&&{life:this.life.import(digest,life)}),
        ...(social&&{social:this.social.import(digest,social)}),
        ...(apps&&this.importApps(digest,apps,library)),
        ...(library&&this.library&&{library:this.library.import(digest,library)})};
    });
  }
  private importApps(digest:string,plan:AppPlan,library?:LibraryImport){
    const apps=this.apps.import(digest,plan);
    return {apps,...(!apps.replayed&&library&&this.library&&{appMedia:this.library.importAppMedia(library)})};
  }
  save(kind:ProfileKind,id:string,revision:number,patch:Profile,operationId:string,digest:string){
    return this.transaction(()=>{
      if(this.source()!=='sqlite')return fail(409,'business_source_legacy');
      const {result:row,replayed}=applyOperation(this.db,operationId,digest,()=>{
        const existing=this.get(kind,id);
        if((existing?.revision??0)!==revision)return fail(409,'business_revision_conflict');
        const ordinal=existing?.ordinal??Number(this.db.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM profiles WHERE kind=?').get(kind)?.next);
        const row={kind,id,ordinal,revision:revision+1,payload:JSON.stringify({...JSON.parse(existing?.payload??'{}'),...patch,...(kind==='char'&&{id})})};
        this.db.prepare(`INSERT INTO profiles VALUES(?,?,?,?,?)
          ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload`)
          .run(row.kind,row.id,row.ordinal,row.revision,row.payload);
        if(this.contactGaps&&existing&&kind==='char'&&Object.hasOwn(patch,'permissions')){
          const enabled=JSON.parse(row.payload).permissions?.[0]===true;
          if(enabled!==(JSON.parse(existing.payload).permissions?.[0]===true))this.contactEdge(id,enabled);
        }
        if(this.hasAppGrants&&!existing&&kind==='char')this.db.prepare(
          "INSERT INTO role_app_grants SELECT ?,scope FROM role_app_defaults WHERE scope IN ('garden.read','character.schedule.read')"
        ).run(id);
        return row;
      });
      return {row,replayed};
    });
  }
}
