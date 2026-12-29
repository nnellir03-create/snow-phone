import {z} from 'zod';
import {automaticMemoryBoundary,notePrivacyBoundary} from '../core/tool-selection.ts';
import {fail} from '../contracts.ts';
import {catalog,materialRows,materials,materialSource} from './catalog.ts';
import {spaceId,spaceLinks} from './spaces.ts';
import {externalLinks} from './exchange.ts';
import {factView} from './facts.ts';
import {hash,type Bucket} from './ob.ts';
import type {MidtermInput} from './midterm.ts';
import type {MemoryService} from './service.ts';

export const quotedTopic=(text:string)=>text.match(/[“「『《"‘]([^”」』》"’\r\n]{1,256})[”」』》"’]/u)?.[1]?.trim();
export function documentRequest(text:string){
  const paragraph=text.match(/第\s*([1-9]\d{0,4})\s*段|\bparagraph\s+([1-9]\d{0,4})\b/iu);
  const title=paragraph&&quotedTopic(text);
  if(title&&paragraph)return {title,paragraph:Number(paragraph[1]??paragraph[2])};
}
// Narrow the authorized material pool before ranking, including any local
// vector search. A paragraph can contain several original chunks.
export function privateDocumentRows(text:string,rows:Bucket[]){
  const request=documentRequest(text);
  if(!request)return;
  if(notePrivacyBoundary(text)||automaticMemoryBoundary(text))return [];
  const matches=rows.filter(r=>r.material?.origin==='document'&&r.title===request.title);
  if(new Set(matches.map(r=>r.material!.id)).size!==1)return [];
  return matches.filter(r=>r.material!.paragraph===request.paragraph);
}

const date=z.string().regex(/^\d{4}-\d\d-\d\d(?: (?:[01]\d|2[0-3]):[0-5]\d)?$/)
  .refine(value=>z.iso.date().safeParse(value.slice(0,10)).success);
const word=z.string().trim().min(1).max(256);
// The original query-only call remains unchanged. Advanced reads never mint a
// mutable handle. A continuation accepts the original ID and a page size only.
const fields=z.strictObject({
  query:word.optional(),title:z.string().min(1).max(512).optional(),folderPath:z.string().max(256).optional(),
  startTime:date.optional(),endTime:date.optional(),limit:z.int().min(1).max(10).optional(),
  chunkIndex:z.int().min(0).max(99999).optional(),chunkRange:z.string().regex(/^\d{1,5}-\d{1,5}$/).optional(),
  linkType:z.string().min(1).max(100).optional(),direction:z.enum(['in','out','both']).optional(),snapshotId:z.uuid().optional()
});
function valid(q:z.infer<typeof fields>){
  if(q.snapshotId)return Object.keys(q).every(k=>k==='snapshotId'||k==='limit');
  if(q.chunkIndex!==undefined||q.chunkRange){
    if(!q.title||q.direction||q.linkType)return false;
    if(q.chunkRange){
      const [a,b]=q.chunkRange.split('-').map(Number);
      if(q.chunkIndex!==undefined||a>b)return false;
    }
  }
  if((q.direction||q.linkType)&&!q.title)return false;
  return !!(q.query||q.title||q.folderPath!==undefined||q.startTime||q.endTime);
}
export const queryOptions=fields.refine(valid);
export const spaceOptions=fields.extend({threshold:z.number().nonnegative().optional()}).refine(valid);
export type ReadQuery=z.infer<typeof spaceOptions>;
export type Snapshot={filters:ReadQuery;allowed:Map<string,string>};
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase();
function bounds(q:ReadQuery,clock?:MidtermInput){
  if(!q.startTime&&!q.endTime)return;
  if(clock?.utcOffsetMinutes===undefined||clock.timeAllowed?.()===false)return fail(403,'memory_time_disabled');
  const local=(d:string)=>Date.parse(d.replace(' ','T')+(d.length===10?'T00:00:00Z':':00Z'))-clock.utcOffsetMinutes!*60000;
  const from=q.startTime?local(q.startTime):-Infinity;
  const through=q.endTime?local(q.endTime)+(q.endTime.length===10?86400000:60000):Infinity;
  if(from>=through)return fail(400,'invalid_tool_arguments');
  return {from,through};
}
type Edge={source:string;target:string;type:string;weight:number;description:string};
export function advancedHits(service:MemoryService,role:string,raw:Bucket[],q:ReadQuery,clock?:MidtermInput){
  const w=service.writer,p=w.permissions(role);
  if(!p.read||!p.value.retrieve||!p.value.advancedQueries)return fail(403,'memory_search_disabled');
  const dates=bounds(q,clock),meta=catalog(w,role);
  const library=materials(w,role);
  let pool=service.modelRows(role,[...raw,...materialRows(library)]);
  // Resolve ambiguous document names before a folder, link or chunk filter can hide a namesake.
  const paragraph=w.account&&q.query?privateDocumentRows(q.query,pool):undefined;
  const aliases=new Set(q.title&&p.value.structure!==false?library.filter(m=>m.identity?.aliases.includes(q.title!)).map(m=>m.id):[]);
  const matchesTitle=(row:Bucket)=>row.title===q.title||aliases.has(row.id);
  const links=new Map<string,{edge:Edge;anchor:Bucket}>();
  if(q.linkType||q.direction){
    if(p.value.structure===false)return [];
    const matches=[...new Map(pool.filter(r=>matchesTitle(r)&&(w.account||!r.material?.paragraph))
      .map(r=>[r.material?.id??r.id,r])).values()];
    if(matches.length!==1)return [];
    const anchor=matches[0],anchorId=anchor.material?.id??anchor.id;
    const edges=[...factView(w,role,raw)?.edges??[],...externalLinks(w,role,pool)];
    if(w.account)edges.push(...spaceLinks(w,spaceId(w,role)));
    for(const edge of edges){
      if(q.linkType&&q.linkType!==edge.type)continue;
      if(q.direction!=='in'&&edge.source===anchorId)links.set(edge.target,{edge,anchor});
      if(q.direction!=='out'&&edge.target===anchorId)links.set(edge.source,{edge,anchor});
    }
    pool=pool.filter(r=>links.has(r.material?.id??r.id));
  }else if(q.title)pool=pool.filter(matchesTitle);
  if(paragraph){
    const requested=new Set(paragraph.map(row=>row.id));
    pool=pool.filter(row=>requested.has(row.id));
  }
  const chunks=q.chunkRange?q.chunkRange.split('-').map(Number):[q.chunkIndex,q.chunkIndex];
  if(chunks[0]!==undefined){
    if(new Set(pool.filter(r=>r.material?.origin==='document').map(r=>r.material!.id)).size!==1)return [];
    pool=pool.filter(r=>r.material?.chunkIndex!==undefined&&r.material.chunkIndex>=chunks[0]!&&r.material.chunkIndex<=chunks[1]!);
  }
  const words=q.query?.split('|').map(w=>normalize(w.trim())).filter(Boolean)??[];
  const active=q.query&&q.query!=='*';
  if(active&&!words.length)return [];
  return pool.flatMap(row=>{
    const field=meta.get(row.material?.id??row.id);
    const folder=field?.folder??'';
    if(q.folderPath!==undefined&&folder!==q.folderPath&&(!q.folderPath||!folder.startsWith(q.folderPath+'/')))return [];
    const stamp=Date.parse(row.created);
    if(dates&&(!Number.isFinite(stamp)||stamp<dates.from||stamp>=dates.through))return [];
    if(active&&!w.account){
      const text=normalize([row.title,row.content,...(field?.tags??[])].join('\n'));
      if(!words.some(word=>text.includes(word)))return [];
    }
    const relation=links.get(row.material?.id??row.id);
    const label=materialSource(row);
    const item={title:row.title,content:row.content,source:label?.origin??(!w.account&&w.clearance(role,row)==='local'?'legacy':'memory'),
      ...(field?.tags.length&&{tags:field.tags}),...(folder&&{folderPath:folder}),
      ...(dates&&{createdAt:new Date(stamp).toISOString()}),
      ...(label?.origin==='document'&&{chunkIndices:[row.material!.chunkIndex],paragraph:label.paragraph,version:label.version}),
      ...(relation&&{link:{title:relation.anchor.title,direction:relation.edge.source===(relation.anchor.material?.id??relation.anchor.id)?'out':'in',
        type:relation.edge.type,weight:relation.edge.weight,description:relation.edge.description}})};
    return [{row,item,anchor:relation?.anchor,edge:relation?.edge,digest:w.account?hash(JSON.stringify([w.digest(role,row),row.material,item])):w.digest(role,row)}];
  });
}
