import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {WeatherService} from '../dist/core/weather.js';

const port=8765, origin='http://127.0.0.1:'+port;
const bootstrap='synthetic_language_bootstrap_123456';
const key='synthetic-language-supplier-key';
const pre='/api/v1/b2';
const base='https://provider.example/custom/';
const input=text=>({turnId:randomUUID(),attemptId:randomUUID(),stream:false,input:{current:{text},history:[]},context:{}});

async function harness(t, transport, timeouts, configure){
  const repository=new ConfigRepository(':memory:');
  repository.approve(base,0);
  const id=repository.save({base,key,label:'Fixture',model:'fixture-model',protocol:'openai-compatible',
    parameters:{temperature:0,topP:0}},1);
  repository.activate(id,2);
  const app=createCore({port,bootstrap,repository,transport,timeouts});
  configure?.(app);
  t.after(()=>app.close());
  const sameOrigin={host:new URL(origin).host,origin};
  const open=await app.inject({method:'POST',url:pre+'/session',headers:{...sameOrigin,authorization:'Bearer '+bootstrap}});
  assert.equal(open.statusCode,200);
  const headers={...sameOrigin,cookie:open.headers['set-cookie'].split(';')[0],'x-snow-csrf':open.json().csrf};
  return (payload, scene='private-chat', override={})=>app.inject({method:'POST',url:pre+'/language/'+scene,
    headers:{...headers,...override},payload});
}

const json=text=>Response.json({choices:[{message:{content:text}}]});
const bytes=text=>Buffer.from('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n');
const weatherSample={timezone:'Asia/Hong_Kong',current:{time:'2035-05-04T12:15',temperature_2m:22,
  apparent_temperature:24,relative_humidity_2m:80,wind_speed_10m:7,weather_code:61}};

test('weather preference gates actual outbound context and preserves ordinary chat on lookup failure',async t=>{
  const supplier=[],outbound=[];
  const invoke=await harness(t,async(url,request)=>{
    if(request.method==='GET'){
      supplier.push(url.href);
      assert.equal(request.headers.Authorization,undefined);
      assert.equal(request.body,undefined);
      if(url.hostname==='geocoding-api.open-meteo.com'){
        if(url.searchParams.get('name')==='Missing town')return Response.json({});
        return Response.json({results:[{name:'Fixture City',latitude:22.34567,longitude:114.12345}]});
      }
      return Response.json(weatherSample);
    }
    outbound.push(JSON.parse(Buffer.from(request.body)));
    return json('{"reply":"Light rain in the supplied fixture."}');
  });
  const chat=weather=>invoke({...input('Is it raining?'),context:{weather}});
  const enabled={enabled:true,location:{city:'Fixture City'}};
  assert.equal((await chat(enabled)).statusCode,200);
  assert.equal((await chat(enabled)).statusCode,200);
  assert.equal((await chat({...enabled,enabled:false})).statusCode,200);
  assert.equal((await chat({enabled:true})).statusCode,200);
  assert.equal(supplier.length,2);
  assert.equal((await chat({enabled:true,location:{latitude:31.234,longitude:121.567}})).statusCode,200);
  assert.equal((await chat({enabled:true,location:{city:'Missing town'}})).statusCode,200);
  assert.equal((await chat({enabled:true,location:{latitude:100,longitude:1}})).statusCode,400);
  assert.equal(supplier.length,4);
  assert.match(supplier[2],/latitude=31.23&longitude=121.57/);
  assert.equal(outbound.length,6);
  assert.match(JSON.stringify(outbound[0]),/User weather context.*Fixture City.*Light rain/);
  assert.doesNotMatch(JSON.stringify(outbound[0]),/22\.34567|114\.12345/);
  for(const index of [2,3,5])assert.doesNotMatch(JSON.stringify(outbound[index]),/User weather context\\n/);
});

test('weather merges parallel lookups and marks stale data after upstream failure',async()=>{
  let time=Date.UTC(2035,4,4),calls=0;
  const service=new WeatherService(async()=>{
    calls++;
    return calls===1?Response.json(weatherSample):new Response(null,{status:503});
  },()=>time);
  const preference={enabled:true,location:{latitude:22.3,longitude:114.2}};
  const read=()=>service.context(preference,new AbortController().signal);
  const results=await Promise.all([read(),read()]);
  assert.equal(calls,1);
  assert.equal(results[0].status,'fresh');
  assert.deepEqual(results[0],results[1]);
  time+=16*60_000;
  assert.equal((await read()).status,'stale');
  assert.equal(calls,2);
  time+=6*60*60_000;
  assert.equal(await read(),undefined);
});

test('private reply options scope forum lookup, SMS style and bubble splitting',async t=>{
  const requests=[];
  const invoke=await harness(t,async(url,request)=>{
    requests.push({url,request});
    if(request.method==='GET')return Response.json({hits:[{title:'Synthetic forum result',objectID:'123'}]});
    return json('{"reply":["first","second"]}');
  });
  const plain=input('Synthetic private text');
  plain.input.app={singleBubble:'enabled'};
  assert.deepEqual((await invoke(plain)).json().reply.bubbles,['first\n\nsecond']);
  assert.equal(requests.length,1);
  assert.doesNotMatch(Buffer.from(requests[0].request.body).toString(),/natural, informal style/);
  const enabled=input('Synthetic private text');
  enabled.input.app={texting:'enabled',memeSearch:'enabled',phonePreview:'Synthetic authorized preview'};
  assert.deepEqual((await invoke(enabled)).json().reply.bubbles,['first','second']);
  assert.equal(requests[1].url.searchParams.get('query'),'meme');
  assert.equal(requests[1].request.body,undefined);
  assert.equal(requests[1].request.headers.Authorization,undefined);
  assert.match(Buffer.from(requests[2].request.body).toString(),/Synthetic forum result/);
  assert.match(Buffer.from(requests[2].request.body).toString(),/Synthetic authorized preview/);
  assert.match(Buffer.from(requests[2].request.body).toString(),/natural, informal style/);
});

test('forum keeps valid posts alongside overlong handles and bios',async t=>{
  const posts=[{name:'Long handle',handle:'a'.repeat(31),text:'First'},
    {name:'Long bio',handle:'second',bio:'雪'.repeat(201),text:'Second'},
    {name:'Normal',handle:'normal',bio:'Original bio',text:'Third'}];
  const invoke=await harness(t,async()=>json(JSON.stringify({posts})));
  const result=await invoke(input('Generate fictional posts'),'forum-generate');
  assert.equal(result.statusCode,200,result.body);
  const output=JSON.parse(result.json().text);
  assert.deepEqual(output.map(post=>post.text),['First','Second','Third']);
  assert.equal(output[0].handle,'a'.repeat(30));
  assert.equal(output[1].bio,'雪'.repeat(200));
  assert.equal(output[2].bio,'Original bio');
});

test('text SSE pauses queued frames at backpressure and aborts a stalled write',async t=>{
  let raw, frames, blocked, aborted;
  const invoke=await harness(t,async (_url,{signal})=>{
    signal.addEventListener('abort',()=>{aborted=true;},{once:true});
    return new Response(Buffer.concat([bytes('{"reply":"'),bytes('fixture"}'),Buffer.from('data: [DONE]\n\n')]),
      {headers:{'Content-Type':'text/event-stream'}});
  },{first:500,idle:120,total:500},app=>{
    app.addHook('onRequest',async (req,reply)=>{
      if(!req.url.endsWith('/private-chat'))return;
      raw=reply.raw;
      const write=raw.write.bind(raw);
      raw.write=(frame,...args)=>{
        const written=write(frame,...args);
        frames.push(String(frame).split('\n')[0]);
        if(frames.length===2){blocked();return false;}
        return written;
      };
    });
  });
  for(const drain of [true,false]){
    frames=[];aborted=false;
    const backpressure=new Promise(resolve=>{blocked=resolve;});
    const pending=invoke({...input('stream'),stream:true});
    await backpressure;
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(frames,['event: start','event: delta']);
    if(drain)raw.emit('drain');
    const response=await pending;
    assert.equal(raw.listenerCount('drain'),0);
    if(drain)assert.match(response.body,/event: done/);
    else{
      assert.equal(aborted,true);
      assert.match(response.body,/upstream_timeout/);
      assert.doesNotMatch(response.body,/event: done/);
    }
  }
});

test('core gates model transport, keeps history and budgets, and reports redacted errors without replay',async t=>{
  const calls=[];
  const invoke=await harness(t,async (url,request)=>{
    const body=JSON.parse(Buffer.from(request.body));
    calls.push({url:url.href,body,key:request.headers.Authorization});
    const text=body.messages.at(-1).content;
    if(text==='provider error')return Response.json({error:{message:key}},{status:521});
    if(text==='invalid output')return json('not JSON');
    return json('{"reply":["合成甲","合成乙"]}');
  });
  const body=input('当前原文');
  body.context={history:0,maxReplies:1};
  body.input.history=[{role:'user',text:'旧历史'},{role:'user',text:'当前原文'}];
  body.input.persona={prompt:'原始人设'};
  body.input.app={responseLanguage:'ja'};
  assert.equal((await invoke(body,'private-chat',{cookie:''})).statusCode,401);
  assert.equal((await invoke(body,'private-chat',{'x-snow-csrf':'invalid'})).statusCode,403);
  assert.equal((await invoke(body,'private-chat',{origin:'https://untrusted.invalid'})).statusCode,403);
  assert.equal((await invoke({...body,profile:'fixture'})).statusCode,400);
  assert.equal((await invoke(input('雪'.repeat(10000)))).json().error,'context_budget_exceeded');
  assert.equal(calls.length,0);
  const result=(await invoke(body)).json();
  assert.deepEqual(result.reply.bubbles,['合成甲']);
  assert.equal(result.estimatedInput.history,0);
  assert.ok(result.estimatedInput.persona>0);
  assert.ok(result.estimatedInput.app>0);
  assert.equal(result.actualUsage,undefined);
  assert.doesNotMatch(JSON.stringify(result),/原始人设|当前原文|synthetic-language-supplier-key/);
  assert.equal(calls[0].url,base+'chat/completions');
  assert.equal(calls[0].key,'Bearer '+key);
  assert.equal(calls[0].body.temperature,0);
  assert.equal(calls[0].body.top_p,0);
  const messages=calls[0].body.messages;
  assert.equal(messages.filter(item=>item.content==='当前原文').length,1);
  assert.doesNotMatch(messages[0].content,/\p{Script=Han}/u);
  assert.match(JSON.stringify(messages),/原始人设/);
  assert.match(messages.find(item=>item.content.startsWith('Application context')).content,/"responseLanguage":"ja"/);
  assert.equal((await invoke(body)).statusCode,409);
  const provider=await invoke(input('provider error'));
  assert.equal(provider.statusCode,502);
  assert.equal(provider.json().error.code,'upstream_origin_unavailable');
  assert.equal(provider.json().error.upstreamStatus,521);
  assert.doesNotMatch(provider.body,/synthetic-language-supplier-key/);
  assert.equal((await invoke(input('invalid output'),'forum-generate')).json().error.code,'invalid_structured_output');
  assert.equal(calls.length,3);
});

test('core enforces stream first, idle and total deadlines and emits one terminal error',async t=>{
  const invoke=await harness(t,async (_url,request)=>{
    const text=JSON.parse(Buffer.from(request.body)).messages.at(-1).content;
    if(text==='first')return new Promise(()=>{});
    let pulse;
    const stream=new ReadableStream({
      start(controller){
        controller.enqueue(bytes('雪'));
        if(text==='total')pulse=setInterval(()=>controller.enqueue(bytes('🌨')),8);
      },
      cancel(){clearInterval(pulse);}
    });
    return new Response(stream,{headers:{'Content-Type':'text/event-stream'}});
  },{first:60,idle:50,total:150});
  const first=await invoke({...input('first'),stream:true});
  assert.equal(first.statusCode,504);
  assert.equal(first.json().error.code,'upstream_timeout');
  for(const name of ['idle','total']){
    const response=await invoke({...input(name),stream:true});
    assert.match(response.body,/雪/);
    assert.equal((response.body.match(/event: error/g)||[]).length,1);
    assert.match(response.body,/upstream_timeout/);
    assert.doesNotMatch(response.body,/event: done/);
  }
});

test('concurrency rejection leaves a fresh attempt available after the active calls finish',async t=>{
  const pending=[];
  let responses;
  const begun=new Promise(resolve=>{responses=resolve;});
  let receivedRetry;
  const retryStarted=new Promise(resolve=>{receivedRetry=resolve;});
  const invoke=await harness(t,(_url,req)=>new Promise(resolve=>{
    pending.push(resolve);
    if(pending.length===4)responses();
    const messages=JSON.parse(Buffer.from(req.body)).messages;
    if(messages.at(-1).content==='retry when free')receivedRetry();
  }));
  const occupied=Promise.all(Array.from({length:4},()=>invoke(input('occupied'))));
  await begun;
  const next=input('retry when free');
  const busy=await invoke(next);
  assert.equal(busy.statusCode,429);
  assert.equal(busy.json().error,'too_many_requests');
  assert.equal(pending.length,4);
  for(const resolve of pending.splice(0))resolve(json('{"reply":"OK"}'));
  assert.ok((await occupied).every(response=>response.statusCode===200));
  const retry=invoke(next);
  await retryStarted;
  assert.equal(pending.length,1);
  pending[0](json('{"reply":"OK"}'));
  assert.equal((await retry).statusCode,200);
});
