import test from 'node:test';
import {decideSense} from '../dist/core/sense-decision.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';

const summary='After finishing a long walk, the user stopped by the park.';
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'sense-ob-'));
  const repo=new ProfileRepository(join(root,'synthetic.sqlite3'),undefined,
    {generation:randomUUID(),path:join(root,'history.sqlite3'),initialize:true});
  const writer=new MemoryWriter(repo,{root},{extract(){assert.fail('Unexpected extraction')}});
  t.after(async()=>{await writer.shutdown();repo.close();rmSync(root,{recursive:true,force:true})});
  const db=writer.db,rows={a:[],b:[]},hooks={};
  writer.manager.run=async(role,job,fn)=>fn({
    async health(){},
    async list(){return structuredClone(rows[role])},
    async hold(content,title,domain,importance,tag,guard){
      hooks.before?.();
      guard();
      rows[role].push({id:randomUUID(),title,content,domain:[domain],importance,tags:[tag],
        created:'2026-01-01',archived:false,hidden:false,pinned:false,anchor:false});
    }
  });
  repo.transaction(()=>{
    db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,?,'remaining-app')")
      .run(JSON.stringify({behavior0:true,behavior1:true,toggle0:true,interval:1440,systemLanguage:'English',language:'日本語'}));
    for(const [index,role] of ['a','b'].entries()){
      db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(role,index);
      db.prepare('UPDATE profiles SET payload=? WHERE id=?').run(JSON.stringify({name:'合成角色 '+role,permissions:[true,...Array(13).fill(false),true]}),role);
    }
  });
  writer.initialize();
  const policy=(role,patch)=>repo.transaction(()=>db.prepare('UPDATE memory_settings SET value=? WHERE role_id=?')
    .run(JSON.stringify({...writer.permissions(role).value,organize:true,...patch}),role));
  const service=new MemoryService(writer),ref=service.bind('owner',randomUUID(),'a',Date.now()+60000,1);
  const action=op=>service.handle('owner',ref,op);
  const remember=(role='a',valid=()=>true)=>service.rememberSense(role,'synthetic-event',Date.now(),summary,valid);
  const revoke=()=>repo.transaction(()=>db.prepare("UPDATE profiles SET payload='{}' WHERE id='a'").run());
  return {service,db,repo,rows,remember,action,hooks,policy,revoke};
}

test('Sense memories are scoped by account and character, without synthetic conversation sources',async t=>{
  const {db,rows,remember,action,policy,service}=fixture(t);
  policy('a',{}); policy('b',{});
  await Promise.all([remember(),remember(),remember('b')]);
  assert.equal(rows.a.length,1);
  assert.equal(rows.b.length,1);
  assert.equal((await action({action:'view'})).items[0].text,summary);
  assert.equal(service.modelRows('a',rows.a).length,1,'A valid event receipt does not require a chat source');
  assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM memory_source_map').get().n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM memory_write_records').get().n,2);
  db.exec("DELETE FROM memory_intents WHERE role_id='a' AND fingerprint LIKE 'sense-%'");
  assert.deepEqual(service.modelRows('a',rows.a),[]);
  assert.equal(service.modelRows('b',rows.b).length,1);
  const other=fixture(t);
  other.policy('a',{});
  await other.remember();
  assert.equal(other.rows.a.length,1);
});

test('Sense writes check authorization, expiry and automatic memory settings before dispatch',async t=>{
  const {db,rows,remember,service,policy,hooks}=fixture(t);
  await remember();
  policy('a',{});
  await remember('a',()=>false);
  await service.rememberSense('a','expired',Date.now()-86400001,summary,()=>true);
  assert.equal(db.prepare('SELECT count(*) AS n FROM memory_jobs').get().n,0);
  let enabled=true;
  hooks.before=()=>{enabled=false};
  await remember('a',()=>enabled);
  assert.deepEqual(rows.a,[]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM memory_write_records').get().n,0);
});

for(const setting of [{review:true},{write:false}]){
  test('Sense candidate requires explicit review under '+JSON.stringify(setting),async t=>{
    const {rows,remember,action,policy}=fixture(t);
    policy('a',setting);
    await remember();
    const [job]=(await action({action:'view'})).logs;
    assert.equal(job.type,'review');
    assert.equal(job.review[0].content,summary);
    assert.equal(rows.a.length,0);
    await action({action:'approve',job:job.job});
    assert.equal(rows.a.length,1);
    await remember();
    assert.equal(rows.a.length,1);
  });
}

test('Revocation blocks sense review while leaving confirmed memories intact',async t=>{
  const {rows,remember,action,policy,revoke,service,db}=fixture(t);
  policy('a',{});
  await remember();
  policy('a',{review:true});
  await service.rememberSense('a','second',Date.now(),'A second walk.',()=>true);
  const job=(await action({action:'view'})).logs.find(entry=>entry.type==='review');
  revoke();
  await assert.rejects(action({action:'approve',job:job.job}));
  assert.equal(db.prepare('SELECT state FROM memory_jobs WHERE id=?').get(job.job).state,'cancelled');
  assert.equal(rows.a.length,1);
  assert.equal((await action({action:'view'})).items[0].text,summary);
});

function decisions(t){
  const f=fixture(t);
  f.policy('a',{});
  const models=new ConfigRepository(':memory:'),base='https://provider.example/v1/';
  t.after(()=>models.close());
  models.approve(base,0);
  models.activate(models.save({base,key:'synthetic-key',label:'Synthetic',model:'fixture',protocol:'openai-compatible',parameters:{}},1),2);
  const sent=[],controller=new AbortController();
  const events=[{id:'event-private',kind:'place',at:Date.now(),reason:'arrival',data:{near:'合成公园'}}];
  const run=(choice,after=()=>{},single=false)=>decideSense('a','UTC',events,f.repo,models,async(url,request)=>{
    assert.equal(request.beforeSend(),true);
    sent.push(JSON.parse(Buffer.from(request.body)));
    after();
    return Response.json({choices:[{message:{content:JSON.stringify(choice)}}]});
  },f.service,()=>true,controller.signal,undefined,undefined,single?{mcp:true}:undefined,undefined,single);
  const add=(role,turn,text='晚安')=>f.repo.transaction(()=>f.db.prepare(
    'INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,0,1,?,?,?)')
    .run(randomUUID(),role,'user',turn,JSON.stringify({text,createdAt:Date.now()})));
  return {...f,run,sent,controller,add,events};
}

for(const single of [false,true])test('only authorized sense decisions describe memory proposals, single='+single,async t=>{
  const {run,policy,sent,rows}=decisions(t);
  policy('a',{organize:false});
  const choice={decision:'skip',memory:{event:1,summary}};
  await run(choice,undefined,single);
  assert.equal(rows.a.length,0);
  policy('a',{organize:true});
  await run(choice,undefined,single);
  assert.equal(sent.length,2);
  assert.equal(rows.a.length,1);
  const [off,on]=sent.map(packet=>packet.messages[0].content);
  assert.match(off,/Do not suggest a memory/);
  assert.doesNotMatch(off,/"memory":|memoryAllowed|summary to 240/);
  assert.match(on,/memoryAllowed.*"memory":.*240/);
  assert.ok(Buffer.byteLength(on)-Buffer.byteLength(off)>200);
  for(const [i,packet] of sent.entries()){
    const payload=JSON.parse(packet.messages[1].content);
    assert.equal(payload.memoryAllowed,i===1);
    assert.equal(payload.observations[0].data.near,'合成公园');
    assert.match(packet.messages[0].content,/privacy.*Never diagnose/);
  }
});

test('Sense can remember in silence with no chat, preserving original data and independent response language',async t=>{
  const {run,rows,sent}=decisions(t);
  assert.deepEqual(await run({decision:'skip',memory:{event:1,summary}}),{});
  assert.equal(rows.a[0].content,summary);
  const [system,user]=sent[0].messages;
  assert.doesNotMatch(system.content,/\p{Script=Han}/u);
  assert.doesNotMatch(user.content,/event-private/);
  const context=JSON.parse(user.content);
  assert.equal(context.responseLanguage,'ja');
  assert.equal(context.character.name,'合成角色 a');
  assert.equal(context.observations[0].data.near,'合成公园');
  assert.deepEqual(context.history,[]);
});

test('Sense decisions ignore idle interval but reject stale replies and conflicting turn owners',async t=>{
  const {run,add,repo,sent,rows}=decisions(t);
  add('a','shared');
  assert.equal(repo.senseTurnRole('shared'),'a');
  assert.ok(repo.contactCandidate('a').time>Date.now());
  const message=(await run({decision:'send',text:'おやすみ'})).message;
  assert.equal(message.text,'おやすみ');
  assert.equal(JSON.parse(sent[0].messages[1].content).history[0].text,'晚安');
  add('b','shared');
  assert.equal(repo.senseTurnRole('shared'),undefined);
  assert.deepEqual(rows.a,[]);
});

test('Revocation during sense generation prevents both outreach and writing',async t=>{
  const {run,revoke,sent,rows}=decisions(t);
  assert.deepEqual(await run({decision:'send',text:'Hello',memory:{event:1,summary}},revoke),{});
  assert.deepEqual(await run({decision:'send',text:'Hello'}),{});
  assert.equal(sent.length,1);
  assert.deepEqual(rows.a,[]);
});

test('Invalid actions, missing evidence, stale events and abort never create a memory',async t=>{
  const {run,controller,events,sent,rows}=decisions(t);
  await assert.rejects(run({decision:'send',text:'https://example.test',memory:{event:1,summary}}),{code:'invalid_upstream_reply'});
  await assert.rejects(run({decision:'skip',memory:{event:2,summary}}),{code:'invalid_upstream_reply'});
  events[0].at-=86400001;
  assert.deepEqual(await run({decision:'send',text:'Too late'}),{});
  events[0].at=Date.now();
  assert.deepEqual(await run({decision:'send',text:'Interrupted',memory:{event:1,summary}},()=>controller.abort()),{});
  assert.equal(sent.length,3);
  assert.deepEqual(rows.a,[]);
});

test('Outreach requires global wake and contact permission, private lookup only requires sense permission',async t=>{
  const {run,repo,db,sent,add}=decisions(t);
  add('a','query');
  repo.transaction(()=>db.exec("UPDATE app_records SET payload=json_set(payload,'$.toggle0',json('false')) WHERE id='settings'"));
  assert.deepEqual(await run({decision:'send',text:'Blocked'}),{});
  repo.transaction(()=>db.exec("UPDATE app_records SET payload=json_set(payload,'$.toggle0',json('true')) WHERE id='settings'; UPDATE profiles SET payload=json_set(payload,'$.permissions[0]',json('false')) WHERE id='a'"));
  assert.deepEqual(await run({decision:'send',text:'Blocked'}),{});
  assert.equal(sent.length,0);
  assert.equal(repo.senseTurnRole('query'),'a');
  repo.transaction(()=>db.exec("UPDATE messages SET payload=json_set(payload,'$.revoked',json('true')) WHERE turn_id='query'"));
  assert.equal(repo.senseTurnRole('query'),undefined);
});

test('Explicit coordinates and raw biometric readings never enter sense memory candidates',async t=>{
  const {service,policy,db}=fixture(t);
  policy('a',{});
  for(const item of ['Walk at 0.0001, 0.0002','心率为１０１','Blood oxygen: 98%','Pulse 88','89 bpm']){
    await service.rememberSense('a',randomUUID(),Date.now(),item,()=>true);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM memory_jobs').get().n,0);
});

test('Expired sense review and failed drafts are scrubbed without touching saved memories or regular jobs',async t=>{
  const {service,db,repo,policy,action,remember,hooks}=fixture(t);
  policy('a',{});
  await remember();
  hooks.before=()=>{throw Error('Mock write unavailable')};
  await service.rememberSense('a','failed',Date.now(),'Failed draft',()=>true);
  delete hooks.before;
  policy('a',{review:true});
  await service.rememberSense('a','review',Date.now(),'Review draft',()=>true);
  const drafts=db.prepare("SELECT id,state,candidates FROM memory_jobs WHERE mode='sense' AND state!='done'").all();
  assert.deepEqual(drafts.map(x=>x.state).sort(),['failed','review']);
  assert.ok(drafts.every(d=>d.candidates));
  repo.transaction(()=>{
    db.prepare("UPDATE memory_jobs SET created=? WHERE mode='sense'").run(Date.now()-86400000);
    db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created,candidates) VALUES('a',?,'auto','review',1,'[]')").run(randomUUID());
  });
  const view=await action({action:'view'});
  assert.equal(view.items[0].text,summary);
  assert.ok(!JSON.stringify(view).includes('Review draft'));
  assert.equal(db.prepare("SELECT count(*) AS n FROM memory_jobs WHERE mode='sense' AND candidates IS NOT NULL").get().n,0);
  assert.equal(db.prepare("SELECT candidates FROM memory_jobs WHERE mode='auto'").get().candidates,'[]');
  for(const draft of drafts)await assert.rejects(action({action:draft.state==='failed'?'retry':'approve',job:draft.id}));
});

test('A sense draft is removed at the observation deadline even without an open browser',async t=>{
  const {service,policy,db}=fixture(t);
  const now=Date.now();
  t.mock.timers.enable({apis:['Date','setTimeout'],now});
  policy('a',{review:true});
  await service.rememberSense('a','one-minute-left',now-86400000+60000,'A pending observation.',()=>true);
  const row=()=>db.prepare("SELECT state,candidates FROM memory_jobs WHERE mode='sense'").get();
  t.mock.timers.tick(59999);
  assert.equal(row().state,'review');
  assert.ok(row().candidates);
  t.mock.timers.tick(1);
  assert.equal(row().state,'cancelled');
  assert.equal(row().candidates,null);
});

test('Habit coalescing checks role, due time, exact queued values and the persisted check-in, with no imported steps',t=>{
  const {db,repo}=fixture(t);
  const now=Date.now(),day='2026-10-01',stamp=now-120000;
  const updates={[day]:{waterCups:2,mealsLogged:1,steps:4990}};
  const attempted=JSON.stringify([stamp,[[day,{waterCups:2,mealsLogged:1}]]]);
  repo.transaction(()=>{
    db.exec("UPDATE app_records SET payload=json_set(payload,'$.interval',1) WHERE id='settings'");
    const put=db.prepare('INSERT INTO app_records(id,role_id,ordinal,revision,payload,domain) VALUES(?,?,?,1,?,?)');
    put.run('a','a',1,JSON.stringify({updates,updatedAt:stamp,attempted}),'habit-wakeup');
    put.run(day,null,2,JSON.stringify({'habit-water':2,'habit-meals':1,'habit-steps':4990}),'habit-checkin');
  });
  assert.equal(repo.habitCandidate('b',stamp,now),undefined);
  assert.equal(repo.habitCandidate('a',stamp+1,now),undefined);
  assert.equal(repo.habitCandidate('a',stamp,stamp+1000),undefined);
  assert.deepEqual(repo.habitCandidate('a',stamp,now).records,[{date:day,waterCups:2,mealsLogged:1}]);
  repo.transaction(()=>db.exec("UPDATE app_records SET payload=json_set(payload,'$.habit-water',3) WHERE domain='habit-checkin'"));
  assert.equal(repo.habitCandidate('a',stamp,now),undefined);
});
