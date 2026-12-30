import {reviewMaintenance} from './maintenance.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {automaticMemoryBoundary,declinesLookup,profilePrivacyBoundary,scopedObject} from '../core/tool-selection.ts';
import {catalog,materials,materialRows,saveMaterial,setLabel} from './catalog.ts';
import {applySpace,spaceId,spaceLinks,spaceProfile} from './spaces.ts';
import {folderPath} from './space-graph.ts';
import {hash,type Bucket} from './ob.ts';
import type {MemoryService} from './service.ts';
import type {MemoryWriter} from './jobs.ts';

const type=z.string().trim().min(1).max(60);
const title=z.string().trim().min(1).max(512).optional();
const single={entity_ref:z.uuid().optional(),title};
const one=(v:{entity_ref?:string;title?:string})=>!!v.entity_ref!==!!v.title;
const ends={source_ref:z.uuid().optional(),target_ref:z.uuid().optional(),source_title:title,target_title:title,link_type:type};
const edgeSchema=z.strictObject(ends);
const pair=(v:z.infer<typeof edgeSchema>)=>!!(v.source_ref&&v.target_ref&&!v.source_title&&!v.target_title||
  v.source_title&&v.target_title&&!v.source_ref&&!v.target_ref);
const attributes={weight:z.number().min(0).max(1).optional(),description:z.string().max(500).optional()};
export const proposals={
  delete_memory:z.strictObject(single).refine(one),
  move_memory:z.strictObject({...single,target_folder_path:z.string().max(256)}).refine(one),
  link_memories:z.strictObject({...ends,...attributes}).refine(pair),
  update_memory_link:z.strictObject({...ends,new_link_type:type.optional(),...attributes}).refine(pair),
  delete_memory_link:edgeSchema.refine(pair),
  update_user_profile:z.strictObject({markdown:z.string().trim().min(1).max(12000)})
};
type Name=keyof typeof proposals;
export const isProposal=(name:string):name is Name=>Object.hasOwn(proposals,name);
export const reviewActions=[
  z.strictObject({action:z.literal('toolReviews')}),
  z.strictObject({action:z.literal('toolReview'),id:z.uuid(),approve:z.boolean(),confirm:z.literal(true)})
] as const;

export function sourceAllowed(w:MemoryWriter,role:string,message:string,permitted?:boolean,scope?:'scoped-read'){
  const source=w.source(role,message,scope??true);
  if(!source||source.author!=='user'||automaticMemoryBoundary(source.text)&&!(scope&&scopedObject(source.text)))return false;
  const space=spaceId(w,role);
  const origin=w.db.prepare('SELECT space FROM memory_space_sources WHERE role_id=? AND message=?').get(role,message);
  if((origin?.space??'private:'+role)!==space)return false;
  return (permitted??currentLookup(w,role))&&!declinesLookup({current:{text:source.text},history:[]},['memory']);
}
export function currentLookup(w:MemoryWriter,role:string,empty=false){
  const history=w.db.prepare(`SELECT id FROM messages WHERE role_id=? AND author='user'
    AND deleted=0 AND replaced_by_attempt IS NULL ORDER BY ordinal DESC LIMIT 100`).all(role)
    .map(r=>w.source(role,String(r.id))).filter(s=>s!==undefined);
  const latest=history.shift();
  if(!latest)return empty;
  return !declinesLookup({current:{text:latest.text},history:history.reverse().map(s=>({role:'user',text:s.text}))},['memory']);
}
export function mayPropose(w:MemoryWriter,role:string,name:Name){
  if(!w.account)return false;
  const p=w.permissions(role);
  if(!p.read||!p.auto||!p.value.write||!p.value.retrieve)return false;
  if(name==='update_user_profile'){
    const profile=spaceProfile(w,role);
    return profile.automatic&&!profile.locked&&Buffer.byteLength(profile.markdown)<=p.value.budget;
  }
  return name==='delete_memory'||name==='move_memory'||p.value.structure!==false;
}
type Request={name:Name;args:Record<string,unknown>;ids:string[];message:string};
function inspect(service:MemoryService,role:string,request:Request){
  const {name,args,ids,message}=request,w=service.writer,space=spaceId(w,role);
  if(!mayPropose(w,role,name)||!sourceAllowed(w,role,message))return fail(403,'memory_forbidden');
  const source=w.source(role,message,true)!;
  const policy=w.permissions(role);
  const meta=catalog(w,role);
  const nodes=materials(w,role,ids);
  const readable=service.modelRows(role,materialRows(nodes,false,false));
  if(new Set(ids).size!==ids.length||ids.length!==readable.length||
    nodes.some(m=>m.space!==space||m.locked||m.quote||m.kind==='document'||!m.authorized||m.archived))
    return fail(409,'memory_stale');
  if(args.title||args.source_title){
    const pool=service.modelRows(role,materialRows(materials(w,role),false,false));
    if(nodes.some(m=>pool.filter(r=>r.title===m.title).length!==1||!source.text.includes(m.title)))return fail(409,'memory_stale');
  }
  const endpoints=ids.map(id=>{
    const m=nodes.find(n=>n.id===id)!;
    return {id,title:m.title,version:m.version,folder:meta.get(id)?.folder??''};
  });
  const [a,b]=ids;
  const edge=b?spaceLinks(w,space).find(e=>e.source===a&&e.target===b):undefined;
  const profile=name==='update_user_profile'?spaceProfile(w,role):undefined;
  if(profile){
    if(profilePrivacyBoundary(source.text)||Buffer.byteLength(String(args.markdown))>policy.value.budget)return fail(403,'memory_forbidden');
  }else if(name==='delete_memory'){
    if(nodes[0]?.kind!=='written')return fail(403,'memory_forbidden');
  }else if(name==='move_memory'){
    if(args.target_folder_path)folderPath(String(args.target_folder_path));
  }else if(name==='link_memories'?!!edge:!edge||edge.type!==args.link_type)return fail(409,'memory_stale');
  if(name==='update_memory_link'&&args.new_link_type===undefined&&args.weight===undefined&&args.description===undefined)
    return fail(400,'invalid_tool_arguments');
  const detail={endpoints,edge,profile,args};
  const digest=hash(JSON.stringify([space,source,policy,detail,nodes,ids.map(id=>meta.get(id))]));
  return {detail,digest,space,nodes,profile,edge};
}
export function propose(service:MemoryService,role:string,message:string,name:Name,args:Record<string,unknown>,refs:Map<string,Bucket>){
  const w=service.writer;
  const keys=name==='move_memory'||name==='delete_memory'?[args.entity_ref]:name==='update_user_profile'?[]:[args.source_ref,args.target_ref];
  const named=args.title?[args.title]:args.source_title?[args.source_title,args.target_title]:[];
  const source=w.source(role,message,true);
  const visible=named.length?service.modelRows(role,materialRows(materials(w,role),false,false)):[];
  // A read continuation is speech-only. A first-turn proposal can instead
  // bind an unambiguous title the user explicitly supplied in this message.
  const ids=named.length?named.map(label=>{
    const matches=visible.filter(r=>r.title===label);
    if(!source?.text.includes(String(label))||matches.length!==1)return fail(403,'memory_reference_invalid');
    return matches[0].id;
  }):keys.map(key=>{
    const row=refs.get(String(key));
    if(!row)return fail(403,'memory_reference_invalid');
    return row.id;
  });
  const request={name,args,ids,message};
  const {digest,space,nodes}=inspect(service,role,request);
  if(!named.length&&keys.some((key,i)=>refs.get(String(key))?.material?.version!==nodes.find(n=>n.id===ids[i])?.version))
    return fail(409,'memory_stale');
  const id=randomUUID();
  w.db.prepare('INSERT INTO memory_tool_reviews VALUES(?,?,?,?,?)').run(id,role,space,Date.now(),JSON.stringify({request,digest}));
  return {status:'pending_review',id};
}
export function reviewTools(service:MemoryService,role:string,op:z.infer<typeof reviewActions[number]>){
  const w=service.writer;
  if(!w.account)return fail(403,'memory_forbidden');
  const space=spaceId(w,role);
  const rows=()=>w.db.prepare('SELECT * FROM memory_tool_reviews WHERE role_id=? AND space=? ORDER BY created DESC').all(role,space);
  const read=(row:ReturnType<typeof rows>[number])=>{
    const {request,digest,expired}=JSON.parse(String(row.value)) as {request:Request;digest:string;expired?:number};
    if(expired)return fail(409,'memory_stale');
    const current=inspect(service,role,request);
    if(digest!==current.digest)return fail(409,'memory_stale');
    return {...current,request};
  };
  if(op.action==='toolReview'){
    const row=rows().find(r=>r.id===op.id);
    if(!row||!op.confirm)return fail(409,'memory_stale');
    w.repo.transaction(()=>{
      if(op.approve){
        const value=JSON.parse(String(row.value));
        if(['merge_duplicates','link_duplicates'].includes(value.request.name))reviewMaintenance(w,role,value,true);
        else{
          const {request,nodes,profile,edge}=read(row);
          const {args,name,ids}=request;
          if(profile)applySpace(w,role,{action:'spaceProfile',...profile,markdown:String(args.markdown)});
          else if(name==='delete_memory'){
            const m=nodes[0];
            saveMaterial(w,role,{...m,archived:true,version:m.version+1,updated:Date.now()});
            w.stages.invalidateRecord(role,m.id);
          }else if(name==='move_memory'){
            const m=nodes[0];
            saveMaterial(w,role,{...m,version:m.version+1,updated:Date.now()});
            setLabel(w,role,m.id,{folder:args.target_folder_path?folderPath(String(args.target_folder_path)):''});
          }else applySpace(w,role,{action:'spaceLink',space,source:ids[0],target:ids[1],remove:name==='delete_memory_link',
            type:String(args.new_link_type??args.link_type),weight:Number(args.weight??edge?.weight??1),
            description:String(args.description??edge?.description??'')});
        }
      }
      w.db.prepare("UPDATE memory_maintenance SET state=?,touched=?,version=coalesce((SELECT json_extract(e.value,'$.version') FROM memory_entities e WHERE e.id=bucket AND e.space=memory_maintenance.space),version) WHERE role_id=? AND space=? AND job=? AND state='review'")
        .run(op.approve?'approved':'rejected',Date.now(),role,space,op.id);
      w.db.prepare('DELETE FROM memory_tool_reviews WHERE role_id=? AND id=?').run(role,op.id);
    });
    if(op.approve)service.invalidate(role);
  }
  return {items:rows().map(r=>{
    const base={id:String(r.id),created:Number(r.created),name:JSON.parse(String(r.value)).request.name};
    try{return {...base,detail:['merge_duplicates','link_duplicates'].includes(base.name)?reviewMaintenance(w,role,JSON.parse(String(r.value))):read(r).detail}}catch{return {...base,stale:true}}
  })};
}
