import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';

const event={date:'2032-03-29',time:'09:00',title:'约定 · 原文',repeat:'never',note:''};
const initial={species:'lemon',health:70,care:1,slot:1,done:''};
function fixture(t){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const grants=repo.appGrants(true);
  repo.db.prepare("INSERT INTO imports(digest,summary,apps_summary,life_summary,social_summary) VALUES('mock','{}','{}','{}','{}')").run();
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  for(const role of ['a','b'])repo.save('char',role,0,{name:role},randomUUID(),randomUUID());
  for(const permission of ['calendar.read','garden.read'])grants.allow('a',permission);
  const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
  const owner={id:'test',expiresAt:Date.now()+60000};
  const {reference}=policy.resume(owner,randomUUID(),'a');
  const bridge=new BrowserToolBridge(policy);
  const {connectionId}=bridge.register(owner,reference);
  const turnId=randomUUID(),attemptId=randomUUID();
  const send=async(name,args,value,commit)=>{
    const active=bridge.begin(owner,connectionId,{turnId,attemptId},new AbortController().signal,async(type,operation)=>{
      assert.equal(type,'tool_request');
      commit?.();
      await bridge.accept(owner,{...operation,result:{status:'success',value}});
      assert.throws(()=>bridge.accept(owner,{...operation,result:{status:'success',value}}),{code:'tool_result_invalid'});
    });
    try{return await active.resolve([{name,arguments:args,callId:'test'}]);}
    finally{active.close();}
  };
  const eventId=randomUUID();
  const saveEvent=(role,payload=event)=>repo.life.fromPage(randomUUID(),[
    {domain:'calendar',action:'save',role,id:eventId,expectedRevision:0,payload}]);
  const calendar=commit=>send('create_calendar_event',{title:event.title,date:event.date,time:event.time,utcOffsetMinutes:0},
    {status:'ok',eventId},commit);
  const garden=(garden,expectedRevision=1)=>repo.social.saveRecord(randomUUID(),{
    domain:'couple',role:'a',id:'a',expectedRevision,value:{acceptedAt:1,garden}});
  return {saveEvent,calendar,send,garden,turnId};
}

for(const [task,before,after] of [
  ['plant_lemon',{}, {active:{...initial,care:0}}],
  ['prune',{active:initial},{active:{...initial,careSlots:{prune:1}}}],
  ['harvest',{active:{...initial,care:8}},{journal:{lemon:{count:1}}}]
])test('committed garden action · '+task,async t=>{
  const {send,garden,turnId}=fixture(t);
  garden(before,0);
  const result=await send('manage_shared_garden',{task},{status:'ok',task},
    ()=>garden({...after,agentTurns:[turnId],lastAgentTurn:turnId}));
  assert.deepEqual(result,[{callId:'test',value:{status:'ok',task}}]);
});

for(const mode of ['absent','different role','different event','prior event','saved'])test('calendar receipt · '+mode,async t=>{
  const {calendar,saveEvent}=fixture(t);
  if(mode==='prior event')saveEvent('a');
  const result=calendar(()=>{
    if(mode==='different role')saveEvent('b');
    if(mode==='different event')saveEvent('a',{...event,title:'other'});
    if(mode==='saved')saveEvent('a');
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});
for(const task of ['water','leave_note'])for(const mode of ['absent','different turn','different effect','saved'])
  test(task+' receipt · '+mode,async t=>{
    const {send,garden,turnId}=fixture(t);
    garden({active:initial},0);
    const actor=mode==='different turn'?randomUUID():turnId;
    const message='保留原文🌿',care=task==='water';
    const result=send(care?'tend_shared_plant':'manage_shared_garden',{task,message},
      {status:'ok',task,...(care&&{health:75,care:2})},()=>{
        if(mode==='absent')return;
        const active={...initial,note:{task:care?task:'note',at:1,text:mode==='different effect'?'other':message}};
        if(care)Object.assign(active,{health:75,care:2,done:'char',careSlots:{water:1}});
        garden({active,agentTurns:[actor],lastAgentTurn:actor});
      });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });
