import {randomUUID} from 'node:crypto';
import {fail} from '../contracts.ts';
import {memoryPrivacyBoundary} from '../core/tool-selection.ts';
import {domains} from './analysis.ts';
import {currentMemories} from './automatic.ts';
import {applyCatalog,catalog,editStamps,materials,materialRows,type Material} from './catalog.ts';
import {invalidateReviews} from './exchange.ts';
import type {MemoryWriter,spaceSettings} from './jobs.ts';
import type {z} from 'zod';
import {currentLookup} from './proposals.ts';
import {hash} from './ob.ts';
import {applySpace,spaceId,spaceLinks} from './spaces.ts';

export type ExistingNote=Pick<Material,'title'|'content'|'domain'|'version'|'extracted'>;
type Review={request:{name:'merge_duplicates'|'link_duplicates';ids:string[]};digest:string;expired?:number};
export function maintenanceAllowed(w:MemoryWriter,role:string){
  const p=w.permissions(role);
  return w.account&&w.active(role)&&p.read&&p.auto&&p.value.retrieve&&p.value.write&&
    p.value.structure!==false&&(p.value as z.infer<typeof spaceSettings>).organizerAgent===true&&currentLookup(w,role,true);
}
// Only independent notes can use the reversible merge operation. Never detach
// an extraction, quote, imported note, historical record or relationship.
function eligible(w:MemoryWriter,role:string,m:Material){
  return m.kind==='written'&&m.authorized&&!m.hidden&&!m.archived&&!m.locked&&!m.quote&&!m.history&&
    !m.manualMerge&&!m.details&&!m.identity&&!w.filteredDomain({domain:[m.domain]})&&
    !memoryPrivacyBoundary(m.title+' '+m.content)&&
    (m.extracted?currentMemories(w,role,materialRows([m])).length===1:!w.db.prepare('SELECT 1 FROM memory_write_records WHERE bucket=?').get(m.id));
}
function inspect(w:MemoryWriter,role:string,ids:string[],defer?:(bytes:number)=>void){
  const space=spaceId(w,role);
  const nodes=materials(w,role,ids).sort((a,b)=>a.id.localeCompare(b.id));
  if(!maintenanceAllowed(w,role)||nodes.length!==2||nodes.some(m=>!eligible(w,role,m)||m.space!==space)||
    spaceLinks(w,space).some(e=>ids.includes(e.source)||ids.includes(e.target)))return;
  const [a,b]=nodes,meta=catalog(w,role);
  if(!!a.extracted!==!!b.extracted||a.content!==b.content||a.domain!==b.domain||JSON.stringify(meta.get(a.id))!==JSON.stringify(meta.get(b.id)))return;
  const category=domains.findIndex(d=>d===a.domain)+1;
  if(!category||a.title.length>200||a.content.length>16000)return;
  const records=nodes.map(({title,content,version,domain,extracted})=>({title,content,version,domain,extracted}));
  const bytes=Buffer.byteLength(JSON.stringify({records}));
  if(bytes>Math.min(20000,w.permissions(role).value.budget)){
    defer?.(bytes);
    return;
  }
  const stamps=editStamps(w,role,nodes,meta);
  const sources=nodes.map(m=>({id:m.id,stamp:stamps.get(m.id)!}));
  const digest=hash(JSON.stringify([space,sources,w.permissions(role)]));
  const {folder,tags}=meta.get(a.id)!;
  const detail={endpoints:nodes.map(({id,title,version})=>({id,title,version,folder})),args:{content:a.content,title:a.title}};
  const name=a.extracted?'link_duplicates' as const:'merge_duplicates' as const;
  return {name,records,digest,detail,merge:{action:'mergeNotes' as const,space,sources,title:a.title,content:a.content,category,folder,tags}};
}
export function reviewMaintenance(w:MemoryWriter,role:string,value:Review,approve=false){
  const plan=inspect(w,role,value.request.ids);
  if(!plan||value.request.name!==plan.name||value.expired||plan.digest!==value.digest)return fail(409,'memory_stale');
  if(approve&&plan.name==='link_duplicates'){
    const [source,target]=plan.merge.sources;
    applySpace(w,role,{action:'spaceLink',space:plan.merge.space,source:source.id,target:target.id,remove:false,type:'duplicate',weight:1});
  }else if(approve)applyCatalog(w,role,[],{...plan.merge,request:randomUUID()},domains,versions=>invalidateReviews(w,role,versions));
  return plan.detail;
}
export function maintenanceLog(w:MemoryWriter,role:string){
  return w.db.prepare(`SELECT job,state,touched,link_only FROM memory_maintenance WHERE role_id=? AND space=? AND job IS NOT NULL
    ORDER BY touched DESC LIMIT 20`).all(role,spaceId(w,role)).map(r=>({
    job:r.job,time:Number(r.touched),type:'maintenance',maintenance:r.state,
    batch:{examined:2,lookups:0,reused:0,written:Number(!r.link_only&&r.state==='approved'),
      links:Number(r.link_only&&['review','approved','rejected'].includes(String(r.state))),
      proposed:Number(!r.link_only&&['review','approved','rejected'].includes(String(r.state)))}
  }));
}
const pending=`SELECT e.id,json_extract(e.value,'$.version') AS version FROM memory_entities e
  WHERE e.space=? AND (e.role_id IS NULL OR e.role_id=?) AND e.kind='written'
  AND NOT EXISTS (SELECT 1 FROM memory_maintenance i WHERE i.role_id=? AND i.space=e.space AND i.bucket=e.id
    AND i.version=json_extract(e.value,'$.version')
    AND NOT (i.state IS 'running' AND i.touched<=? AND i.tries<3)
    AND NOT (i.state IS 'budget' AND i.required_bytes<=?)) ORDER BY e.rowid LIMIT 20`;
export function needsMaintenance(w:MemoryWriter,role:string){
  return maintenanceAllowed(w,role)&&!!w.db.prepare(pending).get(spaceId(w,role),role,role,Date.now()-60000,w.permissions(role).value.budget);
}
export async function maintainNotes(w:MemoryWriter,role:string,valid:()=>boolean,
    analyze:(records:ExistingNote[],job:string,check:()=>boolean)=>Promise<{merge:boolean}>){
  const space=spaceId(w,role);
  const job=randomUUID(),revision=w.revision(role);
  const claim=w.repo.transaction(()=>{
    if(!valid()||!maintenanceAllowed(w,role))return;
    const rows=w.db.prepare(pending).all(space,role,role,Date.now()-60000,w.permissions(role).value.budget);
    const pool=materials(w,role,rows.map(r=>String(r.id)));
    const put=w.db.prepare(`INSERT INTO memory_maintenance(role_id,space,bucket,version,fingerprint) VALUES(?,?,?,?,?)
      ON CONFLICT(role_id,space,bucket) DO UPDATE SET version=excluded.version,fingerprint=excluded.fingerprint,
      tries=CASE WHEN version=excluded.version THEN tries ELSE 0 END,job=NULL,state=NULL`);
    for(const row of rows){
      const m=pool.find(x=>x.id===row.id);
      const fingerprint=m&&eligible(w,role,m)?hash(JSON.stringify([m.content,m.domain,!!m.extracted])):'';
      put.run(role,space,row.id,Number(row.version),fingerprint);
      if(!fingerprint)continue;
      const matches=w.db.prepare(`SELECT bucket FROM memory_maintenance WHERE role_id=? AND space=? AND fingerprint=?
        AND bucket<>? ORDER BY bucket LIMIT 20`).all(role,space,fingerprint,row.id);
      let minimum=Infinity;
      for(const match of matches){
        const ids=[String(row.id),String(match.bucket)];
        const plan=inspect(w,role,ids,n=>{minimum=Math.min(minimum,n)});
        if(plan){
          w.db.prepare("UPDATE memory_maintenance SET state='running',job=?,touched=?,tries=tries+1,link_only=? WHERE role_id=? AND space=? AND bucket=?")
            .run(job,Date.now(),Number(plan.name==='link_duplicates'),role,space,row.id);
          return {plan,ids};
        }
      }
      if(Number.isFinite(minimum))w.db.prepare("UPDATE memory_maintenance SET state='budget',required_bytes=? WHERE role_id=? AND space=? AND bucket=?")
        .run(minimum,role,space,row.id);
    }
  });
  if(!claim)return;
  const {ids,plan}=claim;
  const finish=(state:string)=>w.db.prepare("UPDATE memory_maintenance SET state=?,touched=? WHERE role_id=? AND space=? AND job=? AND state='running'")
    .run(state,Date.now(),role,space,job);
  const check=()=>{
    if(!valid()||revision!==w.revision(role)||space!==spaceId(w,role)||!w.db.prepare("SELECT 1 FROM memory_maintenance WHERE role_id=? AND space=? AND job=? AND state='running' AND touched>?")
      .get(role,space,job,Date.now()-60000)||inspect(w,role,ids)?.digest!==plan.digest)return fail(409,'memory_stale');
    return true;
  };
  try{
    check();
    const result=await analyze(plan.records,job,check);
    w.repo.transaction(()=>{
      check();
      finish(result.merge?'review':'unchanged');
      if(!result.merge)return;
      const review:Review={request:{name:plan.name,ids},digest:plan.digest};
      w.db.prepare('INSERT INTO memory_tool_reviews VALUES(?,?,?,?,?)').run(job,role,space,Date.now(),JSON.stringify(review));
    });
  }catch{
    w.repo.transaction(()=>{
      const row=w.db.prepare('SELECT tries FROM memory_maintenance WHERE role_id=? AND space=? AND job=?').get(role,space,job);
      if(!row)return;
      if(!valid()||revision!==w.revision(role))finish('cancelled');
      else if(!w.permissions(role).value.retry||Number(row.tries)>=3)finish('failed');
      // Otherwise the bounded lease must expire before the next scheduled retry.
    });
  }
}
