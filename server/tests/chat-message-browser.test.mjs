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

async function openPrivateChat(t,prepare){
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
  if(prepare)await prepare(page,seed);
  await page.goto(origin);
  await page.evaluate(({key,seed})=>localStorage.setItem(key,JSON.stringify(seed)),{key,seed});
  await page.reload();
  const enter=role=>page.locator('[data-go=chat][data-role="'+role+'"]').click();
  await page.locator('#dock [data-go=messages]').click();
  await enter('a');
  const thread=page.locator('#thread'),menu=page.locator('dialog.message-dialog[open]');
  return {page,thread,menu,key,errors,enter};
}

test('Private timestamps group across midnight and a 15-minute gap, reveal on left drag and keep message actions',async t=>{
  const {page,thread,menu,errors}=await openPrivateChat(t,async(page,seed)=>{
    const midnight=new Date(2026,5,15).getTime();
    await page.clock.setFixedTime(new Date(midnight+16*3600000));
    seed.messages=[-60000,0,899999,1799999].map((offset,i)=>({
      id:'stamp-'+i,role:'a',turnId:'t'+i,author:i%2?'char':'user',createdAt:midnight+offset,text:'Bubble '+i
    }));
    Object.assign(seed.messages[2],{text:'A\nB',bubbleParts:['A','B'],bubbleIds:['a1','a2']});
  });
  assert.deepEqual(await thread.locator('.archive-time').allTextContents(),['Yesterday 23:59','Today 00:00','Today 00:29']);
  const stamps=thread.locator('.chat-sent-at');
  assert.deepEqual(await stamps.allTextContents(),['23:59','00:00','00:14','00:29']);
  assert.equal(await thread.locator('[data-message-id="stamp-2"]').count(),2);
  assert.equal(await thread.locator('[data-message-id="stamp-2"] + .chat-delivery-status').textContent(),'Read');
  await page.emulateMedia({reducedMotion:'reduce'});
  const bubble=thread.locator('[data-message-id="stamp-3"]');
  const bounds=await bubble.boundingBox(),x=bounds.x+bounds.width*.75,y=bounds.y+bounds.height*.3;
  const opacity=()=>stamps.evaluateAll(rows=>rows.map(row=>globalThis.getComputedStyle(row).opacity));
  assert.deepEqual(await opacity(),['0','0','0','0']);
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-63,y,{steps:6});
  assert.deepEqual(await opacity(),['1','1','1','1']);
  assert.ok(await stamps.evaluateAll(rows=>rows.every(row=>row.previousElementSibling.getBoundingClientRect().right<=row.getBoundingClientRect().left)));
  await page.mouse.up();
  assert.deepEqual(await opacity(),['0','0','0','0']);
  // Touch initially captures the bubble. Transferring capture to the thread
  // must not end a drag on the second move.
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  const touch=(type,offset)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:offset===undefined?[]:[{x:x-offset,y}]});
  const painted=value=>page.waitForFunction(expected=>{
    const times=globalThis.document.querySelectorAll('#thread .chat-sent-at');
    return times.length===4&&Array.from(times).every(node=>globalThis.getComputedStyle(node).opacity===expected);
  },value);
  await touch('touchStart',0);
  await touch('touchMove',20);
  await touch('touchMove',42);
  await touch('touchMove',65);
  await painted('1');
  assert.deepEqual(await opacity(),['1','1','1','1']);
  await touch('touchEnd');
  await painted('0');
  assert.deepEqual(await opacity(),['0','0','0','0']);
  assert.equal(await menu.count(),0);
  await bubble.click();
  await menu.waitFor();
  assert.deepEqual(errors,[]);
});

test('Changing the device time zone regroups chat timestamps while keeping the draft',async t=>{
  let cdp;
  const {page,thread,errors}=await openPrivateChat(t,async(page,seed)=>{
    cdp=await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride',{timezoneId:'Asia/Hong_Kong'});
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    seed.messages=['15:59','16:01'].map((time,i)=>({
      id:'zone-'+i,role:'a',author:'user',text:'Message '+i,createdAt:Date.parse('2026-06-14T'+time+':00Z')
    }));
  });
  const headings=thread.locator('.archive-time'),stamps=thread.locator('.chat-sent-at');
  assert.deepEqual(await headings.allTextContents(),['Yesterday 23:59','Today 00:01']);
  assert.deepEqual(await stamps.allTextContents(),['23:59','00:01']);
  const draft=page.locator('#chatForm textarea[name=message]');
  await draft.fill('Unsent draft');
  await cdp.send('Emulation.setTimezoneOverride',{timezoneId:'UTC'});
  await page.clock.setFixedTime(new Date('2026-06-15T12:01:02Z'));
  await page.locator('.chat-header [data-chat-spark][data-state=waiting]').waitFor();
  assert.deepEqual(await headings.allTextContents(),['Yesterday 15:59']);
  assert.deepEqual(await stamps.allTextContents(),['15:59','16:01']);
  assert.equal(await draft.inputValue(),'Unsent draft');
  assert.deepEqual(errors,[]);
});

test('Standalone sparks display saved chat days without a pill and update at midnight without saving',async t=>{
  const now=new Date(2026,5,15,18).getTime();
  const {page,errors,key}=await openPrivateChat(t,async(page,seed)=>{
    await page.clock.setFixedTime(new Date(now));
    seed.messages=Array.from({length:7},(_,i)=>({
      id:'day-'+i,role:'a',author:'user',createdAt:now-(6-i)*86400000,text:'Day '+i
    }));
    seed.messages.push({id:'ignored',role:'b',author:'char',text:'Auto',createdAt:now});
  });
  const before=await page.evaluate(key=>localStorage.getItem(key),key);
  const badge=page.locator('.chat-header [data-chat-spark="a"]');
  await badge.waitFor();
  assert.equal(await badge.textContent(),'7');
  assert.equal(await badge.getAttribute('data-level'),'7');
  assert.equal(await badge.getAttribute('data-state'),'lit');
  assert.equal(await badge.evaluate(el=>globalThis.getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await badge.locator('svg').evaluate(el=>globalThis.getComputedStyle(el).animationName),'none');
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    const avatar=await page.locator('.chat-header .chat-identity').boundingBox();
    const flame=await badge.locator('svg').boundingBox(),menu=await page.locator('.chat-header .icon-key').boundingBox();
    const gap=flame.x-avatar.x-avatar.width,button=await badge.boundingBox();
    assert.ok(gap>=6&&gap<=10,'flame gap '+gap);
    assert.ok(button.x>=avatar.x+avatar.width&&button.x+button.width<=menu.x);
  }
  await badge.click();
  const details=page.locator('dialog.chat-spark-details[open]');
  await details.waitFor();
  assert.match(await details.innerText(),/23 days/);
  await details.locator('.sheet-close').click();
  await page.clock.setFixedTime(new Date(now+7*3600000));
  await page.locator('.chat-header [data-chat-spark][data-state=waiting]').waitFor();
  assert.match(await page.locator('.archive-time').last().textContent(),/Yesterday/);
  await page.locator('.chat-header .back-key').click();
  assert.equal(await page.locator('.grouped-row [data-chat-spark="a"]').textContent(),'7');
  assert.equal(await page.locator('.grouped-row [data-chat-spark="b"]:visible').count(),0);
  await page.locator('.grouped-row [data-chat-spark="a"]').click();
  await badge.waitFor();
  assert.equal(await details.count(),0);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),before);
  assert.deepEqual(errors,[]);
});

test('Standalone private turns share just the saved role spark and animate a new level once',async t=>{
  const now=new Date(2026,5,15,18).getTime();
  const {page,thread,errors}=await openPrivateChat(t,async(page,seed)=>{
    await page.clock.setFixedTime(new Date(now));
    seed.messages=Array.from({length:6},(_,i)=>({
      id:'day-'+i,role:'a',author:'user',createdAt:now-(6-i)*86400000,text:'Day '+i
    }));
    seed.messages.push({id:'other',role:'b',author:'user',createdAt:now,text:'Other role'});
  });
  const badge=page.locator('.chat-header [data-chat-spark="a"]');
  assert.equal(await badge.textContent(),'6');
  await page.evaluate(()=>{
    const animate=globalThis.Element.prototype.animate;
    globalThis.upgrades=[];
    globalThis.Element.prototype.animate=function(...args){
      if(this.matches('[data-chat-spark]'))globalThis.upgrades.push([this.dataset.level,args[1].duration]);
      return animate.apply(this,args);
    };
  });
  let sent;
  await page.route('**/api/v1/b2/private-chat',route=>{
    sent=route.request().postDataJSON();
    const {turnId,attemptId,input}=sent;
    const result={turnId,attemptId,reply:{bubbles:['Reply '+input.current.text]}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(result)+'\n\n'});
  });
  for(const text of ['one','two']){
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').click();
    await thread.getByText('Reply '+text,{exact:true}).waitFor();
    assert.equal(sent.input.current.text,text);
    assert.equal(sent.input.app.chatSpark,undefined);
    assert.deepEqual(JSON.parse(sent.standaloneSpark),{role:'a',turnId:sent.turnId,days:7,state:'lit',chattedToday:true});
    assert.equal(await badge.textContent(),'7');
    assert.deepEqual(await page.evaluate(()=>globalThis.upgrades),[['7',540]]);
  }
  assert.deepEqual(errors,[]);
});

test('Standalone sparks exclude untrusted traffic and require three successive days to recover',()=>{
  const {localSparks}=factory('chat-sparks','createChatSparks')({view:new EventTarget()});
  const now=new Date(2026,5,15,18);
  const msg=age=>({role:'a',text:'chat',author:'user',createdAt:new Date(2026,5,15-age,12).getTime()});
  const spark=days=>localSparks(days.map(msg),now).get('a');
  assert.equal(spark([8]),undefined);
  assert.equal(spark([7]).state,'gray');
  assert.equal(spark([1]).state,'waiting');
  assert.equal(spark([8,0]).count,1);
  assert.equal(spark([7,6,5,3,1,0]).progress,2);
  assert.equal(spark([6,5,4,2,1,0,0]).count,6);
  const invalid=[{author:'char'},{author:'system'},{createdAt:now.getTime()+1},{revoked:true},{deleted:true},
    {importOrigin:{kind:'text'}},{kind:'voiceCall'},{imageSourceId:'duplicate'},{text:'  '}];
  assert.equal(localSparks(invalid.map(fields=>({...msg(0),...fields})),now).size,0);
});

test('Standalone SQLite sparks exclude history-only rows even without import metadata',()=>{
  const create=factory('chat-sparks','createChatSparks'),view=new EventTarget();
  const now=new Date(2026,5,15,18);
  const rows=['a','b'].map(role=>({id:'same-id',role,author:'user',text:'Message',createdAt:+now}));
  const legacyStore={isHistoryOnly:(role,id)=>role==='a'&&id==='same-id'};
  assert.deepEqual([...create({view,legacyStore}).localSparks(rows,now).keys()],['b']);
  assert.deepEqual([...create({view}).localSparks(rows,now).keys()],['a','b']);
});

test('Standalone spark facts omit unsaved, stale, withdrawn and account turns',()=>{
  const now=new Date(2026,5,15,18).getTime();
  class FixedDate extends Date{
    constructor(...args){super(...(args.length?args:[now]));}
  }
  const view=new EventTarget(),pageWrites={},localDay=date=>date.toDateString();
  const create=factory('chat-sparks','createChatSparks',{Date:FixedDate});
  const {localSparkFact}=create({view,pageWrites,localDay});
  const message={role:'a',author:'user',turnId:'new',text:'Message',createdAt:now};
  const earlier={...message,turnId:'prior',createdAt:now-2*86400000};
  const save=messages=>{pageWrites.saveVersion={raw:JSON.stringify({messages})};};
  save([earlier]);
  assert.equal(localSparkFact(message,'new'),undefined);
  save([earlier,message]);
  assert.deepEqual(JSON.parse(localSparkFact(message,'new')),
    {role:'a',turnId:'new',days:1,state:'recovering',chattedToday:true,rekindlingDays:1});
  assert.equal(localSparkFact(earlier,'prior'),undefined);
  assert.equal(localSparkFact({...message,role:'b'},'new'),undefined);
  assert.equal(create({view,pageWrites,localDay,accountMode:true}).localSparkFact(message,'new'),undefined);
  save([earlier,{...message,revoked:true}]);
  assert.equal(localSparkFact(message,'new'),undefined);
});

test('Visible account sparks recheck another page’s send once per minute without a local write',async()=>{
  const account=new AbortController(),pageWrites={saveVersion:{}},route={page:'messages'};
  const globals={snowAccount:{signal:account.signal},AbortController,setTimeout,clearTimeout};
  const view=new EventTarget(),slot=()=>({dataset:{chatSpark:'a'},removeAttribute(){},setAttribute(){},replaceChildren(){}});
  let target=slot(),calls=0,changed=false;
  view.querySelector=()=>target;
  view.querySelectorAll=()=>[target];
  const day='2026-06-15',now=Date.parse(day+'T12:00:00Z');
  const chatSparks=async()=>{
    calls++;
    return {day,zone:'UTC',sparks:[{role:'a',count:changed?2:1,state:changed?'lit':'waiting',progress:0,today:changed}]};
  };
  const {syncSparks}=factory('chat-sparks','createChatSparks',globals)({view,pageWrites,accountMode:true,
    route,modelClient:()=>({conversationStore:()=>({chatSparks})}),dailyZone:()=>'UTC',
    localDay:()=>day,voiceAddressText:(_zh,en)=>en});
  const sync=async seconds=>{syncSparks(new Date(now+seconds*1000));await new Promise(resolve=>setImmediate(resolve));};
  await sync(0);
  assert.equal(target.dataset.state,'waiting');
  assert.match(target.innerHTML,/1$/);
  changed=true;
  target=slot();
  await sync(15);
  await sync(58);
  assert.equal(calls,1);
  await sync(62);
  assert.equal(target.dataset.state,'lit');
  assert.match(target.innerHTML,/2$/);
  await sync(70);
  assert.equal(calls,2);
  route.page='home';
  await sync(125);
  assert.equal(calls,2);
});

test('Spark cache retries a failed same-day refresh and drops pending reads on account change',async()=>{
  const account=new AbortController(),pageWrites={saveVersion:{}};
  const globals={snowAccount:{signal:account.signal},AbortController,setTimeout,clearTimeout};
  const view=new EventTarget(),slot=()=>({dataset:{chatSpark:'a'},removeAttribute(){},setAttribute(){},replaceChildren(){this.innerHTML='';}});
  let target=slot(),calls=0;
  view.querySelector=()=>target;
  view.querySelectorAll=()=>[target];
  const pending=Promise.withResolvers(),day='2026-06-15',now=new Date(day+'T18:00:00Z');
  const response=count=>({day,zone:'UTC',sparks:[{role:'a',count,state:'lit',progress:0,today:true}]});
  const chatSparks=async()=>{
    calls++;
    if(calls===2)throw Error('offline');
    if(calls===4)return pending.promise;
    return response(calls);
  };
  const {syncSparks}=factory('chat-sparks','createChatSparks',globals)({view,pageWrites,accountMode:true,
    route:{page:'messages'},modelClient:()=>({conversationStore:()=>({chatSparks})}),dailyZone:()=>'UTC',
    localDay:()=>day,voiceAddressText:(_zh,en)=>en});
  const sync=async stamp=>{syncSparks(stamp);await new Promise(resolve=>setImmediate(resolve));};
  await sync(now);
  assert.match(target.innerHTML,/1$/);
  pageWrites.saveVersion={};
  await sync(now);
  await sync(new Date(+now+60000));
  assert.match(target.innerHTML,/3$/);
  pageWrites.saveVersion={};
  await sync(now);
  target=slot();
  await sync(now);
  assert.equal(calls,4,'switching screens reuses a pending read');
  account.abort();
  pending.resolve(response(999));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(target.hidden,true);
  assert.equal(target.innerHTML,'');
});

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
