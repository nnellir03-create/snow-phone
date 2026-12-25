import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {getEventListeners} from 'node:events';

const source=readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8');
async function chat(t,{name='test_echo',handle=async args=>args,check=()=>Response.json({remainingMs:5000}),lost=false}={}){
  const window=new EventTarget(),document=new EventTarget(),stop=new AbortController();
  document.visibilityState='visible';
  const start=Promise.withResolvers(),posted=Promise.withResolvers(),release=Promise.withResolvers();
  const paths=[],handled=[];
  let stream,hold=false,clock=0;
  const change=name=>{
    if(name==='hidden'||name==='visible'){
      document.visibilityState=name;
      document.hidden=name==='hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    }else (name==='freeze'||name==='resume'?document:window).dispatchEvent(new Event(name));
  };
  const emit=(event,data)=>stream.enqueue(new TextEncoder().encode('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n'));
  const sandbox={window,document,AbortController,AbortSignal,TextDecoderStream,performance:{now:()=>clock},
    location:new URL('http://127.0.0.1:8765'),fetch:async(url,{signal,body})=>{
      const path=url.split('/').at(-1);
      paths.push(path);
      if(path==='session')return Response.json({csrf:'fixture'});
      if(path==='connections')return Response.json({connectionId:'c'});
      if(path==='cancel')return Response.json({ok:true});
      if(path==='check')return check();
      if(path==='results'){
        posted.resolve(JSON.parse(body));
        if(hold)await release.promise;
        if(lost===true)throw new TypeError('lost acknowledgement');
        if(lost)return new Response(null,{status:lost});
        return Response.json({ok:true});
      }
      assert.equal(path,'private-chat');
      return new Response(new ReadableStream({start(controller){
        stream=controller;
        signal.addEventListener('abort',()=>{try{stream.error(signal.reason)}catch{}},{once:true});
        start.resolve();
      }}));
    }};
  runInNewContext(source,sandbox);
  const pending=sandbox.SnowPhoneModelClient.privateChatWithTools({turnId:'t',attemptId:'a'},{revision:1,roleRef:'r'},
    stop.signal,new Map([[name,async(args,signal)=>{handled.push(args.text);return handle(args,signal)}]]));
  pending.catch(()=>{});
  t.after(async()=>{
    release.resolve();stop.abort();await pending.catch(()=>{});
    assert.equal(paths.filter(p=>p==='private-chat').length,1);
    for(const event of ['visibilitychange','freeze','resume'])assert.equal(getEventListeners(document,event).length,0);
    for(const event of ['offline','pagehide'])assert.equal(getEventListeners(window,event).length,0);
  });
  await Promise.race([start.promise,pending]);
  const tool=()=>emit('tool_request',{turnId:'t',attemptId:'a',permissionRevision:1,connectionId:'c',operationId:'op',
    toolCallId:'id',toolName:name,arguments:{text:'echo'},remainingMs:5000,deadline:Date.now()+5000});
  return {change,tool,posted:()=>Promise.race([posted.promise,pending]),pending,paths,handled,stop,
    hold:()=>{hold=true;},release:release.resolve,elapse:ms=>{clock+=ms;},
    done:()=>emit('done',{turnId:'t',attemptId:'a',reply:{bubbles:['saved']}})};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
for(const lost of [true,504])test('a lost HTTP acknowledgement never cancels the paid continuation or replays the tool: '+lost,async t=>{
  const c=await chat(t,{lost});
  c.tool();await c.posted();await tick();c.done();
  assert.equal((await c.pending).reply.bubbles[0],'saved');
  assert.deepEqual(c.handled,['echo']);
  assert.equal(c.paths.filter(p=>p==='results').length,1);
});
test('a rejected tool receipt never permits a continuation',async t=>{
  const c=await chat(t,{lost:403});
  c.tool();
  await assert.rejects(c.pending,/HTTP 403/);
  assert.equal(c.paths.filter(p=>p==='results').length,1);
});
test('a second freeze invalidates an in-flight operation check before execution',async t=>{
  const gate=Promise.withResolvers();
  let n=0;
  const c=await chat(t,{check:()=>++n===1?gate.promise:Response.json({error:'tool_result_invalid'},{status:409})});
  c.change('hidden');c.change('visible');c.tool();await tick();
  c.change('freeze');c.change('resume');
  gate.resolve(Response.json({remainingMs:5000}));
  await tick();
  assert.deepEqual(c.handled,[]);
  await assert.rejects(c.pending,/tool_result_invalid/);
  assert.equal(n,2);
});
test('approved noninteractive calendar read can arrive while hidden but never runs frozen',async t=>{
  const c=await chat(t,{name:'get_calendar_events'});
  c.change('hidden');c.change('freeze');c.tool();await tick();
  assert.deepEqual(c.handled,[]);
  c.change('resume');await tick();
  assert.deepEqual(c.handled,['echo']);
  assert.equal(c.paths.filter(p=>p==='check').length,1);
  c.done();await c.pending;
});
test('an authorized read that is already running may finish after switching tabs',async t=>{
  const gate=Promise.withResolvers();
  const c=await chat(t,{name:'get_calendar_events',handle:async(args,signal)=>{
    await gate.promise;signal.throwIfAborted();return args;
  }});
  c.tool();await tick();
  assert.deepEqual(c.handled,['echo']);
  c.change('hidden');gate.resolve();
  assert.equal((await c.posted()).result.value.text,'echo');
  c.done();await c.pending;
});
test('a buffered event rejected by the server never executes, even on a phone with a paused clock',async t=>{
  const c=await chat(t,{check:()=>Response.json({error:'tool_result_invalid'},{status:409})});
  c.change('hidden');c.change('visible');c.tool();
  await assert.rejects(c.pending,/tool_result_invalid/);
  assert.deepEqual(c.handled,[]);
});
test('a paid tool-enabled request accepts a complete reply while hidden, including freeze/resume',async t=>{
  const c=await chat(t);
  c.change('hidden');c.change('freeze');c.change('resume');
  await tick();c.done();
  assert.equal((await c.pending).reply.bubbles[0],'saved');
  assert.deepEqual(c.handled,[]);
});
test('a queued browser action waits for a live foreground operation, once',async t=>{
  const c=await chat(t);
  c.change('hidden');c.tool();await tick();
  assert.deepEqual(c.handled,[]);
  c.change('visible');c.change('visible');
  assert.equal((await c.posted()).result.value.text,'echo');
  assert.deepEqual(c.handled,['echo']);
  assert.equal(c.paths.filter(p=>p==='check').length,1);
  c.done();await c.pending;
});
test('hiding during receipt delivery and the model continuation preserves both',async t=>{
  const c=await chat(t);
  c.hold();c.tool();await c.posted();
  c.change('hidden');c.release();await tick();c.done();
  assert.equal((await c.pending).reply.bubbles[0],'saved');
  assert.equal(c.paths.filter(p=>p==='results').length,1);
});
for(const action of ['cancel','offline','pagehide','timeout']){
  test('a background wait cannot run a late tool after '+action,async t=>{
    const c=await chat(t);
    c.change('hidden');c.tool();await tick();
    if(action==='timeout')c.elapse(5500);
    else if(action==='cancel')c.stop.abort();
    else c.change(action);
    c.change('visible');
    await assert.rejects(c.pending);
    assert.deepEqual(c.handled,[]);
    assert.ok(!c.paths.includes('results'));
  });
}
