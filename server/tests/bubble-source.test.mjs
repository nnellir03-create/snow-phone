import {onPhoneDialog} from '../../tests/phone-dialogs.cjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {openAccount,origin} from './web-account-fixture.mjs';

test('two source bubbles in a live user message have independent previews and stable targets',async t=>{
  const {page,context}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Test'}],messages:[],settings:{}},
    html=>probePhone(html,"globalThis.openThread=()=>go('chat','a');globalThis.store=legacyStore;"));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(async()=>{
    const store=globalThis.store,data=store.readState();
    data.messages.push({id:'source',role:'a',author:'user',createdAt:Date.now(),text:'A\nB\nline\nC',
      bubbleParts:['A','B\nline','C'],bubbleIds:['one','two','three']});
    await store.commitRaw(JSON.stringify(data),store.readVersion());
  });
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openThread());
  const parts=page.locator('#thread .mine[data-bubble]');
  assert.equal(await parts.count(),3);
  for(const i of [1,2]){
    await parts.nth(i).click();
    await page.locator('dialog [data-message=quote]').click();
  }
  const links=page.locator('[data-quote-drafts] [data-quote-id]');
  assert.deepEqual(await links.allTextContents(),['B\nline','C']);
  await links.last().click();
  assert.equal(await parts.nth(2).evaluate(el=>el.classList.contains('source-flash')),true);
  await parts.nth(1).click();
  await page.locator('dialog [data-message=edit]').click();
  const editor=page.locator('[data-message-edit] textarea');
  assert.equal(await editor.inputValue(),'B\nline');
  await editor.fill('C\nC');
  await page.locator('dialog [data-message=commit]').click();
  await page.locator('dialog[data-message-role]').waitFor({state:'detached'});
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openThread());
  assert.deepEqual(await parts.locator('.bubble-text').allTextContents(),['A','C\nC','C']);
  const peer=await context.newPage();
  await peer.goto(origin,{waitUntil:'networkidle'});
  await peer.evaluate(()=>globalThis.openThread());
  const draft=peer.locator('#chatForm textarea[name=message]');
  await draft.fill('unsubmitted');
  await onPhoneDialog(page,dialog=>dialog.accept());
  for(const action of ['delete','withdraw']){
    await parts.first().click();
    await page.locator('dialog [data-message='+action+']').click();
    await page.locator('dialog[data-message-role]').waitFor({state:'detached'});
    await page.reload({waitUntil:'networkidle'});
    await page.evaluate(()=>globalThis.openThread());
    const saved=await page.evaluate(()=>globalThis.store.readState().messages[0]);
    await peer.waitForFunction(expected=>globalThis.store.readState().messages[0].bubbleIds.length===expected,action==='delete'?2:1);
    assert.equal(await draft.inputValue(),'unsubmitted');
    assert.deepEqual(saved.bubbleIds,action==='delete'?['two','three']:['three']);
    assert.equal(saved.text,action==='delete'?'C\nC\nC':'C');
  }
});

for(const count of [1,2,3])test('a regenerated delivery invalidates both old references in another tab, size '+count,async t=>{
  const {page,context,authority:{repo}}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Test'}],messages:[],settings:{}},
    html=>probePhone(html,"globalThis.openThread=()=>go('chat','a');globalThis.store=legacyStore;"));
  const save=messages=>repo.conversations.saveMessages('a',crypto.randomUUID(),{action:'append',messages:messages.map(m=>({
    id:m.id,profile:{role:'a',...m}}))});
  save([{id:'u',author:'user',text:'Start',turnId:'t',createdAt:1000}]);
  save(['one','two'].map(id=>({id,author:'char',text:id,deliveryId:'one',kind:'proactive',createdAt:2000})));
  save([{id:'q',author:'user',text:'Both',quotes:[{id:'one'},{id:'two'}],createdAt:3000}]);
  const peer=await context.newPage();
  for(const tab of [page,peer]){
    await tab.goto(origin,{waitUntil:'networkidle'});
    await tab.evaluate(()=>globalThis.openThread());
  }
  const quotes=peer.locator('#thread .chat-quote');
  assert.deepEqual(await quotes.allTextContents(),['one','two']);
  const draft=peer.locator('#chatForm textarea[name=message]');
  await draft.fill('Keep me');
  await page.evaluate(count=>{
    const store=globalThis.store,data=store.readState();
    if(count===1)data.messages.splice(2,1);
    if(count===3)data.messages.splice(3,0,{...data.messages[2],id:'three'});
    for(const m of data.messages.filter(m=>m.deliveryId)){
      delete m.deliveryId;
      Object.assign(m,{attemptId:'next',turnId:'t',text:'New '+m.id});
    }
    return store.commitRaw(JSON.stringify(data),store.readVersion());
  },count);
  await peer.locator('#thread .chat-quote[data-quote-id]').first().waitFor({state:'detached',timeout:3000});
  assert.equal(await quotes.count(),2);
  assert.equal(await draft.inputValue(),'Keep me');
  const expected=['one','two','three'].slice(0,count).map(id=>'New '+id);
  assert.deepEqual(repo.conversations.list('a',10).items.filter(m=>m.profile.attemptId==='next').map(m=>m.profile.text),expected);
  assert.deepEqual(await peer.evaluate(()=>globalThis.store.readState().messages.filter(m=>m.author==='char').map(m=>m.text)),expected);
  assert.deepEqual(await peer.locator('#thread [data-bubble]:not(.mine) .bubble-text').allTextContents(),expected);
});

test('role quotes keep bubble identity through recovery mapping, strict receipt and SQLite reload',async t=>{
  const {issueChatReceipt}=await import('../dist/business/chat-actions.js');
  const {page,authority:{repo}}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Test'}],messages:[],settings:{}},
    html=>probePhone(html,`globalThis.openThread=()=>go('chat','a');
      globalThis.replyFor=quotes=>{
        const replies=[{id:'response',author:'char',role:'a',text:'Reply',turnId:'turn',attemptId:'attempt',createdAt:2000}];
        applyChatQuotes(replies,{quotes});
        return replies[0];
      };`));
  const chat=repo.conversations;
  chat.saveMessages('a',crypto.randomUUID(),{action:'append',messages:[{id:'source',profile:{id:'source',role:'a',
    author:'user',text:'One\nSame\nSame',bubbleParts:['One','Same','Same'],bubbleIds:['one','two','three'],turnId:'turn',createdAt:1000}}]});
  await page.goto(origin,{waitUntil:'networkidle'});
  const quotes=[{index:0,refs:['two','three'].map(bubbleId=>({id:'source',bubbleId,preview:'Same'}))}];
  const receipt=issueChatReceipt(chat,'owner',{role:'a',source:'source',turn:'turn',attempt:'attempt',withdraw:[],retract:[],bubbles:['Reply'],quotes});
  const profile=await page.evaluate(input=>globalThis.replyFor(input),quotes);
  const save=(session,value)=>chat.saveMessages('a',crypto.randomUUID(),{action:'agent-reply',receipt,withdraw:[],
    source:{id:'source',revision:1},messages:[{id:'response',profile:value}]},{session,afterCommit:fn=>fn()});
  assert.throws(()=>save('wrong',profile),e=>e.code==='app_tool_permission_denied');
  assert.throws(()=>save('owner',{...profile,quotes:[{id:'source'}]}),e=>e.code==='app_tool_permission_denied');
  save('owner',profile);
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openThread());
  assert.deepEqual(await page.locator('#thread [data-quote-bubble]').evaluateAll(nodes=>nodes.map(n=>n.dataset.quoteBubble)),['two','three']);
});

for(const change of ['shorten','user','role'])test('cross-page privacy for '+change+' with a boundary inside a delivery',async t=>{
  const {page,context,authority:{repo}}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Test'}],messages:[],settings:{}},
    html=>probePhone(html,`globalThis.openThread=()=>go('chat','a');globalThis.store=legacyStore;
      globalThis.older=()=>pageWrites.earlierMessages('a');globalThis.remote=()=>syncChatWithdrawals(true);`));
  const chat=repo.conversations;
  const save=messages=>chat.saveMessages('a',crypto.randomUUID(),{action:'append',messages:messages.map(m=>({
    id:m.id,profile:{role:'a',...m}}))});
  save([{id:'u',author:'user',text:'Start',turnId:'t',createdAt:1000}]);
  save(['one','two'].map(id=>({id,author:'char',text:id,deliveryId:'one',kind:'proactive',createdAt:2000})));
  save([{id:'q',author:'user',text:'Both',quotes:[{id:'u'},{id:'one'},{id:'two'}],createdAt:3000}]);
  for(let i=0;i<98;i++)save([{id:'f'+i,author:'user',text:'later '+i,createdAt:4000+i}]);
  const peer=await context.newPage();
  for(const tab of [page,peer]){
    await tab.goto(origin,{waitUntil:'networkidle'});
    await tab.evaluate(()=>globalThis.openThread());
  }
  assert.equal(await peer.evaluate(()=>globalThis.store.readState().messages[0].id),'two');
  const quotes=peer.locator('#thread .chat-quote');
  assert.deepEqual(await quotes.allTextContents(),['Start','one','two']);
  const draft=peer.locator('#chatForm textarea[name=message]');
  await draft.fill('Keep this across pages');
  await page.evaluate(()=>globalThis.older());
  if(change==='role'){
    const {issueChatReceipt}=await import('../dist/business/chat-actions.js');
    const withdraw=['one','two'].map(id=>({id,revision:1}));
    const receipt=issueChatReceipt(chat,'owner',{role:'a',source:'u',turn:'t',attempt:'new',withdraw,retract:[],bubbles:[],quotes:[]});
    chat.saveMessages('a',crypto.randomUUID(),{action:'agent-reply',source:{id:'u',revision:1},receipt,withdraw,messages:[]},
      {session:'owner',afterCommit:fn=>fn()});
    await peer.evaluate(()=>globalThis.remote());
  }else await page.evaluate(change=>{
    const store=globalThis.store,data=store.readState();
    if(change==='user')Object.assign(data.messages[0],{revoked:true,text:''});
    else{
      data.messages.splice(2,1);
      delete data.messages[1].deliveryId;
      Object.assign(data.messages[1],{attemptId:'next',turnId:'t',text:'New one'});
    }
    return store.commitRaw(JSON.stringify(data),store.readVersion());
  },change);
  await peer.locator('[data-quote-id='+(change==='user'?'u':'one')+']').waitFor({state:'detached',timeout:4000});
  const texts=await quotes.allTextContents();
  if(change==='user')assert.deepEqual(texts.slice(1),['one','two']);
  else{
    assert.equal(texts[0],'Start');
    assert.notEqual(texts[2],'two');
    assert.equal(await peer.locator('#thread').getByText('two',{exact:true}).count(),0);
    assert.equal(await peer.evaluate(()=>globalThis.store.readState().messages.some(m=>m.text==='two')),false);
  }
  assert.equal(await draft.inputValue(),'Keep this across pages');
  const expected=chat.list('a',200).items;
  assert.equal(expected.length,change==='shorten'?101:102);
  await peer.evaluate(()=>globalThis.older());
  assert.deepEqual(await peer.evaluate(()=>globalThis.store.readState().messages.map(m=>[m.id,m.text])),
    expected.map(row=>[row.id,row.profile.text]));
  assert.equal(await draft.inputValue(),'Keep this across pages');
});
