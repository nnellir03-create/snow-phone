import {isDeepStrictEqual} from 'node:util';
import type {AgentBudget} from '../core/agent-resources.ts';
import {privateCorrectionV1,privateBudgetReplyV1,privateClosingCorrectionV1} from '../prompts.ts';
import {diagnosticTool,type Rejection} from './round-trace.ts';
import {z} from 'zod';
import {replyField} from '../core/app-replies.ts';
import {openPackages} from '../core/app-mcp.ts';
import {abortable} from '../upstream.ts';
import type {Usage} from '../contracts.ts';
import {callModel, DirectFailure, redact} from './client.ts';
import type {Continuation, NativeFeatures, Protocol} from './native.ts';

const object = z.record(z.string(), z.unknown());
const callShape = z.object({
  id: z.string().min(1).max(256).optional(),
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/),
  arguments: object
});
export type ToolCall = z.infer<typeof callShape> & {callId: string};
type ToolResult = {callId: string; value: z.infer<typeof object>};
type Tool = NonNullable<NativeFeatures['tools']>[number] & {validateArguments: (value: unknown) => boolean};
type Request = Omit<Parameters<typeof callModel>[0], 'onToolTurn'|'onDispatch'|'onUsage'|'onHeaders'|'onProgress'|'nativeFeatures'> & {replyBudget?:AgentBudget;correctArguments?:boolean;replyTool?:string;memoryReference?:boolean;firstReads?:readonly string[];initialPackages?:readonly string[];actionReplies?:readonly string[];describeCapabilities?:(names:string[])=>string};

// Projected tools use action as a permission boundary. Never coach a model
// past an unavailable operation, even when it fails as a schema mismatch.
function offersAction(schema:unknown,action:string):boolean{
  if(!schema||typeof schema!=='object')return false;
  const {properties,anyOf,oneOf}=schema as {
    properties?:{action?:{const?:unknown;enum?:unknown[]}};anyOf?:unknown[];oneOf?:unknown[];
  };
  const field=properties?.action;
  return field?.const===action||field?.enum?.includes(action)===true||
    (anyOf??oneOf??[]).some(branch=>offersAction(branch,action));
}

class ArgumentFailure extends DirectFailure {
  constructor(readonly reason:Rejection['reason'],readonly tool?:string){
    super('invalid_tool_arguments');
  }
}

function parseArguments(value: unknown,tool?:string): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); }
  catch { throw new ArgumentFailure('json',tool); }
}

export function normalize(protocol: Protocol, assistant: Continuation['assistant'], tools: Map<string, Tool>, ids: Set<string>, round: number): ToolCall[] {
  const raw = protocol === 'openai-compatible'
    ? z.array(z.object({id:z.string(),function:z.object({name:z.string(),arguments:z.string()})})).parse(assistant[0]?.tool_calls)
      .map(item => ({id:item.id,name:item.function.name,arguments:item.function.arguments}))
    : assistant.flatMap(block => {
      if (protocol === 'gemini-native' && 'functionCall' in block) {
        const call = object.safeParse(block.functionCall);
        if (!call.success) throw new ArgumentFailure('shape');
        return [{id:call.data.id,name:call.data.name,arguments:call.data.args===undefined?{}:call.data.args}];
      }
      return block.type === 'tool_use' ? [{id:block.id,name:block.name,arguments:block.input}] : [];
    });
  if (!raw.length || raw.length > 3) throw new DirectFailure('tool_call_limit');

  return raw.map((item, index) => {
    const known=typeof item.name==='string'&&tools.has(item.name)?item.name:undefined;
    const parsed = callShape.safeParse(protocol==='openai-compatible'
      ? {...item,arguments:parseArguments(item.arguments,known)} : item);
    if (!parsed.success) throw new ArgumentFailure('shape',known);
    const call = parsed.data;
    if (call.id) {
      if (ids.has(call.id)) throw new DirectFailure('duplicate_tool_call_id');
      ids.add(call.id);
    } else {
      if (protocol !== 'gemini-native' || raw.filter(other => other.name === call.name).length > 1) {
        throw new DirectFailure('ambiguous_tool_call_id');
      }

    }
    const tool = tools.get(call.name);
    if (!tool) throw new DirectFailure('tool_not_registered');
    if (!tool.validateArguments(call.arguments)){
      const action=call.arguments.action;
      if(typeof action==='string'&&!offersAction(tool.inputSchema,action))
        throw new ArgumentFailure('unavailable_action',call.name);
      throw new ArgumentFailure('schema',call.name);
    }
    return {...call,callId:round+':'+index};
  });
}

type RequestMetrics = {tools?:string[];status?:number;durationMs:number; usage?:Usage; completed?:boolean};
export type ToolMetrics = {calls:number; durationMs:number; rounds:RequestMetrics[]; actualUsage?:Usage};
export function aggregate(rounds: RequestMetrics[]): Usage|undefined {
  const usage: Usage = {};
  for (const field of ['input','output','total'] as const) {
    const sum = rounds.reduce<number|undefined>((total, round) => {
      const value = round.usage?.[field];
      return total === undefined || value === undefined ? undefined : total + value;
    }, 0);
    if (sum !== undefined && Number.isSafeInteger(sum)) usage[field]=sum;
  }
  return rounds.length && Object.keys(usage).length ? usage : undefined;
}

/** The callback is supplied by the caller. This module has no App tools or execution policy. */
export async function runToolTurns(
  request: Request,
  definitions: readonly Tool[],
  resolveResults: (calls: readonly ToolCall[], signal: AbortSignal) => Promise<readonly ToolResult[]>,
  onMetrics: (metrics: ToolMetrics) => void,
  features: Omit<NativeFeatures,'continuation'|'history'|'tools'> = {},
  beforeRound?: () => readonly string[],
  activePackages?:Set<string>,
  onDiscovery?:(calls:readonly ToolCall[],results:readonly ToolResult[])=>void
): Promise<string> {
  const {signal}=request;
  const snapshot={...request,url:new URL(request.url),parameters:structuredClone(request.parameters),
    nativeParameters:structuredClone(request.nativeParameters),messages:structuredClone(request.messages)};
  const featureSnapshot=structuredClone(features);
  const tools=new Map(definitions.map(tool=>[tool.name,tool]));
  const wireTools=definitions.map(({name,description,inputSchema})=>({name,description,inputSchema:structuredClone(inputSchema)}));
  if (tools.size!==definitions.length) throw new DirectFailure('duplicate_tool_definition');
  const packages=activePackages&&openPackages(definitions,activePackages,resolveResults,request.firstReads,request.memoryReference,request.initialPackages);
  const history: Continuation[]=[];
  const ids=new Set<string>();
  const rounds: RequestMetrics[]=[];
  const started=performance.now();
  try {
    // The account private-chat path already has a real per-request AgentBudget.
    // Do not impose a second, unrelated business-round ceiling on it.
    const managed=!!packages&&request.initialPackages!==undefined&&!!request.replyBudget&&request.agentBudget===request.replyBudget;
    let limit=managed?request.replyBudget!.diagnostics().modelLimit:2,corrected=false;
    let feedback:string|undefined;
    const completed=new Set<string>();
    let forceReply=false;
    let closingRetry=false;
    for(let round=0;round<=limit;){
      signal.throwIfAborted();
      const available=beforeRound?.();
      const allowed=corrected?(available??[...tools.keys()]).filter(name=>!completed.has(name)):available;
      const describe=request.describeCapabilities;
      if(describe){
        const system=snapshot.messages?.find(message=>message.role==='system');
        if(!system)throw new DirectFailure('missing_system_prompt',500);
        system.content+=describe(wireTools.filter(t=>!allowed||allowed.includes(t.name)).map(t=>t.name));
      }
      const live=describe?[]:packages?.offer(allowed);
      const offered=live?live.map(({name,description,inputSchema})=>({name,description,inputSchema})):
        wireTools.filter(tool=>!allowed||allowed.includes(tool.name));
      signal.throwIfAborted();
      let sentTools=round<limit?offered:[];
      let status:number|undefined;
      let dispatched=false;
      let usage:Usage|undefined;
      let assistant:Continuation['assistant']|undefined;
      const sentAt=performance.now();
      let reply:string;
      let budgetReply=false;
      const correcting=feedback!==undefined;
      const messages=feedback?snapshot.messages?.map(m=>m.role==='system'?{...m,content:m.content+'\n\n'+feedback}:m):snapshot.messages;
      const closing=round===limit&&!!request.replyBudget;
      feedback=undefined;
      try{
        reply=await abortable(callModel({...snapshot,messages,noTools:closingRetry||snapshot.noTools,onHeaders:value=>{status=value;},onProgress:()=>{},
          nativeFeatures:{...featureSnapshot,history,tools:sentTools.length?sentTools:undefined},
          textOnly:!correcting&&(closing||sentTools.length)&&messages&&request.replyBudget?(bytes,output)=>{
            if(closing)request.replyBudget!.closeToolRounds();
            else if(!forceReply&&!request.replyBudget!.finishOnly(bytes,output))return;
            budgetReply=true;
            sentTools=[];
            const instruction=closingRetry?privateBudgetReplyV1+' '+privateClosingCorrectionV1:privateBudgetReplyV1;
            return messages.map(m=>m.role==='system'?{...m,content:m.content+'\n\n'+instruction}:m);
          }:undefined,
          onDispatch:()=>{dispatched=true;},onUsage:value=>{usage={...usage,...value};},
          onToolTurn:describe?undefined:parts=>{assistant=parts;}
        }),signal);
      }catch(error){
        // A tool request after budget closure is a resource denial. Never dispatch it.
        if(budgetReply&&error instanceof DirectFailure&&error.code==='unexpected_tool_call'){
          if(closing&&!closingRetry&&request.replyBudget?.canCorrectClosingReply()){
            closingRetry=true;
            continue;
          }
          throw new DirectFailure(closing?'tool_round_limit':error.code,429);
        }
        throw error;
      }finally{
        if(dispatched)rounds.push({tools:sentTools.map(t=>t.name),status,durationMs:Math.round(performance.now()-sentAt),usage});
      }
      signal.throwIfAborted();
      // A text fallback can carry unvalidated app actions. Require a corrected tool call.
      if(!assistant&&correcting)throw new DirectFailure('invalid_tool_arguments');
      if(!assistant)return reply;
      if(round===limit)throw new DirectFailure('tool_round_limit');
      if(managed&&!sentTools.length)throw new DirectFailure('unexpected_tool_call',429);
      // Reject the entire batch before dispatch. Only accepted IDs enter continuation history.
      const offeredTools=live?new Map(live.map(t=>[t.name,t])):
        request.correctArguments?new Map(sentTools.map(t=>[t.name,tools.get(t.name)!])):tools;
      const batchIds=new Set(ids);
      let calls:ToolCall[],final:boolean,conditionalReply:string|undefined;
      try{
        // Some OpenAI-compatible gateways encode a no-argument selection as null,
        // an empty list, or a JSON string. Canonicalize only this offered invitation.
        if(request.correctArguments&&(snapshot.protocol??'openai-compatible')==='openai-compatible'&&offeredTools.has('invite_amber')){
          const wire=assistant[0]?.tool_calls;
          if(Array.isArray(wire)&&wire.length===1){
            const fn=wire[0]?.function;
            if(fn?.name==='invite_amber'&&typeof fn.arguments==='string'&&/^\s*(?:null|\[\s*\]|"\{\s*\}")\s*$/.test(fn.arguments))
              fn.arguments='{}';
          }
        }
        calls=normalize(snapshot.protocol??'openai-compatible',assistant,offeredTools,batchIds,round);
        final=request.replyTool!==undefined&&calls.some(c=>c.name===request.replyTool);
        if(packages&&!packages.validBatch(calls))throw new ArgumentFailure('package_batch','use_package');
        if(final&&calls.length!==1)throw new ArgumentFailure('mixed_final',request.replyTool);
        const conditional=calls.filter(c=>request.actionReplies?.includes(c.name)&&Object.hasOwn(c.arguments,replyField(c.name)));
        if(conditional.length){
          if(conditional.length!==1||calls.length!==1||final)throw new ArgumentFailure('mixed_final',conditional[0].name);
          const field=replyField(conditional[0].name);
          const value=conditional[0].arguments[field];
          if(typeof value!=='string'||!value.trim()||value.length>16000)throw new ArgumentFailure('schema',conditional[0].name);
          conditionalReply=value;
          // The response belongs to this turn, never to the app executor.
          delete conditional[0].arguments[field];
        }
        if(corrected)for(const [i,call] of calls.entries()){
          if(calls.slice(0,i).some(c=>c.name===call.name&&isDeepStrictEqual(c.arguments,call.arguments)))
            throw new ArgumentFailure('duplicate',call.name);
        }
      }catch(error){
        if(!(error instanceof ArgumentFailure)||!request.correctArguments)throw error;
        const {reason}=error;
        const tool=error.tool&&diagnosticTool(error.tool);
        const row=request.trace?.rounds.at(-1);
        if(row)row.rejection={reason,...(tool&&{tool})};
        if(!tool||reason==='unavailable_action'||corrected||!snapshot.messages?.some(m=>m.role==='system'))throw error;
        corrected=true;
        feedback=[privateCorrectionV1.instruction,tool&&'Rejected tool: '+tool+'.',privateCorrectionV1[reason]].filter(Boolean).join(' ');
        continue;
      }
      // A validated batch that cannot fit must never be partially dispatched or replayed.
      if(!correcting&&request.replyBudget&&!request.replyBudget.fitsBatch(calls.length)){
        if(forceReply||!sentTools.length||!messages)throw new DirectFailure('agent_tool_limit',429);
        forceReply=true;
        continue;
      }
      for(const call of calls)if(call.id)ids.add(call.id);
      // Legacy callers retain their bounded discovery allowance. Managed private turns use AgentBudget.
      if(!managed&&packages&&calls.every(call=>call.name==='use_package')&&limit<4)limit++;
      const expected=structuredClone(calls);
      signal.throwIfAborted();
      const finish=request.trace?.select(expected);
      let receipts=0;
      try{
        const results=await abortable(packages?packages.run(calls,signal):resolveResults(calls,signal),signal);
        signal.throwIfAborted();
        if(packages&&calls[0]?.name==='use_package')onDiscovery?.(expected,results);
        const byId=new Map(results.map(result=>[result.callId,result.value]));
        if(byId.size!==expected.length||results.length!==expected.length)throw new DirectFailure('invalid_tool_results');
        history.push({assistant,results:expected.map(call=>{
          const result=object.safeParse(byId.get(call.callId));
          if(!result.success)throw new DirectFailure('invalid_tool_results');
          return {id:call.id,name:call.name,value:structuredClone(result.data)};
        })});
        receipts=results.length;
        for(const call of calls)if(call.name!=='use_package')completed.add(call.name);
        round++;
        // Only a registered, validated and accepted terminal operation can
        // end the loop here. The regular reply parser still checks its output.
        if(final)return JSON.stringify(expected[0].arguments,(_k,v)=>typeof v==='string'?redact(v,request.key):v);
        if(conditionalReply!==undefined){
          const receipt=byId.get(expected[0].callId);
          // Never display a proposed success reply if the executor did not
          // return a verified success. No extra model call just to report that.
          const daily=['generate_character_diary','generate_character_schedule'].includes(expected[0].name);
          const card=replyField(expected[0].name)==='replyWithCard';
          const confirmed=card?receipt?.status===(expected[0].name==='invite_star_trail'?'ready':'pending_delivery'):
            daily?receipt?.status==='saved'&&receipt.day===expected[0].arguments.day:
            receipt?.status==='ok'&&(expected[0].arguments.deliverNow!==true||receipt.delivered===true);
          if(confirmed)return JSON.stringify({reply:redact(conditionalReply,request.key)});
          const missing=/[\u3400-\u9fff]/u.test(conditionalReply)?'这次操作没能确认成功。':'I could not confirm that the action succeeded. Please check the app.';
          return JSON.stringify({reply:missing});
        }
      }finally{finish?.(receipts);}
    }
    throw new DirectFailure('tool_round_limit');
  } finally {
    onMetrics({calls:rounds.length,durationMs:Math.round(performance.now()-started),rounds,actualUsage:aggregate(rounds)});
  }
}
