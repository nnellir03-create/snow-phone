import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

async function chatPage(t,instrument,managed=false,extraRoles=[]){
  const {page,authority}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}},...extraRoles],
    messages:[],settings:{systemLanguage:'en'}
  },instrument);
  if(managed){
    await page.addInitScript(()=>{globalThis.snowTaskSupport=true;});
    await page.route('**/api/accounts/tasks',route=>route.fulfill({json:{pending:false}}));
  }
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const account=await page.locator('meta[name=snow-account]').getAttribute('content');
  await page.route('**/api/accounts/state',route=>route.fulfill({json:{id:account}}));
  const release=Promise.withResolvers(),calls=[];
  await page.route('**/api/v1/b2/app-tools/capabilities',async route=>{
    await release.promise;
    await route.fulfill({json:{localActions:true,chatContext:true,readingForum:true}});
  });
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId,input}=route.request().postDataJSON();
    calls.push(input.current.text);
    const data={turnId,attemptId,requestId:randomUUID(),reply:{bubbles:['Synthetic reply']}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  const send=async text=>{
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').tap();
  };
  const restore=async()=>assert.equal(await page.evaluate(async()=>{
    const previous=globalThis.snowAccount.signal;
    const restored=new Promise(resolve=>globalThis.addEventListener('snow-account-restored',resolve,{once:true}));
    for(const name of ['pagehide','pageshow'])globalThis.dispatchEvent(new globalThis.PageTransitionEvent(name,{persisted:true}));
    await restored;
    return previous.aborted&&previous!==globalThis.snowAccount.signal&&!globalThis.snowAccount.signal.aborted;
  }),true);
  return {page,authority,send,calls,release,restore};
}

test('a chat waiting for capabilities cannot borrow the next account page session',async t=>{
  const {page,authority,send,calls,release,restore}=await chatPage(t);
  const waiting=page.waitForRequest(r=>r.url().endsWith('/app-tools/capabilities'));
  await send('Previous page');
  await waiting;
  const before=authority.repo.watermark();
  try{await restore();}finally{release.resolve();}
  await page.locator('#chatForm .chat-send[type=submit]').waitFor();
  assert.deepEqual(calls,[]);
  assert.deepEqual(authority.repo.watermark(),before);
  await send('Fresh request');
  await page.locator('#thread').getByText('Synthetic reply',{exact:true}).waitFor();
  assert.deepEqual(calls,['Fresh request']);
});

async function holdSave(page,authority){
  await page.evaluate(id=>new Promise(held=>{
    void globalThis.navigator.locks.request('snow-phone-page-'+id,()=>new Promise(resolve=>{
      globalThis.releaseSave=resolve;
      held();
    }));
  }),authority.generation);
}

test('a user save queued before page exit commits once without starting a late private turn',async t=>{
  const {page,authority,send,calls,release,restore}=await chatPage(t);
  release.resolve();
  await holdSave(page,authority);
  await send('Saved once');
  await page.locator('#chatForm[data-saving]').waitFor();
  try{await restore();}finally{await page.evaluate(()=>globalThis.releaseSave());}
  await page.locator('#chatForm[data-saving]').waitFor({state:'detached'});
  await page.locator('#chatForm .chat-send[type=submit]').waitFor();
  assert.deepEqual(calls,[]);
  await page.reload();
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  assert.equal(await page.locator('#thread').getByText('Saved once',{exact:true}).count(),1);
  assert.deepEqual(calls,[]);
});

for(const managed of [false,true])test(managed
  ?'a managed manual song share finishes its original reply once after restoration'
  :'a standalone song share keeps its receipt without starting a late private turn',async t=>{
  const {page,authority,calls,release,restore}=await chatPage(t,html=>html.replace('async function save(avatarUpdate){',
    'globalThis.share=openMusicShare;async function save(avatarUpdate){'),managed);
  release.resolve();
  await holdSave(page,authority);
  await page.evaluate(()=>globalThis.share({originalId:'31',title:'Original song',artist:'Synthetic'}));
  const dialog=page.locator('[data-music-share][open]');
  await dialog.locator('[data-share-recipient=a]').tap();
  await dialog.locator('[data-share-send]').tap();
  try{await restore();}finally{await page.evaluate(()=>globalThis.releaseSave());}
  await dialog.waitFor({state:'detached'});
  await page.locator('#chatForm .chat-send[type=submit]').waitFor();
  const items=authority.repo.conversations.list('a',10).items;
  assert.deepEqual(calls,managed?['Shared song: Original song\nArtist: Synthetic']:[]);
  assert.deepEqual(items.filter(row=>row.profile.musicShare).map(row=>row.profile.musicShare.song.title),['Original song']);
  assert.deepEqual(items.slice(1).map(row=>row.profile.text),managed?['Synthetic reply']:[]);
});

for(const stop of [false,true])test('a next draft survives reentry and '+(stop?'manual stop':'reply completion'),async t=>{
  const {page,authority,send,calls,release}=await chatPage(t,undefined,true,[{id:'b',name:'Other',permissions:{}}]);
  release.resolve();
  const input=page.locator('#chatForm textarea[name=message]'),submit=page.locator('#chatForm .chat-send[type=submit]');
  const back=page.locator('.chat-header [data-action=back]');
  const held=Promise.withResolvers(),draft='下一句先打好 🌿';
  await page.route('**/api/v1/b2/private-chat',async route=>{
    await held.promise;
    return route.fallback();
  },{times:1});
  const request=page.waitForRequest(r=>r.url().endsWith('/private-chat'));
  await send('Sent once');
  await request;
  try{
    await back.tap();
    await page.locator('[data-role=a][data-go=chat]').tap();
    assert.equal(await input.inputValue(),'');
    await input.fill(draft);
    await input.evaluate(el=>el.setSelectionRange(1,5,'backward'));
    if(stop)await page.locator('[data-action=cancelChat]').tap();
    else held.resolve();
    await submit.waitFor();
    if(!stop)await page.locator('#thread').getByText('Synthetic reply',{exact:true}).waitFor();
    assert.equal(await input.inputValue(),draft);
    assert.deepEqual(await input.evaluate(el=>[el===globalThis.document.activeElement,el.selectionStart,
      el.selectionEnd,el.selectionDirection]),[!stop,1,5,'backward']);
    assert.deepEqual(authority.repo.conversations.list('a',10).items.map(row=>row.profile.text),
      stop?['Sent once']:['Sent once','Synthetic reply']);
    if(!stop){
      await submit.tap();
      await page.locator('#thread').getByText('Synthetic reply',{exact:true}).nth(1).waitFor();
      assert.deepEqual(calls,['Sent once',draft]);
      assert.equal(await input.inputValue(),'');
    }
    await back.tap();
    await page.locator('[data-role=b][data-go=chat]').tap();
    assert.equal(await input.inputValue(),'');
  }finally{held.resolve();}
});

test('staged chat parts have local actions and keep their own quotes until sent',async t=>{
  const {page,authority,send,calls,release}=await chatPage(t,undefined,true,[{id:'b',name:'Other',permissions:{}}]);
  release.resolve();
  const input=page.locator('#chatForm textarea[name=message]'),submit=page.locator('#chatForm .chat-send[type=submit]');
  const staged=page.locator('.chat-staged .bubble'),menu=page.locator('dialog.message-dialog[open]');
  const action=key=>menu.locator('[data-message="'+key+'"]');
  await page.route('**/api/v1/b2/app-tools/capabilities',route=>route.fulfill({
    json:{localActions:true,chatActions:true,chatContext:true,readingForum:true}
  }));
  await send('Original');
  await page.locator('#thread').getByText('Synthetic reply',{exact:true}).waitFor();
  await submit.waitFor();
  const before=authority.repo.watermark();
  await page.evaluate(()=>Object.defineProperty(globalThis.navigator,'clipboard',{value:{
    writeText:async text=>{globalThis.copied=text;}
  }}));
  await page.locator('#thread').getByText('Original',{exact:true}).tap();
  await action('quote').tap();
  await input.fill('First');
  await input.press('Enter');
  for(const [type,text] of [['insertLineBreak','Remove me'],['insertParagraph','Third']]){
    if(text==='Third'){
      await page.locator('#thread').getByText('Synthetic reply',{exact:true}).tap();
      await action('quote').tap();
    }
    await input.fill(text);
    assert.equal(await input.evaluate((el,inputType)=>el.dispatchEvent(new globalThis.InputEvent('beforeinput',
      {inputType,bubbles:true,cancelable:true})),type),false);
  }
  assert.equal(await staged.count(),3);
  await page.locator('.chat-header [data-action=back]').tap();
  await page.locator('[data-role=b][data-go=chat]').tap();
  assert.equal(await staged.count(),0);
  await page.locator('.chat-header [data-action=back]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await input.fill('Still typing 🌿');
  await staged.first().getByText('First',{exact:true}).tap();
  assert.equal(await menu.count(),1,'a single tap opens the staged message menu');
  assert.deepEqual(await menu.locator('.message-actions button').evaluateAll(nodes=>nodes.map(n=>n.dataset.message).sort()),
    ['copy','delete','edit']);
  await action('edit').tap();
  assert.equal(await menu.locator('textarea').inputValue(),'First');
  await menu.locator('textarea').fill('Edited <one>');
  await action('commit').tap();
  await staged.nth(1).press('Enter');
  await action('delete').tap();
  await page.locator('dialog[data-phone-question=confirm] [value=accept]').tap();
  await menu.waitFor({state:'hidden'});
  assert.equal(await staged.count(),2);
  await staged.last().press('Space');
  await action('copy').tap();
  assert.equal(await page.evaluate(()=>globalThis.copied),'Third');
  if(await menu.count())await action('close').tap();
  assert.deepEqual(await staged.locator('span.bubble-text').allTextContents(),['Edited <one>','Third']);
  assert.deepEqual(await staged.locator('blockquote').allTextContents(),['Original','Synthetic reply']);
  assert.equal(await input.inputValue(),'Still typing 🌿');
  assert.deepEqual(authority.repo.watermark(),before);
  assert.deepEqual(calls,['Original']);
  await submit.tap();
  await page.locator('#thread .char-bubble').getByText('Synthetic reply',{exact:true}).nth(1).waitFor();
  await submit.waitFor();
  assert.deepEqual(calls,['Original','Edited <one>\nThird\nStill typing 🌿']);
  const saved=authority.repo.conversations.list('a',10).items.map(row=>row.profile).at(-2);
  assert.deepEqual(saved.bubbleParts,['Edited <one>','Third','Still typing 🌿']);
  assert.deepEqual(saved.quoteParts,[0,1]);
  for(const reload of [false,true]){
    if(reload){
      await page.reload();
      await page.locator('#dock [data-go=messages]').tap();
      await page.locator('[data-role=a][data-go=chat]').tap();
    }
    for(const text of saved.bubbleParts){
      await page.locator('#thread').getByText(text,{exact:true}).tap();
      for(const key of ['quote','edit','delete','withdraw','couple','longTerm'])assert.equal(await action(key).count(),1,key);
      await action('close').tap();
    }
  }
});
