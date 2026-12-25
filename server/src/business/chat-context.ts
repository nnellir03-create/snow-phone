import type {DatabaseSync} from 'node:sqlite';
import {fail} from '../contracts.ts';
import {hasAccountHistory} from './account-history.ts';
import {canWithdraw,quotePreview} from './chat-actions.ts';
import {record,validId} from './conversation-import.ts';

export type ChatRef={id:string;archived?:true;attemptId?:string;revision:number;author:string;withdrawable:boolean;preview:string};
export type ChatEntry={role:'user'|'assistant';text:string;ref?:ChatRef;withdrawn?:true};
export type ChatContext={history:ChatEntry[];historyLimited?:true;hasEarlierTurn?:true;current:ChatRef;quotes:(ChatRef|null)[];
  localMemories?:(submitted:readonly string[])=>string[];verify?:()=>boolean};
type Row={id:string;revision:number;ordinal:number;payload:string;attempt_id?:string|null;source_ordinal?:number|null};

function reference(row:Row,message:Record<string,unknown>,archived=false):ChatRef{
  return {id:row.id,revision:row.revision,author:String(message.author),
    ...(archived?{archived:true}:row.attempt_id?{attemptId:row.attempt_id}:{}),
    withdrawable:!archived&&row.source_ordinal===null&&message.author==='char'&&canWithdraw(message),
    preview:quotePreview(message)};
}

export function chatContext(db:DatabaseSync,source:{role:string;id:string},turnId:string,text:string,
    history:number|undefined,inputLimit=Infinity):ChatContext{
  const {role,id}=source;
  const event=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='wake_runs'").get()
    ? "AND NOT EXISTS (SELECT 1 FROM wake_runs w WHERE w.role=messages.role_id AND w.message_id=messages.id AND json_extract(w.snapshot,'$.kind')='event')" : '';
  const conversation=`role_id=? AND deleted=0 AND replaced_by_attempt IS NULL
    AND author IN ('user','char','assistant') ${event}`;
  const active=`source_ordinal IS NULL AND ${conversation}`;
  const current=db.prepare(`SELECT id,ordinal,revision,payload,attempt_id,source_ordinal FROM messages
    WHERE ${active} AND id=? AND author='user' AND turn_id=? AND json_extract(payload,'$.text')=?
    AND NOT COALESCE(json_extract(payload,'$.revoked'),0)`).get(role,id,turnId,text) as Row|undefined;
  if(!current)return fail(409,'business_message_source_mismatch');
  const {ordinal}=current;
  const message=JSON.parse(current.payload);
  const archive=hasAccountHistory(db);
  // Local pages can retain read-only imports in messages. Never use these as
  // a turn source, local memory, or withdrawal target. Account archives stay separate.
  const dialogue=archive?active:conversation;
  const live=db.prepare(`SELECT id,ordinal,revision,payload,attempt_id,source_ordinal FROM messages
    WHERE ${dialogue} AND id=? AND ordinal<?`);
  const archived=archive&&db.prepare('SELECT id,ordinal,revision,payload FROM account_history_messages WHERE role_id=? AND id=?');
  const quotes:(ChatRef|null)[]=[];
  for(const quote of Array.isArray(message.quotes)?message.quotes:[]){
    if(!record(quote)||!validId(quote.id))continue;
    const old=quote.archived===true;
    const row=(old?archived&&archived.get(role,quote.id):live.get(role,quote.id,current.ordinal)) as Row|undefined;
    const item=row&&JSON.parse(row.payload);
    quotes.push(row&&!item.revoked&&['user','char','assistant'].includes(item.author)&&
      (old||quote.attemptId===(row.attempt_id??undefined))?reference(row,item,old):null);
  }

  const stamp=Number.isFinite(message.createdAt)?message.createdAt:null;
  const calls=`FROM call_sessions c JOIN call_turns t ON c.id=t.call_id
    WHERE c.role_id=? AND c.source_ordinal IS NULL AND t.author IN ('user','char','assistant')
    AND (? IS NULL OR t.created_at<=?) AND NOT COALESCE(json_extract(t.payload,'$.revoked'),0)`;

  // Sort lightweight keys so large media payloads stay out of SQLite's sort buffer.
  // A regenerated reply can only see the conversation as of its own user message.
  function* previous(){
    const keys=db.prepare(`SELECT id,NULL AS call,COALESCE(created_at,0) AS stamp,0 AS by_call,ordinal,bubble,
        source_ordinal IS NOT NULL AS imported FROM messages
      WHERE ${dialogue} AND ordinal<?
      UNION ALL SELECT t.id,c.id,COALESCE(t.created_at,0),1,c.ordinal,t.ordinal,0
        ${calls}
      ORDER BY imported,stamp DESC,by_call DESC,ordinal DESC,bubble DESC,id DESC`);
    const call=db.prepare('SELECT payload FROM call_turns WHERE call_id=? AND id=?');
    for(const key of keys.iterate(role,ordinal,role,stamp,stamp)){
      const row=(key.call===null?live.get(role,key.id,ordinal):call.get(key.call,key.id)) as Row;
      yield {row,old:false,isCall:key.call!==null};
    }
    if(archive){
      const older=db.prepare(`SELECT id,ordinal,revision,payload FROM account_history_messages
        WHERE role_id=? ORDER BY ordinal DESC,bubble DESC,id DESC`);
      for(const row of older.iterate(role))yield {row:row as Row,old:true,isCall:false};
    }
  }

  const rows:ChatEntry[]=[];
  let needed=history??12,bytes=0,complete=0,openReply=false,hasEarlierTurn=false;
  if(needed>0)for(const {row,old,isCall} of previous()){
    const item=JSON.parse(row.payload);
    if(!['user','assistant','char'].includes(item.author))continue;
    const author=item.author==='user'?'user':'assistant';
    const closesReply=author==='user'&&openReply;
    if(item.revoked){
      if(closesReply){needed--;openReply=false;}
      rows.push({role:author,text:'',withdrawn:true});
      bytes+=12;
    }else{
      if(item.kind&&!['text','voiceMessage','proactive'].includes(item.kind)||typeof item.text!=='string'||!item.text)continue;
      // Notices next to the first included message do not consume an extra turn.
      if(!needed){hasEarlierTurn=true;break;}
      openReply=author==='assistant';
      rows.push({role:author,text:item.text,...(!isCall&&{ref:reference(row,item,old)})});
      if(author==='user')needed--;
      bytes+=Buffer.byteLength(item.text)+12;
    }
    // The browser's per-item transport limit does not determine turn boundaries.
    // A backwards scan can hit the byte ceiling mid-reply. Discard that whole
    // unfinished turn, keeping newer turns and any adjacent withdrawal notices.
    if(bytes>inputLimit){rows.length=complete;break;}
    if(item.revoked?closesReply||complete===rows.length-1:author==='user')complete=rows.length;
  }
  const result:ChatContext={current:reference(current,message),history:rows.reverse(),quotes,...(hasEarlierTurn&&{hasEarlierTurn:true}),...(bytes>inputLimit&&{historyLimited:true})};
  const refs=[result.current,...rows.map(item=>item.ref),...quotes].filter((ref):ref is ChatRef=>!!ref);
  // Only the submitted subset is eligible, including on hosts without MemoryService.
  // Pin the backing record so a later edit, withdrawal or permission change invalidates the send.
  const memoryRefs=new Map<string,string>();
  function memorySources(values:readonly string[]){
    const matches=new Map<string,string>();
    if(!values.length||!db.prepare(`SELECT 1 FROM app_records WHERE domain='remaining-app' AND id='settings'
        AND deleted=0 AND json_type(payload,'$.behavior0')='true'`).get())return matches;
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_settings'").get()&&
        !db.prepare(`SELECT 1 FROM memory_settings s JOIN memory_runtime_registry r ON r.role_id=s.role_id
          WHERE s.role_id=? AND r.archived=0 AND json_type(s.value,'$.read')='true'`).get(role))return matches;
    const rows=db.prepare(`WITH requested AS (SELECT value FROM json_each(?))
      SELECT id,NULL AS call,revision,json_extract(payload,'$.text') AS text
        FROM messages WHERE ${active} AND ordinal<? AND NOT COALESCE(json_extract(payload,'$.revoked'),0)
        AND json_type(payload,'$.remembered')='true' AND json_extract(payload,'$.text') IN requested
      UNION ALL SELECT t.id,c.id,c.revision,json_extract(t.payload,'$.text') ${calls}
        AND json_type(t.payload,'$.remembered')='true' AND json_extract(t.payload,'$.text') IN requested`);
    for(const row of rows.iterate(JSON.stringify(values),role,ordinal,role,stamp,stamp)){
      if(typeof row.text==='string'&&!matches.has(row.text))
        matches.set(row.text,JSON.stringify([row.call,row.id,row.revision]));
      if(matches.size===values.length)break;
    }
    return matches;
  }
  result.localMemories=submitted=>{
    const values=submitted.filter(value=>value&&value.length<=500).slice(-12);
    const matches=memorySources(values);
    for(const [value,key] of matches)memoryRefs.set(value,key);
    return values.filter(value=>matches.has(value));
  };

  const changeStamp=db.prepare('SELECT total_changes() AS writes,data_version FROM pragma_data_version');
  let seen=JSON.stringify(changeStamp.get());
  result.verify=()=>{
    const now=JSON.stringify(changeStamp.get());
    if(seen===now)return true;
    if(memoryRefs.size){
      const fresh=memorySources([...memoryRefs.keys()]);
      for(const [value,key] of memoryRefs)if(fresh.get(value)!==key)return false;
    }
    const same=db.prepare('SELECT 1 FROM messages WHERE role_id=? AND id=? AND revision=? AND deleted=0 AND replaced_by_attempt IS NULL');
    const sameArchive=archive&&db.prepare('SELECT 1 FROM account_history_messages WHERE role_id=? AND id=? AND revision=?');
    for(const ref of refs){
      const check=ref.archived?sameArchive:same;
      if(!check||!check.get(role,ref.id,ref.revision))return false;
    }
    seen=now;
    return true;
  };
  return result;
}
