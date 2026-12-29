import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp,rm,copyFile,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import snapshot from '../../storage/snapshot.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {recoverGeneration,replayFrozen} from '../dist/business/recovery.js';
import {CharacterWake} from '../dist/core/character-wake.js';
import {wakeSeal} from '../dist/business/wake-budget.js';
import {pending,readControl} from '../dist/business/wake-repository.js';

const minute=60000,unit=34816;
const send={decision:'send',text:'hello'},skip={decision:'skip'};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){
  for(let i=0;i<300;i++){if(f())return;await delay(10)}
  assert.fail('mock HTTP did not receive a request');
}

async function setup(t,opts={}){
  const root=await mkdtemp(join(tmpdir(),'snow-budget-')),live=join(root,'live'),base=join(root,'base');
  const clock={ms:Date.parse(opts.at??'2026-06-01T12:00:00Z'),zone:opts.zone??'UTC',decision:send};
  const seen=[],server=createServer(async(req,res)=>{
    const parts=[];
    for await(const chunk of req)parts.push(chunk);
    const body=Buffer.concat(parts);
    seen.push({body:body.toString(),bytes:body.length,max:JSON.parse(body).max_tokens});
    if(clock.block)await clock.block;
    if(clock.disconnect){res.destroy();return}
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify(clock.raw??{choices:[{message:{content:JSON.stringify(clock.decision)}}],usage:clock.usage}));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const initial={roles:['a','b','c','d','e','f'].map(id=>({id,name:id})),user:{name:'U'},notes:[],
    settings:{toggle0:true,interval:1},wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]},messages:[]};
  const seed=new ProfileRepository(join(root,'seed'),join(root,'media'));
  const data=await snapshot.capture({readRaw:()=>JSON.stringify(initial),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,data,()=>{});await backupLibrary(seed,base)}finally{seed.close()}
  await publishCandidate(live,base,await auditCandidate(base,data,root));
  const config=new ConfigRepository(':memory:'),url='https://wake.example/';
  config.approve(url,0);
  const id=config.save({base:url,key:'mock-only',label:'Mock',model:opts.model??'mock',protocol:opts.protocol??'openai-compatible',
    parameters:{temperature:0,tokens:opts.tokens??1024}},1);
  config.activate(id,2);
  let authority=await openAuthority(live),repo=authority.repo,worker;
  const connect=(db,extra={})=>new CharacterWake(db,config,(_url,req)=>{
    assert.equal(db.db.isTransaction,false);
    return fetch('http://127.0.0.1:'+server.address().port,{method:'POST',body:req.body,signal:req.signal});
  },{verifiedHead:db.watermark(),drained:true,now:()=>clock.ms,get zone(){return clock.zone},
    events:opts.events,grant:()=> opts.grant?.value??'v1',desktop:()=> 'a',protection:{seal:wakeSeal(db.db),enabled:true,tariff:'mock-v1',...opts.policy},...extra});
  worker=connect(repo);
  t.after(async()=>{server.closeAllConnections();server.close();config.close();repo.close();await rm(root,{recursive:true,force:true})});
  async function restart(extra={}){
    repo.close();authority=await openAuthority(live);repo=authority.repo;worker=connect(repo,extra);
  }
  function user(role='a'){
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:randomUUID(),
      profile:{role,author:'user',text:'hello',createdAt:clock.ms}}]});
  }
  function habit(){
    const day='2026-06-01';
    const change=(domain,id,role,payload)=>({domain,id,role,expectedRevision:0,action:'save',payload});
    repo.life.fromPage(randomUUID(),[change('habit-checkin',day,null,{'habit-water':2}),
      change('habit-wakeup','a','a',{updates:{[day]:{waterCups:2}},updatedAt:clock.ms})]);
  }
  const tick=async(ms=0)=>{clock.ms+=ms;await worker.tick()};
  const next=async(role='a')=>{user(role);await tick(minute)};
  const guard=()=>repo.db.prepare('SELECT * FROM wake_guard').get();
  const rows=()=>repo.db.prepare('SELECT * FROM wake_cost JOIN wake_runs USING(token,role) ORDER BY attempted').all();
  const stats=()=>[seen.length,repo.db.prepare("SELECT count(*) n FROM messages WHERE author='char'").get().n,
    rows().map(r=>r.state),rows().reduce((n,r)=>n+r.charged,0)];
  return {root,live,connect,clock,seen,user,habit,restart,next,tick,stats,guard,rows,get repo(){return repo},get worker(){return worker}};
}

test('silent overnight; stagger wakeup; discard expired candidates without extending their deadline',async t=>{
  const a=await setup(t,{at:'2026-06-01T22:59Z'});
  a.habit();a.user();a.user('b');await a.tick(minute);
  assert.deepEqual(a.stats(),[0,0,[],0]);
  a.clock.ms=Date.parse('2026-06-02T07:59:59.999Z');await a.tick();
  assert.equal(a.seen.length,0);
  await a.tick(1);await a.tick(59999);assert.equal(a.seen.length,1);
  assert.deepEqual(pending(a.repo.db,'a').updates,{});
  await a.tick(1);assert.equal(a.seen.length,2);
  a.user('c');await a.tick(26*3600000);assert.equal(a.seen.length,2);
});

for(const [date,end] of [['2026-03-08T06:59Z','2026-03-08T12:00Z'],['2026-11-01T05:59Z','2026-11-01T13:00Z']]){
  test('DST quiet period in New York '+date,async t=>{
    const a=await setup(t,{at:date,zone:'America/New_York'});
    a.user();await a.tick(minute);
    a.clock.ms=Date.parse(end)-1;await a.tick();assert.equal(a.seen.length,0);
    await a.tick(1);assert.equal(a.seen.length,1);
  });
}

test('per-role quota, time rollback, zone change retains spend until both local midnights',async t=>{
  const a=await setup(t);
  await a.next();await a.next();await a.next();
  assert.equal(a.seen.length,2);
  a.clock.zone='Asia/Tokyo';await a.tick();
  assert.equal(a.guard().boundary,Date.parse('2026-06-02T00:00Z'));
  a.clock.ms=Date.parse('2026-06-01T23:59Z');await a.tick();
  assert.equal(a.seen.length,2);
  a.clock.ms-=minute;await a.tick();assert.equal(a.seen.length,2);
  await a.tick(2*minute);
  assert.equal(a.seen.length,3);
  assert.equal(a.rows()[2].period,1);
});

test('last global attempt across two connections; no quota bypass on restart',async t=>{
  const a=await setup(t);
  for(const role of 'aabb')await a.next(role);
  a.user('c');a.user('d');
  const second=await openAuthority(a.live);
  try{
    const b=a.connect(second.repo);
    a.clock.ms+=minute;
    await Promise.all([a.tick(),b.tick()]);
    assert.equal(a.seen.length,5);
    await a.tick(minute);await b.tick();
  }finally{second.repo.close()}
  await a.restart();await a.tick(minute);
  assert.equal(a.seen.length,5);
  assert.equal(a.stats()[3],174080);
});

test('slot is held past a minute, closed then reopened discards old text without refund',async t=>{
  const a=await setup(t);
  a.user();a.habit();a.user('b');
  const second=await openAuthority(a.live),b=a.connect(second.repo);
  const gate=Promise.withResolvers();a.clock.block=gate.promise;
  const work=a.tick(minute);
  try{
    await until(()=>a.seen.length===1);
    assert.deepEqual(a.stats(),[1,0,['sent'],unit]);
    a.clock.ms+=minute;await b.tick();assert.equal(a.seen.length,1);
    b.setEnabled(false);b.setEnabled(true);b.setEnabled(false);
  }finally{gate.resolve();await work;second.repo.close()}
  assert.deepEqual(a.stats(),[1,0,['discarded'],unit]);
  assert.equal(pending(a.repo.db,'a').updates['2026-06-01'].waterCups,2);
  await a.restart();await a.tick(minute);assert.equal(a.seen.length,1);
  a.worker.setEnabled(true);await a.tick();assert.equal(a.seen.length,2);
});

for(const mode of ['quiet','epoch']){
  test('late response cannot commit across '+mode,async t=>{
    const a=await setup(t,{at:'2026-06-01T22:58Z'});
    const gate=Promise.withResolvers();a.clock.block=gate.promise;
    const work=a.next();
    try{
      await until(()=>a.seen.length===1);
      if(mode==='quiet')a.clock.ms+=minute;
      else{a.worker.setEnabled(false);a.worker.setEnabled(true)}
    }finally{gate.resolve();await work}
    assert.deepEqual(a.stats(),[1,0,['discarded'],unit]);
  });
}

test('skip reconciles usage, missing/incomplete usage stays reserved, low remaining money blocks',async t=>{
  const a=await setup(t,{policy:{dailyUnits:unit*2+20}});
  a.clock.decision=skip;a.clock.usage={prompt_tokens:8,completion_tokens:3,total_tokens:11};
  await a.next();
  assert.deepEqual(a.stats(),[1,0,['skip'],20]);
  assert.equal(a.rows()[0].bytes,a.seen[0].bytes);
  assert.equal(a.seen[0].max,1024);
  a.clock.usage={prompt_tokens:8};await a.next();
  a.clock.usage=undefined;await a.next('b');await a.next('c');
  assert.deepEqual(a.stats(),[3,0,['skip','skip','skip'],2*unit+20]);
});

test('skip resets failures; third failure locks until explicit resume without restoring spend',async t=>{
  const a=await setup(t);
  a.clock.decision={decision:'invalid'};await a.next();
  assert.equal(a.guard().failures,1);
  a.clock.decision=skip;await a.next();assert.equal(a.guard().failures,0);
  a.clock.disconnect=true;await a.next('b');await a.next('b');await a.next('c');
  assert.equal(a.guard().failures,3);
  await a.restart();a.clock.disconnect=false;
  a.clock.ms+=86400000;await a.next('d');assert.equal(a.seen.length,5);
  a.worker.resume();assert.equal(a.stats()[3],unit*5);
  await a.tick();assert.equal(a.seen.length,6);
  assert.deepEqual(a.rows().map(r=>r.state),['failed','skip','unknown','unknown','unknown','skip']);
});

test('missing or invalid proof, rate, model, clock or zone holds requests',async t=>{
  const a=await setup(t);a.user();
  for(const extra of [{verifiedHead:undefined},{protection:undefined},{drained:false},
    {protection:{enabled:true,seal:'untrusted',tariff:'mock-v1'}},
    {protection:{enabled:true,seal:wakeSeal(a.repo.db),tariff:'missing'}}]){
    await a.restart(extra);await a.tick(minute);
  }
  await a.restart();
  for(const zone of ['','+08:00','Invalid/Zone']){a.clock.zone=zone;await a.tick(minute)}
  a.clock.zone='UTC';a.clock.ms=NaN;await a.tick();
  assert.deepEqual(a.stats(),[0,0,[],0]);
  const b=await setup(t,{model:'unpriced'});await b.next();assert.deepEqual(b.stats(),[0,0,[],0]);
});

test('clock rollback holds all roles until the high-water mark is reached',async t=>{
  const a=await setup(t);
  a.user();a.clock.zone='UTC';
  a.worker.setEnabled(false);await a.tick(3*minute);
  a.worker.setEnabled(true);await a.tick(-minute);
  assert.equal(a.seen.length,0);
  await a.tick(minute);assert.equal(a.seen.length,1);
});

test('ledger write failure rolls back attempt, cooldown and ability to consume habits',async t=>{
  const a=await setup(t);a.habit();
  a.repo.db.exec("CREATE TEMP TRIGGER deny_cost BEFORE INSERT ON wake_cost BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await a.tick(minute);
  assert.deepEqual(a.stats(),[0,0,[],0]);
  assert.equal(readControl(a.repo.db,'a').cool,0);
  assert.equal(pending(a.repo.db,'a').updates['2026-06-01'].waterCups,2);
  a.repo.db.exec('DROP TRIGGER deny_cost');
  await a.tick(minute);assert.deepEqual(a.stats(),[1,1,['saved'],unit]);
});

test('empty or inconsistent usage cannot release the fee reservation',async t=>{
  const a=await setup(t);
  a.clock.usage={prompt_tokens:0,completion_tokens:0,total_tokens:0};await a.next();
  a.clock.usage={prompt_tokens:10,completion_tokens:5,total_tokens:19};await a.next();
  assert.deepEqual(a.stats(),[2,2,['saved','saved'],2*unit]);
});

test('sealed earlier snapshot cannot dispatch; incremental replay preserves spend and a pending slot',async t=>{
  const a=await setup(t);
  a.user();a.habit();
  const early=join(a.root,'early'),target=join(a.root,'target'),stale=join(a.root,'stale');
  const head=a.repo.watermark(),dir=join(a.live,head.generation);
  const history=join(dir,'history.sqlite3'),media=join(dir,'recovery-media'),earlyLog=join(a.root,'early-log');
  await backupLibrary(a.repo,early);await copyFile(history,earlyLog);
  const gate=Promise.withResolvers();a.clock.block=gate.promise;
  const work=a.tick(minute);
  try{
    await until(()=>a.seen.length===1);
    const tip=a.repo.watermark(),seal=wakeSeal(a.repo.db),token=a.rows()[0].token;
    const proof={enabled:true,tariff:'mock-v1',seal};
    await cp(early,stale,{recursive:true});
    const open=(path,log)=>new ProfileRepository(join(path,'snow-phone-business.sqlite3'),join(path,'media'),{generation:tip.generation,path:log});
    const old=open(stale,earlyLog);
    try{
      await a.connect(old,{verifiedHead:tip}).tick();
      await a.connect(old,{protection:proof}).tick();
      assert.equal(a.seen.length,1);
    }finally{old.close()}
    await recoverGeneration(early,target,history,media,tip);
    assert.equal(await replayFrozen(target,history,media,tip),0);
    const log=join(a.root,'log');await copyFile(history,log);
    const db=open(target,log);
    try{
      assert.equal(wakeSeal(db.db),seal);
      const worker=a.connect(db,{verifiedHead:tip,protection:{...proof,interruptedToken:token}});
      await worker.tick();
      assert.equal(db.db.prepare('SELECT state FROM wake_runs').get().state,'unknown');
      assert.equal(db.db.prepare('SELECT charged FROM wake_cost').get().charged,unit);
      assert.equal(db.db.prepare('SELECT failures FROM wake_guard').get().failures,1);
      assert.equal(pending(db.db,'a').updates['2026-06-01'].waterCups,2);
      assert.equal(a.seen.length,1);
    }finally{db.close()}
  }finally{a.clock.disconnect=true;gate.resolve();await work}
});

test('real timeout holds spend, releases concurrency and does not resend',async t=>{
  const a=await setup(t);a.habit();
  const gate=Promise.withResolvers();a.clock.block=gate.promise;
  const start=Date.now();
  try{await a.tick(minute)}finally{gate.resolve()}
  assert.ok(Date.now()-start>=34500);
  assert.deepEqual(a.stats(),[1,0,['unknown'],unit]);
  assert.equal(a.guard().failures,1);
  await a.restart();await a.tick(minute*2);
  assert.deepEqual(a.stats(),[1,0,['unknown'],unit]);
  assert.equal(pending(a.repo.db,'a').updates['2026-06-01'].waterCups,2);
  await a.next('b');assert.deepEqual(a.stats(),[2,1,['unknown','saved'],unit*2]);
});

function envelope(protocol,total){
  const text=JSON.stringify(skip),sum=total===undefined?{}:{total_tokens:total};
  if(protocol==='gemini-native')return {
    candidates:[{finishReason:'STOP',content:{parts:[{text}]}}],
    usageMetadata:{promptTokenCount:8,candidatesTokenCount:3,...total===undefined?{}:{totalTokenCount:total}}
  };
  if(protocol==='anthropic-native')return {type:'message',stop_reason:'end_turn',content:[{type:'text',text}],
    usage:{input_tokens:8,output_tokens:3,...sum}};
  return {choices:[{message:{content:text}}],usage:{prompt_tokens:8,completion_tokens:3,...sum}};
}
for(const protocol of ['gemini-native','anthropic-native','openai-compatible']){
  test('07 invalid total preserves the entire fee and prevents a second HTTP request '+protocol,async t=>{
    const a=await setup(t,{protocol,policy:{dailyUnits:unit+20}});
    a.clock.raw=envelope(protocol,-1);
    await a.next();await a.next('b');
    assert.deepEqual(a.stats(),[1,0,['skip'],unit]);
    assert.equal(a.rows()[0].input,null);
    await a.restart();await a.tick(minute);
    assert.equal(a.seen.length,1);
  });
  test('07 omitted and valid totals settle; malformed and inconsistent totals do not '+protocol,async t=>{
    const a=await setup(t,{protocol});
    for(const [i,total] of [undefined,11,null,'11',12].entries()){
      a.clock.raw=envelope(protocol,total);
      await a.next('abcde'[i]);
    }
    assert.deepEqual(a.rows().map(r=>r.charged),[20,20,unit,unit,unit]);
    assert.equal(a.seen.length,5);
  });
}

test('07 message insertion failure consumes three attempts and locks the fourth across restart',async t=>{
  const a=await setup(t);
  a.repo.db.exec("CREATE TEMP TRIGGER stop_message BEFORE INSERT ON messages WHEN NEW.author='char' BEGIN SELECT RAISE(ABORT,'mock'); END");
  a.clock.usage={prompt_tokens:8,completion_tokens:3,total_tokens:11};
  a.habit();
  for(const role of 'abcd')await a.next(role);
  assert.deepEqual(a.stats(),[3,0,['failed','failed','failed'],3*unit]);
  assert.equal(a.guard().failures,3);
  assert.equal(pending(a.repo.db,'a').updates['2026-06-01'].waterCups,2);
  await a.restart();await a.tick(minute);
  assert.equal(a.seen.length,3);
  a.worker.resume();await a.tick();
  assert.deepEqual(a.rows().map(r=>r.role),['a','b','c','d']);
});

test('07 stale skip across re-enable preserves two failures and the next failure locks',async t=>{
  const a=await setup(t);
  a.clock.decision={decision:'bad'};
  await a.next();await a.next('b');
  assert.equal(a.guard().failures,2);
  const gate=Promise.withResolvers();a.clock.block=gate.promise;a.clock.decision=skip;
  const work=a.next('c');
  try{await until(()=>a.seen.length===3);a.worker.setEnabled(false);a.worker.setEnabled(true)}
  finally{gate.resolve();await work}
  assert.equal(a.guard().failures,2);
  assert.deepEqual(a.stats(),[3,0,['failed','failed','discarded'],unit*3]);
  a.clock.decision={decision:'bad'};await a.next('d');await a.next('e');
  assert.equal(a.seen.length,4);
  assert.equal(a.guard().failures,3);
});

import {MemoryWriter} from '../dist/memory/jobs.js';
async function synthetic(t,options={}){
  const alpha=Symbol(),beta=Symbol(),grant={value:'on'};
  const bindings=new Map();
  function bind(cap,source,object){
    bindings.set(cap,{source,scope:'lab',object,roles:['b','a'],sourceEpoch:'one',typeEpoch:'one',version:1});
  }
  bind(alpha,'alpha','privateMarker');bind(beta,'beta','privateMarker');
  const events={adapters:new Map([[alpha,'alpha'],[beta,'beta']]),binding:(_s,_t,cap)=>bindings.get(cap)};
  const a=await setup(t,{...options,events,grant});
  const raw=(id,extra={})=>JSON.stringify({id:'alpha-'+id,type:'pulse',at:a.clock.ms,...extra});
  const put=(id,extra={},cap=alpha)=>a.worker.receive(cap,raw(id,extra));
  const state=(seq,active)=>put('state'+seq,{type:'status',seq,active});
  const rows=()=>a.repo.db.prepare('SELECT * FROM wake_events ORDER BY deadline').all();
  const add=(object,source='alpha')=>{
    const cap=Symbol();bind(cap,source,object);events.adapters.set(cap,source);return cap;
  };
  return {a,events,bindings,grant,alpha,beta,put,raw,state,rows,add};
}

test('event: source authentication, strict fields, replay, timing and invalid policy fail closed',async t=>{
  const {a,put,alpha,beta,bindings}=await synthetic(t);
  assert.equal(put(1,{},Symbol()),'denied');
  assert.equal(put(1,{},beta),'denied');
  for(const extra of [{role:'b'},{type:'status'},{source:'beta'},{at:'now'},{id:'X'.repeat(65)},{text:{x:{}}}]){
    assert.equal(put(1,extra),'invalid');
  }
  assert.equal(a.worker.receive(alpha,' '.repeat(513)),'invalid');
  assert.equal(put(1,{type:'other'}),'denied');
  assert.equal(put(1,{at:a.clock.ms+1}),'expired');
  assert.equal(put(1,{at:a.clock.ms-30*minute}),'expired');
  assert.equal(put(1,{type:'audit'}),'recorded');
  bindings.get(alpha).version++;
  assert.equal(put(2),'denied');
  await a.tick();assert.deepEqual(a.stats(),[0,0,[],0]);
});

test('event: correlated sources, replay after restart, server routing and F1 exclusion',async t=>{
  const {a,put,rows,beta}=await synthetic(t);
  assert.equal(put('privateMarker'),'waiting');
  assert.equal(put('privateMarker'),'duplicate');
  assert.equal(put('privateMarker',{at:a.clock.ms-1}),'conflict');
  const deadline=rows()[0].deadline;
  assert.equal(put(2,{type:'echo',id:'beta-two'},beta),'aggregated');
  assert.equal(rows()[0].deadline,deadline);
  await a.restart();assert.equal(put('privateMarker'),'duplicate');
  await a.tick();assert.deepEqual(a.stats(),[1,1,['saved'],unit]);
  assert.equal(rows()[0].role,'a');assert.equal(rows()[0].size,0);
  const db=a.repo.db,m=db.prepare('SELECT id,payload FROM messages').get();
  assert.doesNotMatch(m.payload+a.seen[0].body+JSON.stringify(a.rows()),/privateMarker/);
  assert.match(a.seen[0].body,/synthetic activity/);
  a.repo.enableMemory();
  const writer=Object.assign(Object.create(MemoryWriter.prototype),{db});
  assert.equal(writer.source('a',m.id),undefined);
  assert.deepEqual(writer.pending('a'),[]);
  await a.restart();await a.tick(minute);assert.deepEqual(a.stats(),[1,1,['saved'],unit]);
});

test('event: ABA, stable equal update, stale sequence and conflict',async t=>{
  const {a,state,rows,put}=await synthetic(t);
  assert.equal(state(1,true),'waiting');await a.tick(5000);
  assert.equal(state(2,false),'aggregated');await a.tick(5000);
  assert.equal(state(3,true),'aggregated');const due=rows()[0].due;
  await a.tick(9999);assert.equal(state(4,true),'equal');assert.equal(rows()[0].due,due);
  assert.equal(put('x',{type:'status',seq:4,active:false}),'conflict');
  assert.equal(put('y',{type:'status',seq:1,active:true}),'stale');
  assert.deepEqual(a.stats(),[0,0,[],0]);await a.restart();await a.tick(1);
  assert.deepEqual(a.stats(),[1,1,['saved'],unit]);
});

for(const change of ['sourceEpoch','typeEpoch','role','state','switch','version','deadline']){
  test('event: late response discarded after '+change,async t=>{
    const {a,alpha,bindings,grant,state}=await synthetic(t);
    const gate=Promise.withResolvers();a.clock.block=gate.promise;
    state(1,true);const running=a.tick(10000);
    try{
      await until(()=>a.seen.length===1);
      if(change==='state'){state(2,false);state(3,true)}
      else if(change==='role')grant.value='renewed';
      else if(change==='switch'){a.worker.setEnabled(false);a.worker.setEnabled(true)}
      else if(change==='deadline')a.clock.ms+=30*minute;
      else bindings.get(alpha)[change]=change==='version'?2:'renewed';
    }finally{gate.resolve();await running}
    await a.tick(minute);assert.deepEqual(a.stats(),[1,0,['discarded'],unit]);
  });
}

test('event: quiet, expiry, depleted balance, no automatic fallback',async t=>{
  const {a,put,rows}=await synthetic(t,{at:'2026-06-01T07:48Z',policy:{dailyUnits:0}});
  put(1);await a.tick();await a.tick(12*minute);
  assert.equal(rows()[0].state,'waiting');await a.tick(18*minute);
  assert.equal(rows()[0].state,'expired');assert.deepEqual(a.stats(),[0,0,[],0]);
});

test('event: priority, idle consumption, skip and distinct objects ordered by deadline',async t=>{
  const {a,put,add,rows,bindings}=await synthetic(t);
  a.user();a.habit();put(1);const cap=add('second','beta');bindings.get(cap).roles=['b'];put(2,{id:'beta-short',type:'echo'},cap);
  await a.tick(minute);assert.equal(JSON.parse(a.rows()[0].snapshot).kind,'habit');
  a.clock.decision=skip;await a.tick(minute);assert.equal(rows()[0].state,'skip');
  await a.tick(minute);await a.tick(minute);
  assert.deepEqual(a.stats(),[3,1,['saved','skip','skip'],unit*3]);
});
test('event: per-type limit, source and store caps, bounded rate',async t=>{
  const {a,put,add}=await synthetic(t,{policy:{dailyUnits:0}});
  for(let i=0;i<12;i++)assert.equal(put(i,{},add('o'+i)),'waiting');
  assert.equal(put(12,{},add('x')),'full');
  for(let i=0;i<4;i++)assert.equal(put(i+20,{type:'status',active:true,seq:1},add('s'+i)),'waiting');
  assert.equal(put(25,{type:'status',active:true,seq:1}),'full');
  for(let i=0;i<8;i++)assert.equal(put(i+30,{type:'audit'}),'recorded');
  assert.equal(put(50,{type:'audit'}),'limited');
  for(let i=0;i<8;i++)assert.equal(put(i,{type:'echo',id:'beta-'+i},add('b'+i,'beta')),'waiting');
  assert.equal(put(9,{type:'echo',id:'beta-over'},add('bo','beta')),'full');
  await a.tick();assert.deepEqual(a.stats(),[0,0,[],0]);
});
test('event: two connections contend for one activity across roles',async t=>{
  const {a,put,rows}=await synthetic(t);
  put(1);
  const second=await openAuthority(a.live);
  try{
    const worker=a.connect(second.repo);
    await Promise.all([a.tick(),worker.tick()]);
    assert.deepEqual(a.stats(),[1,1,['saved'],unit]);assert.equal(rows().length,1);
  }finally{second.repo.close()}
});

test('event: same receipt cannot be rebound to another object',async t=>{
  const {put,add}=await synthetic(t);
  assert.equal(put(1),'waiting');
  assert.equal(put(1,{},add('other')),'conflict');
});
test('event: bytes, type rate and stable activity expiry after replay',async t=>{
  const {a,put,raw,add,alpha}=await synthetic(t);
  for(let i=0;i<6;i++)assert.equal(a.worker.receive(add('k'+i),raw(i).padEnd(512)),'waiting');
  assert.equal(put('over'),'full');
  for(let i=0;i<16;i++)assert.equal(put(i+10,{type:'audit'}),'recorded');
  assert.equal(put(30,{type:'audit'}),'limited');
  const packet=raw(0);
  await a.tick(30*minute);
  assert.equal(a.worker.receive(alpha,packet),'expired');
  assert.deepEqual(a.stats(),[0,0,[],0]);
});
test('event: transaction rejects partial reservation, retry only before dispatch',async t=>{
  const {a,put,rows}=await synthetic(t);put(1);
  a.repo.db.exec("CREATE TEMP TRIGGER reject_budget BEFORE INSERT ON wake_cost BEGIN SELECT RAISE(ABORT,'mock'); END");
  await a.tick();assert.deepEqual(a.stats(),[0,0,[],0]);assert.equal(rows()[0].state,'waiting');
  a.repo.db.exec('DROP TRIGGER reject_budget');await a.tick();
  assert.deepEqual(a.stats(),[1,1,['saved'],unit]);
});
test('event: ingress stops with worker; revocation and grant renewal retire waiting events',async t=>{
  const {a,put,bindings,alpha,rows}=await synthetic(t);
  put(1);bindings.get(alpha).sourceEpoch='renewed';
  await a.tick();assert.equal(rows()[0].state,'revoked');
  a.worker.setEnabled(false);assert.equal(put(2),'denied');
  a.worker.setEnabled(true);await a.tick();assert.deepEqual(a.stats(),[0,0,[],0]);
});

test('event: sealed earlier snapshot cannot dispatch; incremental replay preserves spend and a pending slot',async t=>{
  const {a,put}=await synthetic(t);put(1);
  const early=join(a.root,'early'),target=join(a.root,'target'),stale=join(a.root,'stale');
  const head=a.repo.watermark(),dir=join(a.live,head.generation);
  const history=join(dir,'history.sqlite3'),media=join(dir,'recovery-media'),earlyLog=join(a.root,'early-log');
  await backupLibrary(a.repo,early);await copyFile(history,earlyLog);
  const gate=Promise.withResolvers();a.clock.block=gate.promise;
  const work=a.tick(minute);
  try{
    await until(()=>a.seen.length===1);
    const tip=a.repo.watermark(),seal=wakeSeal(a.repo.db),token=a.rows()[0].token;
    const proof={enabled:true,tariff:'mock-v1',seal};
    await cp(early,stale,{recursive:true});
    const open=(path,log)=>new ProfileRepository(join(path,'snow-phone-business.sqlite3'),join(path,'media'),{generation:tip.generation,path:log});
    const old=open(stale,earlyLog);
    try{
      await a.connect(old,{verifiedHead:tip}).tick();
      await a.connect(old,{protection:proof}).tick();
      assert.equal(a.seen.length,1);
    }finally{old.close()}
    await recoverGeneration(early,target,history,media,tip);
    assert.equal(await replayFrozen(target,history,media,tip),0);
    const log=join(a.root,'log');await copyFile(history,log);
    const db=open(target,log);
    try{
      assert.equal(wakeSeal(db.db),seal);
      const worker=a.connect(db,{verifiedHead:tip,protection:{...proof,interruptedToken:token}});
      await worker.tick();
      assert.equal(db.db.prepare('SELECT state FROM wake_runs').get().state,'unknown');
      assert.equal(db.db.prepare('SELECT charged FROM wake_cost').get().charged,unit);
      assert.equal(db.db.prepare('SELECT failures FROM wake_guard').get().failures,1);
      assert.equal(db.db.prepare('SELECT state FROM wake_events').get().state,'unknown');
      assert.equal(a.seen.length,1);
    }finally{db.close()}
  }finally{a.clock.disconnect=true;gate.resolve();await work}
});

for(const fault of ['grant','binding','priority']){
  test('event: P2 isolate '+fault+' failure and recover after restart',async t=>{
    const {a,bindings,alpha,beta,put,rows,events}=await synthetic(t);
    bindings.get(alpha).roles=['a'];
    bindings.get(beta).roles=['b'];
    bindings.get(beta).object='other';
    assert.equal(put(1),'waiting');
    assert.equal(put(2,{type:'echo',id:'beta-two'},beta),'waiting');
    let calls=0;
    const binding=events.binding;
    await a.restart({
      events:{...events,binding:(s,k,c)=>{
        if(fault==='binding'&&c===alpha)throw Error('source unavailable');
        return binding(s,k,c);
      }},
      grant:r=>{
        if(r==='a'&&(fault==='grant'||fault==='priority'&&++calls>1))throw Error('role unavailable');
        return 'on';
      }
    });
    await a.tick();
    assert.deepEqual(a.stats(),[1,1,['saved'],unit]);
    assert.equal(a.rows()[0].role,'b');
    assert.deepEqual(rows().map(r=>[r.role,r.state]),[['b','saved'],['a','waiting']]);
    await a.restart();await a.tick(minute);await a.tick(minute);
    assert.deepEqual(a.stats(),[2,2,['saved','saved'],2*unit]);
    assert.deepEqual(a.rows().map(r=>r.role),['b','a']);
  });
}
test('event: P2 database failure during sweep stops the entire tick',async t=>{
  const {a,put,add,bindings}=await synthetic(t);
  const other=add('other');bindings.get(other).roles=['b'];
  put(1);put(2,{},other);
  const get=a.repo.get.bind(a.repo);
  a.repo.get=(kind,id)=>{
    if(id==='a')return a.repo.db.prepare('SELECT * FROM missing_synthetic_table').get();
    return get(kind,id);
  };
  await assert.rejects(a.tick(),{code:'ERR_SQLITE_ERROR'});
  assert.deepEqual(a.stats(),[0,0,[],0]);
});

test('event: P2 desktop lookup failure cannot block a different role during ranking',async t=>{
  const {a,bindings,beta,put}=await synthetic(t);
  a.habit();
  bindings.get(beta).roles=['b'];
  assert.equal(put(2,{type:'echo',id:'beta-two'},beta),'waiting');
  await a.restart({desktop:()=>{throw Error('desktop unavailable')}});
  await a.tick(minute);
  assert.deepEqual(a.stats(),[1,1,['saved'],unit]);
  assert.equal(a.rows()[0].role,'b');
  assert.equal(pending(a.repo.db,'a').updates['2026-06-01'].waterCups,2);
});

test('a larger completion is charged at its reported size',async t=>{
  const a=await setup(t);
  a.clock.decision=skip;
  a.clock.usage={prompt_tokens:8,completion_tokens:900,total_tokens:908};
  await a.next();
  assert.deepEqual(a.stats(),[1,0,['skip'],3608]);
});

test('global completion allowance must fit before dispatch and remain reserved on missing usage',async t=>{
  const denied=await setup(t,{tokens:50000});
  await denied.next();
  assert.deepEqual(denied.stats(),[0,0,[],0]);
  const allowed=await setup(t,{tokens:28000});
  await allowed.next();
  assert.equal(allowed.seen[0].max,28000);
  assert.ok(allowed.stats()[3]>=allowed.seen[0].bytes+4*28000);
  await allowed.next('b');
  assert.equal(allowed.seen.length,1);
});
