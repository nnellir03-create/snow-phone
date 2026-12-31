import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {accountAgents} from '../dist/core/agent-runtime.js';
import {gardenVisits,planGardenVisit,independentGarden} from '../dist/core/dream-garden.js';
import {dreamSpecies} from '../dist/core/couple-reading-tools.js';
import {consistentResult} from '../dist/core/app-tool-policy.js';
import {outreachApps} from '../dist/core/outreach-apps.js';
import {mock} from './sdk-provider.mjs';

const now=Date.parse('2026-12-26T16:00:01Z'),day='2026-12-27',zone='Asia/Hong_Kong';
const active={started:now-4000,species:'pinkrose',days:[]};
const saved={enabled:true,active};
const plants=runInNewContext(readFileSync(new URL('../../frontend/dream-plants.js',import.meta.url),'utf8')+'\ncreateDreamPlants()');
const profile='My name is 如月 🌷';
const text='I found a little light by the pool.';
function fixture(t,{protocol='openai-compatible',response=text,finish,parameters={},
    base='https://model.example.test/v1/',model='fixture',draw,limits,afterSend,garden={dream:saved},accept=true}={}){
  t.mock.timers.enable({apis:['Date'],now});
  const repo=new ProfileRepository(':memory:'),models=new ConfigRepository(':memory:');
  t.after(()=>{repo.close();models.close()});
  repo.db.prepare("INSERT INTO imports(digest,summary,apps_summary,conversation_summary,social_summary) VALUES('mock','{}','{}','{}','{}')").run();
  const grants=repo.appGrants(true);
  let revision=0,selection=0;
  const settings=(toggle0=true,behavior4=true)=>{
    revision=repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{toggle0,behavior4}}).revision;
  };
  const desktop=id=>repo.social.saveRecord(randomUUID(),{domain:'social-settings',role:null,id:'selection',
    expectedRevision:selection++,value:{coupleDesktopRoleId:id,togetherRoleId:'b'}});
  const setRole=(role,on)=>repo.save('char',role,repo.get('char',role)?.revision??0,
    {name:role,personality:role==='a'?profile:'other profile',permissions:{0:on}},randomUUID(),randomUUID());
  settings();
  for(const role of ['a','b']){
    setRole(role,true);
    grants.allow(role,'garden.read');
    if(accept)repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,
      value:{acceptedAt:1,garden,invitation:{question:'Do not copy this other activity.'}}});
  }
  desktop('a');
  models.approve(base,models.read().revision);
  const id=models.save({base,protocol,label:'Synthetic',model,key:'fixture-key',parameters},models.read().revision);
  models.activate(id,models.read().revision);
  const packets=[];
  if(limits)accountAgents(repo,limits);
  const api=gardenVisits(repo,models,async(_,input)=>{
    assert.ok(input.beforeSend());
    packets.push(JSON.parse(input.body.toString()));
    await afterSend?.({repo,models,grants,desktop,settings});
    const reply=JSON.parse(mock(protocol,false,false,false,{text:response}));
    if(finish)reply.choices[0].finish_reason=finish;
    return new Response(JSON.stringify(reply),{headers:{'content-type':'application/json'}});
  },draw);
  const request=(page=api.issue(),role='a',signal=new AbortController().signal)=>api.visit({page,role,zone},()=>true,signal);
  return {repo,grants,settings,desktop,setRole,api,request,packets};
}

test('a silent visit still tends the plant, without consuming the independent garden note',async t=>{
  const {repo,request,packets,grants}=fixture(t,{draw:()=>0});
  repo.naturalWake=()=>true;
  const result=await request();
  assert.deepEqual(result.actions,['care']);
  assert.equal(result.note,undefined);
  assert.equal(packets.length,0);
  const draft=structuredClone({dream:saved});
  assert.equal(plants.visit(draft,result,day),true);
  assert.equal(draft.dream.recent,undefined);
  assert.ok(draft.dream.active.days[0].char);
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:1,value:{garden:draft}});
  const source=independentGarden(repo,'a',zone,now);
  assert.equal(source.context.plant,'blush rose');
  assert.equal(source.context.characterCareToday,'water');
  assert.equal(source.save(text),true);
  assert.equal(source.save('Another note.'),false);
  assert.equal(independentGarden(repo,'a',zone,now),undefined);
  const garden=repo.social.read('a','garden').couples[0].payload.garden;
  assert.equal(garden.dream.recent[0].note,text);
  assert.equal(garden.dream.active.notes[0].note,text);
  assert.deepEqual(garden.dream.active.days,structuredClone(draft.dream.active.days));
  t.mock.timers.tick(86400000);
  const next=independentGarden(repo,'a',zone,Date.now());
  assert.equal(next.save(text),false);
  grants.remove('a','garden.read');
  assert.equal(next.save('A new morning.'),false);
});

test('independent notes leave jellyfish invitations and seed gifts usable without extra prose',async t=>{
  const draws=[0,1,4,3,13,0];
  const {repo,request,packets}=fixture(t,{draw:()=>draws.shift()});
  repo.naturalWake=()=>true;
  const result=await request();
  assert.ok(result.actions.includes('invite'));
  assert.ok(result.actions.includes('seed'));
  assert.equal(result.note,undefined);
  assert.equal(packets.length,0);
  const draft=structuredClone({dream:saved});
  assert.equal(plants.visit(draft,result,day),true);
  assert.equal(draft.dream.invite.at,now);
  assert.equal(draft.dream.gift,'camellia');
  assert.equal(draft.dream.recent,undefined);
});

test('garden permission alone supports care with a dormant old pot and all wake controls off',async t=>{
  const {settings,setRole,request,packets,grants}=fixture(t,{garden:{active:{species:'lemon'},dream:saved},draw:()=>0});
  settings(false,false);
  setRole('a',false);
  const visit=await request();
  assert.ok(visit.actions?.includes('care'));
  grants.remove('a','garden.read');
  assert.deepEqual(await request(),{});
  assert.equal(packets.length,1);
});

for(const [label,base,model,tokens,expected] of [
  ['11lab garden','https://11lab.cn/v1/','ais-gemini-3.8-flash',undefined,undefined],
  ['explicit lower ceiling','https://11lab.cn/v1/','ais-gemini-3.8-flash',127,127],
  ['high model setting','https://11lab.cn/v1/','ais-gemini-3.8-flash',4096,4096],
  ['different host','https://model.example.test/v1/','ais-gemini-3.8-flash',undefined,undefined],
  ['different model','https://11lab.cn/v1/','another',undefined,undefined]
])test('Garden model allowance: '+label,async t=>{
  const {request,packets}=fixture(t,{base,model,parameters:tokens?{tokens}:{},draw:()=>0});
  assert.equal((await request()).note,text);
  assert.equal(packets.length,1);
  assert.equal(packets[0].max_tokens,expected);
  assert.match(packets[0].messages[0].content,/200 characters/);
});

test('A truncated model note never escapes as a server error or gets replayed',async t=>{
  const {request,api,packets}=fixture(t,{draw:()=>0,finish:'length',response:'Look what caught the moonlight,'});
  const page=api.issue();
  assert.deepEqual(await request(page),{});
  assert.deepEqual(await request(page),{});
  assert.equal(packets.length,1);
});
for(const [tokens,expected] of [[undefined,undefined],[120,120],[4096,4096]]){
  test('Visit output allowance follows the global snapshot without a scene limit: '+tokens,async t=>{
    const {request,packets}=fixture(t,{draw:()=>0,parameters:tokens?{tokens}:{}});
    assert.equal((await request()).note,text);
    assert.equal(packets[0].max_tokens,expected);
  assert.match(packets[0].messages[0].content,/200 characters/);
  });
}

const whiteSeed=[0,0,3,13],invitation=[1,0,3],both=[0,1,4,3,13];
for(const [label,draws,response] of [
  ['pot mistaken for a seed',whiteSeed,'I found a seed for you, a delicate pink rose.'],
  ['invitation without a jellyfish',invitation,'Hold the pink rose close to the moonlit pool.'],
  ['observation instead of an invitation',invitation,'I tapped a glowing jellyfish by the pool.'],
  ['unplanned gift',[1,0,0],"I'll leave a pink rose by the moonlit pool as a special gesture for you."],
  ['unplanned invitation',[1,0,1],'Come tap a glowing jellyfish together with me.'],
  ['seed takes precedence over the invitation',both,'I found a white camellia seed for you.']
])test('Reject mismatched visit text: '+label,async t=>{
  const numbers=[...draws];
  const {api,request,packets}=fixture(t,{draw:()=>numbers.shift(),response});
  const page=api.issue();
  assert.deepEqual(await request(page),{});
  assert.deepEqual(await request(page),{});
  assert.equal(packets.length,1);
  assert.equal(numbers.length,0);
});

for(const [label,draws,response,focus] of [
  ['white camellia',whiteSeed,'Sparrow, I saved a white camellia seed for you.','seed'],
  ['invitation with a seed',both,'Sparrow, shall we tap a glowing jellyfish together?','invitation'],
  ['quiet thought',[1,0,0],'I still save the quietest bit of moonlight for you.','note'],
  ['care and seed',[0,1,2,2,0,13],'A white camellia seed for you, tucked here by the pool.','seed']
])test('Garden brief separates the pot from the selected subject: '+label,async t=>{
  const numbers=[...draws];
  const {request,packets}=fixture(t,{draw:()=>numbers.shift(),response});
  const result=await request();
  assert.equal(result.note,response);
  assert.equal(packets.length,1);
  const [system,user]=packets[0].messages;
  const facts=JSON.parse(user.content);
  assert.equal(facts.focus,focus);
  assert.equal(facts.character.personality,profile);
  assert.doesNotMatch(user.content,/pinkrose|blush rose|growthDays|pink rose/i);
  if(draws.includes(13)){
    assert.equal(facts.foundSeed,'white camellia');
    assert.equal(result.seed,'camellia');
  }
  if(focus==='seed')assert.match(system.content,/white camellia seed/);
  if(focus==='invitation')assert.match(system.content,/Your only task is to invite/);
  assert.equal(numbers.length,0);
});

test('Plan a single legal visit, including a second contribution on bloom day',()=>{
  assert.deepEqual([...plants.ids],dreamSpecies.options);
  const last=limit=>limit-1;
  const days=Array.from({length:7},(_,i)=>({day:'2026-12-'+(21+i),user:{task:'dust',at:now-1}}));
  const garden={...saved,active:{...active,days},inviteDay:day};
  const result=planGardenVisit(garden,day,last);
  assert.deepEqual(result.actions,['care','touch','note']);
  assert.equal(result.task,'dust');
  days[6].char={at:now,task:'sun'};
  assert.ok(!planGardenVisit(garden,day,last).actions.includes('care'));
  assert.ok(!planGardenVisit(garden,'2026-12-28',last).actions.includes('care'));
  const numbers=[0,2,3,2,1,0,0];
  const gift=planGardenVisit({...saved,beds:[{species:'pinkrose'}],found:['cosmos']},day,()=>numbers.shift());
  assert.deepEqual(gift.actions,['seed','care','touch']);
  assert.equal(gift.seed,'forgetmenot');
  assert.equal(gift.task,'water');
  for(const g of [{gift:'lilybell'},{seedDay:day},{beds:Array(18).fill({species:'cosmos'})}]){
    const values=[2,2,1,0];
    assert.ok(!planGardenVisit({...g,inviteDay:day},day,limit=>Math.min(limit-1,values.shift())).seed);
  }
});

for(const protocol of ['openai-compatible','anthropic-native','gemini-native']){
  test(protocol+' writes only a note, once, for the eligible desktop partner',async t=>{
    const {api,request,repo,packets}=fixture(t,{protocol,draw:()=>0});
    const page=api.issue();
    const [result,duplicate]=await Promise.all([request(page),request(page)]);
    assert.deepEqual(duplicate,{});
    assert.equal(result.day,day);
    assert.equal(result.tool,'visit_dream_garden');
    assert.equal(result.note,text);
    assert.ok(result.actions.length>0&&result.actions.length<=3);
    assert.equal(new Set(result.actions).size,result.actions.length);
    const draft={dream:structuredClone(saved)};
    assert.ok(plants.visit(draft,result,day));
    assert.equal(plants.visit(draft,result,day),false);
    assert.equal(draft.dream.recent[0].note,text);
    assert.deepEqual(repo.social.read('a','garden').couples[0].payload.garden,{dream:saved});
    assert.equal(packets.length,1);
    assert.equal(packets[0].tools,undefined);
    const raw=JSON.stringify(packets[0]);
    assert.ok(raw.includes(profile));
    assert.match(raw,/Use English by default/);
    assert.match(raw,/tap a glowing jellyfish together/);
    assert.match(raw,/one plain line under 200 characters/);
    assert.match(raw,/never a checklist/);
    assert.match(raw,/without quoting private details/);
    assert.doesNotMatch(raw,/other profile|Do not copy|fixture-key|history":\[/);
    assert.deepEqual(await request(page),{});
    assert.equal(packets.length,1);
  });
}

for(const protocol of ['openai-compatible','anthropic-native','gemini-native']){
  for(const [draws,response] of [[whiteSeed,'A white camellia seed for you.'],
    [invitation,'Shall we tap a glowing jellyfish together?']]){
    test(protocol+' keeps exact facts in '+(draws===whiteSeed?'seed notes':'invitations'),async t=>{
      const numbers=[...draws];
      const {request,packets}=fixture(t,{protocol,response,draw:()=>numbers.shift()});
      const result=await request();
      assert.equal(result.note,response);
      assert.equal(packets.length,1);
      assert.ok(JSON.stringify(packets).includes(profile));
      assert.match(JSON.stringify(packets),draws===whiteSeed?/white camellia seed/:/Your only task is to invite/);
      assert.equal(numbers.length,0);
    });
  }
}

test('Only the garden grant, selected partner and current document authorize optional visits, independent of wake',async t=>{
  const {request,api,packets,settings,desktop,setRole,grants}=fixture(t,{draw:()=>0});
  assert.deepEqual(await request(api.issue(),'b'),{});
  assert.deepEqual(await request(randomUUID()),{});
  const expired=api.issue();
  t.mock.timers.tick(301000);
  assert.deepEqual(await request(expired),{});
  desktop('');
  assert.deepEqual(await request(),{});
  desktop('a');
  assert.equal(packets.length,0);
  settings(false,true);
  assert.equal((await request()).role,'a');
  settings(true,false);
  assert.equal((await request()).role,'a');
  settings();
  setRole('a',false);
  assert.equal((await request()).role,'a');
  assert.equal(packets.length,3);
  setRole('a',true);
  grants.remove('a','garden.read');
  assert.deepEqual(await request(),{});
  assert.equal(packets.length,3);
});
test('Only the selected partner’s refusals matter, and private message text never goes upstream',async t=>{
  const {repo,request,packets}=fixture(t,{draw:()=>0});
  const send=(role,text)=>repo.conversations.saveMessages(role,randomUUID(),{action:'append',
    messages:[{id:randomUUID(),profile:{role,author:'user',text,createdAt:now}}]});
  send('b','Never water the flowers.');
  send('a','The blue umbrella is mine.');
  assert.equal((await request()).role,'a');
  assert.doesNotMatch(JSON.stringify(packets),/umbrella|Never water/);
  send('a','不要再帮我照顾花园了。');
  assert.deepEqual(await request(),{});
  assert.equal(packets.length,1);
});
test('Changing configuration while the provider is writing discards the response',async t=>{
  const {request,packets}=fixture(t,{afterSend:({models})=>models.approve('https://second.example.test/v1/',models.read().revision)});
  assert.deepEqual(await request(),{});
  assert.equal(packets.length,1);
});
for(const [label,options] of [
  ['missing garden',{accept:false}],['opted out',{garden:{dream:{...saved,enabled:false}}}],
  ['old pot without a dream garden',{garden:{active:{species:'lemon'}}}],
  ['malformed plant',{garden:{dream:{enabled:true,active:{species:'pinkrose',days:[{}]}}}}]
])test(label+' does not dispatch a model request',async t=>{
  const {request,packets}=fixture(t,options);
  assert.deepEqual(await request(),{});
  assert.equal(packets.length,0);
});
for(const [label,options] of [
  ['Revoking then regranting access',{afterSend:({grants})=>{grants.remove('a','garden.read');grants.allow('a','garden.read')}}],
  ['Changing partners',{afterSend:({desktop})=>desktop('b')}],
  ['Crossing midnight',{midnight:true}],
  ['Plain tool instruction',{response:'visit_dream_garden(water)'}],
  ['Model trying to select actions',{response:'{"actions":["archive"]}'}],
  ['Editing the pot',{afterSend:({repo})=>repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',
    expectedRevision:1,value:{garden:{dream:{enabled:false}}}})}]
])test(label+' discards the entire visit without retry',async t=>{
  const {request,api,packets}=fixture(t,options.midnight?{afterSend:()=>t.mock.timers.tick(86400000)}:options);
  const page=api.issue();
  assert.deepEqual(await request(page),{});
  assert.deepEqual(await request(page),{});
  assert.equal(packets.length,1);
});

test('Read tools expose seven-day status, not plant notes, and never offer a legacy care slot',t=>{
  const garden={dream:{...saved,active:{...active,notes:[{note:'hidden'}],days:[{day,user:{task:'water',at:now-1}}]}}};
  const {repo}=fixture(t,{garden});
  const apps=outreachApps(repo,'a',zone,now);
  const read=name=>apps.read({name,callId:name,arguments:{}});
  assert.deepEqual(read('get_garden_status'),{status:'ok',data:{species:'pinkrose',care:1,careGoal:7,health:100,source:'saved_state'}});
  assert.deepEqual(read('get_garden_tasks'),{status:'ok',data:{tasks:[{task:'care',goal:1,completed:1}]}});
  assert.ok(!apps.definitions.some(d=>d.name==='tend_shared_plant'));
  for(const data of [{species:'lemon'},{care:8},{careGoal:8},{health:90}])
    assert.equal(consistentResult('get_garden_status',{},{status:'ok',data:{
      species:'pinkrose',care:1,careGoal:7,health:100,source:'saved_state',...data}}),false);
});

test('Foreground chat supersedes a slow visit and a competing wake skips the busy role',async t=>{
  const sent=Promise.withResolvers(),late=Promise.withResolvers();
  const {repo,api,request,packets}=fixture(t,{afterSend:()=>{sent.resolve();return late.promise;}});
  const gate=accountAgents(repo),page=api.issue();
  const visit=request(page);
  await sent.promise;
  assert.equal(await gate.duringContact('a',()=>assert.fail('duplicate wake')),undefined);
  const release=await gate.acquire('a',new AbortController().signal);
  assert.deepEqual(await visit,{});
  assert.deepEqual(await request(),{});
  release();
  late.resolve();
  assert.deepEqual(await request(page),{});
  assert.equal(packets.length,1);
  assert.deepEqual(gate.counts,{active:0,queued:0});
});

for(const reason of ['page close','timeout','provider failure'])test(reason+' never replays a visit',async t=>{
  const controller=new AbortController(),late=Promise.withResolvers();
  const {request,api,packets}=fixture(t,{limits:{stepMs:50},afterSend:()=>{
    if(reason==='provider failure')throw Error('offline');
    if(reason==='page close')controller.abort();
    return late.promise;
  }});
  const page=api.issue();
  await assert.rejects(request(page,'a',controller.signal));
  late.resolve();
  assert.deepEqual(await request(page),{});
  assert.equal(packets.length,1);
});

test('Reject overlong garden text without retry',async t=>{
  const {request,api,packets}=fixture(t,{response:'x'.repeat(200)});
  const page=api.issue();
  assert.deepEqual(await request(page),{});
  assert.deepEqual(await request(page),{});
  assert.equal(packets.length,1);
});
test('Independent garden, sense and idle lanes coexist but the same garden visit cannot race itself',async t=>{
  const sent=Promise.withResolvers(),late=Promise.withResolvers();
  const {repo,api,request,packets}=fixture(t,{draw:()=>0,afterSend:()=>{sent.resolve();return late.promise;}});
  const gate=accountAgents(repo);
  const visit=request(api.issue());
  await sent.promise;
  try{
    assert.equal(await gate.duringContact('a',async()=>true,'idle'),true);
    assert.equal(await gate.duringContact('a',async()=>true,'sense'),true);
    assert.equal(await gate.duringContact('a',()=>assert.fail('duplicate garden'),'garden'),undefined);
  }finally{late.resolve();}
  assert.ok((await visit).id);
  assert.equal(packets.length,1);
});
