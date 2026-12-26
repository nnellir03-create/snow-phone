import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {accountAgents,roleEvents} from '../dist/core/agent-runtime.js';
import {contact} from '../dist/core/account-jobs.js';
import {decideSense} from '../dist/core/sense-decision.js';

function setup(t){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-05-01T23:59:59Z')});
  const repo=new ProfileRepository(':memory:'),models=new ConfigRepository(':memory:');
  t.after(()=>{repo.close();models.close();});
  const base='https://model.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'mock',label:'Test',model:'fixture',protocol:'openai-compatible',parameters:{}},1),2);
  repo.db.prepare("INSERT INTO imports(digest,summary,conversation_summary,apps_summary) VALUES('mock','{}','{}','{}')").run();
  repo.save('char','a',0,{name:'A',permissions:{0:true,14:true}},randomUUID(),randomUUID());
  let revision=0;
  const toggle=toggle0=>{
    revision=repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{toggle0,interval:1}}).revision;
  };
  toggle(true);
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:'source',
    profile:{role:'a',author:'user',text:'合成对话',createdAt:Date.now()-120000}}]});
  return {repo,models,toggle};
}
const reply=()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"decision":"send","text":"Late"}'}}]});
test('the server excludes expired or future idle slots before taking any claim',async t=>{
  const {repo,models}=setup(t),openedAt=Date.now(),claims=[];
  const wake=()=>contact({role:'a',zone:'UTC',openedAt},repo,models,()=>assert.fail('unexpected dispatch'),
    (_,time)=>{claims.push(time);return false;},()=>true);
  await wake();
  t.mock.timers.tick(59999);
  await wake();
  assert.deepEqual(claims,[]);
  t.mock.timers.tick(1);
  await wake();
  assert.deepEqual(claims,[openedAt+60000]);
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:'fresh',
    profile:{role:'a',author:'user',text:'fixture',createdAt:Date.now()}}]});
  await wake();
  assert.deepEqual(claims,[openedAt+60000]);
});
test('revoking then restoring global wake never revives an old sense decision',t=>{
  const {repo,toggle}=setup(t),event=roleEvents.sense(repo,'a');
  assert.ok(event.current());
  toggle(false);
  assert.ok(!event.current());
  toggle(true);
  assert.ok(!event.current());
  assert.ok(roleEvents.sense(repo,'a').current());
});
for(const kind of ['idle','sense'])test(kind+' drops a late decision across local midnight',async t=>{
  const {repo,models}=setup(t);
  const transport=async(_,request)=>{
    assert.ok(request.beforeSend());
    t.mock.timers.tick(1500);
    return reply();
  };
  const result=kind==='idle'?await contact({role:'a',zone:'UTC'},repo,models,transport,()=>true,()=>true):
    await decideSense('a','UTC',[{kind:'activity',at:Date.now(),id:'fixture',reason:'test',data:{}}],
      repo,models,transport,undefined,()=>true,new AbortController().signal);
  assert.deepEqual(result,{});
});
test('a sent idle request that ignores cancellation yields to chat without waiting for its reply',async t=>{
  const {repo,models}=setup(t);
  const started=Promise.withResolvers(),late=Promise.withResolvers();
  let released=false;
  const idle=contact({role:'a',zone:'UTC'},repo,models,async(_,request)=>{
    assert.equal(request.beforeSend(),true);
    started.resolve();
    await late.promise;
    return reply();
  },()=>({release(){released=true;},skip(){}}),()=>true);
  await started.promise;
  const gate=accountAgents(repo),chat=gate.acquire('a',new AbortController().signal);
  await setImmediate();
  const queued=gate.counts.queued;
  late.resolve();
  assert.deepEqual(await idle,{});
  (await chat)();
  assert.equal(queued,0);
  assert.equal(released,false);
});
