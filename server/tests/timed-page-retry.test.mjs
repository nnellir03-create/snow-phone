import assert from 'node:assert/strict';
import {phoneFactory,pageTimers} from './schedule-fixture.mjs';
import test from 'node:test';

function openEveningPage(){
  const openedAt=new Date(2026,5,1,18).getTime(),char={id:'a'},space={acceptedAt:openedAt};
  const state={roles:[char],couples:{a:space},togetherRoleId:'a',messages:[]};
  let now=openedAt,saved;
  class PageDate extends Date{
    constructor(...args){super(...(args.length?args:[now]));}
    static now(){return now;}
  }
  const ctx={state,accountMode:false,openedAt,openingDate:new Date(openedAt),Date:PageDate,
    AbortSignal,navigator:{},systemEnglish:new Map(),name:()=>char.id,localDay:()=>'2026-06-01',
    route:{page:'home'},desktopUi:{},view:{querySelector:()=>null},desktopChar:()=>char,gardenText:text=>text,
    recentCharText:()=>[],characterPersona:()=>({}),textResponseLanguage:()=>({}),
    legacyStore:{readState:()=>saved},save:async()=>{saved=structuredClone(state);return true;},
    coreModelRequest:async()=>({activeId:'fixture'}),textRequestFailure:e=>e.message,
    dailyDates(){},completeDeliveries(){},refreshGarden(){},flushHabitWakeup(){}};
  const deps={...ctx,save:()=>ctx.save(),requestGlobalText:(...args)=>ctx.requestGlobalText(...args)};
  const invitationsApi=phoneFactory('invitations',ctx)(deps);
  const desktopNotesApi=phoneFactory('desktop-notes',ctx)(deps);
  Object.assign(ctx,{refreshDailyInvitation:invitationsApi.refreshDailyInvitation,
    togetherInvitationHTML:invitationsApi.togetherInvitationHTML,
    refreshPlannedDesktopNote:desktopNotesApi.refreshPlannedDesktopNote});
  const {pageEvents,opening}=pageTimers(ctx,{...ctx,invitationsApi,desktopNotesApi,accountWork:()=>()=>{},
    habitsApi:{habitDisplayDay:ctx.localDay()}});
  return {ctx,space,char,opening,async advance(ms){
    now+=ms;
    pageEvents();
    await new Promise(resolve=>setImmediate(resolve));
  }};
}

test('viewing invitations preserves yesterday’s original through an unrelated save',async()=>{
  const {ctx,space,char}=openEveningPage();
  const original={day:'2026-05-31',kind:'answer',question:'  昨天\nOriginal  ',answer:'未改动',done:true};
  space.invitation=structuredClone(original);
  assert.match(ctx.togetherInvitationHTML(space,char),/data-action="requestInvitation"/);
  ctx.state.settings={font:14};
  await ctx.save();
  assert.deepEqual(ctx.legacyStore.readState().couples.a.invitation,original);
});

test('the current invitation keeps its identity across reservation, refusal and completion',async()=>{
  for(const confirmed of [false,true]){
    const {ctx,space}=openEveningPage();
    const selected=space.invitation={day:'2026-06-01',kind:'answer',options:[],generationAttempted:false};
    ctx.save=async()=>confirmed;
    ctx.requestGlobalText=async()=> 'A new question';
    await ctx.refreshDailyInvitation();
    assert.equal(space.invitation,selected);
    assert.equal(selected.generationAttempted,confirmed);
    assert.equal(selected.question,confirmed?'A new question':undefined);
    assert.equal(selected.generationError,undefined);
  }
});

test('a rejected invitation reservation leaves the previous invitation intact',async()=>{
  const {ctx,space}=openEveningPage();
  const original=space.invitation={day:'2026-05-31',question:'Keep this'};
  ctx.save=async()=>false;
  await ctx.refreshDailyInvitation();
  assert.equal(space.invitation,original);
});

for(const scene of ['desktop','invite']){
  test(scene+' manual evening request retries a pre-dispatch refusal through the page timer once',async()=>{
    const {ctx,advance}=openEveningPage();
    let attempts=0;
    ctx.requestGlobalText=async()=>{
      if(!attempts++)throw Error('timed_event_busy');
      return scene==='desktop'?'{"text":"Hello","publishAt":"18:00"}':'An invitation';
    };
    const run=scene==='desktop'?ctx.refreshPlannedDesktopNote:ctx.refreshDailyInvitation;
    await run(ctx.openedAt);
    await advance(59000);
    assert.equal(attempts,1);
    await advance(1000);
    await advance(60000);
    assert.equal(attempts,2);
    const saved=ctx.legacyStore.readState();
    if(scene==='desktop')assert.equal(saved.desktopNotes[0].text,'Hello');
    else assert.equal(saved.couples.a.invitation.question,'An invitation');
  });
}

test('a busy invitation does not authorize a different partner or survive a reload',async()=>{
  const {ctx,advance}=openEveningPage();
  let attempts=0;
  ctx.requestGlobalText=async()=>{attempts++;throw Error('timed_event_busy');};
  await ctx.refreshDailyInvitation();
  assert.equal(attempts,1);
  ctx.state.roles.push({id:'b'});
  ctx.state.couples.b={acceptedAt:ctx.openedAt};
  ctx.state.togetherRoleId='b';
  await advance(60000);
  assert.equal(attempts,1);
  assert.equal(ctx.state.couples.b.invitation,undefined);
  const reopened=openEveningPage();
  Object.assign(reopened.ctx.state,ctx.legacyStore.readState());
  reopened.ctx.requestGlobalText=ctx.requestGlobalText;
  await reopened.advance(60000);
  assert.equal(attempts,1);
});

for(const scene of ['desktop','invite'])for(const error of ['timed_event_busy','request_cancelled','provider_timeout']){
  test(scene+' retries only a known pre-dispatch refusal after '+error,async()=>{
    const {ctx}=openEveningPage(),now=ctx.openedAt;
    let attempts=0;
    ctx.requestGlobalText=async()=>{
      if(!attempts++)throw Error(error);
      return scene==='desktop'?'{"text":"Hello","publishAt":"18:00"}':'An invitation';
    };
    const tick=scene==='desktop'?ctx.refreshPlannedDesktopNote:ctx.refreshDailyInvitation;
    await tick(now);
    await tick(now+1000);
    assert.equal(attempts,1);
    await tick(now+60001);
    await tick(now+120002);
    const retry=error==='timed_event_busy';
    assert.equal(attempts,retry?2:1);
    const saved=ctx.legacyStore.readState();
    assert.equal(scene==='desktop'?saved.desktopNotes?.length:!!saved.couples.a.invitation.question,
      scene==='desktop'?(retry?1:undefined):retry);
  });
}
test('a new daily invitation lets the character choose its request without rotating choices',async()=>{
  const {ctx,space}=openEveningPage();
  const packets=[];
  ctx.requestGlobalText=async(scene,input)=>{
    packets.push({scene,input});
    return JSON.stringify({kind:'photo',question:'Show me the clouds above your street?'});
  };
  await ctx.refreshDailyInvitation();
  assert.equal(packets.length,1);
  assert.equal(packets[0].input.app.choices,undefined);
  assert.equal(packets[0].input.app.correctChoice,undefined);
  assert.equal(space.invitation.kind,'photo');
  assert.equal(space.invitation.question,'Show me the clouds above your street?');
  assert.equal(space.invitation.options,undefined);
  assert.equal(space.invitation.correctIndex,undefined);
});

for(const mode of ['manual','denied','retry'])test('automatic account invitation page '+mode,async()=>{
  const {ctx,char,space}=openEveningPage();
  char.permissions={0:mode==='retry'};
  let calls=0;
  const invitationsApi=phoneFactory('invitations',ctx)({...ctx,accountMode:true,requestGlobalText:async()=>{
    calls++;
    if(mode==='retry')throw Error('timed_event_busy');
    return 'Hello?';
  }});
  const {pollAccount}=pageTimers(ctx,{...ctx,accountMode:true,invitationsApi,pageWrites:{bindBackgroundContacts(){}},
    refreshDailyInvitation:invitationsApi.refreshDailyInvitation,accountWork:(_,apply)=>apply});
  if(mode==='manual')await invitationsApi.refreshDailyInvitation();
  else pollAccount(ctx.openedAt,ctx.localDay(),[{role:'a',kind:'together-invite-generate'}],0,true);
  await new Promise(resolve=>setImmediate(resolve));
  if(mode==='retry'){
    char.permissions={0:false};
    await invitationsApi.refreshDailyInvitation(ctx.openedAt+61000,{automatic:true});
    assert.equal(space.invitation.generationAutomatic,true);
  }
  assert.equal(calls,mode==='denied'?0:1);
  if(mode==='denied')assert.equal(space.invitation,undefined);
  if(mode==='manual')assert.equal(space.invitation.question,'Hello?');
});

for(const phase of ['reserved','garden','relationship','replacement','sent'])
  test('revoked invitation reservation across account reload '+phase,async()=>{
    const {ctx,char,state=ctx.state}=openEveningPage();
    char.permissions={0:true};
    let calls=0,commits=0;
    const api=phoneFactory('invitations',ctx)({...ctx,accountMode:true,managedTasks:true,uuid:()=> 'first',
      async save(){
        if(phase!=='sent')char.permissions={0:false};
        const space=state.couples.a;
        if(phase==='garden')state.couples.a={...space,garden:{care:3}};
        if(phase==='relationship')state.couples.a={...space,acceptedAt:space.acceptedAt+1};
        if(phase==='replacement')space.invitation={...space.invitation,generationAttemptId:'new'};
        return ctx.save();
      },
      async commitAppToolFields(fields,guard){
        guard();commits++;Object.assign(state,fields);await ctx.save();
      },
      async requestGlobalText(){calls++;char.permissions={0:false};return 'Already sent';}});
    await api.refreshDailyInvitation(ctx.openedAt,{automatic:true});
    const saved=ctx.legacyStore.readState(),space=saved.couples.a;
    assert.equal(calls,phase==='sent'?1:0);
    if(['replacement','relationship','sent'].includes(phase)){
      assert.equal(commits,0);
      assert.equal(space.invitation.generationAttemptId,phase==='replacement'?'new':'first');
    }
    if(phase==='garden')assert.equal(space.garden.care,3);
    saved.roles[0].permissions={0:true};
    const reopened=phoneFactory('invitations',ctx)({...ctx,state:saved,accountMode:true,
      async requestGlobalText(){calls++;return 'Fresh question?';}});
    if(phase==='sent'){
      await reopened.refreshDailyInvitation(ctx.openedAt,{automatic:true});
      assert.equal(calls,1);
    }else if(phase==='reserved'||phase==='garden'){
      assert.doesNotMatch(reopened.togetherInvitationHTML(space,saved.roles[0]),/正在准备/);
      assert.doesNotMatch(reopened.togetherInvitationHTML(space,saved.roles[0]),/requestInvitation|17:00|together-block together-invite/);
      await reopened.refreshDailyInvitation(ctx.openedAt,{automatic:true});
      assert.equal(calls,1);
      assert.equal(space.invitation.question,'Fresh question?');
    }
  });

test('a late local opening leaves an archive without proactive permission untouched',async()=>{
  const {ctx,opening,space}=openEveningPage();
  await opening();
  assert.equal(space.invitation,undefined);
  assert.equal(ctx.legacyStore.readState(),undefined);
});

for(const phase of ['settings','busy'])test('local catch-up respects revoked contact during '+phase,async()=>{
  const {ctx,space,opening,char,advance}=openEveningPage();
  char.permissions={0:true};
  let calls=0;
  ctx.requestGlobalText=async()=>{calls++;throw Error('timed_event_busy');};
  const pending=opening();
  if(phase==='settings')char.permissions={0:false};
  await pending;
  char.permissions={0:false};
  await advance(60001);
  assert.equal(calls,phase==='busy'?1:0);
  if(phase==='settings')assert.equal(space.invitation,undefined);
  else assert.match(ctx.togetherInvitationHTML(space,char),/主动联系已关闭/);
});

test('a local invitation revoked while generating does not display a perpetual wait or repeat',async()=>{
  const {ctx,space,opening,char}=openEveningPage();
  char.permissions={0:true};
  let calls=0;
  ctx.requestGlobalText=async()=>{calls++;char.permissions={0:false};return 'Do not apply';};
  await opening();
  assert.equal(space.invitation.question,undefined);
  assert.match(ctx.togetherInvitationHTML(space,char),/主动联系已关闭/);
  char.permissions={0:true};
  await opening();
  assert.equal(calls,1);
  assert.doesNotMatch(ctx.togetherInvitationHTML(space,char),/正在准备/);
});

test('opening a local page after 17:00 catches up today’s invitation once',async()=>{
  const {ctx,space,opening,char}=openEveningPage();
  char.permissions={0:true};
  let calls=0;
  ctx.requestGlobalText=async()=>{calls++;return JSON.stringify({kind:'answer',question:'How was rehearsal?'})};
  assert.equal(typeof opening,'function');
  await opening();
  await opening();
  assert.equal(calls,1);
  assert.equal(space.invitation.question,'How was rehearsal?');
});

for(const phase of ['generate','reply'])for(const change of ['garden','partner','invitation','relationship']){
  test('a pending invitation '+phase+' rechecks its source after a '+change+' change',async()=>{
    const {ctx,space,char}=openEveningPage();
    const {state}=ctx;
    const pending=Promise.withResolvers(),started=Promise.withResolvers();
    let id=0;
    const api=phoneFactory('invitations',ctx)({...ctx,uuid:()=>String(++id),
      textPersona:value=>value,requestGlobalText:()=>{started.resolve();return pending.promise;},
      commitAppToolFields:async(fields,guard)=>{guard();Object.assign(state,fields);await ctx.save();}});
    const question='How was your walk?',answer='By the river.',reply='That sounds peaceful.';
    if(phase==='reply')space.invitation={day:ctx.localDay(),kind:'answer',question};
    const request=phase==='generate'?api.refreshDailyInvitation():api.finishTogetherInvitation(char,space.invitation,{text:answer});
    await started.promise;
    const garden={dream:{recent:[{note:'A new visit'}]}};
    state.couples={...state.couples,a:{...space,garden}};
    if(change==='partner')state.togetherRoleId='b';
    if(change==='invitation')state.couples.a.invitation={day:ctx.localDay(),kind:'answer',question:'A different question'};
    if(change==='relationship')state.couples.a.acceptedAt++;
    await ctx.save();
    const before=ctx.legacyStore.readState();
    pending.resolve(phase==='generate'?JSON.stringify({kind:'answer',question}):reply);
    await request;
    const saved=ctx.legacyStore.readState();
    if(change!=='garden'){
      assert.deepEqual(saved,before);
      assert.deepEqual(structuredClone(state),before);
      return;
    }
    assert.deepEqual(saved.couples.a.garden,garden);
    assert.equal(saved.couples.a.invitation.question,question);
    if(phase==='reply'){
      assert.equal(saved.couples.a.invitation.done,true);
      assert.deepEqual(saved.messages.map(m=>m.text),[answer,reply]);
    }
  });
}
