import {isDeepStrictEqual} from 'node:util';
import {replyField} from '../core/app-replies.ts';
import type {Rejection} from './round-trace.ts';
import type {Continuation, NativeFeatures, Protocol} from './native.ts';
import {DirectFailure} from './client.ts';
import {z} from 'zod';

const object = z.record(z.string(), z.unknown());
const callShape = z.object({
  id: z.string().min(1).max(256).optional(),
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/),
  arguments: object
});
export type ToolCall = z.infer<typeof callShape> & {callId: string};
export type ToolResult = {callId: string; value: z.infer<typeof object>};
export type Tool = NonNullable<NativeFeatures['tools']>[number] & {validateArguments: (value: unknown) => boolean};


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

export class ArgumentFailure extends DirectFailure {
  constructor(readonly reason:Rejection['reason'],readonly tool?:string){
    super('invalid_tool_arguments');
  }
}

function parseArguments(value: unknown,tool?:string): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); }
  catch { throw new ArgumentFailure('json',tool); }
}

export function normalize(protocol: Protocol, assistant: Continuation['assistant'], tools: Map<string, Tool>, ids: Set<string>, round: number, allowEmptyInvite=false,replyTool?:string): ToolCall[] {
  // Some compatible providers encode a no-argument invitation as a null or empty array.
  const wire=assistant[0]?.tool_calls;
  if(allowEmptyInvite&&protocol==='openai-compatible'&&Array.isArray(wire)&&wire.length===1){
    const fn=wire[0]?.function;
    if(fn?.name==='invite_amber'&&typeof fn.arguments==='string'&&/^\s*(?:null|\[\s*\]|"\{\s*\}")\s*$/.test(fn.arguments))
      fn.arguments='{}';
  }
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
    let args=protocol==='openai-compatible'?parseArguments(item.arguments,known):item.arguments;
    // Check the original JSON keys before record parsing can discard any.
    // Only a single compatible text bubble may be normalized, never an action.
    if(protocol==='openai-compatible'&&raw.length===1&&known===replyTool&&known==='finish_private_reply'&&
      args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).length===1&&
      'reply' in args&&Object.hasOwn(args,'reply')&&typeof args.reply==='string')
      args={reply:[args.reply]};
    const parsed = callShape.safeParse({...item,arguments:args});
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

export function rejectDuplicateCalls(calls:readonly ToolCall[]){
  for(const [i,call] of calls.entries()){
    if(calls.slice(0,i).some(c=>c.name===call.name&&isDeepStrictEqual(c.arguments,call.arguments)))
      throw new ArgumentFailure('duplicate',call.name);
  }
}

// The reply belongs to this turn, never to the app executor.
export function takeActionReply(calls:readonly ToolCall[],actions?:readonly string[],final=false){
  const call=calls.find(c=>actions?.includes(c.name)&&Object.hasOwn(c.arguments,replyField(c.name)));
  if(!call)return;
  if(final||calls.length!==1)throw new ArgumentFailure('mixed_final',call.name);
  const field=replyField(call.name);
  const value=call.arguments[field];
  if(typeof value!=='string'||!value.trim()||value.length>16000)throw new ArgumentFailure('schema',call.name);
  delete call.arguments[field];
  return value;
}

export function indexResults(results:readonly ToolResult[],expected:number){
  const byId=new Map(results.map(result=>[result.callId,result.value]));
  if(byId.size!==expected||results.length!==expected)throw new DirectFailure('invalid_tool_results');
  return byId;
}
