import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {createCore} from '../dist/core/app.js';
import {mock} from './sdk-provider.mjs';
import {openAccount,origin} from './web-account-fixture.mjs';

// After a successful upload the editor can still hold a data URL while SQLite
// has a media reference. The next turn must not require a reload.
for(const media of ['character avatar','user avatar','background','chat wallpaper','photo','removed avatar','replaced avatar','reloaded avatar'])
test('Private reply checks saved media before commit · '+media,async t=>{
  const {page,context,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}}],
    messages:[],settings:{systemLanguage:'en'},coupleDesktopRoleId:'a'
  },html=>probePhone(html,'globalThis.fixture={state,save}'));
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(await page.evaluate(async media=>{
    const {state,save}=globalThis.fixture,canvas=globalThis.document.createElement('canvas');
    canvas.width=canvas.height=4;
    const image=canvas.toDataURL('image/png');
    if(media==='user avatar')state.user.avatar=image;
    // Legacy invalid theme values get filtered. Current wallpaper uploads use chatWallpaper.
    else if(media==='background')state.settings.background=image;
    else if(media==='chat wallpaper')state.settings.chatWallpaper=image;
    else if(media==='photo')state.messages.push({id:crypto.randomUUID(),role:'a',author:'user',text:'',
      kind:'photo',photo:image,createdAt:Date.now()-100000});
    else state.roles[0].avatar=image;
    return save();
  },media),true);
  if(media==='chat wallpaper'){
    const wallpaper=repo.apps.read().apps.find(row=>row.id==='settings').value.chatWallpaper;
    assert.match(wallpaper,/^data:image\/png;base64,/);
    assert.equal(wallpaper,await page.evaluate(()=>globalThis.fixture.state.settings.chatWallpaper));
  }
  if(media==='reloaded avatar')await page.reload({waitUntil:'networkidle'});
  const other=['replaced avatar','reloaded avatar'].includes(media)?await context.newPage():undefined;
  if(other)await other.goto(origin,{waitUntil:'networkidle'});
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const task=randomUUID(),changed=media==='removed avatar'||!!other;
  const original=repo.get('char','a');
  let calls=0;
  await page.route('**/api/v1/b2/private-chat',async route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    calls++;
    if(other){
      assert.equal(await other.evaluate(()=>{
        const canvas=globalThis.document.createElement('canvas');
        canvas.width=canvas.height=4;
        canvas.getContext('2d').fillRect(0,0,4,4);
        globalThis.fixture.state.roles[0].avatar=canvas.toDataURL('image/png');
        return globalThis.fixture.save();
      }),true);
    }else if(changed){
      const row=repo.get('char','a'),profile=JSON.parse(row.payload);
      assert.ok(profile.avatar);
      profile.avatar='';
      repo.save('char','a',row.revision,profile,randomUUID(),randomUUID());
    }
    const data={turnId,attemptId,requestId:task,reply:{bubbles:['Original reply'],reaction:''}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  const ack=page.waitForRequest(r=>r.url().endsWith('/token-bill/result')&&r.postDataJSON().task===task);
  await page.locator('#chatForm textarea[name=message]').fill('Original question');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  const result=(await ack).postDataJSON();
  assert.equal(calls,1);
  assert.deepEqual(result,changed?{task,outcome:'save_failed',reason:'conflict'}:{task,outcome:'saved'});
  assert.deepEqual(repo.conversations.list('a',10).items.filter(m=>m.profile.author==='char').map(m=>m.profile.text),
    changed?[]:['Original reply']);
  if(other){
    const row=repo.get('char','a');
    assert.ok(row.revision>original.revision);
    assert.equal(JSON.parse(row.payload).avatar,JSON.parse(original.payload).avatar);
  }else if(changed)assert.ok(!JSON.parse(repo.get('char','a').payload).avatar);
});

test('A normal reply from the account server survives one rejected save without a second model call',async t=>{
  let calls=0,puts=0;
  const {page,authority:{repo},failures}=await openAccount(t,{
    roles:[{id:'a',name:'Synthetic',permissions:{}}],messages:[],settings:{systemLanguage:'en'}
  },undefined,options=>{
    const {repository}=options;
    const base='https://model.example.test/v1/',protocol='openai-compatible';
    repository.approve(base,repository.read().revision);
    const id=repository.save({base,protocol,label:'local',model:'synthetic',key:'fixture-phone-key',parameters:{}},repository.read().revision);
    repository.activate(id,repository.read().revision);
    options.chat.transport=async(url,input)=>{
      if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
      calls++;
      const {stream}=JSON.parse(input.body.toString());
      return new Response(mock(protocol,stream,false,false,{text:JSON.stringify({reply:'Synthetic reply'})}),
        {headers:{'content-type':stream?'text/event-stream':'application/json'}});
    };
    return createCore(options);
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.route('**/api/v1/business/page',async route=>{
    const r=route.request();
    if(r.method()==='PUT'&&r.postDataJSON().changes.some(change=>
      change.type==='messages'&&change.body.command.messages?.some(row=>row.profile.text==='Synthetic reply'))&&++puts===1){
      const id=randomUUID();
      repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id,revision:0,value:{id,body:'Concurrent'}});
    }
    await route.fallback();
  });
  const acknowledgement=page.waitForRequest('**/token-bill/result');
  await page.locator('#chatForm textarea[name=message]').fill('Original question');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  const bill=(await acknowledgement).postDataJSON();
  assert.deepEqual(failures.shift(),['/api/v1/business/page',409]);
  assert.equal(calls,1);
  assert.equal(puts,2);
  assert.equal(bill.outcome,'saved');
  assert.deepEqual(repo.conversations.list('a',10).items.map(m=>m.profile.text),['Original question','Synthetic reply']);
  assert.equal(repo.apps.read().notes[0].value.body,'Concurrent');
});

// A second writer can finish before the first page even asks for the latest head.
// There is no 409 in this ordering, so a rejection-only guard is insufficient.
for(const change of ['source','desktop','role','unrelated note','source with reaction','unrelated note with reaction',
  'source with insights','unrelated note with insights'])
test('Private reply rechecks the first write after another page changes '+change,async t=>{
  const reaction=change.endsWith('with reaction'),insights=change.endsWith('with insights');
  const {page,authority:{repo}}=await openAccount(t,{
    roles:['a','b'].map(id=>({id,name:'Synthetic '+id,permissions:{}})),
    messages:[],settings:{systemLanguage:'en',...(reaction&&{behavior8:true})},coupleDesktopRoleId:'a'
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const task=randomUUID();
  let calls=0,puts=0;
  page.on('request',r=>{
    if(r.method()==='PUT'&&r.url().endsWith('/business/page')&&r.postDataJSON().changes.some(change=>
      change.type==='messages'&&change.body.command.messages?.some(row=>row.profile.text==='Original reply')))puts++;
  });
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    calls++;
    if(change.startsWith('source')){
      const {id,revision}=repo.conversations.list('a',1).items[0];
      repo.conversations.saveMessages('a',randomUUID(),{action:'edit',target:{id,revision},patch:{text:'Edited'}});
    }else if(change==='desktop'){
      repo.social.saveRecord(randomUUID(),{domain:'social-settings',role:null,id:'selection',
        expectedRevision:repo.social.read().settings.revision,value:{coupleDesktopRoleId:'b'}});
    }else if(change==='role'){
      const row=repo.get('char','a');
      repo.save('char','a',row.revision,{...JSON.parse(row.payload),name:'New name'},randomUUID(),randomUUID());
    }else{
      const id=randomUUID();
      repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id,revision:0,value:{id,body:'Concurrent'}});
    }
    const data={turnId,attemptId,requestId:task,reply:{bubbles:['Original reply'],reaction:reaction?'❤️':'',
      ...(insights&&{insights:{thought:'Synthetic thought'}}),desktopNote:'Original note'}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  const ack=page.waitForRequest(r=>r.url().endsWith('/token-bill/result')&&r.postDataJSON().task===task);
  await page.locator('#chatForm textarea[name=message]').fill('Original question');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  const result=(await ack).postDataJSON(),ok=change.startsWith('unrelated note');
  assert.equal(calls,1);
  assert.deepEqual(repo.conversations.list('a',10).items.map(m=>m.profile.text),
    [change.startsWith('source')?'Edited':'Original question',...ok?['Original reply']:[]]);
  if(reaction)assert.equal(repo.conversations.list('a',10).items[0].profile.aiReaction,ok?'❤️':undefined);
  assert.deepEqual(repo.life.read().collections['desktop-note'].map(n=>n.payload.text),ok?['Original note']:[]);
  assert.equal(puts,Number(ok));
  assert.deepEqual(result,ok?{task,outcome:'saved'}:{task,outcome:'save_failed',reason:'conflict'});
  if(ok)assert.equal(repo.apps.read().notes[0].value.body,'Concurrent');
  if(change==='desktop')assert.equal(repo.social.read().settings.payload.coupleDesktopRoleId,'b');
  if(change==='role')assert.equal(JSON.parse(repo.get('char','a').payload).name,'New name');
});
test('Saved quick reactions reach private chat and persist on the original message',async t=>{
  const reactions='🫶 🫠 🥹 🤍 🥳 😘 🐈 🌷 👩‍💻 👋🏽 🇨🇳 1️⃣'.split(' ');
  const {page,authority:{repo}}=await openAccount(t,{roles:[{id:'a',name:'Synthetic',permissions:{}}],
    messages:[],settings:{systemLanguage:'en',behavior8:true,reactions}});
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  let offered;
  const task=randomUUID();
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId,input}=route.request().postDataJSON();
    offered=input.app.reactions;
    const data={turnId,attemptId,requestId:task,reply:{bubbles:['Received'],reaction:'🫶'}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  const ack=page.waitForRequest(r=>r.url().endsWith('/token-bill/result')&&r.postDataJSON().task===task);
  await page.locator('#chatForm textarea[name=message]').fill('Question');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  await ack;
  assert.equal(offered,reactions.join(' '));
  assert.equal(repo.conversations.list('a',10).items[0].profile.aiReaction,'🫶');
});
