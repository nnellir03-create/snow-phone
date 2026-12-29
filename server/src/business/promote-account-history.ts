import {randomUUID} from 'node:crypto';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {turnId} from '../contracts.ts';
import type {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {installTimeline} from './chat-timeline.ts';
import {hasAccountHistory} from './account-history.ts';
import {withdrawn} from './chat-actions.ts';
import {field,record,validId} from './conversation-import.ts';
import {backupLibrary,restoreLibraryBackup,verifyLibraryBackup} from './library-backup.ts';
import {ProfileRepository,type Profile} from './profile-repository.ts';

// This function is private to the offline backup converter. No listener or account startup calls it.
function convertCopy(db:DatabaseSync){
  const exists=(name:string)=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  const count=(table:string)=>Number(db.prepare('SELECT COUNT(*) AS n FROM '+table).get()!.n);
  const digest=db.prepare('SELECT digest FROM imports WHERE conversation_summary IS NOT NULL AND library_summary IS NOT NULL').get()?.digest;
  if(typeof digest!=='string'||!hasAccountHistory(db)||count('imports')!==1||
     db.prepare('SELECT 1 FROM messages WHERE source_ordinal IS NOT NULL LIMIT 1').get()||
     db.prepare('SELECT 1 FROM call_sessions WHERE source_ordinal IS NOT NULL LIMIT 1').get())
    throw Error('Expected a verified account history backup');
  const total=count('account_history_messages'),previous=count('messages');
  const promoted=exists('account_message_origins');
  if(promoted&&total)throw Error('Mixed account history');
  if(!promoted&&!exists('recovery_head'))throw Error('Expected a snapshot from a published account');
  if(exists('recovery_head'))db.exec('DROP TABLE recovery_head');
  if(promoted)return {sourceDigest:digest,count:0};

  // Import assigned stable IDs globally, but legacy reply and keepsake keys were
  // local to a character. Preserve ambiguity instead of picking the first match.
  const legacy=new Map<string,{id:string;keepsake:string|null}|null>();
  for(const row of db.prepare('SELECT role_id,id,legacy_id,keepsake_id FROM account_history_messages').iterate()){
    const original=row.legacy_id===null?row.id:JSON.parse(String(row.legacy_id));
    if(!validId(original))continue;
    const key=JSON.stringify([row.role_id,original]);
    legacy.set(key,legacy.has(key)?null:{id:String(row.id),keepsake:field(row.keepsake_id)});
  }
  // The client mutates keepsakes by their original key. Rekeying only the source
  // link would split favorites and could orphan separately owned attachments.
  let unsafe=0;
  for(const item of db.prepare("SELECT id,role_id,legacy_id FROM app_records WHERE domain='keepsake'").iterate()){
    const original=JSON.parse(String(item.legacy_id));
    const mapped=legacy.get(JSON.stringify([item.role_id,original]));
    if(mapped!==undefined&&(!mapped||mapped.id!==original||mapped.keepsake!==item.id))unsafe++;
  }
  if(unsafe)throw Error('Unsafe account keepsake links: '+unsafe);

  // Keep source coordinates out of the editable message payload. No archived plaintext
  // survives as a second copy, and old revisions cannot enter automatic memory extraction.
  db.exec(`CREATE TABLE account_message_origins(
      message_id TEXT PRIMARY KEY,role_id TEXT NOT NULL,source_ordinal INTEGER NOT NULL UNIQUE,
      original_author TEXT NOT NULL,attempt_id TEXT,original_turn_id TEXT,
      FOREIGN KEY(role_id,message_id) REFERENCES messages(role_id,id)
    ) STRICT;`);
  installTimeline(db);
  const shift=Number(db.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS n FROM account_history_messages').get()!.n);
  db.prepare('UPDATE messages SET ordinal=ordinal+?').run(shift);
  if(exists('amber_sessions'))db.prepare(`UPDATE amber_sessions SET first_ordinal=first_ordinal+?,last_ordinal=last_ordinal+?
    WHERE first_ordinal<>?`).run(shift,shift,Number.MAX_SAFE_INTEGER);

  const insert=db.prepare(`INSERT INTO messages
    (id,role_id,ordinal,bubble,revision,author,turn_id,attempt_id,legacy_id,payload) VALUES(?,?,?,?,?,?,?,?,?,?)`);
  const remember=db.prepare('INSERT INTO memory_links(role_id,message_id) VALUES(?,?)');
  const trace=db.prepare('INSERT INTO account_message_origins VALUES(?,?,?,?,?,?)');
  const migratedTurns=new Map<string,string>();
  const keepsake=db.prepare(`UPDATE app_records SET source_message_id=? WHERE domain='keepsake' AND role_id=?
    AND id=? AND source_message_id IS NULL`);
  const unlink=db.prepare("UPDATE media_references SET state='deleted',revision=revision+1 WHERE owner_kind='message' AND owner_id=? AND state!='deleted'");
  const archived=db.prepare(`SELECT json_extract(payload,'$.attemptId') AS attempt FROM account_history_messages
    WHERE role_id=? AND id=?`);
  function bindQuotes(m:Profile,role:string,old:boolean){
    // Resolve all links against the pre-conversion archive, never a different role or a
    // similarly named live message. A missing target remains unavailable.
    const refs=Array.isArray(m.quotes)?m.quotes:[];
    if(old&&validId(m.replyToId)&&!refs.some(ref=>ref?.id===m.replyToId))refs.push({id:m.replyToId});
    if(refs.length)m.quotes=refs.map(ref=>{
      if(!record(ref)||!validId(ref.id))throw Error('Invalid message quote');
      if(!old&&!ref.archived)return ref;
      // Live messages already referenced the stable archive ID.
      const mapped=old?legacy.get(JSON.stringify([role,ref.id])):undefined;
      const id=mapped===undefined?ref.id:mapped?.id;
      const source=id&&archived.get(role,id);
      // A quote of a replaced reply must stay unavailable after promotion.
      if(!source||((old||ref.attemptId!=null)&&(ref.attemptId??undefined)!==(source.attempt??undefined)))
        return {id:ref.id,archived:true};
      return {id,...(validId(source.attempt)&&{attemptId:source.attempt})};
    });
    delete m.replyToContent;
    delete m.replyToId;
    delete m.quotePreviews;
  }
  const update=db.prepare('UPDATE messages SET payload=? WHERE id=?');
  for(const row of db.prepare(`SELECT id,role_id,payload FROM messages
      WHERE EXISTS(SELECT 1 FROM json_each(payload,'$.quotes') q WHERE json_extract(q.value,'$.archived')=1)`).all()){
    const m=JSON.parse(String(row.payload));
    bindQuotes(m,String(row.role_id),false);
    update.run(JSON.stringify(m),row.id);
  }
  for(const row of db.prepare('SELECT * FROM account_history_messages ORDER BY ordinal,bubble,id').iterate()){
    const m=JSON.parse(String(row.payload));
    const role=String(row.role_id),id=String(row.id);
    if(!record(m)||!validId(id)||!['user','assistant','char','system'].includes(String(m.author))||
       (m.role!==role&&!db.prepare("SELECT 1 FROM legacy_map WHERE kind='char' AND id=? AND legacy_id=?").get(role,JSON.stringify(m.role))))
      throw Error('Unresolved message author or character');
    const author=m.author==='assistant'?'char':String(m.author);
    const profile:Profile={...m,id,role,author};
    // Quote matching distinguishes an omitted attempt from an explicit null.
    if(profile.attemptId===null)delete profile.attemptId;
    // Private requests require a UUID. Keep every reply and source of a legacy
    // turn together, without inventing an association when the key is absent.
    if(profile.turnId==null||profile.turnId==='')delete profile.turnId;
    else if(!turnId.safeParse(profile.turnId).success){
      const key=JSON.stringify([role,profile.turnId]);
      if(!migratedTurns.has(key))migratedTurns.set(key,randomUUID());
      profile.turnId=migratedTurns.get(key);
    }
    // Some older rows only describe the attachment. Select the existing renderer
    // without appending any ledger, call, notification or activity records.
    if(!m.kind&&Number.isSafeInteger(m.transferCents)&&Number(m.transferCents)>0)profile.kind='transfer';
    if(!m.kind&&author==='user'&&record(m.recording)&&m.recording.base64){
      profile.kind='voiceMessage';
      if(!m.voiceCaption&&m.text)profile.voiceCaption=m.text;
    }
    const value:Profile=m.revoked?withdrawn(profile):profile;
    if(m.revoked)unlink.run(id);
    else bindQuotes(value,role,true);
    insert.run(id,role,row.ordinal,row.bubble,row.revision,author,field(profile.turnId),field(profile.attemptId),row.legacy_id,JSON.stringify(value));
    trace.run(id,role,row.source_ordinal,String(m.author),field(m.attemptId),m.turnId==null?null:JSON.stringify(m.turnId));
    if(value.remembered)remember.run(role,id);
    if(row.keepsake_id!==null&&keepsake.run(id,role,row.keepsake_id).changes!==1)throw Error('Unresolved keepsake');
  }
  db.exec('DELETE FROM account_history_messages');
  if(count('messages')!==previous+total||count('account_message_origins')!==total||
     count('account_history_messages')||db.prepare('PRAGMA foreign_key_check').get())
    throw Error('Account message verification failed');
  return {sourceDigest:digest,count:total};
}

// Validate both the requested path and the real parent before creating anything.
export async function separateHistoryTarget(source:string,target:string){
  const check=(root:string,out:string)=>{
    const path=relative(root,out);
    if(!isAbsolute(path)&&path!=='..'&&!path.startsWith('..'+sep))
      throw Error('Choose a separate staging directory');
  };
  const output=resolve(target);
  check(resolve(source),output);
  const actual=join(await realpath(dirname(output)),basename(output));
  check(await realpath(source),actual);
  return actual;
}

// Accept only a verified backup and emit a fresh, detached backup. Rebuilding the
// authority and switching the stopped account are separate, deliberate operations.
export async function promoteAccountHistory(source:string,target:string){
  const output=await separateHistoryTarget(source,target);
  const scratch=await mkdtemp(join(dirname(output),'.account-history-'));
  try{
    const copy=join(scratch,'copy');
    await restoreLibraryBackup(source,copy);
    const file=join(copy,'snow-phone-business.sqlite3');
    const db=openDatabase('business',file);
    let report;
    try{
      db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
      report=convertCopy(db);
      db.exec('COMMIT');
    }finally{if(db.isTransaction)db.exec('ROLLBACK');db.close();}
    const repo=new ProfileRepository(file,join(copy,'media'));
    try{
      await backupLibrary(repo,output);
      const manifest=await verifyLibraryBackup(output);
      return {...report,generation:manifest.generation,databaseSha256:manifest.databaseSha256,blockers:[]};
    }finally{repo.close();}
  }finally{await rm(scratch,{recursive:true,force:true,maxRetries:4});}
}
