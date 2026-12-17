import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {target} from '../dist/b1/client.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';

const name='get_calendar_events',id='provider-1',args={startDate:'2026-12-17',endDate:'2026-12-17'};
const text='{"reply":"Calendar checked."}';
const protocols=['openai-compatible','gemini-native','anthropic-native'];
function mock(protocol,stream,first,missing){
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

async function harness(t,protocol,stream){
  const policy=new AppToolPolicy(()=>0),owner={id:'fixture',expiresAt:3600000};
  policy.setEnabled(owner,true);
  const binding=policy.bind(owner,crypto.randomUUID(),'synthetic-f3-calendar');
  const ref=policy.confirm(owner,policy.challenge(owner,binding,'calendar.read').challengeId).reference;
  const tools=policy.definitions(owner,ref).map(d=>({...d,validateArguments:v=>policy.validateArguments(d.name,v)}));
  const requests=[];
  let mode;
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const data of req)body+=data;
    requests.push({path:req.url,body:JSON.parse(body)});
    if(mode==='timeout')return;
    res.writeHead(mode==='503'?503:200,{'content-type':stream?'text/event-stream':'application/json'});
    res.end(mock(protocol,stream,mode!=='plain'&&(requests.length===1||mode==='repeat'),mode==='missing'));
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const url=target('https://provider.example/custom/',protocol,'fixture',stream);
  return async(run,kind='calendar')=>{
    requests.length=0;
    mode=kind;
    let reads=0,metrics;
    const start=performance.now();
    const task=run({url,protocol,stream,model:'fixture',key:'synthetic',parameters:{},
      signal:kind==='timeout'?AbortSignal.timeout(150):new AbortController().signal,
      messages:[{role:'system',content:'Use the calendar.'},{role:'user',content:'Today?'}],
      transport:(address,options)=>fetch('http://127.0.0.1:'+server.address().port+address.pathname+address.search,
        {...options,redirect:'error'})},tools,async calls=>{
      assert.equal(calls.length,1);
      reads++;
      return [{callId:kind==='wrong'?'other':calls[0].callId,value:{status:'empty',data:{events:[]},truncated:false}}];
    },value=>{metrics=value;},{},()=>tools.map(d=>d.name));
    if(['503','repeat','wrong','timeout'].includes(kind))await assert.rejects(task);
    else assert.equal(await task,text);
    const elapsed=performance.now()-start;
    const single=['plain','503','wrong','timeout'].includes(kind);
    assert.equal(requests.length,single?1:2);
    assert.equal(metrics.calls,requests.length);
    assert.equal(reads,['plain','503','timeout'].includes(kind)?0:1);
    for(const request of requests)assert.match(request.path,/^\/custom\//);
    if(kind==='missing')assert.equal(metrics.actualUsage,undefined);
    if(kind==='calendar'){
      assert.equal(metrics.actualUsage.input,14);
      assert.equal(metrics.actualUsage.output,6);
      const second=requests[1].body;
      if(run!==runToolTurns)assert.equal(second.tools,undefined);
      assert.equal(JSON.stringify(second).split('Use the calendar.').length,2);
      assert.equal(JSON.stringify(second).split(id).length,3);
      if(protocol!=='openai-compatible')assert.match(JSON.stringify(second),/fixture-signature/);
    }
    return {elapsed,bytes:Buffer.byteLength(JSON.stringify(requests[0].body.tools)),requests:structuredClone(requests)};
  };
}

const bench=process.env.SNOW_F3_BENCH;
if(bench){
  test('F3 isolated HTTP benchmark',async t=>{
    const before=process.memoryUsage();
    const run=bench==='sdk'?(await import('../dist/b1/sdk-calendar.js')).runCalendar:runToolTurns;
    const rows=[];
    for(const protocol of protocols){
      const sample=await harness(t,protocol,true);
      await sample(run);
      const times=[];
      let bytes;
      for(let i=0;i<30;i++){
        const result=await sample(run);
        times.push(result.elapsed);
        bytes=result.bytes;
      }
      times.sort((a,b)=>a-b);
      rows.push([protocol,bytes,times[14].toFixed(2),times[28].toFixed(2)]);
    }
    const after=process.memoryUsage();
    console.log(bench,JSON.stringify(rows),'RSS',after.rss-before.rss,'heap',after.heapUsed-before.heapUsed);
  });
}else{
  for(const protocol of protocols)for(const stream of [false,true]){
    test('F3 HTTP '+protocol+(stream?' SSE':' JSON'),async t=>{
      const sample=await harness(t,protocol,stream);
      const {runCalendar}=await import('../dist/b1/sdk-calendar.js');
      const baseline=await sample(runToolTurns);
      const pilot=await sample(runCalendar);
      assert.ok(baseline.requests[1].body.tools);
      const continuation={...baseline.requests[1].body};
      delete continuation.tools;
      assert.deepEqual(pilot.requests[1].body,continuation);
      assert.ok(pilot.bytes<baseline.bytes);
      for(const mode of ['plain','missing','wrong','repeat','503','timeout'])await sample(runCalendar,mode);
    });
  }
}
