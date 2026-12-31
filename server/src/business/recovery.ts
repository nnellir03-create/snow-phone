import {noteSchema} from './note-window.ts';
import {pluginSchemaSQL,pluginTables} from './plugin-schema.ts';
import {amberSchema,amberTables} from './amber-schema.ts';
import {managedSchema,managedTables} from './managed-budget.ts';
import {wakeSchema,wakeTables} from './wake-schema.ts';
import {dailySchema,dailyTables} from './daily-schema.ts';
import {backgroundSchema} from './background-schema.ts';
import {memorySchema,memoryTables,schemaForMemory} from '../memory/schema.ts';
import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {join} from 'node:path';
import {createReadStream} from 'node:fs';
import {MediaFiles,type MediaObject} from './media-files.ts';
import {restoreLibraryBackup} from './library-backup.ts';

type Head={generation:string;sequence:number;digest:string};
type Delta={entity:string;prior:string|null;after:string|null};
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identifier=(value:string)=>{
  if(!/^[a-z][a-z_0-9]*$/i.test(value))throw Error('Invalid recovery identifier');
  return '"'+value+'"';
};
export const appGrantSchema=`CREATE TABLE IF NOT EXISTS role_app_grants(
      role TEXT NOT NULL, scope TEXT NOT NULL, PRIMARY KEY(role,scope)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS role_app_defaults(scope TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS role_game_matches(
      role TEXT PRIMARY KEY, turn_id TEXT NOT NULL, payload TEXT NOT NULL
    ) STRICT;`;
import {timelineSchema} from './chat-timeline.ts';
const recoverySchemas:[string[],string][]=[
  [['chat_entries'],timelineSchema],
  [['role_app_grants','role_app_defaults','role_game_matches'],appGrantSchema],
  [pluginTables,pluginSchemaSQL],
  [amberTables,amberSchema],
  [managedTables,managedSchema],
  [wakeTables,wakeSchema],
  [dailyTables,dailySchema],
  [['background_jobs'],backgroundSchema],
  [['note_success'],noteSchema],
  [memoryTables,memorySchema]
];

function schema(db:DatabaseSync){
  const result=new Map<string,string[]>();
  const info=db.prepare("SELECT name FROM pragma_table_info(?, 'main') ORDER BY cid");
  for(const row of db.prepare("SELECT name FROM main.sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='recovery_head'").all()){
    const name=String(row.name);
    identifier(name);
    const columns=info.all(name).map(field=>String(field.name));
    result.set(name,columns);
  }
  return result;
}
function headReader(db:DatabaseSync,scope:'main'|'history'){
  const query=db.prepare('SELECT generation,sequence,digest FROM '+scope+'.recovery_head WHERE singleton=1');
  return ():Head=>{
    const row=query.get();
    if(!row)throw Error('Recovery watermark missing');
    return row as Head;
  };
}
function equal(actual:Head,expected:Head){
  if(actual.generation!==expected.generation||actual.sequence!==expected.sequence||actual.digest!==expected.digest)
    throw Error('Recovery watermark mismatch');
}
const headDDL='recovery_head(singleton INTEGER PRIMARY KEY CHECK(singleton=1),generation TEXT NOT NULL,sequence INTEGER NOT NULL,digest TEXT NOT NULL) STRICT';

// Attached rollback journals commit the main rows, receipts and independent history together.
export class RecoveryLog{
  private readonly mainHead;
  private readonly historyHead;
  private readonly envelopeStatus;

  constructor(private db:DatabaseSync,path:string,generation:string,initialize=false){
    db.prepare('ATTACH DATABASE ? AS history').run(path);
    for(const scope of ['main','history']){
      if(db.prepare('PRAGMA '+scope+'.journal_mode=DELETE').get()?.journal_mode!=='delete')throw Error('Rollback journal required');
      db.exec('PRAGMA '+scope+'.synchronous=FULL');
    }
    if(initialize){
      db.exec('BEGIN IMMEDIATE');
      try{
        db.exec('CREATE TABLE main.'+headDDL+'; CREATE TABLE history.'+headDDL+
          '; CREATE TABLE history.envelopes(sequence INTEGER PRIMARY KEY,prior TEXT NOT NULL,digest TEXT NOT NULL,body TEXT NOT NULL) STRICT');
        for(const scope of ['main','history'])db.prepare('INSERT INTO '+scope+'.recovery_head VALUES(1,?,0,?)').run(generation,hash(generation));
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    }
    this.mainHead=headReader(db,'main');
    this.historyHead=headReader(db,'history');
    this.envelopeStatus=db.prepare('SELECT count(*) AS n,max(sequence) AS last FROM history.envelopes');
    if(this.mainHead().generation!==generation)throw Error('Recovery generation mismatch');
    const current=this.check();
    let previous=hash(generation);
    for(const row of db.prepare('SELECT * FROM history.envelopes ORDER BY sequence').iterate()){
      if(row.prior!==previous||row.digest!==hash([generation,row.sequence,previous,row.body]))throw Error('Recovery chain corrupt');
      previous=String(row.digest);
    }
    if(previous!==current.digest)throw Error('Recovery tip mismatch');
    db.exec('CREATE TEMP TABLE pending_changes(entity TEXT,prior TEXT,after TEXT)');
    this.watch();
  }
  watch(onlyMemory=false){
    const db=this.db;
    for(const [table,columns] of schema(db)){
      if(onlyMemory&&!memoryTables.includes(table))continue;
      const image=(prefix:string)=>'json_array('+columns.map(name=>prefix+'.'+identifier(name)).join(',')+')';
      for(const action of ['INSERT','UPDATE','DELETE']){
        const prior=action==='INSERT'?'NULL':image('OLD');
        const after=action==='DELETE'?'NULL':image('NEW');
        db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS ${identifier('record_'+action+'_'+table)} AFTER ${action} ON main.${identifier(table)}
          BEGIN INSERT INTO pending_changes VALUES('${table}',${prior},${after}); END`);
      }
    }
  }
  check(){
    const current=this.mainHead();
    equal(current,this.historyHead());
    const status=this.envelopeStatus.get();
    if(status?.n!==current.sequence||Number(status.last)!==current.sequence)throw Error('Recovery sequence gap');
    return current;
  }
  flush(){
    const current=this.check();
    const changes=this.db.prepare('SELECT * FROM pending_changes ORDER BY rowid').all();
    if(!changes.length)return;
    const sequence=current.sequence+1;
    const body=JSON.stringify(changes);
    const digest=hash([current.generation,sequence,current.digest,body]);
    this.db.prepare('INSERT INTO history.envelopes VALUES(?,?,?,?)').run(sequence,current.digest,digest,body);
    for(const scope of ['main','history'])this.db.prepare('UPDATE '+scope+'.recovery_head SET sequence=?,digest=?').run(sequence,digest);
    this.db.exec('DELETE FROM pending_changes');
  }
}

function replayRow(db:DatabaseSync,tables:Map<string,string[]>,change:Delta){
  const columns=tables.get(change.entity)?.map(identifier);
  if(!columns)throw Error('Unknown recovery table');
  const table=identifier(change.entity);
  // SQLite json_insert can preserve the JSON subtype inside a trigger's json_array.
  // Old envelopes then contain an array where the stored column is JSON text.
  const values=(encoded:string)=>{
    const row=JSON.parse(encoded);
    const index=columns.indexOf('"prior_objects"');
    if(change.entity==='media_references'&&index>=0&&Array.isArray(row[index])){
      row[index]=JSON.stringify(row[index]);
    }
    return row;
  };
  if(change.prior!==null){
    const prior=values(change.prior);
    const where=columns.map(column=>column+' IS ?').join(' AND ');
    if(change.after!==null){
      const next=values(change.after);
      const set=columns.map(column=>column+'=?').join(',');
      if(db.prepare('UPDATE '+table+' SET '+set+' WHERE '+where).run(...next,...prior).changes!==1)
        throw Error('Recovery preimage conflict');
      return;
    }
    if(db.prepare('DELETE FROM '+table+' WHERE '+where).run(...prior).changes!==1)throw Error('Recovery preimage conflict');
  }
  if(change.after!==null){
    db.prepare('INSERT INTO '+table+'('+columns.join(',')+') VALUES('+columns.map(()=>'?').join(',')+')')
      .run(...values(change.after));
  }
}

// The caller freezes writes and retains the independently recorded final watermark.
export async function replayFrozen(target:string,history:string,media:string,expected:Head){
  const db=openDatabase('business',join(target,'snow-phone-business.sqlite3'),{open:true});
  const archive=openDatabase('history',history,{readOnly:true});
  try{
    db.exec('PRAGMA foreign_keys=ON');
    let tables=schema(db);
    const source=new MediaFiles(media),destination=new MediaFiles(join(target,'media'));
    const last=archive.prepare('SELECT generation,sequence,digest FROM recovery_head WHERE singleton=1').get() as Head;
    equal(last,expected);
    const readHead=headReader(db,'main');
    let current=readHead();
    if(current.generation!==expected.generation||current.sequence>expected.sequence)throw Error('Recovery generation mismatch');
    const initial=current.sequence;
    let prefix=hash(current.generation);
    for(let sequence=1;sequence<=initial;sequence++){
      const row=archive.prepare('SELECT * FROM envelopes WHERE sequence=?').get(sequence);
      if(!row||row.prior!==prefix||row.digest!==hash([current.generation,sequence,prefix,row.body]))throw Error('Recovery prefix gap');
      prefix=String(row.digest);
    }
    if(prefix!==current.digest)throw Error('Recovery prefix mismatch');
    for(let sequence=initial+1;sequence<=expected.sequence;sequence++){
      const row=archive.prepare('SELECT * FROM envelopes WHERE sequence=?').get(sequence);
      if(!row||row.prior!==current.digest||typeof row.body!=='string'||row.digest!==hash([current.generation,sequence,current.digest,row.body]))
        throw Error('Recovery chain gap or digest mismatch');
      const changes=JSON.parse(row.body) as Delta[];
      for(const change of changes){
        if(change.entity!=='media_objects'||!change.after)continue;
        const [id,sha256,mime,bytes]=JSON.parse(change.after);
        const file:MediaObject={id,sha256,mime,bytes};
        const copied=await destination.publish(createReadStream(await source.verify(file)),mime,{sha256,bytes});
        if(copied.id!==id)throw Error('Recovery media mismatch');
      }
      db.exec('BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON');
      try{
        equal(readHead(),current);
        for(const [names,ddl] of recoverySchemas){
          if(!changes.some(({entity})=>!tables.has(entity)&&names.includes(entity)))continue;
          // An account registry image has no standalone archive bit. Replay
          // the original shape, including when another memory table is added later.
          const registry=changes.find(c=>c.entity==='memory_runtime_registry');
          const width=tables.get('memory_runtime_registry')?.length??
            (registry?JSON.parse(registry.after??registry.prior??'[]').length:undefined);
          db.exec(names===memoryTables&&width===3?schemaForMemory(true):ddl);
          tables=schema(db);
        }
        for(const change of changes)replayRow(db,tables,change);
        db.prepare('UPDATE recovery_head SET sequence=?,digest=?').run(sequence,String(row.digest));
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
      current=readHead();
    }
    equal(current,expected);
    if(db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)
      throw Error('Recovered database failed validation');
    for(const item of db.prepare('SELECT * FROM media_objects').all())await destination.verify(item as MediaObject);
    return current.sequence-initial;
  }finally{archive.close();db.close();}
}

export async function recoverGeneration(backup:string,target:string,history:string,media:string,expected:Head){
  await restoreLibraryBackup(backup,target);
  return replayFrozen(target,history,media,expected);
}
