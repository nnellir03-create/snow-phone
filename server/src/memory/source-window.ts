import {memoryPrivacyBoundary} from '../core/tool-selection.ts';
import {spaceId} from './spaces.ts';
import type {MemoryWriter} from './jobs.ts';

export type Cursor={ordinal:number;bubble:number;id:string};
export type Original=Cursor&{revision:number;author:string;text:string;createdAt:number;turn:string|null;reason:string|null};
type Reference={id:string;revision:number};
export function cursorOf({ordinal,bubble,id}:Cursor):Cursor{return {ordinal,bubble,id}}

// A retained reply belongs to the version of the user text it answered.
export const detachedReply=(alias:'m'|'messages')=>`EXISTS (
  SELECT 1 FROM memory_detached_replies d WHERE d.role_id=${alias}.role_id AND d.message=${alias}.id)`;

// Automatic extraction may split a turn across batches. Check its user lines
// in the source table, even if they were processed in an earlier batch.
export const protectedAutomaticSource=`(
  (m.author='user' AND private_memory_source(json_extract(m.payload,'$.text')))
  OR ${detachedReply('m')}
  OR (m.author IN ('char','assistant') AND m.turn_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM messages parent WHERE parent.role_id=m.role_id AND parent.turn_id=m.turn_id
      AND parent.author='user' AND (parent.deleted=1 OR parent.replaced_by_attempt IS NOT NULL
        OR COALESCE(json_extract(parent.payload,'$.revoked'),0)
        OR private_memory_source(json_extract(parent.payload,'$.text')))))
)`;

// Keep the full turn for consent and withdrawal checks, even when only one
// bubble is in the requested time range. Never return excluded text to a model.
export function sourceWindow(w:MemoryWriter,role:string,filter:{after?:Cursor;ids?:string[];from?:number;to?:number;limit?:number;profileId?:string;exceptJob?:string;historyJob?:string;space?:string;stage?:boolean}={}){
  const args:(number|string)[]=[role];
  let condition='1';
  if(filter.ids){
    condition='id IN (SELECT value FROM json_each(?))';args.push(JSON.stringify(filter.ids));
  }else if(filter.after){
    condition='(ordinal,bubble,id)>(?,?,?)';args.push(filter.after.ordinal,filter.after.bubble,filter.after.id);
  }else if(filter.from!==undefined&&filter.to!==undefined){
    condition='created_at>=? AND created_at<?';args.push(filter.from,filter.to);
  }
  const order=filter.after||filter.from!==undefined?'ASC':'DESC';
  // The primary key puts job before message. Drive both receipt checks from the message index.
  // Standalone clearance and correction edges govern legacy receipts only.
  // A space receipt cannot inherit that clearance. Its own verified history
  // job is exempted below, without exempting other receipts in the turn.

  const rows=w.db.prepare(`WITH scope AS MATERIALIZED (
      SELECT id,turn_id FROM messages WHERE role_id=? AND ${condition}
      ORDER BY ordinal ${order},bubble ${order},id ${order} LIMIT ?
    ) SELECT m.id,m.ordinal,m.bubble,m.revision,m.author,m.turn_id AS turn,m.created_at AS createdAt,
      m.id IN (SELECT id FROM scope) AS selected,
      json_extract(m.payload,'$.text') AS text, ${detachedReply('m')} AS detached,
      CASE WHEN m.source_ordinal IS NOT NULL THEN 'imported'
        WHEN ${w.promotedSourceSql('m')} THEN 'promoted'
        ${w.account&&filter.stage?`WHEN NOT EXISTS (SELECT 1 FROM memory_space_sources g
          WHERE g.role_id=m.role_id AND g.message=m.id) THEN 'restricted'`:''}
        WHEN m.deleted OR m.replaced_by_attempt IS NOT NULL OR COALESCE(json_extract(m.payload,'$.revoked'),0) THEN 'withdrawn'
        WHEN ${w.eventSourceSql('m')} THEN 'system'
        WHEN m.author NOT IN ('user','char','assistant') OR COALESCE(json_extract(m.payload,'$.kind'),'') NOT IN ('','text','voiceMessage')
          OR COALESCE(json_type(m.payload,'$.text'),'')!='text' OR length(trim(json_extract(m.payload,'$.text')))=0 THEN 'unsupported'
        ${w.account?`WHEN EXISTS (SELECT 1 FROM memory_source_map claim INDEXED BY memory_message_source
          WHERE claim.role_id=m.role_id AND claim.message=m.id AND NOT EXISTS (
            SELECT 1 FROM memory_current_jobs proof WHERE proof.role_id=claim.role_id AND proof.id=claim.job
            AND proof.destination=?)) THEN 'restricted'`:''}
        WHEN m.id IN (SELECT message FROM memory_isolated_sources WHERE role_id=?) THEN 'restricted'
        WHEN EXISTS (SELECT 1 FROM memory_source_map s INDEXED BY memory_message_source
          CROSS JOIN memory_jobs j ON j.role_id=s.role_id AND j.id=s.job
          WHERE s.role_id=m.role_id AND s.message=m.id AND s.job!=? AND (j.state IN ('review','rejected','dispatched','failed')
          ${w.account?'':`OR EXISTS (SELECT 1 FROM memory_write_records r JOIN memory_edges e ON e.role_id=r.role_id AND e.target=r.bucket
            WHERE r.role_id=s.role_id AND r.job=s.job AND s.message IN (SELECT value FROM json_each(r.sources))
            AND e.type IN ('corrects','duplicate'))`})) THEN 'restricted'
        WHEN EXISTS (SELECT 1 FROM memory_source_map s INDEXED BY memory_message_source
          CROSS JOIN memory_write_records r ON r.role_id=s.role_id AND r.job=s.job
          WHERE s.role_id=m.role_id AND s.message=m.id
          AND m.id IN (SELECT value FROM json_each(r.sources)) AND r.job IS NOT ? AND (${w.account?'1':`NOT EXISTS (SELECT 1 FROM memory_visible_sources v JOIN memory_clearance c
              ON c.role_id=v.role_id AND c.bucket=v.bucket AND c.digest=v.digest AND c.decision='native'
              WHERE v.role_id=r.role_id AND v.bucket=r.bucket) OR
            EXISTS (SELECT 1 FROM memory_versions h WHERE h.role_id=r.role_id AND h.bucket=r.bucket AND h.bucket!=?)`})) THEN 'restricted'
      END AS reason
    FROM messages m WHERE m.role_id=? AND (m.id IN (SELECT id FROM scope) OR m.turn_id IN (SELECT turn_id FROM scope WHERE turn_id IS NOT NULL))
    ORDER BY m.ordinal,m.bubble,m.id`).all(...args,filter.limit??-1,...w.account?[filter.space??spaceId(w,role)]:[],role,filter.exceptJob??'',filter.historyJob??null,...w.account?[]:[filter.profileId??''],role) as (Original&{selected:number;detached:number})[];
  const blocked=new Set<string>();
  for(const row of rows){
    // A detached reply cannot authorize or disqualify the edited user text.
    if(row.detached){row.reason='restricted';continue;}
    if(!row.reason&&memoryPrivacyBoundary(row.text))row.reason='private';
    if(!row.reason&&Buffer.byteLength(row.text)>14000)row.reason='oversize';
    if(row.reason&&row.turn&&(row.author==='user'||['private','restricted','withdrawn'].includes(row.reason)))blocked.add(row.turn);
  }
  return rows.filter(r=>r.selected).map(row=>{
    if(!row.reason&&row.turn&&blocked.has(row.turn))row.reason='restricted';
    if(row.reason)row.text='';
    return row;
  });
}

export function validOriginals(w:MemoryWriter,role:string,refs:Reference[],policy:{profileId?:string;stage?:boolean}){
  if(!refs.length)return false;
  const expected=new Map(refs.map(r=>[r.id,r.revision]));
  const found=sourceWindow(w,role,{ids:[...expected.keys()],profileId:policy.profileId,stage:policy.stage});
  const equivalent=policy.stage&&w.db.prepare(`SELECT 1 FROM memory_stage_revisions
    WHERE role_id=? AND message=? AND first_revision<=? AND last_revision=?`);
  return found.length===expected.size&&found.every(r=>{
    const at=expected.get(r.id);
    return !r.reason&&at!==undefined&&(at===r.revision||
      at<r.revision&&equivalent&&!!equivalent.get(role,r.id,at,r.revision));
  });
}

// Avoid copying archive or message metadata into a language request.
export function originalInput({id,author,text}:Original){return {id,author:author==='user'?'user':'assistant',text}}
