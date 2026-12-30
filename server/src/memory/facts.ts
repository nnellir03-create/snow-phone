import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {memoryPrivacyBoundary} from '../core/tool-selection.ts';
import {decisive,hasTopic,topicKeys} from './midterm-match.ts';
import {protectedAutomaticSource} from './source-window.ts';
import {editStamps,checkMaterials,materials,materialRows,receiptScope,saveMaterial} from './catalog.ts';
import {applySpace,spaceId,spaceLinks} from './spaces.ts';
import {hash} from './ob.ts';
import type {Bucket} from './ob.ts';
import type {MemoryWriter} from './jobs.ts';

const key=z.string().min(1).max(256);
const label=z.string().trim().min(1).max(80);
export const detailsSchema=z.strictObject({
  entity:label.optional(),aliases:z.array(label).max(12).optional(),
  eventOn:z.iso.date().optional(),state:z.enum(['planned','waiting','completed','cancelled','changed','unknown']).optional()
}).refine(d=>!d.aliases?.length||!!d.entity);
export const relationTypes=['related','samePerson','before','causes','partOf','updates','corrects','duplicate'] as const;
export const proposedLink=z.strictObject({target:key,type:z.enum([...relationTypes,'conflict']),
  description:z.string().max(300).optional()});
const relation={type:z.enum(relationTypes),weight:z.number().min(0).max(1),description:z.string().max(300)};
const describe=z.strictObject({action:z.literal('describe'),expected:z.string().length(64).optional(),bucket:key,details:detailsSchema});
const connect=z.strictObject({action:z.literal('connect'),expected:z.string().length(64).optional(),source:key,target:key,...relation});
const change=z.strictObject({action:z.literal('changeEdge'),expected:z.string().length(64).optional(),edge:key,reverse:z.boolean(),...relation});
const unlink=z.strictObject({action:z.literal('disconnect'),expected:z.string().length(64).optional(),edge:key});
const restore=z.strictObject({action:z.literal('split'),expected:z.string().length(64).optional(),bucket:key});
export const factActions=[describe,connect,change,unlink,restore] as const;
type Edit=z.infer<typeof factActions[number]>;
type Details=z.infer<typeof detailsSchema>;
type Edge=z.infer<typeof connect> & {id:string;source_digest:string;target_digest:string;origin:string;created:number};
type Relation=Omit<z.infer<typeof connect>,'action'>;
export type Prior={reference:string;title:string;content:string;domain:string[];details?:Details};
export type Proposed={sources:string[];content:string;details?:Details;link?:z.infer<typeof proposedLink>;targetDigest?:string;merge?:string[];mergeDigests?:string[]};
type Evidence={id:string;author:string;text:string};
const normal=(s:string)=>s.normalize('NFKC').toLowerCase().trim();
const names=(v:Details)=>[...new Set([v.entity,...v.aliases??[]].filter((s):s is string=>!!s).map(normal))];
// A question may share a verb or question mark without sharing its time
// qualifier. Keep modifiers local to parallel fields. With a single shared
// field ("面试和体检原来的地址"), the coordinated subjects still belong together.
const prior=/(?:原定|曾经|旧版|(?<!没|没有|未)改过|(?:原来|原先|原本|当初|一开始|最早)(?:我|你|我们|你们)?(?:定|约|是|说|的|叫|住|安排|计划|用|喜欢|打算))/u;
const earlier=/(?:之前|以前|过去)(?:我们|你们|我|你|曾经|最早|本来)?(?:有过|提过|(?:说|讲|定|约|安排|住|叫|做|用)(?:过|的|了|好[的了])|(?:约|定|安排)在|是(?:什么|哪|几|谁|怎么|如何)|的(?:时间|日期|地点|位置|地址|约定|安排|计划|名字|版本|说法))|还记得.{0,20}(?:之前|以前)$/u;
const earlierField=(part:string)=>prior.test(part)||earlier.test(part)||/历史版本|修改记录|回顾|回忆|追溯|\b(?:original(?:ly)?|previous(?:ly)?|history|used to|earlier version|formerly|before)\b/u.test(part);
const separateField=/现在|如今|最新|目前|当前|现有|准备|条件|要求|事项|新(?:的|版)|(?:时间|日期|地址|地点|位置|名字|名称|计划|安排|版本)|\b(?:now|new|current|latest|time|date|address|place|location|version|name|schedule|preparations?)(?:s|es)?\b/u;
function historySubjects(question:string){
  const parts=question.split(/以及|还有|和|与|跟|、|\b(?:and|versus|vs)\b/u);
  if(parts.length===1)return parts;
  const previous=parts.filter(earlierField);
  if(!previous.length)return [question];
  if(previous.length===1){
    const first=parts[0],last=parts.at(-1);
    if(last===previous[0]&&!parts.slice(0,-1).some(part=>separateField.test(part)))return [question];
    if(first===previous[0]&&!separateField.test(first)&&!parts.slice(1).some(part=>/当前|最新|目前|现在|现有|现地址|\b(?:new|current|now|latest)\b/u.test(part)))return [question];
  }
  return previous;
}
// A deadline ("before the interview") is not a request for an old version.
function historicalClauses(text:string){
  const line=normal(text);
  if(/不要|不用|不想|别再|别说|别提|无需|\b(?:no need|never|do not|don['’]t)\b/u.test(line))return [];
  return line.split(/[,。.;！!\n]|(?<=\?)|另外|然后|\b(?:and|but)\s+(?=what|when|how|where|which)/u).map(s=>s.trim()).filter(s=>{
    if(/(?:准备|打算|计划|要不要|会不会|需要|应该|是否要)(?:去|先|再)?(?:查看|查阅|查询|回顾|回忆|复习)/u.test(s))return false;
    if(/^(?:请你?|可以|能不能)?(?:帮我|给我|替我)?(?:查看|查阅|查询|查找|调出|显示|展示|对比|查一下)/u.test(s)&&earlierField(s))return true;
    if(/^\s*(?:请你?|可以|能不能)?(?:帮我|给我|带我)?(?:回顾|回忆一下|追溯|查一下历史版本)/u.test(s))return true;
    if(!/会|打算|准备|计划要|想去|查看|复习/u.test(s)&&/(?:原定的(?:时间|日期|地点|地址|安排|计划)|的历史版本|的修改记录)$/u.test(s))return true;
    const ask=/还记得|记不记得|告诉我|想知道|帮我查|查一下|什么|哪|几|如何|怎么|谁|多久|吗|呢|[?]/u.test(s);
    // "Before" may locate an upcoming task. Require a prior state, a
    // completed arrangement or an explicitly requested earlier value.
    if(ask&&(prior.test(s)||earlier.test(s)||/历史版本|修改记录/u.test(s)))return true;
    const request=/^\s*(?:please\s+)?(?:(?:can|could|would|do|did|will)\s+you\s+)?(?:was|were|did|what|where|when|who|which|how|remember|recall|show me|tell me|look up|compare)\b/u.test(s);
    if(/\b(?:should|shall|prepare|preparing|preparations?|bring|will|going to)\b/u.test(s)&&
       !/\b(?:was|were|did|used to|earlier version|recall|remember)\b/u.test(s))return false;
    const before=/\bbefore(?:\s+(?:(?:it|we|i|you)\s+)?(?:was |were )?(?:changed|moved|rescheduled|updated))?\s*\??\s*$/u;
    return request&&(/\b(?:original(?:ly)?|previous(?:ly)?|history|used to|earlier version|formerly)\b/u.test(s)||
      before.test(s)&&/\b(?:was|were|did|remember|recall)\b/u.test(s));
  }).flatMap(historySubjects);
}
// Use the same segmented words and stop words as seven-day recall. Score each
// historical question separately so generic fields and a shared name cannot
// pull a weaker, unrelated match into the old-version context.
function requestedHistory(text:string,rows:Bucket[],meta:Map<string,Details>){
  const selected=new Set<string>();
  for(const clause of historicalClauses(text).slice(-8)){
    const topics=topicKeys(clause).filter(word=>![
      '咱们','大家','原来','原先','原本','当初','最早','原定','过去','曾经','旧版','改过','定在','约在','安排','计划',
      '版本','历史','修改','记录','变化','回顾','回忆','追溯','查看','查阅','查询','显示','展示','分别','地点','地址','地方','时间','日期','位置','名字','名称','哪天','什么时候',
      'address','date','time','plan','venue','location','place','name','version','original','originally','previous','previously',
      'former','formerly','earlier','history','schedule','scheduled','recall','show','compare','changed','moved','rescheduled'
    ].includes(word));
    if(!topics.length)continue;
    let best=0;
    const winners:string[]=[];
    for(const row of rows){
      const hay=normal(row.title+' '+row.content+' '+names(meta.get(row.id)??{}).join(' '));
      const words=new Set<string>(hay.match(/[\p{Script=Latin}\d]+/gu)??[]);
      const score=topics.filter(t=>/\p{Script=Han}/u.test(t)?hay.includes(t):words.has(t)).length;
      if(!score||score<best)continue;
      if(score>best){winners.length=0;best=score;}
      winners.push(row.id);
    }
    for(const id of winners)selected.add(id);
  }
  return selected;
}
const suppresses=(type:string)=>type==='corrects'||type==='duplicate';
export const factQuery=(text:string)=>!memoryPrivacyBoundary(text)&&(hasTopic(text)||/\d{4}-\d\d-\d\d/.test(text));
const matches=(s:string)=>[...new Set(normal(s).match(/[\p{L}\p{N}]{2,}/gu)??[])].flatMap(t=>
  /\p{Script=Han}/u.test(t)?Array.from({length:t.length-1},(_,i)=>t.slice(i,i+2)):[t]).filter(t=>!['这个','那个','你说','我的','什么','记得','原来','the','and','you','what','was'].includes(t));
function relevance(text:string|string[],row:Bucket,meta:Details){
  const hay=normal(row.title+' '+row.content+' '+names(meta).join(' '));
  return (typeof text==='string'?matches(text):text).reduce((n,t)=>n+Number(hay.includes(t)),0);
}

// The OB receipt remains the authority. Corrections survive a hidden or withdrawn
// successor. Only an explicit split may reinstate the earlier record.
export function retired(w:MemoryWriter,role:string){
  if(w.account){
    const edges=spaceLinks(w,spaceId(w,role)).filter(e=>suppresses(e.type));
    if(!edges.length)return new Set<string>();
    const ids=[...new Set(edges.flatMap(e=>[e.source,e.target]))];
    const visible=new Set(materialRows(materials(w,role,ids),false,false).map(r=>r.id));
    return new Set(edges.filter(e=>visible.has(e.source)&&visible.has(e.target)).map(e=>e.target));
  }
  return new Set(w.db.prepare("SELECT target FROM memory_edges WHERE role_id=? AND type IN ('corrects','duplicate')")
    .all(role).map(r=>String(r.target)));
}
export function staleReceipts(w:MemoryWriter,batch=false){
  // A regenerated bubble can retain its ID. Start with the exact sources of
  // this record, so a missing mapping or changed revision also fails closed.
  return w.db.prepare(`SELECT DISTINCT ${batch?'r.bucket':'r.job,r.fingerprint'} FROM memory_live_receipts r JOIN json_each(r.sources) origin
    LEFT JOIN memory_source_map s ON s.role_id=r.role_id AND s.job=r.job AND s.message=origin.value
    LEFT JOIN messages m ON m.role_id=s.role_id AND m.id=s.message AND m.revision=s.revision
    WHERE NOT EXISTS(SELECT 1 FROM memory_native_jobs n WHERE n.role_id=r.role_id AND n.job=r.job)
      AND r.role_id=? AND r.bucket ${batch?'IN (SELECT value FROM json_each(?))':'= ?'} AND (m.id IS NULL OR json_extract(m.payload,'$.revoked')=1
      OR m.deleted=1 OR m.replaced_by_attempt IS NOT NULL OR (
        EXISTS (SELECT 1 FROM memory_jobs j WHERE j.role_id=r.role_id AND j.id=r.job AND j.mode IN ('auto','history'))
        AND ${protectedAutomaticSource}))
      AND NOT EXISTS (SELECT 1 FROM memory_jobs j JOIN memory_intents i ON i.role_id=j.role_id AND i.nonce=j.id
        WHERE j.role_id=r.role_id AND j.id=r.job AND j.mode='sense' AND i.fingerprint=origin.value)`);
}
export function evidenceGuard(w:MemoryWriter,role:string,includePast=false,batch?:Bucket[]){
  if(w.account)return (_id:string)=>false; // Account rows require checkMaterials, never an OB grant.
  const excluded=includePast?new Set<string>():retired(w,role);
  // Only synchronous list filters pass a batch. Long-lived guards must recheck on every use.
  if(batch&&batch.length>1){
    const ids=JSON.stringify(batch.map(r=>r.id));
    const live=new Set(w.db.prepare(`SELECT DISTINCT bucket FROM memory_live_receipts WHERE role_id=?
      AND bucket IN (SELECT value FROM json_each(?))`).all(role,ids).map(r=>r.bucket));
    for(const r of staleReceipts(w,true).all(role,ids))live.delete(r.bucket);
    return (id:string)=>!excluded.has(id)&&live.has(id);
  }
  const receipt=w.db.prepare('SELECT 1 FROM memory_live_receipts WHERE role_id=? AND bucket=?');
  const stale=staleReceipts(w);
  return (id:string)=>!excluded.has(id)&&!!receipt.get(role,id)&&!stale.get(role,id);
}

// One synchronous view only. Bind decisions to the original row objects, never just their IDs.
export function snapshotEvidence(w:MemoryWriter,role:string,rows:Bucket[]){
  const decide=w.confirmedDecisions(role,rows);
  const decisions=new Map(rows.map(row=>[row,decide(row)]));
  const live=evidenceGuard(w,role,true,rows),past=retired(w,role);
  return {live,past,current:(id:string)=>!past.has(id)&&live(id),decision:(row:Bucket)=>decisions.get(row)};
}
export type SnapshotEvidence=ReturnType<typeof snapshotEvidence>;

export function factRows(w:MemoryWriter,role:string,rows:Bucket[],includePast=false,checks?:SnapshotEvidence){
  if(w.account){
    const valid=checkMaterials(w,role,rows);
    return rows.filter(r=>r.material?.origin==='written'&&valid.has(r.id)&&!w.filteredDomain(r));
  }
  const allowed=checks?(includePast?checks.live:checks.current):evidenceGuard(w,role,includePast,rows);
  const decision=checks?.decision??w.confirmedDecisions(role,rows);
  return rows.filter(row=>!row.hidden&&!row.archived&&decision(row)==='native'&&allowed(row.id)&&
    !w.filteredDomain(row));
}
export function hasFacts(w:MemoryWriter,role:string){
  if(w.account)return !!w.db.prepare("SELECT 1 FROM memory_entities WHERE space=? AND (role_id IS NULL OR role_id=?) AND kind='written' LIMIT 1")
    .get(spaceId(w,role),role);
  return !!w.db.prepare(`SELECT 1 FROM memory_facts WHERE role_id=? UNION ALL SELECT 1 FROM memory_edges WHERE role_id=?
    UNION ALL SELECT 1 FROM memory_versions WHERE role_id=? LIMIT 1`).get(role,role,role);
}
export function saveVersion(w:MemoryWriter,role:string,previous:Bucket,next:Bucket,origin:string){
  if(w.digest(role,previous)===w.digest(role,next))return;
  const {title,content,domain,created}=previous;
  w.db.prepare('INSERT INTO memory_versions VALUES(?,?,?,?,?,?)').run(role,previous.id,randomUUID(),
    JSON.stringify({title,content,domain,created}),origin,Date.now());
  // Edges and details carry the old digest. They cannot silently change meaning.
}
export function detailsFor(w:MemoryWriter,role:string,rows:Bucket[]){
  const found=new Map<string,Details>(),lookup=new Map(rows.map(r=>[r.id,r]));
  if(w.account){
    for(const m of materials(w,role,[...lookup.keys()])){
      if(m.details||m.identity)found.set(m.id,m.details??m.identity!);
    }
    return found;
  }
  for(const data of w.db.prepare('SELECT bucket,digest,details FROM memory_facts WHERE role_id=?').all(role)){
    const row=lookup.get(String(data.bucket));
    if(row&&w.digest(role,row)===data.digest)found.set(row.id,detailsSchema.parse(JSON.parse(String(data.details))));
  }
  return found;
}
function edgesFor(w:MemoryWriter,role:string,rows:Bucket[]){
  const all=new Map(rows.map(r=>[r.id,r]));
  if(w.account)return spaceLinks(w,spaceId(w,role)).filter(e=>all.has(e.source)&&all.has(e.target)).map(e=>({
    ...e,id:hash(JSON.stringify(e)),created:Date.parse(all.get(e.source)!.created),origin:'space'
  }));
  const valid=(id:string,digest:string)=>all.has(id)&&w.digest(role,all.get(id)!)===digest;
  return (w.db.prepare('SELECT * FROM memory_edges WHERE role_id=? ORDER BY created,id').all(role) as unknown as Edge[])
    .filter(e=>valid(e.source,e.source_digest)&&valid(e.target,e.target_digest));
}
function putDetails(w:MemoryWriter,role:string,row:Bucket,details:Details,origin:string){
  const suffix=origin==='user'?'DO UPDATE SET digest=excluded.digest,details=excluded.details,origin=excluded.origin,updated=excluded.updated':'DO NOTHING';
  w.db.prepare('INSERT INTO memory_facts VALUES(?,?,?,?,?,?) ON CONFLICT(role_id,bucket) '+suffix)
    .run(role,row.id,w.digest(role,row),JSON.stringify(detailsSchema.parse(details)),origin,Date.now());
}
function putLink(w:MemoryWriter,role:string,from:Bucket,to:Bucket,edge:Relation,origin:string,id:string=randomUUID()){
  const old=retired(w,role);
  if(from.id===to.id||old.has(from.id)||old.has(to.id))return fail(409,'memory_link_invalid');
  if(w.db.prepare('SELECT 1 FROM memory_edges WHERE role_id=? AND source=? AND target=? AND type=?').get(role,from.id,to.id,edge.type))
    return fail(409,'memory_link_exists');
  w.db.prepare('INSERT INTO memory_edges VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(role,id,from.id,to.id,edge.type,edge.weight,edge.description,w.digest(role,from),w.digest(role,to),origin,Date.now());
}
export function factStamp(w:MemoryWriter,role:string,stamps=editStamps(w,role,materials(w,role))){
  return hash(JSON.stringify([spaceId(w,role),[...stamps].sort(([a],[b])=>a.localeCompare(b))]));
}
export function editFacts(w:MemoryWriter,role:string,raw:Bucket[],op:Edit){
  const p=w.permissions(role);
  if(!p.read||!p.value.retrieve)return fail(403,'memory_search_disabled');
  if(w.account){
    const space=spaceId(w,role),all=materials(w,role);
    const visible=new Set(factRows(w,role,materialRows(all,false,false)).map(r=>r.id));
    return w.repo.transaction(()=>{
      if(op.expected!==undefined&&op.expected!==factStamp(w,role))return fail(409,'memory_stale');
      if(op.action==='describe'){
        const m=all.find(m=>m.id===op.bucket&&visible.has(m.id));
        if(!m)return fail(404,'memory_missing');
        const {entity,aliases}=op.details;
        saveMaterial(w,role,{...m,details:op.details,identity:entity?{entity,aliases:aliases??[]}:undefined,updated:Date.now(),version:m.version+1});
        return;
      }
      const links=spaceLinks(w,space).filter(e=>visible.has(e.source)&&visible.has(e.target));
      if(op.action==='split'){
        const prior=links.filter(e=>e.target===op.bucket&&['duplicate','corrects'].includes(e.type));
        if(!prior.length)return fail(404,'memory_missing');
        for(const e of prior)applySpace(w,role,{...e,action:'spaceLink',space,remove:true});
        return;
      }
      const old=op.action==='connect'?undefined:links.find(e=>hash(JSON.stringify(e))===op.edge);
      if(op.action!=='connect'&&!old)return fail(404,'memory_missing');
      if(old)applySpace(w,role,{...old,action:'spaceLink',space,remove:true});
      if(op.action==='disconnect')return;
      const {source,target}=op.action==='connect'?op:op.reverse?{source:old!.target,target:old!.source}:old!;
      if(!visible.has(source)||!visible.has(target)||links.some(e=>e!==old&&e.source===source&&e.target===target))
        return fail(409,'memory_link_invalid');
      applySpace(w,role,{action:'spaceLink',space,source,target,type:op.type,description:op.description,weight:op.weight,remove:false});
    });
  }
  const rows=factRows(w,role,raw,true);
  const get=(id:string)=>rows.find(r=>r.id===id)??fail(404,'memory_missing');
  return w.repo.transaction(()=>{
    if(op.action==='describe')return putDetails(w,role,get(op.bucket),op.details,'user');
    if(op.action==='connect')return putLink(w,role,get(op.source),get(op.target),op,'user');
    if(op.action==='split'){
      get(op.bucket);
      if(!w.db.prepare("DELETE FROM memory_edges WHERE role_id=? AND target=? AND type IN ('duplicate','corrects')").run(role,op.bucket).changes)
        return fail(404,'memory_missing');
      return;
    }
    const edge=edgesFor(w,role,rows).find(e=>e.id===op.edge);
    if(!edge)return fail(404,'memory_missing');
    w.db.prepare('DELETE FROM memory_edges WHERE role_id=? AND id=?').run(role,edge.id);
    if(op.action==='changeEdge'){
      const [source,target]=op.reverse?[edge.target,edge.source]:[edge.source,edge.target];
      putLink(w,role,get(source),get(target),{...op,source,target},'user',edge.id);
    }
  });
}
type Version={bucket:string;previous:string;origin:string;changed:number};
function versionsFor(w:MemoryWriter,role:string,rows:Bucket[]){
  if(w.account)return [];
  const valid=new Set(rows.map(r=>r.id));
  return (w.db.prepare('SELECT bucket,previous,origin,changed FROM memory_versions WHERE role_id=? ORDER BY changed DESC,rowid DESC')
    .all(role) as Version[]).filter(r=>valid.has(r.bucket)).map(r=>({...r,previous:JSON.parse(r.previous) as Pick<Bucket,'title'|'content'|'domain'|'created'>}));
}

export function groupSources<T extends Record<string,unknown>>(sources:T[]){
  const groups=new Map<string,T[]>();
  for(const source of sources){
    const id=String(source.bucket);
    const group=groups.get(id);
    if(group)group.push(source);
    else groups.set(id,[source]);
  }
  return groups;
}

export function factView(w:MemoryWriter,role:string,raw:Bucket[],checks?:SnapshotEvidence,stamps?:Map<string,string>){
  const p=w.permissions(role);
  if(!p.read||!p.value.retrieve)return;
  const rows=factRows(w,role,raw,true,checks),past=checks?.past??retired(w,role),meta=detailsFor(w,role,rows);
  const scope=receiptScope(w,role);
  const sources=new Map(w.db.prepare(`SELECT r.bucket,MIN(m.created_at) AS sentAt,
    COUNT(DISTINCT CASE WHEN m.author='user' THEN COALESCE(m.turn_id,m.id) END) AS direct,
    COUNT(DISTINCT m.id) AS n FROM memory_live_receipts r
    ${scope.join}
    JOIN memory_source_map s ON s.job=r.job AND s.role_id=r.role_id
    JOIN messages m ON m.id=s.message AND m.role_id=s.role_id AND s.revision=m.revision
    WHERE r.role_id=? AND r.bucket IN (SELECT value FROM json_each(?)) AND s.message IN (SELECT value FROM json_each(r.sources))
      ${w.account?"AND m.deleted=0 AND m.replaced_by_attempt IS NULL AND NOT coalesce(json_extract(m.payload,'$.revoked'),0)":''}
    GROUP BY r.bucket`).all(...scope.args,role,JSON.stringify(rows.map(r=>r.id))).map(r=>[r.bucket,r]));
  const records=rows.map(row=>{
    const {sentAt,direct,n}=sources.get(row.id)??{sentAt:null,direct:0,n:0};
    // A display estimate, not a probability. Importance is intentionally absent.
    const credibility=Number(direct)>1?0.95:Number(direct)?0.85:n?0.55:0.35;
    return {bucket:row.id,details:meta.get(row.id)??{},sentAt,created:row.created,credibility,evidence:Number(n),direct:Number(direct)};
  });
  const edges=edgesFor(w,role,rows).map(({id,source,target,type,weight,description,created})=>({id,source,target,type,weight,description,created}));
  return {...w.account&&{stamp:factStamp(w,role,stamps)},records,edges,versions:versionsFor(w,role,rows),retired:rows.map(r=>r.id).filter(id=>past.has(id))};
}

// Rank only within a verified snapshot. A shared name is not an identity match.
// Only one explicit hop is considered, and it cannot connect names by itself.
export function rankFacts(w:MemoryWriter,role:string,raw:Bucket[],text:string){
  const all=factRows(w,role,raw,true),past=retired(w,role);
  const rows=all.filter(r=>!past.has(r.id)),meta=detailsFor(w,role,rows);
  const edges=edgesFor(w,role,all);
  const linked=new Map<string,number>(),ambiguous=new Set<string>();
  const match=normal(text),people=new Map<string,Bucket[]>(),queryDates=match.match(/\d{4}-\d\d-\d\d/g)??[];
  const direct=new Set<string>(),terms=matches(text).slice(-128);
  const requested=requestedHistory(text,all,meta);
  for(const row of rows){
    const info=meta.get(row.id)??{};
    for(const name of names(info))if(match.includes(name)){
      const list=people.get(name)??[];
      list.push(row);people.set(name,list);
    }
    if(info.eventOn&&queryDates.some(d=>d===info.eventOn))linked.set(row.id,3);
    if(relevance(terms,row,{})>0)direct.add(row.id);
  }
  for(const [name,list] of people){
    const other=match.replaceAll(name,'');
    // A longer, explicitly recorded name outranks shared topic words. If both
    // people have an interview, "interview" cannot decide which Lin was meant.
    const qualified=list.filter(r=>names(meta.get(r.id)??{}).some(n=>n!==name&&people.get(n)?.length===1));
    const specific=qualified.length?qualified:list.filter(r=>relevance(other,r,meta.get(r.id)??{})>0);
    const single=list.length===1||list.every(r=>r===list[0]||edges.some(e=>e.type==='samePerson'&&
      ((e.source===r.id&&e.target===list[0].id)||(e.target===r.id&&e.source===list[0].id))));
    for(const row of list){
      if(single||specific.includes(row)&&(specific.length===1||qualified.length>0))linked.set(row.id,3);
      else ambiguous.add(row.id);
    }
  }
  const dependencies=new Map<string,Bucket>();
  const history=new Map<string,{id:string;content:string;domain:string[]}>();
  const remember=(r:Bucket)=>dependencies.set(r.id,r);
  for(const edge of edges){
    const source=all.find(r=>r.id===edge.source)!,target=all.find(r=>r.id===edge.target)!;
    if(past.has(source.id)||ambiguous.has(source.id)||ambiguous.has(target.id)||edge.weight===0)continue;
    if(suppresses(edge.type)){
      if(direct.has(source.id)||linked.has(source.id)||relevance(terms,target,{})>0){
        linked.set(source.id,4);
        remember(target);
        if(edge.type==='corrects'&&(requested.has(source.id)||requested.has(target.id)))
          history.set(source.id,{id:target.id,content:target.content,domain:['superseded']});
      }
    }else if(!past.has(target.id)){
      for(const [a,b] of [[source,target],[target,source]])if(direct.has(a.id)||people.size&&linked.get(a.id)===3){
        linked.set(b.id,Math.max(linked.get(b.id)??0,edge.weight));
        remember(a);
      }
    }
  }
  if(requested.size)for(const v of versionsFor(w,role,rows)){
    const current=rows.find(r=>r.id===v.bucket)!;
    if(ambiguous.has(current.id)||history.has(current.id)||!requested.has(current.id)||(!direct.has(current.id)&&!linked.has(current.id)))continue;
    if(!w.filteredDomain(v.previous)){
      linked.set(current.id,4);
      history.set(current.id,{id:'earlier-'+current.id,content:v.previous.content,domain:['superseded']});
    }
  }
  for(const id of ambiguous)linked.delete(id);
  const verify=()=>{
    if(factRows(w,role,[...dependencies.values()],true).length!==dependencies.size)
      return fail(409,'memory_stale');
  };
  return {linked,ambiguous,meta,history,verify};
}

export function knownFacts(w:MemoryWriter,role:string,raw:Bucket[],messages:Evidence[],remaining:number){
  const rows=factRows(w,role,raw),meta=detailsFor(w,role,rows);
  const query=[...new Set(messages.flatMap(m=>matches(m.text).slice(-24)))].slice(-256);
  const ranked=rows.filter(r=>!memoryPrivacyBoundary(r.content))
    .map(row=>({row,score:relevance(query,row,meta.get(row.id)??{})})).filter(h=>h.score>0).sort((a,b)=>b.score-a.score);
  const related:Prior[]=[],targets=new Map<string,Bucket>();
  for(const {row} of ranked){
    const reference='prior'+(related.length+1);
    const entry={reference,title:row.title,content:row.content,domain:row.domain,...w.account&&meta.has(row.id)&&{details:meta.get(row.id)}};
    if(Buffer.byteLength(JSON.stringify({related:[...related,entry]}))>remaining)continue;
    related.push(entry);targets.set(reference,row);
    if(related.length===6)break;
  }
  return {related,targets};
}

export function bindProposal(w:MemoryWriter,role:string,item:Proposed,messages:Evidence[],targets:Map<string,Bucket>){
  const sources=messages.filter(m=>item.sources.includes(m.id));
  const evidence=sources.map(m=>normal(m.text)).join('\n');
  // Extracted identities and dates must occur in the source. In particular the
  // model cannot manufacture an absolute date from a relative time expression.
  if(item.details){
    if(names(item.details).some(n=>!evidence.includes(n)))throw Error('Unknown entity');
    if(item.details.eventOn&&!evidence.includes(item.details.eventOn))throw Error('Unsupported date');
  }
  if(item.merge){
    if(!w.account||item.link||new Set(item.merge).size!==item.merge.length)throw Error('Invalid merge');
    const rows=item.merge.map(ref=>targets.get(ref));
    const prior:Bucket[]=[];
    for(const row of rows){
      if(!row||normal(row.content)===normal(item.content))throw Error('Invalid merge reference');
      prior.push(row);
    }
    item.merge=prior.map(r=>r.id);
    item.mergeDigests=prior.map(r=>w.digest(role,r));
  }
  if(!item.link)return;
  const target=targets.get(item.link.target);
  if(!target)throw Error('Unknown memory reference');
  if(normal(target.content)===normal(item.content)&&item.link.type==='duplicate'){
    delete item.link;
    return;
  }
  if(normal(target.content)===normal(item.content))throw Error('Invalid self link');
  item.link.target=target.id;
  item.targetDigest=w.digest(role,target);
}
// The model sees at most six references. A decision to retire an existing
// record must consider every currently authorized identity in this role.
export function reviewCorrections(w:MemoryWriter,role:string,raw:Bucket[],items:Proposed[],messages:Evidence[]){
  const pool=factRows(w,role,raw),meta=detailsFor(w,role,pool);
  const identities=new Map([...meta].map(([id,d])=>[id,names(d)]));
  let changed=false;
  for(const item of items){
    const link=item.link;
    if(link?.type!=='corrects')continue;
    const target=pool.find(r=>r.id===link.target);
    if(!target||item.targetDigest!==w.digest(role,target))throw Error('Correction target changed');
    const explicit=messages.filter(m=>item.sources.includes(m.id)&&m.author==='user'&&decisive(m.text)&&
      !/[?？]|可能|也许|好像|听说|\b(?:maybe|might|perhaps)\b/iu.test(m.text));
    const own=identities.get(link.target)??[];
    const others=new Set([...identities].flatMap(([id,values])=>id===link.target?[]:values));
    // Match full names before shorter aliases, across both the target and
    // other people. An ambiguous or missing subject requires review.
    const known=[...new Set([...own,...others])].sort((a,b)=>b.length-a.length);
    const clear=explicit.length&&explicit.every(message=>{
      let rest=normal(message.text),identified=!own.length;
      for(const name of known)if(rest.includes(name)){
        if(others.has(name))return false;
        rest=rest.replaceAll(name,' ');
        identified=true;
      }
      return identified;
    });
    if(!clear){link.type='conflict';changed=true}
  }
  return changed;
}
export function persistProposal(w:MemoryWriter,role:string,bucket:Bucket,item:Proposed,origin:string,prior?:Bucket,targets?:Map<string,Bucket>){
  if(item.merge){
    for(const [i,id] of item.merge.entries()){
      const row=targets?.get(id);
      if(!row||w.db.prepare('SELECT 1 FROM memory_catalog WHERE role_id=? AND bucket=? AND locked=1').get(role,id)||w.digest(role,row)!==item.mergeDigests?.[i]||!factRows(w,role,[row]).length)
        throw Error('Merge target changed');
      putLink(w,role,bucket,row,{source:bucket.id,target:id,type:'duplicate',weight:1,description:''},origin);
    }
  }
  let details=item.details;
  // Carry an established identity across an approved version change. Never
  // infer aliases from multiple merge targets or copy an old date or status.
  if(w.account&&prior&&item.link?.type==='conflict'){
    const previous=detailsFor(w,role,[prior]).get(prior.id);
    if(previous?.entity&&(!details?.entity||names(previous).includes(normal(details.entity)))){
      const aliases=[...new Set([...(previous.aliases??[]),...(details?.aliases??[])])]
        .filter(name=>normal(name)!==normal(previous.entity!));
      if(aliases.length<=12)details={...details,entity:previous.entity,...aliases.length&&{aliases}};
    }
  }
  if(details)putDetails(w,role,bucket,details,origin);
  const edge=item.link;
  if(!edge)return;
  if(!prior||prior.id!==edge.target||item.targetDigest!==w.digest(role,prior)||
      factRows(w,role,[prior,bucket]).length!==2||prior.id===bucket.id)throw Error('Memory reference changed');
  putLink(w,role,bucket,prior,{source:bucket.id,target:prior.id,type:edge.type==='conflict'?'corrects':edge.type,
    weight:1,description:edge.description??''},origin);
}
