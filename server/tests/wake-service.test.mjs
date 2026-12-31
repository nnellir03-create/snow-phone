import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,mkdtempSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify from 'fastify';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {WakeService,wakeTurn} from '../dist/core/wake-service.js';
import {backgroundTick,wakeFile,wakeWorker} from '../dist/core/wake-worker.js';
import {registerTimedWork} from '../dist/core/timed-work.js';
import {contact,ModelQueue} from '../dist/core/account-jobs.js';
import {ServiceError} from '../dist/contracts.js';

const role='a',base='https://llm.example/v1/',protocol='openai-compatible',start=Date.parse('2030-06-08T23:00:00Z');
const settings={enabled:true,background:true,dailyRequests:3,dailyTokens:100000,quietStart:'',quietEnd:'',zone:'UTC'};
const grants={enabled:true,rhythm:true,plan:true};
const plan={action:'schedule',afterMinutes:1,note:'A synthetic plan'};
const backgroundKey='independent-fixture-only',primaryKey='device-fixture-only';

function fixture(t){
  t.mock.timers.enable({apis:['Date','setInterval'],now:start});
  const root=mkdtempSync(join(tmpdir(),'wake-v2-')),owner=randomUUID(),folder=join(root,owner);
  mkdirSync(folder);
  const file=join(folder,wakeFile),master=join(root,'test-master');
  const repo=new ProfileRepository(join(folder,'business.db')),models=new ConfigRepository(':memory:',true);
  const queue=new ModelQueue(),controller=new AbortController(),packets=[];
  models.approve(base,0);
  const id=models.save({base,key:primaryKey,label:'Test',model:'Synthetic',protocol,parameters:{contextWindow:16384}},1);
  models.activate(id,2);
  const device=run=>models.device.run([{id,base,protocol,key:primaryKey}],run);
  const app=Fastify();
  repo.db.exec("INSERT INTO imports(digest,summary,life_summary,social_summary,apps_summary,conversation_summary) VALUES('mock','{}','{}','{}','{}','{}')");
  function authorize(enabled=true){
    repo.save('char',role,repo.get('char',role)?.revision??0,{name:'Example',permissions:{0:enabled}},randomUUID(),randomUUID());
  }
  authorize();
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,interval:60}});
  repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'anchor',
    profile:{role,author:'user',text:'How are you?',createdAt:start-3_600_000}}]});
  const fx={active:true,reply:{decision:'send',text:'Checking in.'},queue,controller,root,owner,folder,app,repo,models,file,authorize,packets,device};
  const reopen=()=>{fx.service?.close();fx.service=new WakeService(repo,models,file,master);};
  reopen();
  const transport=async(_url,request)=>{
    assert.equal(request.beforeSend?.(),true);
    packets.push({key:request.headers.Authorization,body:JSON.parse(request.body)});
    await fx.beforeResponse?.();
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(fx.reply)}}],
      usage:{prompt_tokens:20,completion_tokens:12,total_tokens:32}});
  };
  const host={repo,models,transport};
  const pulse=()=>backgroundTick(host,queue,()=>fx.active,controller.signal);
  const configure=(extra={})=>device(()=>fx.service.configure({settings:{...settings,...extra},role,grants},false,true));
  // Seed the original on-disk format with a different device key. No public
  // request can supply or install an independent credential.
  async function legacy(tagged=false){
    await models.device.run([{id,base,protocol,key:backgroundKey}],()=>fx.service.configure({settings,role,grants},false,true));
    const db=new DatabaseSync(file);
    try{
      db.exec(tagged?"UPDATE wake_config SET value=json_set(value,'$.keyMode','independent')":
        "UPDATE wake_config SET value=json_remove(value,'$.keyMode')");
    }finally{db.close();}
    return read();
  }
  const command=cmd=>assert.equal(wakeTurn(repo,role)?.complete(cmd),true);
  const read=()=>fx.service.configure({role});
  const saved=()=>repo.db.prepare("SELECT payload FROM messages WHERE author='char' ORDER BY ordinal").all().map(r=>JSON.parse(r.payload));
  const foreground=()=>device(()=>contact({zone:'UTC',role,openedAt:start,mcp:true},repo,models,transport,
    ()=>{throw Error('Legacy claim must not run');},()=>true,undefined,undefined,undefined,undefined,undefined,true));
  const list=async(openedAt=start)=> (await app.inject({method:'POST',url:'/api/v1/b2/timed-work',payload:{openedAt,zone:'UTC'}})).json().tasks;
  registerTimedWork(app,{authorize(){}},repo,()=>true);
  t.after(async()=>{await app.close();fx.service.close();repo.close();models.close();rmSync(root,{force:true,recursive:true});});
  return Object.assign(fx,{reopen,configure,legacy,command,read,saved,foreground,pulse,host,list});
}

test('fresh settings leave both protections optional and opting out preserves usage counters',async t=>{
  const f=fixture(t);
  assert.equal(f.read().settings.dailyRequests,null);
  assert.equal(f.read().settings.dailyTokens,null);
  await f.configure({dailyRequests:null,dailyTokens:null});
  for(let i=0;i<11;i++){
    f.command(plan);t.mock.timers.tick(60000);await f.pulse();
  }
  assert.deepEqual(f.read().usage,{requests:11,tokens:352});
  assert.equal(f.saved().length,11);
  await f.configure({dailyRequests:11,dailyTokens:null});
  f.command(plan);t.mock.timers.tick(60000);
  assert.deepEqual(await f.foreground(),{});
  assert.equal(f.packets.length,11);
  t.mock.timers.tick(3600000);
  assert.deepEqual(f.read().usage,{requests:0,tokens:0});
});

test('a voluntary token guard skips a foreground decision without a 429 or an upstream call',async t=>{
  const f=fixture(t);
  await f.configure({dailyTokens:1000});f.command(plan);
  t.mock.timers.tick(60000);
  assert.deepEqual(await f.foreground(),{});
  assert.deepEqual(f.read().usage,{requests:0,tokens:0});
  assert.equal(f.packets.length,0);
  assert.equal(f.read().view.missed[0]?.note,plan.note);
});

test('refusal at the last send check refunds the request and reports the missed plan once',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  let attempts=0;
  f.host.transport=async(_,req)=>{
    attempts++;
    f.service.observePage(Date.now());
    assert.equal(req.beforeSend(),false);
    throw Error('not sent');
  };
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(attempts,1);
  assert.deepEqual(f.read().usage,{requests:0,tokens:0});
  assert.deepEqual(f.read().view.missed.map(p=>p.note),[plan.note]);
  f.reopen();
  assert.equal(wakeTurn(f.repo,role).complete(),true);
  assert.equal(f.read().view.missed.length,0);
});

test('a transport failure before sending is free, an uncertain result after sending is retained',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.host.transport=async()=>{throw Error('no connection')};
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.read().usage.requests,0);
  assert.equal(f.read().view.missed.length,1);
  f.command(plan);
  f.host.transport=async(_,req)=>{assert.ok(req.beforeSend());throw Error('reply lost')};
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.read().usage.requests,1);
  assert.ok(f.read().usage.tokens>0);
  assert.equal(f.read().view.missed.length,0);
  f.reopen();await f.pulse();
  assert.equal(f.read().usage.requests,1);
});

test('opening a page after background dispatch preserves the accepted reply exactly once',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.beforeResponse=()=>f.service.observePage(Date.now());
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.saved().length,1);
  assert.deepEqual(await f.foreground(),{});
  assert.equal(f.packets.length,1);
});

for(const mode of ['bill','conflict','permission','timeout','storage','invalid_data','unknown','both'])test('background contact keeps message and billing outcomes separate / '+mode,async t=>{
  const f=fixture(t);
  const bill=f.models.enableBill(()=>role),reports=[];
  await f.configure();
  f.command(plan);
  t.mock.timers.tick(60000);
  const status={conflict:409,permission:403,timeout:408}[mode],errcode={storage:13,invalid_data:2067}[mode];
  const fault=status?new ServiceError(status,'PRIVATE synthetic service failure'):
    Object.assign(Error('PRIVATE synthetic write error'),errcode?{code:'ERR_SQLITE_ERROR',errcode}:{});
  if(mode!=='bill')t.mock.method(f.repo.conversations,'saveMessages',()=>{throw fault;});
  const original=bill.result.bind(bill);
  t.mock.method(bill,'result',(id,status,...args)=>{
    if(status==='saved'||status==='save_failed'){
      reports.push(status);
      if(mode==='bill'||mode==='both')throw Error('PRIVATE synthetic bill error');
    }
    return original(id,status,...args);
  });
  const bg=f.service.background();
  const run=()=>bg.run(()=>contact({role,zone:bg.zone},f.repo,f.models,f.host.transport,()=>false,()=>bg.current(),
    undefined,f.controller.signal,undefined,undefined,undefined,true,true));
  if(mode==='bill'){
    const result=await run();
    assert.deepEqual(f.saved(),[result.message]);
  }else{
    await assert.rejects(run(),error=>error===fault);
    assert.deepEqual(f.saved(),[]);
  }
  const outcome=mode==='bill'?'saved':'save_failed';
  assert.deepEqual(reports,[outcome]);
  assert.match(f.read().view.history[0].detail,new RegExp(outcome));
  const rows=bill.list();
  assert.doesNotMatch(JSON.stringify(rows),/PRIVATE/);
  assert.equal(rows.length,1);
  if(mode==='bill'||mode==='both')assert.equal(rows[0].outcome,'pending');
  else assert.deepEqual([rows[0].outcome,rows[0].saveReason],['save_failed',mode]);
  await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.read().usage.requests,1);
});

test('all missed notes reach the next successful turn, without slicing at eight',async t=>{
  const f=fixture(t);
  await f.configure();
  for(let i=0;i<12;i++)f.command({...plan,note:'Plan '+i});
  assert.equal(wakeTurn(f.repo,role).context.pending.length,12);
  t.mock.timers.tick(181000);
  const turn=wakeTurn(f.repo,role);
  assert.equal(turn.context.missed.length,12);
  assert.equal(turn.context.missed.at(-1).note,'Plan 11');
  assert.equal(turn.context.missed[0].lateMinutes,2);
  assert.equal(turn.complete(),true);
  assert.equal(wakeTurn(f.repo,role).context.missed.length,0);
});

test('a lazy account host uses actual worker startup for an appointment before its first poll',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  t.mock.timers.tick(45000);
  await wakeWorker(f.app,f.root,f.queue,async(_,work)=>{f.reopen();await work(f.host);},id=>id===f.owner);
  await f.app.ready();
  t.mock.timers.tick(30000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.saved().length,1);
  assert.equal(f.read().view.missed.length,0);
});

for(const stage of ['claimed','prepared','sent'])test('abrupt restart after '+stage+' settles a plan without replay',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);t.mock.timers.tick(60000);
  const run=f.service.take(role,Date.now(),start,true);
  assert.ok(run);
  if(stage!=='claimed')run.reserve(1200,300);
  if(stage==='sent')assert.equal(run.dispatch(),true);
  f.reopen();await f.pulse();f.reopen();
  assert.equal(f.packets.length,0);
  assert.deepEqual(f.read().view.pending,[]);
  assert.equal(f.read().usage.requests,Number(stage==='sent'));
  assert.deepEqual(f.read().view.missed.map(p=>p.note),stage==='sent'?[]:[plan.note]);
});

test('a plan due during quiet time does not fire just after it ends',async t=>{
  const f=fixture(t);
  await f.configure({quietStart:'22:00',quietEnd:'23:02'});f.command(plan);
  t.mock.timers.tick(121000);await f.pulse();
  assert.equal(f.packets.length,0);
  assert.equal(f.read().view.missed.length,1);
});

test('re-enabling a role or the account never backfills a disabled instant',async t=>{
  const f=fixture(t);
  for(const account of [false,true]){
    await f.configure();f.command(plan);
    t.mock.timers.tick(20000);
    f.service.configure(account?{settings:{...settings,enabled:false}}:{role,grants:{...grants,enabled:false}});
    t.mock.timers.tick(50000);await f.configure();
    await f.pulse();
    assert.equal(f.packets.length,0);
    assert.equal(f.read().view.missed.length,1);
  }
});

test('accounting uses the larger complete total and keeps a partial report conservative',async t=>{
  const f=fixture(t);await f.configure();
  const b=f.service.budget(role);b.reserve(1200,300);
  assert.ok(b.dispatch());
  b.observe({input:10});assert.equal(f.read().usage.tokens,1500);
  b.observe({input:80,output:12,total:50});assert.equal(f.read().usage.tokens,92);
});

test('simultaneous self appointments share one decision and a single model request',async t=>{
  const f=fixture(t);await f.configure();
  for(const note of ['First note','Second note','Third note'])f.command({...plan,note});
  t.mock.timers.tick(60000);
  await f.pulse();await f.pulse();await f.pulse();
  assert.equal(f.packets.length,1);
  for(const note of ['First note','Second note','Third note'])assert.ok(JSON.stringify(f.packets[0].body).includes(note));
  assert.equal(f.read().view.pending.length,0);
  assert.equal(f.saved().length,1);
});

test('stale settings cannot overwrite a newer global change or silently revoke a new plan',async t=>{
  const f=fixture(t);const before=await f.configure();
  await f.configure({background:false});
  assert.throws(()=>f.service.configure({settings,revision:before.revision}),/wake_changed/);
  const active=f.read();
  f.command(plan);
  assert.throws(()=>f.service.configure({role,grants:{...grants,plan:false},roleRevision:active.roleRevision}),/wake_changed/);
  assert.equal(f.read().view.pending.length,1);
  assert.equal(f.read().settings.background,false);
});

test('viewing a stale plan reports missed status without consuming it before a model decision',async t=>{
  const f=fixture(t);await f.configure();f.command(plan);
  t.mock.timers.tick(181000);
  assert.equal(f.read().view.pending.length,0);
  assert.equal(f.read().view.missed[0].note,plan.note);
  assert.equal(f.read().view.missed.length,1);
  assert.equal(wakeTurn(f.repo,role).context.missed.length,1);
  assert.equal(f.packets.length,0);
});

test('a failed pre-send connection does not create the 90-minute low rhythm cooldown',async t=>{
  const f=fixture(t);await f.configure();
  f.command({action:'mode',mode:'low',minutes:120,reason:'Rest'});f.command(plan);
  const transport=f.host.transport;
  f.host.transport=async()=>{throw Error('no connection')};
  t.mock.timers.tick(60000);await f.pulse();
  f.host.transport=transport;
  t.mock.method(Math,'random',()=>0);
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.read().view.missed.length,0);
});

test('ordinary settings saves preserve deployment limits without introducing default caps',async t=>{
  const f=fixture(t);
  const original=await f.configure({dailyRequests:31,dailyTokens:94000});
  const change={enabled:true,background:false,zone:'UTC',quietStart:'04:00',quietEnd:'05:00'};
  const updated=f.service.configure({settings:change,revision:original.revision},true);
  assert.deepEqual(updated.settings,{...change,dailyRequests:31,dailyTokens:94000});
});

test('authorized diagnostics include recent outcomes without notes, event IDs or extra requests',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.reply={decision:'skip'};
  t.mock.timers.tick(60000);await f.pulse();
  f.command({...plan,note:'Private appointment'});
  t.mock.timers.tick(60000);await f.pulse();
  const diagnostics=wakeTurn(f.repo,role).context.diagnostics;
  assert.equal(diagnostics.result,'skip');
  assert.equal(diagnostics.earlier[0].result,'skip');
  assert.doesNotMatch(JSON.stringify(diagnostics),/appointment|self-|plan/);
  assert.equal(f.packets.length,2);
});

test('default settings do not write a sidecar and preserve the original idle slot',async t=>{
  const f=fixture(t);
  assert.equal(f.read().settings.enabled,false);
  assert.equal(existsSync(f.file),false);
  assert.equal(wakeTurn(f.repo,role),undefined);
  t.mock.timers.tick(3600000);
  assert.ok((await f.list()).some(item=>item.kind==='idle'));
  await f.pulse();
  assert.equal(f.packets.length,0);
  assert.equal(existsSync(f.file),false);
});

test('foreground opportunity survives natural silence, is consumed once, and can set the next appointment',async t=>{
  const f=fixture(t);
  await f.configure({background:false});
  f.command({action:'mode',mode:'silent',minutes:120,reason:'A break'});
  f.command(plan);
  f.reply={decision:'skip',wakeControl:{...plan,afterMinutes:5,note:'Second'}};
  t.mock.timers.tick(60000);
  assert.ok((await f.list()).some(item=>item.kind==='idle'));
  assert.equal(f.read().view.pending.length,1,'listing is read-only');
  await Promise.all([f.foreground(),f.foreground()]);
  assert.equal(f.packets.length,1);
  assert.equal(f.packets[0].key,'Bearer '+primaryKey);
  assert.match(JSON.stringify(f.packets[0].body),/A synthetic plan/);
  assert.equal(f.read().view.pending[0].note,'Second');
  assert.equal(f.read().view.mode,'silent');
  assert.equal(f.read().usage.requests,1);
  assert.equal(f.saved().length,0);
  await f.pulse();
  assert.equal(f.packets.length,1);
});

test('a natural draw can trigger a real model decision, but an ineligible draw is free',async t=>{
  const f=fixture(t);
  await f.configure({background:false});
  const random=t.mock.method(Math,'random',()=>.98);
  t.mock.timers.tick(60000);
  assert.deepEqual(await f.foreground(),{});
  assert.equal(f.read().usage.requests,0);
  random.mock.mockImplementation(()=>0);
  t.mock.timers.tick(60000);
  const result=await f.foreground();
  assert.equal(result.message.text,f.reply.text);
  assert.equal(f.packets.length,1);
  assert.equal(f.read().view.history.filter(x=>x.kind==='natural').length,1);
  assert.equal(f.read().usage.requests,1);
});

test('changing another role does not discard an accepted decision for this role',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.repo.save('char','other',0,{name:'Other',permissions:{0:true}},randomUUID(),randomUUID());
  f.beforeResponse=()=>f.service.configure({role:'other',grants});
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.saved().length,1);
  assert.equal(f.service.configure({role:'other'}).view.history.length,0);
});

test('background uses the legacy independent credential, persists a message and cannot replay across restart',async t=>{
  const f=fixture(t);
  const response=await f.legacy();
  assert.equal(response.hasKey,true);
  assert.ok(!JSON.stringify(response).includes(backgroundKey));
  assert.ok(!readFileSync(f.file).includes(backgroundKey));
  f.command(plan);
  t.mock.timers.tick(30000);
  f.reopen();
  t.mock.timers.tick(30000);
  await Promise.all([f.pulse(),f.pulse()]);
  assert.equal(f.packets.length,1);
  assert.equal(f.packets[0].key,'Bearer '+backgroundKey);
  assert.deepEqual(f.saved().map(m=>[m.kind,m.text]),[['proactive','Checking in.']]);
  assert.deepEqual(f.read().usage,{requests:1,tokens:32});
  f.reopen();await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.read().view.pending.length,0);
  assert.equal(f.read().usage.requests,1);
});

test('quiet hours crossing midnight leave one missed appointment and no paid call',async t=>{
  const f=fixture(t);
  await f.configure({quietStart:'22:00',quietEnd:'07:00'});f.command(plan);
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.packets.length,0);
  assert.equal(f.read().view.missed.length,1);
  t.mock.timers.tick(9*3600000);await f.pulse();
  assert.equal(f.packets.length,0);
  assert.equal(wakeTurn(f.repo,role).context.missed.length,1);
  assert.equal(wakeTurn(f.repo,role).complete(),true);
  assert.equal(wakeTurn(f.repo,role).context.missed.length,0);
});

test('disabled background, session expiry and a live foreground prevent a new background model dispatch',async t=>{
  const f=fixture(t);
  await f.configure({background:false});f.command(plan);t.mock.timers.tick(60000);
  await f.pulse();
  await f.configure();f.active=false;await f.pulse();
  f.active=true;await f.list();await f.pulse();
  assert.equal(f.packets.length,0);
  assert.equal(f.read().view.pending.length,1);
});

test('changing or revoking the active model cannot redirect the background secret',async t=>{
  const f=fixture(t);
  await assert.rejects(f.device(()=>f.service.configure({settings,key:primaryKey})),/invalid_request/);
  await f.configure();f.command(plan);
  f.models.revoke(base,3);
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.read().hasKey,false);
  assert.equal(f.read().keyStored,true);
  assert.equal(f.packets.length,0);
});

test('request and conservative token reservations stop dispatch before the provider',async t=>{
  const f=fixture(t);
  await f.configure({dailyRequests:1});f.command(plan);
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.saved().length,1);
  f.command(plan);t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.read().view.missed.length,1);
  await f.configure({dailyTokens:1000});f.command({...plan,note:'Insufficient budget'});
  assert.deepEqual(f.read().view.missed,[],'second command acknowledged the first missed note');
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.read().usage.requests,1);
  assert.deepEqual(f.read().view.missed.map(m=>m.note),['Insufficient budget'],'pre-dispatch budget rejection must leave a missed note');
});

test('a page reopened after the due instant can see its missed note before its first timed poll',async t=>{
  const f=fixture(t);
  await f.configure({background:false});f.command(plan);
  t.mock.timers.tick(61000);
  await f.list(Date.now());
  const turn=wakeTurn(f.repo,role);
  assert.equal(turn.context.missed[0]?.note,plan.note);
  assert.equal(turn.complete(),true);
  assert.equal(f.read().view.pending.length,0);
  assert.equal(f.read().view.missed.length,0);
  assert.equal(f.packets.length,0);
});

test('the real response boundary discards revoked roles and does not retry an already sent request',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.beforeResponse=()=>f.authorize(false);
  t.mock.timers.tick(60000);await f.pulse();f.authorize(true);await f.pulse();
  assert.equal(f.packets.length,1);
  assert.deepEqual(f.saved(),[]);
  assert.equal(f.read().usage.requests,1);
  assert.match(f.read().view.history[0].detail,/discarded/);
});

test('an invalid provider decision is distinguished from a deliberate skip and never replays',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.reply={decision:'send',text:''};
  t.mock.timers.tick(60000);
  await f.pulse();await f.pulse();
  assert.equal(f.packets.length,1);
  assert.deepEqual(f.saved(),[]);
  assert.match(f.read().view.history[0].detail,/invalid/);
});

test('a read-only instruction blocks new durable controls during a proactive turn',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.repo.conversations.saveMessages(role,randomUUID(),{action:'append',
    messages:[{id:'private',profile:{role,author:'user',text:'只读。',createdAt:start+1}}]});
  f.reply={decision:'skip',wakeControl:{...plan,note:'Do not persist this'}};
  t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.read().view.pending.length,0);
});

test('the worker reserves a live host only for an opted-in account and stops on close',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  const owners=[];
  const change=await wakeWorker(f.app,f.root,f.queue,async(id,work)=>{owners.push(id);await work(f.host);},id=>id===f.owner);
  await f.app.ready();
  t.mock.timers.tick(60000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(owners,[f.owner]);
  assert.equal(f.saved().length,1);
  change(f.owner,false);
  t.mock.timers.tick(60000);
  await f.app.close();
  assert.deepEqual(owners,[f.owner]);
});

for(const decision of ['skip','send'])test('account background board saves once alongside '+decision+' without another paid request',async t=>{
  const f=fixture(t);
  await f.configure();
  f.command(plan);
  f.reply={decision,...decision==='send'&&{text:'Checking in.'},desktopNote:'Good luck at the rehearsal.'};
  t.mock.timers.tick(60000);
  await Promise.all([f.pulse(),f.pulse()]);
  f.reopen();
  await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.saved().length,decision==='send'?1:0);
  const notes=f.repo.life.read().collections['desktop-note'];
  assert.deepEqual(notes.map(n=>[n.role,n.payload.text]),[[role,f.reply.desktopNote]]);
  assert.match(JSON.stringify(f.packets[0].body),/desktopNote/);
});

test('a change of desktop character during a background request suppresses only the board note',async t=>{
  const f=fixture(t);
  await f.configure();
  f.command(plan);
  f.repo.save('char','other',0,{name:'Other',permissions:{0:true}},randomUUID(),randomUUID());
  f.reply={decision:'send',text:'Checking in.',desktopNote:'Do not transfer this note.'};
  f.beforeResponse=()=>f.repo.social.saveRecord(randomUUID(),{domain:'social-settings',role:null,id:'selection',
    expectedRevision:0,value:{coupleDesktopRoleId:'other'}});
  t.mock.timers.tick(60000);
  await f.pulse();
  assert.equal(f.saved().length,1);
  assert.equal(f.repo.life.read().collections['desktop-note'].length,0);
});

test('the background board rechecks a private note saved for the same turn during generation',async t=>{
  const f=fixture(t);
  await f.configure();
  f.command(plan);
  const turnId=randomUUID();
  f.repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:randomUUID(),
    profile:{role,author:'user',turnId,text:'A new rehearsal.',createdAt:start}}]});
  f.reply={decision:'send',text:'Checking in.',desktopNote:'Second copy'};
  f.beforeResponse=()=>f.repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role,action:'save',
    expectedRevision:0,payload:{roleId:role,author:'Example',sourceTurn:turnId,text:'Saved by chat',createdAt:Date.now()}}]);
  t.mock.timers.tick(60000);
  await f.pulse();
  assert.equal(f.saved().length,1);
  assert.deepEqual(f.repo.life.read().collections['desktop-note'].map(n=>n.payload.text),['Saved by chat']);
});
for(const mode of ['deliver','revoked','disabled','malformed','budget'])test('background daily invitation '+mode,async t=>{
  const f=fixture(t);
  const {repo}=f;
  await f.configure(mode==='budget'?{dailyTokens:1000}:{});
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,expectedRevision:0,value:{togetherRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,value:{acceptedAt:start-86400000,garden:{name:'kept'}}});
  f.reply=mode==='malformed'?{kind:'guess',question:'Hardcoded'}:{kind:'photo',question:'What is outside your window?'};
  if(mode==='revoked')f.beforeResponse=()=>f.authorize(false);
  if(mode==='disabled')f.authorize(false);
  await f.pulse();
  f.reopen();
  await f.pulse();
  const couple=JSON.parse(repo.db.prepare("SELECT payload FROM app_records WHERE domain='couple' AND id='a'").get().payload);
  assert.equal(couple.garden.name,'kept');
  const allowed=mode!=='disabled'&&mode!=='budget';
  assert.equal(f.packets.length,Number(allowed));
  assert.equal(f.read().usage.requests,Number(allowed));
  if(allowed){
    assert.match(f.packets[0].body.messages[0].content,/invitation.*photo/i);
    assert.match(f.packets[0].body.messages[1].content,/How are you/);
  }
  if(mode==='deliver'){
    assert.deepEqual(couple.invitation,{day:'2030-06-08',generationAttempted:true,...f.reply});
    assert.ok(!(await f.list()).some(t=>t.kind==='together-invite-generate'));
  }else assert.equal(couple.invitation?.question,undefined);
  if(mode==='malformed')assert.equal(couple.invitation?.generationError,'invitation_unavailable');
});
for(const change of ['garden','relationship','invitation','selection'])test('background invitation during concurrent '+change+' update',async t=>{
  const f=fixture(t),{repo}=f;
  await f.configure();
  const selection={domain:'social-settings',id:'selection',role:null},couple={domain:'couple',id:role,role};
  repo.social.saveRecord(randomUUID(),{...selection,expectedRevision:0,value:{togetherRoleId:role}});
  repo.social.saveRecord(randomUUID(),{...couple,expectedRevision:0,value:{acceptedAt:start-86400000}});
  f.reply={kind:'answer',question:'How was today?'};
  const replacement={day:'2030-06-08',kind:'answer',question:'Replacement'};
  f.beforeResponse=()=>repo.social.saveRecord(randomUUID(),{expectedRevision:1,...(change==='selection'?
    {...selection,value:{togetherRoleId:''}}:{...couple,value:change==='garden'?{garden:{name:'new'}}:
      change==='relationship'?{acceptedAt:start-5000}:{invitation:replacement}})});
  await f.pulse();
  assert.equal(f.packets.length,1);
  const saved=repo.social.read(role).couples[0].payload;
  if(change==='garden')assert.equal(saved.garden.name,'new');
  assert.deepEqual(saved.invitation,change==='garden'?{day:'2030-06-08',generationAttempted:true,...f.reply}:
    change==='invitation'?replacement:undefined);
});
for(const sent of [false,true])test('background invitation transport failure settles once, sent='+sent,async t=>{
  const f=fixture(t),{repo}=f;
  await f.configure();
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,expectedRevision:0,value:{togetherRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,value:{acceptedAt:start-86400000}});
  let attempts=0;
  f.host.transport=async(_,req)=>{
    attempts++;
    if(sent)assert.ok(req.beforeSend());
    throw Error('synthetic network failure');
  };
  await f.pulse();
  await f.pulse();
  assert.equal(attempts,1);
  assert.equal(f.read().usage.requests,Number(sent));
  const value=repo.social.read(role).couples[0].payload.invitation;
  if(sent)assert.equal(value.generationError,'invitation_unavailable');
  else assert.ok((await f.list()).some(task=>task.kind==='together-invite-generate'));
});
test('a closed invitation memory binding cannot disclose private conversation or trigger recall',async t=>{
  const {bindActivityMemory}=await import('../dist/core/activity-context.js');
  const f=fixture(t),{repo}=f;
  await f.configure();
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,expectedRevision:0,value:{togetherRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,value:{acceptedAt:start-86400000}});
  bindActivityMemory({writer:{repo,active:()=>false},activityRecall(){assert.fail('no private lookup');}});
  f.reply={kind:'answer',question:'How is your evening?'};
  await f.pulse();
  assert.equal(f.packets.length,1);
  assert.doesNotMatch(JSON.stringify(f.packets),/How are you/);
  assert.equal(repo.social.read(role).couples[0].payload.invitation.question,f.reply.question);
});

test('background invitation history only includes eligible bubbles from the bound role',async t=>{
  const {memoryFixture}=await import('./memory-15-fixture.mjs');
  const {bindActivityMemory,invitationHistory}=await import('../dist/core/activity-context.js');
  const f=memoryFixture(t,{account:true});
  bindActivityMemory(f.service);
  f.configure({read:true,retrieve:true,automaticRecall:true});
  const parts=['Recent question','Second bubble'];
  f.add(parts.join('\n'),{extra:{bubbleParts:parts}});
  f.add('Revoked',{extra:{revoked:true}});
  f.add('Other',{role:'B'});
  const read=()=>invitationHistory(f.repo,'A').history;
  assert.deepEqual(read().map(item=>item.text),parts);
  f.configure({read:false});
  assert.deepEqual(read(),[]);
  f.configure({read:true});
  f.db.exec("UPDATE app_records SET payload=json_set(payload,'$.history',0) WHERE id='settings'");
  assert.deepEqual(read(),[]);
});

test('two background ticks and a page opening during dispatch share one invitation receipt',async t=>{
  const f=fixture(t),{repo}=f;
  await f.configure();
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,expectedRevision:0,value:{togetherRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,value:{acceptedAt:start-86400000}});
  f.reply={kind:'answer',question:'What made today special?'};
  const sent=Promise.withResolvers(),resume=Promise.withResolvers();
  f.beforeResponse=()=>{sent.resolve();return resume.promise;};
  const first=f.pulse();
  await sent.promise;
  try{
    await f.pulse();
    assert.ok(!(await f.list()).some(task=>task.kind==='together-invite-generate'));
  }finally{resume.resolve();}
  await first;
  assert.equal(f.packets.length,1);
  assert.deepEqual(f.read().usage,{requests:1,tokens:32});
  assert.equal(repo.social.read(role).couples[0].payload.invitation.question,f.reply.question);
});

test('background invitation respects a recent refusal before forwarding dialogue or searching memory',async t=>{
  const {memoryFixture}=await import('./memory-15-fixture.mjs');
  const {bindActivityMemory,invitationHistory,activityContext}=await import('../dist/core/activity-context.js');
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,automaticRecall:true});
  bindActivityMemory(f.service);
  f.add('Private cedar lantern',{hours:2});
  f.add('Do not search my memories.',{hours:1});
  f.service.activityRecall=()=>assert.fail('refusal must prevent recall');
  const {history}=invitationHistory(f.repo,'A');
  assert.deepEqual(history,[]);
  const result=await activityContext(f.repo,'A',JSON.stringify({history}),history,AbortSignal.timeout(5000),32000);
  assert.equal(result.request,'{"history":[]}');
});

test('polling without execution yields the due appointment to an authorized worker once',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);t.mock.timers.tick(60000);
  await f.list();await f.pulse();
  assert.equal(f.packets.length,0);
  t.mock.timers.tick(60000);await f.list();
  t.mock.timers.tick(16000);await f.pulse();await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.saved().length,1);
});

test('foreground pre-dispatch connection failure hands the same appointment to the worker',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);t.mock.timers.tick(60000);
  const original=f.read().view.pending[0].id;
  await assert.rejects(f.device(()=>contact({role,zone:'UTC',openedAt:start},f.repo,f.models,
    async()=>{throw Error('connection unavailable')},()=>false,()=>true,undefined,undefined,undefined,undefined,undefined,true)));
  assert.equal(f.read().usage.requests,0);
  t.mock.timers.tick(76000);await f.pulse();await f.pulse();
  assert.equal(f.saved().length,1);
  assert.equal(f.read().usage.requests,1);
  assert.ok(f.read().view.history.some(row=>row.kind==='result'&&row.detail===original+' · saved'));
});

test('late final dispatch check rejects an expired appointment without charging',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);t.mock.timers.tick(179000);
  let allowed;
  f.host.transport=async(_,req)=>{t.mock.timers.tick(2000);allowed=req.beforeSend();throw Error('expired')};
  await f.pulse();
  assert.equal(allowed,false);
  assert.equal(f.read().usage.requests,0);
});

test('a lost result after dispatch is unknown and never sent twice',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);t.mock.timers.tick(60000);
  f.host.transport=async(_,req)=>{assert.equal(req.beforeSend(),true);throw Error('lost')};
  await f.pulse();await f.pulse();
  assert.match(f.read().view.history[0].detail,/unknown/);
  assert.equal(f.read().usage.requests,1);
});

test('background multi-bubble contact is saved atomically with one dispatch',async t=>{
  const f=fixture(t);
  f.repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:1,value:{toggle0:true,replies2:true,maxReplies:3}});
  f.reply={decision:'send',text:['First','Second\nline','Third']};
  await f.configure();f.command(plan);t.mock.timers.tick(60000);
  await f.pulse();await f.pulse();
  const rows=f.saved();
  assert.deepEqual(rows.map(m=>m.text),f.reply.text);
  assert.ok(rows.every(m=>m.deliveryId===rows[0].id));
  assert.equal(f.read().usage.requests,1);
});

test('a new page priority period permits a returned appointment only',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);t.mock.timers.tick(119000);
  await f.list(Date.now());
  await assert.rejects(f.device(()=>contact({role,zone:'UTC',openedAt:Date.now()},f.repo,f.models,
    async()=>{throw Error('offline')},()=>false,()=>true,undefined,undefined,undefined,undefined,undefined,true)));
  await f.pulse();await f.pulse();
  assert.equal(f.saved().length,1);
  assert.equal(f.read().usage.requests,1);
});
test('an interrupted response body is an unknown dispatch outcome',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);t.mock.timers.tick(60000);
  f.host.transport=async(_,req)=>{
    assert.equal(req.beforeSend(),true);
    return new Response(new ReadableStream({pull(c){c.error(Error('disconnected'))}}));
  };
  await f.pulse();await f.pulse();
  assert.match(f.read().view.history[0].detail,/unknown/);
  assert.equal(f.read().usage.requests,1);
});

test('explicit shared authorization probes the bound model and preserves saved keys on failure',async t=>{
  const f=fixture(t),attempts=[];
  let status=200,beforeReply;
  f.app.setErrorHandler((error,_req,reply)=>reply.code(error.status??500).send({error:error.code}));
  f.service.register(f.app,{authorize(){}},()=>f.active,undefined,async(url,req)=>{
    assert.equal(req.beforeSend(),true);
    attempts.push([url.href,req.headers.Authorization]);
    beforeReply?.();
    return status===200?Response.json({choices:[{finish_reason:'stop',message:{content:'OK'}}]}):
      Response.json({error:{message:primaryKey+backgroundKey}},{status});
  });
  f.app.addHook('onRequest',(_req,reply,next)=>{
    void f.device(()=>new Promise(resolve=>{reply.raw.once('finish',resolve);next();}));
  });
  const post=payload=>f.app.inject({method:'POST',url:'/api/v1/b2/wake-v2',payload});
  await f.legacy(true);
  assert.equal(f.read().keyMode,'independent');
  const revision=f.read().revision;
  assert.equal((await post({revision,settings,key:'unauthorized'})).statusCode,400);
  assert.equal(attempts.length,0);
  status=401;
  const rejected=await post({revision,settings,authorizeKey:'shared'});
  assert.match(rejected.body,/upstream_authentication_failed/);
  assert.ok(!rejected.body.includes(primaryKey));
  assert.equal(f.read().revision,revision);
  assert.equal(f.read().keyMode,'independent');
  status=200;
  const accepted=await post({revision,settings,authorizeKey:'shared'});
  assert.equal(accepted.statusCode,200,accepted.body);
  assert.equal(accepted.json().keyMode,'shared');
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[1],[base+'chat/completions','Bearer '+primaryKey]);
  assert.ok(!accepted.body.includes(primaryKey));
  assert.ok(!readFileSync(f.file).includes(primaryKey));
  f.command(plan);t.mock.timers.tick(60000);await f.pulse();
  assert.equal(f.packets[0].key,'Bearer '+primaryKey);
  const replaced=await post({revision:accepted.json().revision,settings,authorizeKey:'independent',key:backgroundKey});
  assert.equal(replaced.statusCode,400);
  assert.equal(attempts.length,2);
  assert.equal(f.read().keyMode,'shared');
  const latest=accepted.json().revision;
  beforeReply=()=>{f.active=false;};
  assert.equal((await post({revision:latest,settings,authorizeKey:'shared'})).statusCode,409);
  assert.equal(f.read().keyMode,'shared');
  f.active=true;
  beforeReply=()=>f.models.revoke(base,3);
  assert.equal((await post({revision:latest,settings,authorizeKey:'shared'})).statusCode,409);
  assert.equal(f.read().keyMode,'shared');
  assert.equal(f.read().hasKey,false);
  assert.equal(f.read().revision,latest);
  assert.equal((await post({revision:latest,settings:{...settings,background:false},key:''})).json().keyStored,false);
  assert.equal(f.service.background(),undefined);
});

test('a background authentication failure is visible and stops repeated dispatch until replacement',async t=>{
  const f=fixture(t);
  await f.configure();f.command(plan);
  f.host.transport=async(_url,request)=>{
    assert.ok(request.beforeSend());
    return Response.json({error:{message:backgroundKey}},{status:401});
  };
  t.mock.timers.tick(60000);await f.pulse();
  const state=f.read();
  assert.equal(state.keyFailure.code,'upstream_authentication_failed');
  assert.ok(!JSON.stringify(state).includes(backgroundKey));
  assert.ok(state.view.history.some(item=>item.detail?.includes('upstream_authentication_failed')));
  assert.equal(f.service.background(),undefined);
  await f.configure();
  assert.ok(f.service.background());
});

test('independent board runs without an anchor, shares a durable retry window and leaves chat untouched',async t=>{
  const f=fixture(t);
  f.repo.db.exec("UPDATE messages SET deleted=1 WHERE role_id='a'");
  await f.configure({zone:'Asia/Shanghai'});
  await f.pulse();
  t.mock.timers.tick(20*60000);
  f.reply={decision:'skip'};
  await Promise.all([f.pulse(),f.pulse()]);
  assert.equal(f.packets.length,1);
  assert.equal(f.repo.life.read().collections['desktop-note'].length,0);
  assert.equal(f.read().usage.requests,1);
  f.reopen();
  await f.pulse();
  assert.equal(f.packets.length,1);
  t.mock.timers.tick(2*3600000);
  f.reply={decision:'send',text:'The blue hour suits your windowsill.'};
  const due=(await f.list()).find(task=>task.kind==='desktop-note-evaluate');
  assert.deepEqual(due,{kind:'desktop-note-evaluate',role,day:'2030-06-09'});
  t.mock.timers.tick(76000);
  await f.pulse();
  assert.equal(f.packets.length,2);
  assert.deepEqual(f.saved(),[]);
  assert.deepEqual(f.repo.life.read().collections['desktop-note'].map(n=>n.payload.text),[f.reply.text]);
  assert.equal(f.read().view.pending.length,0);
  assert.doesNotMatch(JSON.stringify(f.packets),/daily quota|How are you|twice a day/i);
  for(const packet of f.packets){
    assert.match(JSON.stringify(packet),/directly to the user/i);
    assert.doesNotMatch(JSON.stringify(packet),/passing thought can stand on its own/i);
  }
});

test('independent board discards a revoked response and honors a local writing refusal',async t=>{
  const f=fixture(t);
  await f.configure();
  await f.pulse();
  t.mock.timers.tick(20*60000);
  f.repo.db.exec("UPDATE messages SET deleted=1 WHERE role_id='a'");
  f.beforeResponse=()=>f.authorize(false);
  await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.repo.life.read().collections['desktop-note'].length,0);
  f.authorize();
  f.repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'no',
    profile:{role,author:'user',text:'Do not leave desktop notes.',createdAt:Date.now()}}]});
  t.mock.timers.tick(2*3600000);
  await f.pulse();
  assert.equal(f.packets.length,1);
});

test('background garden has its own retry clock and writes a verified visit even when the board stays silent',async t=>{
  const f=fixture(t),{repo}=f;
  repo.db.exec("UPDATE messages SET deleted=1 WHERE role_id='a'");
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:1,value:{toggle0:true,behavior4:true,interval:60}});
  repo.appGrants(true).allow(role,'garden.read');
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',role:null,id:'selection',expectedRevision:0,
    value:{coupleDesktopRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',role,id:role,expectedRevision:0,
    value:{acceptedAt:start-86400000,garden:{dream:{enabled:true}}}});
  await f.configure();
  f.reply={decision:'skip'};
  f.beforeResponse=()=>{
    if(f.packets.at(-1).body.messages[0].content.includes('shared garden board'))
      f.reply={decision:'send',text:'The pond is wearing the moon tonight.'};
  };
  await f.pulse();
  t.mock.timers.tick(16*60000);
  await f.pulse();
  const read=()=>repo.social.read(role,'garden').couples[0].payload.garden.dream;
  assert.equal(f.packets.length,2);
  const contexts=f.packets.map(p=>JSON.parse(p.body.messages[1].content));
  assert.equal(contexts[0].garden,undefined);
  assert.equal(contexts[1].garden.growthDays,0);
  assert.doesNotMatch(JSON.stringify(contexts),/How are you/);
  assert.deepEqual(read().recent,[{at:Date.now(),actions:['note'],note:f.reply.text}]);
  assert.equal(repo.life.read().collections['desktop-note'].length,0);
  assert.equal(f.read().usage.requests,2);
  t.mock.timers.tick(2*3600000);
  await f.pulse();
  assert.equal(f.packets.length,3);
  assert.equal(read().recent.length,1);
  assert.equal(repo.life.read().collections['desktop-note'].length,1);
});

test('short foreground visits retain the first deadline and a character can defer a fresh decision across restart',async t=>{
  const f=fixture(t);
  t.mock.method(Math,'random',()=>.99);
  await f.configure();
  await f.list();
  t.mock.timers.tick(16*60000);
  f.reopen();
  f.reply={decision:'skip',afterMinutes:240};
  await f.pulse();
  assert.equal(f.packets.length,1);
  assert.match(JSON.stringify(f.packets[0].body),/afterMinutes/);
  f.reopen();
  t.mock.timers.tick(239*60000);
  await f.pulse();
  assert.equal(f.packets.length,1);
  t.mock.timers.tick(60000);
  f.reply={decision:'send',text:'Late light on a paper boat.'};
  await f.pulse();
  assert.equal(f.packets.length,2);
  assert.equal(f.packets.filter(p=>p.body.messages[0].content.includes('afterMinutes')&&
    p.body.messages[0].content.includes('on the desktop')).length,2);
  assert.deepEqual(f.saved(),[]);
  assert.deepEqual(f.repo.life.read().collections['desktop-note'].map(n=>n.payload.text),[f.reply.text]);
});

test('a stored board plan belongs to the configured date even when the device is a day behind',async t=>{
  const f=fixture(t);
  await f.configure({zone:'Asia/Tokyo'});
  const plan=(day,minute,revision)=>f.repo.life.fromPage(randomUUID(),[{domain:'desktop-note-plan',id:'plan',
    role,action:'save',expectedRevision:revision,payload:{day,minute,roleId:role,text:'Two paper cranes.'}}]);
  const read=async()=> (await f.app.inject({method:'POST',url:'/api/v1/b2/timed-work',
    payload:{zone:'UTC',openedAt:start,desktopRole:role}})).json().tasks.filter(t=>t.kind==='desktop-note-plan');
  plan('2030-06-08',23*60+1,0);
  t.mock.timers.tick(61000);
  assert.deepEqual(await read(),[]);
  plan('2030-06-09',8*60+1,1);
  assert.deepEqual((await read()).map(t=>t.day),['2030-06-09']);
});

test('a due chat consumes the final request before either independent note',async t=>{
  const f=fixture(t);
  await f.configure({dailyRequests:1});
  f.command({...plan,afterMinutes:16});
  t.mock.timers.tick(16*60000);
  await f.pulse();
  assert.equal(f.packets.length,1);
  assert.equal(f.saved().length,1);
  assert.equal(f.read().usage.requests,1);
  assert.equal(f.repo.life.read().collections['desktop-note'].length,0);
});

test('a natural hit runs before a deferred board decision without consuming or replaying it',async t=>{
  const f=fixture(t),draw=t.mock.method(Math,'random',()=>.99);
  await f.configure();
  t.mock.timers.tick(16*60000);
  f.reply={decision:'skip',afterMinutes:240};
  await f.pulse();
  f.reopen();
  t.mock.timers.tick(239*60000);
  await f.pulse();
  draw.mock.mockImplementation(()=>0);
  t.mock.timers.tick(60000);
  const isBoard=p=>p.body.messages[0].content.includes('on the desktop');
  f.beforeResponse=()=>{f.reply={decision:'send',text:isBoard(f.packets.at(-1))?'A little sunshine.':'Did the parcel arrive?'};};
  await f.pulse();
  await f.pulse();
  assert.deepEqual(f.packets.map(isBoard),[true,false,true]);
  assert.equal(f.read().view.history.filter(x=>x.kind==='natural').length,1);
  assert.deepEqual(f.saved().map(m=>m.text),['Did the parcel arrive?']);
  assert.deepEqual(f.repo.life.read().collections['desktop-note'].map(n=>n.payload.text),['A little sunshine.']);
});

test('obsolete credentials cannot be submitted or reactivated after disabling a legacy authorization',async t=>{
  const f=fixture(t);
  let calls=0;
  f.app.setErrorHandler((error,_req,reply)=>reply.code(error.status??500).send({error:error.code}));
  f.service.register(f.app,{authorize(){}},()=>true,undefined,async()=>{
    calls++;
    return Response.json({choices:[{finish_reason:'stop',message:{content:'OK'}}]});
  });
  // Enter the synthetic device scope at Fastify dispatch, as the gateway does.
  f.app.addHook('onRequest',(req,reply,next)=>{
    if(req.headers['x-test-share']!=='yes')return next();
    void f.device(()=>new Promise(resolve=>{reply.raw.once('finish',resolve);next();}));
  });
  const post=body=>f.app.inject({method:'POST',url:'/api/v1/b2/wake-v2',
    headers:body.authorizeKey==='shared'&&body.key===undefined?{'x-test-share':'yes'}:{},
    payload:{revision:f.read().revision,settings,...body}});
  for(const body of [{key:backgroundKey},{key:backgroundKey,authorizeKey:'independent'},{key:backgroundKey,authorizeKey:'shared'}]){
    const result=await post(body);
    assert.equal(result.statusCode,400);
    assert.equal(calls,0);
    assert.equal(f.read().keyStored,false);
  }
  await f.legacy(true);
  assert.equal(f.read().keyMode,'independent');
  assert.equal((await post({settings:{...settings,quietStart:'01:00',quietEnd:'02:00'}})).statusCode,200);
  assert.equal(f.read().keyMode,'independent');
  assert.equal((await post({settings:{...settings,background:false}})).statusCode,200);
  assert.equal((await post({})).statusCode,422);
  assert.equal(f.read().keyStored,true);
  assert.equal(f.service.background(),undefined);
  assert.equal(calls,0);
  assert.equal((await post({settings:{...settings,background:false},key:''})).json().keyStored,false);
  await f.legacy();
  assert.equal((await post({settings:{...settings,enabled:false}})).statusCode,200);
  assert.equal((await post({})).statusCode,422);
  assert.equal(f.service.background(),undefined);
  assert.equal(f.read().keyMode,'independent');
  assert.equal(calls,0);
  const restarted=await post({authorizeKey:'shared'});
  assert.equal(restarted.statusCode,200,restarted.body);
  assert.equal(restarted.json().keyMode,'shared');
  assert.ok(f.service.background());
  assert.equal(calls,1);
});
