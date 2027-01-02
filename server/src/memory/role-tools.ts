import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail,ServiceError} from '../contracts.ts';
import {abortable} from '../upstream.ts';
import {ContextBuilder,estimateText,memoryRoom} from '../context.ts';
import {currentMemories,exclusionFilter,type SearchTrace} from './automatic.ts';
import {embeddingTimeoutMs} from './cloud.ts';
import {traceTurn,type TurnTrace,type ToolTrace} from './turn-trace.ts';
import {memoryPromptsV1,privateMemoryV1} from '../prompts.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import {domains} from './jobs.ts';
import {automaticMemoryBoundary,declinesMemory,localMemoryOnly,profilePrivacyBoundary,notePrivacyBoundary,scopedObject} from '../policy/privacy.ts';
import {hash,type Bucket,type OBAdapter} from './ob.ts';
import {currentFiles,qualifierMatch} from './vault-index.ts';
import {readRoleLetters,writeRoleLetter} from './role-letters.ts';
import {externalLinks} from './exchange.ts';
import {sharedSpace,spaceLinks,spaceId} from './spaces.ts';
import {locked,materialSource,materials,materialRows} from './materials.ts';
import type {MemoryService,memoryTurn} from './service.ts';
import type {MidtermInput,MidtermRead} from './midterm.ts';
import {advancedHits,quotedTopic,documentRequest,queryOptions,spaceOptions,type ReadQuery,type Snapshot} from './query.ts';

export {privateDocumentRows} from './query.ts';

type MemoryRead=Pick<ToolCall,'name'|'arguments'>;
interface PreloadCache {
  get(read:MemoryRead):unknown;
  defer(read:MemoryRead):void;
  remember(read:MemoryRead,value:Record<string,unknown>):void;
}

const query=z.string().trim().min(1).max(256);
const ref=z.uuid();
const note={title:z.string().trim().min(1).max(20),content:z.string().trim().min(1).max(4000)};
import {isProposal,mayPropose,proposals,propose} from './proposals.ts';
import {sourceAllowed} from './lookup-policy.ts';
const spaceTools={
  ...proposals,
  get_memory_by_title:z.strictObject({title:z.string().trim().min(1).max(512),chunk_index:z.int().nonnegative().optional(),
    chunk_range:z.string().max(11).optional(),query:query.optional(),limit:z.int().min(1).max(10).optional()}),
  query_memory_links:z.strictObject({source_title:z.string().trim().min(1).max(512).optional(),
    target_title:z.string().trim().min(1).max(512).optional(),link_type:z.string().trim().min(1).max(100).optional(),
    limit:z.int().min(1).max(10).optional()}).refine(v=>!!(v.source_title||v.target_title)),
  recall_character_memory:z.strictObject({query}),
  remember_character_memory:z.strictObject({...note,domain:z.enum(domains)}),
  update_character_memory:z.strictObject({ref,...note})
};
const tools={
  ...spaceTools,
  breathe_character_memory:z.strictObject({query}),
  explore_memory_network:z.strictObject({concept:query}),
  read_character_letters:z.strictObject({query:z.string().max(256)}),
  anchor_character_memory:z.strictObject({ref,anchored:z.boolean()}),
  forget_character_memory:z.strictObject({ref}),
  write_character_letter:z.strictObject({title:z.string().trim().min(1).max(120),content:note.content})
};
type Name=keyof typeof tools;
const names=Object.keys(tools) as Name[];
const reads=new Set<Name>(['get_memory_by_title','query_memory_links','recall_character_memory','breathe_character_memory','explore_memory_network','read_character_letters']);
const creates=new Set<Name>(['remember_character_memory','write_character_letter']);
const define=(name:Name,advanced=false,account=false)=>{
  const extended=advanced&&name==='recall_character_memory';
  const schema=extended?(account?spaceOptions:queryOptions):tools[name];
  const {$schema,...inputSchema}=z.toJSONSchema(schema,{io:'input'});
  return {name,description:extended?privateMemoryV1.advancedRecall+(account?privateMemoryV1.spaceSearch:''):privateMemoryV1[name],
    inputSchema,validateArguments:(args:unknown)=>schema.safeParse(args).success};
};
const accountTools=(Object.keys(spaceTools) as (keyof typeof spaceTools)[]).map(name=>define(name,false,true));
let standaloneTools:ReturnType<typeof define>[]|undefined;
const advancedDefinition=define('recall_character_memory',true);
const accountDefinition=define('recall_character_memory',true,true);
const unavailable={status:'unavailable'} as const;
type Context=Parameters<typeof memoryRoom>[0];
type Projection={room:number;render:(items:object[])=>string};
// Full-message recall already ran. Use only a specific topic supplied by the
// user for a narrower lookup. Never scan the mailbox on an ordinary turn.
function standaloneReads(text:string){
  const plan:{name:Name;args:Record<string,string>}[]=[];
  if(notePrivacyBoundary(text)||automaticMemoryBoundary(text))return plan;
  const topic=quotedTopic(text);
  const letters=/(?:读|讀|看|查|翻|找|回顾|收到|收件|念).{0,18}(?:明信片|信件|来信|來信|封信|的信(?!息|用|号|心|任)|信箱|信匣)|(?:读|讀|收|念)信(?!息|用|号)|(?:明信片|信件|封信|来信|來信|信箱).{0,12}(?:内容|说了|写了|哪一句|读|看|查|吗|呢)|\b(?:read|find|check|show|search|look up|what|which|see|open)\b.{0,48}\b(?:letters?|postcards?|mailbox|inbox)\b/iu.test(text);

  if(letters){
    const recent=/最近|最新|recent|latest/iu.test(text);
    plan.push({name:'read_character_letters',args:{query:recent?'':topic??''}});
  }
  if(documentRequest(text))return plan;
  if(topic&&/概念网络|记忆网络|关联概念|\b(?:concept|memory) network\b/iu.test(text))
    plan.push({name:'explore_memory_network',args:{concept:topic}});
  else if(/记忆呼吸|呼吸检索|\bbreathe\b.{0,20}\bmemor/iu.test(text)&&(topic||text.length<=256))
    plan.push({name:'breathe_character_memory',args:{query:topic||text}});
  else if(topic&&/记得|记忆|記憶|回忆|回憶|上次|以前|\b(?:remember|recall|memory|memories)\b/iu.test(text))
    plan.push({name:'recall_character_memory',args:{query:topic}});
  return plan;
}

// The authenticated chat and owner panel use the same turn-bound capability.
export function openMemoryTools(service:MemoryService,owner:string,binding:z.infer<typeof memoryTurn>,turn:string,attempt:string,allowLookup=true,panel=false){
  const writer=service.writer,role=service.current(owner,binding),message=binding.message;
  const space=sharedSpace(writer,role);
  const source=writer.source(role,message);
  if(!source||source.author!=='user')return;
  const policy=writer.permissions(role);
  const accountTurn=writer.account&&!panel;
  const privateTurn=accountTurn&&(profilePrivacyBoundary(source.text)||declinesMemory({current:{text:source.text},history:[]}));
  const canRead=allowLookup&&!privateTurn&&policy.read&&policy.value.retrieve;
  const localOnly=accountTurn&&localMemoryOnly(source.text);
  const localTools=localOnly||accountTurn&&'vectorPolicy' in policy.value&&policy.value.vectorPolicy==='off';
  const allowedTopic=accountTurn?exclusionFilter(source.text):()=>true;
  const object=accountTurn&&scopedObject(source.text);
  const automatic=accountTurn&&allowLookup&&policy.read&&policy.value.retrieve&&(canRead||!!object)&&
    'automaticRecall' in policy.value&&policy.value.automaticRecall===true&&sourceAllowed(writer,role,message,true,object?'scoped-read':undefined);
  const canWrite=policy.auto&&policy.value.write&&!policy.value.review;
  const declined=automaticMemoryBoundary(source.text);
  const proposeHere=writer.account&&canRead&&!declined&&policy.auto&&policy.value.write&&sourceAllowed(writer,role,message);
  const definitions=writer.account?accountTools:(standaloneTools??=names.map(name=>define(name)));
  const offered=definitions.filter(({name})=>{
    if(isProposal(name))return proposeHere&&mayPropose(writer,role,name);
    if(name==='get_memory_by_title'||name==='query_memory_links')return writer.account&&canRead&&
      !!policy.value.advancedQueries&&(name!=='query_memory_links'||policy.value.structure!==false);
    return reads.has(name)?canRead:canWrite&&(canRead||creates.has(name))&&(!declined||name==='forget_character_memory');
  }).map(tool=>
      policy.value.advancedQueries&&tool.name==='recall_character_memory'?(writer.account?accountDefinition:advancedDefinition):tool);
  if(!offered.length&&!automatic)return;
  let revision=service.revision(role);
  const evidence=new Map<string,Bucket>(),references=new Map<string,Bucket>();
  const entityRefs=new Map<string,Bucket>();
  const entityRef=(row:Bucket)=>proposeHere&&row.material?.space&&row.material.origin!=='document'&&!locked(writer,role,row.id)?randomUUID():undefined;
  let tokens=0,count=0,changed=false;
  let midterm:MidtermRead|undefined;
  let clock:MidtermInput|undefined,usedTime=false;
  type Edge=ReturnType<typeof spaceLinks>[number];
  const relations:Edge[]=[];
  const currentEdges=(pool:Bucket[])=>[...spaceLinks(writer,spaceId(writer,role)),...externalLinks(writer,role,pool)];
  const snapshots=new Map<string,Snapshot>();
  const delivered=new Set<string>();
  let pending:{rows:Bucket[];cost:number;trace?:TurnTrace;tools?:ToolTrace}|undefined;
  let verifySearch:(()=>void)|undefined;
  let defer=false;
  function receipt(rows:Bucket[],cost:number){
    if(panel||!rows.length)return;
    if(!defer)return service.recordToolRead(role,turn,attempt,message,rows,cost);
    pending??={rows:[],cost:0};
    pending.rows.push(...rows);
    pending.cost+=cost;
  }
  function toolTiming(start:number,limited=false){
    if(!defer)return;
    pending??={rows:[],cost:0};
    const stats=pending.tools??={toolCalls:0,toolElapsedMs:0,toolLimited:0};
    stats.toolCalls++;
    stats.toolElapsedMs+=Math.round(performance.now()-start);
    if(limited)stats.toolLimited++;
  }
  function sent(){
    if(!pending)return;
    verify();
    service.recordToolRead(role,turn,attempt,message,pending.rows,pending.cost,pending.trace,pending.tools);
    pending=undefined;
  }
  // Only an exact readback of this turn's own write may replace its old file
  // digest. Source permissions and every other piece of evidence stay live.
  let readback:Bucket|undefined;
  const verify=()=>{
    const current=writer.source(role,message);
    if(service.current(owner,binding)!==role||!current||current.revision!==source.revision||current.text!==source.text||
       current.author!=='user'||!writer.db.prepare('SELECT 1 FROM messages WHERE role_id=? AND id=? AND turn_id=?').get(role,message,turn))
      return fail(403,'memory_source_invalid');
    if(space!==sharedSpace(writer,role)||revision!==service.revision(role)||!isDeepStrictEqual(policy,writer.permissions(role))||
      !currentFiles(evidence.values(),readback)||service.modelRows(role,[...evidence.values()]).length!==evidence.size)return fail(403,'memory_stale');
    if(relations.length){
      const live=currentEdges([...evidence.values()]);
      if(relations.some(r=>!live.some(e=>e.source===r.source&&e.target===r.target&&e.type===r.type&&
        e.weight===r.weight&&e.description===r.description)))return fail(403,'memory_stale');
    }
    if(defer&&currentMemories(writer,role,[...evidence.values()]).length!==evidence.size)return fail(403,'memory_stale');
    verifySearch?.();
    midterm?.verify();
    if(usedTime&&clock?.timeAllowed?.()===false)return fail(403,'memory_stale');
  };
  let preloadDeadline:AbortSignal|undefined;
  const track=(rows:Bucket[],cost:number,refs:ReadonlyMap<string,string>,prior?:MidtermRead,input?:MidtermInput,deadline?:AbortSignal)=>{
    preloadDeadline=deadline;
    clock=input;
    if(prior){midterm=prior;tokens+=prior.tokens;count+=prior.texts.length;}
    for(const row of rows){
      if(!evidence.has(row.id))evidence.set(row.id,row);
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
  function select<T extends object>(rows:T[],projection?:Projection){
    const items:T[]=[];
    let reason:string|undefined;
    let cost=0;
    for(const item of rows){
      if(count+items.length>=policy.value.count){reason='memory_count_limit';break;}
      const next=[...items,item];
      const size=projection?estimateText(projection.render(next)):cost+estimateText(JSON.stringify(item));
      if(tokens+size>policy.value.budget||projection&&size>projection.room){reason='memory_budget_limit';continue;}
      if(Buffer.byteLength(JSON.stringify(next))>3400){reason='receipt_limit';continue;}
      items.push(item);cost=size;
    }
    count+=items.length;tokens+=cost;
    return {items,cost,reason};
  }
  function memories(rows:Bucket[],projection?:Projection){
    if(accountTurn)rows=rows.filter(allowedTopic);
    if(defer)rows=currentMemories(writer,role,rows);
    const matched=rows.length>0;
    if(midterm)rows=rows.filter(row=>!midterm?.texts.includes(row.content));
    if(writer.account||policy.value.advancedQueries||projection)rows=rows.filter(row=>!delivered.has(row.content));
    const editable=canWrite?writer.editableCandidates(role,rows):undefined;
    const candidates=rows.map(row=>({
      ...proposeHere&&{entity_ref:entityRef(row)},
      ...(editable?.has(row)&&{ref:randomUUID()}),
      ...(row.material&&{source:materialSource(row)}),
      title:row.title,content:row.content,...!writer.account&&{anchored:row.anchor}
    }));
    const {items,cost,reason}=select(candidates,projection);
    const used=items.map(item=>{
      const row=rows[candidates.indexOf(item)];
      if(item.entity_ref)entityRefs.set(item.entity_ref,row);
      if(item.ref)references.set(item.ref,row);
      if(!evidence.has(row.id))evidence.set(row.id,row);
      delivered.add(row.content);
      return row;
    });
    receipt(used,cost);
    return {status:items.length?'found':'unavailable',items,...writer.account&&
      (reason?{reason}:!rows.length?{reason:matched?'already_provided':'no_results'}:{hasMore:false})};
  }
  async function advanced(ob:OBAdapter|undefined,args:ReadQuery,check:()=>void,target?:string){
    check();
    const snapshotId=args.snapshotId??randomUUID();
    const previous=snapshots.get(snapshotId);
    if(args.snapshotId&&!previous)return fail(403,'memory_reference_invalid');
    const filters=previous?.filters??args;
    const raw=ob?await ob.list(check):[];
    check();
    const scopedHits=()=>{
      let found=advancedHits(service,role,raw,filters,clock);
      if(accountTurn)found=found.filter(h=>allowedTopic(h.row)&&(!h.anchor||allowedTopic(h.anchor)));
      if(target)found=found.filter(h=>h.row.title===target);
      if(!defer)return found;
      const eligible=new Set(currentMemories(writer,role,found.flatMap(h=>h.anchor?[h.row,h.anchor]:[h.row])));
      return found.filter(h=>eligible.has(h.row)&&(!h.anchor||eligible.has(h.anchor)));
    };
    let hits=scopedHits();
    if(!ob&&!previous&&filters.query&&filters.query!=='*'){
      const verifyScope=()=>{
        check();
        const current=scopedHits();
        if(!isDeepStrictEqual(current.map(h=>h.digest),hits.map(h=>h.digest)))fail(409,'memory_stale');
      };
      const ranked=await service.searchSpace(role,filters.query,verifyScope,'manual',hits.map(h=>h.row),filters.threshold,{localOnly:localTools});
      const order=new Map(ranked.map((r,i)=>[r.id,i]));
      hits=hits.filter(h=>order.has(h.row.id)).sort((a,b)=>order.get(a.row.id)!-order.get(b.row.id)!);
    }
    if(previous){
      const order=new Map([...previous.allowed.keys()].map((id,i)=>[id,i]));
      hits.sort((a,b)=>(order.get(a.row.id)??Infinity)-(order.get(b.row.id)??Infinity));
    }
    if(!previous)snapshots.set(snapshotId,{filters,allowed:new Map(hits.map(h=>[h.row.id,h.digest]))});
    const items:typeof hits[number]['item'][]=[];
    const used:Bucket[]=[];
    const result={status:'found',snapshotId,items};
    let size=0;
    let reason:string|undefined,hasMore=false;
    for(const hit of hits){
      if(previous&&previous.allowed.get(hit.row.id)!==hit.digest||delivered.has(hit.row.content)||
        midterm?.texts.includes(hit.row.content))continue;
      if(count+items.length>=policy.value.count){reason='memory_count_limit';break;}
      if(items.length>=(args.limit??filters.limit??10)){hasMore=true;break;}
      const item={...hit.item,...proposeHere&&{entity_ref:entityRef(hit.row)}};
      const bytes=estimateText(JSON.stringify({...result,items:[...items,item]}));
      if(bytes>3400||bytes+tokens>policy.value.budget){
        reason=bytes>3400?'receipt_limit':'memory_budget_limit';
        continue;
      }
      if(item.entity_ref)entityRefs.set(item.entity_ref,hit.row);
      items.push(item);
      size=bytes;
      used.push(hit.row);
      delivered.add(hit.row.content);
      if(writer.account&&hit.edge)relations.push(hit.edge);
      if(hit.anchor&&!evidence.has(hit.anchor.id))evidence.set(hit.anchor.id,hit.anchor);
      if(!evidence.has(hit.row.id))evidence.set(hit.row.id,hit.row);
    }
    if(!items.length)return {status:'unavailable',items:[],...writer.account&&{
      reason:reason??(previous?'page_end':hits.length?'already_provided':'no_results')
    }};
    if(filters.startTime||filters.endTime)usedTime=true;
    check();
    count+=items.length;tokens+=size;
    receipt(used,size);
    return writer.account?{...result,...reason?{reason}:{hasMore}}:result;
  }
  async function read(ob:OBAdapter|undefined,name:Name,args:Record<string,unknown>,check:()=>void,projection?:Projection){
    check();
    if(!ob){
      if(name==='get_memory_by_title'||name==='query_memory_links'){
        const request=name==='get_memory_by_title'?{title:args.title,chunkIndex:args.chunk_index,chunkRange:args.chunk_range,
          query:args.query,limit:args.limit}:{title:args.source_title??args.target_title,direction:args.source_title?'out':'in',
          linkType:args.link_type,limit:args.limit};
        const parsed=spaceOptions.safeParse(request);
        if(!parsed.success)return fail(400,'invalid_tool_arguments');
        return advanced(undefined,parsed.data,check,args.source_title&&args.target_title?String(args.target_title):undefined);
      }
      if(name!=='recall_character_memory')return fail(403,'memory_forbidden');
      const query=String(args.query??'');
      const rows=await service.searchSpace(role,query,check,'manual',undefined,undefined,{localOnly:localTools});
      return memories(rows,projection);
    }
    if(name==='read_character_letters'){
      const {items}=select(await readRoleLetters(ob,String(args.query),check),projection);
      return {status:items.length?'found':'unavailable',items};
    }
    // Quoting a shorter topic must not drop a date or label from the question.
    const qualifies=projection&&qualifierMatch(statement);
    const matching=(rows:Bucket[])=>qualifies?rows.filter(row=>qualifies(row)):rows;
    if(name==='recall_character_memory'){
      const rows=projection&&writer.manager.indexed?
        (await ob.indexed(check)).index.search(String(args.query),false):await ob.search(String(args.query),'manual',check);
      check();
      return memories(matching(service.modelRows(role,[...rows,...service.library(role,String(args.query))])),projection);
    }
    const rows=matching(service.modelRows(role,await ob.list(check)));
    check();
    const byId=new Map(rows.map(row=>[row.id,row]));
    if(name==='breathe_character_memory'){
      const scores=await service.breathScores(ob,[...byId.keys()],{query:String(args.query)});
      check();
      return memories(scores.results.filter(r=>r.passed_threshold).map(r=>byId.get(r.id)!),projection);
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
    const {items}=select(candidates.map(c=>c.item),projection);
    // A concept also discloses information from its supporting memories.
    for(const {item,shared} of candidates)if(items.includes(item)){
      for(const id of shared)if(!evidence.has(id))evidence.set(id,byId.get(id)!);
    }
    return {status:items.length?'found':'unavailable',items};
  }
  async function recallAccount(context:Context,signal:AbortSignal,guard:()=>void){
    if(!automatic)return;
    defer=true;
    const start=performance.now();
    const mode='vectorPolicy' in policy.value&&policy.value.vectorPolicy||'smart';
    // Every account entry has a source. Even an empty entry must fit the
    // instruction and source warning before a vector query can be justified.
    const room=Math.min(memoryRoom(context),policy.value.budget-tokens);
    const header=Buffer.byteLength(memoryPromptsV1.recall+'\n'+memoryPromptsV1.materials);
    if(count>=policy.value.count||room<=header){
      const reason=count>=policy.value.count?'count':'budget';
      context.selection={...context.selection,memory:reason};
      pending={rows:[],cost:0,trace:traceTurn(mode,reason,performance.now()-start)};
      return;
    }
    let result:SearchTrace|undefined;
    // A stalled search must still release the turn. Allow the transport to
    // report its own timeout and rank local evidence before that watchdog.
    const stop=AbortSignal.any([signal,AbortSignal.timeout(embeddingTimeoutMs+1800)]);
    const check=()=>{stop.throwIfAborted();guard();verify()};
    const omitted=new Map<string,'count'|'present'|'budget'|'duplicate'>();
    let rows:Bucket[]=[];
    let reason='no_match';
    try{
      rows=await abortable(service.searchSpace(role,statement,check,'automatic',undefined,undefined,
        {signal:stop,localOnly,trace:value=>{result=value}}),stop);
      verifySearch=result?.verify;
      check();
    }catch(error){
      signal.throwIfAborted();
      guard();verify();
      if(error instanceof ServiceError&&error.status===403)throw error;
      rows=[];
      result=undefined;verifySearch=undefined;
      reason=stop.aborted?'timeout':'unavailable';
    }
    const candidates=rows.map(row=>({...row,source:{origin:row.material!.origin,title:row.title,version:row.material!.version}}));
    const {selected,tokens:cost}=new ContextBuilder().addCharacterMemories(context,candidates,
      policy.value.budget-tokens,policy.value.count-count,memoryPromptsV1.recall,omitted);
    const used=rows.filter(r=>selected.some(s=>s.id===r.id));
    track(used,cost,new Map(),undefined,clock);
    reason=used.length?'included':omitted.values().next().value??reason;
    context.selection={...context.selection,memory:reason};
    // Only the transport can commit a receipt. A final local workflow can
    // consume a tool result without ever sending another model request.
    pending={rows:used,cost,trace:traceTurn(mode,reason,performance.now()-start,result,used,[...omitted.values()])};
  }
  async function preload(context:Context,signal:AbortSignal,guard:()=>void=()=>{},cache?:PreloadCache){
    const loaded:string[]=[];
    if(writer.account||!canRead)return loaded;
    const check=()=>{signal.throwIfAborted();guard();verify()};
    const active=preloadDeadline?AbortSignal.any([signal,preloadDeadline]):signal;
    const permitted=()=>{active.throwIfAborted();check()};
    for(const {name,args} of standaloneReads(statement)){
      if(active.aborted){check();break}
      if(!reads.has(name)||!has(name)||!tools[name].safeParse(args).success)continue;
      const render=(items:object[])=>memoryPromptsV1.recall+'\n'+JSON.stringify({tool:name,items});
      const room=Math.min(memoryRoom(context),policy.value.budget-tokens);
      check();
      const request={name,arguments:args};
      if(cache?.get(request))continue;
      if(count>=policy.value.count||room<=estimateText(render([]))){
        cache?.defer(request);
        continue;
      }
      // Optional reads share the same local executor, evidence checks, item
      // limit and memory budget as the recall already in this request.
      const result=await abortable(writer.run(role,attempt,ob=>read(ob,name,args,permitted,{room,render})),active)
        .catch(error=>{
          if(error instanceof ServiceError&&error.status===403)throw error;
          return undefined;
        });
      check();
      if(result)cache?.remember(request,result);
      if(!result?.items.length)continue;
      const content=render(result.items);
      context.messages.splice(-(context.currentCount??1),0,{role:'user',content});
      context.tokens.memory+=estimateText(content);
      context.selection={...context.selection,memory:'included'};
      loaded.push(name);
    }
    return loaded;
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
      const updated=await ob.get(row.id);
      const expected=anchored===undefined?{...row,hidden:true}:{...row,anchor:anchored};
      if(!updated||!isDeepStrictEqual(updated,expected))return unavailable;
      readback=updated;
      check();
      if(writer.clearance(role,updated)!=='native')return unavailable;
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
      (writer.account?spaceOptions:queryOptions).safeParse(call.arguments):tools[name].safeParse(call.arguments);
    if(!parsed.success)return fail(400,'invalid_tool_arguments');
    const start=performance.now();
    if(reads.has(name)&&(count>=policy.value.count||tokens>=policy.value.budget)){
      toolTiming(start,true);
      return {status:'unavailable',items:[],...writer.account&&{
        reason:count>=policy.value.count?'memory_count_limit':'memory_budget_limit'
      }};
    }
    const args=parsed.data;
    const previous='ref' in args?references.get(args.ref):undefined;
    if('ref' in args&&!previous)return fail(403,'memory_reference_invalid');
    let value:Record<string,unknown>;
    try{
      if(reads.has(name)){
        value=await writer.run<Record<string,unknown>>(role,attempt,ob=>name==='recall_character_memory'&&policy.value.advancedQueries&&
          Object.keys(args).some(key=>key!=='query')?advanced(ob,args as ReadQuery,check):read(ob,name,args,check));
      }else{
        changed=true;
        // Do not let a retried turn switch from one kind of side effect to another.
        const turnDigest=hash(JSON.stringify([role,turn]));
        const oldKey=(panel?'panel-action:':'role-action:')+turnDigest;
        if(writer.account&&writer.db.prepare(`SELECT 1 FROM memory_intents WHERE role_id=? AND fingerprint IN (?,?)
          UNION ALL SELECT 1 FROM memory_jobs WHERE role_id=? AND id=?`).get(role,oldKey,'chat-'+turnDigest,role,'chat-'+turnDigest))
          return {...unavailable,reason:'historical_turn'};
        const key=writer.account?'space-'+oldKey:oldKey;
        const signature=key+':'+hash(JSON.stringify([name,{...args,ref:previous?.id}]));
        const claimAction=()=>{
          const claim=writer.db.prepare('INSERT OR IGNORE INTO memory_intents VALUES(?,?,?)').run(role,key,signature);
          if(claim.changes)return true;
          return 'content' in args&&writer.db.prepare('SELECT nonce FROM memory_intents WHERE role_id=? AND fingerprint=?').get(role,key)?.nonce===signature;
        };
        if(isProposal(name)){
          check();
          value=writer.repo.transaction(()=>claimAction()?propose(service,role,message,name,args,entityRefs):unavailable);
        }else if(!writer.repo.transaction(claimAction))return unavailable;
        else if(name==='write_character_letter'){
          const letter=tools.write_character_letter.parse(args);
          value=await writer.run(role,attempt,async ob=>{
            return ob?writeRoleLetter(ob,writer,role,turn,letter,check):unavailable;
          });
        }else if('content' in args){
          const domain=domains.find(d=>d===('domain' in args?args.domain:previous?.domain[0]));
          if(!domain)return unavailable;
          const result=await writer.rememberFromChat(role,turn,message,{title:args.title,content:args.content,domain},check,previous,
            row=>{readback=row});
          value={status:result.status,...result.reason&&{reason:result.reason}};
        }else if(previous){
          const anchored=name==='anchor_character_memory'?tools.anchor_character_memory.parse(args).anchored:undefined;
          value=await writer.run(role,attempt,async ob=>{
            return ob?changeFlag(ob,previous,anchored,check):unavailable;
          });
        }else return unavailable;
        if(previous&&['updated','forgotten','anchored','released'].includes(String(value.status))){
          if(revision!==service.revision(role))return fail(403,'memory_stale');
          evidence.delete(previous.id);
          revision=service.invalidate(role);
        }
      }
    }catch(error){
      if(error instanceof ServiceError&&(error.status===403||panel||isProposal(name)))throw error;
      value=unavailable;
    }finally{readback=undefined}
    if(reads.has(name))toolTiming(start);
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
  const usage=()=>({count,spent:tokens,limit:policy.value.count,budget:policy.value.budget});
  return {definitions:offered,available,has,isWrite,verify,track,preload,use,canCorrect,canSuggest,suggest,usage,
    automatic,recallAccount,sent,readRevoked:()=>{
      const current=writer.permissions(role);
      return canRead&&(!current.read||!current.value.retrieve);
    }};
}
