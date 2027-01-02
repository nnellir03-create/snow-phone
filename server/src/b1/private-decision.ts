import {abortable} from '../upstream.ts';
import {openPackages} from '../tools/app-mcp.ts';
import {giftActions,receiptReply,renderReadResult} from '../tools/app-replies.ts';
import {runWorkflowTool,workflowName,workflowTool} from '../tools/workflow-tool.ts';
import type {Usage} from '../contracts.ts';
import {diagnosticTool} from './round-trace.ts';
import {ArgumentFailure,normalize,indexResults,rejectDuplicateCalls,takeActionReply,type ToolCall} from './tool-codec.ts';
import {adaptiveDecisionV1,chatHistoryV1,memoryDialogueV1} from '../prompts.ts';
import {z} from 'zod';
import type {Tool} from './tool-codec.ts';
import type {TurnReads} from '../tools/workflow-reads.ts';
import type {Continuation} from './native.ts';
import type {runToolTurns} from './tool-turns.ts';
import {aggregate,type ToolMetrics} from './tool-metrics.ts';
import {callModel,DirectFailure,redact} from './client.ts';

// Foreground, unsolicited contact and sense turns share a model boundary.
// No continuation, tool history, text retry or second provider is available here.
export function privateDecision(request:Parameters<typeof callModel>[0]){
  const features=request.nativeFeatures;
  if(features?.continuation||features?.history?.length||request.textOnly)
    throw new DirectFailure('invalid_private_decision');
  return abortable(callModel(request),request.signal);
}

type Data=Record<string,unknown>;
// Only a native read selected by the model can enter the optional second
// decision. Sensor modes and categories come from the projected workflow
// schema. A live reading may only be reused from this attempt.
const observable=new Set(['browse_shopping','browse_takeout','get_garden_status','get_garden_tasks',
  'get_character_schedule','get_upcoming_events','get_calendar_events','get_user_status','read_character_diary']);
function hasEvidence(call:ToolCall,value:Data){
  if(value.reason)return false;
  if(call.name==='read_character_diary')return value.day===call.arguments.day&&
    typeof value.excerpt==='string'&&!!value.excerpt.trim();
  if(call.name==='get_user_status')return value.category===call.arguments.category&&
    (value.status==='recorded'||value.status==='live')&&Array.isArray(value.records)&&value.records.length>0;
  return ['ok','found'].includes(String(value.status))&&(!Array.isArray(value.rows)||value.rows.length>0);
}
const quoteSources=new Map([['send_shopping_gift','browse_shopping'],['send_takeout_gift','browse_takeout']]);
function quoteActions(actions:readonly Tool[],cache:TurnReads,source:string){
  return actions.flatMap(tool=>{
    const read=quoteSources.get(tool.name);
    if(!read||source!==read&&source!=='recall_character_memory')return [];
    const refs=cache.rows().filter(r=>r.name===read&&r.value.status==='ok')
      .flatMap(r=>Array.isArray(r.value.rows)?r.value.rows.map(row=>row?.ref):[])
      .filter((ref):ref is string=>z.uuid().safeParse(ref).success);
    if(!refs.length)return [];
    const schema=z.strictObject({ref:z.enum(refs),replyAfterSuccess:z.string().trim().min(1).max(16000)});
    const {$schema,...inputSchema}=z.toJSONSchema(schema,{io:'input'});
    return [{...tool,inputSchema,validateArguments:(v:unknown)=>schema.safeParse(v).success&&tool.validateArguments(v)}];
  });
}
// Some providers return the normal reply envelope alongside a tool call.
// Only an explicit reply may accompany a gift. Never promote a preamble or reasoning.
function giftSpeech(raw:string){
  let envelope;
  try{envelope=JSON.parse(raw);}catch{return;}
  if(!envelope||Object.keys(envelope).length!==1)return;
  const lines=Array.isArray(envelope.reply)?envelope.reply:[envelope.reply];
  if(!lines.length||lines.length>100||lines.some((s:unknown)=>typeof s!=='string'||!s.trim()))return;
  const speech=lines.join('\n\n');
  if(speech.length<=16000)return speech;
}
type Params=Parameters<typeof runToolTurns>;
export async function runPrivateDecision(request:Params[0],definitions:Params[1],resolve:Params[2],
  metrics:Params[3],features:Params[4]={},before?:Params[5],active?:Params[6]){
  const {signal,workflow,describeCapabilities}=request;
  const started=performance.now();
  const rounds:ToolMetrics['rounds']=[];
  const registry=[...definitions,...workflow?.reads??[]];
  if(new Set(registry.map(t=>t.name)).size!==registry.length)throw new DirectFailure('duplicate_tool_definition');
  const available=()=>before?.()??registry.map(t=>t.name);
  const initial=new Set(available());
  const actions=definitions.filter(t=>initial.has(t.name));
  const reads=workflow?.reads.filter(t=>initial.has(t.name))??[];
  const plan=workflow&&!describeCapabilities?workflowTool(reads,actions):undefined;
  const offered=describeCapabilities?[]:plan?[...actions,plan]:actions;
  // Keep this read out of workflows, app packages and action bindings.
  const lookup=workflow?.historySearch;
  if(lookup&&initial.has(lookup.tool.name))offered.push(lookup.tool);
  const search=workflow?.memoryDialogue&&!describeCapabilities?reads.find(t=>t.name==='recall_character_memory'):undefined;
  const recall=search&&{...search,description:search.description+memoryDialogueV1.search};
  if(recall)offered.push(recall);
  const messages=structuredClone(request.messages);
  const observations=workflow?.adaptive&&!describeCapabilities?reads.filter(t=>observable.has(t.name)||t.name===recall?.name):[];
  if(observations.length){
    const system=messages?.find(m=>m.role==='system');
    if(!system)throw new DirectFailure('missing_system_prompt',500);
    system.content+=adaptiveDecisionV1.observe;
    offered.push(...observations.filter(t=>t.name!==recall?.name));
  }
  if(describeCapabilities){
    const system=messages?.find(m=>m.role==='system');
    if(!system)throw new DirectFailure('missing_system_prompt',500);
    system.content+=describeCapabilities(actions.map(t=>t.name));
  }
  const current=messages?.at(-1)?.content??'';
  const send=(text:string|string[])=>JSON.stringify({reply:Array.isArray(text)?
    text.map(t=>redact(t,request.key)):redact(text,request.key)});
  try{
    const history:Continuation[]=[];
    const ids=new Set<string>();
    const ask=async(tools:typeof offered)=>{
      const start=performance.now();
      let status:number|undefined,usage:Usage|undefined,dispatched=false;
      let parts:Continuation['assistant']|undefined;
      const invoke=history.length?callModel:privateDecision;
      try{
        const reply=await abortable(invoke({...request,messages,onProgress:()=>{},onHeaders:s=>{status=s;},
          nativeFeatures:{...features,...history.length&&{history},tools:tools.length?tools.map(({name,description,inputSchema})=>({name,description,inputSchema})):undefined},
          onDispatch:()=>{dispatched=true;},onUsage:u=>{usage={...usage,...u};},
          onToolTurn:tools.length?p=>{parts=p;}:undefined}),signal);
        signal.throwIfAborted();
        return {reply,assistant:parts};
      }finally{
        if(dispatched)rounds.push({tools:tools.map(t=>t.name),durationMs:Math.round(performance.now()-start),status,usage});
      }
    };
    const {reply,assistant}=await ask(offered);
    if(!assistant)return reply;
    const protocol=request.protocol??'openai-compatible';
    const calls=normalize(protocol,assistant,new Map(offered.map(t=>[t.name,t])),ids,0,true,request.replyTool);
    rejectDuplicateCalls(calls);
    const packages=active&&openPackages(registry,active,resolve,[],false,[],true);
    const dispatch=async(batch:readonly ToolCall[],historyOnly=false):Promise<Data[]>=>{
      for(const call of batch)workflow?.turn?.request(call);
      signal.throwIfAborted();
      const live=available();
      const blocked=batch.find(c=>!initial.has(c.name)||!live.includes(c.name));
      if(blocked){
        workflow?.turn?.denied(blocked.callId);
        throw new DirectFailure('app_tool_permission_denied',403);
      }
      packages?.offer(live);
      const input=structuredClone(batch);
      const finish=request.trace?.select(batch);
      let values:Data[]|undefined;
      try{
        const results=await abortable(packages&&!historyOnly?packages.run(input,signal):resolve(input,signal),signal);
        signal.throwIfAborted();
        const byId=indexResults(results,batch.length);
        values=batch.map(call=>{
          const value=byId.get(call.callId);
          if(!value||typeof value!=='object'||Array.isArray(value))throw new DirectFailure('invalid_tool_results');
          workflow?.turn?.receipt(call,value);
          return structuredClone(value);
        });
        return values;
      }finally{finish?.(values)}
    };
    const first=calls[0];
    if(lookup&&calls.some(call=>call.name===lookup.tool.name)){
      if(calls.length!==1)throw new ArgumentFailure('mixed_final',lookup.tool.name);
      const [value]=await dispatch(calls,true);
      const system=messages?.find(m=>m.role==='system');
      if(!system)throw new DirectFailure('missing_system_prompt',500);
      system.content+=chatHistoryV1.final;
      history.push({assistant,results:[{id:first.id,name:first.name,value}]});
      const finish=lookup.finish();
      if(!available().includes(finish.name))throw new DirectFailure('app_tool_permission_denied',403);
      const next=await ask([finish]);
      if(!next.assistant)return next.reply;
      const batch=normalize(protocol,next.assistant,new Map([[finish.name,finish]]),ids,1,true,finish.name);
      if(batch.length!==1)throw new ArgumentFailure('mixed_final',finish.name);
      await dispatch(batch,true);
      return JSON.stringify(batch[0].arguments,(_k,v)=>typeof v==='string'?redact(v,request.key):v);
    }
    if(workflow?.adaptive&&calls.some(c=>observations.some(t=>t.name===c.name))){
      if(calls.length!==1)throw new ArgumentFailure('mixed_final',first.name);
      if(!available().includes(first.name))throw new DirectFailure('app_tool_permission_denied',403);
      const cached=workflow.cache.get(first)?.value;
      if(cached)workflow.turn?.receipt(first,cached,true);
      const value=cached??(await dispatch([first]))[0];
      if(!available().includes(first.name))throw new DirectFailure('app_tool_permission_denied',403);
      if(!hasEvidence(first,value)||!workflow.budget.remainingTools()){
        return send([renderReadResult(first.name,value,current,first.arguments)??receiptReply([],new Map(),undefined,current,true)]);
      }
      if(!cached)workflow.cache.remember(first,value);
      const live=available();
      const gifts=quoteActions(actions.filter(t=>live.includes(t.name)),workflow.cache,first.name);
      const system=messages?.find(m=>m.role==='system');
      if(!system)throw new DirectFailure('missing_system_prompt',500);
      system.content+=adaptiveDecisionV1.final;
      history.push({assistant,results:[{id:first.id,name:first.name,value}]});
      const next=await ask(gifts);
      if(!next.assistant)return next.reply;
      const batch=normalize(protocol,next.assistant,new Map(gifts.map(t=>[t.name,t])),ids,1);
      if(batch.length!==1)throw new ArgumentFailure('mixed_final');
      const proposed=takeActionReply(batch,gifts.map(t=>t.name));
      if(!proposed)throw new DirectFailure('gift_reply_missing');
      if(!available().includes(first.name))throw new DirectFailure('app_tool_permission_denied',403);
      const [receipt]=await dispatch(batch);
      return send(receiptReply(batch,new Map([[batch[0].callId,receipt]]),proposed,current,true));
    }
    // The independent memory-only dialogue retains its existing authorization
    // and continuation limit. It never gains action tools.
    if(recall&&workflow&&calls.some(c=>c.name===recall.name)){
      if(calls.length!==1)throw new ArgumentFailure('mixed_final',recall.name);
      let call=first,turn=assistant;
      const limit=Math.min(3,workflow.budget.diagnostics().modelLimit);
      for(let round=1;round<limit;round++){
        const [value]=await dispatch([call]);
        history.push({assistant:turn,results:[{id:call.id,name:call.name,value}]});
        if(!available().includes(recall.name))throw new DirectFailure('app_tool_permission_denied',403);
        const more=round+1<limit&&workflow.budget.remainingTools()>0;
        const system=messages?.find(m=>m.role==='system');
        if(!system)throw new DirectFailure('missing_system_prompt',500);
        system.content+=more?memoryDialogueV1.follow:memoryDialogueV1.final;
        const next=await ask(more?[recall]:[]);
        if(!next.assistant)return next.reply;
        const batch=normalize(protocol,next.assistant,new Map([[recall.name,recall]]),ids,round);
        if(!more||batch.length!==1)throw new ArgumentFailure('mixed_final',recall.name);
        call=batch[0];turn=next.assistant;
      }
      throw new DirectFailure('tool_round_limit',429);
    }
    if(workflow){
      const gift=calls.some(c=>giftActions.has(c.name)||c.name===workflowName&&Array.isArray(c.arguments.steps)&&
        c.arguments.steps.some(step=>giftActions.has(step.name)));
      if(gift){
        if(calls.length!==1)throw new ArgumentFailure('mixed_final',first.name);
        const speech=first.arguments.replyAfterSuccess??giftSpeech(reply);
        // Unbound legacy integrations can still request a local receipt without speech.
        if(!speech&&workflow.requireGiftReply)throw new DirectFailure('gift_reply_missing');
        if(speech)first.arguments.replyAfterSuccess=speech;
      }
    }
    if(calls.some(call=>call.name===workflowName)){
      if(!workflow||!plan||calls.length!==1)throw new ArgumentFailure('mixed_final',workflowName);
      return send(await runWorkflowTool(first.arguments,workflow,[...reads,...actions],available,dispatch,signal,current));
    }
    const final=calls.some(c=>c.name===request.replyTool);
    if(final&&calls.length!==1)throw new ArgumentFailure('mixed_final',first.name);
    const proposed=takeActionReply(calls,request.actionReplies);
    if(request.replyBudget&&!request.replyBudget.fitsBatch(calls.length))throw new DirectFailure('agent_tool_limit',429);
    const values=await dispatch(calls);
    if(final)return JSON.stringify(first.arguments,(_k,v)=>typeof v==='string'?redact(v,request.key):v);
    const text=receiptReply(calls,new Map(calls.map((c,i)=>[c.callId,values[i]])),proposed,current,!!workflow);
    return send(workflow&&!proposed&&text.includes('\n')?[text]:text);
  }catch(error){
    const row=request.trace?.rounds.at(-1);
    if(row&&error instanceof ArgumentFailure)row.rejection={reason:error.reason,tool:error.tool&&diagnosticTool(error.tool)};
    throw error;
  }finally{
    metrics({calls:rounds.length,durationMs:Math.round(performance.now()-started),rounds,actualUsage:rounds.length===1?rounds[0].usage:aggregate(rounds)});
  }
}
