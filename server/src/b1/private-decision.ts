import {isDeepStrictEqual} from 'node:util';
import {abortable} from '../upstream.ts';
import {openPackages} from '../core/app-mcp.ts';
import {replyField,receiptReply} from '../core/app-replies.ts';
import {runWorkflowTool,workflowName,workflowTool} from '../core/workflow-tool.ts';
import type {Usage} from '../contracts.ts';
import {diagnosticTool} from './round-trace.ts';
import {ArgumentFailure,normalize,type ToolCall,type Tool} from './tool-codec.ts';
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

function parseDecision(protocol:Parameters<typeof normalize>[0],parts:Parameters<typeof normalize>[1],tools:Tool[]){
  // Some compatible providers encode a no-argument invitation as a null or empty array.
  const wire=parts[0]?.tool_calls;
  if(protocol==='openai-compatible'&&Array.isArray(wire)&&wire.length===1){
    const fn=wire[0]?.function;
    if(fn?.name==='invite_amber'&&typeof fn.arguments==='string'&&/^\s*(?:null|\[\s*\]|"\{\s*\}")\s*$/.test(fn.arguments))
      fn.arguments='{}';
  }
  const calls=normalize(protocol,parts,new Map(tools.map(t=>[t.name,t])),new Set(),0);
  for(const [i,call] of calls.entries()){
    if(calls.slice(0,i).some(c=>c.name===call.name&&isDeepStrictEqual(c.arguments,call.arguments)))
      throw new ArgumentFailure('duplicate',call.name);
  }
  return calls;
}
type Data=Record<string,unknown>;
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
    const calls=parseDecision(request.protocol??'openai-compatible',parts,offered);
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
      const byId=new Map(results.map(result=>[result.callId,result.value]));
      if(byId.size!==batch.length||results.length!==batch.length)throw new DirectFailure('invalid_tool_results');
      const values=batch.map(call=>{
        const value=byId.get(call.callId);
        if(!value||typeof value!=='object'||Array.isArray(value))throw new DirectFailure('invalid_tool_results');
        return structuredClone(value);
      });
      completed+=values.length;
      return values;
    };
    const first=calls[0];
    if(calls.some(call=>call.name===workflowName)){
      if(!workflow||!plan||calls.length!==1)throw new ArgumentFailure('mixed_final',workflowName);
      return send(await runWorkflowTool(first.arguments,workflow,[...reads,...actions],available,dispatch,signal,current));
    }
    const final=calls.some(c=>c.name===request.replyTool);
    let proposed:string|undefined;
    for(const call of calls){
      const field=replyField(call.name);
      const conditional=request.actionReplies?.includes(call.name)&&Object.hasOwn(call.arguments,field);
      if((final||conditional)&&calls.length!==1)throw new ArgumentFailure('mixed_final',call.name);
      if(!conditional)continue;
      const value=call.arguments[field];
      if(typeof value!=='string'||!value.trim()||value.length>16000)throw new ArgumentFailure('schema',call.name);
      proposed=value;
      delete call.arguments[field];
    }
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
