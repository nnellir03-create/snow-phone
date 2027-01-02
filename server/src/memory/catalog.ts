import {z} from 'zod';
import {fail} from '../contracts.ts';
import {spaceId} from './spaces.ts';
import {factRows,type SnapshotEvidence} from './facts.ts';
import type {MemoryWriter} from './jobs.ts';
import type {Bucket} from './ob.ts';
import {sourceWindow,validOriginals} from './source-window.ts';
import {groupSources} from './source-groups.ts';
import {catalog,clearSegments,documentInfo,editStamps,materialRows,materials,passages,receiptScope,
  saveMaterial,setLabel,type Label,type Material} from './materials.ts';
export {catalog,checkMaterials,documentInfo,editStamps,locked,materialMatches,materialRows,materials,
  materialSource,passages,receiptScope,saveMaterial,setLabel,storeSharedExtraction,tagged,type Label,type Material} from './materials.ts';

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
