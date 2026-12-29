import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {factoryBody} from '../../tests/phone-fixture.cjs';
import {phoneFactory,phoneSource,pageTimers} from './schedule-fixture.mjs';
import {readFileSync} from 'node:fs';
import {scheduledIdle} from '../dist/core/account-jobs.js';

const clock=readFileSync(new URL('../../frontend/clock.js',import.meta.url),'utf8');
test('a delayed opening check and a minute tick issue a single regular poll in either order',()=>{
  for(const order of ['opening','minute','same-minute']){
    const calls=[];
    const subscriptions=[],refreshed=[];
    const DateStub=class extends Date{static now(){return order==='same-minute'?65000:121000;}};
    const ctx={Date:DateStub,openedAt:60000};
    const {opening:delayed,pageEvents:tick}=pageTimers(ctx,{openedAt:ctx.openedAt,accountMode:true,
      pageWrites:{bindBackgroundContacts(refresh){subscriptions.push(refresh);}},
      refreshRecoveredChat:role=>refreshed.push(role),
      accountWork:()=>(changed=false)=>calls.push(changed)});
    assert.equal(subscriptions.length,1,order);
    if(order==='minute')tick();
    delayed();
    tick();
    subscriptions[0]([{role:'a'}]);
    assert.deepEqual(refreshed,['a'],order);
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
  const source=phoneSource('account-contact');
  const handler=factoryBody(source).body.find(node=>node.id?.name==='checkAccountContact');
  assert.equal(handler.async,true);
  const {start,end}=handler;
  assert.ok(start>0&&end>start);
  const first=Date.UTC(2030,1,1),minute=60000,since=first+2*minute;
  const sent=[];
  let now=since;
  const ctx={accountMode:true,
    window:{snowAccount:{openedAt:since,signal:new AbortController().signal},addEventListener(){},removeEventListener(){}},
    navigator:{onLine:true},document:{hidden:true},AbortSignal,AbortController,Date:{now:()=>now},
    state:{settings:{toggle0:true,interval:1},roles:[{id:'a',permissions:[true]}],
      messages:[{role:'a',author:'user',text:'Meet on Friday',createdAt:first}]},
    chatJobs:new Map(),barPending:new Map(),habitsApi:{},pendingHabitWakeup(){},
    replyContext:{delivery:()=>({}),stickerCatalog:()=>undefined},
    toolBindingApi:{appToolBinding:null},pageWrites:{saveVersion:1},modelClient:()=>({}),
    coreModelRequest:(path,{body})=>{sent.push([path,now,body.openedAt]);return {}}};
  const {checkAccountContact:contact}=phoneFactory('account-contact',ctx)(ctx);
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
  const source=phoneSource('timed-work');
  const statements=factoryBody(source).body;
  const start=statements.find(node=>node.id?.name==='scheduleAccountContact').start;
  const end=statements.find(node=>node.kind==='let'&&node.declarations.some(item=>item.id.name==='timedCheck')).start;
  assert.ok(start>0&&end>start);
  for(const change of ['none','revoke','failed','offline','away','switch','logout']){
    const session=new AbortController(),reads=[],contacts=[];
    const ctx={navigator:{onLine:true},AbortSignal,Event,snowAccount:{openedAt:1,signal:session.signal},
      openedAt:1,state:{},desktopChar:()=>undefined,
      coreModelRequest(path){
        reads.push(path);
        const tasks=change==='revoke'?[]:[{kind:'sense',role:'b',day:'today'}];
        return {now:2,day:'today',tasks};
      },
      checkAccountContact:({tasks})=>contacts.push(tasks[0].kind)};
    const {accountWork}=vm.runInNewContext(clock+"\ncreatePhoneClock(()=> 'today')",ctx);
    const first=Promise.withResolvers(),second=Promise.withResolvers(),commits=[first,second];
    let tail=Promise.resolve();
    const pageWrites=phoneFactory('persistence',{window:new EventTarget()})({
      legacyStore:{
        readVersion:()=>({raw:ctx.state}),
        withSaveLock(work){return tail=tail.catch(()=>{}).then(work);},
        commitRaw:raw=>commits.shift()?.promise??{raw}
      },
      legacy:{parseState:raw=>raw,failureKind:()=> 'conflict'},phoneDialogs:{alert(){}},syncChatWithdrawals(){}
    });
    const {scheduleAccountContact,pollAccount,window}=pageTimers(ctx,{
      ...ctx,accountMode:true,accountWork,pageWrites,habitsApi:{lastHabitActivity:1}});
    const a=pageWrites.save(),b=pageWrites.save();
    assert.equal(pageWrites.outstandingSaves,2);
    for(let i=0;i<2;i++)scheduleAccountContact(1,[{kind:'idle',role:'a'}]);
    first.resolve({raw:'{}'});
    assert.equal(await a,true);
    assert.equal(pageWrites.outstandingSaves,1);
    assert.deepEqual(reads,[]);
    if(change==='offline')ctx.navigator.onLine=false;
    if(change==='away')window.dispatchEvent(new Event('pagehide'));
    if(change==='switch')ctx.snowAccount={openedAt:2,signal:new AbortController().signal};
    if(change==='logout')session.abort();
    if(change==='failed')second.reject(Error('unconfirmed'));
    else second.resolve({raw:'{}'});
    assert.equal(await b,change!=='failed');
    assert.equal(pageWrites.outstandingSaves,0);
    assert.equal(pageWrites.pendingStateSave,change==='failed');
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(reads,['none','revoke'].includes(change)?['/timed-work']:[],change);
    assert.deepEqual(contacts,change==='none'?['sense']:[],change);
    if(change==='offline'){
      ctx.navigator.onLine=true;
      await pollAccount(true);
      assert.deepEqual(contacts,['sense']);
    }
    if(change==='failed'){
      assert.equal(await pageWrites.save(),true);
      await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(contacts,['sense']);
    }
  }
});
