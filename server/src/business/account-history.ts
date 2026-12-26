import type {DatabaseSync} from 'node:sqlite';
import {fail} from '../contracts.ts';
import type {MessageCursor} from './conversation-repository.ts';

export function hasAccountHistory(db:DatabaseSync){
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_history_messages'").get();
}

// Called only on an audited, detached candidate. No HTTP route may stage a live store.
// Keep the original source ordinal and JSON, outside every live chat/agent/OB source query.
export function stageAccountHistory(db:DatabaseSync,digest:string){
  if(!db.isTransaction||db.prepare("SELECT 1 FROM sqlite_schema WHERE name='recovery_head'").get()||
     !db.prepare('SELECT 1 FROM imports WHERE digest=? AND conversation_summary IS NOT NULL AND library_summary IS NOT NULL').get(digest)||
     db.prepare('SELECT 1 FROM call_sessions LIMIT 1').get()||db.prepare('SELECT 1 FROM memory_links LIMIT 1').get()||
     db.prepare(`SELECT 1 FROM messages m WHERE source_ordinal IS NULL OR deleted!=0
       OR revision!=1+EXISTS(SELECT 1 FROM media_references r WHERE r.owner_kind='message' AND r.owner_id=m.id
         AND r.role_id=m.role_id AND r.state='published') LIMIT 1`).get())
    throw Error('Account history requires a detached message-only candidate');
  const rows=Number(db.prepare('SELECT count(*) AS n FROM messages').get()!.n);
  if(hasAccountHistory(db)){
    if(rows)throw Error('Mixed history');
    return Number(db.prepare('SELECT count(*) AS n FROM account_history_messages').get()!.n);
  }
  if(!rows)return 0;
  db.exec(`CREATE TABLE account_history_messages(
    id TEXT PRIMARY KEY,role_id TEXT NOT NULL,role_kind TEXT NOT NULL CHECK(role_kind='char'),
    ordinal INTEGER NOT NULL,bubble INTEGER NOT NULL,revision INTEGER NOT NULL,
    source_ordinal INTEGER NOT NULL,legacy_id TEXT,payload TEXT NOT NULL CHECK(json_valid(payload)),
    keepsake_id TEXT UNIQUE, FOREIGN KEY(role_kind,role_id) REFERENCES profiles(kind,id)
  ) STRICT;
  CREATE INDEX account_history_sequence ON account_history_messages(role_id,ordinal,bubble,id);
  INSERT INTO account_history_messages
    SELECT m.id,m.role_id,m.role_kind,m.ordinal,m.bubble,m.revision,m.source_ordinal,m.legacy_id,m.payload,r.id
    FROM messages m LEFT JOIN app_records r ON r.domain='keepsake'
      AND r.role_id=m.role_id AND r.source_message_id=m.id;
  UPDATE app_records SET source_message_id=NULL WHERE domain='keepsake' AND source_message_id IS NOT NULL;
  DELETE FROM messages;`);
  if(Number(db.prepare('SELECT count(*) AS n FROM account_history_messages').get()!.n)!==rows||
     db.prepare('PRAGMA foreign_key_check').get())throw Error('Account history verification failed');
  return rows;
}

export function archivedCount(db:DatabaseSync,role:string){
  return hasAccountHistory(db)?Number(db.prepare('SELECT count(*) AS n FROM account_history_messages WHERE role_id=?').get(role)!.n):0;
}
export function archivedPage(db:DatabaseSync,role:string,limit:number,after?:MessageCursor){
  const total=archivedCount(db,role);
  if(!Number.isInteger(limit)||limit<1||limit>100)return fail(400,'business_page_invalid');
  if(after&&(!total||!db.prepare('SELECT 1 FROM account_history_messages WHERE role_id=? AND ordinal=? AND bubble=? AND id=?')
    .get(role,after.ordinal,after.bubble,after.id)))return fail(409,'business_generation_conflict');
  if(!total)return {items:[],total};
  const base='SELECT id,role_id,ordinal,bubble,payload FROM account_history_messages WHERE role_id=?';
  const order=' ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT ?';
  const rows=after?db.prepare(base+' AND (ordinal,bubble,id)<(?,?,?)'+order).all(role,after.ordinal,after.bubble,after.id,limit+1):
    db.prepare(base+order).all(role,limit+1);
  const page=rows.slice(0,limit).reverse(),first=page[0];
  const items=page.map(row=>{
    const data=JSON.parse(String(row.payload));
    const profile=data.revoked?{id:row.id,role,createdAt:data.createdAt,author:data.author,text:'',revoked:true}:data;
    return {id:row.id,role,profile,historyOnly:true};
  });
  // Resolve visibility within this page only. A later read must see withdrawals.
  const quoted=items.filter(({profile})=>profile.replyToId);
  if(quoted.length){
    const ids=new Set(quoted.map(({profile})=>String(profile.replyToId)));
    const sources=db.prepare(`SELECT id,json_extract(payload,'$.revoked') AS revoked
      FROM account_history_messages WHERE role_id=? AND id IN (SELECT value FROM json_each(?))`)
      .all(role,JSON.stringify([...ids]));
    const visible=new Set(sources.filter(row=>!row.revoked).map(row=>row.id));
    for(const {profile} of quoted)if(!visible.has(String(profile.replyToId)))delete profile.replyToContent;
  }
  return {items,total,next:rows.length>limit&&first?{ordinal:first.ordinal,bubble:first.bubble,id:first.id}:undefined};
}
