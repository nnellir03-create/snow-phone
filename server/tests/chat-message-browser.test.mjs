import {onPhoneDialog} from '../../tests/phone-dialogs.cjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

for(const phase of ['obsolete menu','withdrawal while loading settings','edit while loading settings']){
  test('TTS never receives a stale chat message during '+phase,async()=>{
    const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
    const source=html.slice(html.indexOf('function activeVoice('),html.indexOf('function stopSpeech('));
    const message={id:'old',role:'r',author:'char',text:'Withdrawn TTS body'};
    const state={messages:[message],roles:[{id:'r',voiceId:'test'}]};
    const withdraw=()=>{state.messages=[{...message,text:'',revoked:true}];};
    const settings=Promise.withResolvers();
    const calls=[];
    const voice=runInNewContext(source+'\nvoiceBlob',{state,legacyStore:{},messageAudio:new WeakMap(),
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
    const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
    const part=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
    const message={id:'sample',author:'char',role:'r',text:'Unchanged'};
    const state={messages:[message],roles:[{id:'r',voiceId:'voice'}]};
    const started=Promise.withResolvers(),response=Promise.withResolvers(),archived=[];
    let revision=1;
    const api=runInNewContext([
      part('function activeVoice(','function stopSpeech('),
      part('async function requestVoice(','async function voiceUpload('),
      part('function clearWithdrawnMedia(','async function syncChatWithdrawals('),
      'function edit(m,action){',part("if(['delete','commit'].includes(action))","if(deletedPhotoIndex>=0)"),'}',
      '({voiceBlob,edit,clearWithdrawnMedia})'
    ].join('\n'),{state,legacyStore:{},messageAudio:new WeakMap(),messageImageScenes:new WeakMap(),
      sceneRowIds:new WeakMap(),chatJobs:new Map(),document:{querySelector:()=>null},currentSpeech:null,
      crypto:globalThis.crypto,AbortController,Blob,atob:globalThis.atob,
      archiveModelOutput:async feature=>archived.push(feature),
      voiceAPI:async(path,options)=>{
        if(path==='/settings')return {active:{tts:'test'},configs:[{id:'test'}],revision};
        started.resolve(options.signal);
        return response.promise;
      }});
    const pending=[api.voiceBlob(message).catch(error=>error.name)];
    const signal=await started.promise;
    if(action==='replace'){
      revision++;
      pending.push(api.voiceBlob(message).catch(error=>error.name));
      await new Promise(resolve=>setImmediate(resolve));
    }else api.edit(message,action);
    state.messages=[{...message,revoked:true,text:''}];
    api.clearWithdrawnMedia(message);
    response.resolve({audio:'AA==',mime:'audio/mpeg'});
    await Promise.all(pending);
    assert.equal(signal.aborted,true);
    assert.deepEqual(archived,[]);
  });
}

test('Private chat quotes persist by sender and attempt and withdrawn messages stay unavailable',async t=>{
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
  await page.locator('#chatForm textarea[name=message]').fill('Quoting both');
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
  assert.deepEqual(errors,[]);
});
