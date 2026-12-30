import {z} from 'zod';
import {createHash} from 'node:crypto';
import {DirectFailure} from '../b1/client.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import {forumEffect,turnLocks,type chatTasks,type PageAction} from './role-state.ts';
import {canPrepare,memoryLookups,readKey} from './workflow-reads.ts';
import {forumReads} from './app-tool-policy.ts';
import {verifiedReply} from './app-replies.ts';

type Data=Record<string,unknown>;
type Action=Pick<ToolCall,'name'|'arguments'>;

// A restart must not turn a dependent write into an independent one. Keep
// only the ordered locks and argument digests, never tool input or user text.
// A later authorized decision must still select the exact remaining action.
export function workflowProgress(work:ReturnType<typeof chatTasks>,singlePass=false){
  const {ledger,sent,stamp}=work;
  const markers=[...sent];
  const saved=markers.find(id=>id.startsWith('steps:'));
  // A standalone decision has no next write. Its dispatch may have succeeded
  // even when the page disappeared before returning a receipt.
  const effects=markers.filter(id=>!id.includes(':')||id.startsWith('forum:'));
  const standalone=!saved&&singlePass&&effects.length>0;
  const terminal=(effect:string)=>'verified:single:'+createHash('sha256').update(effect).digest('hex')+':';
  const forumDispatches=new Set<string>();
  const [plan,initial]=saved?.slice(6).split(':')??[];
  let order=plan?.split(',');
  let verified=0;
  while(order&&verified<order.length&&!order[verified].startsWith('music/')&&
    markers.some(id=>id.startsWith('step:'+(verified+1)+':')))verified++;
  if(standalone)verified=effects.filter(effect=>markers.some(id=>id.startsWith(terminal(effect)))).length;
  const complete=!!(standalone&&verified===effects.length||order&&verified===order.length);
  const rejection=(effect:string)=>'rejected:'+createHash('sha256').update(effect).digest('hex')+':';
  const pending=new Map<string,string>();
  const unresolved=standalone?effects.filter(effect=>!markers.some(id=>id.startsWith(terminal(effect)))):
    order?.[verified]&&sent.has(order[verified].split('/')[0])?[order[verified]]:[];
  const stopped=unresolved.map(effect=>markers.find(id=>id.startsWith(rejection(effect)))?.split(':').at(-1));
  const uncertain=stopped.some(reason=>reason!=='declined'&&reason!=='state_changed');
  const reason=uncertain?undefined:stopped[0];
  const lock=({name,arguments:args}:Action)=>turnLocks(name,args.action)[0];
  const key=(call:Action)=>lock(call)+'/'+createHash('sha256').update(readKey(call)).digest('hex');
  const conflict=():never=>{throw new DirectFailure('tool_state_conflict',409);};
  function check(call:Action){
    if(!saved&&!standalone||canPrepare(call)||call.name==='finish_private_reply'||call.name==='search_shared_music'||
      standalone&&sent.has('external')&&call.name.startsWith('sp_ext_')||
      call.name==='use_x_forum'&&forumReads.some(action=>action===call.arguments.action))return;
    if(!saved)conflict();
    const proof=stamp();
    if(!proof||order?.[verified]!==key(call)||sent.has(lock(call))||
      !(verified?sent.has('step:'+verified+':'+proof):initial===proof))conflict();
  }
  return {
    ...work,check,
    recovery:saved||standalone?{verified,complete,uncertain,...reason&&{reason}}:undefined,
    beginWrites(calls:readonly Action[]){
      if(standalone)conflict();
      const steps=calls.map(key);
      if(order){
        if(steps.some((step,i)=>order![verified+i]!==step))conflict();
      }else{
        if(!ledger.claim('steps:'+steps.join(',')+':'+(stamp()??'')))conflict();
        order=steps;
      }
    },
    dispatch(action:PageAction&{toolCallId?:string}){
      check({name:action.toolName,arguments:action.arguments});
      work.dispatch(action);
      const call={name:action.toolName,arguments:action.arguments};
      const effect=call.name==='use_x_forum'?forumEffect(call.arguments):lock(call)??call.name;
      if(action.toolCallId&&sent.has(effect)&&(!order||order[verified]===key(call)))
        pending.set(action.toolCallId,rejection(order?.[verified]??effect)+key(call).split('/')[1]+':');
      if(action.toolName==='use_x_forum'&&sent.has(forumEffect(action.arguments)))
        forumDispatches.add(key({name:action.toolName,arguments:action.arguments}));
    },
    failure(id:string,code:string){
      const prefix=pending.get(id);
      pending.delete(id);
      if(!prefix||code!=='tool_declined'&&code!=='tool_state_conflict')return;
      ledger.claim(prefix+(code==='tool_declined'?'declined':'state_changed'));
    },
    receipt(call:Action,value:Data){
      work.receipt(call.name,value);
      // A pending attachment or temporary player state is not a durable receipt.
      const forum=call.name==='use_x_forum';
      const effect=forum?forumEffect(call.arguments):lock(call)??call.name;
      if(forum&&!forumDispatches.has(key(call)))return;
      if(order?order[verified]!==key(call):!singlePass||!sent.has(effect))return;
      if(lock(call)==='music'||value.status!=='ok'&&value.status!=='saved'||
         !verifiedReply(call.name,call.arguments,value))return;
      // A terminal acknowledgement does not authorize another step. When
      // there is no dated context, retain the bound operation digest instead.
      const proof=stamp()??(!order||verified===order.length-1?
        createHash('sha256').update(readKey(call)).digest('hex'):undefined);
      if(!proof)return;
      const marker=order?'step:'+(verified+1)+':'+proof:terminal(effect)+proof;
      if(ledger.claim(marker)){
        sent.add(marker);
        verified++;
      }
    }
  };
}
type Tool={name:string; validateArguments:(args:unknown)=>boolean};
export type WorkflowHost={
  signal:AbortSignal;
  tools:readonly Tool[];
  available:()=>readonly string[];
  isRead:(name:string)=>boolean;
  run:(call:ToolCall)=>Promise<Data>;
  verified:(call:ToolCall,value:Data)=>boolean;
  remaining:()=>number;
  locks?:(call:ToolCall)=>readonly string[]|undefined;
  canBind?:(source:string,path:string,target:string,parameter:string)=>boolean;
  cached?:(call:ToolCall)=>Data|undefined;
  complete?:(call:ToolCall,value:Data,reserve:number)=>Promise<Data>;
  parallel?:(call:ToolCall)=>boolean;
  runBatch?:(calls:readonly ToolCall[])=>Promise<Data[]>;
  beginWrites?:(calls:readonly ToolCall[])=>void;
  progress?:(verified:number)=>void;
  planned?:(call:ToolCall)=>void;
  denied?:(id:string)=>void;
};
export type WorkflowResult={
  outcome:'success'|'unavailable'|'failed'|'partial';
  results:Map<string,Data>;
  calls:ToolCall[];
};
const scalar=z.union([z.boolean(),z.number(),z.string().max(256)]);
const key=z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/);
const field=z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}(?:\.(?:[A-Za-z][A-Za-z0-9_]{0,47}|[0-9]{1,3})){0,4}$/);
const link=z.strictObject({from:key,path:field});
// Only structural state may drive a condition. Never walk arbitrary rows,
// memory text, calendar details or historical instructions.
const conditionFields=new Set(['status','total','truncated','hasMore','selected.cents','selected.sent',
  'selected.status','selected.editable','data.health','data.care','data.careGoal',
  'steps','waterCups','mealsLogged','messages','minutes','unlocked']);
export const workflowCondition=link.extend({op:z.enum(['eq','ne','lt','lte','gt','gte','exists']),value:scalar.optional()});
const select=z.strictObject({
  by:key,order:z.enum(['min','max','unique']),scope:z.enum(['complete','catalog']).optional(),
  where:z.strictObject({field:key,value:scalar}).optional(),
  exclude:z.strictObject({from:key,field:key}).optional()
});
const step=z.strictObject({
  id:key,name:z.string().min(1).max(64),arguments:z.record(z.string(),z.unknown()),
  when:z.array(workflowCondition).min(1).max(6).optional(),
  bind:z.array(link.extend({parameter:key})).min(1).max(4).optional(),
  select:select.optional()
});
export const workflowSchema=z.strictObject({steps:z.array(step).min(1).max(6)});
type Step=z.infer<typeof step>;
const memoryPage=(step:Step)=>step.name==='recall_character_memory'&&
  step.bind?.some(b=>b.parameter==='snapshotId'&&b.path==='snapshotId')===true;
const invalid=():never=>{throw new DirectFailure('invalid_tool_arguments',400);};
function get(source:unknown,path:string):unknown{
  let value=source;
  for(const part of path.split('.')){
    if(!value||typeof value!=='object'||!Object.hasOwn(value,part))return;
    value=(value as Data)[part];
  }
  return value;
}
export function matches(condition:z.infer<typeof workflowCondition>,results:Map<string,Data>){
  const x=get(results.get(condition.from),condition.path),y=condition.value;
  if(x==null)return false;
  if(condition.op==='exists')return true;
  if(typeof x!==typeof y)return false;
  if(condition.op==='eq')return x===y;
  if(condition.op==='ne')return x!==y;
  if(typeof x!=='number'||typeof y!=='number')return false;
  switch(condition.op){
    case 'gt':return x>y;
    case 'gte':return x>=y;
    case 'lt':return x<y;
    case 'lte':return x<=y;
  }
}
function completeRows(page?:Data):Data[]|undefined{
  if(!page||!Array.isArray(page.rows)||page.nextOffset!=null||page.truncated===true||
    page.total!==page.rows.length||!page.rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row)))return;
  return page.rows;
}
// Only an entire, verified page can support a comparison or an absence claim.
function choose(selection:z.infer<typeof select>,data:Data,results:Map<string,Data>,shoppingOrders:boolean){
  let rows=completeRows(data);
  if(!rows)return;
  const {where,exclude,order,by}=selection;
  if(exclude){
    const prior=completeRows(results.get(exclude.from));
    if(!prior||[...prior,...rows].some(r=>get(r,exclude.field)==null))return;
    const used=new Set(prior.map(r=>get(r,exclude.field)));
    if(shoppingOrders&&exclude.field==='title'){
      // Page order summaries join "title × qty" lines with 、. The 54-unit
      // preview can lose one trailing surrogate. A clipped list cannot prove absence.
      for(const {title} of prior){
        if(typeof title!=='string'||!title.trim()||title.length>=53)return;
        for(const item of title.split(/ × [1-9]\d*(?:、|$)/u))if(item)used.add(item.trim());
      }
    }
    rows=rows.filter(r=>!used.has(get(r,exclude.field)));
  }
  if(where)rows=rows.filter(r=>get(r,where.field)===where.value);
  if(!rows.length)return;
  if(order==='unique')return rows.length===1&&get(rows[0],by)!=null?rows[0]:undefined;
  if(rows.some(r=>!Number.isFinite(get(r,by))))return;
  const sorted=rows.toSorted((a,b)=>(Number(a[by])-Number(b[by]))*(order==='min'?1:-1));
  if(sorted.length>1&&sorted[0][by]===sorted[1][by])return;
  return sorted[0];
}
function prepare(raw:unknown,host:WorkflowHost){
  const parsed=workflowSchema.safeParse(raw);
  if(!parsed.success)return invalid();
  const {steps}=parsed.data,prior=new Map<string,Step>();
  const offered=new Map(host.tools.map(tool=>[tool.name,tool]));
  if(new Set(steps.map(node=>node.id)).size!==steps.length)return invalid();
  if(steps.some(node=>!offered.has(node.name)))return invalid();
  steps.forEach((node,i)=>host.planned?.({name:node.name,arguments:node.arguments,callId:'workflow:'+i}));
  const allowed=new Set(host.available());
  let effects=false;
  for(const [index,node] of steps.entries()){
    const tool=offered.get(node.name)!;
    if(!allowed.has(node.name)){
      // Legacy plans have no turn ledger. A tool absent at preflight is
      // an invalid plan there. Later revocations always remain a 403.
      if(!host.denied)return invalid();
      host.denied('workflow:'+index);
      throw new DirectFailure('app_tool_permission_denied',403);
    }
    if(!host.isRead(node.name)){
      if(node.select||effects&&!host.locks)return invalid();
      effects=true;
    }else if(effects)return invalid();
    if(node.select?.exclude&&!prior.has(node.select.exclude.from))return invalid();
    for(const c of node.when??[])if(!prior.has(c.from)||!conditionFields.has(c.path)||
      (c.op==='exists')!==(c.value===undefined))return invalid();
    const bound=new Set<string>();
    for(const binding of node.bind??[]){
      const from=prior.get(binding.from);
      const k=binding.parameter;
      if(!from||bound.has(k)||Object.hasOwn(node.arguments,k)||
        !host.canBind?.(from.name,binding.path,node.name,k))return invalid();
      bound.add(k);
    }
    if(!bound.size&&!tool.validateArguments(node.arguments))return invalid();
    // Only authorized reads can supply data or decide whether a change is allowed.
    // Preflight the entire write group before any one operation can take effect.
    if(!effects)prior.set(node.id,node);
  }
  return {steps,offered,readCount:prior.size};
}

function resolve(node:Step,index:number,results:Map<string,Data>,offered:Map<string,Tool>):ToolCall|undefined{
  if(node.when&&!node.when.every(c=>matches(c,results)))return;
  const args={...node.arguments};
  for(const {from,path,parameter} of node.bind??[]){
    const value=get(results.get(from),path);
    if(value==null||typeof value==='object')return;
    args[parameter]=value;
  }
  if(!offered.get(node.name)!.validateArguments(args))return invalid();
  return {name:node.name,arguments:args,callId:'workflow:'+index};
}

// No model or storage client enters the executor. The host owns consent, live
// grants, the validated operation and the evidence for each receipt.
export async function executeWorkflow(raw:unknown,host:WorkflowHost):Promise<WorkflowResult>{
  host.signal.throwIfAborted();
  const {steps,offered,readCount}=prepare(raw,host);
  const calls:ToolCall[]=[],results=new Map<string,Data>();
  const accept=(id:string,value:Data)=>{
    results.set(id,value);
    host.progress?.(results.size);
  };
  const finish=(outcome:WorkflowResult['outcome'])=>({outcome,calls,results});
  const check=(call:ToolCall)=>{
    host.signal.throwIfAborted();
    if(!host.available().includes(call.name)){
      host.denied?.(call.callId);
      throw new DirectFailure('app_tool_permission_denied',403);
    }
  };
  const reserve=(count:number)=>{
    if(count>host.remaining())throw new DirectFailure('agent_tool_limit',429);
  };
  const effects=steps.length-readCount;
  const catalogs=new Set(steps.filter(n=>n.select?.scope==='catalog')
    .flatMap(n=>n.select?.exclude?[n.id,n.select.exclude.from]:[n.id]));
  reserve(effects);
  const reads=new Set<string>();
  for(let index=0;index<readCount;){
    const jobs:{node:Step;call:ToolCall;cached?:Data}[]=[];
    const layer=new Set<string>();
    do{
      const node=steps[index];
      if(jobs.length&&[...(node.when??[]),...(node.bind??[]),node.select?.exclude].some(v=>v&&layer.has(v.from)))break;
      const call=resolve(node,index,results,offered);
      if(!call)return finish('unavailable');
      if(jobs.length&&!host.parallel?.(call))break;
      const key=readKey(call);
      // A bound memory snapshot advances on delivery, even with an identical limit.
      const nextPage=memoryPage(node);
      if(!nextPage&&reads.has(key))return invalid();
      reads.add(key);
      check(call);
      jobs.push({node,call,cached:nextPage?undefined:host.cached?.(call)});
      calls.push(call);
      index++;
      layer.add(node.id);
      if(!host.runBatch||!host.parallel?.(call))break;
    }while(index<readCount&&jobs.length<3);
    const pending=jobs.filter(job=>!job.cached).map(job=>job.call);
    reserve(pending.length+effects);
    const fresh=pending.length>1?await host.runBatch!(pending):pending.length?[await host.run(pending[0])]:[];
    host.signal.throwIfAborted();
    if(fresh.length!==pending.length)throw new DirectFailure('invalid_tool_results');
    let pos=0;
    for(const {node,call,cached} of jobs){
      let value=cached??fresh[pos++];
      // Retain earlier pages and the stop reason. No dependent write may run.
      if(memoryLookups.has(call.name)&&value?.status==='unavailable'&&
        ['no_results','already_provided','page_end','memory_count_limit','memory_budget_limit','receipt_limit'].includes(String(value.reason))){
        results.set(node.id,value);
        return finish('unavailable');
      }
      if(value?.status==='unavailable'&&Array.isArray(value.items)&&!value.items.length&&
        !effects&&steps.every(s=>s.name==='recall_character_memory')&&steps.slice(index-1).every(memoryPage)){
        calls.pop();
        return finish('success');
      }
      if(value?.status==='found'&&['memory_count_limit','memory_budget_limit','receipt_limit'].includes(String(value.reason))){
        results.set(node.id,value);
        return finish('unavailable');
      }
      if(!value||!host.verified(call,value))return finish('failed');
      if(call.name==='search_shared_music'&&steps[readCount]?.name==='listen_invite'&&
        (!Array.isArray(value.tracks)||!value.tracks.length))return finish('unavailable');
      if(catalogs.has(node.id)&&host.complete){
        value=await host.complete(call,value,steps.length-index);
        host.signal.throwIfAborted();
        if(!host.verified(call,value))return finish('failed');
      }
      if(node.select){
        const shoppingOrders=node.name==='browse_shopping'&&steps.some(step=>
          step.id===node.select?.exclude?.from&&step.name==='read_shopping_orders');
        const selected=choose(node.select,value,results,shoppingOrders);
        if(!selected)return finish('unavailable');
        accept(node.id,{...value,selected});
      }else accept(node.id,value);
    }
  }
  const changes:ToolCall[]=[];
  const reserved=new Set<string>();
  for(let i=readCount;i<steps.length;i++){
    const call=resolve(steps[i],i,results,offered);
    if(!call)return finish('unavailable');
    check(call);
    if(effects>1){
      const keys=host.locks?.(call);
      if(!keys?.length||keys.some(k=>reserved.has(k)))return invalid();
      for(const key of keys)reserved.add(key);
    }
    changes.push(call);
  }
  reserve(changes.length);
  if(changes.length>1)host.beginWrites?.(changes);
  for(const [i,call] of changes.entries()){
    check(call);
    calls.push(call);
    const value=await host.run(call);
    host.signal.throwIfAborted();
    if(!host.verified(call,value))return finish(i?'partial':'failed');
    accept(steps[readCount+i].id,value);
  }
  return finish('success');
}
