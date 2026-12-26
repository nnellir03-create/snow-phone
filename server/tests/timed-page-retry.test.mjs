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
  const {pageEvents}=pageTimers(ctx,{...ctx,invitationsApi,desktopNotesApi,accountWork:()=>()=>{},
    habitsApi:{habitDisplayDay:ctx.localDay()}});
  return {ctx,space,char,async advance(ms){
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
