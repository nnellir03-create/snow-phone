import {probePhone} from '../../tests/phone-fixture.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify from 'fastify';
import {chromium} from 'playwright';
import {account,origin,routeAccount} from './web-account-fixture.mjs';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {accountAgents} from '../dist/core/agent-runtime.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';

const day='2026-06-02',now=Date.parse(day+'T17:02:00Z');
const note='desktop-note-plan',invite='together-invite-generate';
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now});
  const config=new ConfigRepository(':memory:'),repo=new ProfileRepository(':memory:');
  const app=Fastify(),gate=accountAgents(repo),state={calls:0,active:true};
  t.after(async()=>{await app.close();repo.close();config.close();});
  app.setErrorHandler((err,req,reply)=>reply.code(err.status??500).send({code:err.code}));
  const base='https://synthetic.example/v1/';
  config.approve(base,0);
  config.activate(config.save({base,key:'fixture',model:'mock',label:'mock',parameters:{},protocol:'openai-compatible'},1),2);
  repo.db.exec("INSERT INTO imports(digest,summary,life_summary,social_summary) VALUES('test','{}','{}','{}')");
  for(const id of ['a','b'])repo.save('char',id,0,{name:id},randomUUID(),randomUUID());
  repo.life.fromPage(randomUUID(),[{domain:'desktop-note-plan',id:'plan',role:'a',action:'save',expectedRevision:0,payload:{day,roleId:'a'}}]);
  const select=(role,revision)=>repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,
    expectedRevision:revision,value:{togetherRoleId:role}});
  select('a',0);
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:0,value:{
    acceptedAt:now-10000,invitation:{day,kind:'guess',generationAttempted:true}}});
  const transport=async(_,request)=>{
    await state.before?.();
    if(request.beforeSend?.()===false)throw Error('cancelled');
    state.last=JSON.parse(request.body);state.calls++;
    await state.sent?.(request.signal);
    return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"publishAt":"17:30","text":"See you."}'}}]});
  };
  registerPrivateChat(app,{authorize:()=> 'synthetic'},config,transport,{},...Array(14).fill(undefined),
    gate,...Array(5).fill(undefined),()=>state.active,undefined,repo.conversations,repo);
  const send=(scene,timed={role:'a',day,zone:'UTC'},role='a',appData,chatImages)=>app.inject({method:'POST',url:'/api/v1/b2/language/'+scene,
    headers:{'x-sp-bill-role':role},payload:{turnId:randomUUID(),attemptId:randomUUID(),stream:false,context:{},
      ...(timed&&{timed}),chatImages,input:{current:{text:'Write a note.'},history:[],app:appData??(scene===note?{localTime:'17:02'}:{invitationKind:'guess'})}}});
  return {state,gate,send,select,repo};
}

function postIndependent(repo){
  repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role:'a',action:'save',expectedRevision:0,
    payload:{text:'A paper boat.',createdAt:Date.now()}}]);
}
for(const phase of ['reservation','dispatch'])test('a desktop note preempts paid legacy generation at '+phase,async t=>{
  const {send,state,repo}=fixture(t);
  if(phase==='reservation')postIndependent(repo);
  else state.before=()=>postIndependent(repo);
  const result=await send(note);
  assert.equal(state.calls,0);
  assert.ok(result.statusCode>=400);
  assert.equal(repo.life.read().collections['desktop-note'].length,1);
});
test('a prior success in the configured day still blocks generation after cooldown and deletion',async t=>{
  const {send,state,repo}=fixture(t);
  repo.life.noteZone=()=> 'Asia/Kolkata';
  t.mock.timers.setTime(now-18*3600000);
  postIndependent(repo);
  const row=repo.life.read().collections['desktop-note'][0];
  repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:row.id,role:'a',action:'delete',expectedRevision:1}]);
  t.mock.timers.setTime(now);
  assert.equal(repo.life.noteWindow('a','desktop').available,true);
  assert.equal((await send(note)).statusCode,403);
  assert.equal(state.calls,0);
});

for(const scene of [note,invite]){
  test(scene+' cannot be sent again by another page after losing a response',async t=>{
    const {send,state}=fixture(t);
    state.sent=()=>{throw Error('lost after dispatch');};
    assert.ok((await send(scene)).statusCode>=400);
    state.sent=undefined;
    const retry=await send(scene);
    assert.equal(state.calls,1);
    assert.equal(retry.statusCode,403);
  });
  test(scene+' cannot call the model during a private turn or use an unbound role',async t=>{
    const {send,state,gate}=fixture(t);
    const release=await gate.acquire('a',new AbortController().signal);
    try{
      const previous=await send(scene,null);
      assert.equal(state.calls,0,'a page request without an event must not bypass a busy role');
      assert.equal(previous.statusCode,403);
      assert.equal((await send(scene)).statusCode,409);
      assert.equal((await send(scene,{role:'b',day,zone:'UTC'},'b')).statusCode,403);
      assert.equal((await send(scene,{role:'a',day:'2026-06-01',zone:'UTC'})).statusCode,403);
      assert.equal(state.calls,0);
    }finally{release();}
    await gate.duringContact('a',async signal=>{
      assert.equal((await send(scene,{role:'a',day,zone:'UTC'},'b')).statusCode,403);
      assert.equal((await send(scene)).statusCode,409);
      assert.equal(signal.aborted,false);
      assert.equal(state.calls,0);
    });
    const valid=await send(scene);
    assert.equal(valid.statusCode,200,valid.body);
    assert.equal(state.calls,1);
  });
  test(scene+' drops a late result after midnight',async t=>{
    const {send,state}=fixture(t);
    state.sent=()=>t.mock.timers.tick(7*3600000);
    assert.equal((await send(scene)).statusCode,409);
    assert.equal(state.calls,1);
  });
}

for(const mode of ['manual','denied','granted','revoked'])test('automatic account invitation dispatch '+mode,async t=>{
  const {repo,send,state}=fixture(t);
  const grant=enabled=>repo.save('char','a',repo.get('char','a').revision,{name:'a',permissions:{0:enabled}},randomUUID(),randomUUID());
  grant(mode==='granted'||mode==='revoked');
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:1,value:{
    acceptedAt:now-10000,invitation:{day,generationAttempted:true,...(mode!=='manual'&&{generationAutomatic:true})}}});
  if(mode==='revoked')state.before=()=>grant(false);
  const response=await send(invite,undefined,'a',{invitationKind:'open'});
  const expected=mode==='manual'||mode==='granted';
  assert.equal(state.calls,expected?1:0);
  if(expected)assert.equal(response.statusCode,200,response.body);
  else assert.ok(response.statusCode>=400);
});

test('a standalone habit check-in needs an eligible persisted batch even without sense access',async t=>{
  const {send,state,repo}=fixture(t);
  const scene='habit-wake-up',habitAt=now-80000;
  const proof={role:'a',day,zone:'UTC',habitAt,openedAt:now-90000};
  const input={today:day,habitCheckins:JSON.stringify([{date:day,waterCups:2}])};
  const run=(timed=proof,data=input)=>send(scene,timed,'a',data);
  assert.equal((await run(null)).statusCode,403);
  assert.equal((await run()).statusCode,403);
  repo.save('char','a',1,{name:'a',permissions:{0:true}},randomUUID(),randomUUID());
  const put=repo.db.prepare('INSERT INTO app_records(id,role_id,ordinal,revision,payload,domain) VALUES(?,?,1,1,?,?)');
  put.run('settings',null,JSON.stringify({toggle0:true,interval:1}),'remaining-app');
  put.run(day,null,JSON.stringify({'habit-water':2}),'habit-checkin');
  const records={waterCups:2};
  put.run('a','a',JSON.stringify({updatedAt:habitAt,updates:{[day]:records},attempted:JSON.stringify([habitAt,[[day,records]]])}),'habit-wakeup');
  assert.equal((await run({...proof,openedAt:now-20000})).statusCode,403);
  assert.equal((await run(proof,{...input,habitCheckins:'[]'})).statusCode,403);
  assert.equal(state.calls,0);
  const accepted=await run();
  assert.equal(accepted.statusCode,200,accepted.body);
  assert.equal((await run()).statusCode,403);
  assert.equal(state.calls,1);
});

for(const change of ['garden','relationship','invitation'])test('page invitation during concurrent '+change+' update',async t=>{
  const {repo,send,state}=fixture(t);
  const value=change==='garden'?{garden:{name:'new'}}:change==='relationship'?{acceptedAt:now-5000}:
    {invitation:{day,kind:'guess',generationAttempted:true,question:'Replacement'}};
  state.sent=()=>repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:1,value});
  const result=await send(invite);
  assert.equal(state.calls,1);
  assert.equal(result.statusCode,change==='garden'?200:409,result.body);
});

test('an invitation rechecks the selected couple just before dispatch',async t=>{
  const {send,state,select}=fixture(t);
  let switched=false;
  state.before=()=>{select('b',1);switched=true;};
  assert.ok((await send(invite)).statusCode>=400);
  assert.ok(switched);
  assert.equal(state.calls,0);
});

test('an invitation rechecks its time window after a wall clock correction',async t=>{
  const {send,state}=fixture(t);
  state.before=()=>t.mock.timers.setTime(Date.parse(day+'T16:59:59Z'));
  const result=await send(invite);
  assert.equal(state.calls,0);
  assert.ok(result.statusCode>=400);
  state.before=undefined;
  t.mock.timers.setTime(now);
  assert.equal((await send(invite)).statusCode,200);
  assert.equal(state.calls,1);
});

test('private chat cancels a running desktop plan and waits for cleanup',async t=>{
  const {send,state,gate}=fixture(t);
  let chat;
  state.sent=signal=>{
    chat=gate.acquire('a',new AbortController().signal);
    assert.ok(signal.aborted);
  };
  assert.equal((await send(note)).statusCode,409);
  assert.equal(state.calls,1);
  (await chat)();
  assert.deepEqual(gate.counts,{active:0,queued:0});
});

for(const legacy of [false,true])for(const busy of [note,invite,undefined])test(
  (legacy?'Unknown session lifetime: ':'Known session lifetime: ')+(busy?
  'account page retries '+busy+' once after the private turn releases the role':
  'a refused renewal cannot write and a restored session catches up the invitation once'),{timeout:30000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'timed-app-'));
  let app,browser,channel;
  t.after(async()=>{
    try{await channel?.close();}
    finally{await browser?.close();await app?.close();await rm(root,{recursive:true,force:true,maxRetries:4});}
  });
  t.mock.timers.enable({apis:['Date'],now:Date.parse(day)-2000});
  const calls=[];
  const transport=async(_,request)=>{
    if(request.beforeSend?.()===false)throw Error('cancelled');
    calls.push(JSON.parse(request.body));
    const content=calls.length===1?'{"publishAt":"19:00","text":"Synthetic note."}':'Which one?';
    return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content}}]});
  };
  const target=await account(root,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    settings:{systemLanguage:'zh-CN'},messages:[],notes:[],togetherRoleId:'a',couples:{a:{acceptedAt:Date.parse(day)-86400000}}},options=>{
    const config=options.repository,base='https://synthetic.example/v1/';
    config.approve(base,0);
    config.activate(config.save({base,key:'fixture',model:'mock',label:'mock',parameters:{},protocol:'openai-compatible'},1),2);
    const core=createCore({...options,chat:{...options.chat,transport}});
    // An older gateway can omit the lifetime. Keep the real session and its server-side expiry.
    if(legacy)core.addHook('preSerialization',async(req,_reply,value)=>
      req.url==='/api/v1/b2/settings-session'&&value?.csrf?{csrf:value.csrf}:value);
    return core;
  });
  app=target.app;
  const repo=target.authority.repo;
  browser=await chromium.launch();
  const context=await browser.newContext({timezoneId:'UTC',serviceWorkers:'block'});
  channel=await routeAccount(context,target.socketPath,undefined,html=>probePhone(html,
    'globalThis.planForLegacyClient=()=>refreshPlannedDesktopNote(Date.now());globalThis.settled=()=>!pageWrites.outstandingSaves&&!probe.desktopPlanBusy&&!probe.dailyInvitationPending;'));
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',error=>channel.failures.push(error.message));
  const requests=[],polls=[],sessions=[];
  page.on('response',response=>{
    const path=new URL(response.url()).pathname;
    if(path.endsWith('/settings-session')||path.endsWith('/timed-work'))sessions.push([path.split('/').at(-1),response.status()]);
  });
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path==='/api/v1/b2/timed-work')polls.push(request.postDataJSON());
    if(path.startsWith('/api/v1/b2/language/'))requests.push(path.split('/').at(-1));
  });
  await page.clock.install({time:new Date(Date.parse(day)-4000)});
  await page.clock.pauseAt(new Date(Date.parse(day)-2000));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('#dock [data-go=messages]').waitFor();
  const advance=async ms=>{
    t.mock.timers.tick(ms);
    await page.clock.fastForward(ms);
  };
  const tick=async(ms,scene,status)=>{
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/b2/language/'+scene);
    const saved=status===200&&page.waitForResponse(r=>r.request().method()==='PUT'&&
      new URL(r.url()).pathname==='/api/v1/business/page'&&r.request().postData().includes(
        scene===note?'"text":"Synthetic note."':'"question":"Which one?"'));
    const start=sessions.length;
    const midnight=scene===note&&ms===3000&&page.waitForResponse(r=>r.url().endsWith('/timed-work')&&r.status()===200);
    await advance(ms);
    if(midnight){
      assert.ok(!(await (await midnight).json()).tasks.some(t=>t.kind===note));
      assert.equal(calls.length,0);
      // Exercise legacy plan retry and session renewal independently of automatic chat notes.
      await page.evaluate(()=>globalThis.planForLegacyClient());
    }
    const result=await response;
    if(ms>=3600000){
      if(legacy)assert.deepEqual(channel.failures.shift(),['/api/v1/b2/timed-work',401]);
      assert.deepEqual(sessions.slice(start),[
        ...(legacy?[['timed-work',401]]:[]),['settings-session',200],['timed-work',200]
      ]);
    }
    assert.equal(result.status(),status,await result.text());
    assert.equal(await result.request().headerValue('x-sp-bill-role'),'a');
    assert.deepEqual(result.request().postDataJSON().timed,{role:'a',day,zone:'UTC'});
    if(saved)assert.equal((await saved).status(),200);
    await page.waitForFunction(()=>globalThis.settled());
    return result;
  };
  const plan=()=>repo.life.read().collections[note][0].payload;
  const invitation=()=>repo.social.read('a').couples[0].payload.invitation;
  const deliver=async(ms,scene)=>{
    if(scene!==busy)return tick(ms,scene,200);
    const release=await accountAgents(repo).acquire('a',new AbortController().signal);
    try{
      const result=await tick(ms,scene,409);
      assert.match(await result.text(),/timed_event_busy/);
      assert.deepEqual(channel.failures.shift(),['/api/v1/b2/language/'+scene,409]);
      await advance(1000);
      if(scene===note)assert.deepEqual(plan(),{day,roleId:'a'});
      else{
        assert.equal(invitation().generationAttempted,true);
        assert.equal(invitation().generationError,undefined);
      }
      assert.equal(calls.length,scene===note?0:1);
    }finally{release();}
    await tick(61000,scene,200);
  };
  await deliver(3000,note);
  const saved=plan();
  assert.equal(saved.text,'Synthetic note.');
  if(!busy){
    // The fixture has an active outer account. Model a gateway rejecting its renewal.
    const before=repo.watermark(),renew='**/api/v1/b2/settings-session';
    await page.route(renew,route=>route.fulfill({status:401,json:{error:'session_required'}}));
    const denied=page.waitForResponse(r=>r.url().endsWith('/settings-session')&&r.status()===401);
    const start=sessions.length,priorPolls=polls.length;
    await advance(17*3600000);
    await denied;
    await page.waitForLoadState('networkidle');
    if(legacy)assert.deepEqual(channel.failures.shift(),['/api/v1/b2/timed-work',401]);
    assert.deepEqual(sessions.slice(start),[...(legacy?[['timed-work',401]]:[]),['settings-session',401]]);
    assert.equal(polls.length,priorPolls+(legacy?1:0));
    assert.deepEqual(repo.watermark(),before);
    await page.unroute(renew);
    const delivered=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/v1/business/page')&&
      r.request().postData().includes('"question":"Which one?"'));
    await page.reload({waitUntil:'networkidle'});
    await page.locator('#dock [data-go=messages]').waitFor();
    await advance(61000);
    assert.equal((await delivered).status(),200);
    await page.waitForFunction(()=>globalThis.settled());
    const read=page.waitForResponse(r=>r.url().endsWith('/timed-work')&&r.status()===200);
    await advance(61000);
    assert.deepEqual((await (await read).json()).tasks,[]);
    await page.waitForLoadState('networkidle');
    assert.deepEqual(requests,[note,invite]);
    assert.equal(calls.length,2);
    assert.equal(invitation().question,'Which one?');
    assert.deepEqual(plan(),saved);
    assert.notDeepEqual(repo.watermark(),before);
    return;
  }
  await deliver(17*3600000,invite);
  assert.equal(invitation().generationAutomatic,true);
  assert.equal(invitation().question,'Which one?');
  await advance(125000);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(requests,busy===note?[note,note,invite]:[note,invite,invite]);
  assert.ok(polls.length>=3&&polls.length<=6,'one read per observed minute, including skipped periods');
  assert.ok(polls.every(item=>item.openedAt===Date.parse(day)-2000&&item.zone==='UTC'&&item.desktopRole==='a'));
  assert.equal(calls.length,2);
  assert.deepEqual(plan(),saved);
});
for(const kind of ['answer','photo','guess'])test('open generation accepts an unfinished legacy invitation of type '+kind,async t=>{
  const {repo,send,state}=fixture(t);
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:1,
    value:{invitation:{day,kind,generationAttempted:true}}});
  const generated=await send(invite,undefined,'a',{invitationKind:'open'});
  assert.equal(generated.statusCode,200,generated.body);
  assert.equal(state.calls,1);
  assert.equal((await send(invite,undefined,'a',{invitationKind:'open'})).statusCode,403);
  assert.equal(state.calls,1);
});

test('a daily invitation can choose its own topic and request one photo',async t=>{
  const {repo,send,state}=fixture(t);
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:1,
    value:{invitation:{day,generationAttempted:true}}});
  const generated=await send(invite,undefined,'a',{invitationKind:'open'});
  assert.equal(generated.statusCode,200,generated.body);
  assert.match(state.last.messages[0].content,/"kind".*"question"/);
  assert.doesNotMatch(state.last.messages[0].content,/guess invitation|supplied activity/);
  const base64=Buffer.from([255,216,255,...Array(20).fill(0),255,217]).toString('base64');
  const photo={kind:'photo',base64},app={invitationKind:'photo',question:'Show me your garden?'};
  const reply=(photos,fields=app)=>send('together-invite',null,'a',fields,photos);
  assert.equal((await reply([photo])).statusCode,200);
  assert.ok(JSON.stringify(state.last).includes(base64));
  assert.equal((await reply([photo,photo])).statusCode,400);
  assert.equal((await reply([photo],{invitationKind:'answer'})).statusCode,400);
  assert.equal((await reply([{...photo,kind:'sticker'}])).statusCode,400);
  assert.equal(state.calls,2);
});
