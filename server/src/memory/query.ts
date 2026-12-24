import {z} from 'zod';
import {fail} from '../contracts.ts';
import {catalog,materialRows,materials,materialSource} from './catalog.ts';
import {externalLinks} from './exchange.ts';
import {factView} from './facts.ts';
import type {Bucket} from './ob.ts';
import type {MidtermInput} from './midterm.ts';
import type {MemoryService} from './service.ts';

const date=z.string().regex(/^\d{4}-\d\d-\d\d(?: (?:[01]\d|2[0-3]):[0-5]\d)?$/)
  .refine(value=>z.iso.date().safeParse(value.slice(0,10)).success);
const word=z.string().trim().min(1).max(256);
// The original query-only call remains unchanged. Advanced reads never mint a
// mutable handle. A continuation accepts the original ID and a page size only.
export const queryOptions=z.strictObject({
  query:word.optional(),title:z.string().min(1).max(512).optional(),folderPath:z.string().max(256).optional(),
  startTime:date.optional(),endTime:date.optional(),limit:z.int().min(1).max(10).optional(),
  chunkIndex:z.int().min(0).max(99999).optional(),chunkRange:z.string().regex(/^\d{1,5}-\d{1,5}$/).optional(),
  linkType:z.string().min(1).max(100).optional(),direction:z.enum(['in','out','both']).optional(),snapshotId:z.uuid().optional()
}).refine(q=>{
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
});
export type ReadQuery=z.infer<typeof queryOptions>;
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
  let pool=service.modelRows(role,[...raw,...materialRows(materials(w,role))]);
  const links=new Map<string,{edge:Edge;anchor:Bucket}>();
  if(q.linkType||q.direction){
    if(p.value.structure===false)return [];
    const matches=pool.filter(r=>r.title===q.title&&!r.material?.paragraph);
    if(matches.length!==1)return [];
    const anchor=matches[0];
    const edges=[...factView(w,role,raw)?.edges??[],...externalLinks(w,role,pool)];
    for(const edge of edges){
      if(q.linkType&&q.linkType!==edge.type)continue;
      if(q.direction!=='in'&&edge.source===anchor.id)links.set(edge.target,{edge,anchor});
      if(q.direction!=='out'&&edge.target===anchor.id)links.set(edge.source,{edge,anchor});
    }
    pool=pool.filter(r=>links.has(r.id));
  }else if(q.title)pool=pool.filter(r=>r.title===q.title);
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
    if(active){
      const text=normalize([row.title,row.content,...(field?.tags??[])].join('\n'));
      if(!words.some(word=>text.includes(word)))return [];
    }
    const relation=links.get(row.id);
    const label=materialSource(row);
    const item={title:row.title,content:row.content,source:label?.origin??(w.clearance(role,row)==='local'?'legacy':'memory'),
      ...(field?.tags.length&&{tags:field.tags}),...(folder&&{folderPath:folder}),
      ...(dates&&{createdAt:new Date(stamp).toISOString()}),
      ...(label?.origin==='document'&&{chunkIndices:[row.material!.chunkIndex],paragraph:label.paragraph,version:label.version}),
      ...(relation&&{link:{title:relation.anchor.title,direction:relation.edge.source===relation.anchor.id?'out':'in',
        type:relation.edge.type,weight:relation.edge.weight,description:relation.edge.description}})};
    return [{row,item,anchor:relation?.anchor,digest:w.digest(role,row)}];
  });
}
