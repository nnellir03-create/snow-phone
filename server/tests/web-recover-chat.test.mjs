import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import seed from '../../tests/fixtures/legacy-save.json' with {type:'json'};
import {openAccount,origin} from './web-account-fixture.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const text='  原文 🌿\nDo not trim this.  ',bubbles=['始终保留  原文','One more line.'];
async function conversation(t,{settings={},reply={}}={}){
  const {page,context,authority:{repo}}=await openAccount(t,{
    roles:['a','b'].map(id=>({id,name:'Synthetic '+id,permissions:{}})),messages:[],settings:{systemLanguage:'en',...settings}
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

test('a detached board note saves once with its private reply',async t=>{
  const {page,load,repo,task,recover,requests}=await conversation(t,{reply:{desktopNote:'Good luck at rehearsal.'}});
  const notes=()=>repo.life.read().collections['desktop-note'].map(row=>row.payload);
  assert.equal(await recover(),true);
  assert.deepEqual(notes().map(n=>[n.roleId,n.text,n.sourceTurn]),[['a','Good luck at rehearsal.',task.context.turnId]]);
  await load(page);
  assert.equal(await recover(),true);
  assert.equal(notes().length,1);
  assert.deepEqual(requests,[]);
});

test('a concurrent full board does not prevent recovery of the private bubbles',async t=>{
  const {repo,recover,requests}=await conversation(t,{reply:{desktopNote:'Late note'}});
  for(const text of ['first','second'])repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role:'a',
    action:'save',expectedRevision:0,payload:{text,author:'Synthetic a',roleId:'a',createdAt:Date.now()}}]);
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
