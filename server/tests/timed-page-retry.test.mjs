import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const page=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const fragment=(from,to)=>page.slice(page.indexOf(from),page.indexOf(to,page.indexOf(from)));
const code=fragment('let desktopPlanBusy','async function createDesktopNote(')+
  fragment('function togetherInvitation(','function togetherInvitationHTML(');
for(const scene of ['desktop','invite'])for(const error of ['timed_event_busy','request_cancelled','provider_timeout']){
  test(scene+' retries only a known pre-dispatch refusal after '+error,async()=>{
    const now=new Date(2026,5,1,18).getTime(),char={id:'a'},space={acceptedAt:now};
    const state={roles:[char],couples:{a:space},togetherRoleId:'a'};
    let saved,attempts=0;
    const ctx={Date,AbortSignal,state,navigator:{},systemEnglish:new Map(),name:()=>char.id,
      localDay:()=>'2026-06-01',page:'home',view:{querySelector:()=>null},desktopChar:()=>char,
      recentCharText:()=>[],characterPersona:()=>({}),textResponseLanguage:()=>({}),
      legacyStore:{readState:()=>saved},save:async()=>{saved=structuredClone(state);return true;},
      coreModelRequest:async()=>({activeId:'fixture'}),textRequestFailure:e=>e.message,
      requestGlobalText:async()=>{
        if(!attempts++)throw Error(error);
        return scene==='desktop'?'{"text":"Hello","publishAt":"18:00"}':'An invitation';
      }};
    runInNewContext(code,ctx);
    const tick=scene==='desktop'?ctx.refreshPlannedDesktopNote:ctx.refreshDailyInvitation;
    await tick(now);
    await tick(now+1000);
    assert.equal(attempts,1);
    await tick(now+60001);
    await tick(now+120002);
    const retry=error==='timed_event_busy';
    assert.equal(attempts,retry?2:1);
    assert.equal(scene==='desktop'?saved.desktopNotes?.length:!!saved.couples.a.invitation.question,
      scene==='desktop'?(retry?1:undefined):retry);
  });
}
