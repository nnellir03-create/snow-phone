import {historyPlan,historyTarget} from './schema.ts';
import {isDeepStrictEqual} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {sharedSpace,spaceId,spaceOwner,spaceLinks} from './spaces.ts';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {factRows,groupSources,type SnapshotEvidence} from './facts.ts';
import type {MemoryWriter} from './jobs.ts';
import type {Bucket} from './ob.ts';
import {sourceWindow,validOriginals} from './source-window.ts';
import {fallbackTopicKeys} from './midterm-match.ts';

const key=z.string().min(1).max(256);
const title=z.string().min(1).max(200).refine(s=>!!s.trim());
const category=z.int().min(1).max(8);
const ids=z.array(key).min(1).max(100).refine(a=>new Set(a).size===a.length);
export const labels={folder:z.string().max(256),tags:z.array(z.string().min(1).max(80)).max(32)};
const note={space:z.string().optional(),title,content:z.string().min(1).max(16000).refine(s=>!!s.trim()),category,...labels};
const document={space:z.string().optional(),title,content:z.string().min(1).refine(s=>!!s.trim()&&Buffer.byteLength(JSON.stringify(s))<=96*1024),...labels};
const revision={id:key,version:z.int().positive()};
const stamp=z.string().length(64);
const selected=z.strictObject({id:key,stamp});
export const catalogActions=[
  z.strictObject({action:z.literal('mergeNotes'),...note,space:key,request:z.uuid(),sources:z.array(selected).min(2).max(100)}),
  z.strictObject({action:z.literal('undoMerge'),space:key,id:key,stamp}),
  z.strictObject({action:z.literal('writeNote'),request:z.uuid(),...note}),
  z.strictObject({action:z.literal('reviseNote'),expected:stamp.optional(),...revision,...note}),
  z.strictObject({action:z.literal('label'),ids,space:key.optional(),stamps:z.array(stamp).max(100).optional(),folder:labels.folder.optional(),tags:labels.tags.optional()})
    .refine(op=>op.folder!==undefined||op.tags!==undefined),
  z.strictObject({action:z.literal('archiveBatch'),ids,archived:z.boolean(),space:key.optional(),versions:z.array(z.int().positive()).max(100).optional()}),
  z.strictObject({action:z.literal('lockProfile'),bucket:key,locked:z.boolean()}),
  z.strictObject({action:z.literal('attachDocument'),request:z.uuid(),...document,authorized:z.literal(true)}),
  z.strictObject({action:z.literal('replaceDocument'),...revision,...document,authorized:z.literal(true)}),
  z.strictObject({action:z.literal('readDocument'),manage:z.literal(true).optional(),...revision}),
  z.strictObject({action:z.literal('editChunk'),...revision,index:z.int().nonnegative(),content:document.content}),
  z.strictObject({action:z.literal('documentAccess'),...revision,authorized:z.boolean()}),
  z.strictObject({action:z.literal('removeDocument'),...revision,confirm:z.literal(true)})
] as const;
type CatalogOp=z.infer<typeof catalogActions[number]>;
export type Material={
  manualMerge?:{role:string;sources:{id:string;stamp:string}[];createdStamp:string};
  identity?:{entity:string;aliases:string[]};
  details?:z.infer<typeof import('./facts.ts').detailsSchema>;locked?:boolean;quote?:boolean;quoteJob?:string;noteRequest?:string;history?:boolean;historyJob?:string;anchor?:boolean;pinned?:boolean;credibility?:number;extracted?:boolean;space?:string;chunks?:{paragraph:number;start:number;end:number;chunkIndex:number}[];
  id:string;kind:'written'|'imported'|'document';title:string;content:string;domain:string;importance:number;
  created:number;updated:number;version:number;authorized:boolean;archived:boolean;hidden?:boolean;
  external?:{uuid:string;batch:string;source:string;contentType:string;credibility:number;importance:number;folderPath:string|null};
};
export type Label={folder:string;tags:string[];locked:boolean};
type Catalog=Map<string,Label>;
export function catalog(w:MemoryWriter,role:string):Catalog{
  const result:Catalog=new Map(w.account||sharedSpace(w,role)?[]:w.db.prepare('SELECT * FROM memory_catalog WHERE role_id=?').all(role).map(r=>
    [String(r.bucket),{folder:String(r.folder),tags:JSON.parse(String(r.tags)),locked:!!r.locked}]));
  if(w.account)for(const r of w.db.prepare("SELECT id,folder,tags,json_extract(value,'$.locked') AS locked FROM memory_entities WHERE space=? AND (role_id IS NULL OR role_id=?)").all(spaceId(w,role),role))
    result.set(String(r.id),{folder:String(r.folder),tags:JSON.parse(String(r.tags)),locked:!!r.locked});
  return result;
}
export function locked(w:MemoryWriter,role:string,id:string){
  if(w.account)return !!w.db.prepare("SELECT 1 FROM memory_entities WHERE id=? AND space=? AND json_extract(value,'$.locked')").get(id,spaceId(w,role));
  return !!w.db.prepare('SELECT 1 FROM memory_catalog WHERE role_id=? AND bucket=? AND locked=1').get(role,id);
}
export function setLabel(w:MemoryWriter,role:string,id:string,value:Partial<Label>){
  if(w.account&&value.locked!==undefined&&w.db.prepare("UPDATE memory_entities SET value=json_set(json_remove(value,'$.anchor','$.pinned'),'$.locked',json(?)) WHERE id=? AND space=? AND NOT coalesce(json_extract(value,'$.hidden'),0)")
    .run(JSON.stringify(value.locked),id,spaceId(w,role)).changes)return;
  if(w.account&&value.locked===undefined&&w.db.prepare("UPDATE memory_entities SET folder=coalesce(?,folder),tags=coalesce(?,tags) WHERE id=? AND space=? AND NOT coalesce(json_extract(value,'$.hidden'),0)")
    .run(value.folder??null,value.tags?JSON.stringify([...new Set(value.tags)]):null,id,spaceId(w,role)).changes)return;
  if(w.account)return fail(409,'memory_stale');
  const old=w.db.prepare('SELECT * FROM memory_catalog WHERE role_id=? AND bucket=?').get(role,id);
  w.db.prepare('INSERT OR REPLACE INTO memory_catalog VALUES(?,?,?,?,?)').run(role,id,value.folder??String(old?.folder??''),
    value.tags?JSON.stringify([...new Set(value.tags)]):String(old?.tags??'[]'),+(value.locked??!!old?.locked));
}
export function tagged(pool:Bucket[],meta:Catalog){
  return pool.map(row=>{
    const label=meta.get(row.material?.id??row.id);
    return label?{...row,tags:[...row.tags,...label.tags,...label.folder.split('/').filter(Boolean)]}:row;
  });
}
// The receipt alias is r. A legacy bucket ID alone never identifies an account
// entity. Only an originating job can supply sources or authorize an edit.
export function receiptScope(w:MemoryWriter,role:string){
  if(!w.account)return {join:'',args:[]};
  return {join:`JOIN memory_current_jobs binding ON binding.role_id=r.role_id AND binding.id=r.job AND binding.destination=?
    JOIN memory_entities entity ON entity.id=r.bucket AND entity.space=binding.destination AND entity.kind='written'
      AND (entity.role_id IS NULL OR entity.role_id=r.role_id)
    JOIN memory_jobs task ON task.role_id=r.role_id AND task.id=r.job AND (
      (task.mode='history' AND EXISTS (SELECT 1 FROM memory_live_receipts verified WHERE verified.role_id=r.role_id
        AND verified.job=r.job AND verified.bucket=r.bucket AND verified.fingerprint=r.fingerprint))
      OR (task.state='done' AND task.mode='manual' AND entity.role_id=r.role_id AND json_extract(entity.value,'$.quote')=1
        AND EXISTS (SELECT 1 FROM memory_live_receipts verified WHERE verified.role_id=r.role_id
          AND verified.job=r.job AND verified.bucket=r.bucket AND verified.fingerprint=r.fingerprint))
      OR (task.state='done' AND task.mode IN ('auto','selected') AND json_extract(entity.value,'$.extracted')=1
        AND EXISTS (SELECT 1 FROM memory_native_jobs n WHERE n.role_id=r.role_id AND n.job=r.job)))`,
    args:[spaceId(w,role)]};
}

export function profile(w:MemoryWriter,role:string,rows:Bucket[],meta=catalog(w,role),checks?:SnapshotEvidence){
  const {read,value}=w.permissions(role);
  if(!read||!value.retrieve)return [];
  const candidates=factRows(w,role,rows,false,checks).filter(row=>['preference','fact'].includes(w.domainAlias(row.domain[0])));
  if(!candidates.length)return [];
  // Only the originating role may see receipt IDs. factRows already checked
  // history against its live account receipt and the entire source turn.
  const history=new Set(w.account?materials(w,role,candidates.map(c=>c.id)).filter(m=>m.history).map(m=>m.id):[]);
  const scope=receiptScope(w,role);
  const original=w.db.prepare(`SELECT DISTINCT r.bucket,m.id,m.author,s.revision FROM memory_live_receipts r
    ${scope.join}
    CROSS JOIN memory_source_map s ON s.role_id=r.role_id AND s.job=r.job
    JOIN messages m ON m.role_id=s.role_id AND m.id=s.message
    WHERE r.role_id=? AND r.bucket IN (SELECT value FROM json_each(?)) AND s.message IN (SELECT value FROM json_each(r.sources))
    ORDER BY r.bucket,m.id`).all(...scope.args,role,JSON.stringify(candidates.map(row=>row.id)));
  const byBucket=groupSources(original);
  const edited=new Set(w.account?[]:w.db.prepare('SELECT DISTINCT bucket FROM memory_versions WHERE role_id=?').all(role).map(r=>r.bucket));
  const entries=candidates.flatMap(row=>{
    const refs=byBucket.get(row.id);
    if(!refs?.some(r=>r.author==='user'))return [];
    return [{id:row.id,refs:refs.map(r=>({id:String(r.id),revision:Number(r.revision)}))}];
  });
  // Unedited preferences use the same whole-turn checks. Batch those source
  // windows, keeping each user's edit exception specific to its own bucket.
  const ids=[...new Set(entries.flatMap(e=>edited.has(e.id)?[]:e.refs.map(r=>r.id)))];
  const verified=new Map<string,number>();
  for(let i=0;i<ids.length;i+=200){
    for(const r of sourceWindow(w,role,{ids:ids.slice(i,i+200)}))if(!r.reason)verified.set(r.id,r.revision);
  }
  return entries.flatMap(({id,refs})=>{
    const valid=history.has(id)|| (edited.has(id)?validOriginals(w,role,refs,{profileId:id}):refs.every(r=>verified.get(r.id)===r.revision));
    return valid?[{id,locked:meta.get(id)?.locked??false,sources:refs.map(r=>r.id)}]:[];
  });
}

export function materials(w:MemoryWriter,role:string,ids?:string[],notesOnly=false):Material[]{
  const rows=w.account||sharedSpace(w,role)?[]:ids?w.db.prepare('SELECT * FROM memory_materials WHERE role_id=? AND id IN (SELECT value FROM json_each(?))')
    .all(role,JSON.stringify(ids)):w.db.prepare('SELECT * FROM memory_materials WHERE role_id=?').all(role);
  const result:Material[]=rows.map(row=>({...JSON.parse(String(row.value)),kind:row.kind,id:row.id}));
  if(w.account){
    const space=spaceId(w,role);
    const nodes=w.db.prepare('SELECT * FROM memory_entities WHERE space=? AND (role_id IS NULL OR role_id=?) AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))'+
      (notesOnly?" AND kind<>'document'":''))
      .all(space,role,ids?1:null,JSON.stringify(ids??[]));
    // Old space records predate the history marker. Resolve the author via
    // the receipt even when another member is reading a shared space. Either
    // the binding or plan identifies a history dependency. Require both to read.
    const history=groupSources(w.db.prepare(`SELECT r.bucket,r.role_id,r.job,r.sources,j.state,b.space,
        ${historyPlan} AS planned,
        EXISTS(SELECT 1 FROM memory_live_receipts l WHERE l.role_id=r.role_id AND l.job=r.job AND l.fingerprint=r.fingerprint) AS live
      FROM memory_write_records r JOIN memory_jobs j ON j.role_id=r.role_id AND j.id=r.job AND j.mode='history'
      JOIN memory_entities entity ON entity.id=r.bucket AND entity.space=? AND entity.kind='written'
        AND (entity.role_id IS NULL OR entity.role_id=r.role_id)
      LEFT JOIN memory_space_jobs b ON b.role_id=r.role_id AND b.job=r.job
      WHERE r.bucket IN (SELECT value FROM json_each(?)) AND ${historyTarget} AND (b.space=entity.space OR planned)`).all(space,JSON.stringify(nodes.map(n=>n.id))));
    const scope=receiptScope(w,role);
    for(const node of nodes){
      const m:Material={...JSON.parse(String(node.value)),kind:node.kind,id:node.id,space};
      if(m.hidden)continue;
      delete m.anchor;delete m.pinned;delete m.hidden;
      const receipts=history.get(m.id);
      if(m.history||m.historyJob||receipts){
        const receipt=receipts?.length===1?receipts[0]:undefined;
        if(!receipt?.live||!receipt.planned||receipt.space!==space||!['done','undone'].includes(String(receipt.state)))continue;
        const author=String(receipt.role_id),job=String(receipt.job);
        const ids:string[]=JSON.parse(String(receipt.sources));
        const refs=new Map(w.db.prepare('SELECT message,revision FROM memory_source_map WHERE role_id=? AND job=?')
          .all(author,job).map(r=>[r.message,r.revision]));
        const current=sourceWindow(w,author,{ids,historyJob:job,space});
        if(!ids.length||current.length!==ids.length||current.some(r=>r.reason||refs.get(r.id)!==r.revision))continue;
        m.history=true;
      }
      if(m.quote&&!w.db.prepare(`SELECT 1 FROM memory_live_receipts r
        ${scope.join}
        JOIN memory_source_map s ON s.role_id=r.role_id AND s.job=r.job AND s.message IN (SELECT value FROM json_each(r.sources))
        JOIN messages m ON m.id=s.message AND m.role_id=s.role_id AND m.revision=s.revision
        WHERE r.bucket=? AND r.role_id=? AND task.mode='manual' AND m.deleted=0 AND m.replaced_by_attempt IS NULL
          AND NOT coalesce(json_extract(m.payload,'$.revoked'),0)`).get(...scope.args,m.id,role))continue;
      if(m.kind==='document'&&m.authorized)m.chunks=w.db.prepare('SELECT ordinal AS chunkIndex,paragraph,start,end FROM memory_chunks WHERE entity=? AND version=? ORDER BY ordinal')
        .all(m.id,m.version) as Material['chunks'];
      result.push(m);
    }
  }
  return result;
}
// Both foreground and queued writes call this inside the receipt transaction.
// A title alone is never evidence that two people or events are identical.
export function storeSharedExtraction(w:MemoryWriter,role:string,space:string,
    item:Pick<Material,'credibility'|'title'|'content'|'domain'|'importance'|'details'>,labels:string[]=[],identity?:Material['identity'],fresh=false,foreground?:string){
  if(!w.account||spaceId(w,role)!==space)return fail(409,'memory_stale');
  const {read,value}=w.permissions(role);
  const {title,content,domain,importance}=item;
  const tags=[...new Set(labels)];
  if(!fresh&&read&&value.retrieve&&value.structure!==false&&(domain==='fact'||domain==='preference')){
    const matches=w.db.prepare(`SELECT id FROM memory_entities WHERE space=? AND kind='written'
      AND json_extract(value,'$.extracted')=1 AND json_extract(value,'$.authorized')=1
      AND json_extract(value,'$.archived')=0 AND NOT coalesce(json_extract(value,'$.hidden'),0)
      AND json_extract(value,'$.version')=1 AND json_extract(value,'$.domain')=?
      AND json_extract(value,'$.title')=? AND json_extract(value,'$.content')=?
      AND tags=? LIMIT 2`).all(space,domain,title,content,JSON.stringify(tags));
    if(matches.length===1)return {id:String(matches[0].id),status:'unchanged' as const};
  }
  const id='material-'+randomUUID(),now=Date.now();
  saveMaterial(w,role,{id,space,kind:'written',extracted:true,title,content,domain,importance,credibility:item.credibility,identity,details:item.details,
    created:now,updated:now,version:1,authorized:true,archived:false},foreground);
  if(tags.length)setLabel(w,role,id,{tags});
  return {id,status:'saved' as const};
}

export function saveMaterial(w:MemoryWriter,role:string,m:Material,foreground?:string){
  const {id,kind,space,chunks,...value}=m;
  if(w.account&&!space)return fail(409,'memory_stale');
  if(w.account&&space){
    if(space!==spaceId(w,role))return fail(409,'memory_stale');
    // Do not accept legacy markers on new account writes or change old privacy decisions.
    if(value.hidden||value.anchor!==undefined||value.pinned!==undefined){
      const row=w.db.prepare('SELECT value FROM memory_entities WHERE id=? AND space=?').get(id,space);
      const old=JSON.parse(String(row?.value??'{}'));
      if(value.hidden||value.anchor!==old.anchor||value.pinned!==old.pinned)return fail(409,'memory_stale');
    }
    delete value.anchor;delete value.pinned;delete value.hidden;
    if(w.db.prepare(`SELECT 1 FROM memory_entities WHERE space=? AND json_extract(value,'$.hidden')=1
      AND json_extract(value,'$.content')=? AND NOT EXISTS(
        SELECT 1 FROM memory_entities current WHERE current.id=? AND current.space=?
          AND json_extract(current.value,'$.content')=?) LIMIT 1`).get(space,m.content,id,space,m.content)){
      // A new, independently verified user statement may create its own record.
      // Never let extraction, imported text, or a model paraphrase supply this proof.
      const statement=foreground&&w.source(role,foreground,true);
      if(!statement||statement.author!=='user'||statement.text.trim()!==m.content||m.version!==1||
        m.kind!=='written'||w.db.prepare('SELECT 1 FROM memory_entities WHERE id=?').get(id))return fail(409,'memory_stale');
    }
    const owner=m.quote?role:spaceOwner(space,role);
    const saved=w.db.prepare(`INSERT INTO memory_entities(id,role_id,space,kind,value) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET value=excluded.value WHERE NOT coalesce(json_extract(value,'$.hidden'),0) AND space=excluded.space AND kind=excluded.kind AND role_id IS excluded.role_id`)
      .run(id,owner,space,kind,JSON.stringify(value));
    if(!saved.changes)return fail(409,'memory_stale');
    clearSegments(w,id);
    if(kind==='document'&&m.authorized){
      const insert=w.db.prepare('INSERT INTO memory_chunks VALUES(?,?,?,?,?,?,?)');
      for(const [i,r] of passages(m.content).entries())insert.run(id,i,owner,m.version,r.paragraph,r.start,r.end);
    }
    return;
  }
  w.db.prepare('INSERT OR REPLACE INTO memory_materials VALUES(?,?,?,?)').run(role,id,kind,JSON.stringify(value));
}
function clearSegments(w:MemoryWriter,id:string){
  w.db.prepare('DELETE FROM memory_chunks WHERE entity=?').run(id);
  w.db.prepare('DELETE FROM memory_vectors WHERE entity=?').run(id);
}
// Use source UTF-16 offsets, so the browser and server select the exact same
// text. Split a long line at a code point boundary, keeping adjacent ranges.
export function passages(content:string){
  const result:{paragraph:number;start:number;end:number}[]=[];
  let paragraph=0;
  for(const match of content.matchAll(/[^\r\n]+/gu)){
    if(!match[0].trim())continue;
    paragraph++;
    let start=match.index,end=start,bytes=0;
    for(const symbol of match[0]){
      const n=Buffer.byteLength(symbol);
      if(bytes+n>640){
        if(content.slice(start,end).trim())result.push({paragraph,start,end});
        start=end;bytes=0;
      }
      bytes+=n;end+=symbol.length;
    }
    if(content.slice(start,end).trim())result.push({paragraph,start,end});
  }
  return result;
}
// Only the splitter can attest to a paragraph boundary. Keep its offsets
// alongside the original candidate, without retaining the document or a grant.
type Passage=ReturnType<typeof passages>[number]&{chunkIndex:number};
const bounds=new WeakMap<Bucket,{digest:string;range:Passage}>();
export function materialRows(all:Material[],includeInactive=false,withDocuments=true){
  return expand(all,includeInactive,withDocuments);
}
function expand(all:Material[],includeInactive:boolean,withDocuments:boolean,requested?:Map<string,Bucket[]>){
  return all.flatMap((m):Bucket[]=>{
    if(!includeInactive&&(!m.authorized||m.archived||m.hidden||['inference','fiction'].includes(m.domain)))return [];
    const base:Bucket={id:m.id,title:m.title,domain:[m.domain],content:m.content,importance:m.importance,
      created:new Date(m.created).toISOString(),tags:[],archived:m.archived,hidden:!!m.hidden,...!m.space&&{anchor:!!m.anchor,pinned:!!m.pinned},
      material:{...m.extracted&&{extracted:true},...m.space&&{space:m.space,updated:m.updated},origin:m.kind,id:m.id,version:m.version}};
    if(m.kind!=='document')return [base];
    if(!withDocuments||!m.authorized)return [];
    const digest=createHash('sha256').update(m.content,'utf16le').digest('hex');
    const proofs=requested?.get(m.id)?.map(r=>bounds.get(r));
    // Revalidate the current whole source once per document. Copied rows
    // without an original proof still require the complete canonical split.
    const ranges=proofs?.every(p=>p!==undefined)
      ?proofs.filter(p=>p.digest===digest).map(p=>p.range)
      :m.chunks??passages(m.content).map((range,chunkIndex)=>({...range,chunkIndex}));
    return ranges.map(range=>{
      const row={...base,id:m.id+'#'+m.version+'-'+range.start,
        material:{...base.material!,...range},content:m.content.slice(range.start,range.end)};
      if(!requested)bounds.set(row,{digest,range});
      return row;
    });
  });
}
export function checkMaterials(w:MemoryWriter,role:string,rows:Bucket[],human=false){
  const p=w.permissions(role);
  if(!human&&(!p.read||!p.value.retrieve))return new Set<string>();
  const requested=new Map<string,Bucket[]>();
  for(const row of rows)if(row.material){
    const id=row.material.id;
    if(!requested.has(id))requested.set(id,[]);
    requested.get(id)!.push(row);
  }
  const fresh=materials(w,role,[...requested.keys()]);
  const expected=new Map(expand(fresh,human,true,requested).map(r=>[r.id,r]));
  return new Set(rows.filter(r=>r.material&&isDeepStrictEqual(r,expected.get(r.id))).map(r=>r.id));
}
export function materialSource(row:Bucket){
  if(!row.material||row.material.space&&row.material.origin==='written')return;
  const {origin,version,paragraph,start,end}=row.material;
  return {origin,title:row.title,version,paragraph,start,end};
}
export function materialMatches(rows:Bucket[],query:string){
  const norm=(s:string)=>s.normalize('NFKC').toLowerCase();
  const text=norm(query.trim());
  const terms=[...new Set((text.match(/[\p{L}\p{N}]{2,}/gu)??[]).flatMap(t=>
    /\p{Script=Han}/u.test(t)?Array.from({length:t.length-1},(_,i)=>t.slice(i,i+2)):[t])
    .filter(t=>!['什么','记得','这个','那个','我的','一下','怎么','的事','the','you','what','and','was'].includes(t)))].slice(-96);
  const topics=fallbackTopicKeys(text);
  return rows.map(row=>{
    const hay=norm(row.title+'\n'+row.content);
    // A common two-character fragment outside the topic (e.g. a pronoun)
    // must not make an unrelated document compete with a concrete memory.
    if(row.material?.origin==='document'&&topics.length&&!hay.includes(text)&&
      !topics.some(term=>hay.includes(term)))return {row,score:0};
    const score=(text&&hay.includes(text)?100:0)+terms.reduce((n,t)=>n+Number(hay.includes(t)),0);
    return {row,score};
  }).filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score).map(hit=>hit.row);
}
export function documentInfo(m:Material,meta:Catalog){
  return {id:m.id,...m.space&&{space:m.space},title:m.title,version:m.version,authorized:m.authorized,updated:m.updated,
    parts:m.authorized?passages(m.content).length:0,...meta.get(m.id)};
}
// Only compare the selected records and their incident edges. Unrelated edits do not block a save.
export function editStamps(w:MemoryWriter,role:string,all:Material[],meta=catalog(w,role)){
  const links=new Map<string,string[]>();
  for(const edge of spaceLinks(w,spaceId(w,role)))for(const id of [edge.source,edge.target]){
    const list=links.get(id)??[];list.push(JSON.stringify(edge));links.set(id,list);
  }
  return new Map(all.map(m=>{
    const {manualMerge,chunks,...value}=m;
    return [m.id,createHash('sha256').update(JSON.stringify([role,value,meta.get(m.id),links.get(m.id)?.sort()])).digest('hex')];
  }));
}

export function applyCatalog(w:MemoryWriter,role:string,rows:Bucket[],op:Exclude<CatalogOp,{action:'archiveBatch'}>,
    domains:readonly string[],invalidateReviews:(versions:string[])=>void){
  if('space' in op&&op.space!==undefined&&op.space!==spaceId(w,role))return fail(409,'memory_stale');
  const all=materials(w,role);
  const meta=catalog(w,role);
  if(op.action==='mergeNotes'||op.action==='undoMerge'){
    const policy=w.permissions(role);
    if(!w.account||!policy.read||!policy.value.retrieve)return fail(403,'memory_forbidden');
    return w.repo.transaction(()=>{
      const pool=materials(w,role),byId=new Map(pool.map(m=>[m.id,m])),current=editStamps(w,role,pool);
      const now=Date.now();
      const archive=(m:Material,archived:boolean)=>{
        invalidateReviews([m.content]);
        saveMaterial(w,role,{...m,archived,updated:now,version:m.version+1});
      };
      if(op.action==='undoMerge'){
        const result=byId.get(op.id),plan=result?.manualMerge;
        if(!result||!plan||plan.role!==role||result.archived||result.locked||plan.createdStamp!==op.stamp||
          current.get(op.id)!==op.stamp||plan.sources.some(x=>current.get(x.id)!==x.stamp||!byId.get(x.id)?.archived))
          return fail(409,'memory_stale');
        for(const x of plan.sources)archive(byId.get(x.id)!,false);
        archive(result,true);
        return;
      }
      const id='material-'+op.request;
      if(new Set(op.sources.map(x=>x.id)).size!==op.sources.length||w.db.prepare('SELECT 1 FROM memory_entities WHERE id=?').get(id))
        return fail(409,'memory_stale');
      for(const x of op.sources){
        const m=byId.get(x.id);
        if(!m||current.get(x.id)!==x.stamp||m.archived)return fail(409,'memory_stale');
        if(m.kind!=='written'||!m.authorized||m.locked||w.filteredDomain(materialRows([m],true)[0])||m.quote||m.history||m.extracted||m.manualMerge||
          ['fiction','inference'].includes(m.domain)||w.db.prepare('SELECT 1 FROM memory_write_records WHERE bucket=?').get(x.id))
          return fail(403,'memory_forbidden');
      }
      for(const x of op.sources)archive(byId.get(x.id)!,true);
      const merged:Material={id,space:op.space,kind:'written',title:op.title,content:op.content,created:now,updated:now,
        archived:false,version:1,authorized:true,domain:domains[op.category-1],importance:6};
      invalidateReviews([op.content]);
      saveMaterial(w,role,merged);setLabel(w,role,id,op);
      const after=editStamps(w,role,materials(w,role));
      merged.manualMerge={role,createdStamp:after.get(id)!,sources:op.sources.map(x=>({id:x.id,stamp:after.get(x.id)!}))};
      saveMaterial(w,role,merged);
    });
  }
  if(op.action==='label'){
    if(w.account&&op.stamps){
      const stamps=editStamps(w,role,all,meta);
      if(!op.space||op.stamps.length!==op.ids.length||op.ids.some((id,i)=>stamps.get(id)!==op.stamps![i]))return fail(409,'memory_stale');
    }
    for(const id of op.ids){
      if(!rows.some(r=>r.id===id&&w.clearance(role,r)==='native')&&!all.some(m=>m.id===id&&(m.kind!=='imported'||m.authorized)))return fail(404,'memory_missing');
    }
    w.repo.transaction(()=>{for(const id of op.ids)setLabel(w,role,id,op)});
    return;
  }
  if(op.action==='lockProfile'){
    if(w.account)rows=materialRows(all,false,false);
    const release=!w.account&&!op.locked&&meta.get(op.bucket)?.locked&&rows.some(row=>row.id===op.bucket&&w.clearance(role,row)==='native');
    if(!release&&!profile(w,role,rows,meta).some(p=>p.id===op.bucket))return fail(403,'memory_source_invalid');
    w.repo.transaction(()=>setLabel(w,role,op.bucket,{locked:op.locked}));
    return;
  }
  const now=Date.now();
  const put=(m:Material,label?:Partial<Label>)=>w.repo.transaction(()=>{
    const prior=all.find(row=>row.id===m.id);
    invalidateReviews(prior?[prior.content,m.content]:[m.content]);
    saveMaterial(w,role,m);
    if(label)setLabel(w,role,m.id,label);
  });
  if(op.action==='writeNote'||op.action==='attachDocument'){
    if(w.account&&!op.space&&!spaceId(w,role).startsWith('private:'))return fail(409,'memory_stale');
    const id='material-'+op.request;
    const old=all.find(m=>m.id===id);
    const kind=op.action==='writeNote'?'written':'document';
    if(old){
      if(old.kind!==kind||old.content!==op.content||old.title!==op.title||
        w.account&&(old.history||old.quote||old.extracted||old.noteRequest&&old.noteRequest!==op.request))return fail(409,'memory_stale');
      return;
    }
    // A withdrawn or inaccessible entity is absent from the view, but its ID
    // is still reserved. A create request must never turn into an update.
    if(w.account&&w.db.prepare('SELECT 1 FROM memory_entities WHERE id=?').get(id))return fail(409,'memory_stale');
    return put({id,kind,...w.account&&{space:spaceId(w,role)},...w.account&&kind==='written'&&{noteRequest:op.request},title:op.title,content:op.content,created:now,updated:now,archived:false,
      version:1,authorized:true,domain:op.action==='writeNote'?domains[op.category-1]:'document',importance:6},op);
  }
  const current=all.find(m=>m.id===op.id);
  if(!current||current.version!==op.version)return fail(409,'memory_stale');
  const updated={...current,updated:now,version:current.version+1};
  if(op.action==='reviseNote'){
    if(w.account&&op.expected!==undefined&&op.expected!==editStamps(w,role,all,meta).get(op.id))return fail(409,'memory_stale');
    if(current.kind!=='written')return fail(403,'memory_forbidden');
    return put({...updated,extracted:false,identity:undefined,title:op.title,content:op.content,domain:domains[op.category-1]},op);
  }
  if(current.kind!=='document')return fail(403,'memory_forbidden');
  if(op.action==='readDocument'&&w.account&&!op.manage){
    const {read,value}=w.permissions(role);
    if(!read||!value.retrieve||!current.authorized||current.archived||current.hidden)return fail(403,'memory_forbidden');
  }
  if(op.action==='readDocument')return {...documentInfo(current,meta),content:current.content,
    ranges:current.authorized?passages(current.content):[]};
  if(op.action==='editChunk'){
    const range=current.chunks?.[op.index];
    if(!w.account||!current.authorized||!range||range.chunkIndex!==op.index)return fail(409,'memory_stale');
    const content=document.content.parse(current.content.slice(0,range.start)+op.content+current.content.slice(range.end));
    return put({...updated,content});
  }
  if(op.action==='replaceDocument')return put({...updated,title:op.title,content:op.content,authorized:true},op);
  if(op.action==='documentAccess')return put({...updated,authorized:op.authorized});
  w.repo.transaction(()=>{
    invalidateReviews([current.content]);
    if(current.space){
      clearSegments(w,current.id);
      w.db.prepare('DELETE FROM memory_relations WHERE source=? OR target=?').run(current.id,current.id);
      w.db.prepare('DELETE FROM memory_entities WHERE id=? AND space=?').run(current.id,current.space);
      return;
    }
    w.db.prepare('DELETE FROM memory_materials WHERE role_id=? AND id=?').run(role,current.id);
    w.db.prepare('DELETE FROM memory_catalog WHERE role_id=? AND bucket=?').run(role,current.id);
  });
}
