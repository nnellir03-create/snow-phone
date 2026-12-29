import {probePhone} from '../../tests/phone-fixture.cjs';
import {routeGateway} from './gateway-route.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Agent,request} from 'node:http';
import {chromium} from 'playwright';
import {initialize} from '../../scripts/init-business.mjs';
import {createCore} from '../dist/core/app.js';
import {accountClient} from '../dist/core/account-page.js';
import {openAuthority} from '../dist/business/authority.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {mock} from './sdk-provider.mjs';

for(const single of [false,true])for(const protocol of ['openai-compatible','anthropic-native','gemini-native'])
for(const kind of ['note','garden',...single&&protocol==='openai-compatible'?['note after unrelated save']:[]])
test(protocol+(single?' one request':' legacy')+' awake with a saved action and a call '+kind,async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'sp-flow-'))),business=join(root,'business');
  mkdirSync(business);
  await initialize(business);
  const authority=await openAuthority(business);
  const repository=new ConfigRepository(join(root,'models.sqlite3'));
  const base='https://model.example.test/v1/';
  repository.approve(base,repository.read().revision);
  const id=repository.save({base,protocol,label:'calls',model:'synthetic',key:'fixture-phone-key',parameters:{}},repository.read().revision);
  repository.activate(id,repository.read().revision);
  const packets=[],errors=[];
  const transport=async(url,input)=>{
    if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
    const body=JSON.parse(input.body.toString()),index=packets.length;
    packets.push(body);
    const def=t=>(protocol==='gemini-native'?(t.tools?.[0]?.functionDeclarations??[]):t.tools??[]).map(d=>d.function??d);
    const offered=single?JSON.parse(body.contents?.at(-1).parts[0].text??body.messages.at(-1).content).actions:def(body);
    assert.ok(!offered.some(d=>d.name==='tend_shared_plant'));
    const action={name:'create_signed_note',args:{title:'明天',text:'泳帽'}};
    const step=single?undefined:[{name:'use_package',args:{packages:['notes','calls']}},action,{name:'start_voice_call',args:{}}][index];
    const text=JSON.stringify({decision:'send',text:'合成主动来电',...single&&{
      action:{name:action.name,arguments:action.args},invitation:'start_voice_call'
    }});
    const response=mock(protocol,false,Boolean(step),false,{...step,id:'c'+index,text});
    if(kind==='note after unrelated save')assert.equal(await page.evaluate(()=>{
      const {state,saveFixture}=globalThis.flow;
      state.roles.push({id:'b',name:'Other role',permissions:{}});
      return saveFixture();
    }),true);
    return new Response(response,{headers:{'content-type':'application/json'}});
  };
  const origin='https://phone.example',host='phone.example',pool=new Agent({keepAlive:true,maxSockets:3});
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  // Use an isolated account-mode core with its normal model transport injection point.
  const app=createCore({...(!single&&{syntheticLegacyTurns:true}),port:8765,bootstrap:randomUUID(),authority,repository,accountId:randomUUID(),
    accountActive:()=>true,accountClaim:()=>true,chat:{transport,approveAddress:async()=>{}},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  let browser,context;
  let disposeRoute;
  t.after(async()=>{
    await disposeRoute?.();await browser?.close();pool.destroy();await app.close();
    rmSync(root,{recursive:true,force:true});
  });
  await app.listen({path:socketPath});
  browser=await chromium.launch();
  context=await browser.newContext({viewport:{width:390,height:844},isMobile:true});
  disposeRoute=await routeGateway(context,async route=>{
    const info=route.request(),url=new URL(info.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/account-client.js')return route.fulfill({contentType:'text/javascript',body:accountClient});
    if(url.pathname==='/api/v1/b2/sense')return route.fulfill({json:{paired:false}});
    const headers=await info.allHeaders();
    if(url.pathname.endsWith('/settings-session')&&headers.origin===origin&&info.resourceType()==='fetch'){
      Object.assign(headers,{'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty'});
    }
    delete headers['accept-encoding'];
    const result=await new Promise((resolve,reject)=>{
      const req=request({socketPath,agent:pool,path:url.pathname+url.search,method:info.method(),headers:{...headers,host}},res=>{
        const parts=[];res.on('data',data=>parts.push(data));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);req.end(info.postDataBuffer());
    });
    if(result.status>=400)errors.push([url.pathname,result.status]);
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(info.isNavigationRequest())result.body=probePhone(result.body.toString(),`
      globalThis.flow={state,save,care:dream.dailyCare,
        // Avoid scheduling an unrelated model request while the seeded note is being committed.
        saveFixture:async()=>{
          const previous=probe.desktopPlanBusy;
          probe.desktopPlanBusy=true;
          try{return await save()}finally{probe.desktopPlanBusy=previous}
        },
        open:async()=>{go('profile','a');await restoreAppToolBinding('a',true)},grant:changeAppToolPermission,
        saved:()=>!probe.walletSalaryPending&&!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave};
      `);
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror',error=>errors.push(error.message));
  const load=async()=>{
    await page.goto(origin);
    // Finish the initial wallet transaction before seeding the call fixture.
    await page.waitForFunction(()=>globalThis.flow?.saved()&&!!globalThis.flow.state.wallet);
  };
  await load();
  await page.evaluate(async()=>{
    const {flow}=globalThis;
    flow.state.settings.behavior4=true;
    flow.state.roles.push({id:'a',name:'synthetic',permissions:{0:true}});
    flow.state.desktopNotes=[{roleId:'a',author:'synthetic',text:'sample',createdAt:Date.now()}];
    if(!await flow.saveFixture())throw Error('save');
    await flow.open();
  });
  assert.ok(await page.evaluate(async()=>{
    const {flow}=globalThis;
    const input=globalThis.document.querySelector('[data-app-permission="notes.read"]');
    input.checked=true;
    await flow.grant(input);
    return input.checked;
  }));
  assert.ok(await page.evaluate(async()=>{
    const {flow}=globalThis, started=Date.now()-15000;
    Object.assign(flow.state.settings,{toggle0:true,interval:1});
    flow.state.couples={a:{acceptedAt:Date.now()-86400000,garden:{
      active:{species:'lemon',started,care:3},dream:{active:{species:'pinkrose',started,days:[]}}}}};
    flow.state.messages.push({id:crypto.randomUUID(),role:'a',author:'user',text:'明天去游泳，想带上泳帽。',createdAt:Date.now()-120000});
    return flow.save();
  }));
  if(kind==='garden'){
    await page.clock.setFixedTime(new Date(Date.now()+61000));
    await page.evaluate(()=>globalThis.flow.care());
    await page.clock.setFixedTime(new Date());
  }
  const savedAction=kind==='note after unrelated save'?page.waitForRequest('**/token-bill/result'):undefined;
  await page.evaluate(()=>globalThis.window.dispatchEvent(new Event('online')));
  if(savedAction)assert.equal((await savedAction).postDataJSON().outcome,'saved');
  const panel=page.locator('.voice-call.ringing');
  await panel.waitFor().catch(error=>{
    throw new Error('No incoming call '+kind+' '+JSON.stringify({errors,
      offers:packets.map(p=>p.tools?.map(t=>t.function?.name||t.name||t.functionDeclarations?.map(d=>d.name)))}),{cause:error});
  });
  if(single){
    assert.equal(packets.length,1);
    const wire=JSON.stringify(packets[0]);
    assert.match(wire,/start_voice_call/);
    assert.match(wire,/create_signed_note/);
    assert.doesNotMatch(wire,/use_package/);
  }else{
    assert.equal(packets.length,4);
    assert.match(JSON.stringify(packets[2]),/pending_delivery/);
  }
  await panel.locator('[data-call-decline]').click();
  await page.waitForFunction(()=>globalThis.flow.saved());
  await load();
  const current=await page.evaluate(()=>{
    const {state}=globalThis.flow;
    return {messages:state.messages.filter(m=>m.kind==='proactive'),plant:state.couples.a.garden.active,days:state.couples.a.garden.dream.active.days,notes:state.notes||[]};
  });
  assert.equal(current.messages.length,1);
  if(kind==='note after unrelated save')assert.ok(await page.evaluate(()=>globalThis.flow.state.roles.some(r=>r.id==='b')));
  if(kind!=='garden'){
    assert.equal(current.notes.length,1);
    assert.equal(current.notes[0].authorRole,'a');
    assert.equal(current.notes[0].id,current.messages[0].id);
    assert.equal(current.notes[0].body,'泳帽');
    assert.equal(current.plant.care,3);
  }else{
    assert.equal(current.plant.care,3);
    assert.equal(current.days.length,1);
    assert.ok(current.days[0].char.task);
    assert.equal(current.days[0].user,undefined);
    assert.equal(current.notes.length,1);
    assert.equal(current.notes[0].id,current.messages[0].id);
  }
  assert.deepEqual(errors,[]);
});
