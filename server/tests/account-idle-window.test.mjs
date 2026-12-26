import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {scheduledIdle} from '../dist/core/account-jobs.js';

test('an open page skips earlier idle checks but can reach the next live slot',async()=>{
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const start=html.indexOf('async function checkAccountContact(');
  const end=html.indexOf('\n}',start);
  assert.ok(start>0&&end>start);
  const first=Date.UTC(2030,1,1),minute=60000,since=first+2*minute;
  const sent=[];
  let now=since;
  const contact=vm.runInNewContext('('+html.slice(start,end+2)+')',{
    accountMode:true,checkingContact:false,contactAgain:undefined,contactJobRole:undefined,
    window:{snowAccount:{openedAt:since,signal:new AbortController().signal},addEventListener(){},removeEventListener(){}},
    navigator:{onLine:true},document:{hidden:true},AbortSignal,AbortController,Date:{now:()=>now},
    state:{settings:{toggle0:true,interval:1},roles:[{id:'a',permissions:[true]}],
      messages:[{role:'a',author:'user',text:'Meet on Friday',createdAt:first}]},
    chatJobs:new Map(),barPending:new Map(),habitWakeJob:undefined,pendingHabitWakeup(){},
    appToolBinding:null,saveVersion:1,modelClient:()=>({}),coreModelRequest:(path,{body})=>{sent.push([path,now,body.openedAt]);return {}}
  });
  for(const offset of [0,1,minute-1,minute,4*minute+100]){
    now=since+offset;
    const before=sent.length;
    const tasks=scheduledIdle(first+minute,minute,now)>since?[{kind:'idle',role:'a'}]:[];
    await contact({scheduled:true,since,tasks});
    assert.equal(sent.length-before,Number(scheduledIdle(first+minute,minute,now)>since));
  }
  assert.deepEqual(sent,[['/account-wake',since+minute,since],['/account-wake',since+4*minute+100,since]]);
  await contact({scheduled:true,since,tasks:[{kind:'idle',role:'other'}]});
  assert.equal(sent.length,2,'an unrelated due role must not start an idle check');
});
