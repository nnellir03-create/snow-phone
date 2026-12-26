import assert from 'node:assert/strict';
import test from 'node:test';
import {ModelTrace} from '../dist/b1/round-trace.js';
import {DirectFailure} from '../dist/b1/client.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';

const protocols=['openai-compatible','gemini-native','anthropic-native'];
const tools=[{name:'lookup',description:'Look up a synthetic record.',
  inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},
  validateArguments:value=>typeof value.query==='string'&&Object.keys(value).length===1}];
const queries=['中文甲','中文乙'];
const inputs=queries.map(query=>({query}));
const stats={input:7,output:3,total:10};
const openStats={prompt_tokens:7,completion_tokens:3,total_tokens:10};
const geminiStats={promptTokenCount:7,candidatesTokenCount:3,totalTokenCount:10};
const anthropicStats={input_tokens:7,output_tokens:3};

function sse(frames){
  const bytes=Buffer.from(frames.map(frame=>'data: '+(frame==='[DONE]'?frame:JSON.stringify(frame))+'\n\n').join(''));
  let index=0;
  return new Response(new ReadableStream({pull(controller){
    if(index===bytes.length)controller.close();
    else controller.enqueue(bytes.subarray(index,++index));
  }}),{headers:{'content-type':'text/event-stream'}});
}
const openCall=(id,args)=>({id,type:'function',function:{name:'lookup',arguments:args}});
function toolResponse(protocol,stream,{bad=false,duplicate=false,prefix='id',cut=false}={}){
  const ids=[prefix+'-0',prefix+(duplicate?'-0':'-1')];
  if(protocol==='openai-compatible'){
    const args=inputs.map(value=>JSON.stringify(value));
    if(bad)args[1]='{';
    if(!stream)return Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:ids.map((id,i)=>openCall(id,args[i]))}}],usage:openStats});
    return sse([
      {choices:[{delta:{tool_calls:ids.map((id,index)=>({...openCall(id,args[index].slice(0,12)),index}))}}]},
      {choices:[{delta:{tool_calls:[1,0].map(index=>({index,function:{arguments:args[index].slice(12)}}))}}]},
      ...cut?[]:[{choices:[{finish_reason:'tool_calls'}]},{choices:[],usage:openStats},'[DONE]']
    ]);
  }
  if(protocol==='gemini-native'){
    const parts=ids.map((id,index)=>({functionCall:{id,name:'lookup',args:bad?[]:inputs[index]},...(index===0?{thoughtSignature:'synthetic-signature'}:{})}));
    const frame={candidates:[{content:{parts},finishReason:'STOP'}],usageMetadata:geminiStats};
    return stream?sse(cut?[{candidates:[{content:{parts}}]}]:[frame]):Response.json(frame);
  }
  const content=ids.map((id,index)=>({type:'tool_use',id,name:'lookup',input:bad?[]:inputs[index]}));
  if(!stream)return Response.json({content,stop_reason:'tool_use',usage:anthropicStats});
  const args=inputs.map(value=>JSON.stringify(value));
  if(bad)args[1]='{';
  return sse([
    {type:'message_start',message:{usage:{input_tokens:7}}},
    ...content.map((block,index)=>({type:'content_block_start',index,content_block:{...block,input:{}}})),
    ...[0,1].flatMap(part=>[1,0].map(index=>({type:'content_block_delta',index,delta:{type:'input_json_delta',
      partial_json:part===0?args[index].slice(0,12):args[index].slice(12)}}))),
    ...cut?[]:[...content.map((_,index)=>({type:'content_block_stop',index})),
      {type:'message_delta',delta:{stop_reason:'tool_use'},usage:{output_tokens:3}},{type:'message_stop'}]
  ]);
}

function finalResponse(protocol,stream,withUsage){
  if(protocol==='openai-compatible')return stream?sse([{choices:[{delta:{content:'完成'},finish_reason:'stop'}],usage:withUsage?openStats:undefined},'[DONE]'])
    :Response.json({choices:[{message:{content:'完成'}}],usage:withUsage?openStats:undefined});
  if(protocol==='gemini-native'){
    const frame={candidates:[{content:{parts:[{text:'完成'}]},finishReason:'STOP'}],usageMetadata:withUsage?geminiStats:undefined};
    return stream?sse([frame]):Response.json(frame);
  }
  return stream?sse([{type:'content_block_start',index:0,content_block:{type:'text',text:'完成'}},
    {type:'message_stop',usage:withUsage?anthropicStats:undefined}])
    :Response.json({content:[{type:'text',text:'完成'}],stop_reason:'end_turn',usage:withUsage?anthropicStats:undefined});
}

function harness(protocol,stream,respond,options={}){
  const controller=new AbortController(), requests=[];
  let metrics, resolutions=0;
  const request={protocol,stream,signal:controller.signal,url:new URL('https://fixture.invalid/v1'),model:'fixture-original',key:'fixture-key',
    transport:async(url,init)=>{
      requests.push({url:url.href,body:JSON.parse(init.body),headers:init.headers});
      return respond(requests.length);
    }};
  return {requests,controller,request,get metrics(){return metrics;},get resolutions(){return resolutions;},run:()=>runToolTurns(request,tools,async calls=>{
    resolutions++;
    assert.deepEqual(calls.map(call=>call.arguments),inputs);
    return options.resolve?options.resolve(calls):[...calls].reverse().map(call=>({callId:call.callId,value:{query:call.arguments.query}}));
  },value=>{metrics=value;})};
}

for(const protocol of protocols)for(const stream of [false,true]){
  test(protocol+' '+(stream?'SSE':'JSON')+' maps two calls, preserves the snapshot and reports usage',async()=>{
    const h=harness(protocol,stream,n=>n===1?toolResponse(protocol,stream):finalResponse(protocol,stream,!stream),
      {resolve(calls){
        h.request.model='fixture-changed';
        h.request.key='changed';
        h.request.url.pathname='/changed';
        return [...calls].reverse().map(call=>({callId:call.callId,value:{query:call.arguments.query}}));
      }});
    assert.equal(await h.run(),'完成');
    assert.equal(h.resolutions,1);
    const [first,second]=h.requests;
    assert.equal(second.url,first.url);
    assert.deepEqual(second.headers.Authorization,first.headers.Authorization);
    assert.equal(second.body.model,first.body.model);
    assert.equal(h.metrics.calls,2);
    assert.equal(h.metrics.rounds.length,2);
    assert.ok(h.metrics.durationMs>=0);
    const expected=protocol==='anthropic-native'?{input:7,output:3}:stats;
    assert.equal(h.metrics.rounds[0].usage.input,expected.input);
    assert.equal(h.metrics.rounds[0].usage.output,expected.output);
    assert.deepEqual(h.metrics.actualUsage,stream?undefined:Object.fromEntries(Object.entries(expected).map(([k,v])=>[k,v*2])));
    let returned;
    if(protocol==='openai-compatible'){
      assert.equal(first.body.tools[0].function.name,'lookup');
      returned=second.body.messages.slice(-2).map(item=>[item.tool_call_id,JSON.parse(item.content).query]);
    }else if(protocol==='gemini-native'){
      assert.equal(first.body.tools[0].functionDeclarations[0].name,'lookup');
      assert.equal(second.body.contents.at(-2).parts[0].thoughtSignature,'synthetic-signature');
      returned=second.body.contents.at(-1).parts.map(({functionResponse:r})=>[r.id,r.response.query]);
    }else{
      assert.equal(first.body.tools[0].name,'lookup');
      returned=second.body.messages.at(-1).content.map(item=>[item.tool_use_id,JSON.parse(item.content).query]);
    }
    assert.deepEqual(returned,queries.map((query,i)=>['id-'+i,query]));
  });
  test(protocol+' rejects invalid arguments and duplicate IDs before execution ('+stream+')',async()=>{
    for(const options of [{bad:true},{duplicate:true}]){
      const h=harness(protocol,stream,()=>toolResponse(protocol,stream,options));
      await assert.rejects(h.run());
      assert.equal(h.resolutions,0);
      assert.equal(h.metrics.calls,1);
    }
  });
}

for(const protocol of protocols){
  test(protocol+' cancels before continuation and rejects incomplete SSE',async()=>{
    const h=harness(protocol,true,()=>toolResponse(protocol,true),{resolve(){
      h.controller.abort(new Error('synthetic cancellation'));
      return [];
    }});
    await assert.rejects(h.run(),/synthetic cancellation/);
    assert.equal(h.metrics.calls,1);
    const cut=harness(protocol,true,()=>toolResponse(protocol,true,{cut:true}));
    await assert.rejects(cut.run());
    assert.equal(cut.resolutions,0);
    assert.equal(cut.metrics.calls,1);
  });
  test(protocol+' applies the three-request limit and keeps both previous rounds',async()=>{
    const h=harness(protocol,false,n=>toolResponse(protocol,false,{prefix:'round'+n}));
    await assert.rejects(h.run(),{code:'tool_round_limit'});
    assert.equal(h.resolutions,2);
    assert.equal(h.metrics.calls,3);
    const last=h.requests.at(-1).body;
    assert.equal(last.tools,undefined);
    const history=last.contents??last.messages;
    assert.equal(history.length,protocol==='openai-compatible'?7:5);
  });
}

test('Gemini preserves a single ID-less call without inventing a provider ID',async()=>{
  let sent=0;
  const request={protocol:'gemini-native',stream:true,signal:new AbortController().signal,
    url:new URL('https://fixture.invalid/v1'),model:'fixture',key:'fixture-key',transport:async(_url,init)=>{
      if(++sent===1)return sse([{candidates:[{content:{parts:[{functionCall:{name:'lookup',args:{query:'中文'}}}]},finishReason:'STOP'}]}]);
      const result=JSON.parse(init.body).contents.at(-1).parts[0].functionResponse;
      assert.deepEqual(result,{name:'lookup',response:{ok:true}});
      return finalResponse('gemini-native',true,false);
    }};
  const reply=await runToolTurns(request,tools,async ([call])=>{
    assert.equal(call.id,undefined);
    return [{callId:call.callId,value:{ok:true}}];
  },()=>{});
  assert.equal(reply,'完成');
  assert.equal(sent,2);
});

test('rejects mismatched result IDs without starting the next request',async()=>{
  const h=harness('openai-compatible',false,()=>toolResponse('openai-compatible',false),{
    resolve:()=>[{callId:'unknown',value:{}}]
  });
  await assert.rejects(h.run(),{code:'invalid_tool_results'});
  assert.equal(h.metrics.calls,1);
});

test('OpenAI SSE permits only argument continuations with a null type on established functions',async()=>{
  const protocol='openai-compatible';
  const args=inputs.map(value=>JSON.stringify(value));
  const header=args.map((s,index)=>({index,...openCall('id-'+index,s.slice(0,5))}));
  const tail=[1,0].map(index=>({index,type:null,function:{arguments:args[index].slice(5)}}));
  const frame=tool_calls=>({choices:[{delta:{tool_calls}}]});
  function attempt(first,rest,finish='tool_calls'){
    return harness(protocol,true,n=>n===1?sse([frame(first),frame(rest),{choices:[{finish_reason:finish}]},'[DONE]']):finalResponse(protocol,true,true));
  }
  for(const [first,rest,finish] of [
    [tail,header], [header,[{...tail[0],index:2}]], [header,[{...tail[0],id:'other'}]],
    [header,[{...tail[0],function:{...tail[0].function,name:'lookup'}}]],
    [header,[{...tail[0],extra:true}]], [header,[{...tail[0],function:{arguments:1}}]],
    [header,[{...tail[0],function:{arguments:''}}]], [header,[{...tail[0],type:'other'}]],
    [[header[0],{...header[1],type:undefined}],tail],
    [[header[0],{...header[1],id:undefined}],tail],
    [[header[0],{...header[1],function:{arguments:'{}'}}],tail],
    [header,[...tail,{index:0,id:'new'}]],
    [header,[...tail,{index:1,function:{name:'other'}}]],
    [header,tail,'stop']
  ]){
    const h=attempt(first,rest,finish);
    await assert.rejects(h.run(),e=>e.code==='invalid_upstream_reply');
    assert.equal(h.resolutions,0);
    assert.equal(h.requests.length,1);
  }
  const ok=attempt(header,tail);
  assert.equal(await ok.run(),'完成');
  assert.equal(ok.resolutions,1);
  assert.equal(ok.requests.length,2);
});

const correction=()=>({correctArguments:true,trace:new ModelTrace(),messages:[
  {role:'system',content:'Use the available tools.'},{role:'user',content:'Synthetic request.'}
]});
for(const stream of [false,true])test('Reject the whole malformed batch before correcting it once, stream='+stream,async()=>{
  const p='openai-compatible';
  const h=harness(p,stream,n=>n<=2?toolResponse(p,stream,{bad:n===1}):finalResponse(p,stream,true));
  Object.assign(h.request,correction());
  assert.equal(await h.run(),'完成');
  assert.equal(h.resolutions,1);
  assert.equal(h.metrics.calls,3);
  assert.equal(h.metrics.actualUsage.total,30);
  assert.deepEqual(h.request.trace.rounds[0].rejection,{tool:'lookup',reason:'json'});
  assert.deepEqual(h.request.trace.rounds.map(r=>r.receipts),[0,2,0]);
  assert.equal(h.requests[1].body.messages.length,2);
  assert.doesNotMatch(JSON.stringify(h.requests[2].body),/rejected batch/);
});
test('Never retry a failure from inside the executor',async()=>{
  const h=harness('openai-compatible',false,()=>toolResponse('openai-compatible',false),
    {resolve(){throw new DirectFailure('invalid_tool_arguments');}});
  Object.assign(h.request,correction());
  await assert.rejects(h.run(),{code:'invalid_tool_arguments'});
  assert.equal(h.resolutions,1);
  assert.equal(h.metrics.calls,1);
});
test('A correction keeps earlier receipts and cannot replay a completed tool with a new ID',async()=>{
  const executed=[],packets=[];
  const script=['lookup','other','lookup'];
  const transport=async(url,init)=>{
    const i=packets.length;
    packets.push(JSON.parse(init.body));
    const call=openCall('new'+i,i===1?'{}':JSON.stringify(inputs[0]));
    call.function.name=script[i];
    return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[call]}}]});
  };
  await assert.rejects(runToolTurns({...correction(),url:new URL('https://fixture.invalid/v1'),model:'fixture',key:'fixture-key',
    signal:AbortSignal.timeout(5000),stream:false,transport},[...tools,{...tools[0],name:'other'}],async calls=>calls.map(c=>{
      executed.push(c.name);
      return {callId:c.callId,value:{status:'already completed'}};
    }),()=>{}),{code:'tool_not_registered'});
  assert.deepEqual(executed,['lookup']);
  assert.deepEqual(packets[2].tools.map(t=>t.function.name),['other']);
  assert.match(JSON.stringify(packets[2].messages),/already completed/);
});
for(const registered of [false,true])test('Reject malformed arguments without exposing '+(registered?'plugin identifiers':'unknown names'),async()=>{
  const name=registered?'sp_ext_PRIVATE':'UNTRUSTED_PRIVATE';
  const packets=[],options=correction();
  const transport=async(url,init)=>{
    packets.push(JSON.parse(init.body));
    if(packets.length>1)return finalResponse('openai-compatible',false,true);
    const call=openCall('untrusted-id','{PRIVATE');
    call.function.name=name;
    return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[call]}}]});
  };
  const result=runToolTurns({...options,url:new URL('https://fixture.invalid/v1'),model:'fixture',key:'fixture-key',
    signal:AbortSignal.timeout(5000),stream:false,transport},registered?[{...tools[0],name}]:tools,
    async()=>assert.fail('No tool should run'),()=>{});
  await assert.rejects(result,{code:'invalid_tool_arguments'});
  assert.equal(packets.length,registered?2:1);
  assert.deepEqual(options.trace.rounds[0].rejection,registered?{tool:'plugin',reason:'json'}:{reason:'json'});
  assert.doesNotMatch(JSON.stringify([options.trace.rounds,packets[1]?.messages]),/PRIVATE|untrusted-id/);
});
test('A duplicate in the corrected batch rejects both copies before execution',async()=>{
  const h=harness('openai-compatible',false,n=>{
    if(n===1)return toolResponse('openai-compatible',false,{bad:true});
    const calls=['one','two'].map(id=>openCall(id,JSON.stringify(inputs[0])));
    return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:calls}}]});
  });
  Object.assign(h.request,correction());
  await assert.rejects(h.run(),{code:'invalid_tool_arguments'});
  assert.equal(h.resolutions,0);
  assert.equal(h.metrics.calls,2);
  assert.deepEqual(h.request.trace.rounds[1].rejection,{tool:'lookup',reason:'duplicate'});
});
import {amberInvitation} from '../dist/core/app-mcp.js';
for(const args of ['null','"{}"','[]','[1]'])test((args==='[1]'?'Private Amber rejects nonempty arguments after one correction: ':'Private Amber invitation accepts an empty envelope once after discovery: ')+args,async()=>{
  const packets=[],executed=[];
  const transport=async(url,init)=>{
    const n=packets.push(JSON.parse(init.body));
    const call=openCall('op'+n,n===1?'{"packages":["game"]}':args);
    call.function.name=n===1?'use_package':'invite_amber';
    return n===3&&args!=='[1]'?finalResponse('openai-compatible',false,true):
      Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[call]}}]});
  };
  const result=runToolTurns({...correction(),url:new URL('https://fixture.invalid/v1'),model:'fixture',key:'fixture-key',
    signal:AbortSignal.timeout(5000),stream:false,transport},[amberInvitation],async calls=>calls.map(c=>{
      executed.push(c.arguments);return {callId:c.callId,value:{status:'pending_delivery'}};
    }),()=>{},{},()=>['invite_amber'],new Set());
  if(args==='[1]'){
    await assert.rejects(result,{code:'invalid_tool_arguments'});
    assert.deepEqual(executed,[]);
    assert.equal(packets.length,3);
    return;
  }
  assert.equal(await result,'完成');
  assert.deepEqual(executed,[{}]);
  assert.equal(packets.length,3);
  assert.equal(packets[2].messages.find(m=>m.tool_calls?.[0].id==='op2').tool_calls[0].function.arguments,'{}');
});

import {AgentBudget,AgentGate} from '../dist/core/agent-resources.js';
for(const protocol of protocols)test('Private chat finishes with prior results when tool slots run out '+protocol,async()=>{
  const h=harness(protocol,false,n=>n===1?toolResponse(protocol,false):finalResponse(protocol,false,true),
    {resolve:calls=>{
      budget.batch(calls);
      return calls.map(c=>({callId:c.callId,value:{status:'found'}}));
    }});
  const budget=new AgentBudget(new AgentGate({toolCalls:2}).limits,h.controller,true,0,true);
  Object.assign(h.request,{agentBudget:budget,replyBudget:budget,messages:[{role:'system',content:'Reply in JSON.'},{role:'user',content:'Check.'}]});
  try{
    assert.equal(await h.run(),'完成');
    assert.equal(h.resolutions,1);
    assert.equal(h.requests.length,2);
    assert.equal(h.requests[1].body.tools,undefined);
    assert.match(JSON.stringify(h.requests[1].body),/found/);
    assert.deepEqual(h.metrics.rounds[1].tools,[]);
    assert.equal(budget.diagnostics().finalReason,'agent_tool_limit');
  }finally{budget.close();}
});

test('Over-budget batch is never partially dispatched and a text-only retry cannot execute tools',async()=>{
  const protocol='openai-compatible';
  const h=harness(protocol,false,n=>toolResponse(protocol,false,{prefix:'batch'+n}));
  const budget=new AgentBudget(new AgentGate({toolCalls:1}).limits,h.controller,true,0,true);
  Object.assign(h.request,{agentBudget:budget,replyBudget:budget,messages:[{role:'system',content:'Reply in JSON.'},{role:'user',content:'Check.'}]});
  try{
    await assert.rejects(h.run(),{code:'unexpected_tool_call',status:429});
    assert.equal(h.resolutions,0);
    assert.equal(h.requests.length,2);
    assert.equal(h.requests[1].body.tools,undefined);
  }finally{budget.close();}
});
test('Low token headroom sends a single text-only request without charging for a discarded tool draft',async()=>{
  const protocol='openai-compatible';
  const h=harness(protocol,false,()=>finalResponse(protocol,false,true));
  const budget=new AgentBudget(new AgentGate({tokens:6000}).limits,h.controller,true,0,true);
  Object.assign(h.request,{agentBudget:budget,replyBudget:budget,messages:[{role:'system',content:'Reply in JSON.'},{role:'user',content:'Check.'}]});
  try{
    assert.equal(await h.run(),'完成');
    assert.equal(h.requests.length,1);
    assert.equal(h.requests[0].body.tools,undefined);
    assert.equal(budget.diagnostics().finalReason,'agent_token_limit');
    assert.equal(budget.diagnostics().usedTokens,10);
  }finally{budget.close();}
});

for(const protocol of protocols)test('Private chat closes business rounds with one bounded text correction '+protocol,async()=>{
  const h=harness(protocol,false,n=>n<=3?toolResponse(protocol,false,{prefix:'round'+n}):finalResponse(protocol,false,true),
    {resolve:calls=>{
      budget.batch(calls);
      return calls.map(c=>({callId:c.callId,value:{status:'confirmed'}}));
    }});
  const budget=new AgentBudget({...new AgentGate().limits,modelCalls:5},h.controller,true,0,true);
  Object.assign(h.request,{agentBudget:budget,replyBudget:budget,messages:[{role:'system',content:'Reply in JSON.'},{role:'user',content:'Check.'}]});
  try{
    assert.equal(await h.run(),'完成');
    assert.equal(h.resolutions,2);
    assert.equal(h.requests.length,4);
    for(const {body} of h.requests.slice(2)){
      assert.equal(body.tools,undefined);
      assert.match(JSON.stringify(body),/No further tools/);
      assert.match(JSON.stringify(body),/confirmed/);
      assert.doesNotMatch(JSON.stringify(body),/round3-/);
    }
    assert.match(JSON.stringify(h.requests[3].body),/was not executed/);
    assert.equal(budget.diagnostics().toolCalls,4);
    assert.equal(budget.diagnostics().finalReason,'tool_round_limit');
  }finally{budget.close();}
});
test('A second forbidden tool request after business rounds is never executed or retried',async()=>{
  const h=harness('openai-compatible',false,n=>toolResponse('openai-compatible',false,{prefix:'round'+n}));
  const budget=new AgentBudget({...new AgentGate().limits,modelCalls:5},h.controller,true,0,true);
  Object.assign(h.request,{agentBudget:budget,replyBudget:budget,messages:[{role:'system',content:'Reply in JSON.'}]});
  try{
    await assert.rejects(h.run(),{code:'tool_round_limit',status:429});
    assert.equal(h.resolutions,2);
    assert.equal(h.requests.length,4);
  }finally{budget.close();}
});

test('Account shopping discovery and two read batches close on call five without executing an unoffered order',async()=>{
  const controller=new AbortController();
  const budget=new AgentBudget({...new AgentGate().limits,modelCalls:5},controller,true,0,true);
  const definitions=['read_shopping_orders','browse_shopping','place_shopping_order'].map(name=>({
    name,description:name,inputSchema:{type:'object',properties:{}},validateArguments:()=>true
  }));
  const packets=[],executed=[];
  const script=[['use_package'],['read_shopping_orders','browse_shopping'],['browse_shopping','browse_shopping'],['place_shopping_order']];
  const transport=async(_,req)=>{
    const step=script[packets.length];
    packets.push(JSON.parse(req.body));
    const message=step?{role:'assistant',tool_calls:step.map((name,i)=>({id:'c'+packets.length+'_'+i,type:'function',
      function:{name,arguments:JSON.stringify(name==='use_package'?{packages:['presents']}:{})}}))}:{role:'assistant',content:'{"reply":"Checked."}'};
    return Response.json({choices:[{message,finish_reason:step?'tool_calls':'stop'}]});
  };
  try{
    const reply=await runToolTurns({url:new URL('https://fixture.invalid/v1'),model:'fixture',key:'synthetic',stream:false,
      messages:[{role:'system',content:'Reply in JSON.'},{role:'user',content:'Check.'}],agentBudget:budget,replyBudget:budget,
      signal:controller.signal,transport},definitions,async calls=>{
        budget.batch(calls);
        return calls.map(c=>{executed.push(c.name);return {callId:c.callId,value:{status:'found'}};});
      },()=>{},{},()=>definitions.map(t=>t.name),new Set(),calls=>budget.batch(calls));
    assert.equal(JSON.parse(reply).reply,'Checked.');
    assert.deepEqual(executed,script[1].concat(script[2]));
    assert.equal(packets.length,5);
    assert.equal(budget.diagnostics().toolCalls,5);
    assert.equal(packets[3].tools,undefined);
    assert.equal(packets[4].tool_choice,'none');
    assert.equal(packets[4].messages.filter(m=>m.role==='tool').length,5);
  }finally{budget.close();}
});
