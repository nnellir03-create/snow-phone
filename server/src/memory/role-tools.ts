import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail,ServiceError} from '../contracts.ts';
import {estimateText} from '../context.ts';
import {privateMemoryV1} from '../prompts.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import {domains} from './jobs.ts';
import {automaticMemoryBoundary,notePrivacyBoundary} from '../core/tool-selection.ts';
import {hash,type Bucket,type OBAdapter} from './ob.ts';
import {readRoleLetters,writeRoleLetter} from './role-letters.ts';
import {locked,materialSource} from './catalog.ts';
import type {MemoryService,memoryTurn} from './service.ts';
import type {MidtermInput,MidtermRead} from './midterm.ts';
import {advancedHits,queryOptions,type ReadQuery,type Snapshot} from './query.ts';

const query=z.string().trim().min(1).max(256);
const ref=z.uuid();
const note={title:z.string().trim().min(1).max(20),content:z.string().trim().min(1).max(4000)};
const tools={
  recall_character_memory:z.strictObject({query}),
  breathe_character_memory:z.strictObject({query}),
  explore_memory_network:z.strictObject({concept:query}),
  read_character_letters:z.strictObject({query:z.string().max(256)}),
  remember_character_memory:z.strictObject({...note,domain:z.enum(domains)}),
  update_character_memory:z.strictObject({ref,...note}),
  anchor_character_memory:z.strictObject({ref,anchored:z.boolean()}),
  forget_character_memory:z.strictObject({ref}),
  write_character_letter:z.strictObject({title:z.string().trim().min(1).max(120),content:note.content})
};
type Name=keyof typeof tools;
const names=Object.keys(tools) as Name[];
const reads=new Set<Name>(['recall_character_memory','breathe_character_memory','explore_memory_network','read_character_letters']);
const creates=new Set<Name>(['remember_character_memory','write_character_letter']);
const define=(name:Name,advanced=false)=>{
  const extended=advanced&&name==='recall_character_memory';
  const schema=extended?queryOptions:tools[name];
  const {$schema,...inputSchema}=z.toJSONSchema(schema,{io:'input'});
  return {name,description:extended?privateMemoryV1.advancedRecall:privateMemoryV1[name],
    inputSchema,validateArguments:(args:unknown)=>schema.safeParse(args).success};
};
const definitions=names.map(name=>define(name));
const advancedDefinition=define('recall_character_memory',true);
const unavailable={status:'unavailable'} as const;

// Only the authenticated chat route constructs this capability. It is never a browser action.
export function openMemoryTools(service:MemoryService,owner:string,binding:z.infer<typeof memoryTurn>,turn:string,attempt:string){
  const writer=service.writer,role=service.current(owner,binding),message=binding.message;
  const source=writer.source(role,message);
  if(!source||source.author!=='user')return;
  const policy=writer.permissions(role);
  const canRead=policy.read&&policy.value.retrieve;
  const canWrite=policy.auto&&policy.value.write&&!policy.value.review;
  const declined=automaticMemoryBoundary(source.text);
  const offered=definitions.filter(({name})=>reads.has(name)?canRead:canWrite&&(canRead||creates.has(name))&&
    (!declined||name==='forget_character_memory')).map(tool=>
      policy.value.advancedQueries&&tool.name==='recall_character_memory'?advancedDefinition:tool);
  if(!offered.length)return;
  let revision=service.revision(role);
  const evidence=new Map<string,Bucket>(),references=new Map<string,Bucket>();
  let tokens=0,count=0,changed=false;
  let midterm:MidtermRead|undefined;
  let clock:MidtermInput|undefined,usedTime=false;
  const snapshots=new Map<string,Snapshot>();
  const delivered=new Set<string>();
  const verify=()=>{
    const current=writer.source(role,message);
    if(service.current(owner,binding)!==role||!current||current.revision!==source.revision||current.text!==source.text||
       current.author!=='user'||!writer.db.prepare('SELECT 1 FROM messages WHERE role_id=? AND id=? AND turn_id=?').get(role,message,turn))
      return fail(403,'memory_source_invalid');
    if(revision!==service.revision(role)||!isDeepStrictEqual(policy,writer.permissions(role))||
      service.modelRows(role,[...evidence.values()]).length!==evidence.size)return fail(403,'memory_stale');
    midterm?.verify();
    if(usedTime&&clock?.timeAllowed?.()===false)return fail(403,'memory_stale');
  };
  const track=(rows:Bucket[],cost:number,refs:ReadonlyMap<string,string>,prior?:MidtermRead,input?:MidtermInput)=>{
    clock=input;
    if(prior){midterm=prior;tokens+=prior.tokens;count+=prior.texts.length;}
    for(const row of rows){
      evidence.set(row.id,row);
      delivered.add(row.content);
      const ref=refs.get(row.id);
      if(ref)references.set(ref,row);
    }
    tokens+=cost;count+=rows.length;
  };
  const available=()=>offered.filter(t=>!changed||reads.has(t.name)).map(t=>t.name);
  const isWrite=(name:string)=>!reads.has(name as Name);
  const has=(name:string)=>offered.some(d=>d.name===name);

  // Omit an item rather than clipping source text. The host also charges the full
  // serialized result, including its envelope, against the agent budget.
  function select<T extends object>(rows:T[]){
    const items:T[]=[];
    let cost=0;
    for(const item of rows){
      if(count+items.length>=policy.value.count)break;
      const size=estimateText(JSON.stringify(item));
      if(tokens+cost+size>policy.value.budget||Buffer.byteLength(JSON.stringify([...items,item]))>3400)continue;
      items.push(item);cost+=size;
    }
    count+=items.length;tokens+=cost;
    return {items,cost};
  }
  function memories(rows:Bucket[]){
    if(midterm)rows=rows.filter(row=>!midterm?.texts.includes(row.content));
    if(policy.value.advancedQueries)rows=rows.filter(row=>!delivered.has(row.content));
    const candidates=rows.map(row=>({
      ...(canWrite&&!row.material&&!locked(writer,role,row.id)&&writer.clearance(role,row)==='native'&&{ref:randomUUID()}),
      ...(row.material&&{source:materialSource(row)}),
      title:row.title,content:row.content,anchored:row.anchor
    }));
    const {items,cost}=select(candidates);
    const used=items.map(item=>{
      const row=rows[candidates.indexOf(item)];
      if(item.ref)references.set(item.ref,row);
      evidence.set(row.id,row);
      delivered.add(row.content);
      return row;
    });
    if(used.length)service.recordToolRead(role,turn,attempt,used,cost);
    return {status:items.length?'found':'unavailable',items};
  }
  async function advanced(ob:OBAdapter,args:ReadQuery,check:()=>void){
    check();
    const snapshotId=args.snapshotId??randomUUID();
    const previous=snapshots.get(snapshotId);
    if(args.snapshotId&&!previous)return fail(403,'memory_reference_invalid');
    const filters=previous?.filters??args;
    const raw=await ob.list(check);
    check();
    const hits=advancedHits(service,role,raw,filters,clock);
    if(!previous)snapshots.set(snapshotId,{filters,allowed:new Map(hits.map(h=>[h.row.id,h.digest]))});
    const items:typeof hits[number]['item'][]=[];
    const used:Bucket[]=[];
    const result={status:'found',snapshotId,items};
    let size=0;
    for(const hit of hits){
      if(items.length>=(args.limit??filters.limit??10)||count+items.length>=policy.value.count)break;
      if(previous&&previous.allowed.get(hit.row.id)!==hit.digest||delivered.has(hit.row.content)||
        midterm?.texts.includes(hit.row.content))continue;
      const bytes=estimateText(JSON.stringify({...result,items:[...items,hit.item]}));
      if(bytes>3400||bytes+tokens>policy.value.budget)continue;
      items.push(hit.item);
      size=bytes;
      used.push(hit.row);
      delivered.add(hit.row.content);
      if(hit.anchor)evidence.set(hit.anchor.id,hit.anchor);
      evidence.set(hit.row.id,hit.row);
    }
    if(!items.length)return {status:'unavailable',items:[]};
    if(filters.startTime||filters.endTime)usedTime=true;
    check();
    count+=items.length;tokens+=size;
    service.recordToolRead(role,turn,attempt,used,size);
    return result;
  }
  async function read(ob:OBAdapter,name:Name,args:Record<string,unknown>,check:()=>void){
    check();
    if(name==='read_character_letters'){
      const {items}=select(await readRoleLetters(ob,String(args.query),check));
      return {status:items.length?'found':'unavailable',items};
    }
    if(name==='recall_character_memory'){
      const rows=await ob.search(String(args.query),'manual',check);
      check();
      return memories(service.modelRows(role,[...rows,...service.library(role,String(args.query))]));
    }
    const rows=service.modelRows(role,await ob.list(check));
    check();
    const byId=new Map(rows.map(row=>[row.id,row]));
    if(name==='breathe_character_memory'){
      const scores=await service.breathScores(ob,[...byId.keys()],{query:String(args.query)});
      check();
      return memories(scores.results.filter(r=>r.passed_threshold).map(r=>byId.get(r.id)!));
    }
    const graph=await service.conceptNetwork(ob,[...byId.keys()]);
    check();
    const focus=graph.nodes.find(n=>n.label.toLowerCase()===String(args.concept).toLowerCase());
    if(!focus)return {status:'unavailable',items:[]};
    const related=graph.edges.filter(e=>e.source===focus.id||e.target===focus.id).sort((a,b)=>b.weight-a.weight);
    const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
    const candidates=related.flatMap(edge=>{
      const neighbor=nodes.get(edge.source===focus.id?edge.target:edge.source);
      if(!neighbor)return [];
      const shared=neighbor.buckets.filter(id=>focus.buckets.includes(id));
      return shared.length?[{item:{concept:neighbor.label},shared}]:[];
    });
    const {items}=select(candidates.map(c=>c.item));
    // A concept also discloses information from its supporting memories.
    for(const {item,shared} of candidates)if(items.includes(item)){
      for(const id of shared)evidence.set(id,byId.get(id)!);
    }
    return {status:items.length?'found':'unavailable',items};
  }
  async function changeFlag(ob:OBAdapter,previous:Bucket,anchored:boolean|undefined,check:()=>void){
    const rows=await ob.list(check);
    check();
    const row=rows.find(r=>r.id===previous.id);
    if(!row||!isDeepStrictEqual(previous,row)||writer.clearance(role,row)!=='native'||row.pinned||locked(writer,role,row.id))return unavailable;
    if(anchored===undefined&&row.anchor)return {status:'protected'};
    if(row.anchor===anchored)return {status:'unchanged'};
    if(anchored&&rows.filter(r=>!r.archived&&r.anchor).length>=24)return {status:'anchor_limit'};
    let pending=false;
    const dispatch=()=>{
      check();
      if(anchored===undefined)writer.repo.transaction(()=>writer.surface(role,row,false));
      pending=true;
    };
    try{
      if(anchored===undefined){
        writer.stages.invalidateRecord(role,row.id);
        await ob.update(row.id,{dont_surface:1},dispatch);
      }
      else await ob.anchor(row.id,anchored,dispatch);
      check();
      const updated=await ob.get(row.id);
      check();
      if(!updated||updated.archived||writer.clearance(role,updated)!=='native'||
        (anchored===undefined?!updated.hidden:updated.hidden||updated.anchor!==anchored))return unavailable;
      pending=false;
      return {status:anchored===undefined?'forgotten':anchored?'anchored':'released'};
    }finally{
      // The mutation may have committed even when the acknowledgement was lost.
      if(pending)service.invalidate(role);
    }
  }
  async function use(call:ToolCall,signal:AbortSignal,guard:()=>void=()=>{}):Promise<Record<string,unknown>>{
    const check=()=>{signal.throwIfAborted();guard();verify();};
    check();
    const name=call.name as Name;
    if(!available().includes(name))return fail(403,'memory_forbidden');
    const parsed=policy.value.advancedQueries&&name==='recall_character_memory'?
      queryOptions.safeParse(call.arguments):tools[name].safeParse(call.arguments);
    if(!parsed.success)return fail(400,'invalid_tool_arguments');
    if(reads.has(name)&&(count>=policy.value.count||tokens>=policy.value.budget))
      return {status:'unavailable',items:[]};
    const args=parsed.data;
    const previous='ref' in args?references.get(args.ref):undefined;
    if('ref' in args&&!previous)return fail(403,'memory_reference_invalid');
    let value:Record<string,unknown>;
    try{
      if(reads.has(name)){
        value=await writer.manager.run<Record<string,unknown>>(role,attempt,ob=>name==='recall_character_memory'&&policy.value.advancedQueries&&
          Object.keys(args).some(key=>key!=='query')?advanced(ob,args as ReadQuery,check):read(ob,name,args,check));
      }else{
        changed=true;
        // Do not let a retried turn switch from one kind of side effect to another.
        const key='role-action:'+hash(JSON.stringify([role,turn]));
        const signature=key+':'+hash(JSON.stringify([name,{...args,ref:previous?.id}]));
        const allowed=writer.repo.transaction(()=>{
          const claim=writer.db.prepare('INSERT OR IGNORE INTO memory_intents VALUES(?,?,?)').run(role,key,signature);
          if(claim.changes)return true;
          return 'content' in args&&writer.db.prepare('SELECT nonce FROM memory_intents WHERE role_id=? AND fingerprint=?').get(role,key)?.nonce===signature;
        });
        if(!allowed)return unavailable;
        if(name==='write_character_letter'){
          const letter=tools.write_character_letter.parse(args);
          value=await writer.manager.run(role,attempt,ob=>writeRoleLetter(ob,writer,role,turn,letter,check));
        }else if('content' in args){
          const domain=domains.find(d=>d===('domain' in args?args.domain:previous?.domain[0]));
          if(!domain)return unavailable;
          const result=await writer.rememberFromChat(role,turn,message,{title:args.title,content:args.content,domain},check,previous);
          value={status:result.status};
        }else if(previous){
          const anchored=name==='anchor_character_memory'?tools.anchor_character_memory.parse(args).anchored:undefined;
          value=await writer.manager.run(role,attempt,ob=>changeFlag(ob,previous,anchored,check));
        }else return unavailable;
        if(previous&&['updated','forgotten','anchored','released'].includes(String(value.status))){
          if(revision!==service.revision(role))return fail(403,'memory_stale');
          evidence.delete(previous.id);
          revision=service.invalidate(role);
        }
      }
    }catch(error){
      if(error instanceof ServiceError&&error.status===403)throw error;
      value=unavailable;
    }
    check();
    return value;
  }
  const canCorrect=()=>!changed&&!declined&&canWrite&&canRead&&references.size>0;
  // A model may propose only a category for a short first-person statement.
  // The writer supplies the exact original and leaves it for human review.
  const statement=source.text.trim();
  const canSuggest=()=>!changed&&!declined&&!evidence.size&&policy.auto&&policy.value.review&&
    statement.length<=160&&source.text.length<=200&&!notePrivacyBoundary(statement)&&
    /^(?:我(?:最?喜欢|偏爱|习惯|通常|经常|每天|来自)|I (?:like|love|prefer|usually|often|always|am from) )/iu.test(statement)&&
    !/[?？@\r\n]|\d{5}|(?:https?:\/\/|www\.|data:)|(?:改成|不再|以前|曾经|instead|used to|no longer)/iu.test(statement)&&
    writer.mayExtract(role)&&writer.mayAutoWrite(role);
  const suggest=(domain:'preference'|'fact')=>{
    verify();
    if(canSuggest())writer.suggestForReview(role,source,domain,verify);
  };
  return {definitions:offered,available,has,isWrite,verify,track,use,canCorrect,canSuggest,suggest};
}
