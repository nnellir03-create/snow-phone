import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {contact} from '../dist/core/account-jobs.js';
import {decideSense} from '../dist/core/sense-decision.js';
import {localTimeToolV1,outreachTime} from '../dist/core/time-tool.js';
import {SenseAccess} from '../dist/core/sense.js';
import {SenseJournal} from '../dist/core/sense-store.js';

const instant='2026-02-28T16:02:00.000Z';
const sample={capturedAt:instant,localDate:'2026-03-01',localTime:'00:02',weekday:'Sunday',utcOffsetMinutes:480,timeZone:'Asia/Shanghai'};
const tool='get_local_time';
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now:Date.parse(instant)});
  const repo=new ProfileRepository(':memory:'),db=repo.db;
  const config=new ConfigRepository(':memory:'),base='https://fixture.example/v1/';
  t.after(()=>{config.close();repo.close()});
  config.approve(base,0);
  config.activate(config.save({base,key:'fixture-key',label:'Fixture',model:'mock',protocol:'openai-compatible',parameters:{}},1),2);
  db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{}','remaining-app')").run();
  db.prepare("INSERT INTO profiles VALUES('char','role',0,1,?)").run(JSON.stringify({permissions:{0:true,14:true}}));
  db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,'role',0,1,'user',?,?)")
    .run(randomUUID(),randomUUID(),JSON.stringify({text:'消息',createdAt:Date.now()-7200000}));
  const enable=value=>db.prepare("UPDATE app_records SET payload=? WHERE id='settings'")
    .run(JSON.stringify({behavior2:value,toggle0:true}));
  const sent=[];
  const mock=(text,onCall=()=>{})=>async(_,req)=>{
    const payload=JSON.parse(Buffer.from(req.body));
    sent.push(payload);
    if(payload.tools?.some(t=>t.function.name===tool)&&!payload.messages.some(m=>m.role==='tool')){
      onCall();
      return Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
        {id:'clock',type:'function',function:{name:tool,arguments:'{}'}}
      ]}}]});
    }
    return Response.json({choices:[{finish_reason:'stop',message:{content:text}}]});
  };
  return {repo,config,enable,sent,mock};
}

test('Private chat uses the authorized clock in its only packet without asking for a clock tool',async t=>{
  const {repo,config,enable,sent,mock}=fixture(t);
  const app=Fastify();
  t.after(()=>app.close());
  registerPrivateChat(app,{authorize:()=> 'owner'},config,mock('{"reply":"好"}'),{},...Array(18).fill(undefined),()=>repo.timeAware());
  for(const allowed of [true,false]){
    enable(allowed);
    const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
      turnId:randomUUID(),attemptId:randomUUID(),stream:false,input:{current:{text:'现在几点？'},history:[]},context:{time:sample}
    }});
    assert.equal(response.statusCode,200,response.body);
    assert.equal(sent.length,1);
    const packet=JSON.stringify(sent.pop());
    assert.equal(packet.includes('User Local Time Context'),allowed);
    assert.doesNotMatch(packet,/get_local_time/);
  }
});

function expectClock(sent){
  assert.equal(sent.length,2);
  const definition=sent[0].tools.find(t=>t.function.name===tool).function;
  assert.deepEqual(definition.parameters,{type:'object',properties:{},additionalProperties:false});
  assert.doesNotMatch(definition.description,/\p{Script=Han}/u);
  const result=sent[1].messages.find(m=>m.role==='tool');
  assert.deepEqual(JSON.parse(result.content),sample);
}

test('Account time is independent of device pairing and rechecks the saved switch before continuation',async t=>{
  const {repo,config,enable,sent,mock}=fixture(t);
  const app=Fastify();
  t.after(()=>app.close());
  let revoke=false;
  const transport=mock('{"reply":"好"}',()=>{if(revoke)enable(false)});
  registerPrivateChat(app,{authorize:()=> 'owner'},config,transport,{},...Array(18).fill(undefined),()=>repo.timeAware(),...Array(4).fill(undefined),undefined,false);
  const send=time=>app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
    turnId:randomUUID(),attemptId:randomUUID(),stream:false,input:{current:{text:'现在几点？'},history:[]},context:{time}
  }});
  for(const value of [false,'true',0]){
    enable(value);
    assert.equal((await send(sample)).statusCode,200);
    assert.doesNotMatch(JSON.stringify(sent.pop()),/get_local_time|User Local Time Context|Asia\/Shanghai/);
  }
  enable(true);
  for(const value of [undefined,{...sample,capturedAt:'2026-02-21T16:02:00.000Z',localDate:'2026-02-22'}]){
    assert.equal((await send(value)).statusCode,200);
    assert.doesNotMatch(JSON.stringify(sent.pop()),/get_local_time|User Local Time Context/);
  }
  assert.equal((await send(sample)).statusCode,200);
  expectClock(sent);
  sent.length=0;
  revoke=true;
  const blocked=await send(sample);
  assert.equal(blocked.statusCode,403);
  assert.equal(blocked.json().error.code,'time_access_revoked');
  assert.equal(sent.length,1);
});

test('The account clock and weather tool follow independent saved controls, ignoring legacy weather',async t=>{
  const {repo,config,enable}=fixture(t);
  const app=Fastify(),journal=new SenseJournal();
  t.after(async()=>{journal.close();await app.close()});
  const device={journal};
  const sense=new SenseAccess({find:()=>device},'owner',repo,()=>true);
  const {turn_id:turnId}=repo.db.prepare('SELECT turn_id FROM messages').get();
  const sent=[],hosts=[];
  const transport=async (url,req)=>{
    hosts.push(url.hostname);
    const packet=JSON.parse(Buffer.from(req.body));
    sent.push(packet);
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"reply":"好"}'}}]});
  };
  registerPrivateChat(app,{authorize:()=> 'owner'},config,transport,{},...Array(17).fill(undefined),sense,()=>repo.timeAware(),...Array(4).fill(undefined),undefined,false);
  for(const clock of [true,false])for(const granted of [true,false]){
    enable(clock);
    repo.db.prepare("UPDATE profiles SET payload=? WHERE id='role'").run(JSON.stringify({permissions:{14:granted}}));
    const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
      turnId,attemptId:randomUUID(),stream:false,input:{current:{text:'你好'},history:[]},
      context:{time:sample,weather:{enabled:true,location:{city:'Old Weather City'}}}
    }});
    assert.equal(response.statusCode,200);
    const packet=sent.at(-1);
    const names=(packet.tools??[]).map(item=>item.function.name);
    assert.equal(names.includes('get_user_status'),granted);
    assert.equal(names.includes(tool),clock);
    assert.doesNotMatch(JSON.stringify(packet),/Old Weather City|User weather context\\n/);
  }
  assert.deepEqual(hosts,Array(4).fill('fixture.example'));
});

test('The local clock takes no caller-selected zone and keeps repeated wall times distinct',()=>{
  assert.equal(localTimeToolV1.validateArguments({}),true);
  for(const args of [{timeZone:'UTC'},{role:'someone'},null,[]])assert.equal(localTimeToolV1.validateArguments(args),false);
  const read=at=>outreachTime(Date.parse(at),'America/New_York',()=>true).read();
  const a=read('2026-11-01T05:30:22.100Z'),b=read('2026-11-01T06:30:22.100Z');
  assert.deepEqual([a.localTime,b.localTime],['01:30','01:30']);
  assert.deepEqual([a.utcOffsetMinutes,b.utcOffsetMinutes],[-240,-300]);
});

for(const kind of ['idle','event'])test('Account '+kind+' contact respects time awareness and uses the submitted zone',async t=>{
  const {repo,config,enable,sent,mock}=fixture(t);
  const transport=mock('{"decision":"skip"}'),signal=new AbortController().signal;
  const run=()=>kind==='idle'?
    contact({role:'role',zone:sample.timeZone},repo,config,transport,()=>true,()=>true,undefined,signal):
    decideSense('role',sample.timeZone,[{id:'synthetic',kind:'activity',reason:'changed',at:Date.now()-60000,data:{steps:500}}],
      repo,config,transport,undefined,()=>true,signal);
  enable(false);
  await run();
  assert.equal(sent.length,1);
  assert.doesNotMatch(JSON.stringify(sent.pop()),/get_local_time|localTime|Asia\/Shanghai/);
  enable(true);
  await run();
  expectClock(sent);
});
