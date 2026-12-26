import {routeGateway} from './gateway-route.mjs';
import {pluginChecks} from './plugin-ui.mjs';
import {pushFixture,notificationChecks} from './notification-ui.mjs';
import {settingsHubChecks} from './settings-hub.mjs';
import {chromium} from 'playwright';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {accountGateway} from '../dist/core/account-gateway.js';
import {AccountLifeClock} from '../dist/core/daily-input.js';
import {randomUUID} from 'node:crypto';
import {request,Agent} from 'node:http';

test('mobile signup, refresh, settings, device logout and email reset',async t=>{
  const root=mkdtempSync(join(tmpdir(),'sp-ui-')),origin='https://phone.example';
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const codes={};
  const fixture=pushFixture();
  const gateway=await accountGateway({root,pushTransport:fixture.pushTransport,deliver:async(_,purpose,value)=>{codes[purpose]=value},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:r=>r.headers.host==='phone.example'}});
  await gateway.listen({path:socketPath});

  const browser=await chromium.launch();
  let disposeRoute;
  t.after(async()=>{await disposeRoute?.();await browser.close();pool.destroy();await gateway.close();rmSync(root,{recursive:true,force:true})});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN'});
  const pool=new Agent({keepAlive:true,maxSockets:3});
  const errors=[];
  disposeRoute=await routeGateway(context,async route=>{
    const requestInfo=route.request(),url=new URL(requestInfo.url());
    if(url.origin!==origin)return route.abort();
    const headers=await requestInfo.allHeaders();
    // Playwright interception runs before Chromium appends Fetch Metadata.
    // Model the same-origin settings fetch only on the synthetic transport.
    if(url.pathname==='/api/v1/b2/settings-session'&&headers.origin===origin&&requestInfo.resourceType()==='fetch'){
      headers['sec-fetch-mode']='same-origin';
      headers['sec-fetch-site']='same-origin';
      headers['sec-fetch-dest']='empty';
    }
    delete headers['accept-encoding'];
    const result=await new Promise((resolve,reject)=>{
      const req=request({method:requestInfo.method(),socketPath,path:url.pathname+url.search,agent:pool,
        headers:{...headers,host:url.host}},res=>{
        const parts=[];res.on('data',p=>parts.push(p));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);req.end(requestInfo.postDataBuffer());
    });
    if(result.status>=400&&result.status!==401)errors.push([url.pathname,result.status]);
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(requestInfo.isNavigationRequest())result.body=Buffer.from(result.body.toString().replace('async function save(avatarUpdate){',
      'globalThis.testPage={state,save,media:legacyStore.media,voiceBlob,saveMessageVoice,toggleCoupleMessage,refreshCharacterDaily,refreshPlannedDesktopNote,chat:id=>go("chat",id),mockDaily:fn=>{requestGlobalText=fn}};async function save(avatarUpdate){'));
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message.slice(0,90)));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const field=(name,value)=>page.locator('input[name='+name+']').fill(value);
  const form=()=>page.locator('button[type=submit]').click();
  const username='synthetic',password='短';
  try{
    await page.goto(origin);
    assert.equal(await page.locator('input[name=password]').evaluate(el=>globalThis.getComputedStyle(el,'::placeholder').fontSize),'12px');
    assert.deepEqual(await page.locator('input[name=password]').evaluate(el=>[el.minLength,el.maxLength,el.required]),[-1,-1,true]);
    for(const link of ['注册账号','忘记密码']){
      await click(link);
      assert.ok(await page.locator('header button[aria-label="返回登录"] svg').isVisible());
      assert.equal(await page.locator('header button[aria-label="返回登录"] svg').evaluate(el=>el.clientWidth),16);
      await click('返回登录');
      assert.equal(await page.locator('h1').textContent(),'登录');
    }
    await click('注册账号');
    await field('username',username);
    await field('email','sample@example.org');
    await click('获取验证码');
    await page.locator('output').getByText(/10 分钟/).waitFor();
    assert.ok(await page.locator('section + output').isVisible());
    await field('code',codes.register);await field('password',password);await form();
    await page.getByText('操作成功，请登录。').waitFor();
    // Seed only this new context, before the first authenticated navigation.
    await page.evaluate(()=>{
      localStorage.setItem('snow-phone-owntracks-password','synthetic-sentinel');
      localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify({note:'synthetic legacy data'}));
    });
    const snapshot=async()=>(await context.storageState({indexedDB:true})).origins;
    const initial=await snapshot();
    const watch=t.mock.method(AccountLifeClock.prototype,'watch');
    const writes=[];
    const track=req=>{
      if(req.method()==='PUT'&&new URL(req.url()).pathname==='/api/v1/business/page')writes.push('page');
    };
    page.on('request',track);
    await page.addInitScript(()=>{
      const mutations=globalThis.openingWrites=[];
      for(const [type,methods] of [[globalThis.Storage,['setItem','removeItem','clear']],
        [globalThis.IDBFactory,['deleteDatabase']],[globalThis.IDBObjectStore,['add','put','delete','clear']]]){
        for(const method of methods){
          const original=type.prototype[method];
          type.prototype[method]=function(...args){
            mutations.push(type.name+'.'+method);
            return original.apply(this,args);
          };
        }
      }
    });
    await field('username',username);await field('password',password);await form();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await page.waitForLoadState('networkidle');
    await t.test('first signed-in view, read-only browsing and reload preserve storage and skip business writes',async()=>{
      for(let pass=0;pass<2;pass++){
        if(pass)await page.reload();
        await page.waitForFunction(()=>!!globalThis.testPage);
        assert.ok(await page.evaluate(()=>Number.isSafeInteger(globalThis.snowAccount.openedAt)));
        const zone=await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone);
        assert.ok(watch.mock.calls.some(call=>call.arguments[0]===zone&&call.result?.period.slot));
        await page.locator('#dock [data-go=messages]').tap();
        await page.locator('#dock [data-go=me]').tap();
        await page.locator('[data-go="钱包"]').tap();
        await page.locator('.wallet-balance').waitFor();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(await page.evaluate(()=>globalThis.openingWrites),[]);
        assert.deepEqual(await snapshot(),initial);
        assert.deepEqual(writes,[]);
      }
    });
    page.off('request',track);
    await page.reload();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await page.waitForFunction(()=>!!globalThis.testPage);
    const other=await context.newPage();
    await other.goto(origin);
    await other.waitForFunction(()=>!!globalThis.testPage);
    const edit=(tab,changes)=>tab.evaluate(async patch=>{
      Object.assign(globalThis.testPage.state.settings,patch);
      return globalThis.testPage.save();
    },changes);
    const chatWallpaper=await page.evaluate(()=>globalThis.document.createElement('canvas').toDataURL('image/png'));
    assert.equal(await edit(page,{font:11,systemFont:'smiley',chatWallpaper}),true);
    // This tab still holds the original Chinese face. Changing only English must not replace it.
    assert.equal(await edit(other,{englishFont:'manrope'}),true);
    const desktop={
      appOrder:['habit-meals','habit-water','habit-steps',null,'感知'],desktopLayoutVersion:5,desktopPageCount:3,
      cards:['board','ourDays','recent'],appIconStyles:{'感知':{shape:'circle',tone:'light'}}
    };
    const appearance={desktopCardHeights:{board:196,ourDays:145},fontColor:'#225566'};
    const verifyDesktop=async()=>{
      await page.waitForFunction(()=>!!globalThis.testPage);
      assert.deepEqual(await page.evaluate(()=>{
        const {appOrder,desktopLayoutVersion,desktopPageCount,cards,appIconStyles,settings}=globalThis.testPage.state;
        return {appOrder,desktopLayoutVersion,desktopPageCount,cards,appIconStyles,
          desktopCardHeights:settings.desktopCardHeights,fontColor:settings.fontColor};
      }),{...desktop,...appearance});
      assert.deepEqual(await page.locator('.desktop-cards [data-card]').evaluateAll(rows=>rows.map(el=>el.dataset.card)),desktop.cards);
      assert.deepEqual(await page.evaluate(()=>{
        const {systemFont,englishFont}=globalThis.document.documentElement.dataset;
        return [systemFont,englishFont];
      }),['smiley','manrope']);
    };
    assert.equal(await edit(page,appearance),true);
    // A layout-only edit must reach SQLite even when no setting or profile changed.
    assert.equal(await page.evaluate(layout=>{
      Object.assign(globalThis.testPage.state,layout);
      return globalThis.testPage.save();
    },desktop),true);
    assert.equal(await edit(other,{font:15}),true);
    await t.test('a stale profile dialog keeps its draft without overwriting the newly active card',async()=>{
      for(const tab of [page,other]){
        await tab.click('#dock [data-go=messages]');
        await tab.click('#dock [data-go=me]');
      }
      await other.click('.profile-hero');
      await other.fill('.identity-editor [name=name]','Unsaved other tab');
      await page.click('[data-go=identityCards]');
      await page.click('[data-new-card]');
      await page.fill('.identity-editor [name=name]','Active');
      await page.fill('.identity-editor [name=persona]','Shared identity');
      await page.click('.identity-editor [type=submit]');
      await page.click('[data-enable-card]');
      await page.waitForFunction(()=>globalThis.testPage.state.user?.name==='Active');
      await other.waitForFunction(()=>globalThis.testPage.state.user?.name==='Active');
      assert.equal(await other.locator('.profile-hero strong').textContent(),'Active');
      assert.equal(await edit(other,{font:15}),true);
      assert.equal(await other.evaluate(()=>globalThis.testPage.state.user?.persona),'Shared identity');
      await other.click('.identity-editor [type=submit]');
      await other.locator('.identity-error:not(:empty)').waitFor();
      assert.equal(await other.inputValue('.identity-editor [name=name]'),'Unsaved other tab');
    });
    await other.close();
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    assert.equal(await page.evaluate(()=>globalThis.testPage.state.user.name),'Active');
    assert.deepEqual(await page.evaluate(()=>[globalThis.testPage.state.settings.font,globalThis.testPage.state.settings.systemFont]),[15,'smiley']);
    assert.ok(await page.evaluate(image=>globalThis.testPage.state.settings.chatWallpaper===image,chatWallpaper),'saved wallpaper survived');
    await verifyDesktop();
    const habits=page.locator('.desktop-application-space [data-habit]');
    assert.equal(await habits.count(),3);
    assert.ok(await habits.evaluateAll(rows=>rows.every(b=>b.getAttribute('aria-label')&&
      b.textContent===b.querySelector('.habit-ring strong').textContent&&b.children.length===1)));
    await page.getByText(/^(设置|Settings)$/).first().click();
    await t.test('account drawer, device Keys and the last 30 requests',()=>settingsHubChecks(page,username));
    const logout=page.locator('.sp-drawer[open] footer').getByRole('button',{name:/^(退出当前账号|Sign out of this account)$/});
    assert.match(await logout.getAttribute('aria-description'),/仅退出当前设备|on this device only/i);
    await logout.click();
    await click('忘记密码');
    await field('email','sample@example.org');await click('获取验证码');
    await page.locator('output').getByText(/10 分钟/).waitFor();
    assert.ok(await page.locator('section + output').isVisible());
    await field('code',codes.reset);await field('password','x'.repeat(300));await form();
    await page.getByText('操作成功，请登录。').waitFor();
    await field('username',username);await field('password','x'.repeat(300));await form();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await verifyDesktop();
    // Drive the real account bridge and SQLite writes with a local text stub.
    const id=await page.evaluate(async()=>{
      const {state,save,mockDaily,refreshCharacterDaily}=globalThis.testPage;
      const id=globalThis.crypto.randomUUID(),now=new Date(),previous=new Date(now);
      if(now.getHours()<20)previous.setDate(previous.getDate()-1);
      state.roles.push({id,name:'Daily',permissions:{11:true,12:true}});
      // This account has no server model. A pending desktop note would fetch its empty
      // settings and invalidate the diary-only device fixture during a timer tick.
      state.desktopNotes=[{roleId:id,author:'Daily',text:'Synthetic desktop note',createdAt:now.getTime()}];
      state.messages.push({id:globalThis.crypto.randomUUID(),role:id,author:'user',text:'Today',createdAt:previous.getTime()});
      if(!await save())throw Error('seed failed');
      const owner=globalThis.document.querySelector('meta[name=snow-account]').content;
      const key='snow.device.v1.'+owner+'.text';
      globalThis.localStorage.setItem(key,JSON.stringify({active:['mock'],mock:{}}));
      mockDaily(async scene=>scene==='character-diary'?'Synthetic diary':
        ['00','05','08','11','14','17','20','23'].map(h=>h+':00 walk').join(String.fromCharCode(10)));
      await refreshCharacterDaily(now);
      globalThis.localStorage.removeItem(key);
      return id;
    });
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    const daily=await page.evaluate(id=>globalThis.testPage.state.roles.find(r=>r.id===id).chatDaily,id);
    assert.equal(daily.diaries.length,1);
    assert.equal(daily.diaries[0].text,'Synthetic diary');
    assert.match(daily.schedule.text,/23:00 walk/);
    // A manual backfill is independent of the automatic seven-day window.
    const [earlier,missing]=await page.evaluate(async id=>{
      const {state,save,mockDaily,chat}=globalThis.testPage;
      const owner=globalThis.document.querySelector('meta[name=snow-account]').content;
      const config={id:globalThis.crypto.randomUUID(),base:'https://model.example.test/v1/',protocol:'openai-compatible',key:'synthetic-only'};
      globalThis.localStorage.setItem('snow.device.v1.'+owner+'.text',JSON.stringify({active:[config.id],[config.id]:config}));
      const date=n=>{const d=new Date();d.setDate(d.getDate()-n);return d};
      const day=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
      const old=date(40);
      state.messages.unshift({id:globalThis.crypto.randomUUID(),role:id,author:'user',text:'A long time ago',createdAt:old.getTime()});
      if(!await save())throw Error('save old turn');
      globalThis.dailyCalls=[];
      mockDaily(async(scene,input)=>{
        globalThis.dailyCalls.push([scene,input.app.day,...input.history.map(x=>x.text)]);
        return 'Earlier diary <script>synthetic</script>';
      });
      chat(id);
      return [day(old),day(date(41))];
    },id);
    // The desktop timer can run between seeding a synthetic device key and writing the diary.
    assert.ok(await page.evaluate(async()=>{
      await globalThis.testPage.refreshPlannedDesktopNote(Date.now());
      const owner=globalThis.document.querySelector('meta[name=snow-account]').content;
      const vault=JSON.parse(globalThis.localStorage.getItem('snow.device.v1.'+owner+'.text'));
      return vault.active?.some(key=>vault[key]?.key==='synthetic-only');
    }),'the diary fixture must keep its synthetic text model across a desktop tick');
    const latest=daily.diaries[0].day;
    const open=page.locator('#chatInsights [data-open-character-diary]');
    const dialog=page.locator('dialog.character-diary');
    const selected=dialog.locator('[data-diary-date]');
    await page.locator('[data-menu=chatInsights]').click();
    await open.click();
    assert.equal(await selected.inputValue(),latest);
    await dialog.locator('[data-diary-missing]').click();
    assert.equal(await selected.inputValue(),earlier);
    assert.deepEqual(await page.evaluate(()=>globalThis.dailyCalls),[]);
    await dialog.locator('[data-diary-next]').click();
    assert.equal(await selected.inputValue(),latest);
    await selected.fill(missing);
    await dialog.getByText(/没有可用于补写的对话|No eligible conversation/).waitFor();
    assert.equal(await dialog.locator('[data-diary-write]:enabled').count(),0);
    await selected.fill(earlier);
    await dialog.locator('[data-diary-write]').click();
    await dialog.getByText('Earlier diary <script>synthetic</script>').waitFor();
    assert.equal(await dialog.locator('script,[data-diary-write]').count(),0);
    await dialog.locator('[data-diary-next]').click();
    assert.equal(await selected.inputValue(),latest);
    assert.ok(await dialog.locator('[data-diary-next]').isDisabled());
    await dialog.locator('[data-diary-previous]').click();
    assert.equal(await selected.inputValue(),earlier);
    await dialog.locator('[data-diary-close]').click();
    await page.locator('[data-menu=chatInsights]').click();
    assert.equal(await open.getAttribute('data-open-character-diary'),latest);
    await open.click();
    assert.equal(await selected.inputValue(),latest);
    const cdp=await context.newCDPSession(page);
    async function swipe(dx,dy=0){
      const box=await dialog.locator('[data-diary-page]').boundingBox();
      const x=Math.round(box.x+box.width/2-dx/2),y=Math.round(box.y+box.height/2-dy/2);
      const send=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
      await send('touchStart',x,y);
      for(let n=1;n<=5;n++)await send('touchMove',x+n*dx/5,y+n*dy/5);
      await send('touchEnd');
    }
    await swipe(10,60);
    assert.equal(await selected.inputValue(),latest);
    await swipe(125);
    assert.equal(await selected.inputValue(),earlier);
    await swipe(-125);
    assert.equal(await selected.inputValue(),latest);
    await page.keyboard.press('ArrowLeft');
    assert.equal(await selected.inputValue(),earlier);
    assert.deepEqual(await page.evaluate(()=>globalThis.dailyCalls),[['character-diary',earlier,'A long time ago']]);
    await dialog.locator('[data-diary-close]').click();
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    await page.evaluate(id=>globalThis.testPage.chat(id),id);
    const notices=page.locator('#thread [data-open-character-diary]');
    assert.deepEqual(await notices.evaluateAll(nodes=>nodes.map(n=>n.dataset.openCharacterDiary)),[earlier,latest]);
    await notices.first().click();
    assert.equal(await selected.inputValue(),earlier);
    assert.match(await dialog.innerText(),/Earlier diary/);
    await dialog.locator('[data-diary-close]').click();
    // Stale tabs must not claim for an ungranted or missing role.
    assert.equal(await page.evaluate(async()=>{
      const now=new Date();now.setHours(0,0,0,0);
      const day=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
      const response=await globalThis.fetch('/api/accounts/claim',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({role:'missing',kind:'schedule',time:now.getTime(),day})});
      return (await response.json()).claimed;
    }),false);
    await t.test('full archive, character history, cross-account replacement and reset',async transferTests=>{
      const openData=async()=>{
        await page.getByText(/^(设置|Settings)$/).first().click();
        await page.locator('[data-settings-menu]').click();
        await page.locator('[data-hub-page=data]').click();
        await page.locator('[data-transfer=export]').waitFor();
      };
      const confirm=async owner=>{
        const dialog=page.locator('.sp-dialog[open]');
        await dialog.getByText(owner,{exact:true}).waitFor();
        await Promise.all([page.waitForEvent('domcontentloaded'),dialog.locator('[data-confirm-transfer]').click()]);
        await page.waitForFunction(()=>!!globalThis.testPage);
      };
      await page.reload();
      await page.waitForFunction(()=>!!globalThis.testPage);
      const source=await page.locator('meta[name=snow-account]').getAttribute('content');
      const peer=await page.evaluate(async()=>{
        const {state,save}=globalThis.testPage;
        const id=globalThis.crypto.randomUUID();
        state.roles.push({id,name:'Peer',permissions:{}});
        state.messages.push({id:globalThis.crypto.randomUUID(),role:id,author:'user',text:'Peer history',createdAt:Date.now()});
        if(!await save())throw Error('peer save failed');
        return id;
      });
      const mediaGets=[];
      page.on('request',req=>{if(new URL(req.url()).pathname==='/api/v1/business/media')mediaGets.push(req.url());});
      const checkMedia=async()=>{
        assert.deepEqual(await page.evaluate(async id=>{
          const {state,voiceBlob,media}=globalThis.testPage;
          const message=state.messages.find(m=>m.id==='media-example');
          const original=await voiceBlob(message);
          const favorite=state.couples[id].keepsakes['media-example'];
          const snapshot=await voiceBlob({kind:'voiceMessage',recording:favorite.audio});
          const image=await globalThis.createImageBitmap(await media.blob(favorite.photo));
          return [original.type,original.size,snapshot.type,snapshot.size,image.width,image.height];
        },peer),['audio/wav',20,'audio/wav',20,300,150]);
      };
      await transferTests.test('Manual image and audio snapshots have independent archive references',async()=>{
        assert.ok(await page.evaluate(async role=>{
          const {state,save,saveMessageVoice,toggleCoupleMessage}=globalThis.testPage;
          const photo=globalThis.document.createElement('canvas').toDataURL('image/png');
          const message={role,id:'media-example',author:'char',text:'Attachment',photo};
          state.messages.push(message);
          if(!await save())return false;
          const data=Uint8Array.from(globalThis.atob('UklGRgwAAABXQVZFZm10IAAAAAA='),c=>c.charCodeAt(0));
          await saveMessageVoice(message,new globalThis.Blob([data],{type:'audio/wav'}));
          return toggleCoupleMessage(message);
        },peer));
        await page.reload();
        await page.waitForFunction(()=>!!globalThis.testPage);
        await checkMedia();
      });
      await transferTests.test('plugin preview, per-character access, ZIP and Operit import',()=>pluginChecks(page,id,peer));
      await transferTests.test('device notification preferences, subscription and navigation',()=>notificationChecks(page,id,fixture));
      await openData();
      await page.emulateMedia({colorScheme:'dark'});
      await page.setViewportSize({width:320,height:568});
      assert.equal(await page.locator('[data-clear-role]').evaluate(node=>{
        const style=globalThis.getComputedStyle(node);
        return style.backgroundColor===globalThis.getComputedStyle(node.parentElement).backgroundColor&&
          node.ownerDocument.body.scrollWidth<=320;
      }),true);
      await page.emulateMedia({colorScheme:'light'});
      await page.setViewportSize({width:390,height:844});
      const download=page.waitForEvent('download');
      await page.locator('[data-transfer=export]').click();
      const archive=await download;
      assert.match(archive.suggestedFilename(),/\.snow$/);
      const path=await archive.path();
      assert.ok(path);
      assert.equal(await page.evaluate(async()=>{
        const response=await globalThis.fetch('/api/accounts/data/transfer',{method:'POST',
          headers:{'Content-Type':'application/octet-stream','X-SP-Account':globalThis.document.querySelector('meta[name=snow-account]').content},
          body:new globalThis.Blob([])});
        return response.status;
      }),403);
      assert.deepEqual(errors.pop(),['/api/accounts/data/transfer',403]);
      await page.locator('[data-clear-role]').selectOption(id);
      await page.locator('[data-transfer=clear]').click();
      await page.locator('.sp-dialog form [data-hub-close]').click();
      await page.locator('[data-transfer=clear]').click();
      await confirm(username);
      const history=()=>page.evaluate(([id,peer])=>{
        const {roles,messages}=globalThis.testPage.state;
        return [roles.find(r=>r.id===id)?.name,roles.find(r=>r.id===id)?.chatDaily?.diaries?.length??0,
          messages.some(m=>m.role===id),messages.some(m=>m.role===peer&&m.text==='Peer history')];
      },[id,peer]);
      assert.deepEqual(await history(),['Daily',0,false,true]);
      await transferTests.test('Clearing another character keeps the peer’s device copies',async()=>{
        const prior=mediaGets.length;
        await checkMedia();
        assert.equal(mediaGets.length,prior);
      });
      await page.getByText(/^(设置|Settings)$/).first().click();
      await page.locator('[data-settings-menu]').click();
      await page.locator('[data-account-exit]').click();
      await click('注册账号');
      await field('username','recipient');await field('email','recipient@example.org');await click('获取验证码');
      await page.locator('output').getByText(/10 分钟/).waitFor();
      await field('code',codes.register);await field('password',password);await form();
      await page.getByText('操作成功，请登录。').waitFor();
      await field('username','recipient');await field('password',password);await form();
      await page.waitForFunction(()=>!!globalThis.testPage);
      const target=await page.locator('meta[name=snow-account]').getAttribute('content');
      assert.notEqual(target,source);
      assert.equal(await page.evaluate(()=>globalThis.document.documentElement.dataset.englishFont),'roboto');
      await page.evaluate(async()=>{
        const {state,save}=globalThis.testPage;
        state.roles.push({id:globalThis.crypto.randomUUID(),name:'Old target',permissions:{}});
        if(!await save())throw Error('target save failed');
      });
      await openData();
      await page.locator('[data-archive-file]').setInputFiles({name:'broken.snow',mimeType:'application/octet-stream',buffer:Buffer.from('broken')});
      const rejected=page.waitForResponse(r=>r.url().endsWith('/api/accounts/data/transfer'));
      await page.locator('[data-confirm-transfer]').click();
      assert.equal((await rejected).status(),400);
      await page.locator('[data-transfer=import]:enabled').waitFor();
      assert.deepEqual(errors.pop(),['/api/accounts/data/transfer',400]);
      await page.reload();
      await page.waitForFunction(()=>!!globalThis.testPage);
      assert.equal(await page.evaluate(()=>globalThis.testPage.state.roles[0].name),'Old target');
      await openData();
      await page.locator('[data-archive-file]').setInputFiles(path);
      await confirm('recipient');
      assert.equal(await page.locator('meta[name=snow-account]').getAttribute('content'),target);
      assert.deepEqual(await history(),['Daily',2,true,true]);
      assert.equal(await page.evaluate(()=>globalThis.testPage.state.roles.length),2);
      await transferTests.test('Imported .snow media plays from the new account without synthesis',checkMedia);
      await verifyDesktop();
      await openData();
      await page.locator('[data-transfer=reset]').click();
      await confirm('recipient');
      assert.equal(await page.locator('meta[name=snow-account]').getAttribute('content'),target);
      assert.equal(await page.evaluate(()=>globalThis.snowAccount.name()),'recipient');
      assert.deepEqual(await page.evaluate(()=>[globalThis.testPage.state.roles.length,globalThis.testPage.state.messages.length]),[0,0]);
      await archive.delete();
    });
    assert.deepEqual(errors,[]);
  }catch(e){console.error(errors.slice(0,8), (await page.locator('body').innerText()).slice(0,200));throw e}
});
