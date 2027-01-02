import {generateText,isStepCount,jsonSchema,tool} from 'ai';
import type {LanguageModelV4} from '@ai-sdk/provider';
import {abortable} from '../upstream.ts';
import {callModel,DirectFailure} from './client.ts';
import type {Usage} from '../contracts.ts';
import type {Continuation} from './native.ts';
import {aggregate,normalize,type runToolTurns,type ToolCall,type ToolMetrics} from './tool-turns.ts';

// F2 owns dispatch and accounting. Only a final decision is allowed after local prefetch.
export async function wakeDecision(modelId:string,signal:AbortSignal,send:()=>Promise<string>){
  let dispatched=false;
  const model:LanguageModelV4={
    specificationVersion:'v4',provider:'snow-local',modelId,supportedUrls:{},
    doStream(){throw Error('Streaming disabled');},
    async doGenerate(){
      signal.throwIfAborted();
      if(dispatched)throw new DirectFailure('agent_model_limit');
      dispatched=true;
      const text=await send();
      return {content:[{type:'text',text}],finishReason:{unified:'stop',raw:undefined},warnings:[],
        usage:{inputTokens:{total:undefined,noCache:undefined,cacheRead:undefined,cacheWrite:undefined},
          outputTokens:{total:undefined,text:undefined,reasoning:undefined}}};
    }
  };
  const result=await generateText({model,maxRetries:0,abortSignal:signal,stopWhen:isStepCount(1),
    telemetry:{isEnabled:false,recordInputs:false,recordOutputs:false},prompt:'Decide once for the bound wake.'});
  return result.text;
}

// Accounting owns the charge. The SDK adapter only marks receipt of headers.
interface TaskControl<Charge extends {received:boolean}> {
  readonly workflow?:'memory'|'calendar'|'garden';
  readonly summary:{effect:'none'|'permitted'|'committed'};
  check():void;
  select(names:string[]):string[];
  reserve():Charge;
  dispatch(charge:Charge):void;
  observe(charge:Charge,usage:Usage):void;
  startRun():void;
  action(call:ToolCall):void;
  receipt():void;
  advance(value:Record<string,unknown>,tool:string):void;
  finish(reason:'success'|'cancelled'|'failed'):void;
}

export const runSingleTool:typeof runToolTurns=(...args)=>run(undefined,...args);
export const taskRunner=<Charge extends {received:boolean}>(task:TaskControl<Charge>):typeof runToolTurns=>(...args)=>run(task,...args);

// One SDK invocation. Only callModel serializes opaque native history.
async function run<Charge extends {received:boolean}>(task:TaskControl<Charge>|undefined,...args:Parameters<typeof runToolTurns>){
  const [request,definitions,resolve,report,features={},beforeRound]=args;
  const {signal}=request;
  const limit=task?3:2;
  const names=definitions.map(d=>d.name);
  if(!names.length||names.length>=limit||new Set(names).size!==names.length)throw new DirectFailure('tool_call_limit');
  if(task&&(!request.transport||!request.agentBudget||!beforeRound))throw new DirectFailure('tool_not_registered');
  const snapshot={...request,url:new URL(request.url),messages:structuredClone(request.messages),
    parameters:structuredClone(request.parameters),nativeParameters:structuredClone(request.nativeParameters)};
  const native=structuredClone(features);
  const rounds:ToolMetrics['rounds']=[];
  const started=performance.now();
  const history:Continuation[]=[];
  const ids=new Set<string>();
  let pending:{call:ToolCall;assistant:Continuation['assistant']}|undefined;
  let failed=false;
  const authorize=()=>{
    signal.throwIfAborted();
    task?.check();
    const current=beforeRound?.()??names;
    if(names.some(name=>!current.includes(name)))throw new DirectFailure('tool_not_registered');
    return names;
  };
  const check=()=>{
    if(failed)throw new DirectFailure('invalid_tool_results');
    return authorize();
  };
  const model:LanguageModelV4={
    specificationVersion:'v4',provider:'snow-local',modelId:request.model,supportedUrls:{},
    doStream(){throw new Error('SDK streaming is disabled for this adapter');},
    async doGenerate(options){
      const allowed=check();
      const index=rounds.length;
      if(pending||index!==history.length||index>=limit)throw new DirectFailure('tool_round_limit');
      const selected=task?.select(allowed)??allowed;
      const active=index===limit-1?[]:definitions.filter(d=>selected.includes(d.name));
      if((options.tools?.length??0)!==active.length||options.tools?.some(t=>!active.some(d=>d.name===t.name)))
        throw new DirectFailure('tool_not_registered');
      const wire=active.map(({name,description,inputSchema})=>({name,description,inputSchema:structuredClone(inputSchema)}));
      const round:ToolMetrics['rounds'][number]={durationMs:0};
      const start=performance.now();
      const charge=task?.reserve();
      let assistant:Continuation['assistant']|undefined;
      let reply:string;
      try{
        reply=await abortable(callModel({...snapshot,onHeaders(){if(charge)charge.received=true;},onProgress(){},
          nativeFeatures:{...native,includeStreamUsage:true,history,tools:active.length?wire:undefined},
          onDispatch(){check();if(charge)task!.dispatch(charge);rounds.push(round);},
          onUsage(value){round.usage={...round.usage,...value};if(charge)task!.observe(charge,value);},
          onToolTurn(parts){assistant=parts;}
        }),signal);
        round.completed=true;
      }finally{round.durationMs=performance.now()-start;}
      check();
      const usage={inputTokens:{total:round.usage?.input,noCache:undefined,cacheRead:undefined,cacheWrite:undefined},
        outputTokens:{total:round.usage?.output,text:undefined,reasoning:undefined}};
      if(!assistant)return {content:[{type:'text',text:reply}],finishReason:{unified:'stop',raw:undefined},usage,warnings:[]};
      if(!active.length)throw new DirectFailure('tool_round_limit');
      const calls=normalize(snapshot.protocol??'openai-compatible',assistant,new Map(active.map(d=>[d.name,d])),ids,index);
      if(calls.length!==1)throw new DirectFailure('tool_call_limit');
      const call=calls[0];
      pending={call,assistant};
      return {content:[{type:'tool-call',toolName:call.name,toolCallId:call.id??call.callId,input:JSON.stringify(call.arguments)}],
        finishReason:{unified:'tool-calls',raw:undefined},usage,warnings:[]};
    }
  };
  try{
    task?.startRun();
    const result=await generateText({model,maxRetries:0,abortSignal:signal,stopWhen:isStepCount(limit),
      telemetry:{isEnabled:false,recordInputs:false,recordOutputs:false},
      prompt:'Use the bound conversation for this turn.',
      prepareStep:({stepNumber})=>({activeTools:stepNumber>=limit-1?[]:task?.select(check())??check()}),
      tools:Object.fromEntries(definitions.map(({name,description,inputSchema})=>[name,tool({
        description,inputSchema:jsonSchema<Record<string,unknown>>(inputSchema),
        async execute(_input,{toolCallId}){
          const allowed=check();
          if(!pending||pending.call.name!==name||!allowed.includes(name))throw new DirectFailure('invalid_tool_results');
          const {call,assistant}=pending;
          if(toolCallId!==(call.id??call.callId))throw new DirectFailure('invalid_tool_results');
          // Keep the latch closed even when the SDK converts a thrown error to a tool result.
          failed=true;
          task?.action(call);
          const results=await abortable(resolve([structuredClone(call)],signal),signal);
          if(results.length!==1||results[0].callId!==call.callId)throw new DirectFailure('invalid_tool_results');
          const value=structuredClone(results[0].value);
          authorize();
          if(task?.workflow==='calendar'&&call.name==='create_calendar_event'){
            if(task.summary.effect!=='committed')throw new DirectFailure('invalid_tool_results');
          }else task?.receipt();
          task?.advance(value,call.name);
          history.push({assistant,results:[{id:call.id,name,value}]});
          pending=undefined;
          failed=false;
          check();
          return value;
        }})]))
    });
    check();
    if(pending||rounds.length!==history.length+1)throw new DirectFailure('invalid_tool_results');
    if(!task?.workflow)task?.finish('success');
    return result.text;
  }catch(error){
    task?.finish(signal.aborted?'cancelled':'failed');
    throw error;
  }finally{
    report({calls:rounds.length,rounds,durationMs:Math.round(performance.now()-started),actualUsage:aggregate(rounds)});
  }
}
