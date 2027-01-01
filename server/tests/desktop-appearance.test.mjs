import {probePhone} from '../../tests/phone-fixture.cjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {chromium} from 'playwright';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

let browser;
before(async()=>{browser=await chromium.launch();});
after(async()=>{await browser?.close();});
async function open(t,language='zh-CN',otherRole=false){
  const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await p.close();assert.deepEqual(errors,[]);});
  await p.route(/^https?:/,route=>route.abort());
  await p.addInitScript(({seed,language,otherRole})=>{
    globalThis.snowPhoneTestPreview=true;
    seed.settings.systemLanguage=language;
    Object.assign(seed.roles[0],{name:'消息',nickname:'Nickname'});
    if(otherRole)seed.roles.push({...seed.roles[0],id:'other-char',name:'River'});
    seed.messages=[{id:'latest',author:'char',role:seed.roles[0].id,text:'日历',createdAt:1}];
    localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(seed));
  },{seed:fixture,language,otherRole});
  const url=new URL('../../小手机.html',import.meta.url);
  await p.route('**/*.html',route=>route.fulfill({contentType:'text/html',body:probePhone(readFileSync(url,'utf8'),
    'Object.assign(globalThis,{showIncomingMessage,showMusicReceipt:probe.showMusicReceipt});')}));
  await p.goto(url.href);
  await p.locator('.desktop-cards').waitFor();
  return p;
}
test('Mobile screens start at the safe top edge without stacking outer gaps',async t=>{
  const p=await open(t);
  const top=async selector=>Math.round((await p.locator(selector).first().boundingBox()).y);
  await p.locator('[data-desktop-page="1"]').click();
  assert.equal(await top('.desktop-music'),0);
  const client=await p.context().newCDPSession(p);
  const inset=top=>client.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,topMax:top}});
  await inset(38);
  assert.equal(await top('.desktop-music'),38);
  await inset(0);
  for(const route of ['settings','accent','messages','contacts','日历','备忘录','购物','外卖','听歌','home']){
    await p.evaluate(key=>globalThis.go(key),route);
    await p.locator('#view').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    assert.equal(await top('#view'),0,route);
  }
  await p.locator('[data-desktop-page="0"]').click();
  await p.locator('[data-card=recent] [data-go=chat]').click();
  await p.locator('#thread').waitFor();
  assert.equal(await top('#view'),0);
  await inset(38);
  assert.equal(await top('#view'),38);
});
test('The recent card shows the original role name instead of a portrait, and preserves the message',async t=>{
  const p=await open(t,'en');
  const recent=p.locator('[data-card=recent]');
  assert.equal(await recent.locator('.avatar').count(),0);
  assert.equal(await recent.locator('.recent-name').textContent(),'消息');
  assert.equal(await recent.locator('p').textContent(),'日历');
  assert.equal(await recent.locator('.hero').textContent(),'消息: 日历');
  assert.equal(await recent.locator('.recent-name').evaluate(el=>globalThis.getComputedStyle(el).fontWeight),'400');
  await recent.locator('[data-go=chat]').click();
  await p.locator('#thread').waitFor();
});
test('Desktop cards reorder without drag bars and use font-independent resize arrows',async t=>{
  const p=await open(t);
  assert.equal(await p.locator('.desktop-cards .handle').count(),0);
  assert.equal(await p.locator('[data-card=recent] .hero').textContent(),'消息：日历');
  const heading=p.locator('[data-card=recent] .card-heading');
  await heading.press('ArrowUp');
  assert.equal(await p.locator('.desktop-cards article:first-child').getAttribute('data-card'),'recent');
  const controls=p.locator('.desktop-cards .card-resize');
  assert.equal(await controls.count(),2);
  assert.deepEqual(await controls.allTextContents(),['','']);
  assert.equal(await controls.evaluateAll(rows=>rows.every(el=>el.getAttribute('aria-label')&&globalThis.getComputedStyle(el).backgroundColor==='rgba(0, 0, 0, 0)')),true);
  const before=await controls.evaluateAll(rows=>rows.map(el=>[el.offsetWidth,el.offsetHeight]));
  await p.addStyleTag({content:'.desktop-cards button{font:28px monospace!important}'});
  assert.deepEqual(await controls.evaluateAll(rows=>rows.map(el=>[el.offsetWidth,el.offsetHeight])),before);
});
for(const lang of ['zh-CN','en'])test('Page titles match the system typography and center across app headers in '+lang,async t=>{
  const p=await open(t,lang);
  let typography;
  for(const [target,zh,en] of [['settings','设置','Settings'],['日历','日历','Calendar'],['游戏大厅','游戏','Games'],['玩具','玩具','Toys'],['购物','购物','Shopping'],['备忘录','备忘录','Notes'],['听歌','首页','Home']]){
    await p.evaluate(key=>globalThis.go(key),target);
    const h=p.locator('#view h1').first();
    assert.equal(await h.innerText(),lang==='en'?en:zh,target);
    const {center,font}=await h.evaluate(el=>{
      const box=el.closest('.phone').getBoundingClientRect(),r=el.ownerDocument.createRange();
      r.selectNodeContents(el);
      const b=r.getBoundingClientRect(),s=globalThis.getComputedStyle(el);
      return {center:b.left+b.width/2-box.left-box.width/2,font:[s.fontFamily,s.fontSize,s.fontWeight]};
    });
    assert.ok(Math.abs(center)<2,target+' offset '+center);
    typography??=font;
    assert.deepEqual(font,typography,target);
    await p.evaluate(()=>globalThis.go('home'));
  }
});
test('In-app messages only notify outside the conversation and open the right chat',async t=>{
  const p=await open(t,'en');
  const send=()=>p.evaluate(()=>globalThis.showIncomingMessage({author:'char',role:'synthetic-char',text:'<消息> hello',createdAt:new Date(2026,11,24,9,8).getTime()}));
  await send();
  const card=p.locator('.incoming-card');
  assert.equal(await card.count(),1);
  assert.equal(await card.locator('b').textContent(),'消息');
  assert.equal(await card.locator('span').textContent(),'<消息> hello');
  assert.equal(await card.locator('time').textContent(),'09:08');
  assert.ok(await card.evaluate(el=>{
    const [title,time,body]=[...el.children].map(node=>node.getBoundingClientRect());
    return title.right<=time.left&&body.top>=title.bottom&&Math.abs(body.left-title.left)<1;
  }));
  await card.click();
  await p.locator('#thread').waitFor();
  await send();
  assert.equal(await card.count(),0);
  await p.evaluate(()=>globalThis.go('home'));
  await p.evaluate(()=>globalThis.showIncomingMessage({author:'char',role:'synthetic-char',revoked:true}));
  assert.equal(await card.count(),0);
});

test('An incoming card respects a draft in another chat and can open after the draft is cleared',async t=>{
  const p=await open(t,'en',true);
  await p.evaluate(()=>globalThis.go('chat','other-char'));
  const input=p.locator('#chatForm textarea[name=message]');
  const send=()=>p.evaluate(()=>globalThis.showIncomingMessage({author:'char',role:'synthetic-char',text:'hello'}));
  await input.fill('unfinished');
  await send();
  assert.equal(await p.locator('.incoming-card').count(),0);
  assert.equal(await input.inputValue(),'unfinished');
  await input.fill('');
  await send();
  await p.locator('.incoming-card').click();
  await p.locator('#thread').getByText('日历',{exact:true}).waitFor();
});

test('Secondary headings follow the locale and Moments stays centered with two actions',async t=>{
  const p=await open(t,'en');
  await p.evaluate(()=>globalThis.go('profile','synthetic-char'));
  assert.equal(await p.locator('.page-heading h1').innerText(),'Character profile');
  await p.evaluate(()=>globalThis.go('editRole','synthetic-char'));
  assert.equal(await p.locator('.page-heading h1').innerText(),'Character settings');
  await p.evaluate(()=>globalThis.go('feed'));
  const offset=await p.locator('.cover-nav>b').evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.left+r.width/2-globalThis.innerWidth/2;
  });
  assert.ok(Math.abs(offset)<2,'Moments offset '+offset);
});

test('New messages do not cover a pending music share receipt',async t=>{
  const p=await open(t);
  await p.evaluate(()=>{
    const stage=globalThis.document.createElement('div');
    stage.className='snow-music';
    stage.innerHTML='<div class="stage"></div>';
    globalThis.document.querySelector('#view').append(stage);
    globalThis.showMusicReceipt({id:'synthetic-char',name:'Nellie'});
    globalThis.showIncomingMessage({author:'char',role:'synthetic-char',text:'hello'});
  });
  const banner=await p.locator('.incoming-card').boundingBox();
  const receipt=await p.locator('.music-share-receipt').boundingBox();
  assert.ok(banner.y>=receipt.y+receipt.height,'both actions should be visible');
  await p.locator('.music-share-receipt').click();
  await p.locator('#thread').waitFor();
});

test('Long English headings fit beside the actions on narrow phones',async t=>{
  const p=await open(t,'en');
  await p.setViewportSize({width:320,height:740});
  for(const target of ['language','newRole','editRole']){
    await p.evaluate(key=>globalThis.go(key,'synthetic-char'),target);
    const metrics=await p.locator('.page-heading h1').evaluate(el=>{
      const {left,right}=el.getBoundingClientRect();
      return [Math.abs(left+right-globalThis.innerWidth)<2,el.scrollWidth<=el.clientWidth+1,
        right<=el.nextElementSibling.getBoundingClientRect().left+1];
    });
    assert.deepEqual(metrics,[true,true,true],target);
  }
});

test('App labels and row spacing adapt without changing the original icons on short or tall phones',async t=>{
  const p=await open(t);
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.locator('[data-desktop-page="1"]').click();
  const metrics=()=>p.locator('.desktop-slot').evaluateAll(slots=>{
    const box=(i,selector)=>slots[i].querySelector(selector).getBoundingClientRect();
    const icon=box(0,'.desktop-app-icon'),name=box(0,'.desktop-app-label'),next=box(4,'.desktop-app-icon');
    const view=slots[0].closest('#view');
    const tile=globalThis.getComputedStyle(slots[0].querySelector('.desktop-app-icon'));
    const text=globalThis.getComputedStyle(slots[0].querySelector('.desktop-app-label'));
    return {size:icon.width,glyph:box(0,'svg').width,radius:tile.borderRadius,ink:tile.color,border:tile.borderTopColor,
      label:parseFloat(text.fontSize),weight:text.fontWeight,
      gap:name.top-icon.bottom,below:next.top-name.bottom,pitch:next.top-icon.top,
      offset:Math.abs(icon.left+icon.width/2-name.left-name.width/2),overflow:view.scrollWidth-view.clientWidth};
  });
  const normal=await metrics();
  assert.equal(normal.size,48);
  assert.equal(normal.glyph,29);
  assert.equal(normal.radius,'15px');
  assert.equal(normal.ink,'rgb(23, 23, 23)');
  assert.equal(normal.border,'rgb(231, 231, 231)');
  assert.equal(normal.weight,'400');
  assert.ok(normal.label>=11&&normal.label<=12);
  assert.ok(normal.gap>=8&&normal.gap<=11);
  assert.ok(normal.below>=14&&normal.below<=17);
  assert.ok(normal.offset<1);
  await p.setViewportSize({width:390,height:1000});
  assert.ok(Math.abs((await metrics()).pitch-normal.pitch)<1);
  await p.setViewportSize({width:320,height:640});
  const narrow=await metrics();
  assert.equal(narrow.size,normal.size);
  assert.equal(narrow.glyph,normal.glyph);
  assert.ok(narrow.below>=12&&narrow.below<normal.below);
  assert.equal(narrow.overflow,0);
});

test('an incoming message clears a settled music receipt throughout its entrance',async t=>{
  const p=await open(t);
  const gaps=await p.evaluate(()=>{
    const doc=globalThis.document;
    const stage=doc.createElement('div');
    stage.className='snow-music';
    doc.querySelector('#view').append(stage);
    globalThis.showMusicReceipt({id:'synthetic-char',name:'Nellie'});
    const receipt=doc.querySelector('.music-share-receipt');
    for(const animation of receipt.getAnimations())animation.finish();
    globalThis.showIncomingMessage({author:'char',role:'synthetic-char',text:'Two lines of text\nThe second line'});
    const banner=doc.querySelector('.incoming-card');
    const transitions=banner.getAnimations();
    return [0,16,60,120,220].map(ms=>{
      for(const animation of transitions){animation.pause();animation.currentTime=ms;}
      return banner.getBoundingClientRect().top-receipt.getBoundingClientRect().bottom;
    });
  });
  assert.ok(gaps.every(gap=>gap>=0),JSON.stringify(gaps));
});
