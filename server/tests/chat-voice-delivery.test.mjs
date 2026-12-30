import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';
import {probePhone} from '../../tests/phone-fixture.cjs';

test('A saved voice reply finishes on the message list without autoplay and survives returning to chat',async t=>{
  const {page,authority:{repo},failures}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{},voiceId:'test-voice'}],
    messages:[],settings:{toggle1:true,charAutoVoice:true,systemLanguage:'en'}
  },html=>probePhone(html,`
    globalThis.voiceStatus=()=>!pageWrites.outstandingSaves&&state.messages[1]?.charMedia?.status;
    globalThis.orphanVoice=()=>renderBubble({role:'a',author:'char',text:'Interrupted transcript',
      charMedia:{kind:'voice',status:'pending',selectedAt:Date.now()}});
  `));
  const release=Promise.withResolvers();
  await page.addInitScript(()=>{
    globalThis.plays=0;
    globalThis.HTMLMediaElement.prototype.play=async()=>{globalThis.plays++;};
  });
  let voices=0;
  await page.route('**/api/v1/b2/private-chat',async route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    await release.promise;
    const reply={bubbles:['Private voice transcript'],media:{kind:'voice',bubbleIndex:0}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify({turnId,attemptId,requestId:randomUUID(),reply})+'\n\n'});
  });
  await page.route('**/api/v1/b2/voice/settings',route=>route.fulfill({json:{revision:1,configs:[]}}));
  await page.route('**/api/v1/b2/voice/tts',route=>{
    voices++;
    return route.fulfill({json:{audio:'SUQzQUJDRA==',mime:'audio/mpeg'}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('#dock [data-go=messages]').tap();
  const chat=page.locator('[data-role=a][data-go=chat]');
  await chat.tap();
  try{
    const started=page.waitForRequest(r=>r.url().endsWith('/private-chat'));
    await page.locator('#chatForm textarea[name=message]').fill('Send a voice note');
    await page.locator('#chatForm .chat-send[type=submit]').tap();
    await started;
    await page.locator('.chat-header [data-action=back]').tap();
    await chat.waitFor();
  }finally{release.resolve();}
  await page.waitForFunction(()=>['cancelled','failed','done'].includes(globalThis.voiceStatus()));
  await page.waitForLoadState('networkidle');
  assert.deepEqual([voices,await page.evaluate(()=>globalThis.voiceStatus()),await page.evaluate(()=>globalThis.plays)],[1,'done',0]);
  assert.equal(repo.conversations.list('a',10).items[1].profile.charMedia.status,'done');
  assert.doesNotMatch(await chat.innerText(),/Private voice transcript/);
  await chat.tap();
  await page.locator('#thread [data-character-voice]').waitFor();
  assert.doesNotMatch(await page.locator('#thread').innerText(),/Private voice transcript/);
  assert.match(await page.evaluate(()=>globalThis.orphanVoice()),/<details[^>]*>.*Interrupted transcript.*<\/details>/);
  assert.deepEqual(failures,[]);
});

test('Proactive audio replaces the hidden transcript without disturbing a draft',async t=>{
  const {page,failures}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true},voiceId:'test-voice'}],
    messages:[],settings:{toggle0:true,interval:1440,charAutoVoice:true,systemLanguage:'en'}
  },html=>probePhone(html,"globalThis.wake=()=>checkAccountContact({scheduled:true,tasks:[{kind:'idle',role:'a'}]})"));
  const release=Promise.withResolvers();
  await page.route('**/api/v1/b2/account-wake',route=>route.fulfill({json:{message:{
    id:randomUUID(),author:'char',kind:'proactive',role:'a',text:'Proactive spoken words',createdAt:Date.now()
  },media:{kind:'voice',bubbleIndex:0}}}));
  await page.route('**/api/v1/b2/voice/settings',route=>route.fulfill({json:{revision:1,configs:[]}}));
  await page.route('**/api/v1/b2/voice/tts',async route=>{
    await release.promise;
    return route.fulfill({json:{audio:'SUQzQUJDRA==',mime:'audio/mpeg'}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const input=page.locator('#chatForm textarea[name=message]');
  try{
    const started=page.waitForRequest(r=>r.url().endsWith('/voice/tts'));
    await page.evaluate(()=>globalThis.wake());
    await started;
    assert.doesNotMatch(await page.locator('#thread').innerText(),/Proactive spoken words/);
    await input.fill('Unsent draft');
  }finally{release.resolve();}
  await page.locator('#thread [data-character-voice]').waitFor();
  assert.equal(await input.inputValue(),'Unsent draft');
  assert.deepEqual(failures,[]);
});

for(const scenario of ['sequence','single','failure','overlap'])test('Voice delivery without blocking the next message · '+scenario,async t=>{
  const {page,authority:{repo},failures}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{},voiceId:'test-voice'}],
    messages:[],settings:{charAutoVoice:true,systemLanguage:'en',replies2:true,maxReplies:3}
  });
  const release=Promise.withResolvers(),started=Promise.withResolvers(),second=Promise.withResolvers();
  const text='Synthetic spoken words',next='The next written bubble';
  let calls=0,voices=0;
  await page.route('**/api/v1/b2/private-chat',async route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    const reply=++calls===1?{bubbles:scenario==='sequence'?[text,next]:[text],media:{kind:'voice',bubbleIndex:0}}:
      {bubbles:['Second turn']};
    if(calls===2&&scenario==='overlap')await second.promise;
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify({turnId,attemptId,requestId:randomUUID(),reply})+'\n\n'});
  });
  await page.route('**/api/v1/b2/voice/settings',route=>route.fulfill({json:{revision:1,configs:[]}}));
  await page.route('**/api/v1/b2/voice/tts',async route=>{
    voices++;
    started.resolve(route.request().postDataJSON());
    await release.promise;
    return scenario==='failure'?route.fulfill({status:502,json:{error:'voice_permission_denied'}}):
      route.fulfill({json:{audio:'SUQzQUJDRA==',mime:'audio/mpeg'}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const send=async value=>{
    await page.locator('#chatForm textarea[name=message]').fill(value);
    await page.locator('#chatForm .chat-send[type=submit]').tap();
  };
  const thread=page.locator('#thread');
  try{
    const dispatched=page.waitForRequest(r=>r.url().endsWith('/voice/tts'));
    await send('Please send me a voice message');
    await dispatched;
    assert.equal((await started.promise).text,text);
    assert.equal(repo.conversations.list('a',10).items[1].profile.charMedia.status,'pending');
    if(scenario==='sequence'){
      assert.equal(await thread.getByText(next,{exact:true}).count(),0,'synthesis starts before later bubbles arrive');
      await thread.getByText(next,{exact:true}).waitFor();
    }
    assert.doesNotMatch(await thread.innerText(),/Synthetic spoken words|正在生成语音|Generating voice/);
    if(scenario!=='failure'){
      const nextRequest=page.waitForRequest(r=>r.url().endsWith('/private-chat'));
      await send('A follow-up');
      await nextRequest;
      if(scenario==='overlap'){
        release.resolve();
        await thread.locator('[data-character-voice]').waitFor();
        second.resolve();
      }
      await thread.getByText('Second turn',{exact:true}).waitFor();
    }
  }finally{release.resolve();second.resolve();}
  if(scenario==='failure')await thread.getByText(text,{exact:true}).waitFor();
  else{
    await thread.locator('[data-character-voice]').waitFor();
    assert.doesNotMatch(await thread.innerText(),/Synthetic spoken words/);
    await thread.locator('[data-character-voice] summary').click();
    await thread.getByText(text,{exact:true}).waitFor();
    const rows=repo.conversations.list('a',10).items.map(r=>r.profile);
    assert.equal(rows[1].charMedia.status,'done');
    assert.equal(rows.at(-1).text,'Second turn');
  }
  assert.equal(voices,1);
  assert.deepEqual(failures,[]);
});
