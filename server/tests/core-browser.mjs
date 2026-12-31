import {probePhone} from '../../tests/phone-fixture.cjs';
import {onPhoneDialog} from '../../tests/phone-dialogs.cjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {sceneFixtures} from './app-browser-fixtures.mjs';

const encoder=new TextEncoder();
const payload=(content)=>encoder.encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
const end=encoder.encode('data: [DONE]\n\n');
const firstMessage='首轮\n补充一行';

test('core private chat uses SQLite snapshot and saves only terminal replies without using the Gateway', {timeout:25000}, async t=>{
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  process.env.SNOW_PHONE_MUSIC_PORT=String(port);
  const origin='http://127.0.0.1:'+port,base=origin+'/api/v1/b2';
  const repository=new ConfigRepository(':memory:');
  const bootstrap='synthetic_core_browser_bootstrap_12345678';
  const tailnet={origin:'https://snow-phone.browser.ts.net',login:'owner@example.test',bootstrap:'synthetic_browser_tailnet_12345678901'};
  const seen=[],modelLists=[],speech=[];
  let complete, began, cancelled, holdTranscription;
  const app=createCore({port,bootstrap,tailnet,repository,approveAddress:async url=>{
    assert.equal(url.href,'https://new-model.example.test/v1beta/');
  },transport:async(url,request)=>{
    if(url.hostname==='fixture-voice.example.test'){
      speech.push(url.pathname);
      if(url.pathname.endsWith('/speech-to-text')){
        assert.equal(request.headers['xi-api-key'],'synthetic-stt-key');
        assert.match(Buffer.from(request.body).toString(),/scribe-fixture/);
        assert.match(Buffer.from(request.body).toString(),/name="language_code"\r\n\r\nen/);
        if(holdTranscription)return holdTranscription(request.signal);
        return Response.json({text:'合成通话原文'});
      }
      assert.equal(request.headers['xi-api-key'],'synthetic-tts-key');
      return new Response(Uint8Array.of(255,251,144,100),{headers:{'Content-Type':'audio/mpeg'}});
    }
    if(request.method==='GET'){
      modelLists.push([url.href,request.headers.Authorization]);
      return Response.json({data:[{id:'fixture-phone-form-model'},{id:'alternate-model'}]});
    }
    const body=JSON.parse(Buffer.from(request.body).toString());
    const current=body.messages.at(-1).content;
    seen.push({url:url.href,key:request.headers.Authorization,body});
    if(current==='failure')return new Response('',{status:429});
    const text={
      'Write a desktop note.':'Desktop note','Write a note about the supplied garden record.':'Garden note',
      '合成玩具对话':'Toys reply','合成共读问题':'Book reply','合成通话原文':'Call reply','通话文字测试':'Typed call reply',
      'Synthetic forum reply source':'Forum reply','合成邀请回答':'Invitation reply','这条是用于验证的评论':'Moment reply',
      'Write a new post for Moments.':'Moment post','Write today’s daily invitation.':'Daily invitation',
      'Write the character’s schedule for the supplied day.':['00','05','08','11','14','17','20','23']
        .map(hour=>hour+':00 Fixture '+hour).join('\n'),
      'Write the character’s diary for the supplied day.':'Fixture diary reflection',
      'Send one check-in message about the queued habit records.':'Habit summary',
      'Choose a time and write today’s desktop note.':'{"publishAt":"18:20","text":"合成定时留言"}'
    }[current];
    const structured={
      'Generate fictional delivery shops.':[{name:'Shop '+body.model,category:'Fixture',description:'Synthetic shop',
        menu:[{name:'Noodles',description:'Synthetic meal',price:12}]}],
      'Generate fictional phone content.':{notes:[{title:'Phone '+body.model,text:'Synthetic note'}],
        books:[{title:'Fixture book',author:'Fixture author',progress:40,annotation:'合成书架批注'}]},
      'Recommend fictional shopping items.':[{title:'Item '+body.model,description:'Synthetic product',price:12,category:'家居'}]
    }[current];
    if(text||structured)return Response.json({choices:[{message:{content:text?
      (current==='Choose a time and write today’s desktop note.'?text:text+' '+body.model):JSON.stringify(structured)}}]});
    if(body.messages[0].content.startsWith('Generate distinct fictional')){
      const fields=JSON.parse(body.messages.find(message=>message.content.startsWith('Application context\n')).content.split('\n')[1]);
      const posts=Array.from({length:Number(fields.postCount)},(_,index)=>({name:'Fixture '+index,handle:'fixture_'+index,
        bio:'Synthetic bio',text:'Forum post '+body.model,comments:index?[]:Array(Number(fields.replyCount)).fill('Fixture comment')}));
      return Response.json({choices:[{message:{content:JSON.stringify(current==='合成用户原文'?{posts:posts.slice(0,1)}:posts)}}]});
    }
    if(!body.stream)return Response.json({choices:[{message:{content:'{"reply":"JSON 模式"}'}}],
      ...(current==='JSON'&&{usage:{prompt_tokens:5,completion_tokens:3,total_tokens:8}})});
    return new Response(new ReadableStream({start(stream){
      if(current==='empty'){stream.enqueue(end);stream.close();return;}
      if(current==='broken'){stream.enqueue(payload('{"reply":"未完成'));stream.close();return;}
      stream.enqueue(payload('{"reply":["合成回复甲",'));
      const finish=()=>{
        stream.enqueue(payload(current==='合成手机消息'?
          '"合成回复乙"],"insights":{"thought":"合成新想法","perspective":"合成看法","wish":"合成心愿"}}':current==='合成后续消息'?
          '"第二轮合成回复"],"insights":{"thought":null,"perspective":"更新后的看法","wish":null}}':'"合成回复乙"]}'));
        stream.enqueue(end);stream.close();
      };
      if(current==='补充一行'){
        complete=finish;began();
      }else if(current==='取消请求'){
        request.signal.addEventListener('abort',()=>{cancelled();stream.error(request.signal.reason);},{once:true});
      }else finish();
    }}),{headers:{'Content-Type':'text/event-stream'}});
  }});
  await app.listen({host:'127.0.0.1',port});
  t.after(()=>{app.server.closeAllConnections();return app.close();});
  for(const [route,method] of [['health','GET'],['session','GET'],['models','GET'],['text','POST'],['text/stream','POST'],
    ['images','POST'],['voice/transcriptions','POST'],['voice/speech','POST']]){
    const retired=await fetch(origin+'/api/v1/ai/'+route,{method,headers:{Origin:origin}});
    assert.equal(retired.status,410);
    assert.equal((await retired.json()).error.code,'legacy_ai_route_retired');
  }
  for(const [name,key] of [['alpha','fixture-key-alpha'],['beta','fixture-key-beta']]){
    const base='https://'+name+'.example.test/custom/';
    repository.approve(base,repository.read().revision);
    const parameters=name==='beta'?{temperature:0,tokens:600}:{temperature:0};
    const id=repository.save({label:name,base,key,model:'model-'+name,protocol:'openai-compatible',parameters},repository.read().revision);
    if(name==='alpha')repository.activate(id,repository.read().revision);
  }
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  // Fixed Date instances below are constructed in the Node runner time zone.
  const context=await browser.newContext({timezoneId:Intl.DateTimeFormat().resolvedOptions().timeZone});
  const blocked=[];
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  context.on('request',request=>{if(request.url().includes('/api/v1/ai/'))blocked.push(request.url());});
  const page=await context.newPage();
  await page.route(origin+'/',async route=>{
    const response=await route.fetch();
    const html=await response.text();
    assert.match(html,/<script src="frontend\/start\.js"><\/script>/);
    await route.fulfill({response,body:probePhone(html,sceneFixtures)});
  });
  page.setDefaultTimeout(5000);
  const dialogs=[];
  await onPhoneDialog(page,dialog=>{dialogs.push(dialog.type());return dialog.dismiss();});
  const key='xiaoshouji-demo-v1';
  const seed={roles:[{id:'alpha',name:'合成甲',gender:'女',bs:'合成人设',prompt:'角色原始提示'},{id:'beta',name:'合成乙'}],
    messages:[{role:'beta',author:'user',text:'另一个角色独有消息'}],posts:[],
    worldbooks:[{id:'fixture-lore',name:'合成世界书',enabled:true,scenes:['chat'],roles:['alpha'],depth:10,budget:1500,entries:[
      {id:'always',name:'Always',content:'匹配常驻原文',enabled:true,mode:'always',keywords:[]},
      {id:'match',name:'Matched',content:'匹配关键词原文',enabled:true,mode:'keyword',keywords:['首轮']},
      {id:'miss',name:'Unmatched',content:'未触发条目',enabled:true,mode:'keyword',keywords:['未命中']}]}],
    desktopNotes:[{roleId:'alpha',author:'合成甲',text:'已有留言',createdAt:Date.now()}],
    settings:{language:'日本語',systemLanguage:'en',maxReplies:2,history:2,replies2:true}};
  await page.goto(origin+'/model-settings/#'+bootstrap);
  await page.getByText('当前激活 · alpha · model-alpha').waitFor();
  await page.goto(origin+'/?maintenance=1');
  await page.evaluate(({key,seed})=>localStorage.setItem(key,JSON.stringify(seed)),{key,seed});
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('snow-phone-text-credentials',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('credentials');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const database=request.result;
      const tx=database.transaction('credentials','readwrite');
      tx.objectStore('credentials').put('synthetic-old-key-record','profile:fixture');
      tx.oncomplete=()=>{database.close();resolve();};
      tx.onabort=()=>{database.close();reject(tx.error);};
    };
  }));
  await context.addInitScript(()=>{
    const open=indexedDB.open.bind(indexedDB);
    window.__legacyCredentialOpens=0;
    window.__readSyntheticLegacyCredential=()=>new Promise((resolve,reject)=>{
      const request=open('snow-phone-text-credentials');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const database=request.result;
        const tx=database.transaction('credentials','readonly');
        const record=tx.objectStore('credentials').get('profile:fixture');
        tx.oncomplete=()=>{database.close();resolve(record.result);};
        tx.onabort=()=>{database.close();reject(tx.error);};
      };
    });
    indexedDB.open=(name,...args)=>{
      if(name==='snow-phone-text-credentials')window.__legacyCredentialOpens++;
      return open(name,...args);
    };
  });
  await page.goto(origin);
  const enter=async()=>{
    await page.locator('#dock [data-go=messages]').click();
    await page.locator('[data-go=chat][data-role=alpha]').click();
  };
  const send=async(text)=>{
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').click();
  };
  const messages=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).messages,key);
  await enter();
  const first=new Promise(resolve=>{began=resolve;});
  const draft=page.locator('#chatForm textarea[name=message]');
  assert.equal(await draft.getAttribute('enterkeyhint'),'enter');
  await draft.fill('首轮');await draft.press('Enter');
  assert.equal(await draft.inputValue(),'');
  assert.deepEqual(await page.locator('.chat-staged .bubble-text').allTextContents(),['首轮']);
  await draft.fill('补充一行');await draft.press('Enter');
  assert.equal(await draft.inputValue(),'');
  assert.deepEqual(await page.locator('.chat-staged .bubble-text').allTextContents(),['首轮','补充一行']);
  const sentStatuses=await page.locator('.chat-staged .bubble + .chat-delivery-status').allTextContents();
  assert.equal(sentStatuses.length,2);
  assert.ok(sentStatuses.every(text=>/^(已发送|Sent)$/.test(text)));
  assert.equal(seen.length,0);
  assert.ok(!(await messages()).some(message=>['首轮','补充一行',firstMessage].includes(message.text)));
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await Promise.race([first,page.getByText(/回复失败/).waitFor().then(async()=>assert.fail(await page.getByText(/回复失败/).textContent()))]);
  const state=repository.read();
  repository.activate(state.configs.find(item=>item.label==='beta').id,state.revision);
  assert.equal((await messages()).filter(message=>message.author==='char').length,0);
  complete();
  await page.getByText('合成回复乙',{exact:true}).waitFor();
  assert.equal((await messages()).filter(message=>message.text===firstMessage).length,1);
  assert.equal(await page.locator('.chat-staged .bubble').count(),0);
  assert.deepEqual((await messages()).find(message=>message.text===firstMessage).bubbleParts,['首轮','补充一行']);
  assert.deepEqual(await page.locator('#thread .bubble.mine .bubble-text').allTextContents(),['首轮','补充一行']);
  const chatMessages=seen[0].body.messages;
  const worldbook=chatMessages.find(row=>row.content.startsWith('Worldbook entries\n'))?.content;
  assert.match(worldbook??'',/匹配常驻原文/);
  assert.match(worldbook,/匹配关键词原文/);
  assert.doesNotMatch(worldbook,/未触发条目/);
  const persona=JSON.parse(chatMessages.find(row=>row.content.startsWith('Persona\n')).content.slice(8));
  assert.equal(persona.gender,'女');
  assert.equal(persona.prompt,'角色原始提示');
  const gap=await page.locator('#thread .bubble.mine').evaluateAll(([first,second])=>({
    actual:second.getBoundingClientRect().top-first.getBoundingClientRect().bottom,
    expected:parseFloat(globalThis.getComputedStyle(first.closest('.thread')).rowGap)
  }));
  assert.equal(gap.actual,gap.expected);
  assert.match(await page.locator('[data-bubble] + .chat-delivery-status').innerText(),/^(已读|Read)$/);
  assert.equal(await page.locator('[data-action=chatUsage]').count(),0);
  const diagnostic=await page.locator('#chatInsights [data-history-diagnostic]').textContent();
  assert.match(diagnostic,/Requested turns: 2/);
  assert.match(diagnostic,/Included turns: 0/);
  assert.match(diagnostic,/No eligible history/);
  await send('次轮');
  await page.getByText('合成回复乙',{exact:true}).nth(1).waitFor();
  const directStatus=page.locator('.chat-status-item').filter({has:page.getByText('次轮',{exact:true})})
    .locator('[data-bubble] + .chat-delivery-status');
  assert.match(await directStatus.innerText(),/^(已读|Read)$/);
  assert.deepEqual(seen.slice(0,2).map(({url,key,body})=>[url,key,body.model,body.temperature]),[
    ['https://alpha.example.test/custom/chat/completions','Bearer fixture-key-alpha','model-alpha',0],
    ['https://beta.example.test/custom/chat/completions','Bearer fixture-key-beta','model-beta',0]
  ]);
  for(const {body} of seen.slice(0,2)){
    assert.deepEqual(body.messages.filter(m=>['首轮','补充一行',firstMessage].includes(m.content)),
      [{role:'user',content:'首轮'},{role:'user',content:'补充一行'}]);
  }
  assert.match(JSON.stringify(seen[0].body.messages),/合成人设/);
  assert.ok(seen[0].body.messages.some(message=>message.content.includes('"responseLanguage":"ja"')));
  assert.doesNotMatch(JSON.stringify(seen[0].body.messages),/另一个角色独有消息/);
  assert.equal(seen[0].body.messages.at(-1).content,'补充一行');
  const abort=new Promise(resolve=>{cancelled=resolve;});
  await send('取消请求');
  await page.getByText(/正在接收回复/).waitFor();
  assert.equal(await page.locator('#thread [data-action=cancelChat]').count(),0);
  const stop=page.locator('#chatForm .chat-send[data-action=cancelChat]');
  assert.equal(await stop.locator('rect').count(),1);
  await stop.click();await abort;
  await page.locator('#chatForm .chat-send[type=submit]').waitFor();
  await page.locator('#thread small[role=status] [data-action=retryChat] svg').waitFor();
  assert.equal((await messages()).filter(message=>message.author==='char').length,4);
  await page.reload();await enter();
  await page.getByText('合成回复乙',{exact:true}).nth(1).waitFor();
  const previousAttempt=(await messages()).filter(message=>message.author==='char').at(-1).attemptId;
  await page.locator('[data-bubble]').filter({hasText:'合成回复乙'}).last().click();
  await page.locator('[data-message=regen]').click();
  await page.waitForFunction(({key,previousAttempt})=>JSON.parse(localStorage.getItem(key)).messages
    .filter(message=>message.author==='char').at(-1).attemptId!==previousAttempt,{key,previousAttempt});
  // The first saved bubble can precede the final chat render. Wait for the
  // composer to return before mounting the synthetic book panel in this view.
  await page.locator('#chatForm .chat-send[type=submit]').waitFor();
  await page.getByText('合成回复乙',{exact:true}).nth(1).waitFor();
  assert.equal((await messages()).filter(message=>message.text==='次轮').length,1);
  assert.deepEqual(await page.evaluate(async()=>[
    window.__legacyCredentialOpens,await window.__readSyntheticLegacyCredential()
  ]),[0,'synthetic-old-key-record']);

  const auth=await fetch(base+'/session',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+bootstrap}});
  const headers={Origin:origin,cookie:auth.headers.get('set-cookie').split(';')[0],
    'X-Snow-CSRF':(await auth.json()).csrf,'Content-Type':'application/json'};
  const postSettings=(path,body)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(body)});
  const revision=repository.read().revision;
  const unauthenticated=await fetch(base+'/language/desktop-note',{method:'POST',headers:{Origin:origin}});
  assert.equal(unauthenticated.status,401);
  const withoutCsrf=await fetch(base+'/language/desktop-note',{method:'POST',headers:{Origin:origin,cookie:headers.cookie}});
  assert.equal(withoutCsrf.status,403);
  const probe={revision,mode:'json',attemptId:randomUUID()};
  assert.equal((await (await postSettings('/probe',probe)).json()).reply,'{"reply":"JSON 模式"}');
  assert.equal((await postSettings('/probe',probe)).status,409);
  assert.equal((await postSettings('/grants',{revision,mode:'json',confirmed:true})).status,404);
  const post=(path,body)=>fetch(base+'/private-chat'+path,{method:'POST',headers,body:JSON.stringify(body)});
  async function submit(text,stream=false){
    const identity={turnId:randomUUID(),attemptId:randomUUID()};
    const body={...identity,input:{current:{text},history:[]},context:{},stream};
    return {response:await post('',body),body};
  }
  const {response,body}=await submit('JSON');
  const jsonResult=await response.json();
  assert.deepEqual(jsonResult.reply.bubbles,['JSON 模式']);
  assert.deepEqual(jsonResult.actualUsage,{input:5,output:3,total:8});
  assert.equal((await post('',body)).status,409);
  assert.equal((await post('',{...body,model:'forbidden'})).status,400);
  for(const [input,expected] of [['empty','empty_upstream_reply'],['broken','provider_stream_incomplete']]){
    const {response}=await submit(input,true);
    const result=await response.text();assert.match(result,new RegExp(expected));assert.doesNotMatch(result,/event: done/);
  }
  assert.equal((await (await submit('failure')).response.json()).error.code,'upstream_rate_limited');
  assert.equal((await post('/authorize',{})).status,404);
  assert.equal(seen.length,9);
  const languageScenes={
    'desktop-note':{},'garden-note':{gardenRecord:'原始便签'},'delivery-shops':{theme:'合成主题',existingNames:''},
    'phone-sync':{phoneContext:'合成资料'},'shopping-recommendation':{categories:'合成分类',conversation:'合成对话'},
    'toys-chat':{interactionPreferences:'合成原文'},'forum-generate':{postCount:'2',replyCount:'0'},
    'forum-reply':{actorKind:'character'},'book-discussion':{excerpt:'保留阅读原文'},'voice-call-text':{},'model-test':{},
    'moment-reply':{},'together-invite':{invitationKind:'answer'}
  };
  for(const label of ['alpha','beta']){
    const state=repository.read();
    repository.activate(state.configs.find(item=>item.label===label).id,state.revision);
    for(const [scene,app] of Object.entries(languageScenes)){
      const count=seen.length;
      const response=await postSettings('/language/'+scene,{turnId:randomUUID(),attemptId:randomUUID(),stream:false,
        input:{current:{text:'合成用户原文'},history:[],app},context:{}});
      const result=await response.json();
      assert.equal(response.status,200,scene+' '+JSON.stringify(result));
      assert.equal(result.revision,repository.read().revision);
      assert.equal(result.calls,1);assert.equal(seen.length,count+1);
      const outbound=seen.at(-1);
      assert.equal(outbound.url,'https://'+label+'.example.test/custom/chat/completions');
      assert.equal(outbound.key,'Bearer fixture-key-'+label);
      assert.equal(outbound.body.model,'model-'+label);
      assert.equal(outbound.body.temperature,0);
      const expectedBudget=label==='beta'?600:({'delivery-shops':3072,'shopping-recommendation':2048}[scene]??4096);
      assert.equal(outbound.body.max_tokens,expectedBudget);
      assert.doesNotMatch(outbound.body.messages[0].content,/\p{Script=Han}/u);
      assert.equal(outbound.body.messages.at(-1).content,'合成用户原文');
    }
  }
  // Exercise the real browser app handlers and verify their normal browser writes.
  const beforeApps=seen.length;
  const appResults=await page.evaluate(()=>globalThis.sceneFixtures.runApps());
  assert.deepEqual(appResults,['Desktop note','Garden note','Shop','Phone','Item','Toys reply'].map(value=>value+' model-beta'));
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).inspectedPhones.alpha.content.books[0].annotation,key),'合成书架批注');
  await page.evaluate(()=>globalThis.sceneFixtures.openBook());
  await page.locator('#bookChat [name=question]').fill('合成共读问题');
  await page.locator('#bookChat button[type=submit]').click();
  await page.getByText('Book reply model-beta',{exact:true}).waitFor();
  await page.waitForFunction(()=>globalThis.sceneFixtures.bookSaved('Book reply model-beta'));
  await page.evaluate(()=>globalThis.sceneFixtures.closeBook());
  await page.goto(origin);
  await page.evaluate(()=>globalThis.go('X 论坛'));
  await page.locator('[data-forum=refresh]').click();
  await page.getByText('Forum post model-beta',{exact:true}).first().click();
  await page.locator('#forumCompose textarea[name=text]').fill('Synthetic forum reply source');
  await page.locator('#forumCompose button.primary').click();
  await page.getByText('Forum reply model-beta',{exact:true}).waitFor();
  const startCall=async()=>{
    await page.evaluate(()=>globalThis.sceneFixtures.openCall());
    await page.locator('[data-action=extras]').click();
    await page.locator('[data-extra="语音通话"]').click();
    await page.locator('section.voice-call [data-call-lobby]').waitFor();
    assert.equal(await page.locator('dialog.voice-call').count(),0);
    assert.equal(await page.locator('.voice-call [data-call-active]').isVisible(),false);
  };
  const callShots=process.env.SNOW_PHONE_CALL_SHOTS;
  if(callShots)mkdirSync(callShots,{recursive:true});
  const callShot=async name=>{if(callShots)await page.locator('.voice-call').screenshot({
    path:join(callShots,name+'.png'),animations:'disabled'
  });};
  for(const capability of ['tts','stt']){
    const id=repository.voice.save({revision:repository.voice.read().revision,label:capability,
      base:'https://fixture-voice.example.test/fixture-voice/v1/',protocol:'elevenlabs-native',
      capability,model:capability==='tts'?'speech-fixture':'scribe-fixture',voiceId:'test-voice',
      key:'synthetic-'+capability+'-key',parameters:{}});
    repository.voice.activate(id,repository.voice.read().revision);
    if(capability==='tts'){
      await page.evaluate(()=>globalThis.sceneFixtures.setCallBackdrop('暖杏色'));
      await startCall();
      const call=page.locator('.voice-call');
      await callShot('call-lobby');
      await call.locator('[data-call-settings]').click();
      assert.equal(await call.locator('[name=pause]').getAttribute('min'),'10');
      assert.equal(await call.locator('[name=pause]').getAttribute('max'),'40');
      await call.locator('[name=language]').click();
      await page.locator('#snow-select-options [role=option]').getByText('English',{exact:true}).click();
      assert.equal(await call.locator('[name=language]').inputValue(),'en');
      await call.locator('[name=history]').uncheck();
      await call.locator('[name=archive]').check();
      await call.locator('[name=memory]').check();
      await callShot('call-settings');
      await call.locator('[data-call-done]').click();
      assert.equal(await call.evaluate(element=>element.ownerDocument.defaultView.getComputedStyle(element).backgroundColor),'rgb(255, 246, 237)');
      await call.locator('[data-call-start]').click();
      assert.equal(await call.locator('[data-call-exit]').isVisible(),false);
      assert.equal(await call.locator('[data-call-settings]').isVisible(),false);
      assert.equal((await call.locator('[data-talk]').boundingBox()).width,(await call.locator('[data-end]').boundingBox()).width);
      await call.locator('[data-talk]').click();
      assert.equal(await call.locator('[data-talk]').getAttribute('aria-pressed'),'true');
      assert.equal(await call.locator('[role=status]').textContent(),'');
      await call.locator('[name=message]').fill('通话文字测试');
      await callShot('call-active');
      await call.locator('.call-composer button').click();
      await call.locator('[data-transcript]').getByText('Typed call reply model-beta').waitFor();
      assert.equal(await call.locator('.call-message.mine').textContent(),'通话文字测试');
      assert.equal(await call.locator('.call-message:not(.mine)').textContent(),'Typed call reply model-beta');
      await call.locator('.call-composer button:enabled').waitFor();
      assert.equal(await call.locator('.call-composer').evaluate(element=>element.ownerDocument.defaultView.getComputedStyle(element).backgroundColor),'rgba(0, 0, 0, 0)');
      assert.equal(await call.locator('audio[controls]').count(),0);
      assert.equal(await call.locator('audio').isVisible(),false);
      assert.equal(await call.locator('[role=status]').textContent(),'');
      assert.ok(!(await messages()).some(message=>message.text==='通话文字测试'));
      const typed=seen.find(call=>call.body.messages.at(-1).content==='通话文字测试');
      assert.ok(typed.body.messages.some(message=>message.content.includes('"responseLanguage":"en"')));
      assert.ok(!typed.body.messages.some(message=>message.content==='次轮'));
      await page.locator('.voice-call [data-end]').click();
      await page.locator('.voice-call').waitFor({state:'detached'});
      await page.waitForFunction(key=>Boolean(JSON.parse(localStorage.getItem(key)).callHistory?.[0]),key);
      const storedCall=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).callHistory[0],key);
      assert.ok(storedCall.turns.find(turn=>turn.text==='通话文字测试').remembered);
      assert.ok((await messages()).some(message=>message.kind==='voiceCall'&&Number.isInteger(message.durationSeconds)));
      await page.getByText(/Voice call · \d+:\d{2}/).waitFor();
      assert.deepEqual(speech,['/fixture-voice/v1/text-to-speech/test-voice']);
    }
  }
  await page.evaluate(()=>globalThis.sceneFixtures.callTiming());
  await page.evaluate(()=>globalThis.sceneFixtures.setCallBackdrop('浅紫色'));
  await startCall();
  await page.locator('[data-call-settings]').click();
  await page.locator('[name=archive]').uncheck();
  await page.locator('[data-call-done]').click();
  assert.equal(await page.locator('.voice-call').evaluate(element=>element.ownerDocument.defaultView.getComputedStyle(element).backgroundColor),'rgb(248, 245, 255)');
  await page.locator('[data-call-start]').click();
  await page.locator('[data-talk]').click();
  await page.locator('[data-transcript]').getByText('Call reply model-beta').waitFor();
  await page.locator('.voice-call .call-composer button:enabled').waitFor();
  assert.ok((await page.evaluate(()=>globalThis.testSpeechDelays)).some(delay=>delay>=599990&&delay<=600000));
  await page.locator('.voice-call [data-end]').click();
  await page.locator('.voice-call').waitFor({state:'detached'});
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).messages
    .filter(message=>message.kind==='voiceCall'&&Number.isInteger(message.durationSeconds)).length===2,key);
  assert.deepEqual(speech,['/fixture-voice/v1/text-to-speech/test-voice','/fixture-voice/v1/speech-to-text','/fixture-voice/v1/text-to-speech/test-voice']);
  let started,aborted;
  const sttStarted=new Promise(resolve=>{started=resolve;});
  const sttAborted=new Promise(resolve=>{aborted=resolve;});
  holdTranscription=signal=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>{aborted();reject(signal.reason);},{once:true});
    started();
  });
  const beforeHangup=await messages();
  await startCall();
  await page.locator('[data-call-start]').click();
  await page.locator('[data-talk]').click();
  await sttStarted;
  await page.locator('.voice-call [data-end]').click();
  await sttAborted;
  await page.waitForFunction(({key,count})=>JSON.parse(localStorage.getItem(key)).messages.length===count,{key,count:beforeHangup.length+1});
  const afterHangup=await messages();
  assert.deepEqual(afterHangup.slice(0,-1),beforeHangup);
  assert.equal(afterHangup.at(-1).kind,'voiceCall');
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).callHistory.length,key),1);
  const archive=await page.evaluate(()=>globalThis.sceneFixtures.modelOutputArchive());
  const entries=feature=>Object.values(archive[feature]).flat();
  assert.ok(entries('voice-call-text').some(row=>row.output==='Typed call reply model-beta'));
  assert.ok(entries('voice-call-tts').every(row=>row.kind==='audio'&&row.output.mime==='audio/mpeg'));
  assert.ok(entries('voice-call-stt').some(row=>row.output==='合成通话原文'));
  assert.equal(speech.length,4);
  assert.equal(seen.length,beforeApps+11);
  assert.ok(seen.slice(beforeApps).every(call=>call.body.model==='model-beta'&&call.key==='Bearer fixture-key-beta'));
  await page.evaluate(()=>globalThis.sceneFixtures.openInspectedPhone());
  assert.equal(seen.length,beforeApps+11);
  assert.equal(await page.evaluate(()=>globalThis.sceneFixtures.answerInvitation()),'Invitation reply model-beta');
  await page.evaluate(()=>globalThis.sceneFixtures.openMoment());
  await context.clearCookies();
  const moment=page.locator('[data-moment-id=synthetic-moment]');
  await moment.locator('[data-comment-open]').click();
  await moment.locator('[name=comment]').fill('这条是用于验证的评论');
  await moment.locator('[type=submit]').click();
  await page.getByText(/Moment reply model-beta/).waitFor();
  assert.equal(seen.filter(call=>call.body.messages?.at(-1)?.content==='这条是用于验证的评论').length,1);
  const charComment=moment.locator('.comment-target').filter({hasText:'Moment reply model-beta'});
  await charComment.click();
  await moment.locator('.comment-form').waitFor();
  assert.equal(await page.locator('.moment-comment-context').count(),0);
  const holdComment=async()=>{
    await charComment.scrollIntoViewIfNeeded();
    const bounds=await charComment.boundingBox();
    await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
    await page.mouse.down();
    await page.locator('.moment-comment-context').waitFor();
    await page.mouse.up();
  };
  await holdComment();
  const commentDialog=page.locator('.moment-comment-context');
  const dialogBounds=await commentDialog.boundingBox(),viewport=page.viewportSize();
  assert.ok(Math.abs(dialogBounds.y+dialogBounds.height/2-viewport.height/2)<2);
  assert.equal(await commentDialog.locator('button').count(),2);
  await commentDialog.locator('[value=cancel]').click();
  await commentDialog.waitFor({state:'detached'});
  await charComment.waitFor();
  await holdComment();
  await page.locator('.moment-comment-context button[value=delete]').click();
  await moment.locator('.comment-target').filter({hasText:'Moment reply model-beta'}).waitFor({state:'detached'});
  assert.equal(await moment.locator('.comment-target').filter({hasText:'这条是用于验证的评论'}).count(),1);
  await page.locator('[data-action=refreshMoments]').click();
  await page.getByText('Moment post model-beta',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.sceneFixtures.generateDailyInvitation()),[null,'Daily invitation model-beta']);
  assert.ok(seen.at(-1).body.messages.some(message=>message.content==='次轮'));
  assert.deepEqual(await page.evaluate(()=>globalThis.sceneFixtures.scheduleDesktopNote()),[0,['合成定时留言']]);
  assert.ok(seen.at(-1).body.messages.some(message=>message.content==='次轮'));
  assert.deepEqual(await page.evaluate(()=>globalThis.sceneFixtures.habitWakeup()),[0,0,'Habit summary model-beta']);
  const wakeups=seen.filter(call=>call.body.messages?.at(-1)?.content==='Send one check-in message about the queued habit records.');
  assert.equal(wakeups.length,1);
  const record=wakeups[0].body.messages.find(message=>message.content.startsWith('Application context'));
  assert.deepEqual(JSON.parse(JSON.parse(record.content.split('\n')[1]).habitCheckins).map(({date,...totals})=>totals),
    [{waterCups:2,mealsLogged:1,steps:4321}]);
  await context.clearCookies();
  const unavailable=route=>route.fulfill({status:503});
  await page.route('**/api/v1/b2/settings-session',unavailable);
  await page.goto(origin);
  await page.locator('#dock [data-go=settings]').click();
  await page.locator('[data-go=textModel]').click();
  await page.locator('#coreModelConnect [name=link]').fill(origin+'/model-settings/#'+bootstrap);
  await page.locator('#coreModelConnect .primary').click();
  await page.locator('[data-core-model=new]').click();
  await page.unroute('**/api/v1/b2/settings-session',unavailable);
  const editor=page.locator('#coreModelForm');
  await editor.locator('[name=label]').fill('手机内配置');
  await editor.locator('[name=base]').fill('https://beta.example.test/custom/');
  await editor.locator('[name=key]').fill('fixture-phone-form-key');
  await editor.locator('[data-core-model=list]').click();
  await editor.getByText('已拉取 2 个模型。').waitFor();
  assert.equal(await editor.locator('[name=model]').inputValue(),'fixture-phone-form-model');
  const picker=editor.locator('select[name=model]');
  assert.equal(await picker.count(),1,'The complete catalog must be selectable with a populated ID');
  await picker.selectOption('alternate-model');
  assert.equal(await editor.evaluate(form=>new FormData(form).get('model')),'alternate-model');
  await picker.selectOption('');
  assert.equal(await editor.locator('input[name=model]').inputValue(),'alternate-model');
  await editor.locator('input[name=model]').fill('fixture-phone-form-model');
  assert.deepEqual(modelLists,[['https://beta.example.test/custom/models','Bearer fixture-phone-form-key']]);
  assert.equal(await editor.locator('[name=temperature]').count(),0);
  await editor.locator('[type=submit]').click();
  await page.getByText('手机内配置',{exact:true}).waitFor();
  assert.ok(repository.read().configs.some(item=>item.model==='fixture-phone-form-model'&&item.hasKey));
  const savedCard=page.locator('[data-model-row]').filter({hasText:'手机内配置'});
  const card=await savedCard.boundingBox();
  assert.ok(card);
  await page.mouse.move(card.x+card.width-20,card.y+card.height/2);
  await page.mouse.down();
  await page.mouse.move(card.x+card.width-110,card.y+card.height/2,{steps:5});
  await page.mouse.up();
  await savedCard.getByRole('button',{name:/删除|Delete/}).waitFor();
  await savedCard.locator('[data-core-model=edit]').click();
  assert.equal(await editor.locator('[data-core-model=delete],[data-core-model=listBack]').count(),0);
  await page.locator('#view .page-heading [data-action=back]').click();
  await savedCard.waitFor();
  assert.equal(await page.locator('[data-core-model=list],[data-core-model=json],[data-core-model=sse]').count(),0);
  const rejectedDraft=await postSettings('/draft-models',{revision:repository.read().revision,
    base:'https://unapproved.example.test/',key:'fixture-phone-form-key'});
  assert.equal((await rejectedDraft.json()).error,'upstream_approval_required');
  const wrongAddress=await postSettings('/draft-models',{revision:repository.read().revision,
    base:'https://alpha.example.test/custom/',id:repository.read().activeId});
  assert.equal((await wrongAddress.json()).error,'new_key_required');
  assert.equal(modelLists.length,1);
  assert.equal(await page.locator('[data-core-model=approve]').count(),0);
  await page.locator('[data-core-model=new]').click();
  await editor.locator('[name=label]').fill('自动批准测试');
  await editor.locator('[name=base]').fill('https://new-model.example.test');
  await editor.locator('[name=protocol]').selectOption('gemini-native');
  await editor.locator('[name=key]').fill('synthetic-auto-approval-key');
  await editor.locator('[name=model]').fill('fixture-native-model');
  await editor.locator('[type=submit]').click();
  await page.getByText('自动批准测试',{exact:true}).waitFor();
  assert.ok(repository.read().approved.includes('https://new-model.example.test/v1beta/'));
  await page.evaluate(()=>globalThis.go('general'));
  await page.locator('summary').filter({hasText:/文字模型参数|Text model parameters/}).click();
  const temperature=page.locator('#coreGeneralParameters [data-core-parameter=temperature]');
  await temperature.fill('0.3');
  assert.equal(await temperature.inputValue(),'0.3');
  assert.equal(await page.locator('#coreGeneralParameters [type=submit]').count(),0);
  await page.getByText('生成参数已保存。').waitFor().catch(async error=>{
    throw new Error(await page.locator('#coreGeneralParameters [role=status]').innerText(),{cause:error});
  });
  assert.equal(repository.snapshot().parameters.temperature,0.3);
  assert.equal(repository.snapshot().parameters.tokens,600);
  await page.locator('#parameter-tokens').fill('1024');
  await page.locator('[data-action=back]').first().click();
  await page.locator('#coreGeneralParameters').waitFor({state:'detached'});
  assert.equal(repository.snapshot().parameters.tokens,1024);
  await page.goto(origin+'/model-settings/');
  await page.getByRole('button',{name:'测试 SSE',exact:true}).click();
  await page.getByText('已收到模型回复。').waitFor();
  await page.getByRole('button',{name:'测试生成',exact:true}).click();
  await page.getByText('已收到模型回复。').waitFor();
  const remote=await browser.newContext({isMobile:true,hasTouch:true});
  await remote.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==tailnet.origin)return route.abort();
    if(url.pathname.startsWith('/storage/'))return route.fulfill({response:await route.fetch({url:origin+url.pathname})});
    const headers={...await req.allHeaders(),host:url.host,'x-forwarded-proto':'https','tailscale-user-login':tailnet.login};
    const response=await app.inject({method:req.method(),url:url.pathname+url.search,headers,payload:req.postDataBuffer()??undefined});
    const responseHeaders=Object.fromEntries(Object.entries(response.headers).filter(([,value])=>value!==undefined)
      .map(([name,value])=>[name,String(value)]));
    return route.fulfill({status:response.statusCode,headers:responseHeaders,body:response.rawPayload});
  });
  const phone=await remote.newPage();
  phone.setDefaultTimeout(5000);
  await phone.goto(tailnet.origin+'/model-settings/#'+tailnet.bootstrap);
  await phone.getByText('当前激活 · beta · model-beta').waitFor();
  await phone.goto(tailnet.origin+'/snow-phone?maintenance=1');
  await phone.evaluate(({key,seed})=>localStorage.setItem(key,JSON.stringify(seed)),{key,seed});
  await phone.goto(tailnet.origin+'/snow-phone');
  await phone.locator('#dock [data-go=messages]').click();
  await phone.locator('[data-go=chat][data-role=alpha]').click();
  await phone.locator('#chatForm textarea[name=message]').fill('合成手机消息');
  await phone.locator('#chatForm .chat-send[type=submit]').click();
  await phone.getByText('合成回复乙',{exact:true}).waitFor();
  assert.equal(seen.at(-1).body.messages.at(-1).content,'合成手机消息');
  assert.equal(seen.at(-1).body.max_tokens,1024);
  await phone.locator('[data-menu=chatInsights]').click();
  await phone.locator('#chatInsights').getByText('合成新想法',{exact:true}).waitFor();
  assert.equal(seen.length,beforeApps+19+wakeups.length);
  const priorCount=seen.length;
  await phone.locator('[data-menu=chatInsights]').click();
  await phone.locator('#chatForm textarea[name=message]').fill('合成后续消息');
  await phone.locator('#chatForm .chat-send[type=submit]').click();
  await phone.getByText('第二轮合成回复',{exact:true}).waitFor();
  assert.equal(seen.length,priorCount+1);
  for(const value of ['合成新想法','合成看法','合成心愿'])assert.ok(seen.at(-1).body.messages.some(m=>m.content.includes(value)));
  await phone.waitForFunction(k=>JSON.parse(globalThis.localStorage.getItem(k)).roles[0].chatInsights?.perspective==='更新后的看法',key);
  await phone.reload();
  await phone.locator('#dock [data-go=messages]').click();
  await phone.locator('[data-go=chat][data-role=alpha]').click();
  await phone.locator('[data-menu=chatInsights]').click();
  for(const value of ['合成新想法','更新后的看法','合成心愿'])await phone.locator('#chatInsights').getByText(value,{exact:true}).waitFor();
  await remote.close();
  await page.goto(origin);
  await page.evaluate(()=>globalThis.sceneFixtures.seedDailyInsights());
  const daily=hour=>page.evaluate(hour=>globalThis.sceneFixtures.dailyInsights(hour),hour);
  await page.evaluate(()=>Object.defineProperty(navigator,'onLine',{configurable:true,value:false}));
  const beforeOffline=seen.length;
  await daily(19);
  assert.equal(seen.length,beforeOffline);
  await page.evaluate(()=>Reflect.deleteProperty(navigator,'onLine'));
  await daily(19);
  assert.equal(await page.locator('.chat-diary-notice').count(),0);
  await daily(20);
  const notice=page.locator('.chat-diary-notice');
  await notice.waitFor();
  const afterDiary=seen.length;
  await daily(21);
  assert.equal(seen.length,afterDiary);
  await notice.click();
  const diary=page.locator('dialog.character-diary');
  await diary.getByText(/Fixture diary reflection/).waitFor();
  await diary.locator('button').click();
  await page.locator('[data-menu=chatInsights]').click();
  await page.locator('#chatInsights [data-current-char-schedule]').waitFor();
  assert.deepEqual(await page.evaluate(()=>[[0,0],[4,59],[5,0],[7,59],[8,0],[10,59],[11,0],[13,59],[14,0],[16,59],[17,0],[19,59],[20,0],[22,59],[23,0]]
    .map(([hour,minute])=>globalThis.sceneFixtures.currentSchedule(hour,minute))),
  ['Fixture 00','Fixture 00','Fixture 05','Fixture 05','Fixture 08','Fixture 08','Fixture 11','Fixture 11',
    'Fixture 14','Fixture 14','Fixture 17','Fixture 17','Fixture 20','Fixture 20','Fixture 23 model-beta']);
  await page.locator('#chatInsights [data-open-character-diary]').click();
  await diary.getByText(/Fixture diary reflection/).waitFor();
  await diary.locator('button').click();
  // A failed generation is recorded, never retried without bound and never marked done.
  const failureRuns=[];
  for(let index=0;index<4;index+=1)
    failureRuns.push(await page.evaluate(()=>globalThis.sceneFixtures.dailyFailurePass('2035-06-05')));
  assert.deepEqual(failureRuns.map(item=>item.calls),[1,1,1,0]);
  assert.deepEqual(failureRuns.map(item=>item.attempts),[1,2,3,3]);
  assert.equal(failureRuns.at(-1).done,false);
  // Keep the automatic desktop-note planner out of this exact private-chat request count.
  await page.evaluate(()=>globalThis.sceneFixtures.seedNotesForActivityClock());
  const wallClock=new Date();
  await page.clock.setFixedTime(new Date(2035,5,4,8));
  const beforeActivity=seen.length;
  const activityRequest=async text=>{
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').click();
    await page.waitForFunction(text=>[...document.querySelectorAll('#chatForm textarea')].every(node=>node.value!==text),text);
    await page.locator('[data-chat-pending]').waitFor({state:'hidden'});
    const messages=seen.find(item=>item.body.messages.at(-1).content===text)?.body.messages;
    assert.ok(messages,'Ordinary private chat reached the provider');
    return JSON.parse(messages.find(message=>message.content.startsWith('Application context\n')).content.split('\n')[1]);
  };
  assert.equal((await activityRequest('合成当日日程查询')).characterActivity,'Fixture 08');
  await page.clock.setFixedTime(new Date(2035,5,5,0));
  assert.equal((await activityRequest('合成跨日查询')).characterActivity,undefined);
  const delayedActivity=async (text,start,finish,timeEnabled=true)=>{
    await page.clock.setFixedTime(start);
    await page.evaluate(enabled=>globalThis.sceneFixtures.delayNextChatWeather(enabled),timeEnabled);
    const request=page.waitForRequest(item=>item.url()===base+'/private-chat'&&item.postDataJSON()?.input?.current?.text===text);
    const activity=activityRequest(text);
    await page.evaluate(()=>globalThis.chatWeatherStarted);
    await page.clock.setFixedTime(finish);
    await page.evaluate(()=>globalThis.finishChatWeather());
    const body=(await request).postDataJSON();
    const context=await activity;
    await page.evaluate(()=>globalThis.restoreChatTimePreference());
    return [context.characterActivity,body.context.time?.localDate,body.context.time?.localTime];
  };
  const acrossSlot=await delayedActivity('合成异步跨八点',new Date(2035,5,4,7,59,59),new Date(2035,5,4,8));
  const acrossMidnight=await delayedActivity('合成异步跨午夜',new Date(2035,5,4,23,59,59),new Date(2035,5,5,0));
  assert.deepEqual([acrossSlot,acrossMidnight],[['Fixture 08','2035-06-04','08:00'],[undefined,'2035-06-05','00:00']]);
  const timeOff=await delayedActivity('合成时间关闭跨十一点',new Date(2035,5,4,10,59,59),new Date(2035,5,4,11),false);
  assert.deepEqual(timeOff,['Fixture 11',undefined,undefined]);
  await page.clock.setFixedTime(new Date(2035,5,4,8));
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').click();
  await page.locator('[data-go=chat][data-role=beta]').click();
  assert.equal((await activityRequest('合成其他角色查询')).characterActivity,undefined);
  assert.equal(seen.length,beforeActivity+6,JSON.stringify(seen.slice(beforeActivity).map(item=>item.body.messages.at(-1).content)));
  await page.clock.setFixedTime(wallClock);
  await page.goto(origin);
  await page.locator('#dock [data-go=settings]').click();
  await page.locator('[data-go=behavior]').click();
  // The retired schedule switch must be gone, and the remaining switches keep their keys.
  assert.deepEqual(await page.locator('[data-setting^="behavior"]')
    .evaluateAll(nodes=>nodes.map(node=>node.dataset.setting)),
  ['behavior0','behavior1','behavior2','behavior4','behavior6','behavior7','behavior8']);
  assert.equal(await page.locator('[data-setting="behavior3"]').count(),0);
  assert.equal(await page.locator('[data-weather-enabled]').count(),1);
  const weatherRole=page.locator('[data-weather-role]');
  const weatherToggle=page.locator('[data-weather-enabled]');
  await weatherRole.selectOption('alpha');
  await weatherToggle.check();
  const city=page.locator('[data-weather-city]');
  await city.fill('Fixture City');
  await city.press('Tab');
  await page.getByText('城市 · Fixture City',{exact:true}).waitFor();
  await weatherRole.selectOption('beta');
  assert.equal(await weatherToggle.isChecked(),false);
  assert.equal(await city.count(),0);
  await weatherRole.selectOption('alpha');
  assert.equal(await weatherToggle.isChecked(),true);
  assert.equal(await city.inputValue(),'Fixture City');
  await context.grantPermissions(['geolocation'],{origin});
  await context.setGeolocation({latitude:22.34567,longitude:114.12345,accuracy:25});
  await page.locator('[data-action=weatherLocate]').click();
  await page.locator('[data-action=weatherRevoke]').waitFor();
  const browserSave=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
  assert.doesNotMatch(JSON.stringify(browserSave),/22\.34567|114\.12345/);
  await page.locator('[data-action=weatherRevoke]').click();
  await page.locator('[data-action=weatherRevoke]').waitFor({state:'detached'});
  assert.equal(await city.inputValue(),'Fixture City');
  await page.evaluate(()=>{
    Object.defineProperty(navigator.geolocation,'getCurrentPosition',{
      value:(_success,denied)=>denied({code:1})
    });
  });
  await page.locator('[data-action=weatherLocate]').click();
  await page.getByText('未取得设备位置，可填写城市',{exact:true}).waitFor();
  assert.equal(await city.inputValue(),'Fixture City');
  const active=repository.read();repository.remove(active.activeId,active.revision);
  const {response:rejected}=await submit('Unconfigured');
  assert.equal((await rejected.json()).error,'llm_not_configured');
  assert.deepEqual(dialogs,[]);
  assert.deepEqual(blocked,[]);
});

test('Generation sliders persist the last value before Back without an explicit save',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:730},hasTouch:true});
  page.setDefaultTimeout(5000);
  const origin='http://127.0.0.1:18765';
  const config={id:'a',label:'Synthetic',protocol:'openai-compatible',parameters:{}};
  const state={activeId:'a',configs:[config],revision:7};
  const pending=Promise.withResolvers(),writes=[];
  let fail=false;
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin)return route.abort();
    const path=url.pathname;
    if(path==='/'||/^\/(?:ai|storage|frontend)\/[\w.-]+\.(?:js|css)$/.test(path))
      return route.fulfill({path:fileURLToPath(new URL('../../'+(path==='/'?'小手机.html':path.slice(1)),import.meta.url))});
    if(path.endsWith('/session')||path.endsWith('/settings-session'))return route.fulfill({json:{csrf:'synthetic'}});
    if(path.endsWith('/settings'))return route.fulfill({json:state});
    if(path.endsWith('/active-parameters')){
      const body=request.postDataJSON();
      writes.push(body);
      if(writes.length===1)await pending.promise;
      if(fail||body.revision!==state.revision)return route.fulfill({status:409,json:{error:'config_changed'}});
      Object.assign(config.parameters,body.parameters);
      state.revision++;
      return route.fulfill({json:state});
    }
    return route.fulfill({status:401,json:{error:'fixture'}});
  });
  const form=page.locator('#coreGeneralParameters'),tokens=form.locator('[data-core-parameter=tokens]');
  const open=async()=>{
    await page.goto(origin);
    await page.evaluate(()=>globalThis.go('general'));
    await form.locator('[data-core-parameter=tokens]:enabled').waitFor({state:'attached'});
    await page.locator('summary').filter({hasText:/文字模型参数|Text model parameters/}).click();
  };
  await open();
  assert.equal(await tokens.inputValue(),'4096');
  assert.equal(writes.length,0);
  assert.equal(await form.locator('[type=submit]').count(),0);
  const started=page.waitForRequest('**/active-parameters');
  await tokens.fill('2048');
  await started;
  await tokens.fill('1024');
  await form.locator('[data-core-parameter=temperature]').fill('0.3');
  await page.locator('[data-action=back]').first().click();
  assert.equal(writes.length,1);
  pending.resolve();
  await form.waitFor({state:'detached'});
  assert.deepEqual(config.parameters,{tokens:1024,temperature:0.3});
  assert.deepEqual(writes.map(w=>w.revision),[7,8]);
  await open();
  assert.equal(await tokens.inputValue(),'1024');
  fail=true;
  await tokens.fill('512');
  await form.locator('[role=status]').filter({hasText:/未保存|not saved/i}).waitFor();
  assert.equal(await tokens.inputValue(),'512');
  assert.equal(config.parameters.tokens,1024);
  assert.equal(writes.length,3);

  // The optional context window shares the form but must not change slider values.
  fail=false;
  const context=form.locator('[data-core-window]');
  for(const value of ['8192','']){
    await open();
    assert.equal(await context.inputValue(),String(config.parameters.contextWindow??''));
    await context.fill(value);
    await page.locator('[data-action=back]').first().click();
    await form.waitFor({state:'detached'});
    assert.deepEqual(writes.at(-1).parameters,{contextWindow:value?8192:null});
  }
  assert.deepEqual(config.parameters,{tokens:1024,temperature:0.3,contextWindow:null});
  assert.equal(writes.length,5);

  // A saved window can predate account turn limits. Neither loading nor moving a slider clears it.
  const phone=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  await page.route(origin+'/',route=>route.fulfill({contentType:'text/html; charset=utf-8',
    body:phone.replace('<title>Snow Phone</title>','<title>Snow Phone</title><meta name="snow-account" content="synthetic">')}));
  await page.addInitScript(()=>{globalThis.snowAccount={signal:new AbortController().signal};});
  config.parameters.contextWindow=32768;
  await open();
  assert.equal(await context.count(),0);
  assert.equal(writes.length,5);
  await tokens.fill('2048');
  await page.locator('[data-action=back]').first().click();
  await form.waitFor({state:'detached'});
  assert.equal(writes.length,6);
  assert.deepEqual(writes.at(-1).parameters,{tokens:2048});
  assert.deepEqual(config.parameters,{tokens:2048,temperature:0.3,contextWindow:32768});
});
