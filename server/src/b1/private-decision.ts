import {abortable} from '../upstream.ts';
import {openPackages} from '../core/app-mcp.ts';
import {giftActions,receiptReply} from '../core/app-replies.ts';
import {runWorkflowTool,workflowName,workflowTool} from '../core/workflow-tool.ts';
import type {Usage} from '../contracts.ts';
import {diagnosticTool} from './round-trace.ts';
import {ArgumentFailure,normalize,indexResults,rejectDuplicateCalls,takeActionReply,type ToolCall} from './tool-codec.ts';
import type {runToolTurns,ToolMetrics} from './tool-turns.ts';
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
  let status:number|undefined,usage:Usage|undefined,dispatched=false;
  let parts:Parameters<typeof normalize>[1]|undefined;
  const rounds:ToolMetrics['rounds']=[];
  const registry=[...definitions,...workflow?.reads??[]];
  if(new Set(registry.map(t=>t.name)).size!==registry.length)throw new DirectFailure('duplicate_tool_definition');
  const available=()=>before?.()??registry.map(t=>t.name);
  const initial=new Set(available());
  const actions=definitions.filter(t=>initial.has(t.name));
  const reads=workflow?.reads.filter(t=>initial.has(t.name))??[];
  const plan=workflow&&!describeCapabilities?workflowTool(reads,actions):undefined;
  const offered=describeCapabilities?[]:plan?[...actions,plan]:actions;
  const messages=structuredClone(request.messages);
  if(describeCapabilities){
    const system=messages?.find(m=>m.role==='system');
    if(!system)throw new DirectFailure('missing_system_prompt',500);
    system.content+=describeCapabilities(actions.map(t=>t.name));
  }
  const current=messages?.at(-1)?.content??'';
  const send=(text:string|string[])=>JSON.stringify({reply:Array.isArray(text)?
    text.map(t=>redact(t,request.key)):redact(text,request.key)});
  const executed:ToolCall[]=[];
  let completed=0,finish:((n:number)=>void)|undefined;
  try{
    let reply:string;
    try{
      reply=await privateDecision({...request,messages,onProgress:()=>{},onHeaders:s=>{status=s;},
        nativeFeatures:{...features,tools:offered.length?offered.map(({name,description,inputSchema})=>({name,description,inputSchema})):undefined},
        onDispatch:()=>{dispatched=true;},onUsage:u=>{usage={...usage,...u};},
        onToolTurn:offered.length?p=>{parts=p;}:undefined});
    }finally{
      if(dispatched)rounds.push({tools:offered.map(t=>t.name),durationMs:Math.round(performance.now()-started),status,usage});
    }
    signal.throwIfAborted();
    if(!parts)return reply;
    const tools=new Map(offered.map(t=>[t.name,t]));
    const calls=normalize(request.protocol??'openai-compatible',parts,tools,new Set(),0,true);
    rejectDuplicateCalls(calls);
    const packages=active&&openPackages(registry,active,resolve,[],false,[],true);
    const dispatch=async(batch:readonly ToolCall[]):Promise<Data[]>=>{
      signal.throwIfAborted();
      const live=available();
      if(batch.some(c=>!initial.has(c.name)||!live.includes(c.name)))throw new DirectFailure('app_tool_permission_denied',403);
      packages?.offer(live);
      if(!finish)finish=request.trace?.select(batch);
      executed.push(...batch);
      const input=structuredClone(batch);
      const results=await abortable(packages?packages.run(input,signal):resolve(input,signal),signal);
      signal.throwIfAborted();
      const byId=indexResults(results,batch.length);
      const values=batch.map(call=>{
        const value=byId.get(call.callId);
        if(!value||typeof value!=='object'||Array.isArray(value))throw new DirectFailure('invalid_tool_results');
        return structuredClone(value);
      });
      completed+=values.length;
      return values;
    };
    const first=calls[0];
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
    finish?.(completed);
    const row=request.trace?.rounds.at(-1);
    if(row&&executed.length)row.selected=executed.map(c=>diagnosticTool(c.name));
    metrics({calls:rounds.length,durationMs:Math.round(performance.now()-started),rounds,actualUsage:usage});
  }
}
