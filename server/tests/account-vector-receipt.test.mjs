import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openAccount,origin} from './web-account-fixture.mjs';
import {createCore} from '../dist/core/app.js';
import {memoryPromptsV1} from '../dist/prompts.js';
import {mock} from './sdk-provider.mjs';

test('Account vector receipt • local embedding provider, exact sent evidence, source scores and fallback',async t=>{
  const out=process.env.SNOW_VECTOR_EVIDENCE;
  if(out)await mkdir(out,{recursive:true});
  const protocol='openai-compatible',base='https://synthetic.example/v1/';
  const fact='An amber vehicle rests in bay seven.',another='The bronze vehicle in bay six uses permit 948.';
  const query='Where did I park the orange car?',packets=[],queries=[],report=[];
  let reject=false;
  const transport=async(url,req)=>{
    if(req.beforeSend&&!req.beforeSend())throw Error('blocked');
    const packet=JSON.parse(req.body.toString());
    if(url.pathname.endsWith('/embeddings')){
      if(packet.input[0].startsWith('query: ')){
        queries.push(packet.input);
        if(reject)return new Response('synthetic unavailable',{status:503});
      }
      return Response.json({data:packet.input.map((text,index)=>({index,embedding:
        text.includes('bronze')?[0.95,0.31]:[1,0]}))});
    }
    packets.push(packet.messages);
    const text=JSON.stringify({reply:'Checked the route '+packets.length+'.'});
    return new Response(mock(protocol,packet.stream,false,false,{text}),
      {headers:{'content-type':packet.stream?'text/event-stream':'application/json'}});
  };
  const {page,authority:{repo},failures}=await openAccount(t,{roles:[{id:'a',name:'Robin',permissions:{13:true}}],
    user:{name:'Avery'},messages:[],settings:{history:0,behavior0:true}},undefined,options=>{
    const {repository}=options;
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'synthetic-only',protocol,label:'Demo',model:'demo',parameters:{}},1),2);
    return createCore({...options,chat:{...options.chat,transport}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=settings]');await page.tap('[data-go=language]');
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/business/page'));
  await page.selectOption('[data-setting=systemLanguage]','zh-CN');
  await (await saved).finished();
  const enter=async()=>{
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.tap('#dock [data-go=messages]');await page.tap('[data-role=a]');
  };
  await enter();
  const configure=async(policy,budget=1200)=>page.evaluate(async({fact,another,policy,budget})=>{
    const api=globalThis.SnowPhoneModelClient;
    const ref=await api.memoryRequest('bind',{role:'a',channel:crypto.randomUUID(),order:1});
    const action=operation=>api.memoryRequest('action',{ref,operation});
    const {settings}=await action({action:'view'});
    await action({action:'settings',value:{...settings,automaticRecall:true,recallRole:true,read:true,retrieve:true,
      count:1,budget,hybrid:{enabled:true,lexical:10,tags:0,links:.4,semantic:1,scale:'operit'},...policy&&{vectorPolicy:policy}}});
    if(policy)return;
    for(const [title,content] of [['Parking',fact],['Permit',another]])
      await action({action:'writeNote',request:crypto.randomUUID(),title,content,category:3,folder:'',tags:[]});
    const {spaces:{space,schedule,provider}}=await action({action:'view'});
    await action({action:'spacePolicy',space,revision:schedule.revision,embedding:{model:'local',dimensions:2,provider:provider.provider}});
    await action({action:'indexBatch',restart:true});
  },{fact,another,policy,budget});
  await configure();
  const send=async text=>{
    const next=packets.length+1;
    await page.fill('#chatForm textarea[name=message]',text);
    await page.tap('#chatForm .chat-send[type=submit]');
    const reply='Checked the route '+next+'.';
    await page.locator('#thread [data-bubble]').filter({hasText:reply}).waitFor();
    await page.locator('#chatForm .chat-send[type=submit]').waitFor();
    const row=repo.conversations.list('a',50).items.find(item=>item.profile.text===reply);
    assert.ok(row);
    assert.equal(packets.length,next);
    return row;
  };
  const inspect=async(row,label)=>{
    await page.locator('#thread [data-bubble]').filter({hasText:row.profile.text}).tap();
    const response=page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON().operation.action==='turn');
    await page.tap('[data-message=turnMemory]');
    const reply=await response;
    assert.equal(reply.request().postDataJSON().operation.message,row.id);
    const data=await reply.json(),d=data.diagnostics;
    assert.ok(d,'missing persisted search diagnostics');
    const panel=page.locator('dialog.turn-memory-dialog[open][aria-busy=false]');
    await panel.waitFor();
    assert.equal(await panel.getAttribute('data-message-id'),row.id);
    await panel.locator('summary').tap();
    await panel.locator('details[open] dl').last().waitFor();
    assert.match(await panel.innerText(),/命中 \/ 采用/);
    assert.equal(await panel.locator('[data-turn-memory]').count(),data.items.length);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.waitForFunction(()=>{
      const detail=globalThis.document.querySelector('.turn-recall-details[open]');
      return detail&&detail.getBoundingClientRect().bottom>=detail.lastElementChild.getBoundingClientRect().bottom-1;
    });
    if(out)await page.screenshot({path:join(out,label+'.png'),animations:'disabled'});
    const visible=await panel.innerText();
    await panel.locator('[data-message=close]').tap();
    report.push({label,reply:row.id,turn:row.profile.turnId,attempt:row.profile.attemptId,
      diagnostics:d,contributions:data.contributions,items:data.items});
    return {data,d,visible};
  };
  const row=await send(query);
  const {d,data,visible}=await inspect(row,'semantic');
  assert.equal(d.policy,'smart');
  assert.equal(d.semantic,'ready');
  assert.deepEqual(queries,[['query: '+query]]);
  assert.equal(d.hits.semantic,1);
  assert.equal(d.adopted.semantic,1);
  assert.equal(d.count,0);
  assert.match(visible,/语义\s*1 \/ 1/);
  assert.match(visible,/排序贡献 · 语义/);
  assert.deepEqual(data.items.map(item=>item.text),[fact]);
  assert.ok(data.contributions[0].semantic>0);
  const evidence=packets.at(-1).filter(m=>m.content.startsWith(memoryPromptsV1.recall));
  assert.equal(evidence.length,1);
  assert.equal(JSON.parse(evidence[0].content.split('\n').at(-1)).memory,fact);
  assert.doesNotMatch(JSON.stringify(packets.at(-1)),/permit 948/);
  await enter();
  assert.deepEqual((await inspect(row,'reopened')).data,data);
  const exact='What is in the Parking area for the amber vehicle?';
  const local=await inspect(await send(exact),'strong');
  assert.equal(local.d.vectorReason,'strong');
  assert.equal(local.d.adopted.lexical,1);
  assert.equal(queries.length,1);
  const mixed=await inspect(await send('Where can I find the vehicle?'),'mixed');
  assert.equal(mixed.d.hits.lexical,2);
  assert.equal(mixed.d.adopted.lexical,1);
  assert.equal(mixed.d.adopted.semantic,1);
  assert.equal(mixed.d.filtered,1);
  assert.equal(mixed.d.count,0);
  assert.match(mixed.visible,/相关性筛除\s*1/);
  assert.match(mixed.visible,/关键词\s*2 \/ 1/);
  assert.ok(mixed.data.contributions[0].lexical>0&&mixed.data.contributions[0].semantic>0);
  assert.doesNotMatch(JSON.stringify(packets.at(-1)),/permit 948/);
  await configure('always');reject=true;
  const fallback=await inspect(await send(exact),'fallback');
  assert.equal(fallback.d.vectorReason,'failed');
  assert.equal(fallback.d.adopted.semantic,0);
  assert.equal(fallback.d.adopted.lexical,1);
  assert.match(fallback.visible,/已回退到本地/);
  assert.deepEqual(queries.at(-1),['query: '+exact]);
  assert.equal(queries.length,3);
  assert.ok(JSON.stringify(packets.at(-1)).includes(fact));
  await configure('off');
  const off=await inspect(await send(query),'off');
  assert.equal(off.d.vectorReason,'off');
  assert.deepEqual(off.data.items,[]);
  assert.doesNotMatch(JSON.stringify(packets.at(-1)),/bay seven|permit 948/);
  assert.equal(queries.length,3);
  const capped=await inspect(await send('vehicle bay'),'count');
  assert.equal(capped.d.hits.lexical,2);
  assert.equal(capped.d.adopted.lexical,1);
  assert.equal(capped.d.count,1);
  assert.match(capped.visible,/条数已满\s*1/);
  assert.equal(capped.data.items.length,1);
  assert.equal([fact,another].filter(s=>JSON.stringify(packets.at(-1)).includes(s)).length,1);
  await configure('always',1);
  const limited=await inspect(await send(query),'budget');
  assert.equal(limited.d.vectorReason,'budget');
  assert.match(limited.visible,/剩余容量不足/);
  assert.deepEqual(limited.data.items,[]);
  assert.equal(queries.length,3);
  await configure('always');reject=false;
  const localRequests=['请仅在本地搜索，橙色汽车停在哪里？','只用本地记忆，我的橙色汽车在哪里？',
    'Only use local memory. Where did I park the orange car?','Keep this off the cloud. Where did I park the orange car?',
    'Local search only. Where did I park the orange car?','Please keep this offline.'];
  const leaked=[];
  for(const text of localRequests){
    const before=queries.length;
    await send(text);
    if(queries.length!==before)leaked.push(text);
  }
  assert.deepEqual(leaked,[],'no local-only turn may be forwarded to the embedding provider');
  const restricted=await inspect(await send('Only use local memory. '+exact),'local-only');
  assert.equal(restricted.d.vectorReason,'local_only');
  assert.equal(restricted.d.semantic,'skipped');
  assert.equal(restricted.d.adopted.lexical,1);
  assert.match(restricted.visible,/仅限本地/);
  assert.equal(restricted.data.items[0].text,fact);
  assert.equal(queries.length,3);
  await configure('smart');
  const deviceOnly=['On-device search only. '+query,'Keep all searches on this phone. '+query];
  const beforeDevice=queries.length;
  for(const text of deviceOnly)await send(text);
  assert.deepEqual(queries.slice(beforeDevice),[],'device-scoped turns must not leave the local memory search');
  assert.deepEqual(failures,[]);
  if(out)await writeFile(join(out,'vector.json'),JSON.stringify({report,queries,provider:evidence[0].content,
    chatCalls:packets.length,simulated:true},null,2));
});
