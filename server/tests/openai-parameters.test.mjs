import test from 'node:test';
import assert from 'node:assert/strict';
import {runToolTurns} from '../dist/b1/tool-turns.js';

const parameters={max_tokens:700,temperature:0.6,top_p:0.8,frequency_penalty:0,presence_penalty:0};
function request(host,model,transport){
  return runToolTurns({url:new URL('https://'+host+'/v1/chat/completions'),model,parameters,
    signal:new AbortController().signal,stream:false,key:'synthetic',transport},[],async()=>[],()=>{});
}
for(const [host,model,modern] of [
  ['api.openai.com','gpt-6.3-astra',true],['api.openai.com','o3-mini',true],
  ['api.openai.com','gpt-4o',false],['api.openai.com.example.org','gpt-6.3-astra',false]
])test(host+' '+model,async()=>{
  let sent;
  await request(host,model,async(_,init)=>{
    sent=JSON.parse(init.body);
    return Response.json({choices:[{message:{content:'OK'},finish_reason:'stop'}]});
  });
  const {messages,stream,model:wireModel,...options}=sent;
  assert.equal(wireModel,model);
  assert.deepEqual(options,modern?{max_completion_tokens:700}:parameters);
});

test('tool turns retain HTTP status and allowlisted parameter details',async()=>{
  await assert.rejects(request('api.openai.com','gpt-5',async()=>Response.json({
    error:{code:'unsupported_parameter',param:'temperature',message:'private text'}
  },{status:400})),{upstream:{upstreamStatus:400,upstreamCode:'unsupported_parameter',upstreamParam:'temperature'}});
});

for(const stream of [false,true])test('Gemini tool signature follows only the original call '+stream,async()=>{
  const packets=[];
  const call={type:'function',id:'first',function:{name:'get_local_time',arguments:'{}'},
    extra_content:{google:{thought_signature:'signed-test',ignored:'private'},other:'private'}};
  const transport=async(_,req)=>{
    packets.push(JSON.parse(req.body));
    const first=packets.length===1,finish_reason=first?'tool_calls':'stop';
    const message=first?{tool_calls:[{index:0,...call}]}:{content:'OK'};
    if(!stream)return Response.json({choices:[{message,finish_reason}]});
    return new Response('data: '+JSON.stringify({choices:[{delta:message,finish_reason}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  };
  const tool={name:'get_local_time',description:'Read time.',inputSchema:{type:'object'},validateArguments:()=>true};
  await runToolTurns({url:new URL('https://11lab.cn/v1/chat/completions'),model:'ais-gemini-3.8-flash',stream,
    key:'synthetic',signal:AbortSignal.timeout(5000),transport},[tool],async([c])=>[{callId:c.callId,value:{time:'12:00'}}],()=>{});
  assert.equal(packets.length,2);
  assert.deepEqual(packets[1].messages.at(-2).tool_calls[0].extra_content,{google:{thought_signature:'signed-test'}});
  assert.equal(packets[1].messages.at(-1).tool_call_id,'first');
});

const clock={name:'get_local_time',description:'Read time.',inputSchema:{type:'object',properties:{}},validateArguments:a=>Object.keys(a).length===0};
const item={type:'function_call',id:'fc_item',call_id:'call_clock',name:clock.name,arguments:'{}'};
const reasoning={type:'reasoning',summary:[],encrypted_content:'opaque-fixture'};
const answer={type:'message',role:'assistant',content:[{type:'output_text',text:'OK'}]};
const event=data=>'event: '+data.type+'\ndata: '+JSON.stringify(data)+'\n\n';
const sse=data=>new Response(data,{headers:{'content-type':'text/event-stream'}});
function sol(stream,transport,run,metrics=()=>{},model='gpt-6.2-sol'){
  return runToolTurns({url:new URL('https://api.openai.com/v1/chat/completions'),model,parameters,stream,
    signal:AbortSignal.timeout(5000),key:'synthetic',transport,messages:[{role:'system',content:'Read the time.'},{role:'user',content:'When?'}]},
    [clock],run,metrics,{images:[{messageIndex:0,mimeType:'image/png',base64:'AA=='}]});
}
for(const stream of [false,true])test('Official Sol uses stateless Responses with one verified tool result '+stream,async()=>{
  let ran=0,metrics;
  const packets=[];
  const reply=await sol(stream,async(url,req)=>{
    assert.equal(url.href,'https://api.openai.com/v1/responses');
    const n=packets.push(JSON.parse(req.body));
    const response={status:'completed',output:n===1?[reasoning,item]:[answer],usage:{input_tokens:8,output_tokens:2,total_tokens:10}};
    return stream?sse(event({type:'response.output_item.done',item})+event({type:'response.completed',response})):Response.json(response);
  },async([c])=>{ran++;assert.equal(c.id,item.call_id);return [{callId:c.callId,value:{time:'12:00'}}];},m=>metrics=m);
  assert.equal(reply,'OK');
  assert.equal(ran,1);
  assert.equal(packets.length,2);
  assert.equal(metrics.actualUsage.total,20);
  const [first,next]=packets;
  assert.equal(first.store,false);
  assert.equal(first.max_output_tokens,700);
  assert.equal(first.input[1].content[1].image_url,'data:image/png;base64,AA==');
  assert.equal(first.tools[0].name,clock.name);
  assert.equal(first.tools[0].strict,false);
  assert.deepEqual(next.input.slice(-3),[reasoning,{type:'function_call',call_id:item.call_id,name:item.name,arguments:'{}'},
    {type:'function_call_output',call_id:item.call_id,output:'{"time":"12:00"}'}]);
  for(const k of ['messages','temperature','max_tokens','max_completion_tokens','previous_response_id'])assert.ok(!(k in next));
});
test('Responses fragments cannot dispatch a tool on disconnect',async()=>{
  let ran=0;
  await assert.rejects(sol(true,async()=>sse(event({type:'response.output_item.done',item})),async()=>{ran++;return []}),
    {code:'provider_stream_incomplete'});
  assert.equal(ran,0);
});
test('HTTP 400 keeps only known categories and public parameter roots',async()=>{
  for(const [code,param,expected] of [[null,'tools[0].parameters.privateText',{upstreamCode:'invalid_request_error',upstreamParam:'tools'}],
    ['privateText','privateText',{upstreamCode:'invalid_request_error'}]]){
    await assert.rejects(request('api.openai.com','gpt-5',async()=>Response.json({
      error:{type:'invalid_request_error',code,param,message:'privateText synthetic'}},{status:400})),err=>{
      assert.deepEqual(err.upstream,{upstreamStatus:400,...expected});
      assert.doesNotMatch(JSON.stringify(err),/privateText|synthetic/);
      return true;
    });
  }
});
test('HTTP 503 is never retried',async()=>{
  let calls=0;
  await assert.rejects(sol(false,async()=>{calls++;return new Response(null,{status:503});},async()=>[]),{code:'upstream_failed'});
  assert.equal(calls,1);
});

test('Third-party GPT-6 tools stay on Chat Completions',async()=>{
  const url=new URL('https://11lab.cn/v1/chat/completions');
  const result=await runToolTurns({url,model:'gpt-6.2-sol',stream:false,key:'synthetic',signal:AbortSignal.timeout(5000),
    transport:async(actual,req)=>{
      assert.equal(actual.href,url.href);
      assert.equal(JSON.parse(req.body).tools[0].function.name,clock.name);
      return Response.json({choices:[{message:{content:'OK'},finish_reason:'stop'}]});
    }},[clock],async()=>[],()=>{});
  assert.equal(result,'OK');
});
for(const status of ['incomplete','failed'])test('No tool dispatch from '+status+' Responses output',async()=>{
  let ran=0;
  await assert.rejects(sol(false,async()=>Response.json({status,output:[item]}),async()=>{ran++;return []}),
    {code:status==='incomplete'?'upstream_output_truncated':'invalid_upstream_reply'});
  assert.equal(ran,0);
});
test('Malformed 400 does not echo provider text',async()=>{
  await assert.rejects(request('11lab.cn','fixture',async()=>new Response('privateText',{status:400})),
    {upstream:{upstreamStatus:400,upstreamCode:'unclassified'}});
});

test('Responses commentary is excluded from final private text',async()=>{
  const commentary={...answer,phase:'commentary',content:[{type:'output_text',text:'Working...'}]};
  const result=await sol(false,async()=>Response.json({status:'completed',output:[commentary,{...answer,phase:'final_answer'}]}),async()=>[]);
  assert.equal(result,'OK');
});
test('Phone displays the safe 400 category and field without echoing a provider message',async()=>{
  const {readFileSync}=await import('node:fs');
  const {runInNewContext}=await import('node:vm');
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const format=runInNewContext(html.slice(html.indexOf('function textRequestFailure('),html.indexOf('const chatReplyLanguages='))+'\ntextRequestFailure');
  const text=format({message:'upstream_failed',requestId:'fixture',detail:{upstreamStatus:400,upstreamCode:'invalid_function_parameters',
    upstreamParam:'tools',message:'privateText'}});
  assert.match(text,/HTTP 400.*invalid_function_parameters \/ tools.*fixture/);
  assert.doesNotMatch(text,/privateText/);
});
