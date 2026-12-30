import {appFactory} from './app-source.mjs';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {WakeService} from '../dist/core/wake-service.js';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {chatTasks} from '../dist/core/role-state.js';
import {workflowProgress} from '../dist/core/private-workflow.js';
import {changedAppsV1} from '../dist/prompts.js';
import {mock} from './sdk-provider.mjs';

const day='2032-03-28',instant=Date.parse(day+'T13:59:59Z');
const text='安排明天上午九点的日历约定，再看自己的日程。';
const hours=['00','05','08','11','14','17','20','23'];
const schedule={day,text:hours.map(hour=>hour+':00 原文 '+hour).join('\n')};
const event={title:'约定',date:'2032-03-29',time:'09:00',utcOffsetMinutes:0};
const create='create_calendar_event',generate='generate_character_schedule';
const theme='change_chat_theme',music='manage_shared_music';
function listening(tracks){
  const {appToolText}=appFactory('app-reads')({});
  const player={musicInviteRole:'a',musicIndex:0,musicAudio:{paused:false}};
  return appFactory('listening')({state:{},player,musicTracks:()=>tracks,appToolText,
    hasForegroundTools:()=>false,performMusicAction:async()=>{player.musicIndex++;}}).applySharedMusic;
}
function fixture(t,plan){
  t.mock.timers.enable({apis:['Date'],now:instant});
  const root=mkdtempSync(join(tmpdir(),'role-chat-'));
  const models=new ConfigRepository(':memory:',plan?.device),base='https://model.example/v1/';
  models.approve(base,0);
  const id=models.save({base,key:'mock',model:'fixture',label:'test',protocol:'openai-compatible',parameters:{}},1);
  models.activate(id,2);
  const turnId=randomUUID(),source={role:'a',id:randomUUID()},hosts=new Set();
  const message=plan?.message??text;
  const state={writes:[],packets:[],targets:[],turnId,active:true};
  let initialize=true;
  t.after(async()=>{
    for(const close of hosts)await close();
    models.close();
    rmSync(root,{recursive:true,force:true});
  });
  state.open=()=>{
    const history=plan?.logged?{generation:'synthetic',path:join(root,'events.sqlite'),initialize}:undefined;
    const repo=new ProfileRepository(join(root,'account.sqlite'),undefined,history),app=Fastify(),grants=repo.appGrants(true);
    initialize=false;
    if(!repo.get('char','a')){
      repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary,life_summary) VALUES('mock','{}','{}','{}','{}')");
      repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true,toggle0:!!plan?.wake}});
      repo.save('char','a',0,{name:'a',permissions:{11:true,...plan?.wake&&{0:true}}},randomUUID(),randomUUID());
      grants.allow('a','calendar.read');
      for(const text of plan?.history??[])repo.conversations.saveMessages('a',randomUUID(),{action:'append',
        messages:[{id:randomUUID(),profile:{role:'a',turnId:randomUUID(),text,author:'user',createdAt:instant-2000}}]});
      if(plan?.hints){
        const initial=randomUUID();
        repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:initial,
          profile:{role:'a',author:'user',turnId:initial,text:'开始'}}]});
        repo.conversations.saveMessages('a',randomUUID(),{action:'append',source:{id:initial,revision:1},
          messages:[{id:randomUUID(),profile:{role:'a',author:'char',turnId:initial,attemptId:randomUUID(),text:'早上好'}}]});
        repo.life.fromPage(randomUUID(),[{domain:'calendar',role:'a',id:randomUUID(),expectedRevision:0,action:'save',
          payload:{title:'私密日历',date:day,time:'09:00'}}]);
      }
      repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:source.id,
        profile:{role:'a',turnId,text:message,author:'user',createdAt:instant-1000}}]});
      if(plan?.grant)grants.allow('a',plan.grant);
    }
    const wake=plan?.wake?new WakeService(repo,models):undefined;
    wake?.configure({settings:{enabled:true,background:false,zone:'UTC',quietStart:'',quietEnd:'',dailyRequests:5,dailyTokens:50000},
      role:'a',grants:{enabled:true,rhythm:true,plan:true}});
    const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
    const owner={id:randomUUID(),expiresAt:Date.now()+2*86400000};
    const bridge=new BrowserToolBridge(policy,false,state.timeout?50:undefined),begin=bridge.begin.bind(bridge);
    const playback=plan?.pack==='music'?listening(plan.tracks??[{title:'原文'},{title:'下一首'}]):undefined;
    const saveSchedule=()=>repo.life.fromPage(randomUUID(),[
      {domain:'schedule',role:'a',id:'a',expectedRevision:0,action:'save',payload:schedule}]);
    bridge.begin=(session,id,stamp,signal,emit)=>begin(session,id,stamp,signal,async(type,op)=>{
      // Older bridges have no staged receipt hook. Emulate the verified bridge
      // contract only for the synthetic transaction below.
      if(op.toolName===theme&&!bridge.stagePage&&plan.mode!=='unverified')op.pageReceipt=true;
      await emit(type,op);
      if(type!=='tool_request')return;
      state.writes.push(op.toolName);
      if(state.lost)throw Error('lost receipt');
      if(state.timeout)return;
      if(state.failure)return bridge.accept(session,{...op,result:{status:'failure',code:state.failure}});
      if(state.cancelled)return bridge.accept(session,{...op,result:{status:'failure',code:'tool_cancelled'}});
      let value;
      if(op.toolName===theme){
        const command={action:'edit',kind:'app',id:'settings',revision:1,value:{
          behavior4:plan.mode!=='disabled',toggle0:!!plan.wake,background:'浅紫色',...(plan.mode==='mixed'&&{font:14})}};
        const proof=bridge.stagePage?.(session,op.operationId,[{type:'app',body:{command}}]);
        if(plan.mode!=='missing'){
          repo.apps.apply(randomUUID(),command);
          assert.equal(repo.db.prepare("SELECT revision FROM app_records WHERE id='settings'").get().revision,2);
          if(proof&&plan.mode!=='unverified'){
            assert.ok(proof.verify());
            proof.commit();
          }
        }
        if(plan.mode==='revoked'||plan.mode==='regranted')grants.remove('a','calendar.read');
        if(plan.mode==='regranted')grants.allow('a','calendar.read');
        if(plan.mode==='external')repo.apps.apply(randomUUID(),{...command,revision:2,value:{...command.value,font:14}});
        value={status:'ok'};
      }else if(op.toolName==='create_signed_note'){
        value=state.saveNote({repo,bridge,session,op,models});
      }else if(op.toolName===music){
        state.actions??=[];
        state.actions.push(op.arguments.action);
        value=await playback('a',op.arguments,signal);
        state.playback??=[];
        state.playback.push(structuredClone(value));
      }else if(op.toolName===create){
        const eventId=randomUUID();
        if(!state.forged)repo.life.fromPage(randomUUID(),[{domain:'calendar',role:'a',id:eventId,expectedRevision:0,action:'save',
          payload:{title:event.title,date:event.date,time:event.time,repeat:'never',note:''}}]);
        value={status:'ok',eventId};
      }else if(op.toolName===generate){
        saveSchedule();
        value={status:'saved',day};
      }else throw Error('unexpected action');
      await bridge.accept(session,{...op,result:{status:'success',value}});
    });
    if(state.stopBeforeCalendar){
      const start=bridge.begin;
      bridge.begin=(...args)=>{
        const turn=start(...args);
        const resolve=turn.resolve;
        turn.resolve=calls=>{
          if(calls.some(call=>call.name===create))throw Error('interrupted before dispatch');
          return resolve(calls);
        };
        return turn;
      };
    }
    const transport=async(_,req)=>{
      state.beforeSend?.();
      if(req.beforeSend?.()===false)throw Error('cancelled');
      if(state.interrupt&&state.writes.length)throw Error('interrupted after first commit');
      const body=JSON.parse(req.body),names=body.tools?.map(t=>t.function.name)??[];
      state.packets.push(body);
      const name=state.targets[0];
      let step;
      if(name&&names.includes(name)){
        state.targets.shift();
        step={name,args:plan?.args.shift()??(name===create?event:{day})};
      }else if(name&&names.includes('use_package')&&!state.requested){
        state.requested=true;
        step={name:'use_package',args:{packages:plan?[plan.pack]:['calendar','activity']}};
      }
      state.during?.(step?.name);
      return new Response(mock('openai-compatible',body.stream,!!step,false,
        {...step,id:randomUUID(),text:'{"reply":"收到"}'}),{headers:{'content-type':body.stream?'text/event-stream':'application/json'}});
    };
    registerPrivateChat(app,{authorize:()=>owner.id,authorizedSession:()=>owner},models,transport,{},undefined,bridge,
      ...Array(18).fill(undefined),()=>state.active,undefined,repo.conversations,repo,plan?.single===true);
    const plain=()=>app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{turnId,attemptId:randomUUID(),
      stream:true,context:{},input:{history:[],current:{id:turnId,text:message}}}});
    const post=async(...targets)=>{
      state.targets=targets;
      state.requested=false;
      const {reference}=policy.resume(owner,randomUUID(),'a');
      const {connectionId}=bridge.register(owner,reference);
      return app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{turnId,attemptId:randomUUID(),stream:true,
        personal:{mcp:true,dailyZone:'UTC',calendar:true,...plan?.personal},toolConnectionId:connectionId,chatSource:source,context:{},
        input:{history:[],current:{id:turnId,text:message}}}});
    };
    const close=async()=>{await app.close();wake?.close();repo.close();hosts.delete(close);};
    hosts.add(close);
    const devicePost=(...targets)=>models.device.run([{id,base,protocol:'openai-compatible',key:'mock'}],()=>post(...targets));
    return {repo,post,devicePost,plain,close,grants,saveSchedule,source};
  };
  return state;
}

for(const revoked of [false,true])test('Private note destination · persisted refusal with empty submitted history, revoked='+revoked,async t=>{
  const state=fixture(t,{single:true,grant:'garden.read',personal:{coupleSpace:true,garden:['leave_note']},
    history:['帮我留一张署名备忘录。','再写一张备忘录。','刚才那张先别动啊，也别再写一张了。'],
    message:'像刚才那样再给我留张小纸条。'});
  const page=state.open();
  page.grants.allow('a','notes.read');
  if(revoked)page.grants.remove('a','notes.read');
  const result=await page.post();
  assert.match(result.body,/event: done/);
  assert.equal(state.packets.length,1);
  const offered=state.packets[0].tools.map(t=>t.function.name);
  assert.ok(!offered.includes('manage_shared_garden'));
  assert.ok(!offered.includes('create_signed_note'));
  assert.ok(offered.includes('create_calendar_event'));
});

for(const mode of ['saved','revoked','model','approval','source','session'])test('device chat checks a separate signed note request · '+mode,async t=>{
  const title='出门清单',text='明天带图书证。';
  const state=fixture(t,{device:true,single:true,grant:'notes.read',personal:{savedNotes:true},
    message:'现在帮我写一条署名备忘录，明天带图书证。',args:[{title,text,replyAfterSuccess:'我记下来了。'}]});
  const page=state.open(),id=state.turnId;
  let checked=false;
  // The business request has no device credentials, even while the model request is active.
  state.saveNote=AsyncLocalStorage.bind(({repo,bridge,session,op,models})=>{
    assert.throws(()=>models.snapshot(),{code:'new_key_required'});
    if(mode==='revoked')page.grants.remove('a','notes.read');
    if(mode==='approval')models.revoke('https://model.example/v1/',3);
    if(mode==='model')models.save({base:'https://model.example/v1/',key:'mock',model:'changed',label:'test',
      protocol:'openai-compatible',parameters:{}},3,models.read().activeId);
    if(mode==='source')repo.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(page.source.id);
    if(mode==='session')state.active=false;
    const value={id,title,body:text,authorName:'a',authorRole:'a',sourceTurn:id,sourceOperation:op.operationId,
      source:'chat',createdAt:instant,updatedAt:instant};
    checked=true;
    repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id,revision:0,value},
      (turn,note)=>bridge.allowSignedNote(session,turn,note));
    assert.throws(()=>models.snapshot(),{code:'new_key_required'});
    return {status:'ok',noteId:id,updatedAt:instant};
  });
  const result=await page.devicePost('create_signed_note');
  assert.equal(state.packets.length,1);
  assert.deepEqual(state.writes,['create_signed_note'],result.body.slice(-300));
  assert.equal(checked,true);
  assert.match(result.body,mode==='saved'?/event: done/:/event: error/);
  assert.deepEqual(page.repo.db.prepare("SELECT payload->>'body' AS body FROM notes").all().map(n=>n.body),mode==='saved'?[text]:[]);
});

for(const allowed of [true,false])test('only a saved private reply can consume the model’s selected hints · '+allowed,async t=>{
  const state=fixture(t,{single:true,logged:true,hints:true,message:allowed?'午休结束啦':'不要查看任何应用'});
  const page=state.open(),res=await page.post();
  assert.match(res.body,/event: done/);
  const {attemptId}=JSON.parse(res.body.split('event: done\ndata: ')[1]);
  assert.equal(state.packets.length,1);
  const system=state.packets[0].messages.find(m=>m.role==='system').content;
  assert.equal(system.includes(changedAppsV1+' ["calendar"]'),allowed);
  assert.ok(!system.includes('私密日历'));
  assert.deepEqual(page.repo.roleChanges('a',state.turnId),['calendar']);
  await page.close();
  const {repo,source}=state.open();
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',source:{id:source.id,revision:1},
    messages:[{id:randomUUID(),profile:{role:'a',author:'char',turnId:state.turnId,attemptId,text:'收到'}}]});
  const next=randomUUID();
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:next,
    profile:{role:'a',author:'user',turnId:next,text:'下一轮'}}]});
  assert.deepEqual(repo.roleChanges('a',next),allowed?[]:['calendar']);
});

for(const phase of ['before send','after send'])test('an unbound account reply checks the session '+phase,async t=>{
  const state=fixture(t,{single:true}),page=state.open();
  const leave=()=>{state.active=false;};
  if(phase==='before send')state.beforeSend=leave;
  else state.during=leave;
  const res=await page.plain();
  assert.equal(state.packets.length,phase==='before send'?0:1);
  assert.doesNotMatch(res.body,/event: done/);
  if(phase==='before send'){
    assert.equal(res.json().error.code,'upstream_connection_failed');
    assert.equal(res.json().error.agentState.model,'not_sent');
    assert.equal(res.json().error.agentState.reason,'state_changed');
    assert.deepEqual(res.json().error.agentState.modelRounds,['not_sent']);
    assert.equal(res.json().error.calls,0);
  }
  else assert.match(res.body,/event: error/);
});

for(const mcp of [true,false])test('a reopened workflow cannot switch to a different write with mcp='+mcp,async t=>{
  const state=fixture(t,{single:true,logged:true,personal:{mcp:mcp||undefined},args:[event],pack:'calendar',
    message:'请添加明早九点的日历约定。'});
  const first=state.open();
  const plan=workflowProgress(chatTasks(first.repo,'a',state.turnId,'UTC',[{name:theme},{name:create}]));
  plan.beginWrites([{name:theme,arguments:{theme:'lilac'}},{name:'create_signed_note',arguments:{text:'synthetic'}}]);
  plan.dispatch({toolName:theme,arguments:{theme:'lilac'}});
  await first.close();
  const second=state.open(),res=await second.post(create);
  assert.equal(state.packets.length,1,res.body.slice(-600));
  assert.deepEqual(state.writes,[],res.body.slice(-300));
  assert.equal(second.repo.life.read('a','calendar').collections.calendar.length,0);
});

test('a lost standalone decision cannot become a different write after restart',async t=>{
  const state=fixture(t,{single:true,logged:true,grant:'theme.change',pack:'theme',mode:'saved',
    message:'换个浅紫色聊天背景，然后添加明早九点的日历约定。',args:[{theme:'lilac'},event]});
  const first=state.open();
  state.lost=true;
  assert.match((await first.post(theme)).body,/event: error/);
  assert.deepEqual(state.writes,[theme]);
  await first.close();
  state.lost=false;
  const second=state.open(),result=await second.post(create);
  assert.equal(state.packets.length,2);
  assert.deepEqual(state.writes,[theme],result.body.slice(-250));
  const replacement=workflowProgress(chatTasks(second.repo,'a',state.turnId,'UTC',[{name:create},{name:generate}]),true);
  assert.throws(()=>replacement.beginWrites([{name:create,arguments:event},{name:generate,arguments:{day}}]),
    {code:'tool_state_conflict'});
  assert.ok(![...replacement.ledger.sent()].some(id=>id.startsWith('steps:')));
});

test('a sent inline schedule stays unknown if the page vanishes before its daily claim',async t=>{
  const state=fixture(t,{logged:true}),first=state.open();
  const calls=[{name:generate,arguments:{day,text:schedule.text}},{name:create,arguments:event}];
  const work=page=>workflowProgress(chatTasks(page.repo,'a',state.turnId,'UTC',calls),true);
  const plan=work(first);
  plan.beginWrites(calls);
  assert.equal(plan.available(generate),true);
  plan.dispatch({toolName:generate,arguments:calls[0].arguments});
  await first.close();
  const second=state.open(),resumed=work(second);
  assert.equal(second.repo.accountDailyState('a','schedule',day),'missing');
  assert.throws(()=>resumed.dispatch({toolName:generate,arguments:calls[0].arguments}),{code:'tool_state_conflict'});
  assert.throws(()=>resumed.check(calls[1]),{code:'tool_state_conflict'});
  assert.equal(chatTasks(second.repo,'a',randomUUID(),'UTC',calls).available(generate),true);
});

for(const matched of [true,false])test('recovery binds a rejection to the dispatched workflow step · '+matched,async t=>{
  const state=fixture(t,{single:true,grant:'theme.change'});
  const calls=[{name:theme,arguments:{theme:'lilac'}},{name:create,arguments:event}];
  const open=page=>workflowProgress(chatTasks(page.repo,'a',state.turnId,'UTC',calls),true);
  const first=state.open(),work=open(first);
  work.beginWrites(calls);
  work.dispatch({toolName:theme,arguments:calls[0].arguments,toolCallId:'first'});
  work.failure(matched?'first':'second','tool_declined');
  await first.close();
  const resumed=open(state.open());
  assert.equal(resumed.recovery.reason,matched?'declined':undefined);
  assert.equal(resumed.recovery.uncertain,!matched);
  assert.equal(resumed.recovery.verified,0);
  for(const call of calls)assert.throws(()=>resumed.check(call),{code:'tool_state_conflict'});
});
for(const multi of [false,true])test('terminal receipt survives restart without repeating the write, multi='+multi,async t=>{
  const steps=[{id:'theme',name:theme,arguments:{theme:'lilac'}},{id:'event',name:create,arguments:event}];
  const state=fixture(t,{message:'换个浅紫色聊天背景，然后添加明早九点的日历约定。',grant:'theme.change',pack:'theme',
    args:[multi?{steps}:{theme:'lilac'}],mode:'saved',single:true});
  const first=state.open();
  const response=await first.post(multi?'run_private_workflow':theme);
  assert.match(response.body,/event: done/);
  await first.close();
  const next=state.open();
  const reopened=workflowProgress(chatTasks(next.repo,'a',state.turnId,'UTC',steps),true);
  assert.equal(reopened.recovery.verified,multi?2:1);
  assert.equal(reopened.recovery.uncertain,false);
  assert.equal(reopened.recovery.complete,true);
  assert.throws(()=>reopened.check(steps[0]),{code:'tool_state_conflict'});
  assert.equal(workflowProgress(chatTasks(next.repo,'a',randomUUID(),'UTC',steps),true).recovery,undefined);
  assert.equal(next.repo.turnEffects('other',state.turnId).sent().size,0);
  await next.post();
  assert.doesNotMatch(JSON.stringify(state.packets.at(-1).messages),/lacks a recoverable receipt/);
  assert.deepEqual(state.writes,multi?[theme,create]:[theme]);
});
for(const mode of ['resume','lost','regranted'])test('three writes across two real restarts · '+mode,async t=>{
  const state=fixture(t,{logged:true,grant:'theme.change'});
  const calls=[{name:theme,arguments:{theme:'lilac'}},{name:create,arguments:event},{name:generate,arguments:{day}}];
  const open=()=>{
    const page=state.open();
    const work=workflowProgress(chatTasks(page.repo,'a',state.turnId,'UTC',calls));
    return {...page,work};
  };
  const first=open();
  first.work.beginWrites(calls);
  first.work.dispatch({toolName:theme,arguments:calls[0].arguments,pageReceipt:true});
  first.repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:1,
    value:{behavior4:true,toggle0:false,background:'浅紫色'}});
  first.work.receipt(calls[0],{status:'ok'});
  await first.close();
  const second=open();
  second.work.beginWrites(calls.slice(1));
  second.work.dispatch({toolName:create,arguments:event});
  const eventId=randomUUID();
  second.repo.life.fromPage(randomUUID(),[{domain:'calendar',role:'a',id:eventId,expectedRevision:0,action:'save',
    payload:{title:event.title,date:event.date,time:event.time,repeat:'never',note:''}}]);
  if(mode!=='lost')second.work.receipt(calls[1],{status:'ok',eventId});
  if(mode==='regranted'){
    second.grants.remove('a','theme.change');
    second.grants.allow('a','theme.change');
  }
  await second.close();
  const third=open();
  assert.equal(third.repo.life.read('a','calendar').collections.calendar.length,1);
  assert.throws(()=>third.work.check(calls[1]),{code:'tool_state_conflict'});
  const finish=()=>third.work.dispatch({toolName:generate,arguments:{day}});
  if(mode==='resume'){
    finish();
    third.saveSchedule();
    third.work.receipt(calls[2],{status:'saved',day});
  }else assert.throws(finish,{code:'tool_state_conflict'});
  assert.equal(third.repo.accountDailyState('a','schedule',day),mode==='resume'?'saved':'missing');
});

for(const mode of ['saved','mixed','external','revoked'])test('Wake grants survive only a confirmed theme change · '+mode,async t=>{
  const state=fixture(t,{message:'请把聊天背景改为浅紫色',grant:'theme.change',pack:'theme',wake:true,
    args:[{theme:'lilac',replyAfterSuccess:'已经换好了。'}],mode,single:true});
  const page=state.open(),result=await page.post(theme);
  assert.match(JSON.stringify(state.packets[0]),/wakeControl/);
  assert.deepEqual(state.writes,[theme]);
  assert.match(result.body,mode==='saved'?/event: done/:/event: error/);
});
for(const single of [true,false])
for(const mode of ['saved','revoked','regranted','disabled','unverified','missing','external','mixed'])test((single?'single':'legacy')+' theme with calendar access · '+mode,async t=>{
  const state=fixture(t,{message:'请把聊天背景改为浅紫色',grant:'theme.change',pack:'theme',args:[{theme:'lilac',...single&&{replyAfterSuccess:'已换好浅紫色背景。'}}],mode,single});
  const page=state.open(),res=await page.post(theme);
  assert.deepEqual(state.writes,[theme],res.body.slice(-300));
  assert.match(res.body,mode==='saved'?/event: done/:/event: error/);
  assert.equal(state.packets.length,single?1:mode==='saved'?3:2);
});

for(const [code,reason,status] of [['tool_declined','declined','denied'],['tool_state_conflict','state_changed','failed'],
  ['tool_failed','execution_failed','unknown']])test('page outcome is distinct from a missing receipt · '+code,async t=>{
  const state=fixture(t,{message:'请把聊天背景改为浅紫色',grant:'theme.change',pack:'theme',
    args:[{theme:'lilac',replyAfterSuccess:'已换好浅紫色背景。'}],mode:'saved',single:true});
  state.failure=code;
  const first=state.open();
  const result=await first.post(theme);
  const data=JSON.parse(result.body.split('event: error\ndata: ')[1]);
  assert.equal(data.code,'tool_failed');
  assert.equal(data.agentState.reason,reason);
  assert.equal(data.agentState.steps[0].reason,reason);
  assert.equal(data.agentState.steps[0].state,status);
  assert.deepEqual(state.writes,[theme]);
  await first.close();
  await state.open().post();
  const prompt=JSON.stringify(state.packets.at(-1).messages);
  assert.match(prompt,code==='tool_declined'?/user declined/i:code==='tool_state_conflict'?/state changed/i:/lacks a recoverable receipt/i);
  if(code!=='tool_failed')assert.doesNotMatch(prompt,/lacks a recoverable receipt/i);
  assert.deepEqual(state.writes,[theme]);
});
for(const mode of ['saved','revoked','unverified','lost'])test('one decision rechecks a committed theme before adding a calendar event · '+mode,async t=>{
  const steps=[{id:'background',name:theme,arguments:{theme:'lilac'}},{id:'meeting',name:create,arguments:event}];
  const decision={steps,replyAfterSuccess:'换好了背景，明早九点的约定也记下了。'};
  const state=fixture(t,{message:'换个浅紫色聊天背景，然后添加明早九点的日历约定。',
    grant:'theme.change',pack:'theme',args:[decision,decision],mode,single:true});
  const page=state.open();
  state.lost=mode==='lost';
  const result=await page.post('run_private_workflow');
  const progress=JSON.parse(result.body.split(/event: (?:done|error)\ndata: /)[1]).agentState;
  assert.equal(progress.model,'completed');
  assert.deepEqual(progress.steps.map(s=>s.state),mode==='saved'?['completed','completed']:['unknown','not_sent']);
  assert.doesNotMatch(JSON.stringify(progress),/lilac|约定/);
  if(mode==='revoked')assert.equal(progress.reason,'permission_revoked');
  assert.equal(state.packets.length,1);
  assert.deepEqual(state.writes,mode==='saved'?[theme,create]:[theme],result.body.slice(-450));
  assert.equal(result.body.includes(decision.replyAfterSuccess),mode==='saved');
  await page.close();
  state.lost=false;
  await state.open().post('run_private_workflow');
  assert.equal(state.packets.length,2);
  assert.deepEqual(state.writes,mode==='saved'?[theme,create]:[theme]);
});

for(const mode of ['lost','cancelled','timeout','unverified','saved','saved with log','modified','next day','revoked','regranted','changed target'])test('a reopened single decision can resume only its proven next step · '+mode,async t=>{
  const decision={steps:[{id:'background',name:theme,arguments:{theme:'lilac'}},{id:'meeting',name:create,arguments:event}]};
  const next=mode==='changed target'?{...event,title:'不同的约定'}:event;
  const state=fixture(t,{message:'换个浅紫色聊天背景，然后添加明早九点的日历约定。',
    grant:'theme.change',pack:'theme',args:[decision,next],mode:mode==='unverified'?mode:'saved',single:true,logged:mode==='saved with log'});
  state.stopBeforeCalendar=true;
  state.lost=mode==='lost';
  state.cancelled=mode==='cancelled';
  state.timeout=mode==='timeout';
  const first=state.open(),response=await first.post('run_private_workflow');
  assert.match(response.body,/event: error/);
  assert.deepEqual(state.writes,[theme]);
  const summary=JSON.parse(response.body.split('event: error\ndata: ')[1]).workflow;
  const progress=JSON.parse(response.body.split('event: error\ndata: ')[1]).agentState;
  assert.equal(progress.partial,summary.verified===1);
  assert.equal(progress.steps[0].state,summary.verified===1?'completed':'unknown');
  assert.equal(progress.steps[1].state,'not_sent');
  assert.ok(progress.events.some(event=>event.step===1&&event.phase==='dispatched'));
  assert.ok(!progress.events.some(event=>event.step===2&&event.phase==='dispatched'));
  assert.equal(summary.outcome,'interrupted');
  assert.equal(summary.verified,['lost','unverified','cancelled','timeout'].includes(mode)?0:1);
  if(state.timeout)assert.match(response.body,/tool_timed_out/);
  if(state.cancelled)assert.match(response.body,/tool_cancelled/);
  if(mode==='revoked'||mode==='regranted')first.grants.remove('a','theme.change');
  if(mode==='regranted')first.grants.allow('a','theme.change');
  if(mode==='modified')first.repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:2,
    value:{behavior4:true,toggle0:false,background:'另一个背景'}});
  await first.close();
  state.stopBeforeCalendar=state.lost=state.cancelled=state.timeout=false;
  if(mode==='next day')t.mock.timers.tick(86400000);
  const second=state.open(),resumed=await second.post(create);
  assert.equal(state.packets.length,2);
  assert.match(JSON.stringify(state.packets[1].messages),/Earlier actions in this turn/);
  assert.doesNotMatch(JSON.stringify(state.packets[1].messages),/steps:[a-z]+\/[a-f0-9]{64}/);
  const allowed=mode==='saved'||mode==='saved with log';
  assert.deepEqual(state.writes,allowed?[theme,create]:[theme],resumed.body.slice(-450));
  assert.equal(second.repo.life.read('a','calendar').collections.calendar.length,allowed?1:0);
  assert.doesNotMatch(JSON.stringify(second.repo.db.prepare("SELECT id FROM operations WHERE id LIKE 'role:%'").all()),/约定|浅紫色|lilac/);
});

for(const name of ['couple_question','keep_message'])test('a couple revision belongs to the question, never a separate keepsake · '+name,async t=>{
  const state=fixture(t),{repo}=state.open();
  repo.db.exec("UPDATE imports SET social_summary='{}'");
  const save=(expectedRevision,value)=>repo.social.saveRecord(randomUUID(),{
    domain:'couple',id:'a',role:'a',expectedRevision,value:{acceptedAt:1,...value}});
  save(0,{});
  const work=chatTasks(repo,'a',state.turnId,'UTC',[{name:'get_garden_status'},{name}]);
  work.dispatch({toolName:name,arguments:{}});
  save(1,{invitation:{sourceTurn:state.turnId,kind:'answer',question:'原文'}});
  const settle=()=>work.receipt(name,{status:'ok'});
  if(name==='couple_question'){
    settle();
    work.verify();
  }else assert.throws(()=>{settle();work.verify();},{code:'app_tool_permission_denied'});
});

for(const action of ['list','previous'])test('one listening turn · next then '+action,async t=>{
  const state=fixture(t,{message:'一起听，切到下一首歌，再看看播放列表。',grant:'music.control',pack:'music',
    args:[{action:'next'},{action}],personal:{music:['manage']}});
  const page=state.open(),res=await page.post(music,music);
  assert.deepEqual(state.actions,action==='list'?['next','list']:['next'],res.body.slice(-300));
  assert.deepEqual(state.targets,[]);
  assert.match(res.body,action==='list'?/event: done/:/event: error/);
});

test('one track returns unavailable, and a reopened turn can still list without a second playback action',async t=>{
  const state=fixture(t,{message:'共听下一首，再看播放列表。',grant:'music.control',pack:'music',tracks:[{title:'原文'}],
    args:[{action:'next'},{action:'list'},{action:'list'},{action:'previous'}],personal:{music:['manage']}});
  const first=state.open();
  assert.match((await first.post(music,music)).body,/event: done/);
  const list={status:'ok',queue:[{index:0,title:'原文'}],playlist:[]};
  assert.deepEqual(state.playback,[{status:'unavailable'},list]);
  await first.close();
  const second=state.open();
  assert.match((await second.post(music)).body,/event: done/);
  assert.deepEqual(state.playback,[{status:'unavailable'},list,list]);
  assert.match((await second.post(music)).body,/event: error/);
  assert.deepEqual(state.actions,['next','list','list']);
});

test('calendar commit can continue to a missing schedule, but reopening the same source never repeats the write',async t=>{
  const state=fixture(t),page=state.open();
  const result=await page.post(create,generate);
  assert.deepEqual(state.writes,[create,generate],result.body.slice(-450));
  assert.equal(page.repo.accountDailyState('a','schedule',day),'saved');
  assert.match(result.body,/event: done/);
  await page.close();
  await state.open().post(create,generate);
  assert.deepEqual(state.writes,[create,generate]);
});
test('a lost write receipt prevents automatic replay from a second page, including restart',async t=>{
  const state=fixture(t),first=state.open();
  state.lost=true;
  await first.post(create);
  assert.deepEqual(state.writes,[create]);
  await first.close();
  state.lost=false;
  await state.open().post(create);
  assert.deepEqual(state.writes,[create]);
});
test('after a real calendar commit, restart leaves only the pending schedule eligible',async t=>{
  const state=fixture(t),first=state.open();
  state.interrupt=true;
  const result=await first.post(create,generate);
  assert.match(result.body,/event: error/);
  assert.deepEqual(state.writes,[create]);
  assert.equal(first.repo.life.read('a','calendar').collections.calendar.length,1);
  assert.equal(first.repo.accountDailyState('a','schedule',day),'missing');
  await first.close();
  state.interrupt=false;
  state.packets=[];
  const second=state.open();
  const resumed=await second.post(generate);
  assert.match(resumed.body,/event: done/);
  assert.deepEqual(state.writes,[create,generate]);
  assert.equal(second.repo.life.read('a','calendar').collections.calendar.length,1);
  assert.equal(second.repo.accountDailyState('a','schedule',day),'saved');
  assert.ok(state.packets.every(packet=>!packet.tools?.some(t=>t.function.name===create)));
});
test('a calendar receipt without a business transaction cannot start the next step',async t=>{
  const state=fixture(t),first=state.open();
  state.forged=true;
  const result=await first.post(create,generate);
  assert.match(result.body,/event: error/);
  assert.deepEqual(state.writes,[create]);
  assert.equal(first.repo.accountDailyState('a','schedule',day),'missing');
});
for(const mode of ['new activity','new date','revoked'])test('chat drops a pending action on '+mode,async t=>{
  const state=fixture(t),first=state.open();
  first.saveSchedule();
  state.during=name=>{
    if(name!==create)return;
    if(mode==='revoked')first.grants.remove('a','calendar.read');
    else t.mock.timers.tick(mode==='new date'?86400000:1000);
  };
  const result=await first.post(create);
  assert.equal(state.targets.length,0);
  assert.deepEqual(state.writes,[]);
  assert.match(result.body,/event: error/);
});

for(const mode of ['like','publish','follow','two targets','wrong target','wrong action','browse','changed text'])
test('forum recovery binds the verified receipt to the selected action and target · '+mode,async t=>{
  const state=fixture(t),first=state.open(),name='use_x_forum';
  const open=page=>workflowProgress(chatTasks(page.repo,'a',state.turnId,'UTC',[{name}]),true);
  const work=open(first);
  const like={action:'like',postId:'synthetic-target',enabled:true};
  const args=mode==='publish'||mode==='changed text'?{action:'publish',text:'Synthetic message'}:
    mode==='follow'?{action:'follow',authorId:'synthetic-author',enabled:true}:mode==='browse'?{action:'browse'}:like;
  work.dispatch({toolName:name,arguments:args});
  if(mode==='two targets')work.dispatch({toolName:name,arguments:{...like,postId:'second-target'}});
  const resultArgs=mode==='wrong target'?{...like,postId:'second-target'}:mode==='wrong action'?{...like,action:'repost'}:
    mode==='changed text'?{...args,text:'Replacement'}:args;
  work.receipt({name,arguments:resultArgs},{status:'ok',...mode==='browse'&&{posts:[]}});
  await first.close();
  const next=state.open(),recovery=open(next).recovery;
  if(mode==='browse')assert.equal(recovery,undefined);
  else{
    const verified=['like','publish','follow','two targets'].includes(mode);
    assert.equal(recovery.verified,Number(verified));
    assert.equal(recovery.complete,verified&&mode!=='two targets');
    assert.equal(recovery.uncertain,!verified||mode==='two targets');
    assert.doesNotMatch(JSON.stringify([...next.repo.turnEffects('a',state.turnId).sent()]),/synthetic-target|synthetic-author|Synthetic message/);
  }
});

test('a restarted chat keeps gift, note and music reservations without blocking reads, other roles or other turns',async t=>{
  const state=fixture(t),first=state.open();
  const names=['give_user_simulated_money','place_shopping_order','edit_signed_note','append_shared_note',
    'manage_shared_music','use_x_forum'].map(name=>({name}));
  const work=(page,role='a',turn=state.turnId)=>chatTasks(page.repo,role,turn,'UTC',names);
  const one=work(first),two=work(first);
  const send=(turn,toolName,args={})=>turn.dispatch({toolName,arguments:args});
  send(one,'give_user_simulated_money',{cents:200});
  assert.throws(()=>send(two,'place_shopping_order'),{code:'tool_write_limit'});
  send(one,'edit_signed_note',{text:'Private synthetic note'});
  send(one,'manage_shared_music',{action:'next'});
  send(one,'use_x_forum',{action:'like',postId:'synthetic-target',enabled:true});
  await first.close();
  const next=state.open(),after=work(next);
  assert.equal(after.available('give_user_simulated_money'),false);
  assert.equal(after.available('append_shared_note'),false);
  assert.equal(after.available('manage_shared_music'),true);
  send(after,'manage_shared_music',{action:'list'});
  assert.throws(()=>send(after,'manage_shared_music',{action:'previous'}));
  send(after,'use_x_forum',{action:'thread',postId:'synthetic-target'});
  send(after,'use_x_forum',{action:'like',postId:'second-target',enabled:true});
  assert.throws(()=>send(after,'use_x_forum',{action:'like',postId:'synthetic-target',enabled:true}));
  assert.ok(work(next,'b').available('give_user_simulated_money'));
  assert.ok(work(next,'a',randomUUID()).available('give_user_simulated_money'));
  assert.doesNotMatch(JSON.stringify(next.repo.db.prepare('SELECT * FROM operations').all()),/Private synthetic note|synthetic-target/);
});
