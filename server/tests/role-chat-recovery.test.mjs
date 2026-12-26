import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {chatTasks} from '../dist/core/role-state.js';
import {mock} from './sdk-provider.mjs';

const day='2032-03-28',instant=Date.parse(day+'T13:59:59Z');
const text='安排明天上午九点的日历约定，再看自己的日程。';
const hours=['00','05','08','11','14','17','20','23'];
const schedule={day,text:hours.map(hour=>hour+':00 原文 '+hour).join('\n')};
const event={title:'约定',date:'2032-03-29',time:'09:00',utcOffsetMinutes:0};
const create='create_calendar_event',generate='generate_character_schedule';
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now:instant});
  const root=mkdtempSync(join(tmpdir(),'role-chat-'));
  const models=new ConfigRepository(':memory:'),base='https://model.example/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'mock',model:'fixture',label:'test',protocol:'openai-compatible',parameters:{}},1),2);
  const turnId=randomUUID(),source={role:'a',id:randomUUID()},hosts=new Set();
  const state={writes:[],packets:[],targets:[],turnId};
  t.after(async()=>{
    for(const close of hosts)await close();
    models.close();
    rmSync(root,{recursive:true,force:true});
  });
  state.open=()=>{
    const repo=new ProfileRepository(join(root,'account.sqlite')),app=Fastify(),grants=repo.appGrants(true);
    if(!repo.get('char','a')){
      repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary,life_summary) VALUES('mock','{}','{}','{}','{}')");
      repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true,toggle0:false}});
      repo.save('char','a',0,{name:'a',permissions:{11:true}},randomUUID(),randomUUID());
      repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:source.id,
        profile:{role:'a',turnId,text,author:'user',createdAt:instant-1000}}]});
      grants.allow('a','calendar.read');
    }
    const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
    const owner={id:randomUUID(),expiresAt:Date.now()+2*86400000};
    const bridge=new BrowserToolBridge(policy),begin=bridge.begin.bind(bridge);
    const saveSchedule=()=>repo.life.fromPage(randomUUID(),[
      {domain:'schedule',role:'a',id:'a',expectedRevision:0,action:'save',payload:schedule}]);
    bridge.begin=(session,id,stamp,signal,emit)=>begin(session,id,stamp,signal,async(type,op)=>{
      await emit(type,op);
      if(type!=='tool_request')return;
      state.writes.push(op.toolName);
      if(state.lost)throw Error('lost receipt');
      let value;
      if(op.toolName===create){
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
    const transport=async(_,req)=>{
      if(req.beforeSend?.()===false)throw Error('cancelled');
      if(state.interrupt&&state.writes.length)throw Error('interrupted after first commit');
      const body=JSON.parse(req.body),names=body.tools?.map(t=>t.function.name)??[];
      state.packets.push(body);
      const name=state.targets[0];
      let step;
      if(name&&names.includes(name)){
        state.targets.shift();
        step={name,args:name===create?event:{day}};
      }else if(name&&names.includes('use_package')&&!state.requested){
        state.requested=true;
        step={name:'use_package',args:{packages:['calendar','activity']}};
      }
      state.during?.(step?.name);
      return new Response(mock('openai-compatible',body.stream,!!step,false,
        {...step,id:randomUUID(),text:'{"reply":"收到"}'}),{headers:{'content-type':body.stream?'text/event-stream':'application/json'}});
    };
    registerPrivateChat(app,{authorize:()=>owner.id,authorizedSession:()=>owner},models,transport,{},undefined,bridge,
      ...Array(18).fill(undefined),()=>true,undefined,repo.conversations,repo);
    const post=async(...targets)=>{
      state.targets=targets;
      state.requested=false;
      const {reference}=policy.resume(owner,randomUUID(),'a');
      const {connectionId}=bridge.register(owner,reference);
      return app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{turnId,attemptId:randomUUID(),stream:true,
        personal:{mcp:true,dailyZone:'UTC',calendar:true},toolConnectionId:connectionId,chatSource:source,context:{},
        input:{history:[],current:{id:turnId,text}}}});
    };
    const close=async()=>{await app.close();repo.close();hosts.delete(close);};
    hosts.add(close);
    return {repo,post,close,grants,saveSchedule};
  };
  return state;
}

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
