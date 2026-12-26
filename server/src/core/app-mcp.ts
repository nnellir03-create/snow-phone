import {z} from 'zod';
import {DirectFailure} from '../b1/client.ts';
import type {runToolTurns,ToolCall} from '../b1/tool-turns.ts';
import {packagePromptsV1 as prompt} from '../prompts.ts';
import {pluginCatalog} from './plugin-agent.ts';
import {domain,quickRead} from './tool-selection.ts';
import {packageTool} from './account-package-tools.ts';

type Definitions=Parameters<typeof runToolTurns>[1];
type Execute=Parameters<typeof runToolTurns>[2];
const builtins=new Set(['get_local_time','get_user_status','select_image_reply','select_voice_reply','finish_private_reply']);
const group=(name:string)=>builtins.has(name)?undefined:name.startsWith('sp_ext_')?'plugins':name==='start_voice_call'?'calls':name==='invite_amber'?'game':
  ['react_to_message','change_character_avatar'].includes(name)?'communication':packageTool(name)?.pack??domain(name)??'memory';
export const voiceInvitation={
  name:'start_voice_call',description:prompt.phone,
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  validateArguments:(value:unknown)=>z.strictObject({}).safeParse(value).success
};
function selection(name:string,description:string,schema:z.ZodType){
  const {$schema,...inputSchema}=z.toJSONSchema(schema,{io:'input'});
  return {name,description,inputSchema,validateArguments:(value:unknown)=>schema.safeParse(value).success};
}
export const amberInvitation=selection('invite_amber',prompt.bar,z.strictObject({}));
export function reactionChoices(reactions?:string){
  return [...new Set(reactions?.split(' ').filter(emoji=>/^(?:❤️|👍|👎|😂|‼️|❓|🥰|😭|😮|🔥|🎉|✨)$/u.test(emoji)))];
}
export function chatSelections(reactions?:string,avatar=false,bar=false):Definitions{
  const choices=reactionChoices(reactions);
  return [
    ...(bar?[amberInvitation]:[]),
    ...(choices.length?[selection('react_to_message',prompt.reaction,z.strictObject({
      reaction:z.enum(choices).describe(prompt.emoji)
    }))]:[]),
    ...(avatar?[selection('change_character_avatar',prompt.avatar,z.strictObject({
      imagePrompt:z.string().min(1).max(1000).regex(/^[ -~]+$/).regex(/[A-Za-z]/).describe(prompt.image)
    }))]:[])
  ];
}
export const pendingCall=()=>({status:'pending_delivery',instruction:prompt.queued});

const version='2025-06-18';
const rpc={jsonrpc:'2.0'} as const;
const denied=()=>new DirectFailure('tool_not_registered',403);
type Request={jsonrpc:'2.0';id:number;method:string;params:Record<string,unknown>};

// One in-process MCP server per live bundle. Only serializable data crosses the
// boundary. The host keeps the validators, role binding and execution authority.
function server(definitions:Definitions){
  const registry=new Map(definitions.map(t=>[t.name,t]));
  let phase:'new'|'starting'|'ready'='new';
  return {
    initialize(request:Request){
      if(phase!=='new'||request.method!=='initialize'||request.params.protocolVersion!==version)throw denied();
      phase='starting';
      return {...rpc,id:request.id,result:{protocolVersion:version,capabilities:{tools:{}},serverInfo:{name:'snow-phone',version:'1'}}};
    },
    notify(notification:{jsonrpc:'2.0';method:string}){
      if(phase!=='starting'||notification.method!=='notifications/initialized')throw denied();
      phase='ready';
    },
    list(request:Request){
      if(phase!=='ready'||request.method!=='tools/list')throw denied();
      const tools=definitions.map(({name,description,inputSchema})=>({name,description,inputSchema:structuredClone(inputSchema)}));
      return {...rpc,id:request.id,result:{tools}};
    },
    prepare(request:Request){
      const {name,arguments:args}=request.params;
      const tool=typeof name==='string'?registry.get(name):undefined;
      if(phase!=='ready'||request.method!=='tools/call'||!tool||!tool.validateArguments(args))throw denied();
      return {
        operation:{name:tool.name,arguments:structuredClone(args) as ToolCall['arguments']},
        reply(value:Record<string,unknown>){
          return {...rpc,id:request.id,result:{
            content:[{type:'text',text:JSON.stringify(value)}],structuredContent:structuredClone(value)
          }};
        }
      };
    }
  };
}

export function openPackages(definitions:Definitions,active:Set<string>,execute:Execute,firstReads:readonly string[]=[],memoryReference=false,initialPackages:readonly string[]=[],direct=false){
  const early=new Set(firstReads.filter(quickRead));
  // The host observed a current, writable reference in this turn's context.
  // Only a correction may skip discovery. The write still needs a receipt.
  if(memoryReference)early.add('update_character_memory');
  const offered=new Set<string>();
  // Refresh the catalog each turn. A cached package name carries neither
  // third-party metadata nor the user's current grants.
  active.delete('plugins');
  let sequence=0,expansions=0;
  let live=(name:string)=>false;
  const request=(method:string,params:Record<string,unknown>={})=>({...rpc,id:++sequence,method,params});
  const sessions=new Map<string,ReturnType<typeof server>>();
  const groups=new Map<string,Definitions[number][]>();
  for(const tool of definitions){
    const key=group(tool.name)??'builtin';
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(tool);
  }
  function connect(key:string){
    let session=sessions.get(key);
    if(!session){
      const bundle=groups.get(key);
      if(!bundle)throw denied();
      session=server(bundle);
      const info=session.initialize(request('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'snow-phone-agent',version:'1'}}));
      if(info.result.protocolVersion!==version||!info.result.capabilities.tools)throw denied();
      session.notify({...rpc,method:'notifications/initialized'});
      sessions.set(key,session);
    }
    return session;
  }
  const list=(key:string)=>connect(key).list(request('tools/list')).result.tools;
  function validBatch(calls:readonly ToolCall[]){
    if(!calls.some(c=>c.name==='use_package'))return true;
    if(!calls.every(c=>c.name==='use_package'))return false;
    const requested=calls.flatMap(c=>c.arguments.packages as string[]);
    return requested.length<=4&&new Set(requested).size===requested.length;
  }
  return {
    validBatch,
    offer(allowed?:readonly string[]){
      offered.clear();
      live=(name:string)=>!allowed||allowed.includes(name);
      const visible:Definitions[number][]=[];
      const available:string[]=[];
      for(const [key,bundle] of groups){
        if(!bundle.some(t=>live(t.name)))continue;
        if(direct){
          // Private decisions never need a model turn to open a package. Resolve
          // a local session lazily, only for a currently allowed, selected tool.
          for(const t of bundle)if(live(t.name)){offered.add(t.name);visible.push(t);}
          continue;
        }
        const open=key==='builtin'||active.has(key)||initialPackages.includes(key);
        if(!open){
          available.push(key);
          if(!bundle.some(t=>early.has(t.name)&&live(t.name)))continue;
        }
        for(const wire of list(key))if(live(wire.name)&&(open||early.has(wire.name))){
          offered.add(wire.name);
          const local=bundle.find(t=>t.name===wire.name)!;
          visible.push({...wire,validateArguments:local.validateArguments});
        }
      }
      if(available.length&&expansions<2){
        const maxItems=Math.min(4,available.length);
        const schema=z.strictObject({packages:z.array(z.enum(available)).min(1).max(maxItems).refine(v=>new Set(v).size===v.length)});
        visible.push({name:'use_package',
          description:prompt.open+available.map(k=>k+' — '+prompt.groups[k as keyof typeof prompt.groups]).join(' '),
          inputSchema:{type:'object',additionalProperties:false,required:['packages'],properties:{
            packages:{type:'array',minItems:1,maxItems,items:{type:'string',enum:available},description:prompt.names}}},
          validateArguments:value=>schema.safeParse(value).success});
      }
      return visible;
    },
    async run(calls:readonly ToolCall[],signal:AbortSignal){
      signal.throwIfAborted();
      if(calls.some(c=>c.name==='use_package')){
        if(!validBatch(calls)||++expansions>2)throw new DirectFailure('invalid_tool_arguments');
        return calls.map(call=>{
          const packages=call.arguments.packages as string[];
          const opened=packages.map(key=>{
            const names=list(key).filter(t=>live(t.name)).map(t=>t.name);
            if(!names.length)throw denied();
            active.add(key);
            return {package:key,tools:names};
          });
          const metadata=pluginCatalog(opened,definitions);
          return {callId:call.callId,value:metadata?{opened,untrustedPluginData:metadata}:{opened}};
        });
      }
      // Validate every tools/call before allowing the executor to commit any
      // action. This preserves the bridge's duplicate and mixed-write checks.
      type Prepared=ReturnType<ReturnType<typeof server>['prepare']>;
      const pending=new Map<string,Prepared&{id:number}>();
      const prepared=calls.map(call=>{
        if(!offered.has(call.name)||!live(call.name))throw denied();
        if(pending.has(call.callId))throw new DirectFailure('invalid_tool_arguments',400);
        const key=group(call.name)??'builtin';
        const session=direct?connect(key):sessions.get(key);
        if(!session)throw denied();
        const entry=request('tools/call',{name:call.name,arguments:call.arguments});
        const job=session.prepare(entry);
        pending.set(call.callId,{id:entry.id,...job});
        return {...call,...job.operation};
      });
      const results=await execute(prepared,signal);
      signal.throwIfAborted();
      if(results.length!==pending.size)throw new DirectFailure('invalid_tool_results');
      return results.map(({callId,value})=>{
        const job=pending.get(callId);
        if(!job)throw new DirectFailure('invalid_tool_results');
        if(!offered.has(job.operation.name)||!live(job.operation.name))throw denied();
        const response=job.reply(value);
        if(job.id!==response.id)throw new DirectFailure('invalid_tool_results');
        pending.delete(callId);
        return {callId,value:response.result.structuredContent};
      });
    }
  };
}
