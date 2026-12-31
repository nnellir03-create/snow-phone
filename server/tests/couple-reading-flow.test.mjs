import {probePhone} from '../../tests/phone-fixture.cjs';
import {onPhoneDialog} from '../../tests/phone-dialogs.cjs';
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

for(const single of [false,true])for(const [protocol,packages,read,write,args] of [
  ['openai-compatible',['relationship','reading'],'read_shared_discussion','couple_question',{question:'今天最开心的是什么？'}],
  ['openai-compatible',['relationship','reading'],'read_shared_discussion','couple_question',{question:'能给我看看你画的向日葵吗？',kind:'photo'}],
  ['anthropic-native',['relationship'],'get_couple_overview','keep_message',{comment:'我也记下这朵花。'}],
  ['gemini-native',['garden'],'read_garden_journal','comment_garden_harvest',{species:'lemon',comment:'这次的果实很清香。'}]
])test(protocol+(single?' account uses one request for '+packages.join('+'):' account opens '+packages.join('+'))+', reads '+read+' and persists '+write+(args.kind?' '+args.kind:''),async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'cr-'))),business=join(root,'b');
  mkdirSync(business);
  await initialize(business);
  const authority=await openAuthority(business);
  const repository=new ConfigRepository(join(root,'models.sqlite3'));
  const base='https://model.example.test/v1/';
  repository.approve(base,repository.read().revision);
  const id=repository.save({base,protocol,label:'synthetic',model:'synthetic',key:'fixture-phone-key',parameters:{}},repository.read().revision);
  repository.activate(id,repository.read().revision);
  const packets=[],errors=[],paths=[];
  const plan=single?[{name:write,args:{...args,replyAfterSuccess:'我看见了。'}}]:[{name:'use_package',args:{packages}},{name:read,args:{}},{name:write,args}];
  const transport=async(url,input)=>{
    if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
    const body=JSON.parse(input.body.toString()),index=packets.length;
    packets.push(body);
    const step=plan[index];
    const text=JSON.stringify({reply:'我看见了。'});
    const response=mock(protocol,true,Boolean(step),false,{...step,id:'c'+index,text});
    return new Response(response,{headers:{'content-type':'text/event-stream'}});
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
  // Exercise the morning interaction without moving the browser ahead of server-issued grants.
  const offset=(9-new Date().getUTCHours()+36)%24-12;
  const timezoneId=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
  context=await browser.newContext({timezoneId,viewport:{width:390,height:844},isMobile:true});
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
        // A routed response must not close the browser stream ahead of its final chunk.
        let delivery=Promise.resolve();
        const parts=[];res.on('data',data=>{
          parts.push(data);
          if(url.pathname.endsWith('/private-chat'))delivery=delivery.then(()=>
            page.evaluate(bytes=>globalThis.pending.enqueue(new Uint8Array(bytes)),[...data])
          ).catch(e=>errors.push(e.message));
        });
        res.on('end',()=>delivery.then(()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}),reject));
      });
      req.on('error',reject);req.end(info.postDataBuffer());
    });
    if(result.status>=400)errors.push([url.pathname,result.status]);
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(info.isNavigationRequest())result.body=probePhone(result.body.toString(),`
      globalThis.flow={state,
        // Keep the desktop planner from consuming a scripted turn before the seeded note is committed.
        saveFixture:async()=>{
          const previous=probe.desktopPlanBusy;
          probe.desktopPlanBusy=true;
          try{return await save()}finally{probe.desktopPlanBusy=previous}
        },books:legacyStore.books,chat:()=>go('chat','a'),open:async()=>{go('profile','a');await restoreAppToolBinding('a',true)},grant:changeAppToolPermission,
        saved:()=>!probe.walletSalaryPending&&!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave,
        replay:()=>{
          const message=state.messages.findLast(m=>m.role==='a'&&m.author==='user');
          const actions=new Map();
          chatJobs.set('a',{message,attempted:new Set()});
          try{
            registerCoupleReadingTools(actions,'a',message.turnId);
            const char=state.roles.find(c=>c.id==='a');
            const revoked={...char,permissions:{13:false}};
            const next={...message,id:'next',turnId:'next'};
            return {names:[...actions.keys()],blocked:!!privateTurnChoices(revoked,next,actions).keep,
              retained:!!privateTurnChoices(char,{...next,text:'不要收藏'},actions).keep};
          }finally{chatJobs.delete('a');}
        }};
      `);
    await route.fulfill(result);
  });
  await context.addInitScript(()=>{
     const original=globalThis.fetch;
     globalThis.fetch=function(url,init){
       if(!String(url).includes('/private-chat'))return original.call(globalThis,url,init);
       const body=new ReadableStream({start(c){globalThis.pending=c}});
       original.call(globalThis,url,init).then(()=>{try{globalThis.pending.close()}catch{}}).catch(()=>{});
       return Promise.resolve(new Response(body,{headers:{'Content-Type':'text/event-stream'}}));
     };
  });
  const page=await context.newPage();
  const prompts=[];
  await onPhoneDialog(page,dialog=>{prompts.push(dialog.message());return dialog.accept();});
  page.setDefaultTimeout(9000);
  page.on('pageerror',error=>errors.push(error.message));
  const load=async()=>{
    await page.goto(origin);
    // A book write must not race the separate first-run wallet transaction.
    await page.waitForFunction(()=>globalThis.flow?.saved()&&!!globalThis.flow.state.wallet);
  };
  await load();
  await page.evaluate(async()=>{
    const {flow}=globalThis;
    flow.state.settings.behavior4=true;
    flow.state.desktopNotes=[{roleId:'a',author:'synthetic',text:'sample',createdAt:Date.now()}];
    flow.state.roles.push({id:'a',name:'synthetic',permissions:{13:true}},{id:'b',name:'another',permissions:{}});
    flow.state.togetherRoleId='a';
    flow.state.couples={a:{acceptedAt:Date.now()-1000,keepsakes:{},garden:{active:{species:'lemon',care:4,health:80},journal:{
      lemon:{count:1,user:'private journal',harvest:{health:94,care:8,careLog:[]}}}}}};
    if(!await flow.saveFixture())throw Error('fixture did not persist');
    await flow.books('readwrite',store=>store.put({id:'first',format:'txt',title:'窗边的画',text:'明天再画最后一笔。',chapters:[{title:'傍晚',offset:0}]}));
    await flow.books('readonly',store=>store.getAll());
    await flow.books('readwrite',store=>store.put({id:'progress:first',readingState:{charId:'a',anchor:2,openedAt:Date.now()-1000,progress:0.1,discussion:[
        {anchor:1,charId:'a',question:'too old',answer:'early exchange',at:Date.now()-120},
        {anchor:2,charId:'a',question:'天色如何？',answer:'薄暮',at:Date.now()-80},
        {anchor:2,charId:'a',question:'窗外有什么？',answer:'一朵向日葵',at:Date.now()-50},
        {anchor:4,charId:'a',question:'future passage',answer:'not yet',at:Date.now()-40},
        {anchor:2,charId:'b',question:'private exchange',answer:'private response',at:Date.now()-30}]}}));
    await flow.open();
  });
  for(const permission of ['book.annotate']){
    assert.ok(await page.evaluate(async p=>{
      const input=globalThis.document.querySelector('[data-app-permission="'+p+'"]');
      input.checked=true;
      await globalThis.flow.grant(input);
      return input.checked;
    },permission));
  }
  await page.evaluate(()=>globalThis.flow.chat());
  prompts.length=0;
  const message=single?{
    read_shared_discussion:'共读讨论里说了什么？请再提一个问题。',
    get_couple_overview:'请看看情侣空间概览，并收藏这条消息。',
    read_garden_journal:'花园日志里有什么？请给收获留言。'
  }[read]:'窗外的向日葵开了。';
  await page.locator('#chatForm textarea[name=message]').fill(message);
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await page.waitForFunction(()=>globalThis.flow.saved()&&globalThis.flow.state.messages.some(m=>m.author==='char')).catch(error=>{
    throw Error(JSON.stringify({offers:packets.map(p=>p.tools?.map(t=>t.function?.name||t.name||t.functionDeclarations?.map(d=>d.name))),errors}),{cause:error});
  });
  if(single){
    assert.equal(packets.length,1);
    assert.doesNotMatch(JSON.stringify(packets[0].tools),/use_package/);
    assert.match(JSON.stringify(packets[0]),new RegExp(read));
    assert.match(JSON.stringify(packets[0].tools),new RegExp(write));
    assert.equal(await page.evaluate(()=>globalThis.flow.state.messages.findLast(m=>m.author==='char').text),'我看见了。');
  }else{
    assert.equal(packets.length,4);
    assert.match(JSON.stringify(packets[1]),new RegExp(read));
    assert.match(JSON.stringify(packets[1]),new RegExp(write));
  }
  const exchange=JSON.stringify(packets[single?0:2]);
  assert.match(exchange,read==='read_shared_discussion'?/一朵向日葵/:read==='get_couple_overview'?/unlocked/:/canComment/);
  if(read==='read_shared_discussion'){
    assert.match(exchange,/薄暮/);
    assert.equal(prompts.filter(text=>text.includes('窗边的画')).length,1);
  }
  assert.doesNotMatch(JSON.stringify(packets),/private journal|private exchange|private response|too old|future passage|明天再画最后一笔/);
  assert.ok(!paths.includes('/api/v1/business/book-body'));
  await load();
  const space=await page.evaluate(()=>globalThis.flow.state.couples.a);
  const replay=await page.evaluate(()=>globalThis.flow.replay());
  assert.ok(!replay.names.includes(write),'a saved action must not be offered again for its original turn');
  assert.equal(replay.blocked,false);
  assert.equal(replay.retained,false);
  if(write==='couple_question'){
    assert.equal(space.invitation?.question,args.question);
    assert.equal(space.invitation.kind,args.kind??'answer');
    assert.equal(space.invitation.options,undefined);
  }
  if(write==='keep_message'){
    const saved=Object.values(space.keepsakes);
    assert.equal(saved.length,1);
    assert.equal(saved[0].by,'char');
    assert.equal(saved[0].text,message);
    assert.equal(saved[0].charNote,args.comment);
  }
  if(write==='comment_garden_harvest'){
    assert.deepEqual(space.garden.active,{species:'lemon',care:4,health:80});
    assert.equal(space.garden.journal.lemon.charNote,args.comment);
    assert.equal(space.garden.journal.lemon.user,'private journal');
  }
  assert.deepEqual(errors,[]);
});
