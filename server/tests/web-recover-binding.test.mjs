import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';

const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const start=html.indexOf('let appToolBinding,');
const end=html.indexOf('function appToolPermissionRows(',start);
const hide=html.indexOf("window.addEventListener('pagehide'",end);
const storage=html.indexOf("window.addEventListener('storage'",hide);
assert.ok(start>0&&end>start&&hide>end&&storage>hide);

function activeTurn(t){
  const owner={id:randomUUID(),expiresAt:Date.now()+60000};
  const grants={accountTools:true,read:role=>role==='a'?['calendar.read']:[]};
  const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
  const bridge=new BrowserToolBridge(policy);
  const clientInstanceId=randomUUID();
  const binding=policy.resume(owner,clientInstanceId,'a');
  const {connectionId}=bridge.register(owner,binding.reference);
  const turn=bridge.begin(owner,connectionId,{turnId:randomUUID(),attemptId:randomUUID()},
    new AbortController().signal,async()=>{});
  t.after(turn.close);
  return {owner,policy,bridge,binding,turn};
}

for(const [label,accountMode,support,managed] of [
  ['managed account',true,true,true],
  ['ordinary account',true,undefined,false],
  ['unrecognized gateway flag',true,'true',false],
  ['compatibility page',false,true,false]
]){
  test('pagehide clears local grants and preserves only a managed private turn: '+label,t=>{
    const {owner,policy,binding,turn}=activeTurn(t);
    const window=new EventTarget(),calls=[],control={checked:true};
    window.snowTaskSupport=support;
    const modelSettings=async(path,{body,keepalive})=>{
      calls.push({path,keepalive});
      if(path==='/app-tools/bindings/suspend')policy.suspend(owner,body);
      if(path==='/app-tools/bindings/release')policy.unbind(owner,body);
    };
    const inspect=vm.runInNewContext(html.slice(start,end)+html.slice(hide,storage)+`
      appToolBinding=binding.reference;
      appToolGranted.set('calendar.read',binding.permissions['calendar.read']);
      ()=>!appToolBinding&&!appToolGranted.size
    `,{window,snowTaskSupport:support,accountMode,binding,modelClient:()=>({modelSettings}),
      view:{querySelectorAll:()=>[control]},sessionStorage:{getItem:()=>null}});
    window.dispatchEvent(new Event('pagehide'));
    assert.equal(inspect(),true);
    assert.equal(control.checked,false);
    assert.deepEqual(calls,managed?[]:[{path:'/app-tools/bindings/suspend',keepalive:true}]);
    if(managed)assert.ok(turn.beforeRound().includes('get_calendar_events'));
    else assert.throws(turn.beforeRound,{code:'app_tool_permission_denied'});
  });
}

function pageClient(sessionStorage,accountMode,snowTaskSupport){
  return vm.runInNewContext(html.slice(start,end)+'\nensureAppToolClientId',
    {window:{snowTaskSupport},snowTaskSupport,sessionStorage,accountMode,uuid:randomUUID});
}

test('managed documents keep separate stable client IDs without replacing a previous tab ID',()=>{
  const key='snow-phone-app-tool-page-v1',original=randomUUID();
  const values=new Map([[key,original]]);
  const sessionStorage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const first=pageClient(sessionStorage,true,true),a=first();
  const second=pageClient(sessionStorage,true,true),b=second();
  assert.ok(a&&b);
  assert.notEqual(a,b);
  assert.notEqual(a,original);
  assert.notEqual(b,original);
  assert.equal(first(),a);
  assert.equal(second(),b);
  assert.deepEqual([...values],[[key,original]]);
});

test('unmanaged and compatibility documents reuse the existing client ID across reloads',()=>{
  for(const key of ['snow-phone-app-tool-page-v1','nellie-app-tool-page-v1']){
    const original=randomUUID();
    const sessionStorage={getItem:k=>k===key?original:null};
    for(const [account,support] of [[true,undefined],[true,false],[true,'true'],[false,true]]){
      assert.equal(pageClient(sessionStorage,account,support)(),original);
      assert.equal(pageClient(sessionStorage,account,support)(),original);
    }
  }
});

test('resuming an unchanged account grant keeps the bridge until the same client registers again',t=>{
  const {owner,policy,bridge,binding,turn}=activeTurn(t);
  const {reference}=policy.resume(owner,binding.reference.clientInstanceId,'a');
  assert.deepEqual(reference,binding.reference);
  assert.ok(turn.beforeRound().includes('get_calendar_events'));
  const other=policy.resume(owner,randomUUID(),'a');
  bridge.register(owner,other.reference);
  assert.equal(turn.signal.aborted,false);
  bridge.register(owner,reference);
  assert.equal(turn.signal.aborted,true);
  assert.equal(turn.signal.reason.code,'tool_cancelled');
});

test('a managed role switch leaves the active bridge to its original turn',t=>{
  const {owner,policy,binding,turn}=activeTurn(t);
  const job={},window={snowTaskSupport:true};
  const change=vm.runInNewContext(html.slice(start,end)+`
    appToolBinding=binding.reference;
    appToolClientId=binding.reference.clientInstanceId;
    ()=>{leaveAppToolRole();return [appToolBinding,ensureAppToolClientId()];}
  `,{window,accountMode:true,binding,chatJobs:new Map([['a',job]]),uuid:randomUUID,
    modelClient:()=>({modelSettings:async(path,{body})=>policy.unbind(owner,body)})});
  const [current,next]=change();
  assert.equal(current,undefined);
  assert.notEqual(next,binding.reference.clientInstanceId);
  assert.equal(job.detachedBinding,binding.reference);
  assert.ok(turn.beforeRound().includes('get_calendar_events'));
});
