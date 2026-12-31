import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createCore} from '../dist/core/app.js';
import {randomUUID} from 'node:crypto';
import {ConfigRepository} from '../dist/b2/repository.js';
import {backgroundTick} from '../dist/core/wake-worker.js';
import {ModelQueue} from '../dist/core/account-jobs.js';
import {wakeService} from '../dist/core/wake-service.js';
import {mock} from './sdk-provider.mjs';
import {account,origin,routeAccount} from './web-account-fixture.mjs';

for(const [fixed,split] of [[true,false],[false,false],[false,true]])test('account wake path from a private reply survives a reload without replay, fixed='+fixed+', split='+split,async t=>{
  const now=Date.parse('2026-06-06T03:00:00Z'),protocol='openai-compatible';
  t.mock.timers.enable({apis:['Date'],now});
  const root=await mkdtemp(join(tmpdir(),'wake-flow-'));
  let browser,channel,app;
  t.after(async()=>{
    try{await channel?.close();}
    finally{
      await browser?.close();
      await app?.close();
      await rm(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const secret='fixture-synthetic-text-key';
  const probes=[],packets=[],note='Check how the rehearsal went.',reply='See you in a minute.',follow='How was rehearsal?';
  const transport=async(_url,request)=>{
    assert.equal(request.beforeSend(),true);
    const packet=JSON.parse(request.body.toString());
    assert.equal(request.headers.Authorization,'Bearer '+secret);
    if(packet.messages?.length===1&&packet.messages[0].content==='Reply with OK.'){
      probes.push(packet.messages);
      return Response.json({choices:[{finish_reason:'stop',message:{content:'OK'}}]});
    }
    packets.push(packet);
    if(packet.stream){
      const args={reply:[reply],wakeControl:{action:'schedule',afterMinutes:1,note}};
      return new Response(mock(protocol,true,true,false,{name:'finish_private_reply',id:'schedule-1',args}),
        {headers:{'content-type':'text/event-stream'}});
    }
    return new Response(mock(protocol,false,false,false,{text:JSON.stringify({decision:'send',text:split?[follow,'Break a leg!']:follow})}),
      {headers:{'content-type':'application/json'}});
  };
  const target=await account(root,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    settings:{toggle0:fixed,interval:1440,behavior4:true,replies2:split,maxReplies:2},messages:[]},options=>{
    const models=options.repository,base='https://provider.example/v1/';
    models.approve(base,0);
    models.activate(models.save({base,key:secret,label:'Offline',model:'Test',protocol,parameters:{}},1),2);
    return createCore({...options,chat:{...options.chat,transport}});
  });
  app=target.app;
  const repo=target.authority.repo,wake=wakeService(repo);
  const status=()=>wake.configure({role:'a'});
  const rows=()=>repo.conversations.list('a',10).items.map(row=>row.profile);
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
  channel=await routeAccount(context,target.socketPath);
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  const sent=[];
  page.on('pageerror',error=>channel.failures.push(error.message));
  page.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(path.endsWith('/private-chat')||path.endsWith('/account-wake'))sent.push(path.split('/').at(-1));
  });
  const q=selector=>page.locator(selector);
  const enter=async()=>{
    await q('#dock [data-go=messages]').click();
    await q('[data-role=a][data-go=chat]').click();
  };
  const grant=async names=>{
    for(const field of names)await q('.wake-page [name='+field+']').check();
    await q('.wake-page button[type=submit]').click();
    await q('.wake-page output').getByText(/^(已保存|Saved)$/).waitFor();
  };
  const openSettings=async()=>{
    await q('#dock [data-go=settings]').click();
    await q('[data-go=general]').click();
    await q('#coreGeneralParameters:not([data-model-id=""])').waitFor({state:'attached'});
    await page.getByText(/^(主动唤醒|Proactive wake-up)$/).click();
    await q('[data-go=wakeSettings]').click();
    await q('.wake-page[aria-busy=false] form').waitFor();
  };
  await page.clock.setFixedTime(new Date(now));
  await page.goto(origin);
  await openSettings();
  await grant(['enabled']);
  await q('[data-go=wakeRole][data-role=a]').click();
  await grant(['enabled','plan','rhythm']);
  assert.equal(wake.enabled('a'),true);
  await page.reload();
  await enter();
  await q('#chatForm textarea[name=message]').fill('I am heading to rehearsal.');
  await q('#chatForm .chat-send').click();
  await q('#thread').getByText(reply,{exact:true}).waitFor();
  assert.deepEqual(status().view.pending.map(p=>[p.at,p.note]),[[now+60000,note]]);
  assert.equal(packets.length,1);
  assert.doesNotMatch(await q('#thread').innerText(),/Check how the rehearsal went|wakeControl/);
  await q('#view .back-key').first().click();
  await q('[data-role=a][data-go=chat]').waitFor();

  const due=page.waitForResponse('**/api/v1/b2/timed-work');
  t.mock.timers.tick(61000);
  await page.clock.setFixedTime(new Date(now+61000));
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
  assert.ok((await (await due).json()).tasks.some(task=>task.role==='a'&&task.kind==='idle'));
  await q('.incoming-card').getByText(follow,{exact:true}).waitFor();
  assert.deepEqual(sent,['private-chat','account-wake']);
  assert.equal(packets.length,2);
  assert.ok(JSON.stringify(packets[1]).includes(note));
  assert.equal(packets[1].max_tokens,undefined);
  assert.deepEqual(status().view.pending,[]);
  assert.equal(status().usage.requests,1);
  assert.deepEqual(rows().map(m=>m.text),['I am heading to rehearsal.',reply,follow,...(split?['Break a leg!']:[])]);
  assert.equal(rows().at(-1).kind,'proactive');
  const saved=repo.watermark();
  await page.reload();
  await enter();
  await q('#thread').getByText(follow,{exact:true}).waitFor();
  const check=page.waitForResponse('**/api/v1/b2/timed-work');
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
  assert.equal((await (await check).json()).tasks.some(task=>task.kind==='idle'),false);
  assert.equal(await q('#thread').getByText(follow,{exact:true}).count(),1);
  if(split)assert.equal(await q('#thread').getByText('Break a leg!',{exact:true}).count(),1);
  assert.deepEqual(repo.watermark(),saved);
  assert.deepEqual(sent,['private-chat','account-wake']);
  assert.equal(packets.length,2);

  // No background worker is running in this isolated core. The control and storage
  // path still uses the real server, including authorization of the active text credential.
  await page.reload();
  await openSettings();
  const key=q('.wake-page [name=key], .wake-page [name=keyMode]');
  assert.equal(await key.count(),0);
  assert.equal(await q('.wake-page [name=authorizeKey]').isChecked(),false);
  const authorized=page.waitForRequest(r=>r.url().endsWith('/wake-v2')&&r.postDataJSON()?.authorizeKey);
  await grant(['background','authorizeKey']);
  assert.deepEqual(probes,[[{role:'user',content:'Reply with OK.'}]]);
  const posted=(await authorized).postDataJSON();
  assert.equal(posted.authorizeKey,'shared');
  assert.ok(!('key' in posted));
  assert.equal(status().keyMode,'shared');
  assert.equal(status().hasKey,true);
  assert.equal(status().settings.background,true);
  assert.equal(await key.count(),0);
  await page.reload();
  await openSettings();
  assert.equal(await key.count(),0);
  assert.equal((await page.content()).includes(secret),false);
  assert.equal(JSON.stringify(await context.storageState({indexedDB:true})).includes(secret),false);
  await q('.wake-page [name=background]').uncheck();
  const revoked=page.waitForRequest(r=>r.url().endsWith('/wake-v2')&&r.postDataJSON()?.key==='');
  await grant(['removeKey']);
  assert.ok(!('authorizeKey' in (await revoked).postDataJSON()));
  assert.equal(status().settings.background,false);
  assert.equal(status().keyStored,false);
  assert.equal(probes.length,1);
  assert.deepEqual(repo.watermark(),saved);
  assert.deepEqual(sent,['private-chat','account-wake']);
  assert.equal(packets.length,2);
});

test('closing the last real page allows one background wake, shown once when chat reopens',async t=>{
  const now=Date.parse('2026-06-06T03:00:00Z'),base='https://local-model.example/v1/',protocol='openai-compatible';
  const foreground='fixture-only-foreground';
  const note='Check on the seedlings.',text='How are the new seedlings doing?';
  const root=await mkdtemp(join(tmpdir(),'wake-closed-page-'));
  t.mock.timers.enable({apis:['Date'],now});
  let app,browser,channel;
  t.after(async()=>{
    try{await channel?.close();}
    finally{
      await browser?.close();
      await app?.close();
      await rm(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const packets=[],models=new ConfigRepository(':memory:',true);
  models.approve(base,0);
  const id=models.save({base,key:foreground,model:'Fixture',label:'Synthetic',protocol,parameters:{contextWindow:16384}},1);
  models.activate(id,2);
  const transport=async(_url,request)=>{
    assert.equal(request.beforeSend(),true);
    packets.push({shared:request.headers.Authorization==='Bearer '+foreground,
      containsNote:request.body.toString().includes(note)});
    return new Response(mock(protocol,false,false,false,{text:JSON.stringify({decision:'send',text,heart:{first:'I feel hopeful.',third:'He smiles.'}})}),
      {headers:{'content-type':'application/json'}});
  };
  const target=await account(root,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    settings:{toggle0:true,interval:1440},messages:[]},options=>{
    options.repository.close();
    return createCore({...options,repository:models,chat:{...options.chat,transport}});
  });
  app=target.app;
  const repo=target.authority.repo,wake=wakeService(repo),anchor=randomUUID();
  const rows=()=>repo.conversations.list('a',10).items.map(m=>m.profile);
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:anchor,
    profile:{role:'a',author:'user',id:anchor,text:'I planted seeds.',turnId:randomUUID(),createdAt:now}}]});
  await models.device.run([{id,base,protocol,key:foreground}],()=>wake.configure({role:'a',
    settings:{enabled:true,background:true,dailyRequests:2,dailyTokens:100000,quietStart:'',quietEnd:'',zone:'Asia/Hong_Kong'},
    grants:{enabled:true,rhythm:true,plan:true}},false,true));
  assert.equal(wake.turn('a').complete({action:'mode',mode:'silent',minutes:120,reason:'No natural wakes'}),true);
  assert.equal(wake.turn('a').complete({action:'schedule',afterMinutes:1,note}),true);
  const queue=new ModelQueue(),signal=new AbortController().signal;
  const pulse=()=>backgroundTick({repo,models,transport},queue,()=>true,signal);
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
  channel=await routeAccount(context,target.socketPath);
  const calls=[];
  context.on('request',req=>{
    if(new URL(req.url()).pathname.endsWith('/account-wake'))calls.push('foreground');
  });
  const open=async()=>{
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>channel.failures.push(error.message));
    await page.clock.setFixedTime(new Date(Date.now()));
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-role=a][data-go=chat]').click();
    await page.locator('#thread').getByText('I planted seeds.',{exact:true}).waitFor();
    const checked=page.waitForResponse('**/api/v1/b2/timed-work');
    await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
    assert.equal((await (await checked).json()).tasks.some(job=>job.kind==='idle'),false);
    return page;
  };
  const first=await open();
  assert.equal(await first.getByText(text,{exact:true}).count(),0);
  await first.close();
  assert.equal(context.pages().length,0);
  t.mock.timers.tick(61000);
  await pulse();
  assert.equal(packets.length,0,'the last foreground heartbeat is still valid');
  t.mock.timers.tick(15000);
  await pulse();
  await pulse();
  assert.deepEqual(packets,[{shared:true,containsNote:true}]);
  assert.deepEqual(rows().map(m=>m.text),['I planted seeds.',text]);
  assert.equal(rows().at(-1).kind,'proactive');
  const saved=repo.watermark();
  const next=await open();
  const message=next.locator('#thread').getByText(text,{exact:true});
  await message.waitFor();
  assert.equal(wake.heart('a').first,'I feel hopeful.');
  await pulse();
  await next.locator('.wake-heart').waitFor();
  assert.equal(await next.locator('.wake-heart').count(),1,'a proactive thought survives reopening');
  assert.equal(await message.count(),1);
  assert.deepEqual(calls,[]);
  assert.equal(packets.length,1);
  assert.deepEqual(repo.watermark(),saved);
  assert.deepEqual(wake.configure({role:'a'}).view.pending,[]);
  assert.equal(wake.configure({role:'a'}).usage.requests,1);
});
