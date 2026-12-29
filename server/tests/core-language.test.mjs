import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {WeatherService} from '../dist/core/weather.js';
import {sampledTime} from '../dist/core/private-chat.js';
import {ContextBuilder,LanguageScenes} from '../dist/context.js';

const port=8765, origin='http://127.0.0.1:'+port;
const bootstrap='synthetic_language_bootstrap_123456';
const key='synthetic-language-supplier-key';
const pre='/api/v1/b2';
const base='https://provider.example/custom/';
const input=text=>({turnId:randomUUID(),attemptId:randomUUID(),stream:false,input:{current:{text},history:[]},context:{}});

async function harness(t, transport, timeouts, configure, protocol='openai-compatible',model='fixture-model',limits={}){
  const repository=new ConfigRepository(':memory:');
  repository.approve(base,0);
  const id=repository.save({base,key,label:'Fixture',model,protocol,
    parameters:protocol==='anthropic-native'?{temperature:0}:{temperature:0,topP:0,...limits}},1);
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

test('active model window controls private history and reserves the configured output',async t=>{
  const request=input('Next');
  request.context.history=50;
  request.input.history=Array.from({length:50},(_,i)=>[
    {role:'user',text:'Q'+i},{role:'assistant',text:'A'+i+'x'.repeat(650)}
  ]).flat();
  for(const [contextWindow,tokens,limit] of [[20000,2000,54000],[6000,2000,12000],[null,2000,24000]]){
    let sent;
    const invoke=await harness(t,async(_,req)=>{
      sent=JSON.parse(req.body);
      return json('{"reply":["ok"]}');
    },undefined,undefined,undefined,undefined,{contextWindow,tokens});
    const result=(await invoke(request)).json();
    const n=sent.messages.filter(m=>m.role==='assistant').length;
    assert.equal(n===50,contextWindow===20000);
    assert.ok(n>0);
    assert.equal(result.selection.requestedTurns,50);
    assert.equal(result.selection.includedTurns,n);
    assert.equal(result.selection.historyReason,n===50?'none':'budget');
    assert.equal(result.selection.inputBudgetBytes,limit);
    assert.ok(Object.values(result.estimatedInput).reduce((a,b)=>a+b,4)<=limit);
    assert.equal(sent.max_tokens,tokens);
    assert.equal(sent.contextWindow,undefined);
  }
});
test('a small model window cannot silently overrun the output reservation',async t=>{
  let calls=0;
  const invoke=await harness(t,async()=>{calls++;return json('{"reply":["ok"]}')},
    undefined,undefined,undefined,undefined,{contextWindow:4096,tokens:4096});
  assert.equal((await invoke(input('hello'))).json().error,'context_budget_exceeded');
  assert.equal(calls,0);
});

test('private chat sends fitting lore and the latest bubbles, with content-free diagnostics',async t=>{
  let sent;
  const invoke=await harness(t,async(_url,request)=>{
    sent=JSON.parse(request.body).messages;
    return json('{"reply":["ok"]}');
  });
  const body=input('next');
  const title='【Atlas】',a='\nA\nSecret marker',b='\nB\n'+'星'.repeat(9000);
  body.input.worldbook=title+a+b;
  body.input.worldbookLayout=[[title.length,a.length,b.length]];
  body.input.history=['previous','first bubble','last bubble'].map((text,i)=>({role:i?'assistant':'user',text}));
  const result=(await invoke(body)).json();
  assert.equal(result.selection.worldbook,'partial');
  assert.equal(result.selection.history,'included');
  assert.equal(result.estimatedTokens.worldbook,Math.ceil(result.estimatedInput.worldbook/3));
  assert.ok(sent.some(m=>m.content==='Worldbook entries\n'+title+a));
  assert.deepEqual(sent.slice(-4).map(m=>m.content),['previous','first bubble','last bubble','next']);
  assert.doesNotMatch(JSON.stringify(result),/Secret marker|last bubble/);
});

test('private chat keeps array bubbles or splits plain lines only when requested',async t=>{
  const outbound=[];
  const invoke=await harness(t,async(_url,request)=>{
    outbound.push(JSON.parse(request.body));
    return json(JSON.stringify({reply:'第一段\n第二段'}));
  });
  const enabled=input('拆开显示');
  enabled.input.app={splitBubbles:'enabled',habitStatus:'{"waterCups":2,"mealsLogged":1,"steps":1200}'};
  assert.deepEqual((await invoke(enabled)).json().reply.bubbles,['第一段','第二段']);
  assert.match(outbound[0].messages[0].content,/each bubble in its own string/);
  assert.match(JSON.stringify(outbound[0]),/waterCups/);
  const disabled=input('合并显示');
  disabled.input.app={singleBubble:'enabled'};
  assert.deepEqual((await invoke(disabled)).json().reply.bubbles,['第一段\n第二段']);
});

test('Moments and X accept text completions with no calls from a compatible provider',async t=>{
  let sends=0;
  const invoke=await harness(t,async(_url,request)=>{
    const body=JSON.parse(request.body);
    sends++;
    const content=body.messages.at(-1).content==='Synthetic Moment'?
      JSON.stringify({text:'合成动态'}):JSON.stringify([{name:'Synthetic',handle:'fixture',bio:'Synthetic bio',text:'合成帖子',comments:[]}]);
    return Response.json({choices:[{finish_reason:'stop',message:{content,tool_calls:sends===1?[]:null}}]});
  });
  const moments=await invoke(input('Synthetic Moment'),'moment-update-with-image');
  assert.equal(moments.statusCode,200,moments.body);
  assert.equal(JSON.parse(moments.json().text).text,'合成动态');
  const forum=input('Synthetic X');
  forum.input.app={postCount:'1',replyCount:'0'};
  const refreshed=await invoke(forum,'forum-generate');
  assert.equal(refreshed.statusCode,200,refreshed.body);
  assert.equal(JSON.parse(refreshed.json().text)[0].text,'合成帖子');
  assert.equal(sends,2);
});

test('private chat preserves long persona fields that fit and skips whole oversized fields',async t=>{
  const outbound=[];
  const invoke=await harness(t,async(_url,request)=>{
    outbound.push(JSON.parse(request.body));
    return json('{"reply":"Synthetic reply."}');
  });
  const request=input('Synthetic persona');
  const long='长'.repeat(5000);
  request.input.persona={name:'合成角色',background:'过'.repeat(16000),prompt:long};
  request.input.app={texting:'enabled'};
  const response=await invoke(request);
  assert.equal(response.statusCode,200,response.body);
  const persona=outbound[0].messages.find(row=>row.content.startsWith('Persona\n'));
  assert.deepEqual(JSON.parse(persona.content.slice(8)),{name:'合成角色',prompt:long});
});

test('private chat validates activity limits and omits only the activity when app budget is tight',()=>{
  const scene=new LanguageScenes().get('private-chat','text');
  const builder=new ContextBuilder();
  const baseline={current:{text:'Synthetic question'},history:[],app:{texting:'enabled'}};
  const build=(input,budget=24000)=>builder.build('private-chat',scene,input,{input:budget,settings:{}});
  const add=characterActivity=>({...baseline,app:{...baseline.app,characterActivity}});
  const activity=' '+ '日'.repeat(510)+' ';
  const sufficient=build(add(activity));
  assert.equal(JSON.parse(sufficient.messages.find(row=>row.content.startsWith('Application context\n')).content.split('\n')[1]).characterActivity,activity);
  for(const invalid of ['', ' \t ', activity+'日'])assert.throws(()=>build(add(invalid)),{code:'invalid_scene_context'});
  const without=build(baseline);
  const exact=4+Object.values(without.tokens).reduce((sum,count)=>sum+count,0);
  assert.deepEqual(build(add(activity),exact),without);
  assert.throws(()=>build(add(activity),exact-1),{code:'context_budget_exceeded'});
});

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' gates a strict optional avatar action on the original private chat turn',async t=>{
    const action={type:'change_avatar',imagePrompt:'A painted portrait with a blue scarf.'};
    const outbound=[];
    const invoke=await harness(t,async(_url,request)=>{
      const body=JSON.parse(request.body);
      outbound.push(body);
      const content=JSON.stringify({reply:'Synthetic reply.',avatarAction:outbound.length===3?{...action,roleId:'other'}:action});
      if(protocol==='gemini-native')return Response.json({candidates:[{content:{parts:[{text:content}]},finishReason:'STOP'}]});
      if(protocol==='anthropic-native')return Response.json({content:[{type:'text',text:content}],stop_reason:'end_turn'});
      return json(content);
    },undefined,undefined,protocol);
    for(const [index,enabled] of [true,false,true].entries()){
      const request=input('Synthetic avatar turn');
      if(enabled)request.input.app={avatarChange:'enabled'};
      const response=await invoke(request);
      assert.equal(response.statusCode,200,response.body);
      assert.deepEqual(response.json().reply.bubbles,['Synthetic reply.']);
      assert.deepEqual(response.json().reply.avatarAction,index===0?action:undefined);
    }
    assert.equal(outbound.length,3);
    assert.match(JSON.stringify(outbound[0]),/change_avatar/);
    assert.doesNotMatch(JSON.stringify(outbound[1]),/change_avatar/);
  });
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

test('shared city lookup stops before forecast when the last page closes, without poisoning a retry',async()=>{
  const calls=[],found=Promise.withResolvers();
  const service=new WeatherService(async(url,{signal})=>{
    calls.push({path:url.pathname,signal});
    return url.pathname.endsWith('/search')?found.promise:Response.json(weatherSample);
  });
  const preference={enabled:true,location:{city:'Synthetic'}};
  const a=new AbortController(),b=new AbortController();
  const first=service.context(preference,a.signal),second=service.context(preference,b.signal);
  a.abort();
  assert.equal(calls[0].signal.aborted,false);
  b.abort();
  found.resolve(Response.json({results:[{name:'Synthetic',latitude:1,longitude:2}]}));
  await Promise.all([first,second].map(p=>assert.rejects(p,{name:'AbortError'})));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls.map(x=>x.path),['/v1/search']);
  assert.equal(calls[0].signal.aborted,true);
  assert.equal((await service.context(preference,new AbortController().signal)).status,'fresh');
  assert.deepEqual(calls.map(x=>x.path),['/v1/search','/v1/search','/v1/forecast']);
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
  assert.equal(result.selection.history,'disabled');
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

const weekdayNames=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const shiftedWeekday=(capturedAt,offsetMinutes)=>weekdayNames[new Date(Date.parse(capturedAt)+offsetMinutes*60_000).getUTCDay()];
const timeSample=(instant,offsetMinutes,timeZone)=>{
  const shifted=new Date(instant+offsetMinutes*60_000),iso=shifted.toISOString();
  return {localDate:iso.slice(0,10),localTime:iso.slice(11,16),weekday:weekdayNames[shifted.getUTCDay()],
    ...(timeZone?{timeZone}:{}),utcOffsetMinutes:offsetMinutes,capturedAt:new Date(instant).toISOString()};
};

test('time awareness injects one validated English context and never substitutes server time',async t=>{
  const outbound=[];
  const invoke=await harness(t,async(url,request)=>{
    if(request.method==='GET'){
      if(url.hostname==='geocoding-api.open-meteo.com')
        return Response.json({results:[{name:'Fixture City',latitude:22.3,longitude:114.1}]});
      return Response.json(weatherSample);
    }
    outbound.push(JSON.parse(Buffer.from(request.body)));
    return json('{"reply":"ok"}');
  });
  const now=Date.now();
  const chat=(time,extra={})=>invoke({...input('现在几点了？'),context:{...(time?{time}:{}),...extra}});

  // Switch off: nothing new is added to the request.
  assert.equal((await chat()).statusCode,200);
  assert.doesNotMatch(JSON.stringify(outbound[0]),/\[User Local Time Context\]/);

  // Switch on: exactly one model request, one English block, placed before the current message.
  const sample=timeSample(now,540,'Asia/Tokyo');
  const response=await chat(sample);
  assert.equal(response.statusCode,200);
  const result=response.json();
  assert.equal(result.calls,1);
  assert.equal(result.timeContext,'injected');
  assert.equal(outbound.length,2);
  const messages=outbound[1].messages;
  assert.equal(messages.at(-1).content,'现在几点了？');
  const block=messages.at(-2).content;
  assert.match(block,/^\[User Local Time Context\]\n\nCurrent date: \d{4}-\d{2}-\d{2}/);
  assert.ok(block.includes('Current weekday: '+sample.weekday));
  assert.ok(block.includes('Current local time: '+sample.localTime));
  assert.ok(block.includes('Time zone: Asia/Tokyo'));
  assert.ok(block.includes('UTC offset: +09:00'));
  assert.ok(block.includes('Captured at: '+sample.capturedAt));
  assert.ok(block.includes('Do not assume the character is in the same physical location as the user.'));
  assert.ok(block.includes('Do not mention the time in every reply.'));
  assert.ok(block.includes('Do not invent timestamps for historical messages.'));

  // Choose an offset that crosses the UTC date at the current test instant.
  const crossesWest=new Date(now).getUTCHours()<14;
  const crossed=timeSample(now,crossesWest?-840:840,crossesWest?'Pacific/Honolulu':'Pacific/Kiritimati');
  assert.equal((await chat(crossed)).statusCode,200);
  assert.notEqual(crossed.localDate,crossed.capturedAt.slice(0,10));
  assert.ok(outbound.at(-1).messages.at(-2).content.includes('Current date: '+crossed.localDate));

  // A daylight-saving shaped offset is rendered from the supplied offset, not a zone rule.
  const dst=timeSample(now,120,'Europe/Berlin');
  assert.equal((await chat(dst)).statusCode,200);
  assert.ok(outbound.at(-1).messages.at(-2).content.includes('UTC offset: +02:00'));

  // Invalid or self-contradicting data is rejected; server time is never substituted.
  assert.equal((await chat({...sample,weekday:'Funday'})).statusCode,400);
  assert.equal((await chat({...sample,localDate:'1999-01-01'})).statusCode,400);
  assert.equal((await chat({...sample,utcOffsetMinutes:841})).statusCode,400);
  assert.equal((await chat({...sample,capturedAt:'2035-06-04 14:40'})).statusCode,400);
  const {capturedAt,...withoutCaptured}=sample;
  assert.equal((await chat(withoutCaptured)).statusCode,400);
  const beforeSkew=outbound.length;

  // A clock far from the server keeps the conversation but loses the context.
  const skewed=timeSample(now-2*60*60_000,540,'Asia/Tokyo');
  const skewedResponse=await chat(skewed);
  assert.equal(skewedResponse.statusCode,200);
  assert.equal(skewedResponse.json().timeContext,'skipped_clock_skew');
  assert.doesNotMatch(JSON.stringify(outbound.at(-1)),/\[User Local Time Context\]/);
  assert.equal(outbound.length,beforeSkew+1);

  // Time and weather remain independent switches: all four combinations behave.
  assert.equal((await chat(sample,{weather:{enabled:false}})).statusCode,200);
  assert.doesNotMatch(JSON.stringify(outbound.at(-1)),/User weather context\n/);
  assert.match(JSON.stringify(outbound.at(-1)),/\[User Local Time Context\]/);
  assert.equal((await chat(undefined,{weather:{enabled:false}})).statusCode,200);
  assert.doesNotMatch(JSON.stringify(outbound.at(-1)),/\[User Local Time Context\]/);

  const both=await chat(sample,{weather:{enabled:true,location:{city:'Fixture City'}}});
  assert.equal(both.statusCode,200);
  const bothText=JSON.stringify(outbound.at(-1));
  assert.match(bothText,/User weather context.*Fixture City/);
  assert.match(bothText,/\[User Local Time Context\]/);
  assert.ok(bothText.indexOf('User weather context')<bothText.indexOf('[User Local Time Context]'),
    'weather stays before time in the request order');

  const weatherOnly=await chat(undefined,{weather:{enabled:true,location:{city:'Fixture City'}}});
  assert.equal(weatherOnly.statusCode,200);
  assert.match(JSON.stringify(outbound.at(-1)),/User weather context/);
  assert.doesNotMatch(JSON.stringify(outbound.at(-1)),/\[User Local Time Context\]/);
});

test('sampledTime pins leap days, weekday agreement and offset boundaries',()=>{
  const leapCaptured='2036-02-29T14:59:00Z',leapOffset=540;
  const leap={localDate:'2036-02-29',localTime:'23:59',weekday:shiftedWeekday(leapCaptured,leapOffset),
    utcOffsetMinutes:leapOffset,capturedAt:leapCaptured};
  assert.equal(sampledTime(leap),Date.parse(leapCaptured));
  assert.equal(sampledTime({...leap,weekday:'Sunday'}),undefined);
  assert.equal(sampledTime({...leap,localDate:'2035-02-29'}),undefined);
  assert.equal(sampledTime({...leap,localTime:'23:58'}),undefined);
  assert.equal(sampledTime({...leap,localDate:'2036-03-01'}),undefined);

  const westCaptured='2036-02-29T13:00:00Z',westOffset=-720;
  const west={localDate:'2036-02-29',localTime:'01:00',weekday:shiftedWeekday(westCaptured,westOffset),
    utcOffsetMinutes:westOffset,capturedAt:westCaptured};
  assert.equal(sampledTime(west),Date.parse(westCaptured));
  assert.equal(sampledTime({...west,utcOffsetMinutes:-841}),undefined);
  assert.equal(sampledTime({...west,capturedAt:'2036-02-29T13:00:00'}),undefined);
});

test('music share accepts only a decision for an offered song and comment',async()=>{
  const {parseMusicShare,parseMusicOffer}=await import('../dist/context.js');
  const offer=parseMusicOffer(JSON.stringify({songId:'123',title:'Fixture song',comments:[{id:'1',text:'Original comment.'}]}));
  assert.ok(offer);
  const share={decision:'share',songId:'123',commentId:'1',reflection:'这段旋律让我想起雨天。'};
  assert.deepEqual(parseMusicShare(offer,share),share);
  assert.deepEqual(parseMusicShare(offer,{decision:'skip',songId:'123'}),{decision:'skip',songId:'123'});
  for(const invalid of [{...share,songId:'124'},{...share,commentId:'2'},{...share,reflection:' '},{...share,roleId:'other'},
    {decision:'skip',songId:'123',reflection:'Unexpected.'}])assert.equal(parseMusicShare(offer,invalid),undefined);
  assert.equal(parseMusicOffer(JSON.stringify({...offer,comments:[]})),undefined);
  assert.equal(parseMusicShare(undefined,share),undefined);
});

test('over-budget optional music preserves exactly the original private chat context',()=>{
  const scene=new LanguageScenes().get('private-chat','text');
  const builder=new ContextBuilder();
  const input={current:{text:'x'.repeat(15000)},history:[{role:'assistant',text:'Prior reply.'}],
    persona:{prompt:'Original character profile.'},app:{phonePreview:'日'.repeat(1800)}};
  const options={input:24000,settings:{}};
  const baseline=builder.build('private-chat',scene,input,options);
  const musicComments=JSON.stringify({songId:'123',title:'Synthetic song',comments:Array.from({length:4},(_,i)=>({id:String(i+1),text:'歌'.repeat(240)}))});
  const result=builder.build('private-chat',scene,{...input,app:{...input.app,musicComments}},options);
  assert.deepEqual(result.messages,baseline.messages);
  assert.deepEqual(result.tokens,baseline.tokens);
  assert.equal(result.musicIncluded,false);
});

test('ordinary compatible private chat requests no tools and rejects unsolicited SSE calls without retry',async t=>{
  const sent=[];
  const invoke=await harness(t,async(_url,request)=>{
    const body=JSON.parse(request.body);
    sent.push(body);
    const frames=body.tool_choice==='none'&&sent.length===1?
      [{choices:[{delta:{content:'{"reply":"fixture"}'},finish_reason:'stop'}]}]:
      [{choices:[{delta:{tool_calls:[{index:0,type:'function',id:'synthetic',function:{name:'lookup',arguments:'{}'}}]}}]},
       {choices:[{finish_reason:'tool_calls'}]}];
    return new Response(frames.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  },undefined,undefined,'openai-compatible','ais-gemini-fixture');
  const reply=await invoke({...input('hello'),stream:true});
  assert.doesNotMatch(reply.body,/unexpected_tool_call/);
  assert.match(reply.body,/event: done/);
  assert.equal(sent[0].tool_choice,'none');
  assert.equal(sent[0].tools,undefined);
  const rejected=await invoke({...input('second'),stream:true});
  assert.match(rejected.body,/unexpected_tool_call/);
  assert.doesNotMatch(rejected.body,/event: done/);
  assert.equal(sent.length,2);
});

test('AIS chat accepts safe text variants and refuses broken JSON or tool payloads without resending',async t=>{
  const requests=[];
  let raw='';
  const invoke=await harness(t,async(_url,request)=>{
    requests.push(JSON.parse(request.body));
    return new Response(Buffer.concat([bytes(raw),Buffer.from('data: [DONE]\n\n')]),{headers:{'Content-Type':'text/event-stream'}});
  },undefined,undefined,'openai-compatible','ais-gemini-fixture');
  const run=async text=>{
    raw=text;
    const result=await invoke({...input('hello'),stream:true});
    return result.body;
  };
  for(const text of ['Hello there.', '["Hello there."]','{"reply":"Hello there.","reaction":null,"insights":{"wish":"Rest"}}',
      '{"reply":{"bubbles":["Hello there."]}}','{"bubbles":["Hello there."]}','{"reply":"Hello there.","extra":true,"media":{"kind":"voice","bubbleIndex":0}}']){
    const body=await run(text);
    assert.match(body,/event: done/);
    const done=JSON.parse(body.split('event: done\ndata: ')[1]);
    assert.deepEqual(done.reply.bubbles,['Hello there.']);
    assert.equal(done.reply.media,undefined);
    if(text.includes('wish'))assert.equal(done.reply.insights.wish,'Rest');
  }
  for(const text of ['{"reply":"unfinished','{"tool_calls":[],"reply":"no"}','<think>hidden</think>','{"reply":""}','{"reply":42}','{"action":"send"}']){
    const body=await run(text);
    assert.match(body,/invalid_structured_output/);
    assert.doesNotMatch(body,/event: done/);
  }
  assert.equal(requests.length,12);
  assert.ok(requests.every(x=>x.response_format?.type==='json_object'&&x.tool_choice==='none'));
});

test('AIS keeps independent chat text from a mixed stream but never runs a rejected action',async t=>{
  const sent=[];
  const invoke=await harness(t,async(_url,request)=>{
    const body=JSON.parse(request.body);
    sent.push(body);
    const content=sent.length===1?JSON.stringify({reply:'Hi.',reaction:'!',media:{kind:'voice',bubbleIndex:0},insights:{wish:'test'}}):'';
    const frames=[{choices:[{delta:{content}}]},
      {choices:[{delta:{tool_calls:[{index:0,type:'function',id:'fixture',function:{name:'lookup',arguments:'{"reply":"hidden-argument"}'}}]}}]},
      {choices:[{finish_reason:'tool_calls'}]}];
    return new Response(frames.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  },undefined,undefined,'openai-compatible','ais-gemini-fixture');
  const payload={...input('hello'),stream:true};
  payload.input.app={media:'voice'};
  const mixed=await invoke(payload);
  assert.match(mixed.body,/event: done/);
  const done=JSON.parse(mixed.body.split('event: done\ndata: ')[1]);
  assert.deepEqual(done.reply,{bubbles:['Hi.'],reaction:''});
  assert.equal(done.blockedTool,'with_text');
  const empty=await invoke({...input('test'),stream:true});
  assert.match(empty.body,/unexpected_tool_call/);
  assert.match(empty.body,/"blockedTool":"without_text"/);
  assert.doesNotMatch(mixed.body+empty.body,/hidden-argument/);
  assert.doesNotMatch(empty.body,/event: done/);
  assert.equal(sent.length,2);
  assert.match(sent[0].messages[0].content,/No tools are available for this turn/);
  assert.equal(sent[0].tool_choice,'none');
  assert.equal(sent[0].response_format.type,'json_object');
});

test('private chat evaluates all three prior insights every turn and keeps independent changes',async t=>{
  const seen=[];
  const replies=[{thought:'Relieved',perspective:null,wish:null},{thought:null,perspective:'Trusted',wish:'Meet soon'},{thought:null,perspective:null,wish:null},{thought:'Calm',wish:'x'.repeat(241)}];
  const invoke=await harness(t,async(_url,req)=>{
    const body=JSON.parse(req.body);seen.push(body);
    return json(JSON.stringify({reply:'Hi',insights:replies[seen.length-1]}));
  });
  const prior={thought:'Worried',perspective:'A friend',wish:'Call soon'};
  for(const [i,expected] of [{thought:'Relieved'},{perspective:'Trusted',wish:'Meet soon'},{},{thought:'Calm'}].entries()){
    const payload=input('turn '+i);
    payload.input.app={...prior};
    const result=(await invoke(payload)).json();
    assert.deepEqual(result.reply.insights??{},expected);
    const messages=seen[i].messages;
    assert.equal(messages.at(-1).content,'turn '+i);
    for(const value of Object.values(prior))assert.ok(messages.some(m=>m.content.includes(value)));
    Object.assign(prior,result.reply.insights);
  }
  assert.equal(seen.length,4);
  for(const r of seen)assert.match(r.messages[0].content,/every turn.*independently.*null/i);
});

test('private chat enforces reaction permission and the offered emoji list',async t=>{
  const requests=[];
  let reaction='❤️';
  const invoke=await harness(t,async(_url,request)=>{
    requests.push(JSON.parse(request.body));
    return json(JSON.stringify({reply:'Hello',reaction}));
  });
  const ask=async reactions=>{
    const payload=input('Hi');
    if(reactions)payload.input.app={reactions};
    const result=(await invoke(payload)).json().reply;
    assert.deepEqual(result.bubbles,['Hello']);
    return result.reaction;
  };
  assert.equal(await ask(),'');
  assert.match(requests[0].messages[0].content,/Set reaction to an empty string/);
  assert.equal(await ask('🎉 👍'),'');
  assert.equal(await ask('❤️ 🎉'),'❤️');
  reaction='❤';
  assert.equal(await ask('❤️ 🎉'),'❤️');
  reaction='🎉 🎉';
  assert.equal(await ask('❤️ 🎉'),'');
});

test('private waits for headers, stream progress and a terminal provider error without replay',async t=>{
  let sends=0;
  const invoke=await harness(t,async(_url,request)=>{
    sends++;
    t.mock.timers.tick(125000);
    if(sends===2)return Response.json({error:{message:'synthetic failure'}},{status:503});
    return new Response(new ReadableStream({
      start(controller){controller.enqueue(bytes('{"reply":"slow'));},
      pull(controller){
        t.mock.timers.tick(125000);
        controller.enqueue(bytes(' answer"}'));
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      }
    }),{headers:{'Content-Type':'text/event-stream'}});
  });
  t.mock.timers.enable({apis:['setTimeout']});
  const success=await invoke({...input('slow stream'),stream:true});
  const failed=await invoke(input('slow failure'));
  t.mock.timers.reset();
  assert.equal(sends,2);
  assert.match(success.body,/event: done/);
  assert.match(success.body,/slow answer/);
  assert.equal(failed.json().error.upstreamStatus,503);
});

test('private chat omits local memory copies only for exact text included in this request',()=>{
  const builder=new ContextBuilder(),scene=new LanguageScenes().get('private-chat','text');
  const input={current:{id:'now',text:'Synthetic question'},history:[
    {role:'user',id:'a',text:'Outside window'},{role:'user',id:'b',text:'Repeated line'},
    {role:'user',id:'c',text:'Repeated line'},{role:'assistant',id:'d',text:'Distinct answer'}],
    memories:['Outside window','Repeated line','Synthetic question','Distinct answer',' Repeated line ','Outside window']};
  const original=structuredClone(input);
  const build=(value,count=2)=>builder.build('private-chat',scene,value,{input:24000,settings:{history:count}});
  const result=build(input);
  assert.deepEqual(result,build({...input,memories:['Outside window',' Repeated line ']}));
  assert.equal(result.messages.filter(row=>row.content==='Repeated line').length,2);
  assert.equal(build({...input,memories:['Repeated line']}).tokens.memory,0);
  assert.ok(build({...input,memories:['Repeated line']},0).tokens.memory>0);
  assert.deepEqual(input,original);
});

test('A marked reply only reserves its net cost when the entire original turn fits',()=>{
  const scene=new LanguageScenes().get('private-chat','text'),builder=new ContextBuilder();
  const reply='夏'.repeat(400)+'"\\',question='Earlier question',other='Distinct earlier memory';
  const history=[{role:'user',text:'Older question'},{role:'assistant',text:other},
    {role:'user',text:question},{role:'assistant',text:reply}];
  const current={text:'Now'},memories=[reply,other,reply],before=structuredClone({current,history,memories});
  const build=(values,input=24000,count=1)=>builder.build('private-chat',scene,{current,history,memories:values},
    {input,settings:{history:count}});
  const cost=result=>Object.values(result.tokens).reduce((total,n)=>total+n,result.framingEstimate);
  const control=build([other]);
  const exact=cost(control);
  assert.deepEqual(build(memories,exact),control);
  assert.deepEqual(control.messages.slice(-3),[{role:'user',content:question},{role:'assistant',content:reply},
    {role:'user',content:'Now'}]);
  const tooSmall=build(memories,exact-1);
  assert.equal(tooSmall.tokens.history,0);
  assert.ok(cost(tooSmall)<=exact-1);
  assert.equal(tooSmall.messages.filter(m=>m.content===reply||m.content===question).length,0);
  assert.deepEqual(build([reply],cost(build([]))),build([]));
  assert.deepEqual(build(memories,24000,2),build([],24000,2));
  assert.deepEqual({current,history,memories},before);
});

test('image captions split like text while voice transcripts stay together',async t=>{
  let kind='image';
  const invoke=await harness(t,async()=>json(JSON.stringify({reply:'First.\n\nSecond.\nThird.',media:{kind,bubbleIndex:0,...(kind==='image'&&{description:'A garden in spring.'})}})));
  const send=async()=>{
    const body=input('Please send a '+kind);
    body.input.app={splitBubbles:'enabled',media:kind};
    return (await invoke(body)).json().reply;
  };
  const reply=await send();
  assert.deepEqual(reply.bubbles,['First.','Second.','Third.']);
  assert.equal(reply.media.kind,'image');
  kind='voice';
  assert.equal((await send()).bubbles.length,1);
});

test('a single image caption array splits paragraphs without discarding text at the bubble limit',async t=>{
  const invoke=await harness(t,async()=>json(JSON.stringify({
    reply:['One.\n\nTwo.\n\nThree.'],media:{kind:'image',bubbleIndex:0,description:'A garden.'}
  })));
  const body=input('Send a photo');
  body.context.maxReplies=2;
  body.input.app={splitBubbles:'enabled',media:'image'};
  const reply=(await invoke(body)).json().reply;
  assert.deepEqual(reply.bubbles,['One.','Two.\n\nThree.']);
  assert.equal(reply.media.bubbleIndex,0);
});

test('splitting a single caption cannot make an out-of-range media action valid',async t=>{
  const invoke=await harness(t,async()=>json(JSON.stringify({
    reply:['One.\nTwo.'],media:{kind:'image',bubbleIndex:1,description:'A garden.'}
  })));
  const body=input('Send a photo');
  body.input.app={splitBubbles:'enabled',media:'image'};
  const reply=(await invoke(body)).json().reply;
  assert.equal(reply.media,undefined);
});

test('a long image caption still fits the message limit after line splitting',async t=>{
  const caption=('Word\n').repeat(3100).trim();
  const invoke=await harness(t,async()=>json(JSON.stringify({
    reply:caption,media:{kind:'image',bubbleIndex:0,description:'A garden.'}
  })));
  const body=input('Send a photo');
  body.context.maxReplies=2;
  body.input.app={splitBubbles:'enabled',media:'image'};
  const reply=(await invoke(body)).json().reply;
  assert.equal(reply.bubbles.length,2);
  assert.ok(reply.bubbles.every(b=>b.length<=16000));
  assert.equal(reply.bubbles.join('\n').replace(/\n+/g,'\n'),caption);
});

test('private sticker choices are bound to supplied labels and never interpreted as user text',async t=>{
  let selection=0,request;
  const invoke=await harness(t,async(_,req)=>{
    request=JSON.parse(req.body);
    return json(JSON.stringify({reply:['Hi','There'],stickerIndex:selection}));
  });
  const payload=input('Morning');
  payload.input.app={stickers:'[[0,"Wave"]]'};
  assert.deepEqual((await invoke(payload)).json().reply.sticker,{index:0,name:'Wave'});
  assert.match(JSON.stringify(request.messages),/Wave/);
  assert.equal(request.messages.at(-1).content,'Morning');
  selection=9;
  payload.attemptId=randomUUID();
  assert.equal((await invoke(payload)).json().reply.sticker,undefined);
  selection=0;
  payload.attemptId=randomUUID();
  delete payload.input.app.stickers;
  assert.equal((await invoke(payload)).json().reply.sticker,undefined);
  assert.doesNotMatch(JSON.stringify(request.messages),/Wave|stickerIndex/);
});
