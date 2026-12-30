import {onPhoneDialog} from '../../tests/phone-dialogs.cjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function factory(file,name,globals={}){
  const source=readFileSync(new URL('../../frontend/'+file+'.js',import.meta.url),'utf8');
  return runInNewContext(source+'\n'+name,globals);
}

for(const phase of ['obsolete menu','withdrawal while loading settings','edit while loading settings']){
  test('TTS never receives a stale chat message during '+phase,async()=>{
    const message={id:'old',role:'r',author:'char',text:'Withdrawn TTS body'};
    const state={messages:[message],roles:[{id:'r',voiceId:'test'}]};
    const withdraw=()=>{state.messages=[{...message,text:'',revoked:true}];};
    const settings=Promise.withResolvers();
    const calls=[];
    const {voiceBlob:voice}=factory('speech','createSpeech')({state,legacyStore:{},
      voiceAPI:()=>settings.promise,requestVoice:data=>{calls.push(data);return Promise.resolve();}});
    if(phase==='obsolete menu')withdraw();
    const result=voice(message).catch(error=>error.message);
    if(phase.startsWith('withdrawal'))withdraw();
    if(phase.startsWith('edit'))message.text='Updated';
    settings.resolve({active:{tts:'test'},configs:[{id:'test'}],revision:1});
    const status=await result;
    assert.equal(calls.length,0);
    assert.equal(status,'request_cancelled');
  });
}

for(const action of ['commit','delete','replace']){
  test('TTS cancellation survives '+action+' before a remote withdrawal',async()=>{
    const message={id:'sample',author:'char',role:'r',text:'Unchanged'};
    const state={messages:[message],roles:[{id:'r',voiceId:'voice'}]};
    const started=Promise.withResolvers(),response=Promise.withResolvers(),archived=[];
    let revision=1;
    const voiceAPI=async(path,options)=>{
      if(path==='/settings')return {active:{tts:'test'},configs:[{id:'test'}],revision};
      started.resolve(options.signal);
      return response.promise;
    };
    const {requestVoice}=factory('voice-settings','createVoiceSettings',{crypto:globalThis.crypto,Blob,atob})({
      voiceAPI,archiveModelOutput:async feature=>archived.push(feature)
    });
    const {voiceBlob,clearMessageAudio}=factory('speech','createSpeech',{AbortController})({
      state,legacyStore:{},voiceAPI,requestVoice
    });
    const dialog={open:true,dataset:{},setAttribute(){},close(){this.open=false;},
      addEventListener(type,fn){if(type==='click')this.click=fn;},
      querySelector:()=>({value:message.text})};
    const document={createElement:()=>dialog,querySelector:()=>null,body:{append(){}}};
    const media={state,legacyStore:{},imagesApi:{messageImageScenes:new WeakMap()},sceneRowIds:new WeakMap(),clearMessageAudio};
    const {clearWithdrawnMedia}=factory('withdrawals','createWithdrawals',{document})(media);
    const {messageMenu}=factory('message-actions','createMessageActions',{document})({...media,
      route:{roleId:'r'},phoneDialogs:{show(){},confirm:async()=>true},chatJobs:new Map(),
      savedReactions:()=>[],reactionButtons:()=>'',esc:String,quoteText:()=>'',uiIcon:String,
      voiceAddressText:String,systemLocale:()=>'en',messageSavedByUser:()=>false,save(){},render(){}
    });
    const pending=[voiceBlob(message).catch(error=>error.name)];
    const signal=await started.promise;
    if(action==='replace'){
      revision++;
      pending.push(voiceBlob(message).catch(error=>error.name));
      await new Promise(resolve=>setImmediate(resolve));
    }else{
      messageMenu(message);
      await dialog.click({stopPropagation(){},target:{closest:()=>({dataset:{message:action}})}});
      assert.equal(dialog.open,false);
      assert.equal(signal.aborted,true);
    }
    state.messages=[{...message,revoked:true,text:''}];
    clearWithdrawnMedia(message);
    response.resolve({audio:'AA==',mime:'audio/mpeg'});
    await Promise.all(pending);
    assert.equal(signal.aborted,true);
    assert.deepEqual(archived,[]);
  });
}

async function openPrivateChat(t){
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:730}});
  page.setDefaultTimeout(5000);
  const origin='http://127.0.0.1:18765',key='xiaoshouji-demo-v1',errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await onPhoneDialog(page,dialog=>dialog.accept());
  await page.route('**/*',route=>{
    const {origin:where,pathname}=new URL(route.request().url());
    if(where!==origin)return route.abort();
    if(['session','settings-session'].some(s=>pathname==='/api/v1/b2/'+s))return route.fulfill({json:{csrf:'synthetic'}});
    if(pathname==='/'||/^\/(?:storage|frontend|ai)\/[\w.-]+\.(?:js|css)$/.test(pathname))
      return route.fulfill({path:fileURLToPath(new URL('../../'+(pathname==='/'?'小手机.html':pathname.slice(1)),import.meta.url))});
    return route.fulfill({status:401,json:{error:'fixture'}});
  });
  const seed={roles:[{id:'a',name:'Alpha'},{id:'b',name:'Beta'}],settings:{systemLanguage:'en'},messages:[
    {id:'one',role:'a',author:'user',text:'User original',turnId:'u',createdAt:1},
    {id:'answer',role:'a',author:'char',text:'Character original',turnId:'u',attemptId:'first',createdAt:2},
    {id:'two',role:'a',author:'user',text:'Another original',turnId:'v',createdAt:3},
    {id:'revoked',role:'a',author:'char',text:'No longer visible',revoked:true,createdAt:4},
    {id:'other',role:'b',author:'user',text:'Other role',createdAt:5}
  ]};
  await page.goto(origin);
  await page.evaluate(({key,seed})=>localStorage.setItem(key,JSON.stringify(seed)),{key,seed});
  await page.reload();
  const enter=role=>page.locator('[data-go=chat][data-role="'+role+'"]').click();
  await page.locator('#dock [data-go=messages]').click();
  await enter('a');
  const thread=page.locator('#thread'),menu=page.locator('dialog.message-dialog[open]');
  return {page,thread,menu,key,errors,enter};
}

test('Typing and entrance motion follow saved replies without blocking the next message',async t=>{
  const {page,thread,key,errors,enter}=await openPrivateChat(t);
  await page.evaluate(()=>{
    const animate=globalThis.Element.prototype.animate;
    globalThis.arrivals=[];
    globalThis.Element.prototype.animate=function(...args){
      if(this.matches('.char-bubble'))globalThis.arrivals.push(this.querySelector('.bubble-text').textContent);
      return animate.apply(this,args);
    };
    globalThis.SnowPhoneModelClient.privateChat=({turnId,attemptId},signal,onEvent)=>new Promise(resolve=>{
      onEvent('delta',{text:'{"reply":["Unverified stream fragment"]}'});
      globalThis.finish=bubbles=>resolve({turnId,attemptId,reply:{bubbles}});
    });
  });
  const send=async text=>{
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').click();
    await page.waitForFunction(()=>typeof globalThis.finish==='function');
  };
  const finish=bubbles=>page.evaluate(rows=>{globalThis.finish(rows);delete globalThis.finish;},bubbles);
  const typing=thread.locator('[data-chat-typing]');
  await send('First question');
  assert.equal(await typing.count(),1);
  assert.equal(await typing.getAttribute('role'),'status');
  assert.match(await typing.getAttribute('aria-label'),/typing/i);
  assert.doesNotMatch(await thread.innerText(),/Unverified stream fragment/);
  assert.equal(await typing.locator('i').count(),3);
  assert.notEqual(await typing.locator('i').first().evaluate(el=>globalThis.getComputedStyle(el).animationName),'none');
  await finish(['First reply','Second reply','Third reply']);
  await page.waitForFunction(()=>globalThis.arrivals.length===1);
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).messages.slice(-3).map(m=>m.text),key),
    ['First reply','Second reply','Third reply']);
  assert.equal(await thread.getByText('Second reply',{exact:true}).count(),0);
  assert.equal(await typing.count(),1);
  assert.equal(await page.locator('#chatForm .chat-send[type=submit]').count(),1);
  await thread.getByText('Second reply',{exact:true}).waitFor();
  await page.waitForFunction(()=>globalThis.arrivals.length===2);
  await page.locator('.chat-header .back-key').click();
  await enter('a');
  await thread.getByText('Third reply',{exact:true}).waitFor();
  assert.equal(await typing.count(),0);
  await send('Next question');
  await finish(['Solo']);
  await page.waitForFunction(()=>globalThis.arrivals.includes('Solo'));
  assert.equal(await typing.count(),0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await send('Reduced motion');
  assert.equal(await typing.locator('i').first().evaluate(el=>globalThis.getComputedStyle(el).animationName),'none');
  await finish(['Still']);
  await thread.getByText('Still',{exact:true}).waitFor();
  await page.evaluate(()=>new Promise(resolve=>globalThis.requestAnimationFrame(()=>globalThis.requestAnimationFrame(()=>resolve()))));
  assert.deepEqual(await page.evaluate(()=>globalThis.arrivals),['First reply','Second reply','Solo']);
  await send('Another question');
  await finish(['Just a moment','Another answer']);
  await thread.getByText('Just a moment',{exact:true}).waitFor();
  await send('Interrupt playback');
  await thread.getByText('Another answer',{exact:true}).waitFor();
  assert.equal(await typing.count(),1);
  await finish(['Before hiding','After hiding']);
  await thread.getByText('Before hiding',{exact:true}).waitFor();
  await page.evaluate(()=>{
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:true});
    globalThis.document.dispatchEvent(new Event('visibilitychange'));
  });
  await thread.getByText('After hiding',{exact:true}).waitFor();
  await page.evaluate(()=>{
    delete globalThis.document.hidden;
    globalThis.document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await typing.count(),0);
  assert.deepEqual(errors,[]);
});

test('Private chat quotes persist by sender and attempt and withdrawn messages stay unavailable',async t=>{
  const {page,thread,menu,key,errors,enter}=await openPrivateChat(t);
  const choose=async text=>{
    await thread.getByText(text,{exact:true}).first().click();
    await menu.locator('[data-message=quote]').click();
  };
  assert.doesNotMatch(await thread.innerText(),/No longer visible/);
  await choose('Another original');
  await page.locator('[data-quote-clear]').click();
  assert.equal(await page.locator('[data-quote-drafts] blockquote').count(),0);
  await choose('User original');
  await choose('User original');
  await thread.getByText('Character original',{exact:true}).click();
  assert.equal(await menu.locator('[data-message=withdraw]').count(),0);
  await menu.locator('[data-message=quote]').click();
  const drafts=page.locator('[data-quote-drafts] blockquote');
  assert.deepEqual(await drafts.allTextContents(),['User original','Character original']);
  await page.locator('.chat-header .back-key').click();
  await enter('b');
  assert.equal(await drafts.count(),0);
  await page.locator('.chat-header .back-key').click();
  await enter('a');
  await choose('Another original');
  await page.locator('[data-quote-remove]').last().click();
  assert.equal(await drafts.count(),2);
  const composer=page.locator('#chatForm textarea[name=message]');
  await composer.fill('Quoting both');
  await composer.press('Enter');
  assert.deepEqual(await thread.locator('.chat-staged blockquote').allTextContents(),['User original','Character original']);
  assert.equal(await drafts.count(),0);
  assert.equal(await composer.inputValue(),'');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  const quotes=thread.locator('[data-bubble] blockquote');
  await quotes.nth(1).waitFor();
  assert.equal(await drafts.count(),0);
  const stored=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).messages,key);
  const sent=(await stored()).at(-1);
  assert.equal(sent.text,'Quoting both');
  assert.deepEqual(sent.quotes,[{id:'one'},{id:'answer',attemptId:'first'}]);
  await quotes.first().click();
  assert.match(await thread.locator('.source-flash').innerText(),/User original/);
  await thread.locator('[data-bubble]').first().click();
  await menu.locator('[data-message=withdraw]').click();
  await menu.locator('[data-withdraw-item]').nth(1).check();
  await menu.locator('[data-withdraw-confirm]').click();
  await menu.waitFor({state:'hidden'});
  assert.doesNotMatch(await thread.innerText(),/User original|Another original/);
  await page.reload();
  await page.locator('#dock [data-go=messages]').click();
  await enter('a');
  assert.doesNotMatch(await thread.innerText(),/User original|Another original|No longer visible/);
  assert.match(await quotes.first().innerText(),/withdrawn|unavailable/i);
  assert.equal(await quotes.nth(1).innerText(),'Character original');
  assert.deepEqual((await stored()).filter(m=>m.author==='user'&&m.revoked).map(m=>[m.id,m.text]),[['one',''],['two','']]);
  await page.evaluate(key=>{
    const data=JSON.parse(localStorage.getItem(key));
    const answer=data.messages.find(m=>m.id==='answer');
    Object.assign(answer,{text:'Regenerated answer',attemptId:'second'});
    localStorage.setItem(key,JSON.stringify(data));
  },key);
  await page.reload();
  await page.locator('#dock [data-go=messages]').click();
  await enter('a');
  assert.match(await quotes.nth(1).innerText(),/withdrawn|unavailable/i);
  assert.equal(await quotes.nth(1).getAttribute('data-quote-id'),null);
  await page.evaluate(()=>{
    globalThis.replyAttempts=0;
    globalThis.SnowPhoneModelClient.privateChat=async({turnId,attemptId},signal)=>{
      globalThis.replyAttempts++;
      return new Promise(resolve=>{
        signal.addEventListener('abort',()=>{
          globalThis.sourceCancelled=true;
          resolve({turnId,attemptId,reply:{bubbles:['Should never be saved']}});
        },{once:true});
      });
    };
  });
  await page.locator('#chatForm textarea[name=message]').fill('Withdraw during generation');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await page.waitForFunction(()=>globalThis.replyAttempts===1);
  await thread.getByText('Withdraw during generation',{exact:true}).click();
  await menu.locator('[data-message=withdraw]').click();
  await menu.locator('[data-withdraw-confirm]').click();
  await menu.waitFor({state:'hidden'});
  await page.waitForFunction(()=>globalThis.sourceCancelled);
  assert.equal(await page.evaluate(()=>globalThis.replyAttempts),1);
  assert.doesNotMatch(JSON.stringify(await stored()),/Withdraw during generation|Should never be saved/);
  await choose('Regenerated answer');
  await composer.fill('Part one');
  await composer.press('Enter');
  await choose('Quoting both');
  await composer.fill('Part two');
  await composer.press('Enter');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await thread.getByText('Part two',{exact:true}).waitFor();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).messages.at(-1).bubbleParts?.length===2,key);
  await page.reload();
  await page.locator('#dock [data-go=messages]').click();
  await enter('a');
  for(const [text,source] of [['Part one','Regenerated answer'],['Part two','Quoting both']])
    assert.deepEqual(await thread.locator('.bubble.mine').filter({hasText:text}).locator('blockquote').allTextContents(),[source]);
  assert.deepEqual(errors,[]);
});
test('Ordinary replies appear in order and the whole saved turn survives cancellation',async()=>{
  const replies=['First','Second','Third'].map(text=>({text})),frames=[],waits=[];
  const thread={},signal=new AbortController();
  const createPlayback=factory('chat-playback','createChatPlayback',{
    document:Object.assign(new EventTarget(),{hidden:false}),AbortController,
    setTimeout:(fn,delay)=>waits.push({fn,delay}),clearTimeout(){}
  });
  const api=createPlayback({state:{settings:{interfaceMotion:false}},route:{roleId:'a',page:'chat'},
    view:{querySelector:()=>thread},cachedPictures:s=>s,chatJobStatus:()=>'pending',chatStagedBubbles:()=>'',
    chatTimeline:()=>frames.push(replies.map(api.displayChatMessage).filter(Boolean).map(r=>r.text))});
  const job=api.presentChatReplies({message:{role:'a'},controller:signal},replies,new Map());
  assert.deepEqual(frames[0],['First']);
  assert.match(thread.innerHTML,/pending/);
  const first=waits.shift();
  assert.ok(first.delay>=1000&&first.delay<=3000);
  first.fn();
  await Promise.resolve();
  assert.deepEqual(frames[1],['First','Second']);
  signal.abort();
  await job;
  assert.deepEqual(replies.map(api.displayChatMessage),replies);
});

test('An already generated voice clip waits for its bubble and skips autoplay after hiding',async()=>{
  for(const hide of [false,true]){
    const clip={text:'Voice',generatedVoice:{base64:'YQ=='}},messages=[{text:'First'},clip];
    const document=Object.assign(new EventTarget(),{hidden:false,visibilityState:'visible'});
    const played=[],timers=[],thread={};
    const createPlayback=factory('chat-playback','createChatPlayback',{
      document,AbortController,setTimeout:fn=>timers.push(fn),clearTimeout(){}
    });
    const api=createPlayback({
      route:{roleId:'a',page:'chat'},state:{messages,settings:{interfaceMotion:false,toggle1:true}},
      view:{querySelector:selector=>selector==='#thread'?thread:api.displayChatMessage(clip)&&{}},
      cachedPictures:s=>s,chatJobStatus:()=>'',chatStagedBubbles:()=>'',chatTimeline:()=>'',
      playMessageVoice:(_button,m)=>played.push(m)
    },{speechPlayer:{currentSpeech:null}});
    api.presentChatReplies({message:{role:'a'},controller:new AbortController()},messages,new Map());
    api.playCompletedVoice('a',clip);
    assert.deepEqual(played,[]);
    if(hide){
      document.hidden=true;
      document.dispatchEvent(new Event('visibilitychange'));
      document.hidden=false;
    }else timers.shift()();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(played,hide?[]:[clip]);
  }
});
// Capture the actual request after role checks without requesting or saving a reply.
async function privateTurn({replaced,message={},memoryPreview={live:false},amber,accountTools=false,adaptive=false,retry=false}){
  const user={id:'m',role:'a',author:'user',text:'Synthetic turn',turnId:'turn',...message};
  const state={messages:replaced?[user,replaced]:[user],roles:[{id:'a'}],settings:{}};
  const captured=Error('captured');
  let body;
  const createReply=factory('private-reply','createPrivateReply',{AbortController});
  const services={
    state,route:{roleId:'a'},memoryPreview,amber,pending:new Set(),chatJobs:new Map(),chatResults:new Map(),
    legacyStore:{withSaveLock:run=>run()},syncChatWithdrawals(){},hasForegroundTools:()=>false,
    messages:()=>state.messages,eligibleChatContext:()=>true,uuid:()=>crypto.randomUUID(),
    rememberChatFailure(){},render(){},avatarChangeEnabled:()=>false,readAppFeatureCapabilities:()=>({localActions:accountTools}),
    sharedPlaybackContext(){},prepareMusicShare(){},authorizedPhonePreview(){},
    restoreAppToolBinding(){},toolBindingApi:{},worldbookContext(){},chatPersona(){},userAvatarForModel(){},
    chatReplyLanguages:new Map(),prepareCharacterWeather(){},removeDeclinedSpending(){},turnStatus(){},
    voiceAddressText:String,textRequestFailure(error){if(error!==captured)throw error;return '';},
    adaptiveEnabled:()=>adaptive,mayOfferAgentCall:()=>false,
    modelClient:()=>({accountTools,privateChat(request){body=request;throw captured;}})
  };
  const {replyToPrivateMessage}=createReply({
    ...services,replyContext:factory('reply-context','createReplyContext')(services),
    stageReply:factory('reply-draft','createReplyDraft')(services)
  });
  await replyToPrivateMessage(user,replaced,retry);
  assert.ok(body);
  return body;
}

test('adaptive opt-in is confined to new regular account turns',async()=>{
  const on={accountTools:true,adaptive:true};
  assert.equal((await privateTurn(on)).adaptive,true);
  for(const overrides of [{adaptive:false},{accountTools:false},{retry:true},{replaced:{id:'other'}},{message:{kind:'amber'}}])
    assert.equal(Object.hasOwn(await privateTurn({...on,...overrides}),'adaptive'),false);
});

test('Regeneration omits a fresh Amber invitation but retains an existing event',async()=>{
  const offer=async(replaced,message={id:'m'})=>{
    const body=await privateTurn({replaced,message,amber:{completed(){}}});
    return body.personal?.amber;
  };
  assert.equal((await offer(null)).turnSource,'m');
  assert.equal(await offer({}),undefined);
  assert.equal((await offer({},{id:'m',kind:'amber',amberCard:{id:'event'}})).eventId,'event');
});
test('Private turns refresh the active role binding and propagate a permission denial',async()=>{
  const calls=[];
  let denied=false;
  const createBinding=factory('memory-binding','createMemoryBinding',{crypto:globalThis.crypto});
  const api=createBinding({live:true,preview:false,route:{roleId:'a'},findRole:id=>id==='a'?{id}:undefined,reset(){},
    modelClient:()=>({memoryRequest:async(action,body)=>{calls.push(body);if(denied)throw Error('memory_forbidden');return {binding:'ref'+calls.length,channel:body.channel};}})});
  api.selectMemoryRole('a');
  const first=await api.binding('a');
  const memoryPreview={live:true,select:api.selectMemoryRole,binding:api.binding};
  const body=await privateTurn({memoryPreview});
  assert.notEqual(body.memory.binding,first.binding);
  assert.equal(body.memory.channel,first.channel);
  assert.deepEqual(calls.map(c=>[c.role,c.order]),[['a',1],['a',2]]);
  denied=true;
  await assert.rejects(privateTurn({memoryPreview}),/memory_forbidden/);
  assert.equal(calls.length,3);
});

for(const code of ['memory_forbidden','upstream_connection_failed'])
test('a blocked continuation identifies the completed request and does not advise checking unknown charges · '+code,async t=>{
  const {page,thread,errors}=await openPrivateChat(t);
  let sends=0;
  await page.route('**/api/v1/b2/private-chat',route=>{
    sends++;
    const error={code,agentState:{model:'not_sent',
      modelRounds:['completed','not_sent'],reason:'permission_revoked',steps:[]}};
    return route.fulfill({contentType:'text/event-stream',body:'event: error\ndata: '+JSON.stringify(error)+'\n\n'});
  });
  await page.locator('#chatForm textarea[name=message]').fill('Recall the meeting place');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await thread.locator('[data-action=retryChat]').waitFor({timeout:5000});
  const status=await thread.innerText();
  assert.match(status,/Model request 1 completed.*Model request 2 was not sent.*Access changed/);
  assert.doesNotMatch(status,/check usage|charged again|could not connect|upstream_connection_failed/i);
  assert.equal(sends,1);
  assert.deepEqual(errors,[]);
});

test('confirmed actions remain visible when the final reply is invalid',async t=>{
  const {page,thread,errors}=await openPrivateChat(t);
  let sends=0;
  await page.route('**/api/v1/b2/private-chat',route=>{
    sends++;
    const {turnId,attemptId}=route.request().postDataJSON();
    const data={turnId,attemptId,requestId:'fixture',reply:{bubbles:[]},
      agentState:{model:'completed',steps:[{write:true,tool:'create_signed_note',state:'completed'}]}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.locator('#chatForm textarea[name=message]').fill('Save this');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await thread.locator('[data-action=retryChat]').waitFor({timeout:5000});
  assert.match(await thread.innerText(),/Create note.*completed/i);
  assert.equal(sends,1);
  assert.deepEqual(errors,[]);
});

test('partial tool completion remains visible with a saved reply and no automatic resubmission',async t=>{
  const {page,thread,errors}=await openPrivateChat(t);
  let sends=0;
  await page.route('**/api/v1/b2/private-chat',route=>{
    sends++;
    const {turnId,attemptId}=route.request().postDataJSON();
    const data={turnId,attemptId,requestId:'fixture',reply:{bubbles:['First action saved']},
      agentState:{partial:true,model:'completed',steps:[{write:true,state:'completed'},
        {write:true,state:'denied',reason:'permission_revoked'}]}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.locator('#chatForm textarea[name=message]').fill('Two actions');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await thread.getByText('First action saved',{exact:true}).waitFor({timeout:5000});
  await thread.getByText(/Partially completed.*Access changed/).waitFor({timeout:5000});
  assert.equal(sends,1);
  assert.deepEqual(errors,[]);
});

test('a single paid request saves every bubble once while the chat is hidden and warns on a broken stream',async t=>{
  const {page,thread,key,errors}=await openPrivateChat(t);
  let sends=0;
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  await page.route('**/api/v1/b2/app-tools/bridge/**',route=>route.fulfill({json:{connectionId:'fixture'}}));
  await page.route('**/api/v1/b2/private-chat',async route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    const data={turnId,attemptId,requestId:'synthetic',reply:{bubbles:['Background one','Background two']}};
    const start='event: start\ndata: {"requestId":"synthetic"}\n\n';
    sends++;
    if(sends===1){started.resolve();await finish.promise;}
    return route.fulfill({contentType:'text/event-stream',body:start+(sends===1?'event: done\ndata: '+JSON.stringify(data)+'\n\n':'')});
  });
  await page.evaluate(()=>{
    const client=globalThis.SnowPhoneModelClient;
    client.privateChat=(body,signal,onEvent)=>client.privateChatWithTools(body,{revision:1,roleRef:'a'},signal,new Map(),onEvent);
    globalThis.hideChat=value=>{
      const doc=globalThis.document;
      Object.defineProperties(doc,{hidden:{configurable:true,value},visibilityState:{configurable:true,value:value?'hidden':'visible'}});
      doc.dispatchEvent(new Event('visibilitychange'));
    };
  });
  const send=async text=>{
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').click();
  };
  await send('Please continue');
  await started.promise;
  await page.evaluate(()=>globalThis.hideChat(true));
  finish.resolve();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).messages.at(-1).text==='Background two',key);
  await page.evaluate(()=>globalThis.hideChat(false));
  for(const text of ['Background one','Background two'])assert.equal(await thread.getByText(text,{exact:true}).count(),1);
  assert.equal(await thread.locator('[data-chat-typing]').count(),0);
  await send('Interrupted');
  await thread.locator('[data-action=retryChat]').waitFor();
  assert.match(await thread.innerText(),/charged|charge again/i);
  assert.equal(sends,2);
  assert.deepEqual(errors,[]);
});
