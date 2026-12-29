import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {phoneFactory} from './schedule-fixture.mjs';
import test from 'node:test';
import {setImmediate as flush} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';
import {taskClient} from '../dist/core/task-client.js';

// Exercise the real receiver and page recovery together. Pause just one reader at
// a known await so a replacement session can take the same result immediately.
function fixture(pause){
  const window=new EventTarget(),document=new EventTarget();
  const role='a',turnId=randomUUID(),attemptId=randomUUID(),sourceId=randomUUID();
  const state={roles:[{id:role}],messages:[{id:sourceId,role,turnId,author:'user',text:'原文'}]};
  const textHash=createHash('sha256').update(state.messages[0].text).digest('hex');
  const task={id:randomUUID(),path:'/api/v1/b2/private-chat',status:200,type:'application/json',
    context:{role,turnId,attemptId,sourceId,textHash},
    body:JSON.stringify({turnId,attemptId,reply:{bubbles:['Recovered once']}})};
  let owner=new AbortController(),available=true,renew,blocked=false;
  const gate=Promise.withResolvers(),actions=[],writes=[],results=[];
  const wait=async point=>{
    if(pause===point&&!blocked){blocked=true;await gate.promise;}
  };
  window.snowAccount={get signal(){return owner.signal;}};
  const legacyStore={
    readVersion:()=>({raw:state,revision:1}),
    requireCurrent:async()=>{},
    withSaveLock:async work=>{await wait('lock');return work();},
    readState:()=>structuredClone(state),
    async commitRaw(raw,version,{recovery}){
      actions.push('commit');
      await wait('revision');
      if(!await recovery(state))throw Error('conflict');
      writes.push(JSON.parse(raw));
      return {raw,revision:version.revision+1};
    }
  };
  const client={readTaskResult:JSON.parse,billResult:()=>actions.push('bill')};
  const ctx={window,document,TextEncoder,AbortController,AbortSignal,clearTimeout,
    crypto:{randomUUID,subtle:{async digest(algorithm,data){
      await wait('hash');
      return createHash(algorithm).update(data).digest();
    }}},
    setInterval:fn=>{renew=fn;return fn;},clearInterval:fn=>{if(fn===renew)renew=undefined;},
    state,legacyStore,modelClient:()=>client,route:{page:'home'},pending:new Set(),uuid:randomUUID,
    dailyChange:()=>({sources:new Set()}),chatResult:()=>undefined,showIncomingMessage:()=>actions.push('notify')};
  const writesApi=phoneFactory('persistence',ctx)({legacyStore,legacy:{parseState:raw=>raw}});
  const {recoverAccountTask:recover}=phoneFactory('task-recovery',ctx)({...ctx,
    saveRecoveredTask:writesApi.saveRecoveredTask});
  window.snowRecoverTask=async(...args)=>{
    const saved=await recover(...args);
    results.push(saved);
    return saved;
  };
  window.snowTaskInbox=()=>actions.push('inbox');
  runInNewContext(taskClient,ctx)(async(_,options)=>{
    const {action}=JSON.parse(options.body);
    let reply={};
    if(action==='take'){
      if(available){available=false;reply={task};}
    }else{
      actions.push(action);
      if(action==='renew')reply={renewed:false};
    }
    return {ok:true,json:()=>reply};
  },'synthetic',()=>owner.signal);
  return {
    actions,writes,results,state,
    async start(){
      window.dispatchEvent(new Event('snow-tasks-ready'));
      await flush();
      assert.ok(blocked);
    },
    lose:()=>renew(),
    restore(reclaim=true){
      owner.abort();
      owner=new AbortController();
      available=reclaim;
      window.dispatchEvent(new Event('snow-account-restored'));
    },
    async resume(){gate.resolve();await flush();}
  };
}

for(const pause of ['lock','revision'])test('a denied renewal stops automatic recovery at '+pause,async()=>{
  const f=fixture(pause);
  await f.start();
  await f.lose();
  await f.resume();
  assert.deepEqual(f.writes,[]);
  assert.equal(f.state.messages.length,1);
  assert.deepEqual(f.results,[false]);
  assert.deepEqual(f.actions,pause==='lock'?['renew']:['commit','renew']);
});

test('a restored page cannot lend its fresh session to an old reader',async()=>{
  const f=fixture('hash');
  await f.start();
  f.restore(false);
  await f.resume();
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.results,[false]);
  assert.deepEqual(f.actions,['release']);
});

test('a new session can save and confirm while the old reader is still checking its source',async()=>{
  const f=fixture('hash');
  await f.start();
  f.restore();
  await flush();
  assert.equal(f.writes.length,1);
  await f.resume();
  assert.deepEqual(f.results,[true,false]);
  assert.deepEqual(f.actions,['release','commit','bill','notify','ack']);
  assert.deepEqual(Array.from(f.state.messages,row=>row.text),['原文','Recovered once']);
});
