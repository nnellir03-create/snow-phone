import {z} from 'zod';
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
type Request = Omit<Parameters<typeof callModel>[0], 'onToolTurn'|'onDispatch'|'onUsage'|'onHeaders'|'onProgress'|'nativeFeatures'> & {replyTool?:string;memoryReference?:boolean;firstReads?:readonly string[];describeCapabilities?:(names:string[])=>string};

function parseArguments(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); }
  catch { throw new DirectFailure('invalid_tool_arguments'); }
}

export function normalize(protocol: Protocol, assistant: Continuation['assistant'], tools: Map<string, Tool>, ids: Set<string>, round: number): ToolCall[] {
  const raw = protocol === 'openai-compatible'
    ? z.array(z.object({id:z.string(),function:z.object({name:z.string(),arguments:z.string()})})).parse(assistant[0]?.tool_calls)
      .map(item => ({id:item.id,name:item.function.name,arguments:parseArguments(item.function.arguments)}))
    : assistant.flatMap(block => {
      if (protocol === 'gemini-native' && 'functionCall' in block) {
        const call = object.safeParse(block.functionCall);
        if (!call.success) throw new DirectFailure('invalid_tool_arguments');
        return [{id:call.data.id,name:call.data.name,arguments:call.data.args===undefined?{}:call.data.args}];
      }
      return block.type === 'tool_use' ? [{id:block.id,name:block.name,arguments:block.input}] : [];
    });
  if (!raw.length || raw.length > 3) throw new DirectFailure('tool_call_limit');

  return raw.map((item, index) => {
    const parsed = callShape.safeParse(item);
    if (!parsed.success) throw new DirectFailure('invalid_tool_arguments');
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
    if (!tool.validateArguments(call.arguments)) throw new DirectFailure('invalid_tool_arguments');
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
  const packages=activePackages&&openPackages(definitions,activePackages,resolveResults,request.firstReads,request.memoryReference);
  const history: Continuation[]=[];
  const ids=new Set<string>();
  const rounds: RequestMetrics[]=[];
  const started=performance.now();
  try {
    let limit=2;
    for(let round=0;round<=limit;round++){
      signal.throwIfAborted();
      const allowed=beforeRound?.();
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
      const sentTools=round<limit?offered:[];
      let status:number|undefined;
      let dispatched=false;
      let usage:Usage|undefined;
      let assistant:Continuation['assistant']|undefined;
      const sentAt=performance.now();
      let reply:string;
      try{
        reply=await abortable(callModel({...snapshot,onHeaders:value=>{status=value;},onProgress:()=>{},
          nativeFeatures:{...featureSnapshot,history,tools:sentTools.length?sentTools:undefined},
          onDispatch:()=>{dispatched=true;},onUsage:value=>{usage={...usage,...value};},
          onToolTurn:describe?undefined:parts=>{assistant=parts;}
        }),signal);
      }finally{
        if(dispatched)rounds.push({tools:sentTools.map(t=>t.name),status,durationMs:Math.round(performance.now()-sentAt),usage});
      }
      signal.throwIfAborted();
      if(!assistant)return reply;
      if(round===limit)throw new DirectFailure('tool_round_limit');
      const calls=normalize(snapshot.protocol??'openai-compatible',assistant,live?new Map(live.map(t=>[t.name,t])):tools,ids,round);
      const final=request.replyTool!==undefined&&calls.some(c=>c.name===request.replyTool);
      if(final&&calls.length!==1)throw new DirectFailure('invalid_tool_arguments');
      // Two business rounds plus at most two package discovery rounds.
      if(packages&&calls.every(call=>call.name==='use_package')&&limit<4)limit++;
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
        // Only a registered, validated and accepted terminal operation can
        // end the loop here. The regular reply parser still checks its output.
        if(final)return JSON.stringify(expected[0].arguments,(_k,v)=>typeof v==='string'?redact(v,request.key):v);
      }finally{finish?.(receipts);}
    }
    throw new DirectFailure('tool_round_limit');
  } finally {
    onMetrics({calls:rounds.length,durationMs:Math.round(performance.now()-started),rounds,actualUsage:aggregate(rounds)});
  }
}
