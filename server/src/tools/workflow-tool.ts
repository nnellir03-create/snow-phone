import {z} from 'zod';
import type {Tool,ToolCall} from './contracts.ts';
import {DirectFailure} from '../direct-failure.ts';
import {verifiedReply,renderReadResult,receiptReply} from './app-replies.ts';
import {executeWorkflow,workflowSchema} from './private-workflow.ts';
import {normalizeListenInvite} from './music-chat-tools.ts';
import {isWorkflowRead,memoryLookups,TurnReads,pagedReads} from './workflow-reads.ts';
import {workflowPromptsV1 as prompt} from './workflow-prompts.ts';

type Data=Record<string,unknown>;
export type WorkflowSummary={planned:number;cachedReads:number;verified?:number;outcome:'success'|'failed'|'partial'|'unavailable'|'interrupted'};
export type WorkflowContext={
  turn?:{
    request(call:ToolCall):void;
    denied(id:string):void;
    receipt(call:ToolCall,value:Data,cached?:boolean):void;
  };
  adaptive?:boolean;
  memoryDialogue?:boolean;
  historySearch?:{tool:Tool;finish:()=>Tool};
  requireGiftReply?:boolean;
  report?:(summary:WorkflowSummary)=>void;
  beginWrites?:(calls:readonly ToolCall[])=>void;
  reads:readonly Tool[];cache:TurnReads;
  budget:{remainingTools():number;canReadAhead():boolean;diagnostics():{modelLimit:number}};
  locks:(name:string,action?:unknown)=>string[];
};
export const workflowName='run_private_workflow';
const reply=z.string().trim().min(1).max(16000).optional();
const schema=workflowSchema.extend({replyAfterSuccess:reply,replyIfUnavailable:reply,replyIfFailed:reply});
// Bind opaque turn-local references only to a compatible operation in the same app.
// Neither arbitrary text nor third-party responses can become operation parameters.
const referenceLinks:Record<string,readonly string[]>={
  browse_shopping:['send_shopping_gift'],read_shopping_orders:['expedite_shopping_gift'],
  browse_takeout:['send_takeout_gift'],read_takeout_orders:['respond_takeout_proxy'],
  search_signed_notes:['edit_signed_note','set_signed_note_star']
};
const musicSearch='search_shared_music';
const recall='recall_character_memory';
const lookupStep=(name:string)=>isWorkflowRead(name)||name===musicSearch;
const linkAllowed=(source:string,path:string,target:string,parameter:string)=>
  source===recall?target===recall&&path==='snapshotId'&&parameter==='snapshotId':
  source===musicSearch?target==='listen_invite'&&(parameter==='title'||parameter==='artist')&&path==='selected.'+parameter:
    parameter==='ref'&&path==='selected.ref'&&referenceLinks[source]?.includes(target)===true;

type Shape={type?:string;enum?:unknown[];properties?:Record<string,Shape>;required?:string[];anyOf?:Shape[];oneOf?:Shape[]};
const supportsMemoryPages=(reads:readonly Tool[])=>reads.some(t=>t.name===recall&&(t.inputSchema as Shape).properties?.snapshotId);
function signature(schema:Shape):string{
  const branches=schema.anyOf??schema.oneOf;
  if(branches)return branches.map(signature).join(' or ');
  return Object.entries(schema.properties??{}).map(([k,v])=>
    k+(schema.required?.includes(k)?'':'?')+'='+(v.enum?.join('|')??v.type??'value')).join(',');
}
function eligible(tool:Tool){
  return tool.name!=='finish_private_reply'&&!tool.name.startsWith('sp_ext_');
}
// Only the static wire format is shared. Each turn projects its own grants.
function buildWorkflowTemplate(){
  const inputSchema=z.toJSONSchema(schema,{target:'draft-7'}) as Record<string,unknown>;
  delete inputSchema.$schema;
  const fields=inputSchema.properties as Record<string,Data>;
  const step=(fields.steps.items as Data).properties as Record<string,Data>;
  fields.steps.description=prompt.plan;
  // Keep the portable wire schema compact. Per-operation validation stays on
  // the host, where it also covers the final arguments after reference binding.
  step.arguments={type:'object',description:prompt.args};
  fields.replyAfterSuccess.description=prompt.success;
  fields.replyIfUnavailable.description=prompt.unavailable;
  fields.replyIfFailed.description=prompt.failed;
  return {inputSchema,step};
}
const workflowTemplate=buildWorkflowTemplate();

export function workflowTool(reads:readonly Tool[],actions:readonly Tool[]):Tool|undefined{
  const allowed=actions.filter(eligible);
  if(!reads.length&&allowed.length<2)return;
  const names=[...new Set([...reads,...allowed].map(t=>t.name))];
  const links=reads.flatMap(t=>(referenceLinks[t.name]??[]).filter(n=>names.includes(n)).map(n=>t.name+'.selected.ref -> '+n+'.ref'));
  if(names.includes(musicSearch)&&names.includes('listen_invite'))links.push(prompt.track);
  if(supportsMemoryPages(reads))links.push(prompt.memoryPage);
  const lookup=reads.map(t=>t.name+'('+signature(t.inputSchema)+')'+
    (prompt.fields[t.name]?' -> '+prompt.fields[t.name]:'')).join('. ');
  const {inputSchema,step}=structuredClone(workflowTemplate);
  step.name.enum=names;
  if(reads.some(t=>pagedReads.has(t.name))||names.includes(musicSearch))step.select.description=prompt.select;
  else delete step.select;
  if(reads.length||names.includes(musicSearch))step.when.description=prompt.when;
  else delete step.when;
  if(links.length)step.bind.description=prompt.bind+' '+links.join(', ');
  else delete step.bind;
  return {name:workflowName,inputSchema,description:lookup?[prompt.description,prompt.lookup,lookup].join(' '):prompt.description,
    validateArguments:args=>schema.safeParse(args).success};
}

const parallelReads=new Set(['browse_shopping','read_shopping_orders','browse_takeout','read_takeout_orders',
  'get_garden_status','get_garden_tasks','get_calendar_events','get_upcoming_events']);

function validRead(name:string,value:Data){
  if(name==='get_local_time')return typeof value.localDate==='string';
  return value.status===undefined||['ok','found','recorded','live','empty'].includes(String(value.status));
}

export async function runWorkflowTool(args:Data,context:WorkflowContext,tools:readonly Tool[],
  available:()=>readonly string[],dispatch:(calls:readonly ToolCall[])=>Promise<Data[]>,signal:AbortSignal,current:string){
  const plan=normalizeListenInvite(schema.parse(args),tools);
  const {cache,budget}=context;
  const summary:WorkflowSummary={planned:plan.steps.length,cachedReads:0,verified:0,outcome:'interrupted'};
  context.report?.(summary);
  // External search is opt-in. It can never be used as a prefetch or have a
  // query generated from another tool's results. Only the approved invitation
  // accepts a selected public title and artist.
  if(plan.steps.some(n=>n.name===musicSearch)&&(
    plan.steps[0].name!==musicSearch||plan.steps.length>2||
    plan.steps[1]&&plan.steps[1].name!=='listen_invite'))
    throw new DirectFailure('invalid_tool_arguments',400);
  const candidates=tools.filter(eligible).map(tool=>({
    name:tool.name,validateArguments:(input:unknown)=>!!input&&typeof input==='object'&&
      !Object.hasOwn(input,'replyAfterSuccess')&&!Object.hasOwn(input,'replyWithCard')&&tool.validateArguments(input)
  }));
  const runBatch=async(calls:readonly ToolCall[])=>{
    const values=await dispatch(calls);
    for(const [index,call] of calls.entries()){
      const value=values[index];
      if(call.name===musicSearch&&Array.isArray(value.tracks)){
        values[index]={...value,rows:value.tracks,total:value.tracks.length};
      }else if(isWorkflowRead(call.name,cache.account)){
        if(call.name!==recall||!call.arguments.snapshotId)cache.remember(call,value);
      }else cache.clear();
    }
    return values;
  };
  const complete=async(call:ToolCall,value:Data,reserve:number)=>{
    if(value.nextOffset===undefined||call.arguments.offset||!pagedReads.has(call.name)||call.name==='search_signed_notes')return value;
    let page=value;
    const tool=candidates.find(t=>t.name===call.name)!;
    const total=value.total;
    let end=Array.isArray(page.rows)?page.rows.length:0;
    while(typeof total==='number'&&end>0&&end<total&&page.nextOffset===end){
      const next={name:call.name,arguments:{...call.arguments,offset:end},callId:call.callId+':page:'+end};
      if(!tool.validateArguments(next.arguments)||!available().includes(call.name))break;
      const stored=cache.get(next);
      if(!stored&&(budget.remainingTools()<=reserve||!budget.canReadAhead()))break;
      page=stored?.value??(await runBatch([next]))[0];
      if(page.status!=='ok'||page.total!==total||!Array.isArray(page.rows)||!page.rows.length)break;
      end+=page.rows.length;
    }
    return cache.lookup(call)??value;
  };
  const outcome=await executeWorkflow({steps:plan.steps},{
    signal,tools:candidates,available,isRead:lookupStep,beginWrites:context.beginWrites,
    planned:call=>context.turn?.request(call),
    denied:context.turn?id=>context.turn!.denied(id):undefined,
    progress:count=>{summary.verified=count;},
    remaining:()=>budget.remainingTools(),parallel:c=>parallelReads.has(c.name),
    complete,canBind:(source,path,target,parameter)=>linkAllowed(source,path,target,parameter)&&
      (source!==recall||supportsMemoryPages(context.reads)),
    cached:call=>{
      const record=cache.lookup(call);
      if(record){summary.cachedReads++;context.turn?.receipt(call,record,true);}
      return record;
    },
    locks:call=>{
      // The same resource reservations used for direct actions still apply.
      // Memory changes, plugins and mixed reader/writers must remain standalone.
      const keys=context.locks(call.name,call.arguments.action);
      if(!keys.length||call.name==='manage_shared_music'&&call.arguments.action==='list')return;
      return keys;
    },
    runBatch,run:async call=>(await runBatch([call]))[0],
    verified:(call,value)=>lookupStep(call.name)?validRead(call.name,value):verifiedReply(call.name,call.arguments,value)
  });
  const {results,calls}=outcome;
  summary.outcome=outcome.outcome;
  const denied=()=>receiptReply([],new Map(),undefined,current,true);
  if(outcome.outcome==='unavailable'){
    if(![...results.values()].some(value=>value.reason&&(value.status==='found'||value.status==='unavailable')))
      return plan.replyIfUnavailable??denied();
    const partial=calls.flatMap((call,i)=>{
      const value=results.get(plan.steps[i].id);
      if(!memoryLookups.has(call.name)||!value)return [];
      const lines=[renderReadResult(call.name,value,current,call.arguments)];
      if(value.status==='found'&&value.reason)
        lines.push(renderReadResult(call.name,{status:'unavailable',reason:value.reason},current,call.arguments));
      return lines;
    }).filter((line):line is string=>!!line);
    return partial.length?[partial.join('\n')]:denied();
  }
  const changes=calls.flatMap((call,i)=>{
    const value=results.get(plan.steps[i].id);
    return !lookupStep(call.name)&&value?[{call,value}]:[];
  });
  const summarize=()=>changes.map(({call,value})=>receiptReply([call],new Map([[call.callId,value]]),undefined,current,true)).join('\n');
  if(outcome.outcome==='failed'||outcome.outcome==='partial'){
    if(changes.length)return summarize()+'\n'+denied();
    return plan.replyIfFailed??denied();
  }
  if(changes.length>1)return plan.replyAfterSuccess??summarize();
  const last=calls.at(-1)!;
  const receipt=results.get(plan.steps[calls.length-1].id);
  if(!receipt)throw new DirectFailure('invalid_tool_results');
  if(!lookupStep(last.name))return receiptReply([last],new Map([[last.callId,receipt]]),plan.replyAfterSuccess,current,true);
  const lines=calls.map((call,i)=>renderReadResult(call.name,results.get(plan.steps[i].id)!,current,call.arguments)).filter(Boolean);
  if(!lines.length)return denied();
  // A structured record is one bubble. Splitting its lines at the UI's bubble
  // limit would silently drop later results, including a cheaper selected item.
  // A reply drafted before a lookup cannot attest to its results.
  return [lines.join('\n')];
}
