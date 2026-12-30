import {z} from 'zod';
import {setTimeout as pause} from 'node:timers/promises';
import {abortable} from '../upstream.ts';
import {memoryPrivacyBoundary} from '../core/tool-selection.ts';
import type {Encoder} from './encoder.ts';
import {hash,type Bucket} from './ob.ts';
import {hasActionQuestion,hasTopic} from './midterm-match.ts';

const legacyWeight=z.number().min(0).max(3);
export const weightsSchema=z.strictObject({enabled:z.boolean(),mode:z.enum(['balanced','keyword','semantic']).optional(),lexical:legacyWeight,semantic:legacyWeight,tags:legacyWeight,links:legacyWeight})
  .refine(v=>v.lexical+v.semantic>0);
const weight=z.number().min(0).max(10);
export const spaceWeightsSchema=z.strictObject({enabled:z.boolean(),scale:z.literal('operit').optional(),mode:z.enum(['balanced','keyword','semantic']).optional(),lexical:weight,semantic:weight,tags:weight,links:weight})
  .refine(v=>v.lexical+v.semantic+v.tags>0);
export type Weights=z.infer<typeof spaceWeightsSchema>;
export const standardWeights:Weights={enabled:true,lexical:1,semantic:1,tags:0.65,links:0.35};
type Hit={id:string;score:number};
export type BatchCheck=(batch?:Bucket[])=>void;

export function topical(text:string){
  return hasTopic(text)&&!memoryPrivacyBoundary(text);
}

const fingerprint=(v:Encoder,row:Bucket)=>hash(JSON.stringify([v.version,v.dimensions,row.id,row.title,row.content,...row.material?.space?[row.material.space,row.material.version]:[]]));
const passage=(text:string)=>'passage: '+text;
export async function vectors(encoder:Encoder,inputs:string[],signal:AbortSignal,backgroundCheck?:()=>void,guard=backgroundCheck){
  signal.throwIfAborted();
  const result=await abortable(encoder.encode(inputs,signal,!!backgroundCheck,guard),signal);
  signal.throwIfAborted();
  if(result.length!==inputs.length||result.some(v=>!(v instanceof Float32Array)||v.length!==encoder.dimensions||
     !v.every(Number.isFinite)||Math.abs(Math.hypot(...v)-1)>0.001))throw Error('Invalid encoder output');
  return result;
}

function similar(query:Float32Array,items:Map<string,Float32Array>,all=false){
  const scores:Hit[]=[];
  for(const [id,v] of items){
    let score=0;
    for(let i=0;i<v.length;i++)score+=query[i]*v[i];
    scores.push({id,score});
  }
  // Avoid rescuing
  // the nearest unrelated item merely because a vector search always has a winner.
  scores.sort((a,b)=>b.score-a.score);
  if(all)return scores;
  const floor=Math.max(0.862,scores.length>=6?scores[Math.floor(scores.length/2)].score+0.022:0,
    (scores[0]?.score??0)-0.018);
  return scores.filter(x=>x.score>=floor).slice(0,8);
}

const clean=(s:string)=>s.normalize('NFKC').trim().toLowerCase();
const concepts=(row:Bucket)=>[...new Set([...row.tags.map(t=>t.replace(/^#/,'')),
  ...Array.from(row.content.matchAll(/\[\[([^\]\n]{2,70})\]\]/gu),m=>m[1])].map(clean)
  .filter(t=>t.length>=2&&t.length<=70&&!/^(?:n[0-9a-f]{16}|date:|snow-phone:)/.test(t)))];

// Combine independent orders, never raw similarity and OB scores. Only IDs from
// the authorized snapshot may receive a rank or supply a concept edge.
export function fuse(rows:Bucket[],lexical:Bucket[],semantic:Hit[],text:string,weights:Weights,
    linked:ReadonlyMap<string,number>=new Map(),expand=true){
  const query=clean(text),all=new Map(rows.map(r=>[r.id,r]));
  const byTag=rows.map(r=>({id:r.id,keys:concepts(r)}));
  const tags=byTag.flatMap(r=>{
    const score=r.keys.filter(t=>query.includes(t)).length;
    return score?[{id:r.id,score}]:[];
  }).sort((a,b)=>b.score-a.score);
  // Disabled channels cannot contribute indirectly through a concept edge.
  const seeds=new Set(weights.enabled&&expand&&weights.links?[
    ...weights.lexical?lexical.slice(0,3):[],...weights.semantic?semantic.slice(0,2):[],
    ...weights.tags?tags.slice(0,2):[]].map(x=>x.id):[]);
  const hints=new Set(byTag.filter(r=>seeds.has(r.id)).flatMap(r=>r.keys));
  // A category shared across the catalog conveys no specific relationship.
  // Keep explicit links and direct tag matches, suppress only inferred edges.
  if(hints.size){
    const frequency=new Map<string,number>();
    for(const row of byTag)for(const key of row.keys)if(hints.has(key))
      frequency.set(key,(frequency.get(key)??0)+1);
    for(const [key,n] of frequency)if(n>Math.max(3,rows.length*.1))hints.delete(key);
  }
  const links=byTag.flatMap(r=>{
    const score=(linked.get(r.id)??0)+(seeds.has(r.id)?0:r.keys.filter(t=>hints.has(t)).length);
    return score>0?[{id:r.id,score}]:[];
  }).sort((a,b)=>b.score-a.score).slice(0,8);
  const scores=new Map<string,{id:string;score:number;parts:Record<string,number>}>();
  function add(channel:keyof Omit<Weights,'enabled'|'mode'|'scale'>,ranked:{id:string}[]){
    const seen=new Set<string>();
    for(const [rank,{id}] of ranked.entries()){
      if(!weights[channel]||!all.has(id)||seen.has(id))continue;
      seen.add(id);
      const current=scores.get(id)??{id,score:0,parts:{} as Record<string,number>};
      const delta=weights[channel]/(16+rank+1);
      current.parts[channel]=delta;
      current.score+=delta;
      scores.set(id,current);
    }
  }
  add('lexical',lexical);
  if(weights.enabled){
    add('semantic',semantic);
    add('tags',tags);
  }
  add('links',links);
  for(const r of lexical)if(r.pinned&&all.has(r.id)&&!scores.has(r.id))scores.set(r.id,{id:r.id,score:0,parts:{}});
  const ranked=[...scores.values()].sort((a,b)=>Number(!!all.get(b.id)!.pinned)-Number(!!all.get(a.id)!.pinned)||b.score-a.score);
  // A reference and an ordinary memory can have identical text but different
  // framing costs. Let context selection choose between the two representations.
  const ordinary=new Set<string>(),references=new Set<string>();
  const diagnostics=ranked.map(hit=>{
    const {content,material}=all.get(hit.id)!;
    const seen=material?references:ordinary;
    const duplicate=seen.has(content);
    seen.add(content);
    return {...hit,duplicate};
  });
  return {diagnostics,rows:diagnostics.filter(d=>!d.duplicate).map(d=>all.get(d.id)!)};
}

type WarmJob={keys:string[];controller:AbortController;done:Promise<void>};
// Per MemoryService (one account generation), then per role. The index itself
// persists only authorized space entities through the account store.
export class LocalIndex{
  private roles=new Map<string,Map<string,Float32Array>>();
  private warming=new Map<string,WarmJob>();
  private frozen=new WeakMap<Bucket,{version:string;dimensions:number;key:string}>();
  private closed=false;
  constructor(readonly encoder?:Encoder,private store?:ReturnType<typeof import('./spaces.ts').vectorStore>){}
  private restore(role:string,rows:Bucket[],keys:string[],index:Map<string,Float32Array>){
    if(!this.store)return;
    rows.forEach((row,i)=>{
      if(!row.material?.space||index.has(keys[i]))return;
      const v=this.store!.load(role,row,keys[i]);
      if(v?.length===this.encoder?.dimensions&&v&&v.every(Number.isFinite)&&Math.abs(Math.hypot(...v)-1)<=0.001)index.set(keys[i],v);
    });
  }
  private key(encoder:Encoder,row:Bucket){
    if(!Object.isFrozen(row))return fingerprint(encoder,row);
    const old=this.frozen.get(row);
    if(old?.version===encoder.version&&old.dimensions===encoder.dimensions)return old.key;
    const key=fingerprint(encoder,row);
    this.frozen.set(row,{version:encoder.version,dimensions:encoder.dimensions,key});
    return key;
  }
  cancelWarm(role:string){
    this.warming.get(role)?.controller.abort();
    this.warming.delete(role);
  }
  invalidate(role:string){this.cancelWarm(role);this.roles.delete(role)}
  close(){
    this.closed=true;
    for(const role of this.warming.keys())this.cancelWarm(role);
    this.roles.clear();
  }
  status(role:string,rows:Bucket[]){
    const encoder=this.encoder;
    let index=this.roles.get(role);
    const groups=()=>({memories:{} as Record<number,number>,documents:{} as Record<number,number>});
    const distribution=groups(),historical=groups();
    if(this.store&&!this.closed&&rows.some(r=>r.material?.space)){
      const keys=encoder?rows.map(r=>this.key(encoder,r)):[];
      if(encoder)index??=this.prepare(role,keys);
      const records=this.store.batch(role,rows,index);
      for(const [i,row] of rows.entries()){
        if(!row.material?.space)continue;
        const saved=records.get(i);
        const current=encoder&&saved&&saved.key===keys[i]&&saved.vector.length===encoder.dimensions;
        if(current)index!.set(keys[i],saved.vector);
        else if(encoder)index!.delete(keys[i]);
        if(!saved)continue;
        const sizes=current?distribution:historical;
        const group=row.material.origin==='document'?sizes.documents:sizes.memories;
        const size=saved.vector.length;
        group[size]=(group[size]??0)+1;
      }
    }
    const ready=encoder&&index?rows.filter(r=>index!.has(this.key(encoder,r))).length:0;
    return {configured:!!encoder,version:encoder?.version,dimensions:encoder?.dimensions,total:rows.length,ready,missing:rows.length-ready,
      ...this.store&&{distribution,historical}};
  }
  private prepare(role:string,keys:string[]){
    if(this.closed)throw Error('Index closed');
    const valid=new Set(keys);
    const index=this.roles.get(role)??new Map<string,Float32Array>();
    for(const key of index.keys())if(!valid.has(key))index.delete(key);
    this.roles.delete(role);
    if(this.roles.size>=16)this.invalidate(this.roles.keys().next().value!);
    this.roles.set(role,index);
    return index;
  }
  private async populate(role:string,index:Map<string,Float32Array>,rows:Bucket[],keys:string[],
    signal:AbortSignal,check:BatchCheck,limit:number,background:boolean){
    const enc=this.encoder!,size=background?4:16;
    const missing=rows.flatMap((row,i)=>index.has(keys[i])?[]:[{row,key:keys[i]}]).slice(0,limit);
    for(let i=0;i<missing.length;i+=size){
      // Never hold the OB queue or a foreground request while filling the index.
      if(background)await pause(20,undefined,{signal});
      const batch=missing.slice(i,i+size).filter(item=>!index.has(item.key));
      if(!batch.length)continue;
      const current=()=>{
        signal.throwIfAborted();
        if(this.roles.get(role)!==index||batch.some(b=>this.key(enc,b.row)!==b.key))throw Error('Index changed');
        check(batch.map(entry=>entry.row));
      };
      current();
      const encoded=await vectors(enc,batch.map(({row})=>passage(row.content)),signal,background?current:undefined,current);
      current();
      for(const [j,item] of batch.entries()){
        this.store?.save(role,item.row,item.key,encoded[j]);
        index.set(item.key,encoded[j]);
      }
    }
  }
  // The caller supplies a fresh authorized snapshot and a guard independent of
  // the originating HTTP request. Share work only for the same role and versions.
  async warm(role:string,rows:Bucket[],check:BatchCheck){
    const enc=this.encoder;
    if(!enc||this.closed)return;
    check();
    const keys=rows.map(row=>this.key(enc,row)),old=this.warming.get(role);
    if(old&&old.keys.length===keys.length&&keys.every((key,i)=>old.keys[i]===key))return old.done;
    this.cancelWarm(role);
    const index=this.prepare(role,keys);
    this.restore(role,rows,keys,index);
    if(keys.every(key=>index.has(key)))return;
    if(this.warming.size>=2)this.cancelWarm(this.warming.keys().next().value!);
    const controller=new AbortController();
    const done=this.populate(role,index,rows,keys,controller.signal,check,rows.length,true).finally(()=>{
      if(this.warming.get(role)?.controller===controller)this.warming.delete(role);
    });
    this.warming.set(role,{keys,controller,done});
    return done;
  }
  // Chat intersects the ready vectors with this turn's authorized candidates.
  // A miss never submits a passage batch or waits for a background job.
  readySearch(role:string,rows:Bucket[],query:Float32Array,check:BatchCheck,all=false){
    check();
    const enc=this.encoder,index=this.roles.get(role);
    if(!enc||!index)return [];
    const entries=new Map<string,Float32Array>();
    for(const row of rows){
      const v=index.get(this.key(enc,row));
      if(v)entries.set(row.id,v);
    }
    const hits=similar(query,entries,all);
    if(hits.length){
      const ids=new Set(hits.map(hit=>hit.id));
      check(rows.filter(row=>ids.has(row.id)));
    }
    return hits;
  }
  async update(role:string,rows:Bucket[],signal:AbortSignal,check:BatchCheck,limit=16){
    const enc=this.encoder;
    if(!enc)throw Error('Encoder missing');
    check();
    const keys=rows.map(r=>this.key(enc,r)),index=this.prepare(role,keys);
    this.restore(role,rows,keys,index);
    await this.populate(role,index,rows,keys,signal,check,limit,false);
    const active=new Map<string,Float32Array>();
    for(const [i,key] of keys.entries()){
      const v=index.get(key);
      if(v)active.set(rows[i].id,v);
    }
    return active;
  }
  async query(text:string,signal:AbortSignal,dialogue=false,guard?:()=>void){
    if(!this.encoder||!topical(text)&&!(dialogue&&!memoryPrivacyBoundary(text)&&hasActionQuestion(text)))return;
    return (await vectors(this.encoder,['query: '+text],signal,undefined,guard))[0];
  }
  async search(role:string,rows:Bucket[],query:Float32Array,signal:AbortSignal,check:BatchCheck){
    const entries=await this.update(role,rows,signal,check);
    return similar(query,entries);
  }
  async midterm(texts:string[],order:number[],query:Float32Array,weights:Weights,signal:AbortSignal,check:BatchCheck){
    if(!this.encoder||!weights.semantic)return order;
    const entries=new Map<string,Float32Array>();
    for(let i=0;i<texts.length;i+=16){
      check();
      const values=await vectors(this.encoder,texts.slice(i,i+16).map(passage),signal,undefined,check);
      for(const [j,v] of values.entries())entries.set(String(i+j),v);
    }
    check();
    const scores=new Map<number,number>();
    if(weights.lexical)order.forEach((id,i)=>scores.set(id,weights.lexical/(17+i)));
    for(const [i,hit] of similar(query,entries).entries()){
      const key=Number(hit.id);
      scores.set(key,(scores.get(key)??0)+weights.semantic/(17+i));
    }
    return [...scores.keys()].sort((a,b)=>scores.get(b)!-scores.get(a)!);
  }
}
