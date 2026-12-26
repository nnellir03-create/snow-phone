import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ModelQueue,contact,due,waitForDaily} from '../dist/core/account-jobs.js';
import {accountAgents} from '../dist/core/agent-runtime.js';

test('chat gets the next available slot; cancelled work is removed',async()=>{
  const q=new ModelQueue(1),signal=new AbortController().signal;
  const release=await q.acquire(false,signal);
  const order=[];
  const slow=q.acquire(false,signal).then(end=>{order.push('background');end()});
  const controller=new AbortController();
  const gone=q.acquire(true,controller.signal);
  controller.abort();
  await assert.rejects(gone);
  const foreground=q.acquire(true,signal).then(end=>{order.push('chat');end()});
  release();
  await Promise.all([foreground,slow]);
  assert.deepEqual(order,['chat','background']);
});
test('offline catch-up excludes the logout interval and anything older than 24h',()=>{
  const now=200000000;
  assert.ok(due(now-86400000,now,0));
  assert.ok(!due(now-86400001,now,0));
  assert.ok(!due(now-10,now,now-5));
  assert.ok(!due(now+1,now,0));
});

async function idleFixture(t){
  const root=await mkdtemp(join(tmpdir(),'snow-idle-')),file=join(root,'synthetic.sqlite');
  const repo=new ProfileRepository(file),other=new ProfileRepository(file),models=new ConfigRepository(':memory:');
  t.after(async()=>{models.close();other.close();repo.close();await rm(root,{recursive:true,force:true});});
  const base='https://synthetic.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'mock-only',label:'Synthetic',model:'mock',protocol:'openai-compatible',parameters:{}},1),2);
  repo.db.prepare("INSERT INTO imports(digest,summary,conversation_summary,apps_summary) VALUES('mock','{}','{}','{}')").run();
  const grant=(role,enabled)=>other.save('char',role,other.get('char',role)?.revision??0,
    {name:role,permissions:{0:enabled}},randomUUID(),randomUUID());
  let revision=0;
  const settings=(toggle0,interval=1)=>{
    revision=other.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{toggle0,interval}}).revision;
  };
  const edit=(role,id)=>other.conversations.saveMessages(role,randomUUID(),{action:'edit',target:{id,revision:1},patch:{text:'Revised'}});
  settings(true);
  for(const role of ['a','b']){
    grant(role,true);
    for(const suffix of ['earlier','last']){
      const id=role+'-'+suffix;
      other.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,
        profile:{role,author:'user',text:'Original '+suffix,createdAt:Date.now()-(suffix==='last'?120000:180000)}}]});
    }
  }
  return {repo,models,grant,settings,edit};
}

for(const [change,mutate,unchanged=false] of [
  ['revocation and re-grant',({grant})=>{grant('a',false);grant('a',true);}],
  ['global disable and re-enable',({settings})=>{settings(false);settings(true);}],
  ['last text edit at the same id and time',({edit})=>edit('a','a-last')],
  ['prior context edit',({edit})=>edit('a','a-earlier')],
  ['longer interval',({settings})=>settings(true,30)],
  ['unrelated role changes',({grant,edit})=>{grant('b',false);edit('b','b-last');},true]
])test('Account idle contact rechecks '+change+' from a second device without changing the claim',async t=>{
  const fixture=await idleFixture(t),{repo,models}=fixture;
  const before=repo.contactCandidate('a'),claimed=new Set();
  let calls=0,canSend;
  const transport=async(_,req)=>{
    calls++;
    assert.equal(req.beforeSend(),true);
    mutate(fixture);
    canSend=req.beforeSend();
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"decision":"send","text":"Synthetic reply"}'}}]});
  };
  const run=()=>contact({role:'a',zone:'UTC'},repo,models,transport,key=>{
    if(claimed.has(key))return false;
    claimed.add(key);return true;
  },()=>true);
  const result=await run(),after=repo.contactCandidate('a');
  assert.equal(result.message?.text,unchanged?'Synthetic reply':undefined);
  assert.equal(canSend,unchanged);
  assert.deepEqual(JSON.parse(before.key),['a','a-last',before.time-60000]);
  assert.equal(after.key,before.key);
  assert.equal(typeof before.fingerprint,'string');
  assert.equal(before.fingerprint===after.fingerprint,unchanged);
  assert.deepEqual([...claimed],[before.key]);
  assert.deepEqual(await run(),{});
  assert.equal(calls,1);
});

test('a queued private chat cancels only its own idle request and keeps a sent claim',async t=>{
  const {repo,models}=await idleFixture(t);
  const gate=accountAgents(repo),signal=new AbortController().signal;
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  let released=false;
  const transport=async(_,req)=>{
    assert.equal(req.beforeSend(),true);
    started.resolve(req.signal);
    await finish.promise;
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"decision":"send","text":"Late"}'}}]});
  };
  const running=contact({role:'a',zone:'UTC'},repo,models,transport,
    ()=>({release(){released=true;},skip(){}}),()=>true);
  const idle=await started.promise;
  const other=await gate.acquire('b',signal);
  assert.equal(idle.aborted,false);
  other();
  const chat=gate.acquire('a',signal);
  const cancelled=idle.aborted;
  finish.resolve();
  const result=await running;
  const end=await chat;
  end();
  assert.equal(cancelled,true);
  assert.deepEqual(result,{});
  assert.equal(released,false);
});

test('Account idle contact rechecks eligibility before dispatch and rejects an expired reply',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const {repo,models,edit}=await idleFixture(t);
  let calls=0;
  const transport=async()=>{
    calls++;
    t.mock.timers.tick(86400000);
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"decision":"send","text":"Expired"}'}}]});
  };
  const run=claim=>contact({role:'a',zone:'UTC'},repo,models,transport,claim,()=>true);
  assert.deepEqual(await run(()=>{edit('a','a-last');return true;}),{});
  assert.equal(calls,0);
  assert.deepEqual(await run(()=>true),{});
  assert.equal(calls,1);
});


test('saturated private chat releases its model slot for a daily tool and reacquires it before replying',async()=>{
  const q=new ModelQueue(1),signal=new AbortController().signal,request={};
  const close=await q.acquire(true,signal,request);
  const order=[];
  const work=waitForDaily(request,signal,async()=>{
    const release=await q.acquire(false,signal);
    order.push('daily');
    release();
  });
  try{
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(order,['daily']);
    await work;
    const next=q.acquire(false,signal).then(release=>{order.push('next');release()});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(order,['daily']);
    close();
    await next;
    assert.deepEqual(order,['daily','next']);
  }finally{close();}
});
