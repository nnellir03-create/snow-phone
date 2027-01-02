import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openAccount,origin} from './web-account-fixture.mjs';
import {mock} from './sdk-provider.mjs';
import {createCore} from '../dist/core/app.js';
import {MemoryPulse} from '../dist/core/memory-pulse.js';
import {memoryPromptsV1} from '../dist/prompts.js';

const fact='The Cedar lantern belongs in locker Kestrel-72.';
const title='Cedar lantern';
const query='I am packing the Cedar lantern for the ferry.';
const protocol='openai-compatible';
const base='https://synthetic.example/v1/';
const key='synthetic-only';

test('Account memory agent • saved private turns → scheduled lookup → verified provider context → reopened reply receipt',async t=>{
  const out=process.env.SNOW_MEMORY_EVIDENCE;
  if(out)await mkdir(out,{recursive:true});
  const pulse=new MemoryPulse(),chat=[],organize=[],turns=[];
  let scan,user,model;
  t.after(()=>pulse.close());
  const transport=async(_url,request)=>{
    if(request.beforeSend&&!request.beforeSend())throw Error('cancelled');
    const packet=JSON.parse(request.body.toString());
    let input,answer;
    try{input=JSON.parse(packet.messages.at(-1).content)}catch{/* Ordinary private chat */}
    if(Array.isArray(input?.messages)){
      organize.push(input);
      const source=input.messages.find(m=>m.text===fact);
      answer=organize.length===1?{lookup:'Cedar'}:{main:null,new:[{title,content:fact,domain:'fact',
        sources:[source.id],importance:7,tags:[],folder:'Travel'}],update:[],merge:[],links:[]};
    }else{
      chat.push(packet.messages);
      answer={reply:'All set for trip '+chat.length+'.'};
    }
    return new Response(mock(protocol,packet.stream,false,false,{text:JSON.stringify(answer)}),
      {headers:{'content-type':packet.stream?'text/event-stream':'application/json'}});
  };
  const {page,context,authority:{repo},failures}=await openAccount(t,{
    roles:[{id:'a',name:'Robin',permissions:{13:true}},{id:'b',name:'Jamie',permissions:{13:true}}],
    user:{name:'Avery'},messages:[],settings:{systemLanguage:'zh-CN',history:0,behavior0:true,behavior1:true}
  },undefined,options=>{
    const {repository}=options;
    user=options.accountId;
    repository.approve(base,0);
    model=repository.save({base,key,protocol,label:'Demo',model:'demo',parameters:{}},1);
    repository.activate(model,2);
    return createCore({...options,chat:{...options.chat,transport},memoryScan:fn=>{scan=fn},
      memoryDispatch:id=>pulse.take(user,id)});
  });
  // A Docker network with no interfaces also reports navigator.onLine=false.
  // Simulate only the browser availability flag. All traffic stays on the fixture gateway.
  await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>true}));
  const db=repo.enableMemory(true);
  // Archive import intentionally strips the UI locale. Set this fresh account's preference explicitly.
  const revision=db.prepare("SELECT revision FROM app_records WHERE domain='remaining-app' AND id='settings'").get()?.revision??0;
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,
    value:{systemLanguage:'zh-CN',history:0,behavior0:true,behavior1:true}});
  const open=async role=>{
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.tap('#dock [data-go=messages]');
    await page.tap('[data-role='+role+']');
  };
  page.on('request',request=>{
    if(request.url().endsWith('/private-chat')&&request.method()==='POST')turns.push(request.postDataJSON());
  });
  const rows=role=>repo.conversations.list(role,50).items;
  const send=async(text,role='a',regenerate)=>{
    const n=chat.length+1;
    const reply='All set for trip '+n+'.';
    if(regenerate){
      await page.locator('#thread [data-bubble]').filter({hasText:regenerate.profile.text}).tap();
      await page.tap('[data-message=regen]');
    }else{
      await page.fill('#chatForm textarea[name=message]',text);
      await page.tap('#chatForm .chat-send[type=submit]');
    }
    await page.locator('#thread [data-bubble]').filter({hasText:reply}).waitFor();
    await page.locator('#chatForm .chat-send[type=submit]').waitFor();
    const saved=rows(role).find(r=>r.profile.text===reply);
    assert.ok(saved);
    assert.equal(saved.profile.turnId,turns.at(-1).turnId);
    assert.equal(saved.profile.attemptId,turns.at(-1).attemptId);
    assert.equal(chat.length,n);
    return saved;
  };
  const setup=role=>page.evaluate(async role=>{
    const api=globalThis.SnowPhoneModelClient;
    const ref=await api.memoryRequest('bind',{role,channel:crypto.randomUUID(),order:1});
    const action=operation=>api.memoryRequest('action',{ref,operation});
    const {settings,spaces}=await action({action:'view'});
    if(role==='a')await action({action:'spaceProfile',space:spaces.space,revision:spaces.revision,automatic:true,locked:false,markdown:'# Trips'});
    return (await action({action:'settings',value:{...settings,read:true,retrieve:true,recallRole:true,
      writeRole:true,write:true,organize:true,structure:true,review:false,automaticRecall:true,organizerAgent:true}})).effective;
  },role);
  await open('a');
  assert.deepEqual(await setup('a'),{read:true,auto:true});
  for(const text of [fact,'The weather is warm.','Lunch was lovely.','I will bring a hat.','The sky is clear.'])await send(text);
  assert.equal(rows('a').length,10);
  const source=rows('a').find(r=>r.profile.text===fact).id;
  assert.equal(scan().size,0);
  assert.equal(db.prepare("UPDATE memory_space_clock SET due=0 WHERE space='private:a' AND role_id='a'").run().changes,1);
  assert.equal(organize.length,0);
  t.mock.timers.enable({apis:['setInterval']});
  pulse.start(()=>[user],async()=>scan(),assert.fail);
  t.mock.timers.tick(60000);
  const token=await pulse.wait(user,AbortSignal.timeout(2000));
  assert.ok(token,'five completed turns should produce a dispatch');
  // Serve the gateway notification through its normal device endpoint. The
  // page still has to read its own synthetic key and POST the actual claim.
  await context.route(origin+'/api/accounts/memory-due',async route=>{
    assert.equal(route.request().headers()['x-sp-account'],user);
    await route.fulfill({json:{dispatch:await pulse.wait(user,AbortSignal.timeout(100))}});
  });
  const finished=page.waitForResponse(r=>r.url().endsWith('/account-organize')&&r.request().postDataJSON().dispatch===token,{timeout:18000});
  await page.evaluate(({user,model,key,base,protocol})=>{
    localStorage.setItem('snow.device.v1.'+user+'.text',JSON.stringify({active:[model],[model]:{id:model,key,base,protocol}}));
  },{user,model,key,base,protocol});
  const response=await finished;
  assert.ok(response.ok());
  await response.finished();
  assert.ok((await response.request().allHeaders())['x-sp-device']);
  assert.deepEqual(await page.evaluate(dispatch=>globalThis.SnowPhoneModelClient.modelSettings('/account-organize',
    {method:'POST',body:{dispatch}}),token),{ok:true});
  assert.equal(pulse.take(user,token),undefined);
  pulse.close();
  t.mock.timers.reset();
  assert.equal(organize[0]?.messages.length,5);
  assert.ok(organize[0].messages.some(m=>m.id===source&&m.text===fact));
  assert.equal(organize.length,2,'the organizer must execute its follow-up lookup before proposing');
  assert.equal(organize[1].lookup.query,'Cedar');
  assert.equal(organize[0].profile_markdown,'# Trips');
  assert.equal(organize[1].profile_markdown,'# Trips');
  const jobs=db.prepare("SELECT id,state,candidates FROM memory_jobs WHERE role_id='a' AND mode='auto'").all();
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].state,'done');
  assert.deepEqual(JSON.parse(jobs[0].candidates).items[0].sources,[source]);
  const records=db.prepare("SELECT e.id,e.value FROM memory_live_receipts r JOIN memory_entities e ON e.id=r.bucket WHERE r.job=? AND e.space='private:a'").all(jobs[0].id);
  assert.equal(records.length,1);
  assert.equal(JSON.parse(records[0].value).content,fact);
  await page.tap('[data-menu=chatInsights]');
  await page.tap('[data-mem=memory]');
  await page.tap('[data-mem=library]');
  await page.tap('[data-mem="dock:organizer"]');
  const batch=page.locator('[data-memory-batch]');
  await batch.waitFor();
  assert.match(await batch.innerText(),/记忆提案 1 · 关系提案 0 · 写入 1 · 复用 0/);
  assert.match(await batch.innerText(),/追加查询 1/);
  assert.match(await batch.innerText(),/user.md · 没有新内容/);
  assert.match(await batch.innerText(),/本批候选 5 · 背景消息 /);
  assert.deepEqual(organize[0].recent,organize[1].recent);
  assert.ok(organize[0].recent.some(ref=>ref.startsWith('b')));
  if(out)await page.screenshot({path:join(out,'batch.png')});
  await open('a');
  const saved=await send(query);
  const request=chat.at(-1);
  const evidence=request.filter(m=>m.content.startsWith(memoryPromptsV1.recall));
  assert.equal(evidence.length,1);
  const injected=JSON.parse(evidence[0].content.split('\n').at(-1));
  assert.equal(injected.memory,fact);
  assert.deepEqual(injected.source,{origin:'written',title,version:1});
  assert.equal(turns.at(-1).context.history,0);
  assert.doesNotMatch(JSON.stringify(request.filter(m=>!evidence.includes(m))),/Kestrel-72/);
  if(out)await page.screenshot({path:join(out,'chat.png'),animations:'disabled'});
  const receipt=async(name,saved,expected=true)=>{
    await page.locator('#thread [data-bubble]').filter({hasText:saved.profile.text}).tap();
    const response=page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON().operation.action==='turn');
    await page.getByText('本轮记忆',{exact:true}).tap();
    const reply=await response;
    assert.equal(reply.request().postDataJSON().operation.message,saved.id);
    const data=await reply.json();
    const panel=page.locator('dialog.turn-memory-dialog[open][aria-busy=false]');
    await panel.waitFor();
    assert.equal(await panel.getAttribute('data-message-id'),saved.id);
    if(!expected){
      assert.deepEqual(data.items,[]);
      assert.equal(await panel.locator('[data-turn-memory]').count(),0);
      await panel.locator('[data-message=close]').tap();
      return;
    }
    assert.equal(data.recorded,true);
    assert.equal(data.items.length,1);
    assert.equal(data.items[0].text,fact);
    assert.deepEqual(data.sources,[{origin:'written',extracted:true,version:1}]);
    assert.equal(await panel.locator('[data-turn-memory] p').innerText(),fact);
    assert.equal(await panel.locator('[data-turn-memory] small').innerText(),'自动整理 · v1');
    if(out)await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    await panel.locator('[data-message=close]').tap();
    return data.sources;
  };
  const sources=await receipt('turn',saved);
  await open('a');
  assert.deepEqual(await receipt('reopened',saved),sources);
  const regenerated=await send(query,'a',saved);
  assert.equal(regenerated.profile.turnId,saved.profile.turnId);
  assert.notEqual(regenerated.profile.attemptId,saved.profile.attemptId);
  // Regeneration retains the first bubble ID but replaces its attempt and bumps its revision.
  assert.equal(regenerated.id,saved.id);
  assert.equal(regenerated.revision,saved.revision+1);
  const current=db.prepare(`SELECT m.replaces_attempt,r.attempt,r.injected FROM messages m JOIN memory_recall_logs r
    ON m.role_id=r.role_id AND m.turn_id=r.turn AND m.attempt_id=r.attempt WHERE m.id=?`).get(saved.id);
  assert.equal(current.replaces_attempt,saved.profile.attemptId);
  assert.equal(current.attempt,regenerated.profile.attemptId);
  assert.deepEqual(JSON.parse(current.injected).map(row=>row.material.id),[records[0].id]);
  assert.equal(chat.at(-1).filter(m=>m.content===evidence[0].content).length,1);
  assert.deepEqual(await receipt('regenerated',regenerated),sources);
  const negative=async(role,text)=>{
    const reply=await send(text,role);
    assert.doesNotMatch(JSON.stringify(chat.at(-1)),/Kestrel-72/);
    await receipt('',reply,false);
  };
  await negative('a','What is your favorite jazz rhythm?');
  await negative('a','Do not search my memories. '+query);
  await negative('a','Keep this private. '+query);
  await open('b');
  assert.deepEqual(await setup('b'),{read:true,auto:true});
  await negative('b',query);
  assert.equal(organize.length,2);
  assert.deepEqual(failures,[]);
  const report={fact,query,organized:organize.length,privateChat:chat.length,dispatched:1,proposals:1,writes:records.length,
    source,job:jobs[0].id,entity:records[0].id,turn:saved.profile.turnId,attempt:saved.profile.attemptId,reply:saved.id,
    provider:evidence[0].content,sources,lookup:organize[1].lookup,
    regeneration:{attempt:regenerated.profile.attemptId,reply:regenerated.id},
    emptyReceipts:['unrelated','refused','private','otherRole'],
    syntheticTokens:(chat.length+organize.length)*10};
  if(out)await writeFile(join(out,'evidence.json'),JSON.stringify(report,null,2));
});
