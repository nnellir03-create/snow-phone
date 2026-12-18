export function mock(protocol,stream,first,missing,{name,id,args,text}){
  const usage=missing?undefined:{input_tokens:7,output_tokens:3};
  const encode=(json,frames)=>stream?frames.map(x=>'data: '+(x==='[DONE]'?x:JSON.stringify(x))+'\n\n').join(''):JSON.stringify(json);
  if(protocol==='gemini-native'){
    const parts=first?[{thoughtSignature:'fixture-signature',functionCall:{name,id,args}}]:[{text}];
    const frame={candidates:[{content:{parts},finishReason:'STOP'}],
      usageMetadata:missing?undefined:{promptTokenCount:7,candidatesTokenCount:3,totalTokenCount:10}};
    return encode(frame,[frame]);
  }
  if(protocol==='anthropic-native'){
    const content=first?[{type:'thinking',thinking:'fixture',signature:'fixture-signature'},{type:'tool_use',id,name,input:args}]:[{type:'text',text}];
    const stop_reason=first?'tool_use':'end_turn';
    return encode({content,stop_reason,usage},[...content.flatMap((block,index)=>[
      {type:'content_block_start',index,content_block:block},{type:'content_block_stop',index}]),
      {type:'message_delta',delta:{stop_reason},usage},{type:'message_stop'}]);
  }
  const call={id,type:'function',function:{name,arguments:JSON.stringify(args)}};
  const finish_reason=first?'tool_calls':'stop';
  const stats=missing?undefined:{prompt_tokens:7,completion_tokens:3,total_tokens:10};
  return encode({choices:[{message:first?{tool_calls:[call]}:{content:text},finish_reason}],usage:stats},
    [{choices:[{delta:first?{tool_calls:[{...call,index:0}]}:{content:text},finish_reason}]},{choices:[],usage:stats},'[DONE]']);
}
