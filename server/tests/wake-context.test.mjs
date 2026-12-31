import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {outreachContext} from '../dist/context.js';
import {contact} from '../dist/core/account-jobs.js';
import {decideSense} from '../dist/core/sense-decision.js';
import {WakeService} from '../dist/core/wake-service.js';

const role='a',zone='UTC',start=Date.parse('2030-05-04T09:00:00Z'),minute=60000;
const latest='说'.repeat(9500)+' — Please keep this exact ending.';
const note='Return to the rehearsal.';

function fixture(t,additionalProfile=false){
  t.mock.timers.enable({apis:['Date'],now:start});
  const repo=new ProfileRepository(':memory:'),models=new ConfigRepository(':memory:'),wake=new WakeService(repo,models);
  t.after(()=>{wake.close();repo.close();models.close();});
  repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary) VALUES('fixture','{}','{}','{}')");
  repo.save('char',role,0,{name:'Fixture',permissions:{0:true,14:true},
    ...additionalProfile&&{personality:'长'.repeat(2000)}},randomUUID(),randomUUID());
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,behavior2:true}});
  repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'latest',
    profile:{role,author:'user',text:latest,createdAt:start}}]});
  const base='https://mock.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'fixture',label:'test',model:'mock',protocol:'openai-compatible',parameters:{contextWindow:16384}},1),2);
  wake.configure({role,grants:{enabled:true,plan:true,rhythm:true},
    settings:{enabled:true,background:false,zone,quietStart:'',quietEnd:'',dailyRequests:2,dailyTokens:100000}});
  const schedule=(afterMinutes,note)=>assert.ok(wake.turn(role).complete({action:'schedule',afterMinutes,note}));
  const calls=[];
  const transport=async(_,request)=>{
    assert.equal(request.beforeSend(),true);
    const content=JSON.parse(request.body).messages.find(row=>row.role==='user').content;
    calls.push({bytes:Buffer.byteLength(content),record:JSON.parse(content)});
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"decision":"skip"}'}}],
      usage:{prompt_tokens:8,completion_tokens:2,total_tokens:10}});
  };
  async function run(sense){
    if(!sense)return contact({role,zone,openedAt:start},repo,models,transport,()=>false,()=>true,
      undefined,undefined,undefined,undefined,undefined,true);
    const batch=wake.takeWithSense(role,Date.now(),start);
    assert.equal(batch.opportunity.kind,'self');
    const attempt={failure:'unsent'};
    try{
      return await decideSense(role,zone,[{id:'private-event',kind:'weather',at:Date.now()-1000,reason:'rain_started',data:{}}],
        repo,models,transport,undefined,()=>true,new AbortController().signal,undefined,attempt,{run:batch},undefined,true);
    }finally{batch.finish(attempt.result??'failed');}
  }
  return {calls,run,schedule,repo,report:()=>wake.configure({role}),original:()=>repo.contactCandidate(role).context.history.at(-1).text};
}

for(const sense of [false,true])for(const excess of ['pending','missed','profile']){
  test((sense?'Combined sense':'Standalone')+' preserves due notes and the latest message with oversized '+excess,async t=>{
    const f=fixture(t,excess==='profile');
    if(excess!=='profile')for(let i=0;i<30;i++)f.schedule(excess==='missed'?1:30+i,'计划'+i+'长'.repeat(230));
    f.schedule(6,note);
    f.schedule(6,'Same instant');
    t.mock.timers.tick(6*minute);
    await f.run(sense);
    assert.equal(f.calls.length,1);
    const [{bytes,record}]=f.calls;
    assert.ok(bytes<=(sense?32000:48000));
    assert.equal(record.wake.trigger.note,note);
    assert.equal(record.wake.trigger.companions[0].note,'Same instant');
    assert.equal(record.character.name,'Fixture');
    assert.ok(record.localTime);
    assert.equal(record.history.at(-1).text,latest);
    assert.equal(f.original(),latest);
    if(sense){
      assert.equal(record.observations[0].reason,'rain_started');
      assert.equal(record.memoryAllowed,false);
    }
    const {view,usage}=f.report();
    assert.equal(usage.requests,1);
    assert.equal(view.pending.length,excess==='pending'?30:0);
    if(excess==='missed'){
      const shown=record.wake.missed.map(p=>p.id);
      assert.ok(shown.length>0&&shown.length<30);
      assert.equal(view.missed.length,30-shown.length);
      assert.ok(view.missed.every(item=>!shown.includes(item.id)));
    }else assert.deepEqual(view.missed,[]);
  });
}

test('a large outreach request drops a whole older turn including its trailing reply',()=>{
  const history=[{author:'user',text:'x'.repeat(31990)},{author:'char',text:'Older reply'},
    {author:'user',text:'Current question'},{author:'char',text:'Current reply'}];
  assert.deepEqual(outreachContext({history}).payload.history,history.slice(2));
});

for(const sense of [false,true])test((sense?'Sense':'Fixed idle')+' keeps its trigger when one turn exceeds the remaining space',()=>{
  const history=[{author:'user',text:'x'.repeat(31000)},{author:'char',text:'reply'}];
  const trigger=sense?{observations:[{reason:'rain_started'}]}:{localTime:'09:00'};
  const input={...trigger,history,character:{userPersona:'y'.repeat(2000)}};
  const sent=JSON.parse(outreachContext(input).request);
  assert.deepEqual(sent,{...input,history:[]});
  assert.equal(input.history.length,2);
});

test('proactive context protects the recent exchange before optional background',()=>{
  const history=[{author:'user',text:'A'.repeat(9000)},{author:'char',text:'Just answered'}];
  for(const trigger of [undefined,'idle','event']){
    const source={history,characterActivity:'B'.repeat(24000)};
    const sent=JSON.parse(outreachContext(source,trigger).request);
    assert.deepEqual(sent.history.map(m=>m.text.length),[9000,13]);
    assert.deepEqual(sent.history,history);
    assert.equal(sent.characterActivity,undefined);
  }
});

for(const sense of [false,true])test((sense?'Sense':'Idle')+' receives recent user bubbles and the actual answer in order',async t=>{
  const f=fixture(t);
  const parts=['It was sunny.\nThen it rained.','I am home now.'];
  const messages=[{author:'user',text:parts.join('\n'),bubbleParts:parts},{author:'char',text:'Glad you got home.'}];
  for(const [i,m] of messages.entries())f.repo.conversations.saveMessages(role,randomUUID(),{action:'append',
    messages:[{id:randomUUID(),profile:{role,...m,createdAt:start+1+i}}]});
  f.schedule(6,note);
  t.mock.timers.tick(6*minute);
  await f.run(sense);
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.calls[0].record.history.slice(-3),[...parts.map(text=>({author:'user',text})),messages[1]]);
  assert.equal(f.repo.contactCandidate(role).recent.at(-2).text,parts.join('\n'));
});
