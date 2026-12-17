import {generateText,isStepCount,jsonSchema,tool} from 'ai';
import type {LanguageModelV4} from '@ai-sdk/provider';
import {abortable} from '../upstream.ts';
import {callModel,DirectFailure} from './client.ts';
import type {Continuation} from './native.ts';
import {aggregate,normalize,type runToolTurns,type ToolCall,type ToolMetrics} from './tool-turns.ts';

// Request-scoped adapter. The caller supplies exactly one authorized definition.
// Only callModel serializes the original messages and opaque native history.
export const runSingleTool:typeof runToolTurns=async(request,definitions,resolve,report,features={},beforeRound)=>{
  if(definitions.length!==1)throw new DirectFailure('tool_call_limit');
  const [selected]=definitions;
  const {name}=selected;
  const {signal}=request;
  const snapshot={...request,url:new URL(request.url),messages:structuredClone(request.messages),
    parameters:structuredClone(request.parameters),nativeParameters:structuredClone(request.nativeParameters)};
  const native=structuredClone(features);
  const wire={name,description:selected.description,inputSchema:structuredClone(selected.inputSchema)};
  const rounds:ToolMetrics['rounds']=[];
  const started=performance.now();
  const history:Continuation[]=[];
  let pending:{call:ToolCall;assistant:Continuation['assistant']}|undefined;
  let attempted=false;
  const check=()=>{
    signal.throwIfAborted();
    if(beforeRound&&!beforeRound().includes(name))throw new DirectFailure('tool_not_registered');
  };
  const model:LanguageModelV4={
    specificationVersion:'v4',provider:'snow-local',modelId:request.model,supportedUrls:{},
    // JSON and upstream SSE both complete inside callModel. No intermediate UI text.
    doStream(){throw new Error('SDK streaming is disabled for this adapter');},
    async doGenerate(options){
      check();
      const first=rounds.length===0;
      if(first?options.tools?.length!==1||options.tools[0].name!==name:
        rounds.length!==1||history.length!==1||options.tools?.length)throw new DirectFailure('tool_round_limit');
      const round:ToolMetrics['rounds'][number]={durationMs:0};
      const start=performance.now();
      let assistant:Continuation['assistant']|undefined;
      let reply:string;
      try{
        reply=await abortable(callModel({...snapshot,onHeaders(){},onProgress(){},
          nativeFeatures:{...native,includeStreamUsage:true,history,tools:first?[wire]:undefined},
          onDispatch(){rounds.push(round);},onUsage(value){round.usage={...round.usage,...value};},
          onToolTurn(parts){assistant=parts;}
        }),signal);
        round.completed=true;
      }finally{round.durationMs=Math.round(performance.now()-start);}
      signal.throwIfAborted();
      const usage={inputTokens:{total:round.usage?.input,noCache:undefined,cacheRead:undefined,cacheWrite:undefined},
        outputTokens:{total:round.usage?.output,text:undefined,reasoning:undefined}};
      if(!assistant)return {content:[{type:'text',text:reply}],finishReason:{unified:'stop',raw:undefined},usage,warnings:[]};
      if(!first)throw new DirectFailure('tool_round_limit');
      const calls=normalize(snapshot.protocol??'openai-compatible',assistant,new Map([[name,selected]]),new Set(),0);
      if(calls.length!==1)throw new DirectFailure('tool_call_limit');
      const call=calls[0];
      pending={call,assistant};
      return {content:[{type:'tool-call',toolName:name,toolCallId:call.id??call.callId,input:JSON.stringify(call.arguments)}],
        finishReason:{unified:'tool-calls',raw:undefined},usage,warnings:[]};
    }
  };
  try{
    const result=await generateText({model,maxRetries:0,abortSignal:signal,stopWhen:isStepCount(2),
      telemetry:{isEnabled:false,recordInputs:false,recordOutputs:false},
      prompt:'Use the bound conversation for this turn.',
      prepareStep:({stepNumber})=>({activeTools:stepNumber?[]:[name]}),
      tools:{[name]:tool({description:wire.description,inputSchema:jsonSchema<Record<string,unknown>>(wire.inputSchema),
        async execute(_input,{toolCallId}){
          check();
          if(!pending||attempted)throw new DirectFailure('invalid_tool_results');
          const {call,assistant}=pending;
          if(toolCallId!==(call.id??call.callId))throw new DirectFailure('invalid_tool_results');
          attempted=true;
          const results=await abortable(resolve([structuredClone(call)],signal),signal);
          check();
          if(results.length!==1||results[0].callId!==call.callId)throw new DirectFailure('invalid_tool_results');
          const value=structuredClone(results[0].value);
          history.push({assistant,results:[{id:call.id,name,value}]});
          return value;
        }})}
    });
    check();
    if(pending&&(!history.length||rounds.length!==2))throw new DirectFailure('invalid_tool_results');
    return result.text;
  }finally{
    report({calls:rounds.length,rounds,durationMs:Math.round(performance.now()-started),actualUsage:aggregate(rounds)});
  }
};
