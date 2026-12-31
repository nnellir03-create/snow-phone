import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import seed from '../../tests/fixtures/legacy-save.json' with {type:'json'};
import {addNote,openAccount,origin} from './web-account-fixture.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const text='  原文 🌿\nDo not trim this.  ',bubbles=['始终保留  原文','One more line.'];
async function conversation(t,{settings={},reply={},chatInsights}={}){
  const {page,context,authority:{repo}}=await openAccount(t,{
    roles:['a','b'].map(id=>({id,name:'Synthetic '+id,permissions:{},...(id==='a'&&chatInsights&&{chatInsights})})),messages:[],settings:{systemLanguage:'en',...settings}
  });
  const sourceId=randomUUID(),turnId=randomUUID(),attemptId=randomUUID();
  const profile={id:sourceId,role:'a',author:'user',turnId,text,createdAt:Date.now()};
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:sourceId,profile}]});
  const result={turnId,attemptId,requestId:randomUUID(),reply:{bubbles,...reply}};
  const task={path:'/api/v1/b2/private-chat',id:randomUUID(),status:200,type:'text/event-stream; charset=utf-8',
    context:{sourceId,turnId,attemptId,role:'a',textHash:hash(text)},
    body:'event: tool_request\ndata: {"toolName":"create_signed_note"}\n\nevent: delta\ndata: {"text":"Partial"}\n\nevent: done\ndata: '+JSON.stringify(result)+'\n\n'};
  const requests=[];
  await context.route(/\/api\/v1\/b2\/(?:private-chat|language\/|app-tools\/bridge\/|image\/generate|voice\/tts)/,route=>{
    requests.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await context.addInitScript(()=>globalThis.addEventListener('snow-tasks-ready',()=>{
    globalThis.recoveryReady=typeof globalThis.snowRecoverTask==='function';
  }));
  const load=async target=>{
    await target.goto(origin);
    await target.locator('#dock [data-go=messages]').waitFor();
    assert.equal(await target.evaluate(()=>globalThis.recoveryReady),true);
  };
  await load(page);
  const recover=(patch={},target=page)=>target.evaluate(data=>globalThis.snowRecoverTask(data),{...task,...patch});
  return {page,context,load,repo,task,result,requests,recover};
}

test('stable insights preserve wording while meaningful changes and missing fields save immediately',async t=>{
  const chatInsights={perspective:'She shows up, every time.'};
  const {page,authority:{repo}}=await openAccount(t,{roles:[{id:'a',name:'Synthetic',permissions:{},chatInsights}],
    messages:[],settings:{systemLanguage:'en'}});
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  let insights;
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    const data={turnId,attemptId,requestId:randomUUID(),reply:{bubbles:['Okay'],insights}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  async function send(patch){
    insights=patch;
    const ack=page.waitForRequest('**/token-bill/result');
    await page.locator('#chatForm textarea[name=message]').fill('Synthetic question');
    await page.locator('#chatForm .chat-send[type=submit]').tap();
    assert.equal((await ack).postDataJSON().outcome,'saved');
    return JSON.parse(repo.get('char','a').payload).chatInsights;
  }
  const wish='Walk 1.5 miles together.';
  assert.deepEqual(await send({perspective:'SHE shows up  every time!',wish}),{...chatInsights,wish});
  const perspective='She will be moving tomorrow.';
  assert.deepEqual(await send({perspective,wish:'walk 1.5 miles together…'}),{perspective,wish});
  assert.deepEqual(await send({wish:'Walk 15 miles together.'}),{perspective,wish:'Walk 15 miles together.'});
});

test('stable insights also merge on detached private reply recovery',async t=>{
  const chatInsights={wish:'一起去散步。',thought:'I forgot the map.'};
  const {page,repo,recover}=await conversation(t,{chatInsights,reply:{insights:{wish:'一起去散步！',perspective:'She brought a map.'}}});
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.locator('[data-menu=chatInsights]').tap();
  assert.equal(await recover(),true);
  assert.deepEqual(JSON.parse(repo.get('char','a').payload).chatInsights,{...chatInsights,perspective:'She brought a map.'});
  assert.equal(await page.locator('#chatInsights').isVisible(),true);
  assert.deepEqual(await page.locator('#chatInsights > .insight:nth-child(-n+3) p').allTextContents(),
    [chatInsights.thought,'She brought a map.',chatInsights.wish]);
});

test('stable insights from an older detached turn never overwrite newer context',async t=>{
  const chatInsights={wish:'Walk in the park.'};
  const {repo,recover}=await conversation(t,{chatInsights,reply:{insights:{wish:'Visit the lake.'}}});
  const id=randomUUID();
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,profile:{
    id,role:'a',author:'user',turnId:randomUUID(),text:'Later question',createdAt:Date.now()}}]});
  assert.equal(await recover(),true);
  assert.deepEqual(JSON.parse(repo.get('char','a').payload).chatInsights,chatInsights);
});

test('a detached board note saves once with its private reply',async t=>{
  const {page,load,repo,task,result,recover,requests}=await conversation(t,{reply:{desktopNote:'Good luck at rehearsal.'}});
  const notes=()=>repo.life.read().collections['desktop-note'].map(row=>row.payload);
  assert.equal(await recover(),true);
  assert.deepEqual(notes().map(n=>[n.roleId,n.text,n.sourceTurn]),[['a','Good luck at rehearsal.',task.context.turnId]]);
  await load(page);
  const confirmation=page.waitForRequest('**/token-bill/result');
  assert.equal(await recover(),true);
  assert.deepEqual((await confirmation).postDataJSON(),{task:result.requestId,outcome:'saved'});
  assert.equal(notes().length,1);
  assert.deepEqual(requests,[]);
});

for(const mutation of ['edit','delete','source'])test('Recovery checks the committed private rows after '+mutation,async t=>{
  const {page,repo,recover,requests}=await conversation(t);
  const first=page.waitForRequest('**/token-bill/result');
  assert.equal(await recover(),true);
  await first;
  const rows=()=>repo.conversations.list('a',10).items;
  const {id,revision}=rows()[mutation==='source'?0:1];
  repo.conversations.saveMessages('a',randomUUID(),mutation==='delete'?{action:'delete',target:{id,revision}}:
    {action:'edit',target:{id,revision},patch:{text:'Revised'}});
  const edited=rows();
  await addNote(page,'Unrelated note');
  await page.evaluate(generation=>navigator.locks.request('snow-phone-page-'+generation,()=>{}),repo.pageHead().generation);
  const reports=[];
  page.on('request',r=>{if(r.url().endsWith('/token-bill/result'))reports.push(r.postDataJSON());});
  const head=repo.watermark();
  assert.equal(await recover(),false);
  assert.deepEqual(rows(),edited);
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(reports,[]);
  assert.deepEqual(requests,[]);
});

test('a concurrent full board does not prevent recovery of the private bubbles',async t=>{
  const {repo,recover,requests}=await conversation(t,{reply:{desktopNote:'Late note'}});
  // Both independent posts already succeeded when the detached turn returns.
  let at=Date.parse('2026-12-08T03:00:00Z');
  t.mock.method(repo.life,'noteNow',()=>at);
  for(const text of ['first','second']){
    repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role:'a',
      action:'save',expectedRevision:0,payload:{text,author:'Synthetic a',roleId:'a',createdAt:at}}]);
    at+=6*3600000;
  }
  assert.equal(await recover(),true);
  assert.deepEqual(repo.life.read().collections['desktop-note'].map(n=>n.payload.text).sort(),['first','second']);
  assert.deepEqual(repo.conversations.list('a',10).items.map(row=>row.profile.text),[text,...bubbles]);
  assert.deepEqual(requests,[]);
});

test('a detached private stream saves only the final bubbles to its original conversation, once',async t=>{
  const {page,load,repo,task,recover,requests}=await conversation(t);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=b][data-go=chat]').tap();
  await page.locator('#chatForm textarea[name=message]').fill('Preserve this draft');
  assert.equal(await recover(),true);
  assert.equal(await page.locator('#chatForm textarea[name=message]').inputValue(),'Preserve this draft');
  assert.deepEqual(repo.conversations.list('b',10).items,[]);
  const rows=repo.conversations.list('a',10).items.map(row=>row.profile);
  assert.deepEqual(rows.map(m=>m.text),[text,...bubbles]);
  assert.ok(rows.slice(1).every(m=>m.author==='char'&&m.turnId===task.context.turnId&&m.attemptId===task.context.attemptId));
  const head=repo.watermark();
  assert.equal(await recover(),true);
  await load(page);
  assert.equal(await recover(),true);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.locator('#thread').getByText(bubbles[1],{exact:true}).waitFor();
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(requests,[]);
});

for(const [behavior8,reaction,expected] of [[true,'❤️','❤️'],[false,'❤️',undefined],[true,'not an emoji',undefined]]){
  test('detached reaction respects the current setting '+behavior8+' and validates '+reaction,async t=>{
    const {page,load,repo,recover,requests}=await conversation(t,{settings:{behavior8},reply:{reaction}});
    assert.equal(await recover(),true);
    const rows=()=>repo.conversations.list('a',10).items.map(row=>row.profile);
    assert.deepEqual(rows().map(m=>m.text),[text,...bubbles]);
    assert.deepEqual(rows().map(m=>m.aiReaction),[expected,undefined,undefined]);
    const head=repo.watermark();
    await load(page);
    assert.equal(await recover(),true);
    assert.deepEqual(repo.watermark(),head);
    assert.equal(rows()[0].aiReaction,expected);
    assert.deepEqual(requests,[]);
  });
}

test('recovery rejects unknown sources, expired attempts, incomplete streams and other roles',async t=>{
  const {repo,task,recover,result,requests}=await conversation(t);
  const head=repo.watermark();
  for(const patch of [{role:'b'},{sourceId:randomUUID()},{turnId:randomUUID()},{attemptId:randomUUID()},
    {textHash:hash(text.trim())},{superseded:true},{sourceId:undefined}]){
    assert.equal(await recover({context:{...task.context,...patch}}),false);
  }
  for(const patch of [{status:401},{path:'/api/v1/b2/other'},{body:'event: delta\ndata: {}\n\n'},
    {body:'event: error\ndata: {"code":"provider_failed"}\n\n'+task.body},
    {type:'application/json',body:JSON.stringify({...result,reply:{bubbles:[null]}})}]){
    assert.equal(await recover(patch),false);
  }
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(requests,[]);
});

for(const mutation of ['edit','delete','withdraw','another reply'])test('a stale document cannot append a detached reply after '+mutation,async t=>{
  const {repo,task,recover,requests}=await conversation(t);
  const {sourceId:id,turnId}=task.context,target={id,revision:1};
  const command=mutation==='another reply'?{action:'append',source:target,messages:[{id:randomUUID(),profile:{
    author:'char',role:'a',turnId,attemptId:randomUUID(),text:'Already answered'
  }}]}:mutation==='withdraw'?{action:'withdraw',targets:[target]}:
    {action:mutation,target,...(mutation==='edit'&&{patch:{text:'Changed after page load'}})};
  repo.conversations.saveMessages('a',randomUUID(),command,{session:'owner'});
  const head=repo.watermark();
  assert.equal(await recover(),false);
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(requests,[]);
});

test('two documents recovering the same private task cannot double-save it',async t=>{
  const {repo,page,context,load,recover,requests}=await conversation(t);
  const second=await context.newPage();
  await load(second);
  const outcomes=await Promise.all([recover({},page),recover({},second)]);
  assert.ok(outcomes.includes(true));
  assert.deepEqual(repo.conversations.list('a',10).items.map(row=>row.profile.text),[text,...bubbles]);
  assert.deepEqual(requests,[]);
});

for(const race of ['note','other-role','same-role','settings','board','withdrawal','conflict-again','missing-receipt','receipt-found',
  'reaction','insights'])
test('a final private reply reuses only a safely rejected save after '+race,async t=>{
  const {page,authority:{repo},failures}=await openAccount(t,{roles:['a','b'].map(id=>({id,name:'Synthetic '+id,permissions:{}})),
    messages:[],settings:{systemLanguage:'en',...(race==='reaction'&&{behavior8:true})},coupleDesktopRoleId:'a'});
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  let calls=0,puts=0;
  const task=randomUUID();
  if(race==='receipt-found')await page.evaluate(()=>{
    const original=globalThis.fetch;
    globalThis.fetch=async(url,options)=>{
      const response=await original(url,options);
      if(response.ok&&String(url).endsWith('/business/page')&&options?.method==='PUT'&&
         JSON.parse(options.body).changes.some(change=>change.type==='messages'&&JSON.stringify(change).includes('Original reply'))){
        globalThis.receiptDropped=true;
        throw new TypeError('Lost response');
      }
      return response;
    };
  });
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    calls++;
    const data={turnId,attemptId,requestId:task,reply:{bubbles:['Original reply'],reaction:race==='reaction'?'❤️':'',
      ...(race==='insights'&&{insights:{thought:'Synthetic thought'}}),...(['note','board'].includes(race)&&{desktopNote:'Original note'})}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.route('**/api/v1/business/page',async route=>{
    const request=route.request();
    if(request.method()!=='PUT'||!request.postDataJSON().changes.some(change=>change.type==='messages'&&
      change.body.command.messages?.some(row=>row.profile.text==='Original reply')))return route.fallback();
    puts++;
    if(race==='missing-receipt')return route.abort();
    if(race==='receipt-found')return route.fallback();
    if(puts===1||race==='conflict-again'){
      if(race==='withdrawal'){
        const source=repo.conversations.list('a',1).items[0];
        repo.conversations.saveMessages('a',randomUUID(),{action:'withdraw',targets:[{id:source.id,revision:source.revision}]},{session:'owner'});
      }else if(race==='other-role'||race==='same-role'){
        const id=randomUUID(),role=race==='other-role'?'b':'a';
        repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,profile:{id,role,author:'user',text:'Concurrent',createdAt:Date.now()}}]});
      }else if(race==='settings'){
        const {revision,value}=repo.apps.read().apps.find(row=>row.id==='settings');
        repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{...value,behavior4:true}});
      }else if(race==='board'){
        repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role:'a',action:'save',expectedRevision:0,
          payload:{text:'Concurrent note',author:'Synthetic a',roleId:'a',createdAt:Date.now()}}]);
      }else{
        const id=randomUUID();
        repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id,revision:0,value:{id,body:'Concurrent'}});
      }
    }
    await route.fallback();
  });
  const ack=page.waitForRequest(r=>r.url().endsWith('/token-bill/result')&&r.postDataJSON().task===task);
  await page.locator('#chatForm textarea[name=message]').fill('Original question');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  const result=(await ack).postDataJSON(),retried=race==='note'||race==='other-role';
  const ok=retried||race==='receipt-found';
  const conflicts=['missing-receipt','receipt-found'].includes(race)?0:race==='conflict-again'?2:1;
  for(let i=0;i<conflicts;i++)assert.deepEqual(failures.shift(),['/api/v1/business/page',409]);
  assert.equal(calls,1);
  assert.deepEqual(result,ok?{task,outcome:'saved'}:{task,outcome:'save_failed',reason:race==='missing-receipt'?'unconfirmed':'conflict'});
  assert.equal(puts,retried||race==='conflict-again'?2:1);
  if(race==='receipt-found')assert.equal(await page.evaluate(()=>globalThis.receiptDropped),true);
  assert.equal(repo.conversations.list('a',10).items.filter(r=>r.profile.text==='Original reply').length,Number(ok));
  if(race==='reaction')assert.equal(repo.conversations.list('a',10).items[0].profile.aiReaction,undefined);
  if(race==='note'){
    assert.equal(repo.apps.read().notes[0].value.body,'Concurrent');
    assert.deepEqual(repo.life.read().collections['desktop-note'].map(n=>n.payload.text),['Original note']);
  }
  if(race==='other-role')assert.equal(repo.conversations.list('b',10).items[0].profile.text,'Concurrent');
  if(race==='board')assert.deepEqual(repo.life.read().collections['desktop-note'].map(n=>n.payload.text),['Concurrent note']);
});

test('the original document acknowledges a private turn only after its business save',async t=>{
  const {page,authority:{repo}}=await openAccount(t,{roles:[{id:'a',name:'Synthetic',permissions:{}}],
    messages:[],settings:{systemLanguage:'en'}});
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.evaluate(()=>{
    globalThis.acknowledged=[];
    globalThis.snowAccount={...globalThis.snowAccount,confirmTurn:id=>globalThis.acknowledged.push(id)};
  });
  const saving=Promise.withResolvers(),release=Promise.withResolvers();
  let attempt;
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    attempt=attemptId;
    const data={turnId,attemptId,requestId:randomUUID(),reply:{bubbles:['Confirmed reply']}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.route('**/api/v1/business/page',async route=>{
    if(attempt&&route.request().method()==='PUT'){
      saving.resolve();
      await release.promise;
    }
    return route.fallback();
  });
  await page.locator('#chatForm textarea[name=message]').fill('Original question');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  try{
    await saving.promise;
    assert.deepEqual(await page.evaluate(()=>globalThis.acknowledged),[]);
    assert.deepEqual(repo.conversations.list('a',10).items.map(row=>row.profile.text),['Original question']);
  }finally{release.resolve();}
  await page.locator('#thread').getByText('Confirmed reply',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.acknowledged),[attempt]);
  assert.equal(repo.conversations.list('a',10).items.at(-1).profile.attemptId,attempt);
});

for(const [enabled,label,expected] of [[true,'Wave',0],[false,'Wave',undefined],[true,'New name',undefined]]){
  test('detached sticker checks permission '+enabled+' and current label '+label,async t=>{
    const settings={behavior4:enabled,stickers:[seed.messages[1].photo],stickerNames:[label]};
    const {page,load,repo,recover,requests}=await conversation(t,{settings,reply:{sticker:{index:0,name:'Wave'}}});
    assert.equal(await recover(),true);
    assert.deepEqual(repo.conversations.list('a',10).items.map(row=>row.profile.stickerIndex),[undefined,undefined,expected]);
    await load(page);
    await page.locator('#dock [data-go=messages]').tap();
    await page.locator('[data-role=a][data-go=chat]').tap();
    await page.locator('#thread').getByText(bubbles[1],{exact:true}).waitFor();
    assert.deepEqual(await page.locator('#thread .chat-sticker').evaluateAll(nodes=>nodes.map(n=>n.alt)),expected===0?['Wave']:[]);
    assert.deepEqual(requests,[]);
  });
}

for(const change of ['rename','disable','unchanged']){
  test('private recovery checks the final sticker and reaction permissions after '+change,async t=>{
    const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const {page,repo,recover,requests}=await conversation(t,{
      settings:{behavior4:true,behavior8:true,stickerNames:['Wave'],stickers:[image]},
      reply:{reaction:'❤️',sticker:{index:0,name:'Wave'}}
    });
    const {revision,value}=repo.apps.read().apps.find(row=>row.id==='settings');
    const patch=change==='rename'?{stickerNames:['Hello']}:change==='disable'?{behavior4:false,behavior8:false}:{};
    if(change!=='unchanged')repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision,value:{...value,...patch}});
    assert.equal(await recover(),true);
    const rows=repo.conversations.list('a',10).items.map(row=>row.profile);
    assert.deepEqual(rows.map(m=>m.text),[text,...bubbles]);
    assert.equal(rows[0].aiReaction,change==='disable'?undefined:'❤️');
    assert.equal(rows.at(-1).stickerIndex,change==='unchanged'?0:undefined);
    await page.locator('#dock [data-go=messages]').tap();
    await page.locator('[data-role=a][data-go=chat]').tap();
    await page.locator('#thread').getByText(bubbles[1],{exact:true}).waitFor();
    assert.equal(await page.locator('#thread .chat-sticker').count(),change==='unchanged'?1:0);
    assert.equal(await page.locator('#thread .reaction-badge').count(),change==='disable'?0:1);
    assert.deepEqual(requests,[]);
  });
}
for(const reaction of ['🫶','❤️'])test('Recovery checks the saved quick reactions for '+reaction,async t=>{
  const settings={behavior8:true,reactions:'🫶 🫠 🥹 🤍 🥳 😘 🐈 🌷 👩‍💻 👋🏽 🇨🇳 1️⃣'.split(' ')};
  const {repo,recover,requests}=await conversation(t,{settings,reply:{reaction}});
  assert.equal(await recover(),true);
  const rows=repo.conversations.list('a',10).items.map(row=>row.profile);
  assert.equal(rows[0].aiReaction,reaction==='🫶'?reaction:undefined);
  assert.deepEqual(rows.map(m=>m.text),[text,...bubbles]);
  assert.deepEqual(requests,[]);
});
