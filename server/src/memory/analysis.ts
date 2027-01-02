import {z} from 'zod';
import {detailsSchema} from './facts.ts';

export const domains=['preference','event','relationship','fact','character_self','ongoing','fiction','inference'] as const;
const text=(max:number)=>z.string().min(1).max(max).refine(s=>!!s.trim());
const unit=z.number().min(0).max(1);
const prior=z.string().regex(/^prior(?:[1-9]|1[0-5])$/);
const ref=z.string().regex(/^(?:prior(?:[1-9]|1[0-5])|main|(?:new|merge|update)[1-6])$/);
const sources=z.array(text(256)).min(1).max(40).refine(a=>new Set(a).size===a.length);
const entity=z.strictObject({title:text(20),content:text(4000),domain:z.enum(domains),sources,
  importance:z.int().min(1).max(10),credibility:unit.optional(),details:detailsSchema.optional(),
  folder:text(256),tags:z.array(text(80)).max(32)});
const edge=z.strictObject({source:ref,target:ref,type:z.enum(['related','before','causes','partOf','updates','samePerson']),
  description:text(300),weight:unit,sources});
const plan=z.strictObject({
  main:entity.extend({domain:z.literal('event')}).nullable(),
  new:z.array(entity.extend({aliasFor:z.union([prior,z.string().regex(/^new[1-6]$/)]).optional()})).max(6),
  merge:z.array(entity.extend({merge:z.array(prior).min(2).max(15),reason:text(300)})).max(6),
  update:z.array(entity.extend({update:prior,reason:text(300)})).max(6),
  links:z.array(edge).max(24),
  profile_markdown:text(12000).nullable().optional(),
  profile:z.array(z.string().regex(/^(?:new|update|merge)[1-6]$/)).max(6).optional()
}).refine(p=>p.merge.length+p.update.length+p.new.length+Number(!!p.main)<=6);
export const analysis=z.union([plan,z.strictObject({}).transform(()=>({main:null,new:[],merge:[],update:[],links:[]}))]);
export type BoundEdge=Omit<z.infer<typeof edge>,'source'|'target'>&{source:string;target:string;refs:{id:string;digest:string}[]};
export const decision=z.union([analysis,z.strictObject({lookup:text(80).refine(q=>q.trim().length>=2&&!/[|*\x00-\x1f]/.test(q))})]);
export type Batch={profileStatus?:'off'|'locked'|'budget'|'unavailable'|'unchanged'|'review'|'appended'|'updated'|'stale'|'full';related?:number;candidates?:number;background?:number;proposed:number;written:number;reused:number;links:number;lookups:number;examined:number};
export type Extras={sensitive?:boolean;batch?:Batch;cursor?:string;semanticUnavailable?:boolean;links:BoundEdge[];profile?:number[];profileDraft?:string;revision?:number};

// References are local to their group. Persist positions only after ordering the entire batch.
export function unpack(raw:unknown,revision:number){
  const p:z.infer<typeof plan>=analysis.parse(raw);
  const items=[...p.merge,...p.update,...p.main?[p.main]:[],...p.new];
  const names=[...p.merge.map((_,i)=>'merge'+(i+1)),...p.update.map((_,i)=>'update'+(i+1)),
    ...p.main?['main']:[],...p.new.map((_,i)=>'new'+(i+1))];
  function index(name:string){
    const i=names.indexOf(name);
    if(i<0)throw Error('Unknown batch reference');
    return i;
  }
  const resolve=(name:string)=>name.startsWith('prior')?name:'new'+(index(name)+1);
  const extras:Extras={links:p.links.map(e=>({...e,source:resolve(e.source),target:resolve(e.target),refs:[]})),
    profile:(p.profile??[]).map(index),...(p.profile_markdown&&{profileDraft:p.profile_markdown}),revision};
  for(const item of p.new)if(item.aliasFor)item.aliasFor=resolve(item.aliasFor);
  return {items,extras};
}
