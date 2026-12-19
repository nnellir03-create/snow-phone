import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {AgentTask} from '../dist/core/agent-task.js';
import {AgentBudget,AgentGate} from '../dist/core/agent-resources.js';
import {taskRunner} from '../dist/b1/sdk-single-tool.js';
import {target} from '../dist/b1/client.js';
import {mock} from './sdk-provider.mjs';

const identity={owner:'test',role:'synthetic',binding:'bound',revision:1,turn:'turn',attempt:'a'};
const price={unit:7,cap:21};
const names=['get_garden_status','get_garden_tasks'];
const definitions=names.map(name=>({name,description:'Read the authorized garden record.',
  inputSchema:{type:'object',properties:{},additionalProperties:false},validateArguments:v=>!Object.keys(v).length}));
function invalid(raw,protocol,stream,mode){
  if(mode==='cut')return raw.slice(0,stream?-13:-1);
  const frames=stream?raw.trim().split('\n\n').map(v=>v.slice(6)).filter(v=>v!=='[DONE]').map(v=>JSON.parse(v)):[JSON.parse(raw)];
  const f=frames[0];
  const list=f.choices?(f.choices[0].message??f.choices[0].delta).tool_calls:
    f.candidates?f.candidates[0].content.parts:stream?[frames[2].content_block]:f.content;
  const other=structuredClone(list.at(-1)),extra=mode==='bad'?{extra:1}:{};
  if(other.function){other.id='extra';if(stream)other.index=1;other.function.arguments=JSON.stringify(extra);}
  else if(other.functionCall)Object.assign(other.functionCall,{id:'extra',args:extra});
  else Object.assign(other,{id:'extra',input:extra});
  if(stream&&protocol==='anthropic-native')frames.splice(4,0,{type:'content_block_start',index:2,content_block:other},{type:'content_block_stop',index:2});
  else list.push(other);
  if(!stream)return JSON.stringify(f);
  return frames.map(v=>'data: '+JSON.stringify(v)+'\n\n').join('')+(f.choices?'data: [DONE]\n\n':'');
}
for(const protocol of ['openai-compatible','gemini-native','anthropic-native'])for(const stream of [false,true]){
  test('F305A whole round '+protocol+' '+(stream?'SSE':'JSON'),async t=>{
    let mode,requests;
    const server=createServer(async(req,res)=>{
      let data='';for await(const chunk of req)data+=chunk;
      const i=requests.push(JSON.parse(data))-1;
      const read=mode!=='plain'&&(i===0||i===1&&mode!=='one'||mode==='third');
      let raw=mock(protocol,stream,read,mode==='missing',{name:names[mode==='repeat'?0:i%2],
        args:{},id:'call-'+(mode==='id'?0:i),text:'Complete'});
      if(['cut','double','bad'].includes(mode))raw=invalid(raw,protocol,stream,mode);
      res.writeHead(200,{'content-type':stream?'text/event-stream':'application/json'});res.end(raw);
    }).listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{server.closeAllConnections();server.close();});
    for(const [kind,count,tools,success] of [['plain',1,0,true],['one',2,1,true],['two',3,2,true],['missing',3,2,true],
      ['double',1,0],['bad',1,0],['cut',1,0],['third',3,2],['repeat',2,1],['id',2,1],['revoked',1,1],['before-send',1,1],['denied',0,0],
      ['funds',1,0],['wrong',1,1],['throw',1,1]]){
      mode=kind;requests=[];
      const controller=new AbortController(),signal=controller.signal;
      const task=new AgentTask(identity,signal,{unit:7,cap:mode==='denied'?1:mode==='funds'?7:21});
      const budget=new AgentBudget(new AgentGate().limits,controller);
      const calls=[];let metrics,revoked=false;
      const reserve=budget.model.bind(budget);
      budget.model=(...args)=>{reserve(...args);if(kind==='before-send'&&calls.length)revoked=true;};
      try{
        const result=taskRunner(task)({protocol,stream,url:target('https://mock.example/',protocol,'test',stream),
          model:'test',key:'synthetic',parameters:{},messages:[{role:'user',content:'Read the garden.'}],
          agentBudget:budget,signal,transport:(_,options)=>fetch('http://127.0.0.1:'+server.address().port,options)},definitions,
        async ([call])=>{
          calls.push(call.name);if(kind==='revoked')revoked=true;budget.batch([call]);
          if(mode==='throw')throw Error('Stop');
          return [{callId:mode==='wrong'?'bad':call.callId,value:{status:'ok',marker:'verified-'+calls.length}}];
        },v=>metrics=v,{},()=>revoked?[names[1]]:names);
        if(success)assert.equal(await result,'Complete');else await assert.rejects(result,kind);
        assert.equal(requests.length,count,kind);assert.equal(metrics.calls,count,kind);
        assert.equal(task.summary.dispatches,count);assert.equal(task.summary.reserved,count*7);
        const unknown=mode==='missing'||(mode==='cut'&&(!stream||protocol==='gemini-native'));
        assert.equal(task.summary.billed,unknown?null:count*7,mode);
        assert.equal(calls.length,tools,kind);assert.equal(task.phase,success?'success':'failed');
        if(kind==='missing')assert.deepEqual(task.summary.usage,[null,null,null]);
        if(kind==='two'){
          assert.deepEqual(calls,names);assert.equal(requests[2].tools,undefined);
          assert.match(JSON.stringify(requests[1]),/verified-1/);
          assert.match(JSON.stringify(requests[2]),/verified-2/);
          if(protocol!=='openai-compatible')assert.match(JSON.stringify(requests[2]),/fixture-signature/);
        }
      }finally{budget.close();}
    }
  });
}
test('F305A inclusive deadlines, no late dispatch or duplicate settlement',()=>{
  let now=0;
  const make=()=>new AgentTask(identity,new AbortController().signal,price,45000,()=>now);
  const queued=make();now=5000;assert.throws(()=>queued.startRun());
  now=0;const task=make();task.startRun();const row=task.reserve();
  now=20000;assert.throws(()=>task.dispatch(row));assert.equal(task.summary.dispatches,0);
  now=0;const total=make();total.startRun();total.reserve();now=19000;total.reserve();now=38000;
  const last=total.reserve();now=45000;assert.throws(()=>total.dispatch(last));
  for(const committed of [false,true]){
    const write=make();write.startRun();write.dispatch(write.reserve());write.action({name:'write',arguments:{},callId:'0:0'});
    write.confirming();write.permit();if(committed)write.receipt(true);
    assert.equal(write.finish('cancelled'),committed?'partial':'unknown');
    assert.equal(write.finish('success'),committed?'partial':'unknown');
    assert.equal(write.summary.billed,null);assert.equal(write.summary.reserved,7);
    assert.throws(()=>write.reserve());
  }
});

test('F305A late usage cannot dispatch or erase a cancellation',()=>{
  const controller=new AbortController();
  const task=new AgentTask(identity,controller.signal,price);
  task.startRun();
  const row=task.reserve();task.dispatch(row);
  controller.abort();task.finish('cancelled');
  task.observe(row,{input:12});task.observe(row,{output:3});
  assert.equal(task.summary.billed,null);
  assert.deepEqual(task.summary.usage,[{input:12,output:3}]);
  assert.equal(task.summary.reserved,7);assert.equal(task.summary.dispatches,1);
  assert.throws(()=>task.reserve());assert.equal(task.phase,'cancelled');
});
