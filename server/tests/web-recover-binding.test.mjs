import {factoryBody} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {phoneFactory,phoneSource} from './schedule-fixture.mjs';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';

const bindingSource=phoneSource('tool-binding'),navigation=phoneSource('navigation');
const clientSource=readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8');
const bindingsBody=factoryBody(bindingSource).body,nav=factoryBody(navigation).body;
const start=bindingsBody.find(node=>node.kind==='let'&&node.declarations.some(item=>item.id.name==='appToolBinding')).start;
const end=bindingsBody.find(node=>node.id?.name==='appToolPermissionRows').start;
const change=bindingsBody.find(node=>node.async&&node.id?.name==='changeAppToolPermission').start;
const listener=event=>bindingsBody.find(({expression:call})=>call?.callee?.object?.name==='window'&&
  call.callee.property.name==='addEventListener'&&call.arguments[0].value===event).start;
const hide=listener('pagehide'),storage=listener('storage');
const open=nav.find(node=>node.id?.name==='openPage').start;
const back=nav.find(node=>node.async&&node.id?.name==='navigateBack').start;
assert.ok(start>0&&end>start&&change>end&&hide>change&&storage>hide&&open>0&&back>open);

function bindings(ctx){
  return phoneFactory('tool-binding',ctx,`
    ensureAppToolClientId,
    seed(reference){
      appToolBinding=reference;
      appToolClientId=reference.clientInstanceId;
    }`)(ctx);
}

function departure(reference){
  return {path:'/app-tools/bindings/depart',method:'POST',body:reference,keepalive:true,autoConnect:false};
}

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
    const modelSettings=async(path,{method,body,keepalive,autoConnect})=>{
      calls.push({path,method,body,keepalive,autoConnect});
      if(path==='/app-tools/bindings/suspend')policy.suspend(owner,body);
      if(path==='/app-tools/bindings/release')policy.unbind(owner,body);
    };
    const api=bindings({window,snowTaskSupport:support,accountMode,modelClient:()=>({modelSettings}),
      chatJobs:new Map(),view:{querySelectorAll:()=>[control]},sessionStorage:{getItem:()=>null}});
    api.seed(binding.reference);
    api.appToolGranted.set('calendar.read',binding.permissions['calendar.read']);
    const inspect=()=>!api.appToolBinding&&!api.appToolGranted.size;
    window.dispatchEvent(new Event('pagehide'));
    assert.equal(inspect(),true);
    assert.equal(control.checked,false);
    assert.deepEqual(calls,[managed?departure(binding.reference):{
      path:'/app-tools/bindings/suspend',method:'POST',body:binding.reference,keepalive:true,autoConnect:false
    }]);
    if(managed)assert.ok(turn.beforeRound().includes('get_calendar_events'));
    else assert.throws(turn.beforeRound,{code:'app_tool_permission_denied'});
  });
}

function managedPage(modelSettings){
  const window=new EventTarget(),document=new EventTarget();
  window.snowTaskSupport=true;
  const control={checked:false,dataset:{appPermission:'calendar.read'}};
  const ctx={window,document,accountMode:true,uuid:randomUUID,AbortSignal,route:{roleId:'a',page:'chat'},
    state:{settings:{behavior4:true}},role:()=>({id:'a'}),permissionNames:[],SnowPhoneModelClient:{accountTools:true},
    modelClient:()=>({modelSettings}),chatJobs:new Map(),
    view:{querySelectorAll:()=>[control],querySelector:()=>null},settingsHub:{enter(){}},memoryPreview:{select(){}},
    leaveImagePreview(){},enterModelPage(){},resetForum(){},leaveInspection(){},
    switchMusicPage(){},closeCouplePanel(){},stopSpeech(){},render(){}};
  const tools=bindings(ctx);
  const {openPage}=phoneFactory('navigation',ctx)({...ctx,toolBindingApi:tools,
    restoreAppToolBinding:tools.restoreAppToolBinding,leaveAppToolRole:tools.leaveAppToolRole});
  const api={restore:()=>tools.restoreAppToolBinding(ctx.route.roleId,true),binding:()=>tools.appToolBinding,
    grant:()=>tools.changeAppToolPermission(control),openPage};
  return {window,document,control,...api};
}

test('managed pagehide posts the complete reference through the account client only on departure',async t=>{
  const {binding,turn}=activeTurn(t);
  const requests=[];
  const client=vm.runInNewContext(clientSource+'\nSnowPhoneModelClient',{
    location:{protocol:'http:',hostname:'127.0.0.1'},
    fetch:async(path,{method,body,keepalive})=>{
      if(path==='/api/v1/b2/session')return Response.json({csrf:'synthetic'});
      requests.push({path,method,body:JSON.parse(body),keepalive});
      return Response.json({});
    },Response
  });
  const page=managedPage(async(path,options)=>path==='/app-tools/bindings/resume'?binding:client.modelSettings(path,options));
  await page.restore();
  assert.equal(page.binding(),binding.reference);
  page.document.hidden=true;
  page.document.dispatchEvent(new Event('visibilitychange'));
  page.document.dispatchEvent(new Event('freeze'));
  page.openPage('home');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests,[]);
  assert.equal(page.binding(),binding.reference);
  page.window.dispatchEvent(new Event('pagehide'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests,[{path:'/api/v1/b2/app-tools/bindings/depart',method:'POST',body:binding.reference,keepalive:true}]);
  assert.equal(turn.signal.aborted,false);
});

test('a late managed resume departs its original reference without clearing the restored page',async t=>{
  const {owner,policy}=activeTurn(t);
  const pending=Promise.withResolvers(),calls=[],resumes=[];
  const page=managedPage(async(path,{method,body,keepalive,autoConnect})=>{
    if(path==='/app-tools/bindings/resume'){
      resumes.push(policy.resume(owner,body.clientInstanceId,body.roleRef));
      return resumes.length===1?pending.promise:resumes.at(-1);
    }
    calls.push({path,method,body,keepalive,autoConnect});
  });
  const old=page.restore();
  page.window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(calls,[]);
  page.window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(resumes.length,2);
  assert.notEqual(resumes[0].reference.clientInstanceId,resumes[1].reference.clientInstanceId);
  assert.equal(page.binding(),resumes[1].reference);
  pending.resolve(resumes[0]);
  await old;
  assert.deepEqual(calls,[departure(resumes[0].reference)]);
  assert.equal(page.binding(),resumes[1].reference);
  assert.equal(page.control.checked,true);
});

test('a managed binding created after pagehide departs instead of releasing the bridge',async t=>{
  const {owner,policy}=activeTurn(t);
  const pending=Promise.withResolvers(),calls=[];
  let reference;
  const page=managedPage(async(path,{method,body,keepalive,autoConnect})=>{
    if(path==='/app-tools/bindings/resume')return {};
    if(path==='/app-tools/enabled')return {};
    if(path==='/app-tools/bindings'){
      reference=policy.bind(owner,body.clientInstanceId,body.roleRef);
      return pending.promise;
    }
    calls.push({path,method,body,keepalive,autoConnect});
  });
  page.control.checked=true;
  const changing=page.grant();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(reference);
  page.window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(calls,[]);
  pending.resolve(reference);
  await changing;
  assert.deepEqual(calls,[departure(reference)]);
  assert.equal(page.binding(),undefined);
  assert.equal(page.control.checked,false);
});

function pageClient(sessionStorage,accountMode,snowTaskSupport){
  const window=Object.assign(new EventTarget(),{snowTaskSupport});
  return bindings({window,sessionStorage,accountMode,uuid:randomUUID}).ensureAppToolClientId;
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
  const job={},window=Object.assign(new EventTarget(),{snowTaskSupport:true});
  const api=bindings({window,accountMode:true,chatJobs:new Map([['a',job]]),uuid:randomUUID,
    modelClient:()=>({modelSettings:async(path,{body})=>policy.unbind(owner,body)})});
  api.seed(binding.reference);
  api.leaveAppToolRole();
  const current=api.appToolBinding,next=api.ensureAppToolClientId();
  assert.equal(current,undefined);
  assert.notEqual(next,binding.reference.clientInstanceId);
  assert.equal(job.detachedBinding,binding.reference);
  assert.ok(turn.beforeRound().includes('get_calendar_events'));
});
