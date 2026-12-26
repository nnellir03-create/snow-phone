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
    window:{snowAccount:{signal:new AbortController().signal},addEventListener(){},removeEventListener(){}},
    navigator:{onLine:true},document:{hidden:true},AbortSignal,AbortController,Date:{now:()=>now},
    state:{settings:{toggle0:true,interval:1},roles:[{id:'a',permissions:[true]}],
      messages:[{role:'a',author:'user',text:'Meet on Friday',createdAt:first}]},
    chatJobs:new Map(),barPending:new Map(),habitWakeJob:undefined,pendingHabitWakeup(){},
    appToolBinding:null,saveVersion:1,modelClient:()=>({}),coreModelRequest:path=>{sent.push([path,now]);return {}}
  });
  for(const offset of [0,1,minute-1,minute,4*minute+100]){
    now=since+offset;
    const before=sent.length;
    await contact({scheduled:true,since});
    assert.equal(sent.length-before,Number(scheduledIdle(first+minute,minute,now)>since));
  }
  assert.deepEqual(sent,[['/account-wake',since+minute],['/account-wake',since+4*minute+100]]);
});
