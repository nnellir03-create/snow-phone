import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {setImmediate} from 'node:timers/promises';
import {accountScript} from '../src/core/account-page.ts';

// The initial navigation received the login page. Simulate the next same-origin
// request separately, without supplying any account data or making network calls.
async function reopen(status,{storage=new Map(),interact}={}){
  const document=new EventTarget(),requests=[],destinations=[];
  const form=Object.assign(new EventTarget(),{elements:{},after(){}});
  Object.assign(document,{forms:[form],querySelector:()=>({}),querySelectorAll:()=>[]});
  const sessionStorage={
    getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),
    removeItem:key=>storage.delete(key)
  };
  const fetch=async(url,options)=>{
    requests.push({url,options});
    if(!status)throw Error('Offline');
    return {ok:status===200,status};
  };
  runInNewContext(accountScript,{document,sessionStorage,fetch,location:{replace:path=>destinations.push(path)}});
  interact?.(document,form);
  await setImmediate();
  return {requests,destinations};
}

test('A valid same-origin account session reopens without a second login or a redirect loop',async()=>{
  const storage=new Map();
  const {requests,destinations}=await reopen(200,{storage});
  assert.deepEqual(destinations,['/']);
  assert.equal(requests.length,1);
  const [{url,options}]=requests;
  assert.equal(url,'/api/accounts/state');
  assert.equal(options.method,'POST');
  assert.equal(options.mode,'same-origin');
  assert.equal(options.redirect,'error');
  assert.equal(options.body,'{}');
  assert.deepEqual((await reopen(200,{storage})).destinations,[]);
});

test('Expired, logged-out, forbidden and unreachable sessions stay on the login page',async()=>{
  for(const status of [401,403,0]){
    const {requests,destinations}=await reopen(status);
    assert.equal(requests.length,1);
    assert.deepEqual(destinations,[]);
  }
});

test('A late session result does not interrupt a user editing or choosing an account action',async()=>{
  for(const event of ['input','click','submit']){
    const {requests,destinations}=await reopen(200,{interact:document=>document.dispatchEvent(new Event(event))});
    assert.equal(requests.length,1);
    assert.deepEqual(destinations,[]);
  }
});
