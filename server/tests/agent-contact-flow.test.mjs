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

for(const single of [false,true])for(const scenario of ['normal','refused','interrupted'])test(
  (single?'one request for each chat and idle invitation':'account chat and idle contact both discover the calls package')+
  ' and ring after saving a reply - '+scenario,async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'sp-flow-'))),business=join(root,'business');
  mkdirSync(business);
  await initialize(business);
  const authority=await openAuthority(business);
  const repository=new ConfigRepository(join(root,'models.sqlite3'));
  const base='https://model.example.test/v1/',protocol='openai-compatible';
  repository.approve(base,repository.read().revision);
  const id=repository.save({base,protocol,label:'calls',model:'synthetic',key:'fixture-phone-key',parameters:{}},repository.read().revision);
  repository.activate(id,repository.read().revision);
  const packets=[],errors=[],paths=[];
  const plan=[{name:'use_package',args:{packages:['calls']}},{name:'start_voice_call',args:{}}];
  let idle=false;
  const transport=async(url,input)=>{
    if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
    const body=JSON.parse(input.body.toString()),index=packets.length;
    packets.push(body);
    const step=scenario==='refused'?undefined:single?
      !idle&&index===0?{name:'start_voice_call',args:{replyWithCard:'合成私聊来电'}}:undefined:plan[index];
    const text=JSON.stringify(idle?{decision:'send',text:'合成主动来电',...single&&{action:{name:'start_voice_call',arguments:{}}}}:{reply:'合成私聊来电',reaction:'👍'});
    const response=mock(protocol,body.stream,Boolean(step),false,{...step,id:'c'+index,text});
    return new Response(response,{headers:{'content-type':body.stream?'text/event-stream':'application/json'}});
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
    paths.push(url.pathname);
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
    if(info.isNavigationRequest())result.body=result.body.toString().replace('async function save(avatarUpdate){',`
      globalThis.flow={state,save,
        // Avoid scheduling an unrelated model request while the seeded note is being committed.
        saveFixture:async()=>{
          const previous=desktopPlanBusy;
          desktopPlanBusy=true;
          try{return await save()}finally{desktopPlanBusy=previous}
        },
        chat:()=>go('chat','a'),
        saved:()=>!walletSalaryPending&&!outstandingSaves&&!pendingStateSave};
      async function save(avatarUpdate){
        if(globalThis.interruptCall&&state.messages.some(m=>m.author==='char'&&m.agentActivity))
          Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});`);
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
  const expectCall=async(role,text)=>{
    const panel=page.locator('.voice-call.ringing');
    await panel.waitFor().catch(error=>{
      throw new Error('No incoming call for '+role+' '+JSON.stringify({errors,
        offers:packets.map(p=>p.tools?.map(tool=>tool.function?.name))}),{cause:error});
    });
    assert.equal(await page.evaluate(([role,text])=>globalThis.flow.saved()&&globalThis.flow.state.messages.some(m=>
      m.role===role&&m.author==='char'&&m.text===text),[role,text]),true);
    const names=packets.map(p=>(p.tools??[]).map(tool=>tool.function.name));
    if(single){
      assert.equal(names.length,1);
      assert.ok(!names[0].includes('use_package'));
      if(idle)assert.match(JSON.stringify(packets[0].messages),/start_voice_call/);
      else assert.ok(names[0].includes('start_voice_call'));
    }else{
      assert.equal(names.length,3);
      assert.ok(names[0].includes('use_package')&&!names[0].includes('start_voice_call'));
      const opener=packets[0].tools.find(tool=>tool.function.name==='use_package').function;
      assert.ok(opener.parameters.properties.packages.items.enum.includes('calls'));
      assert.ok(names[1].includes('start_voice_call'));
      assert.ok(packets[2].messages.some(m=>m.role==='tool'&&m.content.includes('pending_delivery')));
    }
    await panel.locator('[data-call-decline]').click();
    await page.waitForFunction(()=>globalThis.flow.saved());
  };
  await load();
  assert.equal(await page.evaluate(async()=>{
    globalThis.flow.state.settings.behavior8=true;
    globalThis.flow.state.roles.push({id:'a',name:'合成甲',permissions:{}});
    globalThis.flow.state.desktopNotes=[{roleId:'a',author:'合成甲',text:'合成留言',createdAt:Date.now()}];
    return globalThis.flow.saveFixture();
  }),true);
  await page.evaluate(()=>globalThis.flow.chat());
  if(scenario==='interrupted')await page.evaluate(()=>{globalThis.interruptCall=true;});
  await page.locator('#chatForm textarea[name=message]').fill(scenario==='refused'?'请勿给我打电话':'今天还好吗？');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  if(scenario!=='normal'){
    await page.waitForFunction(()=>globalThis.flow.saved()&&globalThis.flow.state.messages.some(m=>m.author==='char'&&m.text==='合成私聊来电'));
    assert.equal(await page.locator('.voice-call').count(),0);
    if(scenario==='refused'){
      assert.equal(packets.length,1);
      assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/"calls"|start_voice_call/);
    }else{
      if(single)assert.equal(packets.length,1);
      assert.equal(await page.evaluate(()=>globalThis.document.visibilityState),'hidden');
      await load();
      const actions=await page.evaluate(()=>globalThis.flow.state.messages.find(m=>m.text==='合成私聊来电').agentActivity.actions);
      assert.equal(actions.find(a=>a.tool==='start_voice_call').outcome,'selected');
    }
    assert.deepEqual(errors,[]);
    return;
  }
  await expectCall('a','合成私聊来电');
  assert.ok(paths.includes('/api/v1/b2/private-chat'));
  // A final JSON field must not perform another action without a tool call.
  assert.ok(!await page.evaluate(()=>globalThis.flow.state.messages.some(m=>m.aiReaction)));
  packets.length=0;idle=true;
  assert.equal(await page.evaluate(async()=>{
    globalThis.flow.state.roles.push({id:'b',name:'合成乙',permissions:{0:true}});
    Object.assign(globalThis.flow.state.settings,{toggle0:true,interval:1});
    globalThis.flow.state.messages.push({id:crypto.randomUUID(),role:'b',author:'user',text:'上次对话',createdAt:Date.now()-120000});
    return globalThis.flow.save();
  }),true);
  await page.evaluate(()=>globalThis.window.dispatchEvent(new Event('online')));
  await expectCall('b','合成主动来电');
  assert.ok(paths.includes('/api/v1/b2/account-wake'));
  await load();
  assert.equal(await page.locator('.voice-call').count(),0);
  assert.deepEqual(await page.evaluate(()=>globalThis.flow.state.messages.filter(m=>m.author==='char'&&m.kind!=='voiceCall')
    .map(m=>[m.role,m.text]).sort()),[['a','合成私聊来电'],['b','合成主动来电']]);
  assert.deepEqual(await page.evaluate(()=>globalThis.flow.state.messages.filter(m=>m.kind==='voiceCall')
    .map(m=>[m.role,m.author,m.callStatus]).sort()),[['a','char','declined'],['b','char','declined']]);
  assert.deepEqual(errors,[]);
});
