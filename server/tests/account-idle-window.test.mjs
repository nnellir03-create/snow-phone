import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {scheduledIdle} from '../dist/core/account-jobs.js';

const clock=readFileSync(new URL('../../frontend/clock.js',import.meta.url),'utf8');
test('a delayed opening check and a minute tick issue a single regular poll in either order',()=>{
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const regular=html.slice(html.indexOf('function checkTimedWork(){'),html.indexOf('\n}',html.indexOf('function checkTimedWork(){'))+2);
  const start=html.indexOf('setTimeout(',html.indexOf('settingsHub.startPushLinks();'));
  const opening=html.slice(start,html.indexOf('},5000);',start)+8);
  for(const order of ['opening','minute','same-minute']){
    const calls=[];
    let delayed;
    const ctx={openedAt:60000,lastPollMinute:1,away:false,accountMode:true,
      Date:{now:()=>order==='same-minute'?65000:121000},pollAccount:(changed=false)=>calls.push(changed),
      setTimeout(fn,ms){assert.equal(ms,5000);delayed=fn;}};
    vm.runInNewContext(regular+'\n'+opening,ctx);
    const tick=()=>{if(ctx.lastPollMinute!==Math.floor(ctx.Date.now()/60000))ctx.checkTimedWork();};
    if(order==='minute')tick();
    delayed();
    tick();
    assert.deepEqual(calls,[order==='same-minute'],order);
  }
});

test('coalesced source changes cannot turn into an extra daily timer',async()=>{
  const ctx={navigator:{onLine:true},AbortSignal,snowAccount:{openedAt:1,signal:new AbortController().signal}};
  const {accountWork}=vm.runInNewContext(clock+"\ncreatePhoneClock(()=> 'today')",ctx);
  for(const changes of [[true],[true,true],[false,true],[true,false]]){
    const seen=[],first=Promise.withResolvers();
    const result={now:2,day:'today',tasks:[]};
    const poll=accountWork(()=>seen.length?result:first.promise,(...args)=>seen.push(args.at(-1)));
    const pending=poll(true);
    for(const changed of changes)await poll(changed);
    first.resolve(result);
    await pending;
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(seen,[true,changes.every(Boolean)]);
  }
});

test('an old read cannot apply or restart after a different page is restored',async()=>{
  const controller=new AbortController();
  const ctx={navigator:{onLine:true},AbortSignal,snowAccount:{openedAt:1,signal:controller.signal}};
  const {accountWork}=vm.runInNewContext(clock+"\ncreatePhoneClock(()=> 'today')",ctx);
  const seen=[],first=Promise.withResolvers();
  const poll=accountWork(({openedAt})=>openedAt===1?first.promise:{now:3,day:'today',tasks:[]},now=>seen.push(now));
  const pending=poll();
  await poll(true);
  controller.abort();
  ctx.snowAccount={openedAt:2,signal:new AbortController().signal};
  await poll();
  first.resolve({now:2,day:'today',tasks:[]});
  await pending;
  assert.deepEqual(seen,[3]);
});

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

test('A delayed contact checks the current session and fresh grants after the last save',async()=>{
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const start=html.indexOf('function scheduleAccountContact(');
  const end=html.indexOf('let timedCheck;',start);
  assert.ok(start>0&&end>start);
  for(const change of ['none','revoke','failed','offline','away','switch','logout']){
    const session=new AbortController(),reads=[],contacts=[];
    const ctx={navigator:{onLine:true},AbortSignal,snowAccount:{openedAt:1,signal:session.signal},
      openedAt:1,lastHabitActivity:1,state:{},away:false,desktopChar:()=>undefined,
      outstandingSaves:2,pendingStateSave:false,deferredContactSignal:undefined,
      coreModelRequest(path){
        reads.push(path);
        const tasks=change==='revoke'?[]:[{kind:'sense',role:'b',day:'today'}];
        return {now:2,day:'today',tasks};
      },
      checkAccountContact:({tasks})=>contacts.push(tasks[0].kind)};
    const {scheduleAccountContact,finishPageSave,pollAccount}=vm.runInNewContext(clock+
      "\nconst {accountWork}=createPhoneClock(()=> 'today');\n"+html.slice(start,end)+
      '({scheduleAccountContact,finishPageSave,pollAccount})',ctx);
    for(let i=0;i<2;i++)scheduleAccountContact(1,[{kind:'idle',role:'a'}]);
    finishPageSave();
    assert.deepEqual(reads,[]);
    if(change==='failed')ctx.pendingStateSave=true;
    if(change==='offline')ctx.navigator.onLine=false;
    if(change==='away')ctx.away=true;
    if(change==='switch')ctx.snowAccount={openedAt:2,signal:new AbortController().signal};
    if(change==='logout')session.abort();
    finishPageSave();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(reads,['none','revoke'].includes(change)?['/timed-work']:[],change);
    assert.deepEqual(contacts,change==='none'?['sense']:[],change);
    if(change==='offline'){
      ctx.navigator.onLine=true;
      await pollAccount(true);
      assert.deepEqual(contacts,['sense']);
    }
    if(change==='failed'){
      ctx.outstandingSaves=1;
      ctx.pendingStateSave=false;
      finishPageSave();
      await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(contacts,['sense']);
    }
  }
});
