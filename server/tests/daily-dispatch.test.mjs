import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {accountDaily} from '../dist/core/account-daily.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';

const now=Date.parse('2026-06-02T12:00:00Z');
const task={role:'a',kind:'diary',day:'2026-06-01',zone:'UTC',time:Date.parse('2026-06-01T20:00Z'),mcp:true};
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now});
  const identity=new DatabaseSync(':memory:');
  identity.exec(`CREATE TABLE daily_runs(owner TEXT,task TEXT,token TEXT,status TEXT,attempts INTEGER,updated INTEGER,PRIMARY KEY(owner,task));
    CREATE TABLE claims(owner TEXT,task TEXT,at INTEGER,PRIMARY KEY(owner,task))`);
  const daily=accountDaily(identity);
  const repo=new ProfileRepository(':memory:');
  repo.db.prepare("INSERT INTO imports(digest,summary,conversation_summary,life_summary,apps_summary) VALUES('mock','{}','{}','{}','{}')").run();
  const grants=repo.appGrants(true);
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  for(const role of ['a','b']){
    repo.save('char',role,0,{name:role,permissions:{11:true,12:true}},randomUUID(),randomUUID());
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:role,
      profile:{role,author:'user',text:'原文 '+role,createdAt:task.time}}]});
  }
  let owner='one',beforeSend;
  repo.dailyDispatch=(proof,phase)=>daily.dispatch(owner,proof,phase);
  const models=new ConfigRepository(':memory:'),base='https://synthetic.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'mock',label:'Test',model:'fixture',protocol:'openai-compatible',parameters:{}},1),2);
  const packets=[],app=Fastify();
  app.setErrorHandler((error,req,reply)=>reply.code(error.status??500).send({code:error.code}));
  t.after(async()=>{await app.close();models.close();repo.close();identity.close();});
  const transport=async(_,req)=>{
    beforeSend?.();
    if(req.beforeSend&&!req.beforeSend())throw Error('cancelled');
    packets.push(Buffer.from(req.body).toString());
    return Response.json({choices:[{finish_reason:'stop',message:{content:'Synthetic diary'}}]});
  };
  registerPrivateChat(app,{authorize:()=>owner},models,transport,{},...Array(20).fill(undefined),()=>true,undefined,repo.conversations,repo);
  const issue=(input=task)=>({...input,token:daily.take(owner,input,'missing',Date.now()).token});
  const post=(proof,kind='diary',day=task.day,text='原文 a')=>app.inject({
    method:'POST',url:'/api/v1/b2/language/character-'+kind,headers:{'x-sp-bill-role':'b'},
    payload:{turnId:randomUUID(),attemptId:randomUUID(),stream:false,context:{},daily:proof,
      input:{current:{text:'Write the diary.'},app:{day},history:[{role:'user',text}]}}
  });
  return {post,issue,daily,packets,grants,owner:value=>owner=value,before:fn=>beforeSend=fn};
}
test('account generation with only billing metadata cannot dispatch an unclaimed daily request',async t=>{
  const f=fixture(t);
  assert.equal((await f.post()).statusCode,403);
  assert.equal(f.packets.length,0);
});
test('one lease binds owner, role, source, day, history and action through dispatch and settlement',async t=>{
  const f=fixture(t),proof=f.issue();
  f.owner('two');
  assert.equal((await f.post(proof)).statusCode,403);
  f.owner('one');
  for(const args of [[{...proof,role:'b'}],[{...proof,mcp:false}],[proof,'schedule'],[proof,'diary','2026-06-02'],
    [proof,'diary',task.day,'原文 b']]){
    assert.equal((await f.post(...args)).statusCode,403);
  }
  const res=await f.post(proof);
  assert.equal(res.statusCode,200,res.body);
  assert.ok(!res.body.includes(proof.token));
  assert.equal((await f.post(proof)).statusCode,403);
  assert.equal(f.packets.length,1);
  assert.match(f.packets[0],/原文 a/);
  assert.ok(!f.packets[0].includes(proof.token));
  const settle=(result,actual,extra={})=>f.daily.take('one',{...proof,result,...extra},actual,now).accepted;
  assert.equal(settle('saved','missing'),false);
  assert.equal(settle('saved','saved',{mcp:false}),false);
  assert.equal(settle('saved','saved'),true);
  assert.equal(settle('saved','saved'),false);
});
test('late revocation and expired leases cannot dispatch or replay on another page',async t=>{
  const f=fixture(t),proof=f.issue();
  f.before(()=>f.grants.remove('a','character.schedule.read'));
  assert.ok((await f.post(proof)).statusCode>=400);
  t.mock.timers.tick(120001);
  f.grants.allow('a','character.schedule.read');
  assert.equal((await f.post(proof)).statusCode,403);
  assert.equal(f.daily.take('one',task,'missing',Date.now()).status,'unknown');
  assert.equal(f.packets.length,0);
});

test('two tabs share one dispatch and cannot reuse its token after an uncertain response',async t=>{
  const f=fixture(t),proof=f.issue();
  const tabs=await Promise.all([f.post(proof),f.post(proof)]);
  assert.deepEqual(tabs.map(r=>r.statusCode).sort(),[200,403]);
  assert.equal(f.packets.length,1);
  assert.equal(f.daily.take('one',{...proof,result:'unknown'},'missing',now).accepted,true);
  assert.equal(f.daily.take('one',task,'missing',now).status,'unknown');
  assert.equal((await f.post(proof)).statusCode,403);
  assert.equal(f.packets.length,1);
});

test('a valid ticket cannot be checked or settled against a different scheduled instant',t=>{
  const f=fixture(t),proof=f.issue();
  const shifted={...proof,time:proof.time+60000};
  assert.equal(f.daily.take('one',{...shifted,result:'check'},'missing',now).accepted,false);
  assert.equal(f.daily.dispatch('one',shifted,'ready'),false);
  assert.equal(f.daily.take('one',{...shifted,result:'failed'},'missing',now).accepted,false);
  assert.equal(f.daily.take('one',{...proof,result:'check'},'missing',now).accepted,true);
});

test('a schedule loses eligibility at midnight even inside its lease',async t=>{
  const f=fixture(t),day='2026-06-02';
  t.mock.timers.tick(12*3600000-1);
  const proof=f.issue({...task,kind:'schedule',day,time:Date.parse(day)});
  assert.ok(proof.token);
  t.mock.timers.tick(1);
  assert.equal((await f.post(proof,'schedule',day)).statusCode,403);
  assert.equal(f.packets.length,0);
});

test('manual schedule rejects stale dialogue before the provider and dispatches once with the right source',async t=>{
  const f=fixture(t),day='2026-06-02';
  const proof=f.issue({...task,manual:true,mcp:false,kind:'schedule',day,time:Date.parse(day)});
  const rejected=await f.post(proof,'schedule',day,'outdated text');
  assert.equal(rejected.statusCode,403);
  assert.equal(rejected.json().code,'daily_task_invalid');
  assert.equal(f.packets.length,0);
  const sent=await f.post(proof,'schedule',day);
  assert.equal(sent.statusCode,200,sent.body);
  assert.equal(f.packets.length,1);
  assert.ok(!f.packets[0].includes(proof.token));
});
