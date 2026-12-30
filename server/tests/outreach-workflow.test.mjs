import test from 'node:test';
import assert from 'node:assert/strict';
import {ConfigRepository} from '../dist/b2/repository.js';
import {contact} from '../dist/core/account-jobs.js';
import {decideSense} from '../dist/core/sense-decision.js';
import {mock} from './sdk-provider.mjs';

const day='2030-01-01';
const diary={name:'generate_character_diary',arguments:{day,text:'We took a walk.'}};
function fixture(t,trigger,protocol='openai-compatible'){
  const models=new ConfigRepository(':memory:');
  t.after(()=>models.close());
  const base='https://provider.example.test/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol,label:'test'},1),2);
  const f={packets:[],active:true,available:true,invites:0,history:[{author:'user',text:'We walked by the river.'}]};
  const candidate=()=>({time:Date.now()-1000,interval:60000,key:'stable',fingerprint:'stable',
    context:{history:f.history}});
  const repo={
    contactCandidate:candidate,senseCandidate:candidate,outreachAccess:()=>({activity:'Morning walk'}),
    accountDailyTargets:()=>({schedule:[],diary:f.available?[day]:[]})
  };
  const amber={snapshot:()=>({canInvite:true,context:{},current:()=>f.active,invite(){f.invites++;return {type:'invite'}}})};
  const transport=async(_url,request)=>{
    assert.equal(request.beforeSend(),true);
    f.packets.push(JSON.parse(request.body.toString()));
    f.onDispatch?.();
    return new Response(mock(protocol,false,false,false,{text:JSON.stringify(f.output)}),{headers:{'content-type':'application/json'}});
  };
  const options={mcp:true,proactiveActions:true,inlineGeneration:true,voiceCall:true};
  const signal=AbortSignal.timeout(5000);
  f.run=()=>trigger==='idle'?
    contact({role:'a',zone:'UTC',...options},repo,models,transport,()=>true,()=>f.active,undefined,signal,amber,'synthetic-owner',undefined,true):
    decideSense('a','UTC',[{id:'sample',kind:'weather',at:Date.now()-1000,reason:'rain_started',data:{}}],
      repo,models,transport,undefined,()=>f.active,signal,undefined,undefined,{...options,owner:'synthetic-owner'},undefined,true);
  return f;
}

for(const trigger of ['idle','sense']){
  test(trigger+' suppresses a detached success and invitation if a diary loses eligibility after dispatch',async t=>{
    const f=fixture(t,trigger);
    f.output={decision:'send',text:'I saved the diary.',action:diary,
      invitation:trigger==='idle'?'invite_amber':'start_voice_call'};
    f.onDispatch=()=>{f.available=false};
    assert.deepEqual(await f.run(),{});
    assert.equal(f.invites,0);
    assert.equal(f.packets.length,1);
  });
}

const step=(id,action)=>({id,...action});
const check={id:'activity',name:'get_character_schedule',arguments:{}};
const ready={from:'activity',path:'status',op:'eq',value:'ok'};
const send=steps=>({decision:'send',text:'Shall we talk?',workflow:{steps}});
for(const trigger of ['idle','sense'])test(trigger+' may choose a safe read and stay silent on a mismatched observation',async t=>{
  for(const [value,sendMessage] of [['ok',true],['empty',false]]){
    const f=fixture(t,trigger);
    f.output={...send([check]),onlyIf:{...ready,value}};
    const result=await f.run();
    assert.equal(!!result.message,sendMessage);
    assert.equal(f.invites,0);
    assert.equal(f.packets.length,1);
  }
  const f=fixture(t,trigger);
  f.output={...send([check]),onlyIf:{...ready,path:'data.activity',value:'Morning walk'}};
  await assert.rejects(f.run());
});
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  for(const trigger of ['idle','sense']){
    test(protocol+' '+trigger+' gates a diary and invitation on the verified schedule in one decision',async t=>{
      const f=fixture(t,trigger,protocol);
      f.output={...send([check,{...step('entry',diary),when:[ready]}]),invitation:'start_voice_call'};
      const result=await f.run();
      assert.equal(f.packets.length,1);
      const wire=JSON.stringify(f.packets[0]);
      assert.match(wire,/get_character_schedule/);
      assert.match(wire,/workflow/);
      assert.doesNotMatch(wire,/Morning walk|use_package/);
      assert.equal(result.message.text,f.output.text);
      assert.deepEqual(result.daily,{kind:'diary',...diary.arguments});
      assert.equal(result.voiceCall,true);
    });
    test(protocol+' '+trigger+' sends nothing when the local receipt fails the condition',async t=>{
      const f=fixture(t,trigger,protocol);
      f.output={...send([check,{...step('entry',diary),when:[{...ready,value:'unavailable'}]}]),invitation:'start_voice_call'};
      assert.deepEqual(await f.run(),{});
      assert.equal(f.packets.length,1);
    });
  }
}
test('idle workflow cannot stage a private record twice or turn an invitation into a second save',async t=>{
  for(const steps of [[step('first',diary),step('second',diary)],
    [check,{...step('entry',diary),bind:[{from:'activity',path:'data.activity',parameter:'text'}]}],
    [check,{...step('entry',diary),when:[{...ready,path:'data.secret'}]}]]){
    const f=fixture(t,'idle');
    f.output={...send(steps),invitation:'invite_amber'};
    await assert.rejects(f.run());
    assert.equal(f.invites,0);
    assert.equal(f.packets.length,1);
  }
});
