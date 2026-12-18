import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {setTimeout as pause} from 'node:timers/promises';
import {AgentGate} from '../dist/core/agent-resources.js';

// Opt-in only. Use the real Fastify session, permissions, bridge and model transport.
export async function pressure(t,{fixture,bridge,events,receipt}){
  let gate,peak=0,queue=0,http=0,reads=0,mode='',hold;
  const cycles=Number(process.env.SNOW_F309_CYCLES??1);
  assert.ok([1,2,3].includes(cycles));
  const active=new Set(),original=AgentGate.prototype.acquire;
  t.mock.method(AgentGate.prototype,'acquire',async function(role,...args){
    gate=this;
    const pending=original.call(this,role,...args);
    peak=Math.max(peak,this.counts.active);
    queue=Math.max(queue,this.counts.queued);
    const release=await pending;
    assert.ok(!active.has(role));
    active.add(role);
    assert.equal(active.size,1);
    return ()=>{active.delete(role);release()};
  });
  const upstream=createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;
    const input=JSON.parse(raw);
    http++;
    if(hold)await hold.promise;
    if(mode==='fault'){res.writeHead(503);res.end();return}
    const read=input.tools?.length&&!input.messages.some(m=>m.role==='tool');
    const delta=read?{tool_calls:[{index:0,id:'lookup',type:'function',function:{
      name:'get_calendar_events',arguments:JSON.stringify({startDate:'2026-12-17',endDate:'2026-12-17'})
    }}]}:{content:JSON.stringify({reply:'Done'})};
    const frames=[{choices:[{delta,finish_reason:read?'tool_calls':'stop'}]},
      {choices:[],usage:{prompt_tokens:7,completion_tokens:3,total_tokens:10}}];
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.end(frames.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n');
  }).listen(0,'127.0.0.1');
  await once(upstream,'listening');
  t.after(()=>{hold?.resolve();upstream.closeAllConnections();upstream.close()});
  const {request,json,body,outbound,reference}=await fixture(t,'openai-compatible',{
    production:true,batches:[],respond:(data,signal)=>fetch('http://127.0.0.1:'+upstream.address().port,
      {method:'POST',body:JSON.stringify(data),signal})
  });
  const refs=[reference];
  for(let i=1;i<8;i++){
    const empty=await json('/app-tools/bindings',{clientInstanceId:randomUUID(),roleRef:i%2?'b':'a'});
    const challenge=await json('/app-tools/permissions/challenges',{reference:empty,permission:'calendar.read'});
    refs.push((await json('/app-tools/permissions',{challengeId:challenge.challengeId},'PUT')).reference);
  }
  const idle={active:0,queued:0};
  let times=[],counts={};
  async function send(connectionId){
    const start=performance.now();
    const response=await request('/private-chat',{...body,toolConnectionId:connectionId,turnId:randomUUID(),
      attemptId:randomUUID(),input:{current:{text:connectionId?'Check calendar':'Hi!'},history:[]}});
    let state;
    if(!response.ok)state=(await response.json()).error.code;
    else for await(const e of events(response)){
      if(e.event==='tool_request'){
        const r=receipt(e);r.result.value={status:'empty',data:{events:[]},truncated:false};
        assert.equal((await request(bridge+'/results',r)).status,200);reads++;
      }
      if(e.event==='done'){
        const expected=connectionId?2:1;
        assert.equal(e.data.calls,expected);
        assert.equal(e.data.actualUsage.total,10*expected);
        state='done';
      }
      if(e.event==='error')state=e.data.code;
    }
    assert.ok(state);
    times.push(performance.now()-start);
    counts[state]=(counts[state]??0)+1;
    return state;
  }
  async function wave(){
    const size=mode==='burst'||mode==='cancel'?8:mode==='steady'?4:1;
    const ids=await Promise.all(refs.slice(0,size).map(async ref=>(await json(bridge+'/connections',ref)).connectionId));
    const before=http,prior=reads;
    if(size===8)hold=Promise.withResolvers();
    const jobs=[send(ids[0])];
    if(size===8){
      const first=performance.now()+1500;
      while(http===before&&performance.now()<first)await pause(2);
      assert.equal(http-before,1);
    }
    jobs.push(...ids.slice(1).map(send));
    const all=Promise.all(jobs);
    if(hold){
      const until=performance.now()+1500;
      while((gate?.counts.queued!==4||http===before||times.length%8!==3)&&performance.now()<until)await pause(2);
      assert.equal(gate.counts.queued,4);
      if(mode==='cancel'){
        // Releasing the leader first would legitimately admit a still-live waiter.
        const cancel=async connectionId=>{
          const response=await request(bridge+'/cancel',{connectionId});
          assert.ok(response.ok);await response.text();
        };
        await Promise.all(ids.slice(1).map(cancel));
        assert.equal(gate.counts.queued,0);
        await cancel(ids[0]);
      }
      hold.resolve();hold=undefined;
    }
    const states=await all;
    if(size===8)assert.equal(states.filter(s=>s==='agent_queue_full').length,3);
    const ok=mode==='fault'||mode==='cancel'?0:Math.min(size,5);
    assert.equal(states.filter(s=>s==='done').length,ok);
    assert.equal(http-before,ok?2*ok:1);
    assert.equal(reads-prior,ok);
    assert.deepEqual(gate.counts,idle);
    assert.equal(active.size,0);
    // Node test mocks retain arguments, promises and AbortSignals unless cleared.
    AgentGate.prototype.acquire.mock.resetCalls();
    assert.equal(outbound.length,http);
    outbound.length=0;http=0;
    return ok?2*ok:1;
  }
  const sample=()=>({rss:process.memoryUsage().rss,heap:process.memoryUsage().heapUsed,
    handles:process._getActiveHandles().length,resources:process.getActiveResourcesInfo().length});
  const collect=async()=>{
    if(!global.gc)return;
    for(let i=0;i<2;i++){await pause(1);global.gc()}
    return sample();
  };
  let baseline;
  for(let cycle=1;cycle<=cycles;cycle++)for(const [name,n] of [['idle',0],['warm',5],['steady',30],['burst',10],['cancel',30],['fault',20],['recover',10],['drain',0]]){
    mode=name;times=[];counts={};peak=queue=0;
    const cpu=process.cpuUsage(),start=performance.now(),prev=reads;
    let calls=0,high=sample();
    const timer=setInterval(()=>{const s=sample();for(const k of Object.keys(s))high[k]=Math.max(high[k],s[k])},10);
    try{
      for(let i=0;i<n;i++){calls+=await wave();await pause(cycles>1?200:20)}
      if(!n)await pause(4500);
    }finally{clearInterval(timer)}
    const used=process.cpuUsage(cpu);
    times.sort((a,b)=>a-b);
    const latency=[.5,.95,.99].map(p=>Math.round(times[Math.ceil(times.length*p)-1]??0));
    const end=sample();
    const retained=!n?await collect():undefined;
    if(!baseline)baseline=end;
    if(name==='drain'){
      assert.equal(end.handles,baseline.handles);
      assert.equal(end.resources,baseline.resources);
    }
    if(name==='cancel')assert.equal(counts.tool_cancelled,n*5);
    if(name==='fault')assert.equal(counts.upstream_failed,n);
    t.diagnostic('F309 '+JSON.stringify({cycle,name,retained,requests:times.length,counts,peak,queue,latency,calls,
      reads:reads-prev,ms:Math.round(performance.now()-start),cpu:Math.round((used.user+used.system)/1000),
      high,end,gate:gate?.counts??idle}));
    if(n)assert.equal(peak,1);
    if(name==='burst'||name==='cancel')assert.equal(queue,4);
    assert.ok(queue<=4);
  }
}
