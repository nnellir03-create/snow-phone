import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import Fastify from 'fastify';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {contact} from '../dist/core/account-jobs.js';
import {registerAccounts} from '../dist/core/accounts.js';

const minute=60000,day=1440*minute;
const reply=(decision='send')=>Response.json({choices:[{finish_reason:'stop',message:{
  content:JSON.stringify(decision==='send'?{decision,text:'Hello'}:{decision})}}]});

async function fixture(t,{age=2*minute,since=3*day}={}){
  const now=Date.now();
  t.mock.timers.enable({apis:['Date'],now});
  const root=await mkdtemp(join(tmpdir(),'snow-retry-')),file=join(root,'accounts.sqlite');
  const app=Fastify(),owner=randomUUID(),role='synthetic';
  const accounts=registerAccounts(app,{file,origin:'https://synthetic.example',deliver:async()=>assert.fail()});
  const db=new DatabaseSync(file),repo=new ProfileRepository(':memory:'),models=new ConfigRepository(':memory:');
  t.after(async()=>{
    db.close();models.close();repo.close();await app.close();
    await rm(root,{recursive:true,force:true});
  });
  db.prepare("INSERT INTO accounts(id,username,email,salt,verifier) VALUES(?,'sample','test@example.invalid','',X'')").run(owner);
  db.prepare("INSERT INTO devices VALUES('mock',?,?)").run(owner,now+5*day);
  db.prepare('INSERT INTO resumes VALUES(?,?)').run(owner,now-since);
  const base='https://synthetic.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'mock-only',label:'Synthetic',model:'mock',protocol:'openai-compatible',parameters:{}},1),2);
  repo.db.prepare("INSERT INTO imports(digest,summary,conversation_summary,apps_summary) VALUES('mock','{}','{}','{}')").run();
  const grant=(enabled,sense=false)=>repo.save('char',role,repo.get('char',role)?.revision??0,
    {name:role,permissions:{0:enabled,14:sense}},randomUUID(),randomUUID());
  grant(true);
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,interval:1}});
  repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{
    id:'last',profile:{role,author:'user',text:'How are you?',createdAt:now-age}}]});
  const run=transport=>contact({role,zone:'UTC'},repo,models,transport,
    (key,time,interval)=>accounts.claim(owner,key,time,interval),()=>accounts.active(owner));
  return {run,grant,repo,role};
}

test('A deliberate skip allows another idle decision after one complete interval, without another user message',async t=>{
  const {run}=await fixture(t);
  let calls=0;
  const model=async(_,req)=>{
    assert.ok(req.beforeSend());
    calls++;
    return reply(calls===1?'skip':'send');
  };
  assert.deepEqual(await run(model),{});
  t.mock.timers.tick(minute-1);
  assert.deepEqual(await run(model),{});
  assert.equal(calls,1);
  t.mock.timers.tick(1);
  assert.equal((await run(model)).message?.text,'Hello');
  t.mock.timers.tick(minute);
  assert.deepEqual(await run(model),{});
  assert.equal(calls,2);
});

test('An idle attempt that failed before any request bytes were sent can be retried',async t=>{
  const {run}=await fixture(t);
  await assert.rejects(run(async()=>{throw Error('Synthetic pre-dispatch failure')}));
  assert.equal((await run(async()=>reply())).message?.text,'Hello');
});

test('Revoke before dispatch rejects the pending request and does not consume the next eligible attempt',async t=>{
  const {run,grant}=await fixture(t);
  let allowed;
  await assert.rejects(run(async(_,req)=>{
    grant(false);
    allowed=req.beforeSend();
    throw Error('Cancelled');
  }));
  assert.equal(allowed,false);
  assert.deepEqual(await run(async()=>reply()),{});
  grant(true);
  assert.equal((await run(async()=>reply())).message?.text,'Hello');
});

test('Concurrent devices and an ambiguous error after dispatch do not repeat a potentially billed call',async t=>{
  const {run}=await fixture(t);
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  let calls=0;
  const model=async(_,req)=>{
    calls++;
    started.resolve(req.beforeSend());
    await finish.promise;
    throw Error('Synthetic lost response');
  };
  const pending=run(model);
  assert.ok(await started.promise);
  assert.deepEqual(await run(async()=>reply()),{});
  finish.resolve();
  await assert.rejects(pending);
  t.mock.timers.tick(minute);
  assert.deepEqual(await run(async()=>reply()),{});
  assert.equal(calls,1);
});

test('A stale chat can start a fresh idle window without replaying the logged-out interval',async t=>{
  const {run}=await fixture(t,{age:2*day+30000,since:10000});
  let calls=0;
  const model=async()=>{calls++;return reply()};
  assert.deepEqual(await run(model),{});
  assert.equal(calls,0);
  t.mock.timers.tick(30000);
  assert.equal((await run(model)).message?.text,'Hello');
  assert.deepEqual(await run(model),{});
  assert.equal(calls,1);
});

test('Oversize idle history keeps a whole recent suffix within budget without changing stored text',async t=>{
  const {run,repo,role}=await fixture(t);
  const originals=Array.from({length:12},(_,i)=>({author:'user',text:i+' 原文'.repeat(500)}));
  for(const [i,message] of originals.entries()){
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{
      id:'long-'+i,profile:{role,...message,createdAt:Date.now()-minute-100+i}}]});
  }
  let sent;
  const result=await run(async(_,req)=>{
    sent=JSON.parse(Buffer.from(req.body).toString()).messages.find(m=>m.role==='user').content;
    return reply();
  });
  assert.equal(result.message?.text,'Hello');
  assert.ok(Buffer.byteLength(sent)<=32000);
  const {history}=JSON.parse(sent);
  assert.ok(history.length>0&&history.length<originals.length);
  assert.deepEqual(history,originals.slice(-history.length));
  assert.deepEqual(repo.contactCandidate(role).context.history,originals);
});

test('Idle selection finds the last timed text behind revoked and textless rows and keeps its saved id',async t=>{
  const {run,repo,role}=await fixture(t);
  const before=repo.contactCandidate(role);
  repo.db.prepare("UPDATE messages SET payload=json_remove(payload,'$.id') WHERE id='last'").run();
  for(let i=0;i<14;i++){
    const profile={role,author:'char',createdAt:Date.now(),...(i%2?{text:'Revoked',revoked:true}:{text:''})};
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'tail-'+i,profile}]});
  }
  assert.equal(repo.contactCandidate(role)?.key,before.key);
  const result=await run(async()=>reply());
  assert.equal(result.message?.text,'Hello');
  assert.deepEqual(await run(async()=>reply()),{});
});

test('Legacy untimed messages stay in context but cannot start or permanently suppress a timed idle opportunity',async t=>{
  const {repo,role,grant}=await fixture(t);
  grant(true,true);
  const before=repo.contactCandidate(role);
  for(let i=0;i<13;i++){
    const profile={role,author:'char',text:'Legacy '+i};
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'legacy-'+i,profile}]});
  }
  assert.equal(repo.contactCandidate(role)?.key,before.key);
  assert.equal(repo.contactCandidate(role).context.history.length,12);
  assert.equal(repo.contactCandidate(role).context.history.at(-1).text,'Legacy 12');
  repo.conversations.saveMessages(role,randomUUID(),{action:'delete',target:{id:'last',revision:1}});
  assert.equal(repo.contactCandidate(role),undefined);
  assert.equal(repo.senseCandidate(role).context.history.at(-1).text,'Legacy 12');
});
