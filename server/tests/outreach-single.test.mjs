import {test} from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {SenseAccess} from '../dist/core/sense.js';
import {singleOutreach} from '../dist/core/outreach-plan.js';
import {SenseJournal} from '../dist/core/sense-store.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {contact} from '../dist/core/account-jobs.js';
import {decideSense} from '../dist/core/sense-decision.js';

function fixture(t,kind){
  const models=new ConfigRepository(':memory:');
  t.after(()=>models.close());
  const base='https://example.test/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
  const f={packets:[],reads:[],text:'How did I sleep?',active:true,options:{mcp:true,voiceCall:true}};
  const candidate=()=>({time:Date.now()-500,interval:60000,key:'stable',fingerprint:'stable',timeAware:true,
    context:{history:[{author:'user',text:f.text}]}});
  const repo={timeAware:()=>true,contactCandidate:candidate,senseCandidate:candidate,outreachAccess:()=>({activity:'Morning walk'}),
    accountDailyTargets:()=>({schedule:[],diary:['2030-01-01']})};
  const reader={role:'a',verify(){assert.ok(f.active)},async read(args){
    f.reads.push(args);
    return {category:'sleep',status:'recorded',records:[{data:{sleepMinutes:307}}]};
  }};
  const transport=async(_url,req)=>{
    assert.ok(req.beforeSend());
    const packet=JSON.parse(req.body.toString());
    f.packets.push(packet);
    f.onDispatch?.();
    if(f.tool&&f.packets.length===1)return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',
      tool_calls:[{id:'only',type:'function',function:{name:'get_local_time',arguments:'{}'}}]}}]});
    return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(f.output)}}]});
  };
  Object.assign(f,{repo,models,transport});
  f.output={decision:'send',text:'Free for a chat?'};
  f.attempt={failure:'unknown'};
  const signal=AbortSignal.timeout(4000);
  f.run=()=>kind==='idle'?
    contact({role:'a',zone:'UTC',...f.options},repo,models,transport,()=>true,()=>f.active,()=>reader,signal,undefined,'synthetic-owner',undefined,true):
    decideSense('a','UTC',[{id:'sample',kind:'weather',at:Date.now()-1000,reason:'rain_started',data:{}}],repo,models,transport,undefined,
      ()=>f.active,signal,reader,f.attempt,{...f.options,owner:'synthetic-owner'},undefined,true);
  return f;
}

for(const kind of ['idle','event']){
  test(kind+' reads only the relevant authorized data before the only model request',async t=>{
    const f=fixture(t,kind);
    f.output.action={name:'start_voice_call',arguments:{}};
    const result=await f.run();
    assert.equal(f.packets.length,1);
    assert.deepEqual(f.reads,[{category:'sleep',mode:'latest'}]);
    const wire=JSON.stringify(f.packets[0]);
    assert.match(wire,/sleepMinutes/);
    assert.match(wire,/307/);
    assert.match(wire,/utcOffsetMinutes/);
    assert.match(wire,/start_voice_call/);
    assert.doesNotMatch(wire,/use_package|Morning walk/);
    assert.equal(result.voiceCall,true);
    assert.equal(result.message.text,f.output.text);
  });
  test(kind+' rejects an unexpected tool without a continuation request',async t=>{
    const f=fixture(t,kind);
    f.tool=true;
    const [outcome]=await Promise.allSettled([f.run()]);
    assert.equal(f.packets.length,1);
    assert.equal(outcome.status,'rejected');
    if(kind==='event')assert.equal(f.attempt.failure,'unknown');
  });
  test(kind+' rejects an unoffered phone invitation and does not prefetch sensor data on refusal',async t=>{
    const f=fixture(t,kind);
    f.text='不要打电话，也不要查看我的睡眠。';
    f.output.action={name:'start_voice_call',arguments:{}};
    await assert.rejects(f.run());
    assert.equal(f.packets.length,1);
    assert.deepEqual(f.reads,[]);
    assert.doesNotMatch(JSON.stringify(f.packets[0]),/start_voice_call|sleepMinutes/);
  });
  test(kind+' direct text keeps its decision when MCP is absent',async t=>{
    const f=fixture(t,kind);
    f.options={};
    f.output={decision:'skip'};
    assert.deepEqual(await f.run(),{});
    assert.equal(f.packets.length,1);
    assert.deepEqual(f.reads,[{category:'sleep',mode:'latest'}]);
  });
}
test('one invalid sense response consumes the decision without scheduling a new model request',async t=>{
  const f=fixture(t,'event');
  f.output={decision:'malformed'};
  await assert.rejects(f.run());
  assert.equal(f.attempt.failure,'unknown');
  assert.equal(f.packets.length,1);
});
for(const kind of ['idle','event']){
  test(kind+' uses the same message for an authorized diary, with no generation ticket for legacy clients',async t=>{
    for(const inline of [true,false]){
      const f=fixture(t,kind);
      f.options={...f.options,proactiveActions:true,...inline&&{inlineGeneration:true}};
      f.text='We went for a short walk.';
      const day='2030-01-01',text='I enjoyed the walk.';
      if(inline)f.output.action={name:'generate_character_diary',arguments:{day,text}};
      const result=await f.run();
      assert.equal(f.packets.length,1);
      assert.equal(JSON.stringify(f.packets[0]).includes('generate_character_diary'),inline);
      assert.deepEqual(result.daily,inline?{day,text,kind:'diary'}:undefined);
    }
  });
  test(kind+' cannot hand off a diary when the model omitted its content',async t=>{
    const f=fixture(t,kind);
    f.options={...f.options,proactiveActions:true,inlineGeneration:true};
    f.output.action={name:'generate_character_diary',arguments:{day:'2030-01-01'}};
    await assert.rejects(f.run(),{code:'invalid_tool_arguments'});
    assert.equal(f.packets.length,1);
  });
  test(kind+' checks grants after model completion and drops a stale reply',async t=>{
    const f=fixture(t,kind);
    f.onDispatch=()=>{f.active=false};
    f.output.action={name:'start_voice_call',arguments:{}};
    await assert.rejects(f.run());
    assert.equal(f.packets.length,1);
  });
}

for(const invitation of ['start_voice_call','invite_amber']){
  test('a save and '+invitation+' must both pass validation before staging either operation',async()=>{
    for(const state of ['allowed','invalid arguments','revoked','duplicate invitation']){
      const applied=[];
      let sent=0;
      const operation={name:'create_signed_note',description:'Create a note.',inputSchema:{type:'object'},
        validateArguments:args=>args.title==='Synthetic'};
      const apps={definitions:[operation],verify(){},read(call){
        applied.push(call.name);
        return {status:'pending_delivery'};
      }};
      const outreach={apps,voice:()=>applied.push('start_voice_call'),bar:()=>applied.push('invite_amber')};
      if(state==='revoked')delete outreach[invitation==='start_voice_call'?'voice':'bar'];
      const action=state==='duplicate invitation'?{name:invitation,arguments:{}}:
        {name:'create_signed_note',arguments:{title:state==='invalid arguments'?'':'Synthetic'}};
      const content=JSON.stringify({decision:'send',text:'Hi',action,invitation});
      const send=()=>singleOutreach({url:new URL('https://mock.example.test/v1'),key:'synthetic',model:'fixture',
        signal:AbortSignal.timeout(5000),stream:false,strictSingle:true,onProgress(){},onHeaders(){},
        messages:[{role:'system',content:'Choose a decision.'},{role:'user',content:'Synthetic message'}],
        transport:async()=>{
          sent++;
          return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
        }},undefined,undefined,outreach,[]);
      if(state==='allowed')assert.deepEqual(JSON.parse(await send()),{decision:'send',text:'Hi'});
      else await assert.rejects(send());
      assert.equal(sent,1);
      assert.deepEqual(applied,state==='allowed'?['create_signed_note',invitation]:[]);
    }
  });
}

test('only an authorized schedule reaches the original proactive request',async t=>{
  for(const mcp of [true,false]){
    const f=fixture(t,'idle');
    if(!mcp)f.options={};
    f.text='What are you doing now?';
    await f.run();
    assert.equal(f.packets.length,1);
    assert.equal(JSON.stringify(f.packets[0]).includes('Morning walk'),mcp);
    assert.deepEqual(f.reads,[]);
  }
});

test('a malformed model reply cannot bill the same observation again at the next polling interval',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const f=fixture(t,'event');
  const device={journal:new SenseJournal()};
  const archive=new ProfileRepository(':memory:');
  t.after(()=>archive.close());
  f.repo.turnEffects=archive.turnEffects.bind(archive);
  f.repo.transaction=archive.transaction.bind(archive);
  const app=Fastify();
  t.after(async()=>{device.journal.close();await app.close()});
  const sense=new SenseAccess({find:()=>device},'synthetic',f.repo,()=>true);
  sense.register(app,{authorize(){}},f.models,f.transport,undefined,undefined,undefined,true);
  const check=()=>app.inject({method:'POST',url:'/api/v1/b2/sense-contact',payload:{role:'a',zone:'UTC'}});
  device.journal.add({kind:'location',at:Date.now(),source:'phone',data:{place:'Synthetic park'}});
  f.output={decision:'malformed'};
  assert.notEqual((await check()).statusCode,200);
  assert.equal(f.packets.length,1);
  for(const elapsed of [60000,120000,600000]){
    t.mock.timers.tick(elapsed);
    assert.deepEqual((await check()).json(),{});
    assert.equal(f.packets.length,1);
  }
  device.journal.add({kind:'location',at:Date.now(),source:'phone',data:{place:'Synthetic lake'}});
  f.output={decision:'skip'};
  assert.deepEqual((await check()).json(),{handled:true});
  assert.equal(f.packets.length,2);
});
test('Independent receipt isolation: an idle reply records actual device access',async t=>{
  const f=fixture(t,'idle');
  f.options.independent=true;
  const result=await f.run();
  assert.deepEqual(f.reads,[{category:'sleep',mode:'latest'}]);
  assert.equal(result.senseUsed,true);
  assert.equal(result.message.text,f.output.text);
});
