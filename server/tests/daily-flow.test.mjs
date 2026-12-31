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

import Fastify from 'fastify';
import {registerAccounts} from '../dist/core/accounts.js';

function lastReceipt(protocol,packet){
  if(protocol==='openai-compatible')return JSON.parse(packet.messages.findLast(m=>m.role==='tool').content);
  if(protocol==='gemini-native')return packet.contents.flatMap(item=>item.parts).findLast(p=>p.functionResponse).functionResponse.response;
  return JSON.parse(packet.messages.flatMap(m=>m.content).findLast(p=>p.type==='tool_result').content);
}

for(const [protocol,mode] of [
  ['openai-compatible','inline-chat'],['openai-compatible','inline-missing'],['openai-compatible','inline-contact'],
  ['openai-compatible','inline-contact-failed'],
  ['openai-compatible','inline-contact-concurrent'],['openai-compatible','inline-contact-revoked'],['openai-compatible','retry-schedule'],
  ['openai-compatible','chat'],['anthropic-native','chat'],['gemini-native','chat'],
  ['openai-compatible','desktop'],['openai-compatible','send'],['openai-compatible','skip'],['openai-compatible','race'],['openai-compatible','retry-save'],['openai-compatible','revoke'],['openai-compatible','reject']
])test(mode==='desktop'?'Desktop note planning bills one request on an empty day and none for an existing note':
  protocol+' '+mode+' MCP generates only authorized days with a verified receipt or deferred action',async t=>{
  const idle=mode==='send'||mode==='skip'||mode.startsWith('inline-contact');
  const inline=mode.startsWith('inline-');
  let revoke=false;
  const root=realpathSync(mkdtempSync(join(tmpdir(),'cr-'))),business=join(root,'b');
  mkdirSync(business);
  await initialize(business);
  const authority=await openAuthority(business);
  const repository=new ConfigRepository(join(root,'models.sqlite3'));
  const base='https://model.example.test/v1/';
  repository.approve(base,repository.read().revision);
  const id=repository.save({base,protocol,label:'synthetic',model:'synthetic',key:'fixture-phone-key',parameters:{}},repository.read().revision);
  repository.activate(id,repository.read().revision);
  const origin='https://phone.example',host='phone.example',pool=new Agent({keepAlive:true,maxSockets:4});
  const identity=Fastify();
  let code,cookie='';
  const accounts=registerAccounts(identity,{file:':memory:',origin,deliver:async(_email,_purpose,value)=>{code=value},
    dailyState:async(_owner,role,kind,day,scope)=>authority.repo.accountDailyState(role,kind,day,scope)});
  async function post(action,payload){
    const response=await identity.inject({method:'POST',url:'/api/accounts/'+action,headers:{origin,host,cookie},payload});
    assert.equal(response.statusCode,200);
    if(action==='login')cookie=response.headers['set-cookie'].split(';')[0];
    return response.json();
  }
  const email='daily-tools@example.org',credentials={username:'testdaily',password:'synthetic password'};
  await post('code',{email,purpose:'register'});
  await post('register',{...credentials,email,code});
  await post('login',credentials);
  const {id:accountId}=await post('state',{});
  authority.repo.dailyAvailable=(...args)=>accounts.dailyAvailable(accountId,...args);
  const packets=[],generated=[],errors=[],paths=[];
  const plan=inline?[]:[{name:'use_package',args:{packages:idle?['diary']:['activity','diary']}}];
  const schedule=['00','05','08','11','14','17','20','23'].map(h=>h+':00 walk').join('\n');
  const transport=async(url,input)=>{
    if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
    const body=JSON.parse(input.body.toString()),raw=JSON.stringify(body);
    const diary=raw.includes('short first-person diary'),routine=raw.includes('full schedule for the supplied');
    if(diary||routine){
      generated.push({diary,raw});
      if(revoke==='app')authority.repo.appGrants(true).remove('a','character.schedule.read');
      else if(revoke){
        const repo=authority.repo,char=repo.get('char','a');
        repo.save('char','a',char.revision,{permissions:{11:true,12:false}},randomUUID(),randomUUID());
      }
      const text=diary?'那天我们看了云。':mode==='reject'?'incomplete schedule':schedule;
      return new Response(mock(protocol,false,false,false,{text}),{headers:{'content-type':'application/json'}});
    }
    const index=packets.length,step=plan[index];
    packets.push(body);
    if(mode==='desktop'){
      const text=JSON.stringify({publishAt:'00:00',text:'Synthetic note from provider'});
      return new Response(mock(protocol,false,false,false,{text}),{headers:{'content-type':'application/json'}});
    }
    if(mode.startsWith('inline-contact')){
      if(mode==='inline-contact-concurrent')assert.equal(await page.evaluate(()=>{
        const {state,saveFixture}=globalThis.flow;
        state.notes=[{id:'separate',body:'Unrelated note'}];
        return saveFixture();
      }),true);
      const text=JSON.stringify({decision:'send',text:'想起云朵了。',action:{name:step.name,arguments:step.args}});
      return new Response(mock(protocol,false,false,false,{text}),{headers:{'content-type':'application/json'}});
    }
    const decision=mode==='send'?{decision:'send',text:'想起云朵了。'}:{decision:'skip'};
    const response=mock(protocol,!idle,!!step,false,{...step,id:'c'+index,text:JSON.stringify(idle?decision:{reply:'我想起那天的云了。'})});
    return new Response(response,{headers:{'content-type':idle?'application/json':'text/event-stream'}});
  };
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  // Use an isolated account-mode core with its normal model transport injection point.
  const app=createCore({port:8765,bootstrap:randomUUID(),authority,repository,accountId,
    ...(['chat','reject','send','skip'].includes(mode)&&{syntheticLegacyTurns:true}),
    accountActive:()=>true,accountClaim:()=>true,chat:{transport,approveAddress:async()=>{}},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  let browser,context,second;
  let disposeRoute,disposeSecond;
  t.after(async()=>{
    await disposeSecond?.();await disposeRoute?.();await browser?.close();pool.destroy();await identity.close();await app.close();
    rmSync(root,{recursive:true,force:true});
  });
  await app.listen({path:socketPath});
  browser=await chromium.launch();
  // Exercise the morning interaction without moving the browser ahead of server-issued grants.
  const offset=(9-new Date().getUTCHours()+36)%24-12;
  const timezoneId=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
  context=await browser.newContext({timezoneId,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const routePage=async route=>{
    const info=route.request(),url=new URL(info.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/account-client.js')return route.fulfill({contentType:'text/javascript',body:accountClient});
    if(url.pathname==='/api/v1/b2/sense')return route.fulfill({json:{paired:false}});
    if(url.pathname.startsWith('/api/accounts/')){
      const response=await identity.inject({method:'POST',url:url.pathname,
        headers:{origin,host,cookie,'x-sp-account':info.headers()['x-sp-account']},payload:info.postDataJSON()});
      return route.fulfill({status:response.statusCode,json:response.json()});
    }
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
    if(mode==='inline-contact-revoked'&&url.pathname.endsWith('/account-wake')&&result.status===200){
      const repo=authority.repo,row=repo.get('char','a'),data=JSON.parse(row.payload);
      data.permissions[0]=false;
      repo.save('char','a',row.revision,data,randomUUID(),randomUUID());
    }
    if(result.status>=400)errors.push([url.pathname,result.status]);
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(info.isNavigationRequest())result.body=probePhone(result.body.toString(),`
      globalThis.flow={state,contact:checkAccountContact,daily:requestCharacterDaily,plan:refreshPlannedDesktopNote,
        failDiarySave:()=>{
          const original=probe.saveState;
          probe.saveState=async options=>{
            if(!options?.dailyUpdate)return original(options);
            probe.saveState=original;
            return false;
          };
        },saveFixture:async()=>{
        const prior=probe.desktopPlanBusy;
        probe.desktopPlanBusy=true;
        try{return await save()}finally{probe.desktopPlanBusy=prior}
      },open:async()=>{go('profile','a');await restoreAppToolBinding('a',true)},chat:()=>go('chat','a'),
      saved:()=>!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave,grant:changeAppToolPermission};
      `);
    await route.fulfill(result);
  };
  disposeRoute=await routeGateway(context,routePage);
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
    await page.waitForFunction(()=>!!globalThis.flow);
  };
  await load();


  // Keep model grants on the real clock. Seed only the note and its ledger a day earlier.
  const sampleAt=Date.now()-(mode==='desktop'?86400000:0);
  const noteClock=mode==='desktop'?t.mock.method(authority.repo.life,'noteNow',()=>sampleAt):undefined;
  const dates=await page.evaluate(async ({idle,sampleAt})=>{
    const {flow}=globalThis;
    flow.state.settings.behavior4=true;
    flow.state.desktopNotes=[{roleId:'a',author:'synthetic',text:'sample',createdAt:sampleAt}];
    flow.state.roles.push({id:'a',name:'synthetic',permissions:{0:idle,11:!idle,12:true}},{id:'b',name:'other',permissions:{11:true,12:true}});
    const dates=[];
    let toWithdraw;
    for(const age of [0,7,8,3,4,5]){
      const d=new Date();
      d.setDate(d.getDate()-age);
      dates.push([d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'));
      if(!age)continue;
      flow.state.messages.push({role:age===3?'b':'a',id:globalThis.crypto.randomUUID(),author:'user',createdAt:d.getTime(),
        text:age===7?'第七天的云朵':age===3?'private other':'data day '+age});
      if(age===4)toWithdraw=flow.state.messages.at(-1);
    }
    if(!await flow.saveFixture())throw Error('fixture failed');
    // Exercise the ordinary sender-only withdrawal path, including its revision check.
    Object.assign(toWithdraw,{revoked:true,text:''});
    if(!await flow.saveFixture())throw Error('fixture withdrawal failed');
    await flow.open();
    const input=globalThis.document.querySelector('[data-app-permission="character.schedule.read"]');
    if(!input.checked){input.checked=true;await flow.grant(input);}
    if(!input.checked)throw Error('grant failed');
    flow.chat();
    const owner=globalThis.document.querySelector('meta[name=snow-account]').content;
    globalThis.localStorage.setItem('snow.device.v1.'+owner+'.text',JSON.stringify({active:['mock'],mock:{}}));
    return dates;
  },{idle,sampleAt});
  const [today,day,old,other,revoked,eligible]=dates;
  if(mode==='desktop'){
    await page.evaluate(at=>globalThis.flow.plan(at),sampleAt);
    assert.equal(packets.length,0);
    assert.deepEqual(repository.bill.list(),[]);
    await page.evaluate(async()=>{
      const {flow}=globalThis;
      flow.state.desktopNotes=[];
      Object.assign(flow.state.roles[0],{bs:'night shift at a remote observatory'+'星'.repeat(16001)+'dawn shift ends',prompt:'A'.repeat(4050)+'always address as Nebula'});
      delete flow.state.desktopNotePlan;
      if(!await flow.saveFixture())throw Error('fixture failed');
    });
    // Removing the sample cannot reset the cooldown. Exercise a genuinely empty day.
    assert.equal(authority.repo.life.noteWindow('a','desktop',timezoneId).available,false);
    noteClock.mock.restore();
    assert.equal(authority.repo.life.noteWindow('a','desktop',timezoneId).available,true);
    const notes=await page.evaluate(async()=>{
      const {flow}=globalThis;
      await flow.plan(Date.now());
      await flow.plan(Date.now());
      return flow.state.desktopNotes.map(note=>note.text);
    });
    assert.deepEqual(errors,[]);
    assert.deepEqual(notes,['Synthetic note from provider']);
    assert.equal(packets.length,1);
    const noteProfile=packets[0].messages.find(message=>message.content.startsWith('Persona\n'));
    assert.match(noteProfile.content,/night shift at a remote observatory/);
    assert.match(noteProfile.content,/dawn shift ends/);
    assert.match(noteProfile.content,/always address as Nebula/);
    const records=repository.bill.list();
    assert.deepEqual(records.map(r=>[r.scene,r.role,r.source,r.status]),[['desktop-note-plan','synthetic','app','ok']]);
    assert.equal(JSON.stringify(records).includes('Synthetic note from provider'),false);
    return;
  }
  if(mode==='retry-save'||mode==='retry-schedule'){
    const kind=mode==='retry-save'?'diary':'schedule';
    await page.evaluate(()=>globalThis.flow.failDiarySave());
    const write=async source=>{
      const ack=page.waitForResponse(response=>response.url().endsWith('/token-bill/result'));
      const result=await page.evaluate(({source,day,kind})=>{
        const {flow}=globalThis;
        return flow.daily(flow.state.roles.find(r=>r.id==='a'),kind,day,source,()=>{});
      },{source,day:kind==='schedule'?today:day,kind});
      assert.equal((await ack).status(),200);
      return result.status;
    };
    assert.equal(await write('manual'),'unsaved');
    const before=repository.bill.list();
    assert.deepEqual(before.map(r=>[r.scene,r.source,r.status,r.outcome]),[['character-'+kind,'manual','ok','save_failed']]);
    assert.equal(await write('pending'),'saved');
    assert.equal(generated.length,1);
    assert.deepEqual(repository.bill.list(),[{...before[0],outcome:'saved'}]);
    assert.deepEqual(errors,[]);
    return;
  }
  if(mode==='revoke'){
    revoke='app';
    const outcome=await page.evaluate(day=>{
      const {flow}=globalThis;
      return flow.daily(flow.state.roles.find(r=>r.id==='a'),'diary',day,'mcp',()=>{});
    },day);
    assert.equal(generated.length,1);
    assert.equal(outcome.created,false);
    assert.deepEqual(authority.repo.accountDailyTargets('a',timezoneId,Date.now()),{diary:[],schedule:[]});
    assert.equal(authority.repo.db.prepare("SELECT COUNT(*) AS n FROM role_diaries WHERE role_id='a'").get().n,0);
    const archives=authority.repo.db.prepare("SELECT COUNT(*) AS n FROM library_archive WHERE id LIKE 'model-output:character-diary:%'").get();
    assert.equal(archives.n,0,'App revocation must discard the model output as well as the diary entry');
    assert.deepEqual(errors,[]);
    return;
  }
  if(mode==='race'){
    second=await browser.newContext({timezoneId,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    disposeSecond=await routeGateway(second,routePage);
    const otherPage=await second.newPage();
    const openOther=async()=>{
      await otherPage.goto(origin);
      await otherPage.waitForFunction(()=>!!globalThis.flow);
      await otherPage.evaluate(()=>{
        const owner=globalThis.document.querySelector('meta[name=snow-account]').content;
        globalThis.localStorage.setItem('snow.device.v1.'+owner+'.text',JSON.stringify({active:['mock'],mock:{}}));
      });
    };
    await openOther();
    const write=(tab,date,source='mcp')=>tab.evaluate(async({date,source})=>{
      const {flow}=globalThis;
      return flow.daily(flow.state.roles.find(r=>r.id==='a'),'diary',date,source,()=>{});
    },{date,source});
    const result=await Promise.all([write(page,day),write(otherPage,eligible)]);
    assert.deepEqual(result.map(x=>x.status).sort(),['quota','saved']);
    assert.equal(generated.length,1);
    const saved=result.find(r=>r.created)?.day;
    assert.ok(saved===day||saved===eligible);
    await openOther();
    assert.equal((await write(otherPage,saved,'manual')).created,false);
    assert.equal((await write(otherPage,saved===day?eligible:day)).status,'quota');
    assert.equal(generated.length,1);
    revoke=true;
    const blocked=await write(otherPage,old,'manual');
    assert.equal(blocked.created,false);
    assert.equal(generated.length,2);
    await load();
    assert.deepEqual(await page.evaluate(()=>globalThis.flow.state.roles.find(r=>r.id==='a').chatDaily.diaries.map(d=>d.day)),[saved]);
    assert.deepEqual(authority.repo.accountDailyTargets('a',timezoneId,Date.now()).diary,[]);
    const archive=authority.repo.db.prepare("SELECT COUNT(*) AS n FROM library_archive WHERE id LIKE 'model-output:character-diary:%'").get();
    assert.equal(archive.n,1,'A revoked or discarded diary must not be written to the model-output archive');
    assert.deepEqual(errors,[]);
    return;
  }
  if(idle){
    plan.push({name:'generate_character_diary',args:{day,...(inline&&{text:'那天我们看了云。'})}});
    const failSave=mode==='inline-contact-failed';
    if(failSave)await page.evaluate(()=>globalThis.flow.failDiarySave());
    const ack=inline?page.waitForResponse(response=>response.url().endsWith('/token-bill/result')):undefined;
    await page.evaluate(async()=>{
      const {flow}=globalThis;
      Object.assign(flow.state.settings,{toggle0:true,interval:1});
      flow.state.messages.push({id:globalThis.crypto.randomUUID(),role:'a',author:'user',text:'今天有点想念那片云。',createdAt:Date.now()-120000});
      if(!await flow.saveFixture())throw Error('fixture failed');
      await flow.contact();
    });
    if(inline){
      assert.equal((await ack).status(),200);
      if(mode==='inline-contact-concurrent')assert.equal((await ack).request().postDataJSON().outcome,'saved');
      if(failSave||mode==='inline-contact-revoked'){
        await load();
        const delivered=await page.evaluate(()=>({
          messages:globalThis.flow.state.messages.filter(m=>m.kind==='proactive').length,
          diaries:globalThis.flow.state.roles.find(r=>r.id==='a').chatDaily?.diaries?.length??0
        }));
        assert.deepEqual(delivered,{messages:0,diaries:0});
        assert.equal(packets.length,1);
        assert.deepEqual(generated,[]);
        assert.deepEqual(repository.bill.list().map(row=>row.outcome),['save_failed']);
        assert.deepEqual(errors,[]);
        return;
      }
      await page.waitForFunction(()=>globalThis.flow.state.roles.find(r=>r.id==='a').chatDaily?.diaries?.length===1);
      await load();
      assert.deepEqual(await page.evaluate(()=>globalThis.flow.state.messages.filter(m=>m.kind==='proactive').map(m=>m.text)),['想起云朵了。']);
      const saved=await page.evaluate(()=>globalThis.flow.state.roles.find(r=>r.id==='a').chatDaily.diaries);
      if(mode==='inline-contact-concurrent')assert.equal(await page.evaluate(()=>globalThis.flow.state.notes[0].body),'Unrelated note');
      assert.deepEqual(saved.map(({day,text})=>[day,text]),[[day,'那天我们看了云。']]);
      assert.equal(packets.length,1);
      assert.deepEqual(generated,[]);
      assert.deepEqual(repository.bill.list().map(row=>row.scene),['account-wake']);
      assert.deepEqual(errors,[]);
      return;
    }
    assert.equal(packets.length,3);
    assert.match(JSON.stringify(packets[2]),/pending_delivery/);
    if(mode==='send'){
      await page.waitForFunction(()=>globalThis.flow.state.roles.find(r=>r.id==='a').chatDaily?.diaries?.length===1);
      assert.equal(generated.length,1);
      assert.match(generated[0].raw,/第七天的云朵/);
    }else assert.equal(generated.length,0);
    await load();
    const result=await page.evaluate(()=>({
      messages:globalThis.flow.state.messages.filter(m=>m.kind==='proactive').length,
      days:globalThis.flow.state.roles.find(r=>r.id==='a').chatDaily?.diaries?.map(d=>d.day)??[]
    }));
    assert.deepEqual(result,mode==='send'?{messages:1,days:[day]}:{messages:0,days:[]});
    const calls=repository.bill.list();
    assert.equal(calls.length,packets.length+generated.length);
    const decision=calls.find(row=>row.scene==='account-wake');
    assert.equal(decision.outcome,mode==='send'?'saved':'skipped');
    assert.equal(decision.role,'synthetic');
    if(mode==='send')assert.equal(calls.find(row=>row.scene==='character-diary').outcome,'saved');
    assert.deepEqual(errors,[]);
    return;
  }
  if(inline){
    const missing=mode==='inline-missing';
    plan.push({name:'generate_character_diary',args:{day,...(!missing&&{text:'那天我们看了云。'}),replyAfterSuccess:'我把云朵记下了。'}});
    await page.locator('#chatForm textarea[name=message]').fill('把那天的云写进日记。');
    await page.locator('#chatForm .chat-send[type=submit]').click();
    if(missing)await page.locator('[data-action="retryChat"]').waitFor();
    else await page.waitForFunction(()=>globalThis.flow.saved()&&globalThis.flow.state.messages.some(m=>m.author==='char'));
    await load();
    const result=await page.evaluate(()=>({
      replies:globalThis.flow.state.messages.filter(m=>m.author==='char').map(m=>m.text),
      entries:globalThis.flow.state.roles.flatMap(r=>(r.chatDaily?.diaries??[]).map(d=>[r.id,d.day,d.text]))
    }));
    assert.deepEqual(result.replies,missing?[]:['我把云朵记下了。']);
    assert.deepEqual(result.entries,missing?[]:[['a',day,'那天我们看了云。']]);
    assert.equal(packets.length,1);
    assert.deepEqual(generated,[]);
    assert.equal(paths.filter(path=>path.endsWith('/private-chat')).length,1);
    assert.equal(paths.some(path=>path.includes('/language/character-')),false);
    assert.deepEqual(repository.bill.list().map(row=>row.scene),['private-chat']);
    const offered=JSON.stringify(packets[0].tools);
    assert.match(offered,/generate_character_diary/);
    assert.doesNotMatch(offered,/use_package/);
    for(const date of [old,other,revoked])assert.ok(!offered.includes(date),date);
    assert.deepEqual(errors,[]);
    return;
  }
  plan.push({name:'generate_character_diary',args:{day}},{name:'generate_character_schedule',args:{day:today}});
  await page.locator('#chatForm textarea[name=message]').fill('看过的云有什么让你想记住的吗？');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await page.waitForFunction(()=>globalThis.flow.saved()&&globalThis.flow.state.messages.some(m=>m.author==='char')).catch(error=>{
    throw Error(JSON.stringify({offers:packets.map(p=>p.tools?.map(t=>t.function?.name||t.name||t.functionDeclarations?.map(d=>d.name))),
      generated:generated.length,errors,paths:paths.slice(-12)}),{cause:error});
  });
  assert.equal(packets.length,4);
  assert.equal(generated.length,2);
  const offered=JSON.stringify(packets[1].tools);
  for(const name of ['get_character_schedule','read_character_diary','generate_character_schedule','generate_character_diary'])assert.ok(offered.includes(name),name);
  assert.ok(offered.includes(day)&&offered.includes(today)&&offered.includes(eligible));
  for(const date of [old,other,revoked])assert.ok(!offered.includes(date),date);
  assert.match(generated[0].raw,/第七天的云朵/);
  assert.doesNotMatch(generated[0].raw,/data day|private other|看过的云有什么/);
  assert.doesNotMatch(generated[1].raw,/private other/);
  assert.ok(generated[0].diary&&!generated[1].diary);
  assert.deepEqual(lastReceipt(protocol,packets[2]),{status:'saved',day});
  assert.deepEqual(lastReceipt(protocol,packets[3]),{status:mode==='reject'?'unavailable':'saved',day:today});
  for(const packet of packets.slice(-2)){
    assert.match(JSON.stringify(packet),/saved/);
    assert.doesNotMatch(JSON.stringify(packet),/那天我们看了云。|23:00 walk/);
  }
  assert.ok(paths.includes('/api/v1/b2/language/character-diary'));
  assert.ok(paths.includes('/api/v1/b2/language/character-schedule'));
  await load();
  const bill=await page.evaluate(()=>globalThis.SnowPhoneModelClient.modelSettings('/token-bill'));
  assert.equal(bill.rows.length,packets.length+generated.length);
  assert.ok(bill.rows.every(row=>row.role==='synthetic'&&row.alias==='synthetic'&&row.bytes>0));
  assert.doesNotMatch(JSON.stringify(bill),/synthetic password|fixture-phone-key|云朵|看过|model.example|private other|Bearer/u);
  const chat=bill.rows.filter(row=>row.scene==='private-chat');
  assert.equal(new Set(chat.map(row=>row.task)).size,1);
  assert.deepEqual(chat.map(row=>row.round),[4,3,2,1]);
  assert.equal(chat[0].outcome,'saved');
  const diary=bill.rows.find(row=>row.scene==='character-diary');
  assert.equal(diary.source,'mcp');
  assert.equal(diary.outcome,'saved');
  if(mode==='chat'&&protocol==='openai-compatible'){
    await page.locator('#dock [data-go="settings"]').click();
    await page.locator('#view .page-heading [data-settings-menu]').click();
    await page.locator('.sp-drawer[open] [data-hub-page="tokenBill"]').click();
    const entries=page.locator('[data-bill-entry]');
    await entries.first().waitFor();
    assert.equal(await entries.count(),6);
    await page.locator('[data-bill-function]').selectOption('character-diary');
    assert.equal(await entries.count(),1);
    assert.match(await entries.first().innerText(),/synthetic/);
    assert.doesNotMatch(await entries.first().innerText(),/云朵|看过|fixture-phone-key/);
    await page.locator('.sp-top [data-action="back"]').click();
    await page.locator('#view .page-heading [data-action="back"]').click();
    await page.locator('#dock [data-go="settings"]').waitFor();
  }
  assert.equal(bill.rows.find(row=>row.scene==='character-schedule').outcome,mode==='reject'?'invalid':'saved');
  const records=await page.evaluate(()=>globalThis.flow.state.roles.filter(r=>r.id==='a'||r.id==='b').map(r=>r.chatDaily));
  assert.equal(records[0].diaries.length,1);
  assert.equal(records[0].diaries[0].day,day);
  assert.equal(records[0].diaries[0].text,'那天我们看了云。');
  if(mode==='reject'){
    assert.ok(!records[0].schedule);
    assert.equal(authority.repo.db.prepare("SELECT COUNT(*) AS n FROM library_archive WHERE id LIKE 'model-output:character-schedule:%'").get().n,0);
  }else{
    assert.equal(records[0].schedule.day,today);
    assert.equal(records[0].schedule.text,schedule);
  }
  assert.equal(records[1]?.diaries?.length??0,0);
  assert.ok(!records[1]?.schedule);
  assert.deepEqual(authority.repo.accountDailyTargets('a',timezoneId,Date.now()),{diary:[],schedule:[]});
  assert.deepEqual(errors,[]);
  if(protocol==='openai-compatible'&&mode==='chat'){
    const tooLarge=await page.evaluate(async()=>{
      const {flow}=globalThis;
      const old=new Date();old.setDate(old.getDate()-40);
      const day=[old.getFullYear(),String(old.getMonth()+1).padStart(2,'0'),String(old.getDate()).padStart(2,'0')].join('-');
      const char=flow.state.roles.find(r=>r.id==='a');
      flow.state.messages.unshift({id:globalThis.crypto.randomUUID(),role:'a',author:'user',text:'云'.repeat(9000),createdAt:old.getTime()});
      if(!await flow.saveFixture())throw Error('oversized fixture failed');
      const result=await flow.daily(char,'diary',day,'manual');
      return [result.status,char.chatDaily.diaries.length];
    });
    assert.equal(generated.length,2,'A diary without a complete turn must not reach the provider');
    assert.deepEqual(tooLarge,['too_long',1]);
    assert.equal(repository.bill.list().length,6,'No ledger entry for blocked prompts');
    assert.deepEqual(errors,[['/api/v1/b2/language/character-diary',422]]);
  }
});
