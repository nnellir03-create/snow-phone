import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {sharedSpace,spaceId,spaceLinks,spaceOwner} from './spaces.ts';
import {factRows,factView} from './facts.ts';
import {catalog,editStamps,materials,materialRows,saveMaterial,setLabel,type Material} from './materials.ts';
import {contentFingerprint as fingerprint,hash,type Bucket} from './ob.ts';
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
const strategy=z.enum(['skip','update','create_new']).optional();
type Strategy=z.infer<typeof strategy>;
const preview=z.strictObject({action:z.literal('previewImport'),strategy,file:operitFile});
const commit=z.strictObject({action:z.literal('importMemories'),strategy,file:operitFile,preview:z.string().length(64),confirm:z.literal(true)});
export const transferActions=[preview,commit,z.strictObject({action:z.literal('exportMemories')}),
  z.strictObject({action:z.literal('reviewTransfer'),batch:z.uuid(),confirm:z.literal(true)}),
  z.strictObject({action:z.literal('undoTransfer'),batch:z.uuid(),confirm:z.literal(true)})] as const;
export const transferRequest=z.discriminatedUnion('action',transferActions);
type Transfer=z.infer<typeof transferRequest>;
type File=z.infer<typeof operitFile>;
type Entry=z.infer<typeof entry>;
type Link=z.infer<typeof link>;
type Update={before:Material;folder:string;tags:string[];entry:Entry;after?:string};
type Manifest={undoStamps?:[string,string][];dependencies?:string;updates?:Update[];copies?:string[];state:'review'|'active'|'undone';stale?:boolean;entries:{uuid:string;fingerprint:string}[];links:Link[]};
const materialId=(uuid:string,space?:string)=>'material-external-'+(space?portableId(space,uuid):uuid);
function transferStore(w:MemoryWriter,role:string){
  const space=w.account?spaceId(w,role):sharedSpace(w,role);
  return space?{table:'memory_space_transfers',column:'space',key:space}:{table:'memory_transfers',column:'role_id',key:role};
}
const edgeKey=(l:Link)=>JSON.stringify([l.sourceUuid,l.targetUuid,l.type]);
function batches(w:MemoryWriter,role:string){
  const {table,column,key}=transferStore(w,role);
  return w.db.prepare(`SELECT * FROM ${table} WHERE ${column}=? ORDER BY created DESC`).all(key)
    .map(r=>({id:String(r.id),created:Number(r.created),manifest:JSON.parse(String(r.manifest)) as Manifest}));
}
// Called inside the catalog transaction. Remember only the conflict on the
// affected review, without retaining removed documents or their fingerprints.
export function invalidateReviews(w:MemoryWriter,role:string,versions:string[]){
  const {table,column,key}=transferStore(w,role);
  const pending=w.db.prepare(`SELECT id,manifest FROM ${table} WHERE ${column}=? `+
    "AND json_extract(manifest,'$.state')='review' AND json_extract(manifest,'$.stale') IS NOT 1").all(key);
  if(!pending.length)return;
  const seen=new Set(versions.map(fingerprint));
  const update=w.db.prepare(`UPDATE ${table} SET manifest=? WHERE ${column}=? AND id=?`);
  for(const row of pending){
    const manifest=JSON.parse(String(row.manifest)) as Manifest;
    if(manifest.entries.some(e=>seen.has(e.fingerprint)))
      update.run(JSON.stringify({...manifest,stale:true}),key,row.id);
  }
}
export function transfers(w:MemoryWriter,role:string,all:Material[]){
  const scope=w.account?spaceId(w,role):sharedSpace(w,role);
  const endpoints=new Map(all.filter(m=>(m.external||w.account&&m.kind==='written')&&!m.archived&&!m.hidden)
    .map(m=>[m.external?.uuid??portableId(scope!,m.id),m]));
  return batches(w,role).map(({id,created,manifest})=>{
    const visible=(uuid:string)=>{
      const m=endpoints.get(uuid);
      return m&&(m.authorized||manifest.state==='review'&&m.external?.batch===id);
    };
    const relations=manifest.links.filter(e=>visible(e.sourceUuid)&&visible(e.targetUuid))
      .map(e=>({source:endpoints.get(e.sourceUuid)!.id,target:endpoints.get(e.targetUuid)!.id,
        type:e.type,description:e.description,weight:e.weight}));
    return {id,created,state:manifest.state,...(manifest.stale&&{stale:true}),count:manifest.entries.length+(manifest.updates?.length??0),links:relations.length,
      ...manifest.updates?.length&&manifest.state==='review'&&{updates:manifest.updates.map(u=>({id:u.before.id,entry:u.entry}))},
      ids:manifest.state==='undone'?[]:manifest.entries.map(e=>materialId(e.uuid,scope)),relations};
  });
}
function namespace(w:MemoryWriter,role:string){
  const scope=w.account?spaceId(w,role):sharedSpace(w,role);
  if(scope)return scope;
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
  const statement=w.account?undefined:w.db.prepare('SELECT MAX(changed) AS changed FROM memory_versions WHERE role_id=? AND bucket=?');
  for(const row of [...allowed,...materialRows(all,false,false)]){
    const m=local.get(row.id),external=m?.external;
    const uuid=external?.uuid??portableId(space,row.id);
    if(entries.has(uuid))return fail(409,'memory_stale');
    const detail=meta.get(row.id);
    const sub=sources.get(row.id);
    const createdAt=m?.created??(Date.parse(row.created)||Number(sub?.sentAt)||0);
    const updatedAt=Math.max(createdAt,m?.updated??Number(statement?.get(role,row.id)?.changed??0));
    const folder=detail?.folder;
    identities.set(row.id,uuid);
    entries.set(uuid,{uuid,title:row.title,content:row.content,contentType:external?.contentType??'text',
      source:external?.source??(m?'written':'Snow Phone'),credibility:external?.credibility??m?.credibility??sub?.credibility??1,
      importance:external?.importance??Math.min(1,Math.max(0,row.importance/10)),
      folderPath:folder||((external?.folderPath==='')?'':null),tagNames:detail?.tags??[],createdAt,updatedAt});
  }
  const links=new Map<string,Link>();
  for(const e of [...info?.edges??[],...w.account?spaceLinks(w,space):[]]){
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
  const scope=w.account?spaceId(w,role):sharedSpace(w,role);
  const map=new Map(pool.filter(r=>r.material?.origin==='imported'||w.account&&r.material?.origin==='written').map(r=>[r.id,r]));
  const local=new Map([...map.values()].filter(r=>r.material?.origin==='written').map(r=>[portableId(scope!,r.id),r.id]));
  const result:{source:string;target:string;type:string;weight:number;description:string}[]=[];
  if(!map.size)return result;
  for(const {manifest} of batches(w,role))if(manifest.state==='active'){
    for(const l of manifest.links){
      const source=local.get(l.sourceUuid)??materialId(l.sourceUuid,scope),target=local.get(l.targetUuid)??materialId(l.targetUuid,scope);
      if(map.has(source)&&map.has(target))result.push({source,target,type:l.type,weight:l.weight,description:l.description});
    }
  }
  return result;
}
function reservations(w:MemoryWriter,role:string,raw:Bucket[],all:Material[],space:string,
    history:ReturnType<typeof batches>,except?:string){
  const reserved=new Set<string>(),content=new Set<string>(),hidden=new Set<string>();
  if(!w.account&&!sharedSpace(w,role))for(const r of w.db.prepare('SELECT bucket FROM memory_clearance WHERE role_id=?').all(role))
    reserved.add(portableId(space,String(r.bucket)));
  if(w.account)for(const row of w.db.prepare("SELECT id,value FROM memory_entities WHERE space=? AND json_extract(value,'$.hidden')").all(space)){
    const v=JSON.parse(String(row.value));
    reserved.add(v.external?.uuid??portableId(space,String(row.id)));
    hidden.add(fingerprint(v.content));
    content.add(fingerprint(v.content));
  }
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
  if(w.account||sharedSpace(w,role))return {reserved,content,hidden};
  for(const r of w.db.prepare('SELECT fingerprint FROM memory_write_records WHERE role_id=?').all(role))
    content.add(String(r.fingerprint));
  if(!w.account)for(const v of w.db.prepare("SELECT json_extract(previous,'$.content') AS body FROM memory_versions WHERE role_id=?").all(role))
    if(typeof v.body==='string')content.add(fingerprint(v.body));
  return {reserved,content,hidden};
}
function updateDigest(m:Material,label?:{folder:string;tags:string[];locked:boolean}){
  const {id,kind,space,...value}=m;
  return hash(JSON.stringify([id,kind,space,value,label?.folder,label?.tags,label?.locked]));
}
function dependencies(space:string,all:Material[],links:Link[],added:{uuid:string}[],labels:ReturnType<typeof catalog>){
  const keys=new Set(links.flatMap(l=>[l.sourceUuid,l.targetUuid]));
  for(const m of added)keys.delete(m.uuid);
  if(!keys.size)return;
  const existing=all.filter(m=>keys.has(m.external?.uuid??portableId(space,m.id)));
  if(existing.length!==keys.size||existing.some(m=>m.archived||!m.authorized||m.hidden))return fail(409,'memory_stale');
  return hash(JSON.stringify(existing.sort((a,b)=>a.id.localeCompare(b.id)).map(m=>[m,labels.get(m.id)])));
}
function planImport(w:MemoryWriter,role:string,raw:Bucket[],all:Material[],file:File,mode:Strategy='skip'){
  if(mode!=='skip'&&!w.account)return fail(403,'memory_forbidden');
  const {space,entries,links,history}=fileSnapshot(w,role,raw,all);
  const {reserved,content,hidden}=reservations(w,role,raw,all,space,history);
  const permitted=new Set<string>();
  for(const m of all){
    const uuid=m.external?.uuid??portableId(space,m.id);
    if((m.external||w.account&&m.kind==='written')&&entries.has(uuid))permitted.add(uuid);
  }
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
  const updates:Update[]=[],copies=new Map<string,string>(),labels=catalog(w,role);
  const local=new Map(all.map(m=>[m.external?.uuid??portableId(space,m.id),m]));
  const seen=new Set<string>();
  const salt=hash(JSON.stringify([space,file,history.map(b=>b.id)]));
  let duplicate=0,conflict=0,missing=0,duplicateLinks=0,linkConflict=0;
  const choices=file.memories.map(m=>{
    const id=m.uuid;
    const old=entries.get(id),prior=local.get(id);
    if(hidden.has(fingerprint(m.content))){permitted.delete(id);conflict++;return 'conflict'}
    if(mode!=='skip'&&seen.has(id)){duplicate++;return 'duplicate'}
    seen.add(id);
    if(!conflicted.has(id)&&old&&prior&&mode==='create_new'){
      const next=portableId(salt,id);
      if(reserved.has(next)||unique.has(next))return fail(409,'memory_stale');
      copies.set(id,next);permitted.add(next);accepted.push({...m,uuid:next});
      return 'create_new';
    }
    if(!conflicted.has(id)&&old&&prior&&mode==='update'&&!isDeepStrictEqual(old,m)&&
      !prior.locked&&!prior.quote&&!prior.history&&!prior.extracted&&['written','imported'].includes(prior.kind)&&
      (old.content===m.content||!content.has(fingerprint(m.content)))){
      const label=labels.get(prior.id);
      updates.push({before:prior,entry:m,folder:label?.folder??'',tags:label?.tags??[]});
      content.add(fingerprint(m.content));permitted.add(id);
      return 'update';
    }
    if(mode==='skip'&&w.account&&old&&!conflicted.has(id)&&!isDeepStrictEqual(old,m)){
      conflict++;return 'conflict';
    }
    if(conflicted.has(id)||old&&!isDeepStrictEqual(old,m)||!old&&reserved.has(id)){
      permitted.delete(id);conflict++;return 'conflict';
    }
    const digest=fingerprint(m.content);
    if(old||content.has(digest)){duplicate++;return 'duplicate'}
    content.add(digest);
    permitted.add(id);
    accepted.push(m);
    return 'review';
  });
  const incoming=file.links.map(e=>({...e,sourceUuid:copies.get(e.sourceUuid)??e.sourceUuid,targetUuid:copies.get(e.targetUuid)??e.targetUuid}));
  const mapped=new Set([...unique.keys()].map(id=>copies.get(id)??id));
  const ambiguous=new Set<string>(),byLink=new Map<string,Link>();
  for(const item of incoming){
    const key=edgeKey(item),other=byLink.get(key);
    if(other&&!isDeepStrictEqual(other,item))ambiguous.add(key);
    byLink.set(key,item);
  }
  for(const item of incoming){
    const key=edgeKey(item),other=links.get(key);
    if(ambiguous.has(key)||item.sourceUuid===item.targetUuid||other&&!isDeepStrictEqual(other,item)){linkConflict++;continue}
    if(other){duplicateLinks++;continue}
    if(!mapped.has(item.sourceUuid)||!mapped.has(item.targetUuid)||!permitted.has(item.sourceUuid)||!permitted.has(item.targetUuid)){
      missing++;continue;
    }
    connections.push(item);links.set(key,item);
  }
  const summary={choices,...w.account&&{updated:updates.length,remapped:copies.size},accepted:accepted.length,duplicate,conflict,missing,duplicateLinks,linkConflict,links:connections.length};
  const evidence=w.account?dependencies(space,all,connections,accepted,labels):undefined;
  const preview=hash(JSON.stringify([space,role,mode,file,summary,connections,updates,accepted,evidence]));
  return {accepted,connections,updates,evidence,copies:[...copies.values()],summary:{...summary,preview}};
}
export function transfer(w:MemoryWriter,role:string,raw:Bucket[],op:Transfer){
  const {table,column,key}=transferStore(w,role);
  const scope=w.account?spaceId(w,role):sharedSpace(w,role);
  if(scope)raw=[];
  const all=materials(w,role);
  if(op.action==='exportMemories'){
    const {entries,links}=fileSnapshot(w,role,raw,all);
    const file=operitFile.safeParse({version:'1.0',exportDate:Date.now(),memories:[...entries.values()],links:[...links.values()]});
    if(!file.success||Buffer.byteLength(JSON.stringify(file.data))>4*1024*1024)return fail(413,'memory_export_size');
    return file.data;
  }
  if(op.action==='previewImport'||op.action==='importMemories'){
    const {accepted,connections,summary,updates,copies,evidence}=planImport(w,role,raw,all,op.file,op.strategy);
    if(op.action==='previewImport')return summary;
    if(op.preview!==summary.preview||!op.confirm)return fail(409,'memory_stale');
    if(!accepted.length&&!connections.length&&!updates.length)return;
    const batch=randomUUID(),now=Date.now();
    const manifest:Manifest={state:'review',dependencies:evidence,...updates.length&&{updates},...copies.length&&{copies},entries:accepted.map(m=>({uuid:m.uuid,fingerprint:fingerprint(m.content)})),links:connections};
    w.repo.transaction(()=>{
      for(const e of accepted){
        const id=materialId(e.uuid,scope);
        const {uuid,source,contentType,importance,credibility,folderPath}=e;
        saveMaterial(w,role,{id,space:scope,kind:'imported',title:e.title,content:e.content,domain:'fact',
          importance:importance*10,created:e.createdAt,updated:e.updatedAt,version:1,authorized:false,archived:false,
          external:{uuid,batch,source,contentType,importance,credibility,folderPath}});
        setLabel(w,role,id,{folder:folderPath??'',tags:e.tagNames});
      }
      w.db.prepare(`INSERT INTO ${table}(${column},id,created,manifest) VALUES(?,?,?,?)`).run(key,batch,now,JSON.stringify(manifest));
      if(scope)w.db.prepare('UPDATE memory_space_transfers SET role_id=? WHERE space=? AND id=?').run(spaceOwner(scope,role),scope,batch);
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
    const labels=catalog(w,role);
    if(manifest.stale||manifest.dependencies&&manifest.dependencies!==dependencies(key,all,manifest.links,manifest.entries,labels))
      return fail(409,'memory_stale');
    if(w.account&&manifest.links.length){
      const live=fileSnapshot(w,role,raw,all).links;
      if(manifest.links.some(e=>live.has(edgeKey(e))))return fail(409,'memory_stale');
    }
    // A local edit, withdrawal or another import may have happened after the
    // preview. Exclude only this pending batch and authorize it atomically.
    const {reserved,content,hidden}=reservations(w,role,raw,all,namespace(w,role),history,op.batch);
    if(manifest.entries.some(e=>reserved.has(e.uuid)||hidden.has(e.fingerprint)||!manifest.copies?.includes(e.uuid)&&content.has(e.fingerprint))||
        changes.some(m=>m.authorized||m.hidden||m.archived))return fail(409,'memory_stale');
    const current=new Set(all.filter(m=>!m.archived&&!m.hidden&&
      (m.authorized||m.external?.batch===op.batch)).map(m=>m.external?.uuid??portableId(namespace(w,role),m.id)));
    if(manifest.links.some(e=>!current.has(e.sourceUuid)||!current.has(e.targetUuid)))return fail(409,'memory_stale');
    w.repo.transaction(()=>{
      for(const u of manifest.updates??[]){
        const {before,entry:e}=u,label=labels.get(before.id);
        if(!w.account||!isDeepStrictEqual(before,all.find(m=>m.id===before.id))||label?.folder!==u.folder||
          !isDeepStrictEqual(label.tags,u.tags)||before.locked||before.archived||!before.authorized||
          (before.content!==e.content&&content.has(fingerprint(e.content))))return fail(409,'memory_stale');
        const {source,contentType,importance,credibility,folderPath}=e;
        const next={...before,title:e.title,content:e.content,importance:importance*10,credibility,
          version:before.version+1,updated:Math.max(before.created,e.updatedAt),
          ...before.external&&{external:{...before.external,source,contentType,importance,credibility,folderPath}}};
        saveMaterial(w,role,next);
        setLabel(w,role,next.id,{folder:folderPath??'',tags:e.tagNames});
        u.after=updateDigest(next,{folder:folderPath??'',tags:e.tagNames,locked:false});
      }
      for(const m of changes)saveMaterial(w,role,{...m,version:m.version+1,authorized:true});
      w.db.prepare(`UPDATE ${table} SET manifest=? WHERE ${column}=? AND id=?`)
        .run(JSON.stringify({...manifest,state:'active',...w.account&&{undoStamps:[...editStamps(w,role,materials(w,role))].filter(([id])=>changes.some(m=>m.id===id)||manifest.updates?.some(u=>u.before.id===id))}}),key,op.batch);
    });
  }else{
    w.repo.transaction(()=>{
      if(w.account&&manifest.state==='active'&&manifest.undoStamps){
        const current=editStamps(w,role,materials(w,role));
        if(manifest.undoStamps.some(([id,stamp])=>current.get(id)!==stamp))return fail(409,'memory_stale');
      }
      const labels=manifest.updates?.length?catalog(w,role):undefined;
      if(manifest.state==='active')for(const u of manifest.updates??[]){
        const m=all.find(x=>x.id===u.before.id);
        if(!m||!w.account||u.after!==updateDigest(m,labels?.get(m.id)))return fail(409,'memory_stale');
        saveMaterial(w,role,{...u.before,version:m.version+1});
        setLabel(w,role,m.id,{folder:u.folder,tags:u.tags});
      }
      for(const m of changes){
        if(scope){
          w.db.prepare('DELETE FROM memory_vectors WHERE entity=?').run(m.id);
          w.db.prepare('DELETE FROM memory_relations WHERE source=? OR target=?').run(m.id,m.id);
          w.db.prepare("DELETE FROM memory_entities WHERE space=? AND id=? AND kind='imported'").run(scope,m.id);
          continue;
        }
        w.db.prepare('DELETE FROM memory_catalog WHERE role_id=? AND bucket=?').run(role,m.id);
        w.db.prepare("DELETE FROM memory_materials WHERE role_id=? AND id=? AND kind='imported'").run(role,m.id);
      }
      const update=w.db.prepare(`UPDATE ${table} SET manifest=? WHERE ${column}=? AND id=?`);
      // A never-approved preview can be discarded and checked again. A
      // previously readable import retains its tombstones after undo.
      update.run(JSON.stringify({entries:manifest.state==='review'?[]:manifest.entries,state:'undone',links:[]}),key,op.batch);
      // Other imports can reference these endpoints. Remove their incident links in the same transaction.
      for(const {id,manifest:other} of history){
        if(id===op.batch||!refs.size)continue;
        const links=other.links.filter(e=>!refs.has(e.sourceUuid)&&!refs.has(e.targetUuid));
        if(links.length===other.links.length)continue;
        const state=!links.length&&!other.entries.length&&!other.updates?.length?'undone':other.state;
        update.run(JSON.stringify({...other,links,state}),key,id);
      }
    });
  }
}
