import {appFactory} from './app-source.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {selectPrivateTools} from '../dist/core/tool-selection.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {chatTasks} from '../dist/core/role-state.js';

const {changedChatApps}=appFactory('chat-jobs',{window:new EventTarget()})({});
async function observe(...args){
  const observed=await changedChatApps(...args);
  return {...observed,changes:Array.from(observed.changes)};
}

// Drive an actual private turn. Change the binding during the save to model switching roles.
async function finish(observed,reference,binding,save,window,attemptId){
  const char={id:'a'},message={role:'a',turnId:randomUUID(),author:'user',text:'Hello'};
  const state={roles:[char],messages:[message],settings:{behavior4:true}};
  const {dailyChange}=appFactory('daily-work')({});
  const chatResults=new Map(),toolBindingApi={appToolBinding:reference};
  const noop=()=>{};
  const services={
    mergeChatInsights:appFactory('task-recovery')({}).mergeChatInsights,
    legacyStore:{},state,route:{page:'home'},pending:new Set(),chatJobs:new Map(),chatResults,
    messages:()=>state.messages,eligibleChatContext:()=>true,accountMode:true,dailyChange,toolBindingApi,
    hasForegroundTools:()=>false,avatarChangeEnabled:()=>false,chatReplyLanguages:new Map(),memoryPreview:{},
    readAppFeatureCapabilities:()=>({localActions:true}),restoreAppToolBinding:noop,
    appToolHandlers:()=>new Map([['leave_reading_bubble',noop]]),removeDeclinedSpending:noop,
    modelClient:()=>({privateChatWithTools:async body=>({turnId:body.turnId,attemptId:body.attemptId,reply:{bubbles:['Hi']}})}),
    changedChatApps:()=>observed,uuid:()=>attemptId,worldbookContext:noop,chatPersona:noop,
    userAvatarForModel:noop,authorizedPhonePreview:noop,prepareCharacterWeather:noop,prepareMusicShare:noop,
    sharedPlaybackContext:noop,archiveModelOutput:noop,applyChatQuotes:noop,attachListeningChoice:noop,
    attachToysInvitation:noop,showIncomingMessage:noop,presentChatReplies:noop,turnStatus:noop,render:noop,
    rememberChatFailure:noop,textRequestFailure:error=>error.message,voiceAddressText:zh=>zh,
    save(){toolBindingApi.appToolBinding=binding;return save();}
  };
  const {replyToPrivateMessage}=appFactory('private-reply',{window,AbortController})({
    ...services,replyContext:appFactory('reply-context')(services),stageReply:appFactory('reply-draft',{window})(services)
  });
  await replyToPrivateMessage(message);
  const result=chatResults.get('a');
  if(result.error){
    assert.deepEqual(state.messages,[message]);
    throw Error(result.error);
  }
  assert.equal(state.messages.length,2);
  return dailyChange(char).sources.has(state.messages[1]);
}

test('the account page consumes a change only after the matching reply commits',async()=>{
  const reference={roleRef:'a'},signal=new AbortController().signal;
  const check=reading=>observe(reference,new Map([['leave_reading_bubble',true]]),reading,signal);
  (await check('page 1')).commit();
  const next=await check('page 2');
  assert.deepEqual(next.changes,['reading']);
  const confirmed=[],browser={snowAccount:{confirmTurn:id=>confirmed.push(id)}};
  const other=randomUUID(),matching=randomUUID();
  await assert.rejects(finish(next,reference,reference,()=>false,browser,randomUUID()),/回复未落盘/);
  assert.deepEqual(confirmed,[]);
  await finish(next,reference,{},()=>true,browser,other);
  assert.deepEqual(confirmed,[other]);
  assert.deepEqual((await check('page 2')).changes,['reading']);
  const save=Promise.withResolvers(),started=Promise.withResolvers();
  const pending=finish(next,reference,reference,()=>{started.resolve();return save.promise;},browser,matching);
  await Promise.race([started.promise,pending.then(()=>assert.fail('The reply completed without saving'))]);
  assert.deepEqual((await check('page 2')).changes,['reading']);
  assert.deepEqual(confirmed,[other]);
  save.resolve(true);
  assert.equal(await pending,true);
  assert.deepEqual(confirmed,[other,matching]);
  assert.deepEqual((await check('page 2')).changes,[]);
});

test('one change per granted app and turn, with no reading event without a position',()=>{
  const granted=[{name:'get_upcoming_events'},{name:'leave_reading_bubble'}];
  const input={current:{text:'Hi'},history:[]};
  const {changes}=selectPrivateTools(granted,input,{changedApps:['calendar','calendar','garden','reading']});
  assert.deepEqual(changes,['calendar']);
});

test('only the live read catalog can expose new app names and privacy refusals win',()=>{
  const granted=['get_character_schedule','read_character_diary','read_visible_moments'].map(name=>({name}));
  const input={current:{text:'Hi'},history:[]};
  const options={changedApps:['activity','activity','diary','moments','shopping','takeout','notes']};
  assert.deepEqual(selectPrivateTools(granted,input,options).changes,['activity','diary','moments']);
  options.changeGrants=[...granted,{name:'read_shopping_orders'},{name:'search_signed_notes'}];
  assert.deepEqual(selectPrivateTools(granted,input,options).changes,['activity','diary','moments','shopping']);
  input.current.text='不要查看任何应用';
  assert.deepEqual(selectPrivateTools(granted,input,options).changes,[]);
});

test('committed app changes survive restart and failed turns, with isolated grants and matching replies',t=>{
  const root=mkdtempSync(join(tmpdir(),'role-events-'));
  const open=initialize=>new ProfileRepository(join(root,'data.sqlite'),undefined,
    {generation:'synthetic',path:join(root,'events.sqlite'),initialize});
  let repo=open(true);
  t.after(()=>{repo.close();rmSync(root,{recursive:true,force:true});});
  let grants=repo.appGrants(true);
  repo.transaction(()=>repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary,life_summary,social_summary) VALUES('mock','{}','{}','{}','{}','{}')"));
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  for(const role of ['a','b']){
    repo.save('char',role,0,{name:role},randomUUID(),randomUUID());
    grants.allow(role,'calendar.read');
  }
  const tools=['get_upcoming_events','get_garden_status','read_character_diary','get_character_schedule'].map(name=>({name}));
  const turns=new Map();
  const changes=(role='a')=>chatTasks(repo,role,turns.get(role)??'initial','UTC',tools).changes;
  const user=(role,turnId)=>{
    repo.conversations.saveMessages(role,randomUUID(),{action:'append',
      messages:[{id:turnId,profile:{role,author:'user',turnId,text:'你好'}}]});
    turns.set(role,turnId);
  };
  const reply=(role,turnId)=>{
    const work=chatTasks(repo,role,turnId,'UTC',tools),attemptId=randomUUID();
    work.observed(attemptId,work.changes);
    return repo.conversations.saveMessages(role,randomUUID(),{action:'append',source:{id:turnId,revision:1},
      messages:[{id:randomUUID(),profile:{role,author:'char',turnId,attemptId,text:'你好'}}]});
  };
  const save=(domain,id,payload)=>repo.life.fromPage(randomUUID(),[{role:'a',domain,id,expectedRevision:0,action:'save',payload}]);
  const day='2026-12-25';
  const event={title:'私密内容',date:day,time:'09:00'};
  save('calendar','old',event);
  assert.deepEqual(changes(),[]);
  user('a','first');reply('a','first');
  user('b','other');reply('b','other');
  save('calendar','new',event);
  save('calendar','another',event);
  save('diary','item',{day,text:'保留日记原文'});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:'a',role:'a',expectedRevision:0,
    value:{acceptedAt:1,garden:{active:{species:'lemon',health:70,care:1}}}});
  user('a','failed');
  user('b','checking');
  const head=repo.pageHead();
  assert.deepEqual(changes(),['calendar','diary','garden']);
  assert.deepEqual(changes('b'),[]);
  assert.deepEqual(repo.pageHead(),head);
  repo.close();repo=open(false);grants=repo.appGrants(true);
  assert.deepEqual(changes(),['calendar','diary','garden']);
  grants.remove('a','calendar.read');
  save('calendar','revoked',event);
  grants.allow('a','calendar.read');
  assert.deepEqual(changes(),['diary','garden']);
  user('a','pending');
  reply('a','failed');
  assert.deepEqual(changes(),['diary','garden']);
  save('calendar','during',event);
  assert.deepEqual(changes(),['diary','garden'],'a second page cannot announce an in-flight change twice');
  reply('a','pending');
  user('a','done');
  assert.deepEqual(changes(),['calendar']);
  reply('a','done');
  user('a','after');
  assert.deepEqual(changes(),[]);
  const stamp=()=>chatTasks(repo,'a','done','UTC',tools).stamp();
  repo.close();repo=open(false);grants=repo.appGrants(true);
  const before=stamp();
  const page=repo.pageHead();
  grants.remove('b','calendar.read');
  grants.remove('a','notes.read');
  assert.equal(stamp(),before,'unrelated or missing grants must not affect this role');
  assert.throws(()=>repo.transaction(()=>{grants.remove('a','calendar.read');throw Error('abort');}),/abort/);
  assert.equal(stamp(),before,'a rolled back withdrawal is not a committed change');
  grants.remove('a','calendar.read');
  grants.allow('a','calendar.read');
  assert.deepEqual(repo.pageHead(),page,'grant metadata is independent of the business page version');
  assert.equal(repo.db.prepare("SELECT count(*) n FROM operations WHERE id LIKE 'role-grants:%'").get().n,0);
  repo.close();repo=open(false);grants=repo.appGrants(true);
  assert.notEqual(stamp(),before,'a revoke and re-grant must survive a service restart');
  const active=stamp();
  grants.remove();
  for(const scope of ['calendar.read','character.schedule.read','garden.read'])grants.allow('a',scope);
  repo.close();repo=open(false);grants=repo.appGrants(true);
  assert.notEqual(stamp(),active,'account-wide revocation must invalidate the previous grant version');
});

test('the event index selects only owned and explicitly shared records',async()=>{
  const {RoleChanges}=await import('../dist/business/role-changes.js');
  const changes=new RoleChanges();
  const observe=(id,entity,row,prior=null)=>changes.observe([{entity,prior:prior&&JSON.stringify(prior),after:JSON.stringify(row)}],id);
  const message=(author,attempt)=>['id','a','char',1,0,1,0,null,null,author,'turn',attempt,null,null,'{}'];
  observe(1,'messages',message('user',null));
  observe(2,'messages',message('char','reply'));
  const app=(value,domain)=>['id','a','char',0,1,0,JSON.stringify(value),domain];
  const grants=new Set(['shopping.order','takeout.order','music.control','book.annotate','notes.read','moments.publish','garden.read']);
  observe(3,'orders',app({roleId:'a',recipientId:'user'},'shopping'));
  observe(4,'orders',app({roleId:'b',payment:'proxy'},'takeout'));
  observe(5,'notes',app({authorRole:'b',source:'chat'}));
  observe(6,'reading_states',['book','v','b','char','{}']);
  observe(7,'app_records',['a','a','char',0,1,0,null,'{"acceptedAt":1,"invitation":{}}','couple']);
  assert.deepEqual(changes.read('a',grants),[]);
  observe(8,'orders',app({roleId:'a',recipientId:'char:a'},'shopping'));
  observe(9,'orders',app({roleId:'a',payment:'proxy'},'takeout'));
  observe(10,'notes',app({authorRole:'a',source:'chat'}));
  observe(11,'reading_states',['book','v','a','char','{}']);
  observe(12,'shared_playlists',['shared:a','a','char',0,1,0,'{}']);
  observe(13,'moments',['post','a','char',0,1,0,null,'{}']);
  assert.deepEqual(changes.read('a',grants),['shopping','takeout','notes','reading','music','moments']);
  assert.deepEqual(changes.read('a',new Set(['music.control'])),['music']);
  observe(14,'imports',['mock']);
  assert.deepEqual(changes.read('a',grants),[]);
});

test('recovery images with nested JSON values remain readable',async()=>{
  const {RoleChanges}=await import('../dist/business/role-changes.js');
  const changes=new RoleChanges();
  const message=(author,attempt)=>['id','a','char',1,0,1,0,null,null,author,'turn',attempt,null,null,{}];
  for(const [index,row] of [message('user',null),message('char','reply')].entries())
    changes.observe([{entity:'messages',prior:null,after:JSON.stringify(row)}],index+1);
  const couple=care=>JSON.stringify(['a','a','char',0,1,0,null,{acceptedAt:1,garden:{care}},'couple']);
  changes.observe([{entity:'app_records',prior:couple(0),after:couple(1)}],3);
  assert.deepEqual(changes.read('a',new Set(['garden.read'])),['garden']);
});

function inFlight(t){
  const root=mkdtempSync(join(tmpdir(),'role-cursor-'));
  const open=initialize=>new ProfileRepository(join(root,'db.sqlite'),undefined,
    {generation:'cursor',path:join(root,'history.sqlite'),initialize});
  let repo=open(true);
  t.after(()=>{repo.close();rmSync(root,{recursive:true,force:true});});
  const role='a',tools=['get_upcoming_events','read_character_diary'].map(name=>({name}));
  const grants=repo.appGrants(true);
  repo.transaction(()=>repo.db.exec("INSERT INTO imports(digest,summary,conversation_summary,apps_summary,life_summary) VALUES('mock','{}','{}','{}','{}')"));
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  repo.save('char',role,0,{name:role},randomUUID(),randomUUID());
  grants.allow(role,'calendar.read');
  const send=turnId=>repo.conversations.saveMessages(role,randomUUID(),{action:'append',
    messages:[{id:turnId,profile:{role,author:'user',turnId,text:'你好'}}]});
  const reply=(turnId,attemptId)=>repo.conversations.saveMessages(role,randomUUID(),{action:'append',source:{id:turnId,revision:1},
    messages:[{id:randomUUID(),profile:{role,author:'char',turnId,attemptId,text:'你好'}}]});
  const event=domain=>repo.life.fromPage(randomUUID(),[{role,domain,id:randomUUID(),expectedRevision:0,action:'save',
    payload:domain==='calendar'?{date:'2026-12-24',time:'09:00',title:'私密日历'}:{day:'2026-12-24',text:'私密日记'}}]);
  send('initial');reply('initial','first');
  event('calendar');event('diary');send('a');
  return {send,reply,event,grants,work:(turn,catalog=tools)=>chatTasks(repo,role,turn,'UTC',catalog),
    head:()=>repo.pageHead(),sequence:()=>repo.watermark().sequence,
    restart(){repo.close();repo=open(false);repo.appGrants(true);}};
}

test('a second tab cannot consume changes it never saw or expose them to an older source',t=>{
  const f=inFlight(t),a=f.work('a');
  assert.deepEqual(a.changes,['calendar','diary']);
  a.observed('late',a.changes);
  f.send('b');
  assert.deepEqual(f.work('a').changes,[]);
  const before=f.sequence();
  a.observed('superseded',a.changes);
  assert.equal(f.sequence(),before);
  f.reply('b','no-tools');
  f.reply('a','late');
  f.restart();
  f.send('c');
  assert.deepEqual(f.work('c').changes,['calendar','diary']);
});

test('only the saved attempt consumes its selected app names, including after restart',t=>{
  const f=inFlight(t),a=f.work('a'),head=f.head(),before=f.sequence();
  a.observed('empty',[]);
  a.observed('unseen',['music']);
  assert.equal(f.sequence(),before);
  a.observed('failed',['diary']);
  a.observed('delivered',['calendar','calendar']);
  a.observed('delivered',['calendar']);
  assert.equal(f.sequence(),before+2);
  assert.doesNotMatch(JSON.stringify([...a.ledger.sent()]),/failed|delivered|私密/);
  assert.deepEqual(f.head(),head);
  f.restart();
  assert.deepEqual(f.work('a').changes,['calendar','diary']);
  f.reply('a','delivered');
  f.restart();
  f.send('b');
  assert.deepEqual(f.work('b').changes,['diary']);
});

test('a reply without an observation cannot clear an earlier turn’s events',t=>{
  const f=inFlight(t);
  f.send('b');
  f.reply('b','no-tools');
  f.restart();
  f.send('c');
  assert.deepEqual(f.work('c').changes,['calendar','diary']);
});

test('the current page cannot acknowledge a grant missing from its bound tool catalog',t=>{
  const f=inFlight(t),before=f.sequence(),page=f.work('a',[{name:'get_upcoming_events'}]);
  assert.deepEqual(page.changes,['calendar']);
  page.observed('attempt',['diary']);
  assert.equal(f.sequence(),before);
  f.reply('a','attempt');
  f.send('b');
  assert.deepEqual(f.work('b').changes,['calendar','diary']);
});

test('revocation or a new app revision in flight cannot be acknowledged by an earlier observation',t=>{
  const f=inFlight(t),a=f.work('a');
  f.grants.remove('a','character.schedule.read');
  const before=f.sequence();
  a.observed('delivery',['diary']);
  assert.equal(f.sequence(),before);
  a.observed('delivery',['calendar']);
  f.event('calendar');
  f.reply('a','delivery');
  f.restart();
  f.send('b');
  assert.deepEqual(f.work('b').changes,['calendar']);
});
