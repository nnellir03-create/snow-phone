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
