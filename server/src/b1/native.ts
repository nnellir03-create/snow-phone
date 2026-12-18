import {EndpointPolicy, abortable, authorizedBodies} from '../upstream.ts';
import {fail} from '../contracts.ts';
import type {Message, Usage} from '../contracts.ts';

export const protocols=['openai-compatible','gemini-native','anthropic-native'] as const;
export type Protocol=typeof protocols[number];
type Native=Exclude<Protocol,'openai-compatible'>;

export function nativeBase(value:string, protocol:Native){
  if(protocol==='gemini-native')value=value.replace(/(:streamGenerateContent)\?alt=sse$/,'$1');
  const suffix=protocol==='gemini-native'
    ? /\/models\/[^/?#]+:(?:generateContent|streamGenerateContent)\/?$/
    : /\/messages\/?$/;
  const url=new EndpointPolicy().base(value.replace(suffix,'/'));
  if(/\/(?:models|messages|responses|completions)\/$/.test(url.pathname))return fail(422,'invalid_api_base');
  if(!/\/v\d+(?:(?:beta|alpha)\d*)?\/$/.test(url.pathname)){
    url.pathname+=protocol==='gemini-native'?'v1beta/':'v1/';
  }
  return url;
}

export function nativeTarget(base:string, protocol:Native, model:string, stream:boolean){
  const root=nativeBase(base,protocol);
  if(protocol==='anthropic-native')return new URL('messages',root);
  const id=model.replace(/^models\//,'');
  if(!/^[A-Za-z0-9_.-]+$/.test(id)||id==='.'||id==='..')return fail(422,'invalid_model_id');
  return new URL('models/'+encodeURIComponent(id)+(stream?':streamGenerateContent?alt=sse':':generateContent'),root);
}

export function nativeHeaders(protocol:Native,key:string):Record<string,string>{
  return protocol==='gemini-native'?{'x-goog-api-key':key}:{'x-api-key':key,'anthropic-version':'2023-06-01'};
}

type Parameters={
  temperature?:number; top_p?:number; max_tokens?:number; top_k?:number; stop?:string[];
};
type JsonObject=Record<string,unknown>;
export type Continuation = {assistant:JsonObject[];results:{id?:string;name:string;value:JsonObject}[]};
export type NativeFeatures={
  includeStreamUsage?:boolean;
  history?:Continuation[];
  responseSchema?:JsonObject;
  tools?:{name:string;description:string;inputSchema:JsonObject}[];
  images?:{messageIndex:number;mimeType:'image/png'|'image/jpeg'|'image/webp'|'image/gif';base64:string}[];
  continuation?:{assistant:JsonObject[];results:{id?:string;name:string;value:JsonObject}[]};
  thinking?:{geminiLevel?:'minimal'|'low'|'medium'|'high';budget?:number};
};

export function nativeBody(protocol:Native,model:string,messages:Message[],p:Parameters,stream:boolean,features:NativeFeatures={}){
  const system=messages.filter(message=>message.role==='system').map(message=>message.content).join('\n\n');
  const turns=messages.filter(message=>message.role!=='system');
  const images=(index:number)=>features.images?.filter(image=>image.messageIndex===index)??[];
  const {continuation,tools,responseSchema,thinking}=features;
  const history=features.history??(continuation?[continuation]:[]);
  if(protocol==='gemini-native')return {
    systemInstruction:system?{parts:[{text:system}]}:undefined,
    contents:[...turns.map(({role,content},index)=>({role:role==='assistant'?'model':'user',
      parts:[{text:content},...images(index).map(image=>({inlineData:{mimeType:image.mimeType,data:image.base64}}))]})),
      ...history.flatMap(continuation=>[{role:'model',parts:continuation.assistant},{role:'user',parts:continuation.results.map(result=>({
        functionResponse:{id:result.id,name:result.name,response:result.value}
      }))}])],
    tools:tools?.length?[{functionDeclarations:tools.map(tool=>({name:tool.name,description:tool.description,parametersJsonSchema:tool.inputSchema}))}]:undefined,
    generationConfig:{temperature:p.temperature,topP:p.top_p,topK:p.top_k,maxOutputTokens:p.max_tokens,stopSequences:p.stop,
      responseMimeType:responseSchema?'application/json':undefined,responseJsonSchema:responseSchema,
      thinkingConfig:thinking?{thinkingLevel:thinking.geminiLevel,thinkingBudget:thinking.budget}:undefined}
  };
  if(p.temperature!==undefined&&p.top_p!==undefined)return fail(422,'anthropic_sampling_conflict');
  if(p.temperature!==undefined&&p.temperature>1)return fail(422,'anthropic_temperature_out_of_range');
  return {model,system:system||undefined,messages:[
    ...turns.map(({role,content},index)=>({role,content:images(index).length?[{type:'text',text:content},
      ...images(index).map(image=>({type:'image',source:{type:'base64',media_type:image.mimeType,data:image.base64}}))]:content})),
    ...history.flatMap(continuation=>[{role:'assistant',content:continuation.assistant},{role:'user',content:continuation.results.map(result=>({
      type:'tool_result',tool_use_id:result.id,content:JSON.stringify(result.value)
    }))}])],max_tokens:p.max_tokens??4096,temperature:p.temperature,
    top_p:p.top_p,top_k:p.top_k,stop_sequences:p.stop,stream,
    tools:tools?.map(tool=>({name:tool.name,description:tool.description,input_schema:tool.inputSchema})),
    output_config:responseSchema?{format:{type:'json_schema',schema:responseSchema}}:undefined,
    thinking:thinking?.budget===undefined?undefined:thinking.budget===0?{type:'disabled'}:{type:'enabled',budget_tokens:thinking.budget}};
}

type Part=JsonObject&{text?:string;thought?:boolean;type?:string;functionCall?:unknown};
type Frame={
  type?:string; error?:unknown; content?:Part[]; stop_reason?:string;
  index?:number;content_block?:Part; delta?:Part&{stop_reason?:string;partial_json?:string;thinking?:string;signature?:string};
  message?:{usage?:Record<string,unknown>};
  usage?:Record<string,unknown>; usageMetadata?:Record<string,unknown>;
  promptFeedback?:{blockReason?:string};
  candidates?:{content?:{parts?:Part[]};finishReason?:string}[];
};

export function nativeResponse(protocol:Native,stream:boolean,onText:(text:string)=>void,onUsage?:(usage:Usage)=>void){
  let result:Usage={}, done=false;
  const assistant:Part[]=[];
  const argumentsByIndex=new Map<number,string>();
  const openToolBlocks=new Set<number>();
  function frame(data:Frame){
    if(!data||typeof data!=='object'||data.error||data.type==='error')return fail(502,'upstream_stream_error');
    if(protocol==='gemini-native'){
      const candidate=data.candidates?.[0];
      if(data.promptFeedback?.blockReason)return fail(502,'upstream_content_blocked');
      if(candidate?.finishReason==='MAX_TOKENS')return fail(502,'upstream_output_truncated');
      if(candidate?.finishReason&&candidate.finishReason!=='STOP')return fail(502,'upstream_content_blocked');
      for(const p of candidate?.content?.parts??[]){
        assistant.push(p);
        if(!p.thought&&typeof p.text==='string')onText(p.text);
      }
      if(candidate?.finishReason==='STOP')done=true;
    }else{
      const reason=data.delta?.stop_reason??data.stop_reason;
      if(reason==='max_tokens')return fail(502,'upstream_output_truncated');
      if(reason==='refusal')return fail(502,'upstream_content_blocked');
      for(const p of data.content??[]){
        assistant.push(p);
        if(p.type==='text'&&typeof p.text==='string')onText(p.text);
      }
      const index=data.index??-1;
      if(data.content_block&&Number.isInteger(index)&&index>=0&&index<1024){
        if(assistant[index])return fail(502,'invalid_upstream_reply');
        if(data.content_block.type==='tool_use')openToolBlocks.add(index);
        assistant[index]={...data.content_block};
        if(data.content_block.type==='text'&&typeof data.content_block.text==='string')onText(data.content_block.text);
      }
      const block=assistant[index];
      const delta=data.delta;
      if(block&&delta?.type==='text_delta'&&typeof delta.text==='string'){
        block.text=(block.text??'')+delta.text;
        onText(delta.text);
      }
      if(block&&delta?.type==='thinking_delta')block.thinking=String(block.thinking??'')+(delta.thinking??'');
      if(block&&delta?.type==='signature_delta')block.signature=String(block.signature??'')+(delta.signature??'');
      if(delta?.type==='input_json_delta'){
        if(!openToolBlocks.has(index)||typeof delta.partial_json!=='string')return fail(502,'invalid_upstream_reply');
        argumentsByIndex.set(index,(argumentsByIndex.get(index)??'')+delta.partial_json);
      }
      if(data.type==='content_block_stop')openToolBlocks.delete(index);
      if(block&&data.type==='content_block_stop'&&argumentsByIndex.has(index)){
        try{block.input=JSON.parse(argumentsByIndex.get(index)!);}
        catch{return fail(502,'invalid_upstream_reply');}
        argumentsByIndex.delete(index);
      }
      if(data.type==='message_stop'||(!stream&&typeof reason==='string')){
        if(argumentsByIndex.size||openToolBlocks.size)return fail(502,'invalid_upstream_reply');
        done=true;
      }
    }
    const usage=protocol==='gemini-native'?data.usageMetadata:data.usage??data.message?.usage;
    if(usage){
      const n=(key:string)=>typeof usage[key]==='number'&&Number.isSafeInteger(usage[key])&&usage[key]>=0?usage[key]:undefined;
      const input=n(protocol==='gemini-native'?'promptTokenCount':'input_tokens')??result.input;
      const output=n(protocol==='gemini-native'?'candidatesTokenCount':'output_tokens')??result.output;
      const total=protocol==='gemini-native'?n('totalTokenCount')??result.total:undefined;
      result={input,output,total};
      if(input!==undefined||output!==undefined||total!==undefined)onUsage?.(result);
    }
  }
  return {frame, complete:()=>done, toolTurn:()=>assistant.some(part=>part?.functionCall||part?.type==='tool_use')?assistant.filter(Boolean):undefined};
}

export async function readNativeStream(response:Response, signal:AbortSignal, frame:(data:Frame)=>void|Promise<void>, complete:()=>boolean, stopAtTerminal:boolean){
  if(!response.body)return fail(502,'provider_stream_incomplete');
  const guard=authorizedBodies.get(response);
  const reader=response.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let buffer='',data:string[]=[],size=0;
  try{
    while(guard||!stopAtTerminal||!complete()){
      const chunk=await abortable(reader.read(),signal);
      guard?.check();
      if(chunk.done)break;
      size+=chunk.value.byteLength;
      if(size>1024*1024)return fail(502,'provider_output_too_large');
      if(guard&&complete())continue;
      buffer+=decoder.decode(chunk.value,{stream:true});
      let i;
      while((i=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,i).replace(/\r$/,'');
        buffer=buffer.slice(i+1);
        if(line.startsWith('data:'))data.push(line.slice(5).trimStart());
        if(!line&&data.length){
          guard?.check();
          await frame(JSON.parse(data.join('\n')));data=[];
          guard?.check();
          if(guard&&complete()){guard.protocolDone();break}
        }
      }
    }
    if(!complete())return fail(502,'provider_stream_incomplete');
  }finally{void reader.cancel().catch(()=>{});}
}
