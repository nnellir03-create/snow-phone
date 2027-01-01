import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {chatSparks,sparkFact,standaloneSpark} from '../dist/business/chat-spark.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {createCore} from '../dist/core/app.js';
import {contact} from '../dist/core/account-jobs.js';

const day=86400000,start=Date.parse('2026-01-01T12:00:00Z');
function fixture(t,owned=true){
  const repo=new ProfileRepository(':memory:');
  if(owned)t.after(()=>repo.close());
  repo.db.exec(`INSERT INTO profiles VALUES('char','A',0,1,'{}'),('char','B',1,1,'{}');
    INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')`);
  const save=(createdAt,extra={},role='A',id=randomUUID())=>{
    const profile={author:'user',text:'Private fixture',createdAt,...extra};
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,profile}]});
    return id;
  };
  const at=i=>start+day*i;
  return {repo,save,send:i=>save(at(i)),read:i=>repo.chatSparks('UTC',at(i)).sparks};
}
const value=(count,state,progress=0,today=state==='lit',role='A')=>({role,count,state,progress,today});
const originSchema=`CREATE TABLE account_message_origins(
  message_id TEXT PRIMARY KEY,role_id TEXT NOT NULL,source_ordinal INTEGER NOT NULL UNIQUE,
  original_author TEXT NOT NULL,attempt_id TEXT,original_turn_id TEXT,
  FOREIGN KEY(role_id,message_id) REFERENCES messages(role_id,id)
) STRICT`;

test('Spark days are idempotent. Recovery requires three uninterrupted dates and credits only the completed attempt',t=>{
  const {send,read}=fixture(t);
  for(let i=0;i<29;i++)send(i);
  for(let i=0;i<14;i++)send(28);
  assert.deepEqual(read(28),[value(29,'lit')]);
  assert.deepEqual(read(29),[value(29,'waiting')]);
  assert.deepEqual(read(30),[value(29,'gray')]);
  send(30);send(30);
  assert.deepEqual(read(30),[value(29,'recovering',1,true)]);
  assert.deepEqual(read(31),[value(29,'recovering',1)]);
  send(31);
  assert.deepEqual(read(31),[value(29,'recovering',2,true)]);
  assert.deepEqual(read(33),[value(29,'gray')]);
  send(33);send(34);send(35);
  assert.deepEqual(read(35),[value(32,'lit')]);
  send(36);
  assert.deepEqual(read(36),[value(33,'lit')]);
});

test('Six complete missed days still allow recovery. Seven hide the spark and start a new run',t=>{
  const {send,read,save}=fixture(t);
  send(0);send(1);
  assert.deepEqual(read(8),[value(2,'gray')]);
  save(start+8*day,{},'B');
  assert.deepEqual(read(9),[value(1,'waiting',0,false,'B')]);
  send(9);
  assert.deepEqual(read(9),[value(1,'lit'),value(1,'waiting',0,false,'B')]);
  send(16);send(17);send(18);
  assert.deepEqual(read(18),[value(4,'lit')]);
});

test('Only actual saved user messages qualify. Media, voice, music and gifts count without exposing content',t=>{
  const {repo,save,read}=fixture(t);
  const id=save(start);
  repo.db.prepare('UPDATE messages SET source_ordinal=7 WHERE id=?').run(id);
  for(const extra of [{author:'char'},{author:'char',kind:'proactive'},{kind:'voiceCall'},{kind:'system'},
    {text:' '},{text:'\n\t'},{importOrigin:'legacy'},{imageSourceId:'derived'},{revoked:true},{createdAt:null},{createdAt:undefined},{createdAt:start+1}])
    save(start,extra);
  assert.deepEqual(read(0),[]);
  const entries=[{photo:'data:image/synthetic'},{kind:'voiceMessage',recording:{}},{kind:'sticker',photo:'sticker'},
    {musicShare:{song:'Song'}},{kind:'shopGift',gift:{title:'Box'}}];
  entries.forEach((entry,index)=>save(start+day*index,{text:'',...entry}));
  assert.deepEqual(read(4),[value(5,'lit')]);
  const last=save(start+day*5);
  repo.conversations.saveMessages('A',randomUUID(),{action:'delete',target:{id:last,revision:1}});
  assert.deepEqual(read(5),[value(5,'waiting')]);
});

test('Promoted account history cannot light a spark or supply a current model turn',t=>{
  const {repo,save,read}=fixture(t);
  repo.db.exec(originSchema);
  const imported=save(start),other=save(start,{},'B');
  const mark=repo.db.prepare(`INSERT INTO account_message_origins(message_id,role_id,source_ordinal,original_author)
    VALUES(?,?,?,'user')`);
  mark.run(imported,'A',0);
  mark.run(other,'B',1);
  assert.equal(repo.db.prepare('SELECT source_ordinal FROM messages WHERE id=?').get(imported).source_ordinal,null);
  assert.deepEqual(read(0),[]);
  const live=save(start+day);
  assert.deepEqual(read(1),[value(1,'lit')]);
  assert.deepEqual(sparkFact(repo.chatSparks('UTC',start+day,{role:'A',source:live})),
    {days:1,state:'lit',chattedToday:true});
  const promoted=save(start+day);
  mark.run(promoted,'A',2);
  assert.equal(sparkFact(repo.chatSparks('UTC',start+day,{role:'A',source:promoted})),undefined);
});

test('Account days follow the configured zone, including a repeated hour and a short local day',t=>{
  const {repo,save}=fixture(t);
  repo.life.noteZone=()=> 'America/New_York';
  for(const date of ['2026-03-08T04:59Z','2026-03-08T05:02Z','2026-03-09T04:01Z',
    '2026-11-01T03:59Z','2026-11-01T05:30Z','2026-11-01T06:30Z','2026-11-02T04:45Z'])save(Date.parse(date));
  assert.deepEqual(repo.chatSparks('UTC',Date.parse('2026-03-09T04:05Z')),
    {zone:'America/New_York',day:'2026-03-09',sparks:[value(3,'lit')]});
  assert.deepEqual(repo.chatSparks('UTC',Date.parse('2026-11-02T04:55Z')).sparks,[value(2,'lit')]);
});

test('Bound private turns cannot see later sparks. The model receives neither identifiers nor stale dates',t=>{
  const {repo,save}=fixture(t);
  save(start-day);
  const source=save(start);
  const current=()=>sparkFact(repo.chatSparks('UTC',start,{role:'A',source}));
  assert.deepEqual(current(),{days:2,state:'lit',chattedToday:true});
  assert.equal(sparkFact(repo.chatSparks('UTC',start,{role:'B',source})),undefined);
  assert.equal(sparkFact(repo.chatSparks('UTC',start+day,{role:'A',source})),undefined);
  save(start-1000);
  assert.equal(current(),undefined);
});

test('Standalone chat accepts only a current, strictly typed same-role fact. A database-backed host ignores it',async t=>{
  const base='https://example.test/v1/',origin='http://127.0.0.1:18765',host='127.0.0.1:18765';
  const turnId=randomUUID(),fact={role:'local-role-marker',turnId,days:17,state:'recovering',chattedToday:true,rekindlingDays:2};
  const local=extra=>standaloneSpark(JSON.stringify({...fact,...extra}),turnId,role=>role===fact.role);
  assert.deepEqual(local({state:'lit',rekindlingDays:undefined}),{days:17,state:'lit',chattedToday:true});
  for(const extra of [{role:'other'},{turnId:randomUUID()},{days:1.1},{days:0},{days:1e9},{days:'7'},
    {chattedToday:false},{state:'lit'},{state:'waiting'},{rekindlingDays:0},{rekindlingDays:3},
    {rekindlingDays:undefined},{minutesUntilMidnight:1},{extra:'untrusted'}])assert.equal(local(extra),undefined);
  for(const standalone of [true,false]){
    const repository=new ConfigRepository(':memory:'),bootstrap=randomUUID(),packets=[];
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
    const app=createCore({port:18765,bootstrap,repository,...!standalone&&{businessProfiles:fixture(t,false).repo},
      transport:async(_,req)=>{
        packets.push(JSON.parse(req.body.toString()));
        return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"reply":"OK"}'}}]});
      }});
    t.after(()=>app.close());
    const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
    assert.equal(session.statusCode,200,session.body);
    const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
    for(const payload of [fact,{...fact,extra:'raw-spark-marker'}]){
      const reply=await app.inject({method:'POST',url:'/api/v1/b2/private-chat',headers,
        payload:{turnId,attemptId:randomUUID(),stream:false,context:{},standaloneSpark:JSON.stringify(payload),
          input:{current:{id:turnId,text:'Hello'},history:[]}}});
      assert.equal(reply.statusCode,200,reply.body);
      const messages=packets.at(-1).messages;
      assert.doesNotMatch(JSON.stringify(messages),/local-role-marker|raw-spark-marker/);
      const facts=messages.filter(m=>m.content.includes('"chatSpark"')).map(m=>JSON.parse(m.content));
      assert.deepEqual(facts,standalone&&payload===fact?
        [{chatSpark:{days:17,state:'recovering',chattedToday:true,rekindlingDays:2,daysRequired:3}}]:[]);
    }
    assert.equal(packets.length,2);
  }
});

test('A skipped midnight does not stop the backwards search or count a date twice',t=>{
  const {repo,save}=fixture(t);
  const zone='America/Sao_Paulo';
  for(const date of ['2018-11-04T02:59Z','2018-11-04T03:00Z','2018-11-04T03:01Z','2018-11-05T02:00Z'])save(Date.parse(date));
  assert.deepEqual(repo.chatSparks(zone,Date.parse('2018-11-05T02:00Z')).sparks,[value(3,'lit')]);
});

test('Indexed lookups skip a dense day and stop at the first expired gap',t=>{
  const {repo,save}=fixture(t);
  const insert=repo.db.prepare(`INSERT INTO messages(role_id,id,ordinal,author,revision,payload)
    VALUES('A',?,?,'user',1,?)`);
  repo.db.exec('BEGIN');
  for(let i=0;i<2000;i++)insert.run('dense-'+i,i,JSON.stringify({text:'fixture',createdAt:start-i}));
  repo.db.exec('COMMIT');
  save(start-day);save(start-12*day);
  let calls=0,probes=0;
  const instrumented={prepare(sql){
    const statement=repo.db.prepare(sql);
    return {get(...args){
      if(sql==="SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_message_origins'"){
        probes++;
        return statement.get(...args);
      }
      if(!calls){
        const plan=repo.db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(r=>r.detail).join('; ');
        assert.match(plan,/SEARCH e USING .*chat_time/);
        assert.match(plan,/SEARCH m USING INDEX sqlite_autoindex_messages_\d+ \((?:role_id=\? AND )?id=\?\)/);
        if(probes===2)assert.match(plan,/SEARCH p USING INDEX sqlite_autoindex_account_message_origins_\d+ \(message_id=\?\)/);
        assert.doesNotMatch(plan,/SCAN |TEMP B-TREE/);
      }
      calls++;
      return statement.get(...args);
    }};
  }};
  assert.deepEqual(chatSparks(instrumented,'UTC',start,{role:'A'}).sparks,[value(2,'lit')]);
  assert.equal(calls,3);
  assert.equal(probes,1);
  repo.db.exec(originSchema);
  calls=0;
  assert.deepEqual(chatSparks(instrumented,'UTC',start,{role:'A'}).sparks,[value(2,'lit')]);
  assert.equal(calls,3);
  assert.equal(probes,2);
});

test('The authenticated overview is read-only, validates the zone and excludes accounts outside this database',async t=>{
  t.mock.timers.enable({apis:['Date'],now:start});
  const {repo,save}=fixture(t,false),other=fixture(t);
  const bootstrap=randomUUID(),origin='http://127.0.0.1:18765',host='127.0.0.1:18765';
  const app=createCore({port:18765,bootstrap,businessProfiles:repo,repository:new ConfigRepository(':memory:')});
  t.after(()=>app.close());
  save(Date.now()-100);other.save(Date.now()-100,{},'B');
  const url='/api/v1/business/chat-sparks?zone=UTC';
  const denied=await app.inject({url,headers:{host,origin}});
  assert.ok([401,403].includes(denied.statusCode));
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200,session.body);
  const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  const changes=()=>repo.db.prepare('SELECT total_changes() AS n').get().n;
  const before=changes(),result=await app.inject({url,headers});
  assert.equal(result.statusCode,200,result.body);
  assert.deepEqual(result.json().sparks,[value(1,'lit')]);
  assert.equal((await app.inject({url:url+'&role=B',headers})).statusCode,400);
  assert.equal((await app.inject({url:url+'-not-a-valid-zone',headers})).statusCode,400);
  assert.equal(changes(),before);
});

test('The optional evening facts follow the spark zone and stop at the day boundary',t=>{
  const {repo,save}=fixture(t);
  save(start-day);
  const fact=minute=>{
    const now=start+minute*60000;
    const snapshot=repo.chatSparks('Asia/Hong_Kong',now,{role:'A'});
    return sparkFact(snapshot,now);
  };
  assert.equal(fact(119).minutesUntilMidnight,undefined);
  assert.equal(fact(120).minutesUntilMidnight,120);
  assert.equal(fact(209).lastHalfHour,undefined);
  assert.equal(fact(210).lastHalfHour,true);
  assert.equal(fact(239).minutesUntilMidnight,1);
  assert.deepEqual(fact(240),{days:1,state:'gray',chattedToday:false});
});

test('Only a granted idle turn may see the optional late-night cue. It can still skip and does not make another call',async t=>{
  const {repo,save}=fixture(t);
  const now=Date.parse('2026-02-10T23:44Z');
  t.mock.timers.enable({apis:['Date'],now});
  save(now-day);
  const models=new ConfigRepository(':memory:');
  t.after(()=>models.close());
  const base='https://example.test/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
  let aware=true;
  const packets=[];
  repo.contactCandidate=()=>({time:now-500,interval:60000,key:'stable',fingerprint:'stable',timeAware:aware,
    context:{history:[{author:'user',text:'Evening.'}]}});
  const transport=async(_,req)=>{
    assert.equal(req.beforeSend(),true);
    packets.push(JSON.parse(req.body.toString()));
    return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"decision":"skip"}'}}]});
  };
  const run=grant=>contact({role:'A',zone:'UTC'},repo,models,transport,()=>grant,()=>true);
  assert.deepEqual(await run(false),{});
  assert.equal(packets.length,0);
  const fact=async()=>{
    const before=packets.length;
    assert.deepEqual(await run(true),{});
    assert.equal(packets.length,before+1);
    return JSON.parse(packets.at(-1).messages.find(m=>m.role==='user').content).chatSpark;
  };
  assert.deepEqual(await fact(),{days:1,state:'waiting',chattedToday:false,minutesUntilMidnight:16,lastHalfHour:true});
  aware=false;
  assert.deepEqual(await fact(),{days:1,state:'waiting',chattedToday:false});
  aware=true;
  // The device clock in a foreground outreach can differ from the account
  // day. A midnight cue would then contradict the existing local time.
  repo.life.noteZone=()=> 'UTC';
  const deviceZone='Asia/Tokyo';
  const messagesBefore=packets.length;
  assert.deepEqual(await contact({role:'A',zone:deviceZone},repo,models,transport,()=>true,()=>true),{});
  assert.equal(packets.length,messagesBefore+1);
  const projected=JSON.parse(packets.at(-1).messages.find(m=>m.role==='user').content);
  assert.deepEqual(projected.chatSpark,{days:1,state:'waiting',chattedToday:false});
  repo.life.noteZone=undefined;
  save(now);
  assert.deepEqual(await fact(),{days:2,state:'lit',chattedToday:true});
});
