import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {roleEvents} from '../dist/core/agent-runtime.js';
import {WakeService} from '../dist/core/wake-service.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerTimedWork} from '../dist/core/timed-work.js';
import {registerAccounts} from '../dist/core/accounts.js';

const day='2032-03-28',zone='Europe/Berlin',role='a',start=Date.parse(day+'T14:59:59Z');
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now:start});
  const dir=mkdtempSync(join(tmpdir(),'timed-work-')),file=join(dir,'archive.sqlite');
  const repo=new ProfileRepository(file);
  const app=Fastify(),state={active:true,calls:0,sense:false};
  app.setErrorHandler((err,req,reply)=>reply.code(err.status??500).send({code:err.code}));
  registerTimedWork(app,{authorize(){state.calls++;}},repo,()=>state.active,{due:id=>id===role&&state.sense});
  t.after(async()=>{await state.close?.();await app.close();repo.close();rmSync(dir,{recursive:true,force:true});});
  repo.db.exec("INSERT INTO imports(digest,summary,life_summary,social_summary,apps_summary,conversation_summary) VALUES('mock','{}','{}','{}','{}','{}')");
  const grant=(on=true)=>repo.save('char',role,repo.get('char',role)?.revision??0,
    {name:'Synthetic',permissions:{0:on,11:on,12:on,14:on}},randomUUID(),randomUUID());
  grant();
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,interval:1}});
  repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'m',
    profile:{role,author:'user',text:'synthetic text',createdAt:start-60000}}]});
  const save=(domain,id,who,payload,expectedRevision=0)=>repo.life.fromPage(randomUUID(),[
    {domain,id,role:who,action:'save',expectedRevision,payload}]);
  const request=(fields={})=>app.inject({method:'POST',url:'/api/v1/b2/timed-work',
    payload:{openedAt:start,desktopRole:role,zone,...fields}});
  const read=async fields=>{
    const response=await request(fields);
    assert.equal(response.statusCode,200,response.body);
    assert.doesNotMatch(response.body,/synthetic text|waterCups|signature/);
    return response.json();
  };
  const list=async fields=>(await read(fields)).tasks.map(item=>item.kind).sort();
  return {state,grant,repo,file,save,request,read,list};
}

test('heart polling honors only a saved user send and accepts a newer thought',async t=>{
  const {repo,read}=fixture(t);
  const models=new ConfigRepository(':memory:'),wake=new WakeService(repo,models);
  t.after(()=>{wake.close();models.close()});
  const {heart}=wake.rememberHeart(role,{first:'Synthetic thought.'},start);
  const append=fields=>{
    const id=randomUUID();
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,
      profile:{role,id,text:'Example',createdAt:start,...fields}}]});
    return id;
  };
  const poll=async()=>(await read()).hearts[0];
  const source=append({author:'char',kind:'proactive'});
  const photo=append({author:'user',kind:'photo',imageSourceId:source});
  assert.deepEqual((await poll()).heart,heart);
  repo.conversations.saveMessages(role,randomUUID(),{action:'withdraw',targets:[{id:photo,revision:repo.conversations.get(role,photo).revision}]});
  const notice=repo.conversations.get(role,photo).profile;
  assert.equal(notice.text,'');
  assert.equal(notice.photo,undefined);
  assert.deepEqual((await poll()).heart,heart);
  append({author:'user'});
  assert.deepEqual(await poll(),{role,natural:false,retiredAt:start});
  assert.deepEqual(await poll(),{role,natural:false,retiredAt:start});
  const fresh=wake.rememberHeart(role,{first:'A later thought.'},start+1);
  assert.deepEqual((await poll()).heart,fresh.heart);
});

test('the account clock lists only newly due tasks and cannot initialize or consume a business record',async t=>{
  const {repo,read,list,request,state,grant}=fixture(t);
  const changes=()=>repo.db.prepare('SELECT total_changes() AS n').get().n;
  const before=changes();
  assert.deepEqual(await read(),{now:start,day,minute:1019,tasks:[]});
  assert.equal(state.calls,1);
  state.sense=true;
  assert.deepEqual(await list(),['sense']);
  t.mock.timers.tick(60000);
  assert.deepEqual(await list(),['idle','sense']);
  assert.deepEqual(await list(),['idle','sense']);
  assert.equal(changes(),before);
  grant(false);
  assert.deepEqual(await list(),[]);
  assert.equal((await request({zone:'bad zone'})).statusCode,400);
  assert.equal((await request({openedAt:0})).statusCode,400);
  assert.equal((await request({now:start})).statusCode,400);
  state.active=false;
  assert.equal((await request()).statusCode,401);
});

test('the read-only list respects live claims, a skipped interval and an unknown delivery across restart',async t=>{
  const {repo,list,file,state}=fixture(t);
  const origin='https://phone.example';
  let code,cookie='',identity,accounts;
  const startHost=()=>{
    identity=Fastify();
    accounts=registerAccounts(identity,{file:file+'.identity',origin,deliver:async(_email,_purpose,value)=>{code=value;}});
  };
  startHost();
  state.close=()=>identity.close();
  async function post(action,payload){
    const result=await identity.inject({method:'POST',url:'/api/accounts/'+action,headers:{origin,host:'phone.example',cookie},payload});
    assert.equal(result.statusCode,200,result.body);
    if(action==='login')cookie=result.headers['set-cookie'].split(';')[0];
    return result.json();
  }
  const email='time@example.org',credentials={username:'testTimer',password:'fixture passphrase'};
  await post('code',{email,purpose:'register'});
  await post('register',{...credentials,email,code});
  await post('login',credentials);
  const {id}=await post('state',{});
  repo.idleAvailable=(...args)=>accounts.idleAvailable(id,...args);
  const {key,interval}=repo.contactCandidate(role);
  t.mock.timers.tick(interval);
  assert.deepEqual(await list(),['idle']);
  const hold=accounts.claim(id,key,Date.now(),interval);
  assert.deepEqual(await list(),[]);
  hold.release();
  assert.deepEqual(await list(),['idle']);
  accounts.claim(id,key,Date.now(),interval).skip();
  t.mock.timers.tick(interval-1);
  assert.deepEqual(await list(),[]);
  t.mock.timers.tick(1);
  assert.deepEqual(await list(),['idle']);
  assert.ok(accounts.claim(id,key,Date.now(),interval));
  await identity.close();
  startHost();
  t.mock.timers.tick(interval);
  assert.deepEqual(await list(),[]);
});

test('a selected couple may trigger at 17:00, while an attempted invitation stays closed',async t=>{
  const {repo,list}=fixture(t);
  const social=(domain,id,who,value,expectedRevision=0)=>repo.social.saveRecord(randomUUID(),{domain,id,role:who,expectedRevision,value});
  social('social-settings','selection',null,{togetherRoleId:role});
  const acceptedAt=start-86400000;
  social('couple',role,role,{acceptedAt});
  assert.deepEqual(await list(),[]);
  t.mock.timers.tick(1000);
  assert.deepEqual(await list(),['together-invite-generate']);
  assert.deepEqual(await list({openedAt:Date.now()}),['together-invite-generate']);
  social('couple',role,role,{acceptedAt,invitation:{day,kind:'guess',generationAttempted:true}},1);
  assert.deepEqual(await list(),[]);
});

test('automatic account invitation listing follows only the selected role’s contact permission',async t=>{
  const {repo,list,grant}=fixture(t);
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,expectedRevision:0,value:{togetherRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,value:{acceptedAt:start-10000}});
  t.mock.timers.tick(1000);
  grant(false);
  assert.deepEqual(await list({openedAt:Date.now()}),[]);
  grant(true);
  assert.deepEqual(await list({openedAt:Date.now()}),['together-invite-generate']);
});

test('a malformed legacy permission value cannot block other roles or enable timed contact',async t=>{
  const {repo,list}=fixture(t);
  repo.save('char','legacy',0,{name:'Legacy',permissions:'unknown'},randomUUID(),randomUUID());
  t.mock.timers.tick(60000);
  assert.deepEqual(await list(),['idle']);
});

test('diary and schedule use the local date, existing history, saved facts and the daily lease',async t=>{
  const {repo,list,save,grant}=fixture(t);
  t.mock.timers.setTime(Date.parse(day+'T18:00:00Z'));
  assert.deepEqual(await list(),['diary','idle']);
  repo.dailyAvailable=()=>false;
  assert.deepEqual(await list(),['idle']);
  repo.dailyAvailable=()=>true;
  save('diary','d',role,{day,text:'Synthetic entry'});
  assert.deepEqual(await list(),['idle']);
  t.mock.timers.setTime(Date.parse(day+'T22:00:00Z'));
  const openedAt=Date.now()-1;
  assert.deepEqual(await list({openedAt}),['schedule']);
  assert.deepEqual(await list({openedAt:Date.now()}),[]);
  grant(false);
  assert.deepEqual(await list({openedAt}),[]);
});

test('a saved note may publish at its minute but an unfinished draft cannot restart generation',async t=>{
  const {repo,file,save,list,grant}=fixture(t);
  const plan={day,roleId:role};
  save('desktop-note-plan','plan',role,plan);
  const openedAt=Date.parse(day)-2*3600000;
  assert.deepEqual(await list({openedAt}),['idle','schedule']);
  const event=()=>roleEvents.timed(repo,'desktop-note-plan',{role,day,zone});
  const a=event(),b=event();
  assert.ok(a.dispatch());
  assert.equal(b.dispatch(),false);
  const reopen=new ProfileRepository(file);
  try{assert.equal(roleEvents.timed(reopen,'desktop-note-plan',{role,day,zone}),undefined);}
  finally{reopen.close();}
  save('desktop-note-plan','plan',role,{...plan,text:'Synthetic draft',minute:1020},1);
  t.mock.timers.tick(1000);
  assert.deepEqual(await list(),['desktop-note-plan']);
  assert.deepEqual(await list({openedAt:Date.now()}),[]);
  save('desktop-note','n',role,{roleId:role,text:'Manual note',createdAt:Date.now()});
  assert.deepEqual(await list(),[]);
  t.mock.timers.tick(6*3600000);
  assert.ok((await list()).includes('desktop-note-plan'));
  grant(false);
  assert.ok(!(await list()).includes('desktop-note-plan'));
});

test('a delayed habit requires inactivity and a saved batch, then shares one dispatch with sense',async t=>{
  const {repo,file,save,read,list}=fixture(t);
  const details={waterCups:2},updates={[day]:{...details,steps:1000}},habitAt=start+1;
  save('habit-checkin',day,null,{'habit-water':2});
  save('habit-wakeup',role,role,{updatedAt:habitAt,updates});
  t.mock.timers.tick(60001);
  assert.deepEqual(await list({lastHabitActivity:start+2}),['idle']);
  const task=(await read()).tasks.find(x=>x.kind==='habit-wake-up');
  assert.deepEqual(task,{role,kind:'habit-wake-up',day,habitAt});
  const proof={role,day,zone,habitAt,openedAt:start};
  const app={today:day,habitCheckins:JSON.stringify([{date:day,...details}])};
  const run=archive=>roleEvents.timed(archive,'habit-wake-up',proof,app);
  assert.equal(run(repo),undefined);
  const attempted=JSON.stringify([habitAt,[[day,details]]]);
  save('habit-wakeup',role,role,{updatedAt:habitAt,updates,attempted},1);
  assert.deepEqual(await list(),['idle']);
  const independent=run(repo);
  assert.ok(roleEvents.habit(repo,role,habitAt,start).dispatch());
  assert.equal(independent.dispatch(),false);
  const reopen=new ProfileRepository(file);
  try{assert.equal(run(reopen),undefined);}
  finally{reopen.close();}
});
test('late opening offers today’s invitation once, without backfilling past days',async t=>{
  const {repo,list}=fixture(t);
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,expectedRevision:0,value:{togetherRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,value:{acceptedAt:start-86400000}});
  t.mock.timers.tick(45*60000);
  assert.ok((await list({openedAt:Date.now()})).includes('together-invite-generate'));
});
