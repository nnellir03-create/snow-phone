import {probePhone} from '../../tests/phone-fixture.cjs';
import {onPhoneDialog} from '../../tests/phone-dialogs.cjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

async function reloadReady(page){
  await page.reload({waitUntil:'networkidle'});
  await page.waitForFunction(()=>Boolean(globalThis.testPage?.state));
}

async function setup(t,{observeShare=false}={}){
  const root=await mkdtemp(join(tmpdir(),'snow-phone-restart-'));
  const base=join(root,'base'),live=join(root,'live');
  const seed=new ProfileRepository(join(root,'seed.sqlite3'),join(root,'media'));
  const state={user:{name:'原名'},roles:[{id:'a',name:'甲',permissions:{}}],notes:[],messages:[],
    shopping:{cart:[{id:'item',title:'茶',qty:2,cents:125,selected:true}],addresses:[],orders:[]},
    wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,root));
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  let app,context,calls=0;
  const finish=async()=>{await context?.close();await app?.close();};
  t.after(async()=>{await finish();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});assert.equal(calls,0);});
  return async(path='/')=>{
    await finish();
    const authority=await openAuthority(live);
    app=createCore({port,authority,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
      transport:()=>{calls++;throw Error('Unexpected upstream');}});
    const origin=await app.listen({host:'127.0.0.1',port});
    context=await chromium.launchPersistentContext(join(root,'browser'),{headless:true});
    const page=context.pages()[0];
    const receipts=[],errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await onPhoneDialog(page,dialog=>dialog.dismiss());
    page.on('request',request=>{if(request.url().includes('/page-receipt?'))receipts.push(request.url());});
    page.on('response',async response=>{
      if(response.url().endsWith('/business/page')&&response.status()>=400)t.diagnostic(await response.text().catch(()=>''));});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||url.pathname.startsWith('/api/music'))return route.abort();
      if(!route.request().isNavigationRequest())return route.continue();
      const res=await route.fetch();
      // Test-only handles to the original module closure. No replacement storage or save functions.
      const html=probePhone(await res.text(),`globalThis.testPage={state,save,go,requestGlobalText:probe.requestGlobalText,voiceBlob,toggleCoupleMessage,discardPhoto(){legacyStore.media.discard(state.messages[0].photo)},withdrawPhoto(){clearWithdrawnMedia(state.messages[0])},renderShelf(){probe.bookShelf=[{id:"book",format:"txt",title:"Sample",cover:state.messages[0].photo}];probe.renderBookView()},get saving(){return pageWrites.outstandingSaves;},apps,giveSimulatedGift,useBookStore,loadBookShelf:probe.loadBookShelf,showChatTransfer:probe.showChatTransfer};
        if(${observeShare})Object.assign(globalThis.testPage,{openMusicShare,replies:[]});`,{
        'persistence.js':source=>source.replace('async function save(avatarUpdate){','async function save(avatarUpdate){if(globalThis.testPage.inspectSave)return globalThis.testPage.inspectSave();'),
        'private-reply.js':source=>observeShare?source.replace(/async function replyToPrivateMessage\([^)]*\)\{/,
          '$&globalThis.testPage.replies.push(message.id);return;'):source
      });
      await route.fulfill({response:res,body:html});
    });
    await page.goto(origin+path);
    await page.waitForLoadState('networkidle');
    // SQLite bootstrap can still be pending when network activity stops.
    await page.waitForFunction(share=>Boolean(globalThis.testPage?.state)&&
      (!share||typeof globalThis.testPage.openMusicShare==='function'),observeShare);
    assert.deepEqual(errors,[]);
    assert.ok(await page.evaluate(()=>!!globalThis.testPage));
    return {page,repo:authority.repo,receipts,errors};
  };
}

test('Chat media previews and dynamic pictures honor the current resource lifetime',async t=>{
  const boot=await setup(t);
  const {page,errors}=await boot();
  const downloads=[];
  page.on('request',req=>{
    if(new URL(req.url()).pathname==='/api/v1/business/media')downloads.push(req.url());
  });
  assert.ok(await page.evaluate(()=>{
    const {state,save}=globalThis.testPage;
    const canvas=globalThis.document.createElement('canvas');
    canvas.width=8;canvas.height=2;
    state.messages.push({id:'preview',role:'a',author:'user',photo:canvas.toDataURL('image/png'),text:''});
    return save();
  }));
  await reloadReady(page);
  const preview=page.locator('dialog.chat-photo-preview[open]');
  const chat=async()=>{
    await page.evaluate(()=>globalThis.testPage.go('chat','a'));
    await page.waitForFunction(()=>globalThis.document.querySelector('#thread img.photo')?.naturalWidth===8);
  };
  await chat();
  await t.test('Drawing an existing cover again reuses the media bytes',async()=>{
    await page.evaluate(()=>globalThis.testPage.renderShelf());
    await page.waitForFunction(()=>globalThis.document.querySelector('.book-cover img')?.naturalWidth===8);
    assert.equal(downloads.length,1);
  });
  await chat();
  await t.test('Evicting a thumbnail does not invalidate an open preview or its download',async()=>{
    await page.locator('#thread img.photo').click();
    await preview.locator('img').evaluate(img=>img.decode());
    await page.evaluate(()=>globalThis.testPage.discardPhoto());
    assert.equal(await preview.locator('a[download]').evaluate(async a=>{
      const file=await globalThis.fetch(a.href).then(r=>r.blob());
      return (await globalThis.createImageBitmap(file)).width;
    }),8);
  });
  await t.test('A remote withdrawal closes its preview',async()=>{
    await page.evaluate(()=>globalThis.testPage.withdrawPhoto());
    assert.equal(await preview.count(),0);
  });
  assert.deepEqual(errors,[]);
});

test('A voice favorite cannot attach delayed bytes to an edited or replaced message',async t=>{
  const {page}=await (await setup(t))();
  for(const key of ['text','attemptId','audio']){
    const result=await page.evaluate(async key=>{
      const {state,toggleCoupleMessage}=globalThis.testPage;
      const clip={mime:'audio/wav',base64:'UklGRgwAAABXQVZFZm10IAAAAAA='};
      const m={id:'clip-'+key,role:'a',author:'char',text:'Old',attemptId:'old',savedVoice:{audio:clip}};
      state.messages.push(m);
      globalThis.testPage.inspectSave=()=>true;
      const ready=Promise.withResolvers(),resume=Promise.withResolvers();
      const proto=globalThis.Blob.prototype,original=proto.arrayBuffer;
      proto.arrayBuffer=async function(){ready.resolve();await resume.promise;return original.call(this)};
      try{
        const task=toggleCoupleMessage(m);
        await ready.promise;
        if(key==='audio')m.savedVoice.audio={...clip};
        else m[key]='changed';
        resume.resolve();
        return [await task,!!state.couples.a.keepsakes[m.id]];
      }finally{proto.arrayBuffer=original;}
    },key);
    assert.deepEqual(result,[undefined,false],key);

  }
});

test('Media reuse across navigation, reload, user favorites and withdrawal',async t=>{
  const boot=await setup(t);
  const {page,errors}=await boot();
  const downloads=[];
  page.on('request',req=>{
    if(new URL(req.url()).pathname==='/api/v1/business/media'&&req.method()==='GET')downloads.push(req.url());
  });
  assert.ok(await page.evaluate(()=>{
    const {state,save}=globalThis.testPage;
    const canvas=globalThis.document.createElement('canvas');
    canvas.width=6;canvas.height=3;
    const photo=canvas.toDataURL('image/png');
    state.messages.push({id:'picture',role:'a',author:'user',photo,text:'Picture'},
      {id:'clip',role:'a',author:'user',kind:'voiceMessage',recording:{mime:'audio/wav',base64:'UklGRgwAAABXQVZFZm10IAAAAAA='},text:'Recording'});
    return save();
  }));
  await reloadReady(page);
  const visit=async()=>{
    await page.evaluate(()=>globalThis.testPage.go('chat','a'));
    await page.waitForFunction(()=>globalThis.document.querySelector('#thread img.photo')?.naturalWidth===6);
  };
  const read=()=>page.evaluate(async()=>{
    const {voiceBlob,state}=globalThis.testPage;
    const blob=await voiceBlob(state.messages.find(m=>m.id==='clip'));
    return [blob.type,blob.size];
  });
  const favorite=id=>page.evaluate(id=>{
    const {toggleCoupleMessage,state}=globalThis.testPage;
    return toggleCoupleMessage(state.messages.find(m=>m.id===id));
  },id);
  await visit();
  assert.deepEqual(await read(),['audio/wav',20]);
  assert.equal(downloads.length,2);
  await page.evaluate(()=>globalThis.testPage.go('messages'));
  await visit();
  assert.deepEqual(await read(),['audio/wav',20]);
  assert.equal(downloads.length,2,'Neither the image nor the recording should download twice');
  await reloadReady(page);
  await visit();await read();
  assert.equal(downloads.length,4,'Ordinary media lives only in the current page');
  assert.equal(await favorite('picture'),true);
  assert.equal(await favorite('clip'),true);
  const first=downloads.length;
  await reloadReady(page);
  await visit();await read();
  assert.equal(downloads.length,first,'Only favorited media survives a reload');
  assert.equal(await favorite('clip'),false);
  await reloadReady(page);
  await visit();await read();
  assert.equal(downloads.length,first+1,'Removing a favorite releases its persistent copy');
  assert.equal(await favorite('clip'),true);
  const original=await page.locator('#thread img.photo').getAttribute('src');
  assert.ok(await page.evaluate(()=>{
    const canvas=globalThis.document.createElement('canvas');
    canvas.width=9;canvas.height=3;
    const {state,save}=globalThis.testPage;
    state.messages.find(m=>m.id==='picture').photo=canvas.toDataURL('image/png');
    return save();
  }));
  await reloadReady(page);
  await page.evaluate(()=>globalThis.testPage.go('chat','a'));
  await page.waitForFunction(()=>globalThis.document.querySelector('#thread img.photo')?.naturalWidth===9);
  assert.equal(await page.locator('#thread img.photo').getAttribute('src'),original,'A stable field URL may now point to different bytes');
  const menu=page.locator('dialog.message-dialog[open]');
  await page.locator('#thread [data-bubble]').first().click();
  if(await page.locator('dialog.chat-photo-preview[open]').count())await page.locator('[data-preview-actions]').click();
  await menu.locator('[data-message=withdraw]').click();
  await menu.locator('[data-withdraw-item]').last().check();
  await menu.locator('[data-withdraw-confirm]').click();
  await menu.waitFor({state:'hidden'});
  await reloadReady(page);
  const before=downloads.length;
  const saved=await page.evaluate(async()=>{
    const {state,voiceBlob}=globalThis.testPage;
    const {clip,picture}=state.couples.a.keepsakes;
    const audio=await voiceBlob({kind:'voiceMessage',recording:clip.audio});
    return [state.messages.filter(m=>m.revoked).length,!!picture.photo,audio.type,audio.size];
  });
  assert.deepEqual(saved,[2,true,'audio/wav',20]);
  assert.equal(downloads.length,before,'Independent saved voice remains available');
  assert.deepEqual(errors,[]);
});

test('Saving a spoken message survives reopening and clearing the local cache without a new synthesis',async t=>{
  const boot=await setup(t);
  const {page,errors}=await boot();
  assert.ok(await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    state.messages.push({id:'spoken',role:'a',author:'char',text:'Read me'});
    return save();
  }));
  const requests=[],media=[];
  page.on('request',req=>{
    if(new URL(req.url()).pathname==='/api/v1/business/media')media.push(req.url());
  });
  await page.route('**/b2/voice/settings',route=>route.fulfill({json:{active:{tts:'voice'},revision:1,
    configs:[{id:'voice',voiceId:'local',base:'https://example.invalid/'}]}}));
  await page.route('**/b2/voice/tts',route=>{
    requests.push(route.request().method());
    return route.fulfill({json:{audio:'UklGRgwAAABXQVZFZm10IAAAAAA=',mime:'audio/wav'}});
  });
  const read=()=>page.evaluate(async()=>{
    const {state,voiceBlob}=globalThis.testPage;
    const file=await voiceBlob(state.messages.find(m=>m.id==='spoken'));
    return [file.type,file.size];
  });
  assert.deepEqual(await read(),['audio/wav',20]);
  await page.evaluate(()=>globalThis.testPage.go('chat','a'));
  await page.getByText('Read me',{exact:true}).click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-message=mp3]').click()]);
  await download.delete();
  assert.deepEqual(requests,['POST']);
  await reloadReady(page);
  assert.deepEqual(await read(),['audio/wav',20]);
  assert.equal(media.length,0,'Manual save persists a device copy');
  await page.evaluate(()=>globalThis.dispatchEvent(new globalThis.Event('snow-account-closed')));
  await reloadReady(page);
  assert.deepEqual(await read(),['audio/wav',20]);
  assert.deepEqual(requests,['POST']);
  assert.equal(media.length,1,'After cache removal, load the stored original');
  assert.deepEqual(errors,[]);
});

for(const mode of ['committed','not received','interleaved','rejected','receipt offline','retry denied','gateway'])test('Music share retries after lost acknowledgements: '+mode,async t=>{
  const boot=await setup(t,{observeShare:true});
  const {page,receipts,errors}=await boot();
  const writes=[],responses=[];
  let offline=true;
  await page.route('**/business/page-receipt?*',route=>offline?route.abort():route.fallback());
  await page.route('**/business/page',async route=>{
    if(route.request().method()!=='PUT')return route.fallback();
    writes.push(route.request().postDataJSON());
    if(writes.length===1){
      if(mode==='rejected')return route.fulfill({status:413,json:{error:{code:'invalid_local_request'}}});
      if(mode!=='not received')responses.push((await route.fetch()).status());
      if(mode==='gateway')return route.fulfill({status:504,body:'Gateway Timeout'});
      return route.abort();
    }
    if(mode==='retry denied'&&writes.length===2)return route.fulfill({status:403,json:{error:'csrf_invalid'}});
    const response=await route.fetch();
    responses.push(response.status());
    return route.fulfill({response});
  });
  const open=title=>page.evaluate(title=>{
    globalThis.testPage.openMusicShare({originalId:'31',title,artist:'Artist'},{text:'Listener comment',author:'Listener'});
  },title);
  await open('Original song');
  const dialog=page.locator('[data-music-share][open]'),send=dialog.locator('[data-share-send]');
  await dialog.locator('[data-share-recipient="a"]').click();
  await dialog.locator('textarea').fill('Original note');
  await send.click();
  await page.waitForFunction(()=>globalThis.document.querySelector('[data-music-share] [role=status]')?.textContent);
  const status=await dialog.locator('[role=status]').textContent();
  const read=()=>page.evaluate(()=>{
    const {state,replies}=globalThis.testPage;
    return {shares:state.messages.filter(m=>m.musicShare),replies,name:state.user.name,
      markers:Object.keys(localStorage).filter(k=>k.startsWith('snow-phone-page-ack:')).length};
  });
  assert.deepEqual(await read(),{shares:[],replies:[],name:'原名',markers:mode==='rejected'?0:1});
  assert.equal(receipts.length,mode==='rejected'?0:1);
  const first=writes[0].changes.find(c=>c.type==='messages').body.command.messages[0].profile;
  if(mode==='retry denied'){
    // A refusal of a later replay says nothing about a PUT whose reply was lost.
    await send.click();
    await page.waitForFunction(()=>!globalThis.document.querySelector('[data-share-send]').disabled);
    assert.equal((await read()).markers,1);
    assert.equal(await dialog.locator('textarea').isEditable(),false);
    assert.deepEqual(writes[1],writes[0]);
  }
  offline=mode==='receipt offline';
  if(mode==='rejected'){
    assert.equal(await dialog.locator('textarea').isEditable(),true);
    await dialog.locator('textarea').fill('Changed note');
  }else if(mode==='not received'){
    await dialog.locator('.sheet-close').click();
    await dialog.waitFor({state:'detached'});
    await open('Different song');
    assert.equal(await dialog.locator('textarea').count(),1);
    assert.equal(await dialog.locator('textarea').inputValue(),'Original note');
    assert.equal(await dialog.locator('textarea').isEditable(),false);
    assert.equal(await dialog.locator('[data-share-change]').isDisabled(),true);
  }
  const saveName=()=>page.evaluate(()=>{
    const {save,state}=globalThis.testPage;
    state.user.name='Later edit';
    return save();
  });
  if(mode==='interleaved')assert.equal(await saveName(),true);
  else{
    await send.click();
    await page.waitForFunction(()=>!globalThis.document.querySelector('[data-music-share][open]')||
      !globalThis.document.querySelector('[data-share-send]').disabled);
  }
  if(mode!=='rejected'){
    if(writes[1]?.changes.some(c=>c.type==='messages'))assert.deepEqual(writes[1],writes[0]);
    assert.match(status,/未确认|待确认|unconfirmed|not confirmed/i);
  }
  assert.equal(await dialog.count(),0);
  if(mode!=='interleaved')assert.equal(await saveName(),true);
  const result=await read();
  assert.equal(result.shares.length,1);
  const message=result.shares[0];
  if(mode!=='rejected')assert.deepEqual(message,first);
  assert.equal(message.musicShare.note,mode==='rejected'?'Changed note':'Original note');
  assert.deepEqual(result.replies,[message.id]);
  assert.equal(result.markers,0);
  assert.ok(responses.every(status=>status===200));
  if(['not received','receipt offline','retry denied'].includes(mode))assert.deepEqual(writes[1],writes[0]);
  else if(mode!=='rejected')assert.equal(writes.filter(w=>w.changes.some(c=>c.type==='messages')).length,1);
  assert.deepEqual(errors,[]);
  await reloadReady(page);
  assert.deepEqual(await read(),{shares:[message],replies:[],markers:0,name:'Later edit'});
});

test('E3 lost PUT and receipt across full browser and Fastify restart reconcile before same-turn retry',async t=>{
  const boot=await setup(t);
  const first=await boot();
  first.repo.appGrants().allow('a','wallet.gift');
  let id;
  await first.page.route('**/business/page-receipt?*',route=>route.abort());
  await first.page.route('**/business/page',async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    id=route.request().postDataJSON().changes[0].body.operationId;
    assert.equal((await route.fetch()).status(),200);
    await route.abort();
  });
  const gift=()=>globalThis.testPage.giveSimulatedGift('a','turn-1',{cents:10},new AbortController().signal).then(row=>row.status,()=> 'unknown');
  assert.equal(await first.page.evaluate(gift),'unknown');
  assert.equal(first.receipts.length,1);
  const before=first.repo.watermark();
  assert.equal(first.repo.apps.read().wallet.balance,1010);
  const next=await boot('/snow-phone');
  assert.equal(await next.page.evaluate(gift),'already_recorded');
  assert.equal(next.repo.apps.read().wallet.balance,1010);
  assert.deepEqual(next.repo.watermark(),before);
  assert.equal(await next.page.evaluate(()=>globalThis.testPage.state.messages.filter(m=>m.kind==='transfer').length),1);
  assert.equal(next.receipts.filter(url=>url.endsWith(id)).length,1);
  assert.equal(await next.page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('snow-phone-page-ack:')).length),0);
});

test('E3 original module save through all six domains persists across restart without changing Legacy',async t=>{
  const boot=await setup(t);
  const {page}=await boot();
  const result=await page.evaluate(async()=>{
    const {state:s,save,useBookStore}=globalThis.testPage;
    const day='2035-06-04';
    s.user.name='测试';s.roles[0].nickname='昵称';
    s.messages.push({id:'call',kind:'voiceCall',role:'a',author:'user',text:'结束'});
    s.callHistory.push({role:'a',id:'call',turns:[{author:'char',text:'原话'}]});
    if(!await save())return 'profile/chat';
    s.roles[0].chatDaily={diaries:[{day,text:'日记'}],schedule:{day,text:['00','05','08','11','14','17','20','23'].map(h=>h+':00 活动').join('\n')}};
    s.roles[0].chatInsights={thought:'想法'};
    s.events.push({role:'a',date:day,time:'09:00',title:'日历'});
    s.desktopNotes.push({roleId:'a',text:'留言',createdAt:1});
    s.habitCheckins[day]={'habit-water':2};
    if(!await save())return 'life';
    s.posts.push({id:'post',text:'动态',visibility:'public',comments:[{author:'a',text:'回应'}]});
    s.forum={profile:{name:'用户'},posts:[{id:'root',text:'帖子',author:'user',at:10}],people:{},following:[],likes:{},reposts:{}};
    s.couples.a={acceptedAt:1,garden:{journal:[{text:'收获'}]}};
    s.reelSaves={clip:true};
    if(!await save())return 'social';
    await useBookStore('readwrite',store=>store.put({id:'b',title:'书',text:'甲😀乙',format:'txt'}));
    s.worldbooks.push({id:'wb',name:'规则',entries:[{id:'e',text:'原文',keywords:['茶']}],roles:['a']});
    s.musicImport=[{id:'song',originalId:'001',title:'歌'}];
    s.sharedMusicPlaylists.a={title:'共创',tracks:[{id:'song'}]};
    s.inspectedPhones={a:{name:'查手机'}};
    s.settings.behavior7=true;
    if(!await save())return 'apps';
    const {selected,...line}=s.shopping.cart[0];
    s.shopping.orders.unshift({id:'shop',recipientId:'char:a',roleId:'a',lines:[line],createdAt:20});
    s.shopping.cart=[];
    s.deliveryOrders.meal={id:'meal',roleId:'a',payment:'self',total:1.25,status:'delivering',items:[{price:1.25}]};
    s.messages.push({id:'card',role:'a',author:'user',deliveryOrderId:'meal',text:'外卖'});
    s.wallet.ledger.push({id:'shopping:shop',kind:'shopping',cents:-250},{id:'takeout:meal',kind:'takeout',cents:-125});
    return await save()?'ok':'orders';
  });
  assert.equal(result,'ok');
  const next=await boot('/snow-phone');
  const read=await next.page.evaluate(async()=>{
    const {state:s,useBookStore}=globalThis.testPage;
    const shelf=await useBookStore('readonly',store=>store.getAll());
    return [s.user.name,s.roles[0].nickname,s.callHistory[0]?.turns[0]?.text,s.roles[0].chatDaily.diaries[0]?.text,
      s.roles[0].chatDaily.schedule?.day,s.roles[0].chatInsights?.thought,s.events[0]?.title,s.desktopNotes[0]?.text,
      s.habitCheckins['2035-06-04']?.['habit-water'],s.posts[0]?.comments[0]?.text,s.forum?.posts[0]?.text,
      s.couples.a?.garden?.journal[0]?.text,!!s.reelSaves.clip,shelf[0]?.title,s.worldbooks[0]?.entries[0]?.text,
      s.musicImport[0]?.originalId,s.sharedMusicPlaylists.a?.title,s.inspectedPhones.a?.name,s.settings.behavior7,
      s.shopping.orders[0]?.id,s.deliveryOrders.meal?.id,s.messages.some(m=>m.deliveryOrderId==='meal'),
      localStorage.getItem('xiaoshouji-demo-v1')];
  });
  assert.deepEqual(read,['测试','昵称','原话','日记','2035-06-04','想法','日历','留言',2,'回应','帖子','收获',true,'书','原文','001','共创','查手机',true,'shop','meal',true,null]);
  assert.equal(next.repo.apps.read().wallet.balance,625);
});

test('E3 original app launcher renders all desktop entries with a fresh isolated store',async t=>{
  const boot=await setup(t);
  const {page,errors}=await boot();
  const targets=await page.evaluate(()=>globalThis.testPage.apps.map(([label])=>label));
  assert.ok(targets.length>=14);
  for(const target of targets){
    const visible=await page.evaluate(name=>{
      globalThis.testPage.go(name);
      return globalThis.document.querySelector('#view').childElementCount;
    },target);
    assert.ok(visible,target);
  }
  await page.waitForLoadState('networkidle');
  assert.deepEqual(errors,[]);
  t.diagnostic(targets.join(' / '));
});

test('E3 real transfer form loses both acknowledgements, restarts and replays exact debit once',async t=>{
  const boot=await setup(t);
  const first=await boot();
  let batch;
  await first.page.route('**/business/page-receipt?*',route=>route.abort());
  await first.page.route('**/business/page',async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    batch=route.request().postDataJSON();
    assert.equal((await route.fetch()).status(),200);
    await route.abort();
  });
  await first.page.evaluate(()=>{
    const host=globalThis.document.createElement('div');
    globalThis.document.body.appendChild(host);
    globalThis.testPage.showChatTransfer(host,'a');
    const form=host.querySelector('form');
    form.elements.amount.value='1.05';
    form.elements.note.value='仅测试用途';
    form.requestSubmit();
  });
  await first.page.waitForFunction(()=>globalThis.document.querySelector('#chatTransfer [role=status]')?.textContent,{},{timeout:5000});
  assert.equal(first.receipts.length,1);
  const head=first.repo.watermark();
  assert.equal(first.repo.apps.read().wallet.balance,895);
  const markers=await first.page.evaluate(()=>Object.entries(localStorage).filter(([name])=>name.startsWith('snow-phone-page-ack:')));
  assert.equal(markers.length,1);
  assert.deepEqual(Object.keys(JSON.parse(markers[0][1])).sort(),['digest','sequence']);
  assert.ok(!JSON.stringify(markers).includes('仅测试用途'));
  const next=await boot('/snow-phone');
  assert.equal(next.receipts.length,1);
  const result=await next.page.evaluate(async body=>{
    const receipt=await globalThis.SnowPhoneModelClient.pageTransaction(body);
    const {wallet,messages}=globalThis.testPage.state;
    return [receipt.sequence,wallet.ledger.filter(row=>row.kind==='transfer').length,
      messages.filter(row=>row.kind==='transfer').map(row=>row.transferNote)];
  },batch);
  assert.deepEqual(result,[head.sequence,1,['仅测试用途']]);
  assert.deepEqual(next.repo.watermark(),head);
  assert.equal(next.repo.apps.read().wallet.balance,895);
});

test('User cards keep active identity, avatars and shared history across SQLite reloads',async t=>{
  const {page,errors}=await (await setup(t))();
  await page.setViewportSize({width:360,height:720});
  const me=async()=>{
    await page.click('#dock [data-go=messages]');
    await page.click('#dock [data-go=me]');
  };
  const model=()=>page.evaluate(async()=>{
    const client=globalThis.SnowPhoneModelClient;
    let request;
    globalThis.SnowPhoneModelClient={...client,language:async(_,body)=>{request=body.input;return {text:'ok'};}};
    try{
      await globalThis.testPage.requestGlobalText('moment-reply',{},new globalThis.AbortController().signal,()=>{});
      return request;
    }finally{globalThis.SnowPhoneModelClient=client;}
  });
  assert.equal(await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    Object.assign(state.user,{persona:'original-only',nickname:'old alias',shareAvatar:false});
    state.posts.push({id:'earlier',text:'saved post',liked:true,comments:[{id:'earlier-comment',text:'reply'}]});
    return save();
  }),true);
  await me();
  assert.deepEqual(await page.locator('#view [data-go]').evaluateAll(rows=>rows.map(r=>r.dataset.go)),
    ['钱包','stickerManagement','chatBackground','identityCards']);
  const editor=page.locator('dialog.identity-editor[open]');
  const image=async color=>{
    const bytes=await page.evaluate(color=>{
      const c=globalThis.document.createElement('canvas'),ctx=c.getContext('2d');
      c.width=c.height=8;ctx.fillStyle=color;ctx.fillRect(0,0,8,8);
      return c.toDataURL().split(',')[1];
    },color);
    await editor.locator('input[type=file]').setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')});
  };
  const submit=async()=>{
    await editor.locator('[type=submit]').click();
    await editor.waitFor({state:'detached'});
  };
  const current=page.locator('[data-edit-card]').first();
  const switchCard=async name=>{
    await page.locator('[data-enable-card]').click();
    await page.waitForFunction(name=>globalThis.testPage.state.user.name===name,name);
  };
  await page.click('.profile-hero');
  await editor.locator('[name=name]').fill('First');
  await image('red');await submit();
  assert.equal((await model()).userAvatar,undefined);
  await page.click('[data-go=identityCards]');
  await page.click('[data-new-card]');
  const persona='  new-only\n第二行  ';
  await editor.locator('[name=name]').fill('Second');
  await editor.locator('[name=persona]').fill('长'.repeat(4001));
  assert.match(await editor.locator('[data-count]').textContent(),/4001.*4000/);
  await editor.locator('[name=persona]').fill(persona);
  await image('blue');await submit();
  assert.match(await current.textContent(),/First/);
  const original=await model();
  assert.equal(original.persona.userPersona,'original-only');
  assert.doesNotMatch(JSON.stringify(original),/new-only/);
  await reloadReady(page);
  await me();await page.click('[data-go=identityCards]');
  await switchCard('Second');
  assert.equal((await model()).userAvatar,undefined);
  await current.click();
  await editor.locator('[name=shareAvatar]').check();
  await submit();
  await reloadReady(page);
  const active=await model();
  assert.equal(active.persona.userName,'Second');
  assert.equal(active.persona.userPersona,persona);
  assert.doesNotMatch(JSON.stringify(active),/original-only|old alias/);
  assert.ok(active.userAvatar);
  await me();
  await page.click('#dock [data-go=feed]');
  const post=page.locator('[data-moment-id=earlier]');
  assert.equal(await post.locator('.moment-name').textContent(),'Second');
  assert.match(await post.locator('.moment-likes').textContent(),/Second/);
  assert.match(await post.locator('.moment-thread').textContent(),/Second.*reply/);
  await page.click('#dock [data-go=me]');
  await page.click('[data-go=identityCards]');
  await switchCard('First');
  await reloadReady(page);
  const back=await model();
  assert.equal(back.persona.userPersona,'original-only');
  assert.ok(back.userAvatar&&back.userAvatar!==active.userAvatar);
  assert.deepEqual(errors,[]);
});

test('Character identity, behavior and chat prompt persist independently of image prompt',async t=>{
  const {page}=await (await setup(t))();
  const edit=()=>page.evaluate(()=>globalThis.testPage.go('editRole','a'));
  await edit();
  await page.click('[data-role-step="1"]');
  const fields={identity:'画师',personality:'安静',behavior:'先问候，再回答',chatPrompt:'保留我的原话'};
  for(const [key,value] of Object.entries(fields))await page.fill('#roleForm [name='+key+']',value);
  await page.click('[data-role-step="2"]');
  await page.fill('#roleForm [name=prompt]','Ink');
  await page.click('button[form=roleForm]');
  await page.waitForFunction(()=>globalThis.document.querySelector('#error')?.textContent);
  await page.reload();
  await page.waitForFunction(()=>globalThis.testPage?.state.roles.some(r=>r.id==='a'));
  await edit();
  for(const [key,value] of Object.entries({...fields,prompt:'Ink'}))assert.equal(await page.inputValue('#roleForm [name='+key+']'),value);
});

test('PRIVATE appearance and a character JPEG survive a reload',async t=>{
  const {page}=await (await setup(t))();
  await page.evaluate(()=>globalThis.testPage.go('editRole','a'));
  const image=await page.evaluate(()=>globalThis.document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
  await page.locator('#roleForm [name=avatar]').setInputFiles({name:'sample.jpg',mimeType:'image/jpeg',buffer:Buffer.from(image,'base64')});
  await page.locator('#roleForm [name=name]').fill('新名字');
  await page.click('button[form=roleForm]');
  await page.waitForFunction(()=>globalThis.document.querySelector('#error')?.textContent);
  assert.match(await page.textContent('#error'),/已保存角色|saved/i);
  assert.equal(await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    Object.assign(state.settings,{font:11,systemFont:'qingke',accent:'#2255F1',transparency:0});
    return save();
  }),true);
  await reloadReady(page);
  assert.deepEqual(await page.evaluate(()=>{
    const {roles,settings:s}=globalThis.testPage.state;
    return [roles[0].name,!!roles[0].avatar,s.font,s.systemFont,s.accent,s.transparency];
  }),['新名字',true,11,'qingke','#2255F1',0]);
  assert.equal(await page.evaluate(()=>globalThis.document.documentElement.dataset.englishFont),'orbitron');
});

const roleImageLimit=3*1024*1024;
async function roleImages(t){
  const {page,errors}=await (await setup(t))();
  await page.evaluate(()=>globalThis.testPage.go('editRole','a'));
  const png=Buffer.from(await page.evaluate(()=>globalThis.document.createElement('canvas').toDataURL().split(',')[1]),'base64');
  const file=(name,size=png.length)=>({name,mimeType:'image/png',buffer:Buffer.concat([png],size)});
  const avatar=page.locator('#roleForm [name=avatar]'),refs=page.locator('#roleForm [name=references]');
  const save=async()=>{
    await page.click('button[form=roleForm]');
    await page.waitForFunction(()=>!globalThis.document.querySelector('#roleForm')?.dataset.busy);
    return page.textContent('#error');
  };
  t.after(()=>assert.deepEqual(errors,[]));
  return {page,avatar,refs,file,save};
}

test('Role images accept 3 MiB each, reject a byte over and reopen avatar and references',async t=>{
  const {page,avatar,refs,file,save}=await roleImages(t);
  await avatar.setInputFiles(file('portrait.png',roleImageLimit));
  await refs.setInputFiles([file('reference.png',roleImageLimit-1),file('small.png')]);
  assert.match(await save(),/已保存角色|saved/i);
  await refs.setInputFiles([file('too-large.png',roleImageLimit+1)]);
  assert.match(await save(),/3 (?:Mi?B|M)/);
  await reloadReady(page);
  // Keep the original requests in flight until the reference panel is open.
  const media=Promise.withResolvers();
  t.after(()=>media.resolve());
  await page.route('**/api/v1/business/media?*',async route=>{
    await media.promise;
    return route.fallback();
  });
  await page.evaluate(()=>globalThis.testPage.go('editRole','a'));
  assert.deepEqual(await page.evaluate(()=>{
    const r=globalThis.testPage.state.roles[0];
    return [!!r.avatar,r.references.length];
  }),[true,2]);
  await page.locator('#roleForm .profile-avatar-picker summary').click();
  await page.click('[data-role-step="2"]');
  media.resolve();
  // decode() also succeeds for the temporary 1px GIF. Wait for the actual media.
  await page.waitForFunction(()=>{
    const imgs=globalThis.document.querySelectorAll('#roleForm img');
    return imgs.length===3&&[...imgs].every(img=>img.complete&&img.currentSrc.startsWith('blob:'));
  });
  assert.deepEqual(await page.locator('#roleForm img').evaluateAll(async imgs=>Promise.all(imgs.map(async img=>{
    await img.decode();
    return img.naturalWidth;
  }))),[300,300,300]);
});

test('Role images remain readable if a mobile file handle expires between selection and save',async t=>{
  const {page,avatar,refs,file,save}=await roleImages(t);
  await page.evaluate(()=>{
    const proto=globalThis.FileReader.prototype,read=proto.readAsDataURL;
    proto.readAsDataURL=function(file){
      if(globalThis.handleExpired)return this.dispatchEvent(new Event('error'));
      return read.call(this,file);
    };
  });
  await avatar.setInputFiles(file('avatar.png'));
  await refs.setInputFiles([file('ref.png')]);
  await page.evaluate(()=>{globalThis.handleExpired=true;});
  assert.match(await save(),/已保存角色|saved/i);
  assert.match(await save(),/已保存角色|saved/i);
});

test('Role images report a failed file without replacing the draft and permit reselecting it',async t=>{
  const {page,avatar,refs,file,save}=await roleImages(t);
  await page.evaluate(()=>{
    const proto=globalThis.FileReader.prototype,read=proto.readAsDataURL;
    proto.readAsDataURL=function(file){
      if(file.name==='bad.png')return this.dispatchEvent(new Event('error'));
      if(file.name==='abort.png')return this.dispatchEvent(new Event('abort'));
      return read.call(this,file);
    };
  });
  await avatar.setInputFiles(file('portrait.png'));
  await refs.setInputFiles([file('one.png'),file('bad.png')]);
  assert.match(await save(),/参考图|reference/i);
  assert.equal(await page.evaluate(()=>globalThis.testPage.state.roles[0].avatar),undefined);
  await refs.setInputFiles(file('abort.png'));
  assert.match(await save(),/参考图|reference/i);
  await refs.setInputFiles(file('ready.png'));
  assert.match(await save(),/已保存角色|saved/i);
});

test('New role saves a small camera JPEG after filling a previously missing name',async t=>{
  const {page,avatar,save}=await roleImages(t);
  await page.evaluate(()=>globalThis.testPage.go('newRole'));
  const jpg=await page.evaluate(()=>globalThis.document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
  await avatar.setInputFiles({name:'camera.jpg',mimeType:'image/jpeg',buffer:Buffer.concat([Buffer.from(jpg,'base64')],23799)});
  assert.match(await save(),/输入角色名字|enter.*name/i);
  await page.fill('#roleForm [name=name]','Sample');
  const afterTyping=await page.textContent('#error');
  assert.match(await save(),/已保存角色|saved/i);
  await reloadReady(page);
  assert.equal(await page.evaluate(()=>globalThis.testPage.state.roles.some(r=>r.name==='Sample'&&!!r.avatar)),true);
  assert.equal(afterTyping,'');
});

test('New role accepts supported image bytes from a mislabeled mobile JPG without changing the image',async t=>{
  const {page,avatar,refs,file,save}=await roleImages(t);
  await page.evaluate(()=>globalThis.testPage.go('newRole'));
  await page.fill('#roleForm [name=name]','Sample');
  const image={...file('mobile.jpg'),mimeType:'image/jpeg'};
  await avatar.setInputFiles(image);
  await refs.setInputFiles([file('ref.png'),image]);
  assert.match(await save(),/已保存角色|saved/i);
  await reloadReady(page);
  await page.evaluate(()=>{
    const {state,go}=globalThis.testPage;
    go('editRole',state.roles.find(r=>r.name==='Sample').id);
  });
  const urls=await page.locator('#roleForm img').evaluateAll(imgs=>imgs.map(img=>img.src));
  assert.equal(urls.length,3);
  for(const url of urls){
    const result=await page.request.get(url);
    assert.equal(result.headers()['content-type'].split(';')[0],'image/png');
    assert.deepEqual(await result.body(),image.buffer);
  }
});

test('Role selection rejects unreadable bytes before submission and leaves the previous avatar alone',async t=>{
  const {page,avatar,refs,file,save}=await roleImages(t);
  let writes=0;
  page.on('request',req=>{if(req.url().endsWith('/business/page')&&req.method()==='PUT')writes++;});
  await avatar.setInputFiles(file('good.png'));
  await refs.setInputFiles([file('first.png'),{name:'unreadable.jpg',mimeType:'image/jpeg',buffer:Buffer.from('fake photo')}]);
  assert.match(await save(),/参考图 2|Reference image 2/i);
  assert.equal(writes,0);
  assert.equal(await page.evaluate(()=>globalThis.testPage.state.roles[0].avatar),undefined);
  await page.locator('[data-role-panel="2"] [data-clear-selection]').click();
  assert.match(await save(),/已保存角色|saved/i);
  assert.equal(writes,1);
});

for(const status of [400,413])test('Role submission rejected with '+status+' can be retried without a phantom role or stale photo',async t=>{
  const {page,avatar,file,save}=await roleImages(t);
  await page.evaluate(()=>globalThis.testPage.go('newRole'));
  await page.fill('#roleForm [name=name]','New sample');
  await avatar.setInputFiles(file('one.png'));
  let blocked=true;
  await page.route('**/business/page',route=>{
    if(!blocked||route.request().method()!=='PUT')return route.continue();
    blocked=false;
    return route.fulfill({status,json:{error:{code:status===400?'business_media_type_invalid':'invalid_local_request'}}});
  });
  const message=await save();
  assert.deepEqual(await page.evaluate(()=>globalThis.testPage.state.roles.map(r=>r.id)),['a']);
  assert.match(message,status===400?/格式|format/i:/过大|too large/i);
  assert.equal(await page.inputValue('#roleForm [name=name]'),'New sample');
  await page.locator('#roleForm .profile-avatar-picker summary').click();
  await page.locator('#roleForm [data-clear-selection]').click();
  assert.match(await save(),/已保存角色|saved/i);
  await reloadReady(page);
  assert.deepEqual(await page.evaluate(()=>globalThis.testPage.state.roles.map(r=>[r.name,Boolean(r.avatar)])),[['甲',false],['New sample',false]]);
});

async function pauseRoleWrite(page,reject=false){
  const gate=Promise.withResolvers();
  let first=true;
  await page.route('**/business/page',async route=>{
    if(!first||route.request().method()!=='PUT')return route.fallback();
    first=false;
    await gate.promise;
    return reject?route.fulfill({status:413,json:{error:{code:'invalid_local_request'}}}):route.fallback();
  });
  const started=page.waitForRequest(req=>req.method()==='PUT'&&req.url().endsWith('/business/page'));
  return {started,release:gate.resolve};
}

for(const mode of ['create','edit','reject'])test('Role '+mode+' overlaps a message save without losing either committed change',async t=>{
  const {page,avatar,file,save}=await roleImages(t);
  if(mode!=='edit')await page.evaluate(()=>globalThis.testPage.go('newRole'));
  await page.fill('#roleForm [name=name]','Updated role');
  await avatar.setInputFiles(file('portrait.png'));
  const hold=await pauseRoleWrite(page,mode==='reject');
  const submission=save();
  try{
    await hold.started;
    // Start the second save synchronously while the first write is still awaiting its response.
    await page.evaluate(()=>{
      const {state,save}=globalThis.testPage;
      state.messages.push({id:'during-role',role:'a',author:'user',text:'Concurrent message',createdAt:1});
      globalThis.testPage.messageSave=save();
    });
  }finally{hold.release();}
  const [notice,saved]=await Promise.all([submission,page.evaluate(()=>globalThis.testPage.messageSave)]);
  assert.match(notice,mode==='reject'?/过大|too large/i:/已保存角色|saved/i);
  assert.equal(saved,true);
  const snapshot=()=>page.evaluate(()=>{
    const {roles,messages}=globalThis.testPage.state;
    return [roles.map(r=>[r.id,r.name,!!r.avatar]),messages.map(m=>[m.id,m.role,m.text])];
  });
  const current=await snapshot();
  const expected=[['甲',false]];
  if(mode==='create')expected.push(['Updated role',true]);
  if(mode==='edit')expected[0]=['Updated role',true];
  assert.deepEqual(current[0].map(([,name,image])=>[name,image]),expected);
  assert.equal(current[0][0][0],'a');
  assert.deepEqual(current[1],[['during-role','a','Concurrent message']]);
  await reloadReady(page);
  assert.deepEqual(await snapshot(),current);
});

test('Role edit started during a permission revocation cannot restore the old grant',async t=>{
  const {page}=await roleImages(t);
  assert.equal(await page.evaluate(()=>{
    const {state,save}=globalThis.testPage;
    state.roles[0].permissions={10:true};
    return save();
  }),true);
  await page.evaluate(()=>globalThis.testPage.go('profile','a'));
  const permission=page.locator('[data-feature-id="listening.read"]');
  await page.locator('details').filter({has:permission}).locator('summary').click();
  assert.equal(await permission.isChecked(),true);
  const hold=await pauseRoleWrite(page);
  try{
    await permission.click();
    await hold.started;
    await page.evaluate(()=>globalThis.testPage.go('editRole','a'));
    await page.fill('#roleForm [name=name]','Edited during revocation');
    await page.click('button[form=roleForm]');
  }finally{hold.release();}
  await page.waitForFunction(()=>!globalThis.testPage.saving&&!globalThis.document.querySelector('#roleForm')?.dataset.busy);
  assert.match(await page.textContent('#error'),/已保存角色|saved/i);
  const roles=()=>page.evaluate(()=>globalThis.testPage.state.roles.map(r=>[r.id,r.name,r.permissions?.[10]===true]));
  const expected=[['a','Edited during revocation',false]];
  assert.deepEqual(await roles(),expected);
  await reloadReady(page);
  assert.deepEqual(await roles(),expected);
});

test('Chat attachment button has one non-translatable plus icon and still toggles extras',async t=>{
  const {page}=await (await setup(t))();
  await page.setViewportSize({width:390,height:845});
  await page.evaluate(()=>globalThis.testPage.go('chat','a'));
  const plus=page.locator('#chatForm [data-action=extras]');
  assert.equal(await plus.count(),1);
  assert.equal(await plus.textContent(),'');
  assert.equal(await plus.locator('svg[aria-hidden=true]').count(),1);
  assert.equal(await plus.evaluate(el=>el.translate),false);
  await plus.click();
  assert.equal(await page.locator('#extras').isVisible(),true);
  await plus.click();
  assert.equal(await page.locator('#extras').isVisible(),false);
});

test('PRIVATE font controls start at 13 and allow 10 through 16',async t=>{
  const {page}=await (await setup(t))();
  await page.evaluate(()=>globalThis.testPage.go('font'));
  const slider=page.locator('[name=fontSize]');
  assert.deepEqual(await slider.evaluate(el=>[el.min,el.value,el.max]),['10','13','16']);
  for(const size of [10,16,13]){
    const done=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
    await page.click('[data-font-preset="'+size+'"]');
    assert.equal((await done).status(),200);
    await page.waitForFunction(()=>globalThis.testPage.saving===0);
    await reloadReady(page);
    assert.equal(await page.locator('.phone').evaluate(el=>globalThis.getComputedStyle(el).fontSize),size+'px');
    await page.evaluate(()=>globalThis.testPage.go('font'));
  }
});

test('PRIVATE save conflicts are not reported as browser storage failures',async t=>{
  const {page}=await (await setup(t))();
  let message='';
  await onPhoneDialog(page,dialog=>{message=dialog.message();});
  await page.route('**/business/page',route=>route.request().method()==='PUT'?
    route.fulfill({status:409,json:{error:{code:'business_revision_conflict'}}}):route.continue());
  assert.equal(await page.evaluate(()=>{
    const {state,save}=globalThis.testPage;
    state.settings.font=14;
    return save();
  }),false);
  assert.match(message,/版本|另一|其他标签页/);
  assert.doesNotMatch(message,/浏览器存储不可用/);
});

test('PRIVATE restores Manrope and keeps Chinese and English typefaces independent after reloading',async t=>{
  const {page}=await (await setup(t))();
  const go=()=>page.evaluate(()=>globalThis.testPage.go('fontFamily'));
  const chosen=()=>page.evaluate(()=>{
    const {systemFont,englishFont}=globalThis.document.documentElement.dataset;
    return [systemFont,englishFont];
  });
  const saveChoice=async selector=>{
    await page.click(selector);
    await page.waitForFunction(()=>globalThis.testPage.saving===0);
    await reloadReady(page);
  };
  await go();
  assert.equal(await page.locator('[data-english-font-choice="manrope"]').count(),1);
  assert.deepEqual(await chosen(),['xihei','roboto']);
  await saveChoice('[data-english-font-choice="manrope"]');
  assert.deepEqual(await chosen(),['xihei','manrope']);
  assert.deepEqual(await page.evaluate(async()=>{
    const family=globalThis.getComputedStyle(globalThis.document.querySelector('.phone')).fontFamily;
    const faces=await globalThis.document.fonts.load('13px '+family,'Meet 08:30!');
    return faces.map(face=>face.family.replaceAll('"',''));
  }),['Manrope']);
  await go();
  await saveChoice('[data-system-font-choice="sans"]');
  assert.deepEqual(await chosen(),['sans','manrope']);
  await go();
  await saveChoice('[data-english-font-choice="orbitron"]');
  assert.deepEqual(await chosen(),['sans','orbitron']);
});

test('PRIVATE system typefaces load locally, retain selection and leave X posts unchanged',async t=>{
  const {page}=await (await setup(t))();
  await page.setViewportSize({width:375,height:812});
  const go=target=>page.evaluate(target=>globalThis.testPage.go(target),target);
  const saved=()=>page.waitForFunction(()=>globalThis.testPage.saving===0);
  const sample=()=>page.evaluate(()=>{
    const doc=globalThis.document;
    const block=doc.createElement('div');
    block.className='forum-screen';
    block.innerHTML='<article class="forum-post"><button class="forum-post-text">测试 X</button></article><article class="forum-post forum-thread-post"><button class="forum-post-text">测试</button></article>';
    doc.querySelector('.phone').append(block);
    const result=[...block.querySelectorAll('button')].map(el=>{
      const style=globalThis.getComputedStyle(el);
      return [style.fontFamily,style.fontSize,style.color];
    });
    block.remove();
    return result;
  });
  const baseline=await sample();
  const key=()=>page.evaluate(()=>globalThis.document.documentElement.dataset.systemFont);
  assert.equal(await key(),'xihei');
  await go('fontFamily');
  assert.equal(await page.locator('[data-system-font-choice]').count(),4);
  assert.equal(await page.locator('[data-english-font-choice]').count(),4);
  assert.deepEqual(await page.evaluate(()=>['xihei','qingke','smiley','manrope','unknown'].map(systemFont=>
    globalThis.phoneEnglishFont({systemFont}))),['roboto','orbitron','robotomono','manrope','roboto']);
  for(const [id,en,zh] of [['qingke','Orbitron','ZCOOL QingKe HuangYou'],['smiley','Roboto Mono','Smiley Sans'],['xihei','Roboto','LXGW Neo XiHei']]){
    await page.click('[data-system-font-choice="'+id+'"]');
    await saved();
    await page.click('[data-english-font-choice="'+en.toLowerCase().replace(' ','')+'"]');
    await saved();
    await reloadReady(page);
    assert.equal(await key(),id);
    assert.deepEqual(await page.evaluate(async()=>{
      const doc=globalThis.document;
      const family=globalThis.getComputedStyle(doc.querySelector('.phone')).fontFamily;
      const fonts=await doc.fonts.load('13px '+family,'中文 ABC 123');
      return fonts.map(f=>f.family.replaceAll('"','')).sort();
    }),[en,zh].sort());
    await go('font');
    await page.click('[data-font-preset="'+(id==='qingke'?10:16)+'"]');
    await saved();
    assert.deepEqual(await sample(),baseline);
    await go('fontFamily');
  }
  await go('accent');
  const colors=()=>page.evaluate(()=>{
    const doc=globalThis.document;
    return ['link','primary'].map(cls=>{
      const el=doc.createElement('button');el.className=cls;doc.querySelector('.phone').append(el);
      const value=globalThis.getComputedStyle(el).color;el.remove();return value;
    });
  });
  const before=await colors();
  await page.fill('[name=interfaceColor]','#ffdd33');await saved();
  assert.deepEqual(await colors(),before);
  assert.deepEqual(await sample(),baseline);
});
