import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {chromium} from 'playwright';
import {probePhone} from '../../tests/phone-fixture.cjs';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

let browser;
before(async()=>{browser=await chromium.launch();});
after(async()=>{await browser?.close();});

async function desktop(t,locked=false){
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  await page.route(/^https?:/,route=>route.abort());
  const url=new URL('../../小手机.html',import.meta.url);
  await page.route('**/*.html',route=>route.fulfill({contentType:'text/html',body:probePhone(
    readFileSync(url,'utf8'),'globalThis.placementState=state;')}));
  await page.addInitScript(({seed,locked})=>{
    globalThis.snowPhoneTestPreview=true;
    Object.assign(seed.settings,{systemLanguage:'zh-CN',desktopLayoutLocked:locked,
      desktopCardPages:{ourDays:0,recent:0,board:0,music:1}});
    globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(seed));
  },{seed:fixture,locked});
  await page.goto(url.href);
  await page.locator('[data-card="recent"]').waitFor();
  return page;
}

test('Flat page dots keep their pitch when the glass capsule shrinks to two pages',async t=>{
  const page=await desktop(t);
  const bar=page.locator('.desktop-pagination');
  const dots=bar.locator('button');
  for(const count of [2,4]){
    await page.evaluate(n=>{
      globalThis.placementState.desktopPageCount=n;
      globalThis.go('accent');
      globalThis.go('home');
    },count);
    assert.equal(await dots.count(),count);
    await dots.nth(count===2?1:2).click();
    assert.equal((await bar.boundingBox()).width,count*15+32);
    const centers=await dots.evaluateAll(list=>list.map(el=>{
      const r=el.getBoundingClientRect(),s=globalThis.getComputedStyle(el);
      return r.x+(r.width+parseFloat(s.paddingLeft)-parseFloat(s.paddingRight))/2;
    }));
    for(let i=1;i<count;i++)assert.equal(centers[i]-centers[i-1],15);
    assert.deepEqual(await bar.locator('[aria-current=page]').evaluate(el=>{
      const s=globalThis.getComputedStyle(el,'::before');
      return [s.backgroundColor,s.backgroundImage,s.boxShadow,s.width,s.height];
    }),['rgb(255, 255, 255)','none','none','7px','7px']);
  }
});

test('Theme controls render a square board, compact app grid and one dot per page',async t=>{
  const page=await desktop(t);
  const shot=async name=>{
    if(process.env.SNOW_DESKTOP_SCREENSHOTS)await page.screenshot({path:'/tmp/'+name+'.png',animations:'disabled'});
  };
  await page.evaluate(()=>{globalThis.placementState.desktopPageCount=4;globalThis.go('accent');});
  await page.locator('[data-card-positions] summary').click();
  await page.locator('[data-action=desktopRecommended]').click();
  await page.locator('[data-desktop-layout]').evaluate(el=>{
    el.scrollIntoView();
    el.closest('#view').scrollTop-=60;
  });
  await shot('theme');
  await page.locator('[data-action=desktopVideoSettings]').click();
  await page.locator('[data-dv-cancel]').click();
  await page.evaluate(()=>globalThis.go('home'));
  const dots=page.locator('.desktop-pagination button');
  assert.equal(await dots.count(),4);
  await dots.nth(2).click();
  assert.equal(await dots.nth(2).getAttribute('aria-current'),'page');
  const bar=page.locator('.desktop-pagination');
  assert.deepEqual(await bar.evaluate(el=>{
    const css=globalThis.getComputedStyle(el);
    return [css.backgroundColor,css.backgroundImage,css.backdropFilter];
  }),['rgba(0, 0, 0, 0)','none','blur(14px)']);
  assert.deepEqual(await dots.evaluateAll(list=>list.map(el=>Number(globalThis.getComputedStyle(el,'::before').opacity))),[.55,.55,1,.55]);
  if(process.env.SNOW_DESKTOP_SCREENSHOTS){
    const style=await page.addStyleTag({content:'.phone.home-device{background:linear-gradient(118deg,#302d39 5%,#846e68 44%,#413c3a 57%,#867b68 68%,#201e22 80%)!important}'});
    await page.screenshot({path:'/tmp/glass.png',clip:{x:110,y:710,width:170,height:72},animations:'disabled'});
    await style.evaluate(el=>el.remove());
  }
  await dots.nth(1).click();
  assert.equal(await page.locator('.desktop-slot').count(),28);
  const board=page.locator('[data-card=board]');
  const icon=page.locator('.desktop-app-icon');
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    const box=await board.boundingBox();
    assert.ok(Math.abs(box.width-box.height)<1,JSON.stringify(box));
    await shot('desktop-'+width);
    const a=await icon.first().boundingBox(),b=await icon.nth(1).boundingBox();
    assert.ok(Math.abs((b.x-a.x)/a.width-1.46)<.03,JSON.stringify([a,b]));
  }
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>globalThis.go('accent'));
  await page.locator('[data-setting=desktopHideLabels]').click();
  await page.evaluate(()=>globalThis.go('home'));
  await dots.nth(1).click();
  await shot('no-labels');
  assert.equal(await page.locator('.desktop-app-label').first().evaluate(el=>el.offsetWidth),1);
  const a=await icon.first().boundingBox(),c=await icon.nth(2).boundingBox();
  assert.ok(Math.abs((c.y-a.y)/a.width-1.46)<.03,JSON.stringify([a,c]));
});

test('Short horizontal touch swipes work on icons, player, pagination and card titles',async t=>{
  const page=await desktop(t);
  const touch=await page.context().newCDPSession(page);
  for(const [selector,index] of [['[data-habit="habit-water"]',1],['.desktop-music-open',0],
    ['#desktopPagination',1],['[data-desktop-app]',0],['[data-card=recent] .card-heading button',1]]){
    const target=page.locator(selector).first();
    await target.scrollIntoViewIfNeeded();
    const box=await target.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    const dx=index?-32:32;
    for(const [type,touchPoints] of [['touchStart',[{x,y}]],['touchMove',[{x:x+dx,y:y+10}]],['touchEnd',[]]]){
      await touch.send('Input.dispatchTouchEvent',{type,touchPoints});
    }
    assert.equal(await page.locator('[data-desktop-page][aria-current]').getAttribute('data-desktop-page'),String(index),selector);
  }
});

test('A local clip and Our Days share a stable, swipeable slot without hiding the rings',async t=>{
  const page=await desktop(t);
  const clockStyle=()=>page.locator('#clock').evaluate(el=>{
    const s=globalThis.getComputedStyle(el);
    return [s.fontFamily,s.fontWeight,s.fontSize,s.letterSpacing,s.transform];
  });
  const originalClock=await clockStyle();
  assert.equal(originalClock[1],'300');
  assert.equal(await page.locator('.desktop-stack').count(),0);
  await page.evaluate(async()=>{
    const canvas=globalThis.document.createElement('canvas');
    canvas.width=960;canvas.height=440;
    const ctx=canvas.getContext('2d'),stream=canvas.captureStream(24);
    const rec=new globalThis.MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
    const ready=new Promise(resolve=>{rec.ondataavailable=e=>resolve(e.data);});
    rec.start();
    for(let frame=0;frame<24;frame++){
      const sky=ctx.createLinearGradient(0,0,0,440);
      sky.addColorStop(0,'#202841');sky.addColorStop(.5,'#996878');sky.addColorStop(.76,'#ffb687');sky.addColorStop(1,'#513647');
      ctx.fillStyle=sky;ctx.fillRect(0,0,960,440);
      ctx.fillStyle='#ffe7bd';ctx.beginPath();ctx.arc(615,208,63,0,Math.PI*2);ctx.fill();
      for(let i=0;i<4;i++){
        ctx.fillStyle=['#865364','#5b4059','#372c47','#1b2034'][i];
        ctx.beginPath();ctx.moveTo(0,440);
        for(let x=0;x<=960;x++)ctx.lineTo(x,244+i*50+44*Math.sin(x/127+i)+22*Math.sin(x/53+i)+5*Math.sin(x/9));
        ctx.lineTo(960,440);ctx.fill();
      }
      ctx.fillStyle='#fff8dd';
      for(let i=1;i<=58;i++)ctx.fillRect(i*389%956,14+i*173%146,1.6+Math.cos(frame*Math.PI/12+i),2);
      await new Promise(resolve=>setTimeout(resolve,42));
    }
    rec.stop();stream.getTracks().forEach(track=>track.stop());
    const blob=await ready;
    await new Promise((resolve,reject)=>{
      const request=globalThis.indexedDB.open('snow-phone-desktop-video',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('clips');
      request.onerror=reject;
      request.onsuccess=()=>{
        const tx=request.result.transaction('clips','readwrite');
        tx.objectStore('clips').put(blob,'standalone');
        tx.oncomplete=()=>{request.result.close();resolve();};
      };
    });
  });
  await page.addInitScript(()=>{
    const key='xiaoshouji-demo-v1',seed=JSON.parse(globalThis.localStorage.getItem(key));
    const id=seed.roles[0].id;
    seed.settings.desktopCardPages.board=1;
    seed.settings.desktopCardHeights={ourDays:400};
    seed.togetherRoleId=id;
    seed.couples={[id]:{acceptedAt:1,anniversary:new Date(Date.now()-799*86400000).toISOString().slice(0,10)}};
    seed.roles[0].name='River';seed.user={name:'Snow'};
    seed.messages=[{id:'sample',role:id,author:'char',text:'等天色再暗一点，就能看见山那边的星星了。',createdAt:Date.now()}];
    globalThis.localStorage.setItem(key,JSON.stringify(seed));
  });
  await page.reload();
  const stack=page.locator('.desktop-stack'),video=stack.locator('video');
  await stack.waitFor();
  assert.deepEqual(await clockStyle(),originalClock);
  const playing=paused=>page.waitForFunction(value=>globalThis.document.querySelector('.desktop-stack video')?.paused===value,paused);
  const touch=await page.context().newCDPSession(page);
  const swipe=async(dx,dy)=>{
    const box=await stack.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    for(const [type,points] of [['touchStart',[{x,y}]],['touchMove',[{x:x+dx,y:y+dy}]],['touchEnd',[]]]){
      await touch.send('Input.dispatchTouchEvent',{type,touchPoints:points});
    }
  };
  for(const [width,height] of [[390,800],[390,858],[320,640]]){
    await page.setViewportSize({width,height});
    await playing(false);
    const before=await page.locator('[data-card=recent]').boundingBox();
    const box=await stack.boundingBox();
    assert.ok(Math.abs(box.width/box.height-960/440)<.01);
    assert.equal(await stack.locator('[data-slide-to]').count(),2);
    if(process.env.SNOW_DESKTOP_SCREENSHOTS)await page.screenshot({path:'/tmp/video-'+width+'.png'});
    await swipe(5,-20);
    await playing(true);
    assert.equal(await stack.getAttribute('data-slide'),'1');
    assert.equal(await stack.locator('[data-card=ourDays]').evaluate(el=>el.offsetHeight),Math.round(box.height));
    assert.deepEqual(await page.locator('[data-card=recent]').boundingBox(),before);
    assert.equal(await page.locator('dialog[open]').count(),0);
    const rings=page.locator('.habit-ring');
    assert.equal(await rings.count(),3);
    const ring=await rings.last().boundingBox(),bar=await page.locator('#desktopPagination').boundingBox();
    assert.ok(ring.y+ring.height<=bar.y,JSON.stringify({ring,bar}));
    assert.ok(bar.y-ring.y-ring.height<height*.10,JSON.stringify({width,height,ring,bar}));
    if(process.env.SNOW_DESKTOP_SCREENSHOTS)await page.screenshot({path:'/tmp/days-'+width+'.png'});
    await swipe(5,20);
    await playing(false);
  }
  await stack.locator('[data-slide-to="1"]').tap();
  await playing(true);
  await stack.locator('[data-slide-to="0"]').tap();
  await playing(false);
  assert.equal(await video.count(),1);
  await stack.locator('.desktop-video-open').press('Shift+F10');
  await page.locator('[data-place-swap]').click();
  await page.locator('[data-habit="habit-water"]').click();
  assert.ok((await stack.boundingBox()).y>(await page.locator('[data-habit="habit-water"]').boundingBox()).y);
  assert.ok((await stack.boundingBox()).y>(await page.locator('[data-card=recent]').boundingBox()).y);
  await swipe(-80,0);
  await page.locator('[data-desktop-page="1"][aria-current]').waitFor();
  await page.evaluate(()=>globalThis.go('accent'));
  await page.locator('[data-setting=desktopCardStack]').click();
  await page.evaluate(()=>globalThis.go('home'));
  await page.locator('[data-desktop-page="0"]').click();
  assert.equal(await stack.count(),0);
  assert.equal(await page.locator('.desktop-video-slot,[data-card=ourDays]').count(),2);
});

test('Touch and keyboard placement change pages and hide a card without opening its app',async t=>{
  const page=await desktop(t);
  const menu=page.locator('.desktop-placement[open]');
  const heading=page.locator('[data-card=recent] .card-heading');
  const {x,y,width,height}=await heading.boundingBox();
  const touch=await page.context().newCDPSession(page);
  const dispatch=type=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:x+width/2,y:y+height/2}]});
  await dispatch('touchStart');
  await menu.waitFor();
  await dispatch('touchEnd');
  await menu.locator('[data-place-page="1"]').tap();
  assert.equal(await page.locator('[data-desktop-page="1"]').getAttribute('aria-current'),'page');
  await heading.press('Shift+F10');
  await menu.locator('[data-place-page="-1"]').click();
  assert.equal(await page.locator('[data-card=recent]').count(),0);
  assert.equal(await page.evaluate(()=>globalThis.placementState.settings.desktopCardPages.recent),-1);
  await page.locator('[data-desktop-page="0"]').click();
  assert.equal(await page.locator('[data-card=recent]').count(),0);
});

test('A placement selection survives pagination and exchanges a card with an app without launching it',async t=>{
  const page=await desktop(t);
  const board=page.locator('[data-card=board]');
  await board.locator('.card-heading').press('Shift+F10');
  await page.locator('[data-place-swap]').click();
  await page.locator('[data-desktop-page="1"]').click();
  const target=page.locator('[data-desktop-app="通讯"]');
  await target.tap();
  await board.waitFor();
  assert.equal(await target.count(),0);
  assert.equal(await page.locator('.desktop-swap-notice').count(),0);
  await page.locator('[data-desktop-page="0"]').click();
  await target.waitFor();
  assert.equal(await board.count(),0);
});

test('Long-pressing the player keeps it idle and a cancelled swap leaves both cards in place',async t=>{
  const page=await desktop(t);
  const music=page.locator('.desktop-music-open');
  await page.locator('[data-desktop-page="1"]').click();
  await music.click({position:{x:52,y:44},delay:570});
  await page.locator('.desktop-placement[open] [data-place-swap]').click();
  await page.locator('[data-desktop-page="0"]').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.desktop-swap-notice').count(),0);
  assert.equal(await page.locator('[data-card=music]').count(),0);
  await page.locator('[data-card=recent] .card-heading').press('Shift+F10');
  await page.locator('.desktop-placement[open] [data-place-swap]').click();
  await page.locator('[data-desktop-page="1"]').click();
  await music.click({position:{x:52,y:44}});
  await page.locator('[data-card=recent]').waitFor();
  assert.equal(await page.locator('[data-card=music]').count(),0);
  await page.locator('[data-desktop-page="0"]').click();
  await page.locator('[data-card=music] [data-idle]').waitFor();
  assert.equal(await page.locator('[data-card=recent]').count(),0);
});

test('Locking blocks menu, edit, resize and keyboard reordering, but keeps navigation and habits active',async t=>{
  const page=await desktop(t,true);
  const cards=()=>page.locator('[data-card]').evaluateAll(nodes=>nodes.map(n=>n.dataset.card));
  const heading=page.locator('[data-card=recent] .card-heading');
  const before=await cards();
  await heading.press('ArrowUp');
  await heading.press('Shift+F10');
  await heading.click({position:{x:180,y:12},delay:560});
  assert.deepEqual(await cards(),before);
  assert.equal(await page.locator('.desktop-placement[open]').count(),0);
  const handle=page.locator('[data-card=ourDays] .card-resize');
  if(await handle.isVisible())await handle.press('ArrowDown');
  assert.equal(await page.evaluate(()=>globalThis.placementState.settings.desktopCardHeights?.ourDays),undefined);
  const water=page.locator('[data-habit="habit-water"]');
  await water.click();
  assert.equal(await water.locator('strong').innerText(),'1');
  await page.locator('[data-desktop-page="1"]').click();
  const app=page.locator('[data-desktop-app="通讯"]');
  await app.press('Shift+F10');
  assert.equal(await page.locator('.desktop-icon-editor[open]').count(),0);
  await app.click();
  await page.locator('#view:not(.desktop-view)').waitFor();
});
