import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {factRows,factView} from './facts.ts';
import {catalog,materials,materialRows,saveMaterial,setLabel,type Material} from './catalog.ts';
import {hash,type Bucket} from './ob.ts';
import type {MemoryWriter} from './jobs.ts';

// Operit Android 5311d67, MemoryExportModel.kt. Kotlin serialization can omit
// version when it has its default value. Never accept executable or grant fields.
const time=z.int().min(0).max(8640000000000000);
const unit=z.number().min(0).max(1);
const uuid=z.guid().transform(id=>id.toLowerCase());
const entry=z.strictObject({
  uuid,title:z.string().min(1).max(512),content:z.string().min(1).max(65536),contentType:z.string().max(100),
  source:z.string().max(512),credibility:unit,importance:unit,folderPath:z.string().max(256).nullable(),
  createdAt:time,updatedAt:time,tagNames:z.array(z.string().min(1).max(80)).max(32)
}).refine(v=>!!v.title.trim()&&!!v.content.trim()&&v.updatedAt>=v.createdAt&&
  !/^document(?:$|[_/-])/i.test(v.contentType.trim())&&new Set(v.tagNames).size===v.tagNames.length);
const link=z.strictObject({sourceUuid:uuid,targetUuid:uuid,type:z.string().min(1).max(100),weight:unit,description:z.string().max(2000)});
export const operitFile=z.strictObject({memories:z.array(entry).max(5000),links:z.array(link).max(20000),
  exportDate:time,version:z.literal('1.0').default('1.0')});
const preview=z.strictObject({action:z.literal('previewImport'),file:operitFile});
const commit=z.strictObject({action:z.literal('importMemories'),file:operitFile,preview:z.string().length(64),confirm:z.literal(true)});
export const transferActions=[preview,commit,z.strictObject({action:z.literal('exportMemories')}),
  z.strictObject({action:z.literal('reviewTransfer'),batch:z.uuid(),confirm:z.literal(true)}),
  z.strictObject({action:z.literal('undoTransfer'),batch:z.uuid(),confirm:z.literal(true)})] as const;
export const transferRequest=z.discriminatedUnion('action',transferActions);
type Transfer=z.infer<typeof transferRequest>;
type File=z.infer<typeof operitFile>;
type Entry=z.infer<typeof entry>;
type Link=z.infer<typeof link>;
type Manifest={state:'review'|'active'|'undone';stale?:boolean;entries:{uuid:string;fingerprint:string}[];links:Link[]};
const materialId=(uuid:string)=>'material-external-'+uuid;
const fingerprint=(text:string)=>hash(text.normalize().toLowerCase().replace(/\s+/g,' ').trim());
const edgeKey=(l:Link)=>JSON.stringify([l.sourceUuid,l.targetUuid,l.type]);
function batches(w:MemoryWriter,role:string){
  return w.db.prepare('SELECT * FROM memory_transfers WHERE role_id=? ORDER BY created DESC').all(role)
    .map(r=>({id:String(r.id),created:Number(r.created),manifest:JSON.parse(String(r.manifest)) as Manifest}));
}
// Called inside the catalog transaction. Remember only the conflict on the
// affected review, without retaining removed documents or their fingerprints.
export function invalidateReviews(w:MemoryWriter,role:string,versions:string[]){
  const pending=w.db.prepare("SELECT id,manifest FROM memory_transfers WHERE role_id=? "+
    "AND json_extract(manifest,'$.state')='review' AND json_extract(manifest,'$.stale') IS NOT 1").all(role);
  if(!pending.length)return;
  const seen=new Set(versions.map(fingerprint));
  const update=w.db.prepare('UPDATE memory_transfers SET manifest=? WHERE role_id=? AND id=?');
  for(const row of pending){
    const manifest=JSON.parse(String(row.manifest)) as Manifest;
    if(manifest.entries.some(e=>seen.has(e.fingerprint)))
      update.run(JSON.stringify({...manifest,stale:true}),role,row.id);
  }
}
export function transfers(w:MemoryWriter,role:string,all:Material[]){
  const endpoints=new Map(all.filter(m=>m.kind==='imported'&&m.external&&!m.archived&&!m.hidden).map(m=>[m.external!.uuid,m]));
  return batches(w,role).map(({id,created,manifest})=>{
    const visible=(uuid:string)=>{
      const m=endpoints.get(uuid);
      return m&&(m.authorized||manifest.state==='review'&&m.external?.batch===id);
    };
    const relations=manifest.links.filter(e=>visible(e.sourceUuid)&&visible(e.targetUuid))
      .map(e=>({source:materialId(e.sourceUuid),target:materialId(e.targetUuid),
        type:e.type,description:e.description,weight:e.weight}));
    return {id,created,state:manifest.state,...(manifest.stale&&{stale:true}),count:manifest.entries.length,links:relations.length,
      ids:manifest.state==='undone'?[]:manifest.entries.map(e=>materialId(e.uuid)),relations};
  });
}
function namespace(w:MemoryWriter,role:string){
  const space=w.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=? AND archived=0').get(role)?.space;
  if(!space)return fail(403,'memory_forbidden');
  return String(space);
}
// OB identifiers are local to a vault. An opaque UUID stays stable across
// exports without revealing a role ID, account, storage path or message ID.
function portableId(space:string,id:string){
  const key=hash(JSON.stringify([space,id]));
  return [key.slice(0,8),key.slice(8,12),'8'+key.slice(13,16),'8'+key.slice(17,20),key.slice(20,32)].join('-');
}
function fileSnapshot(w:MemoryWriter,role:string,raw:Bucket[],all:Material[]){
  const p=w.permissions(role);
  if(!p.read||!p.value.retrieve)return fail(403,'memory_search_disabled');
  const space=namespace(w,role),meta=catalog(w,role),info=factView(w,role,raw);
  const allowed=factRows(w,role,raw);
  const identities=new Map<string,string>();
  const entries=new Map<string,Entry>();
  const sources=new Map(info?.records.map(item=>[item.bucket,item]));
  const local=new Map(all.map(m=>[m.id,m]));
  const statement=w.db.prepare('SELECT MAX(changed) AS changed FROM memory_versions WHERE role_id=? AND bucket=?');
  for(const row of [...allowed,...materialRows(all,false,false)]){
    const m=local.get(row.id),external=m?.external;
    const uuid=external?.uuid??portableId(space,row.id);
    if(entries.has(uuid))return fail(409,'memory_stale');
    const detail=meta.get(row.id);
    const sub=sources.get(row.id);
    const createdAt=m?.created??(Date.parse(row.created)||Number(sub?.sentAt)||0);
    const updatedAt=Math.max(createdAt,m?.updated??Number(statement.get(role,row.id)?.changed??0));
    const folder=detail?.folder;
    identities.set(row.id,uuid);
    entries.set(uuid,{uuid,title:row.title,content:row.content,contentType:external?.contentType??'text',
      source:external?.source??(m?'written':'Snow Phone'),credibility:external?.credibility??sub?.credibility??1,
      importance:external?.importance??Math.min(1,Math.max(0,row.importance/10)),
      folderPath:folder||((external?.folderPath==='')?'':null),tagNames:detail?.tags??[],createdAt,updatedAt});
  }
  const links=new Map<string,Link>();
  for(const e of info?.edges??[]){
    const sourceUuid=identities.get(e.source),targetUuid=identities.get(e.target);
    if(!sourceUuid||!targetUuid)continue;
    const item={sourceUuid,targetUuid,type:e.type,description:e.description,weight:e.weight};
    links.set(edgeKey(item),item);
  }
  const history=batches(w,role);
  for(const {manifest} of history)if(manifest.state==='active'){
    for(const edge of manifest.links)if(entries.has(edge.sourceUuid)&&entries.has(edge.targetUuid)&&!links.has(edgeKey(edge)))
      links.set(edgeKey(edge),edge);
  }
  return {space,entries,links,history};
}
export function externalLinks(w:MemoryWriter,role:string,pool:Bucket[]){
  const map=new Map(pool.filter(r=>r.material?.origin==='imported').map(r=>[r.id,r]));
  const result:{source:string;target:string;type:string;weight:number;description:string}[]=[];
  if(!map.size)return result;
  for(const {manifest} of batches(w,role))if(manifest.state==='active'){
    for(const l of manifest.links){
      const source=materialId(l.sourceUuid),target=materialId(l.targetUuid);
      if(map.has(source)&&map.has(target))result.push({source,target,type:l.type,weight:l.weight,description:l.description});
    }
  }
  return result;
}
function reservations(w:MemoryWriter,role:string,raw:Bucket[],all:Material[],space:string,
    history:ReturnType<typeof batches>,except?:string){
  const reserved=new Set<string>(),content=new Set<string>();
  for(const r of w.db.prepare('SELECT bucket FROM memory_clearance WHERE role_id=?').all(role))
    reserved.add(portableId(space,String(r.bucket)));
  for(const m of all){
    if(except&&m.external?.batch===except)continue;
    reserved.add(m.external?.uuid??portableId(space,m.id));
    content.add(fingerprint(m.content));
  }
  for(const row of raw)content.add(fingerprint(row.content));
  for(const {id,manifest} of history){
    if(id===except)continue;
    for(const old of manifest.entries){
      reserved.add(old.uuid);
      content.add(old.fingerprint);
    }
  }
  for(const r of w.db.prepare('SELECT fingerprint FROM memory_write_records WHERE role_id=?').all(role))
    content.add(String(r.fingerprint));
  for(const v of w.db.prepare("SELECT json_extract(previous,'$.content') AS body FROM memory_versions WHERE role_id=?").all(role))
    if(typeof v.body==='string')content.add(fingerprint(v.body));
  return {reserved,content};
}
function planImport(w:MemoryWriter,role:string,raw:Bucket[],all:Material[],file:File){
  const {space,entries,links,history}=fileSnapshot(w,role,raw,all);
  const {reserved,content}=reservations(w,role,raw,all,space,history);
  const permitted=new Set<string>();
  for(const m of all)if(m.external&&entries.has(m.external.uuid))permitted.add(m.external.uuid);
  // Reserve pending relationships for preview only. They are not readable or exportable.
  for(const {manifest} of history)if(manifest.state==='review')for(const edge of manifest.links){
    if(!links.has(edgeKey(edge)))links.set(edgeKey(edge),edge);
  }
  const unique=new Map<string,Entry>(),conflicted=new Set<string>();
  for(const item of file.memories){
    const other=unique.get(item.uuid);
    if(other&&!isDeepStrictEqual(other,item))conflicted.add(item.uuid);
    unique.set(item.uuid,item);
  }
  const accepted:Entry[]=[],connections:Link[]=[];
  let duplicate=0,conflict=0,missing=0,duplicateLinks=0,linkConflict=0;
  const seen=new Set<string>();
  const choices=file.memories.map(m=>{
    const id=m.uuid;
    const old=entries.get(id);
    if(conflicted.has(id)||old&&!isDeepStrictEqual(old,m)||!old&&reserved.has(id)){
      permitted.delete(id);conflict++;return 'conflict';
    }
    if(old||seen.has(id)||content.has(fingerprint(m.content))){duplicate++;return 'duplicate'}
    seen.add(id);
    content.add(fingerprint(m.content));
    permitted.add(id);
    accepted.push(m);
    return 'review';
  });
  const ambiguous=new Set<string>(),byLink=new Map<string,Link>();
  for(const item of file.links){
    const key=edgeKey(item),other=byLink.get(key);
    if(other&&!isDeepStrictEqual(other,item))ambiguous.add(key);
    byLink.set(key,item);
  }
  for(const item of file.links){
    const key=edgeKey(item),other=links.get(key);
    if(ambiguous.has(key)||item.sourceUuid===item.targetUuid||other&&!isDeepStrictEqual(other,item)){linkConflict++;continue}
    if(other){duplicateLinks++;continue}
    if(!unique.has(item.sourceUuid)||!unique.has(item.targetUuid)||!permitted.has(item.sourceUuid)||!permitted.has(item.targetUuid)){
      missing++;continue;
    }
    connections.push(item);links.set(key,item);
  }
  const summary={choices,accepted:accepted.length,duplicate,conflict,missing,duplicateLinks,linkConflict,links:connections.length};
  const preview=hash(JSON.stringify([space,role,file,summary,connections]));
  return {accepted,connections,summary:{...summary,preview}};
}
export function transfer(w:MemoryWriter,role:string,raw:Bucket[],op:Transfer){
  const all=materials(w,role);
  if(op.action==='exportMemories'){
    const {entries,links}=fileSnapshot(w,role,raw,all);
    const file=operitFile.safeParse({version:'1.0',exportDate:Date.now(),memories:[...entries.values()],links:[...links.values()]});
    if(!file.success||Buffer.byteLength(JSON.stringify(file.data))>4*1024*1024)return fail(413,'memory_export_size');
    return file.data;
  }
  if(op.action==='previewImport'||op.action==='importMemories'){
    const {accepted,connections,summary}=planImport(w,role,raw,all,op.file);
    if(op.action==='previewImport')return summary;
    if(op.preview!==summary.preview||!op.confirm)return fail(409,'memory_stale');
    if(!accepted.length&&!connections.length)return;
    const batch=randomUUID(),now=Date.now();
    const manifest:Manifest={state:'review',entries:accepted.map(m=>({uuid:m.uuid,fingerprint:fingerprint(m.content)})),links:connections};
    w.repo.transaction(()=>{
      for(const e of accepted){
        const id=materialId(e.uuid);
        const {uuid,source,contentType,importance,credibility,folderPath}=e;
        saveMaterial(w,role,{id,kind:'imported',title:e.title,content:e.content,domain:'fact',
          importance:importance*10,created:e.createdAt,updated:e.updatedAt,version:1,authorized:false,archived:false,
          external:{uuid,batch,source,contentType,importance,credibility,folderPath}});
        setLabel(w,role,id,{folder:folderPath??'',tags:e.tagNames});
      }
      w.db.prepare('INSERT INTO memory_transfers VALUES(?,?,?,?)').run(role,batch,now,JSON.stringify(manifest));
    });
    return;
  }
  const history=batches(w,role);
  const manifest=history.find(b=>b.id===op.batch)?.manifest;
  if(!manifest||manifest.state==='undone'||!op.confirm)return fail(409,'memory_stale');
  const changes=all.filter(m=>m.kind==='imported'&&m.external?.batch===op.batch);
  const refs=new Map(manifest.entries.map(e=>[e.uuid,e.fingerprint]));
  if(changes.length!==refs.size||changes.some(m=>refs.get(m.external!.uuid)!==fingerprint(m.content)))
    return fail(409,'memory_stale');
  if(op.action==='reviewTransfer'){
    const p=w.permissions(role);
    if(!p.read||!p.value.retrieve||manifest.state!=='review')return fail(403,'memory_search_disabled');
    if(manifest.stale)return fail(409,'memory_stale');
    // A local edit, withdrawal or another import may have happened after the
    // preview. Exclude only this pending batch and authorize it atomically.
    const {reserved,content}=reservations(w,role,raw,all,namespace(w,role),history,op.batch);
    if(manifest.entries.some(e=>reserved.has(e.uuid)||content.has(e.fingerprint))||
        changes.some(m=>m.authorized||m.hidden||m.archived))return fail(409,'memory_stale');
    const current=new Set(all.filter(m=>m.kind==='imported'&&m.external&&!m.archived&&!m.hidden&&
      (m.authorized||m.external.batch===op.batch)).map(m=>m.external!.uuid));
    if(manifest.links.some(e=>!current.has(e.sourceUuid)||!current.has(e.targetUuid)))return fail(409,'memory_stale');
    w.repo.transaction(()=>{
      for(const m of changes)saveMaterial(w,role,{...m,version:m.version+1,authorized:true});
      w.db.prepare('UPDATE memory_transfers SET manifest=? WHERE role_id=? AND id=?')
        .run(JSON.stringify({...manifest,state:'active'}),role,op.batch);
    });
  }else{
    w.repo.transaction(()=>{
      for(const m of changes){
        w.db.prepare('DELETE FROM memory_catalog WHERE role_id=? AND bucket=?').run(role,m.id);
        w.db.prepare("DELETE FROM memory_materials WHERE role_id=? AND id=? AND kind='imported'").run(role,m.id);
      }
      const update=w.db.prepare('UPDATE memory_transfers SET manifest=? WHERE role_id=? AND id=?');
      // A never-approved preview can be discarded and checked again. A
      // previously readable import retains its tombstones after undo.
      update.run(JSON.stringify({entries:manifest.state==='review'?[]:manifest.entries,state:'undone',links:[]}),role,op.batch);
      // Other imports can reference these endpoints. Remove their incident links in the same transaction.
      for(const {id,manifest:other} of history){
        if(id===op.batch||!refs.size)continue;
        const links=other.links.filter(e=>!refs.has(e.sourceUuid)&&!refs.has(e.targetUuid));
        if(links.length===other.links.length)continue;
        const state=!links.length&&!other.entries.length?'undone':other.state;
        update.run(JSON.stringify({...other,links,state}),role,id);
      }
    });
  }
}
