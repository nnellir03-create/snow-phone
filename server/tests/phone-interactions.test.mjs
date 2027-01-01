import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {chromium} from 'playwright';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

let browser;
before(async()=>{browser=await chromium.launch()});
after(async()=>{await browser?.close()});

async function open(t,settings={},{android=false,standalone=false}={}){
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,
    ...(android?{userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/145.0.0.0 Mobile Safari/537.36'}:{})});
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[])});
  await page.route(/^https?:/,route=>route.abort());
  if(standalone)await page.addInitScript(()=>{
    const media=globalThis.matchMedia.bind(globalThis);
    globalThis.matchMedia=query=>media(query==='(display-mode: standalone)'?'all':query);
  });
  await page.addInitScript(({seed,settings})=>{
    globalThis.snowPhoneTestPreview=true;
    Object.assign(seed.settings,{systemLanguage:'zh-CN'},settings);
    const char=seed.roles[0];
    Object.assign(char,{remark:'Former alias',nickname:'Nickname'});
    seed.posts=Array.from({length:7},(_,i)=>({id:'p'+i,author:char.id,text:'post '+i,
      photo:i<4?seed.messages[1].photo:'',comments:[]}));
    localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(seed));
  },{seed:fixture,settings});
  await page.goto(new URL('../../小手机.html',import.meta.url).href);
  await page.locator('#dock [data-go=messages]').waitFor();
  return page;
}

test('Chat glass edges extend behind controls without obscuring the first or last message',async t=>{
  const p=await open(t);
  await p.locator('#dock [data-go=messages]').tap();
  await p.locator('[data-role=synthetic-char]').first().tap();
  const thread=p.locator('#thread');
  await thread.evaluate(el=>{
    el.closest('.phone').classList.add('chat-photo','chat-wallpaper');
    const bubble=el.querySelector('.bubble.mine:not(.chat-photo)');
    el.replaceChildren(...Array.from({length:32},()=>bubble.cloneNode(true)));
  });
  for(const [width,height] of [[390,844],[320,500]]){
    await p.setViewportSize({width,height});
    const metrics=await thread.evaluate(el=>{
      const box=selector=>el.ownerDocument.querySelector(selector).getBoundingClientRect();
      const header=box('.chat-header'),composer=box('#chatForm'),area=el.getBoundingClientRect();
      el.scrollTop=0;
      const first=el.firstElementChild.getBoundingClientRect().top;
      el.scrollTop=el.scrollHeight;
      const last=el.lastElementChild.getBoundingClientRect().bottom;
      const layer=globalThis.getComputedStyle(el.parentElement,'::after');
      return {top:header.bottom-area.top,bottom:area.bottom-composer.top,
        first:first-header.bottom,last:composer.top-last,
        mask:globalThis.getComputedStyle(el.parentElement).maskImage,hit:layer.pointerEvents};
    });
    assert.ok(metrics.top>0&&metrics.bottom>0,JSON.stringify(metrics));
    assert.ok(metrics.first>=8&&metrics.last>=8,JSON.stringify(metrics));
    assert.match(metrics.mask,/rgba\(0, 0, 0, 0\.5\)/);
    assert.equal(metrics.hit,'none');
    await p.locator('#chatForm [name=message]').tap();
    assert.equal(await p.locator('#chatForm [name=message]:focus').count(),1);
  }
  await p.locator('[data-action=extras]').tap();
  await p.locator('#extras').waitFor();
  assert.ok(await thread.evaluate(el=>el.getBoundingClientRect().bottom<=el.ownerDocument.querySelector('#extras').getBoundingClientRect().top));
});

test('Sent text shadow fades at the right edge without masking the bubble or photos',async t=>{
  const p=await open(t);
  await p.locator('#dock [data-go=messages]').tap();
  await p.locator('[data-role=synthetic-char]').first().tap();
  const paint=await p.locator('#thread .bubble.mine:not(.chat-photo)').first().evaluate(el=>{
    const shadow=globalThis.getComputedStyle(el,'::before');
    return {mask:shadow.maskImage,shadow:shadow.boxShadow,hit:shadow.pointerEvents,
      bubble:globalThis.getComputedStyle(el).maskImage,overflow:el.closest('#thread').scrollWidth-el.closest('#thread').clientWidth};
  });
  assert.match(paint.mask,/linear-gradient\(to right|linear-gradient\(90deg/);
  assert.notEqual(paint.shadow,'none');
  assert.equal(paint.hit,'none');
  assert.equal(paint.bubble,'none');
  assert.equal(paint.overflow,0);
  const archived=await p.locator('#thread').evaluate(thread=>{
    const article=thread.ownerDocument.createElement('article');
    article.className='bubble mine bubble-text';
    article.dataset.archivedId='synthetic-archive';
    article.textContent='Archived text';
    thread.append(article);
    const shadow=globalThis.getComputedStyle(article,'::before');
    return {mask:shadow.maskImage,shadow:shadow.boxShadow};
  });
  assert.deepEqual(archived,{mask:paint.mask,shadow:paint.shadow});
  assert.equal(await p.locator('#thread .bubble.chat-photo').first().evaluate(el=>globalThis.getComputedStyle(el,'::before').content),'none');
});

async function plainControl(button){
  assert.deepEqual(await button.evaluate(el=>{
    const css=globalThis.getComputedStyle(el);
    return [css.backgroundColor,css.backgroundImage,css.boxShadow,css.backdropFilter];
  }),['rgba(0, 0, 0, 0)','none','none','none']);
}

for(const language of ['zh-CN','en']){
  test('Compact reading import stays on one line with a centered title at maximum font '+language,async t=>{
    const p=await open(t,{font:16,systemLanguage:language});
    await p.evaluate(()=>globalThis.go('阅读'));
    const button=p.locator('[data-book=import]');
    await button.waitFor();
    await p.evaluate(()=>globalThis.document.fonts.ready);
    for(const width of [320,390]){
      await p.setViewportSize({width,height:700});
      const metrics=await button.evaluate(el=>{
        const header=el.closest('.page-heading'),title=header.querySelector('h1');
        const text=el.ownerDocument.createRange();text.selectNodeContents(el);
        return {lines:text.getClientRects().length,height:header.offsetHeight,
          center:Math.abs(title.offsetLeft+title.offsetWidth/2-header.clientWidth/2),
          fits:el.scrollWidth<=el.clientWidth&&title.offsetLeft+title.offsetWidth<=el.offsetLeft};
      });
      assert.equal(metrics.lines,1);
      assert.ok(metrics.fits&&metrics.height<=54&&metrics.center<=1,JSON.stringify(metrics));
    }
    const [picker]=await Promise.all([p.waitForEvent('filechooser'),button.tap()]);
    assert.equal(await picker.element().getAttribute('accept'),'.epub,.txt,application/epub+zip,text/plain');
  });
}

test('Compact message controls, plain menus and matching back arrows across apps',async t=>{
  const p=await open(t);
  await p.tap('#dock [data-go=messages]');
  const dock=p.locator('#dock');
  assert.ok((await dock.boundingBox()).height<=53);
  assert.ok((await dock.locator('button').first().boundingBox()).height>=44);
  const back=async selector=>{
    const button=p.locator(selector).first();
    await plainControl(button);
    const icon=button.locator('svg');
    const box=await icon.boundingBox();
    return [box.width,box.height,await icon.locator('path').getAttribute('d')];
  };
  const reference=await back('.back-key');
  await p.locator('[data-role=synthetic-char]').first().tap();
  assert.deepEqual(await back('.chat-header .back-key'),reference);
  await plainControl(p.locator('[data-menu=chatInsights]'));
  const composer=p.locator('#chatForm');
  const height=(await composer.boundingBox()).height;
  assert.ok(height>=44&&height<=48);
  await composer.locator('[name=message]').fill('one\ntwo\nthree');
  assert.ok((await composer.boundingBox()).height>height);
  await p.tap('[data-go=profileFromChat]');
  await plainControl(p.locator('[data-menu=roleMenu]'));
  await p.evaluate(()=>globalThis.go('听歌'));
  await p.locator('[data-music-back]').first().waitFor();
  await p.waitForFunction(()=>!globalThis.document.querySelector('#view.app-opening')?.getAnimations().some(a=>a.playState==='running'));
  assert.deepEqual(await back('[data-music-back]'),reference);
});

test('Profile shows original name and finds images behind newer text posts',async t=>{
  const p=await open(t);
  await p.locator('#dock [data-go=messages]').click();
  assert.doesNotMatch(await p.locator('#view').innerText(),/Former alias/);
  await p.locator('[data-role=synthetic-char]').first().click();
  await p.locator('[data-go=profileFromChat]').click();
  assert.equal((await p.locator('.profile-hero').textContent()).replace('✿','').trim(),'测试角色');
  assert.equal(await p.locator('#remarkForm').count(),0);
  assert.doesNotMatch(await p.locator('#view').innerText(),/朋友资料|post [0-9]/);
  assert.equal(await p.locator('.post-preview img').count(),3);
  await p.locator('[data-go=charFeed]').click();
  assert.match(await p.locator('#view').innerText(),/post 6/);
});

test('Me keeps unrelated local data, cancels drafts and edits an inactive persona without switching',async t=>{
  const p=await open(t);
  const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('xiaoshouji-demo-v1')));
  const initial=await read();
  await p.click('#dock [data-go=messages]');
  await p.click('#dock [data-go=me]');
  assert.equal(await p.locator('.profile-hero strong').textContent(),'User');
  await p.click('.profile-hero');
  const dialog=p.locator('dialog.identity-editor[open]');
  await dialog.locator('[name=name]').fill('Discard me');
  await dialog.locator('[data-cancel]').click();
  assert.equal((await read()).user,undefined);
  await p.click('[data-go=identityCards]');
  await p.click('[data-new-card]');
  const save=async()=>{
    await dialog.locator('[type=submit]').click();
    await dialog.waitFor({state:'detached'});
  };
  await dialog.locator('[name=name]').fill('第二张');
  await dialog.locator('[name=persona]').fill('old text');
  await save();
  await p.locator('[data-edit-card]').last().click();
  const text='  第一行\n'+('雪'.repeat(4001))+'  ';
  await dialog.locator('[name=persona]').fill(text);
  await save();
  assert.equal(await p.locator('[data-edit-card] strong').first().textContent(),'User');
  await p.click('[data-enable-card]');
  await p.locator('[data-edit-card] strong').first().getByText('第二张').waitFor();
  const result=await read();
  assert.equal(result.user.persona,text);
  for(const key of ['messages','roles','posts','wallet','futureUnknown'])assert.deepEqual(result[key],initial[key]);
  await p.click('.page-heading [data-action=back]');
  assert.equal(await p.locator('.profile-hero strong').textContent(),'第二张');
});

test('One explanation at a time, with outside dismissal',async t=>{
  const p=await open(t);
  await p.locator('#dock [data-go=settings]').click();
  await p.locator('[data-go=replies]').click();
  const help=p.locator('details.ui-help summary');
  await help.first().click();
  await help.nth(1).click();
  assert.deepEqual(await p.locator('.ui-help').evaluateAll(rows=>rows.map(row=>row.open)),[false,true,false]);
  await p.locator('.page-heading h1').click();
  assert.equal(await p.locator('.ui-help[open]').count(),0);
});

test('Standalone close requests unwind one screen per request without traversing history',async t=>{
  const p=await open(t,{},{android:true,standalone:true});
  // Escape triggers Chromium's native close request without simulating a history traversal.
  assert.equal(await p.evaluate(()=>typeof globalThis.CloseWatcher),'function');
  const length=await p.evaluate(()=>globalThis.history.length);
  await p.locator('#dock [data-go=messages]').tap();
  await p.locator('[data-role=synthetic-char]').first().tap();
  await p.locator('#thread').waitFor();
  await p.locator('[data-go=profileFromChat]').click();
  await p.locator('[data-menu=roleMenu]').click();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#roleMenu[hidden]').count(),1);
  await p.keyboard.press('Escape');
  await p.locator('#thread').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#dock [data-go=messages].selected').count(),1);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.desktop-view').count(),1);
  await p.evaluate(()=>globalThis.go('备忘录'));
  await p.locator('[data-action=newNote]').click();
  const editor=p.locator('dialog.notes-editor[open]');
  await p.keyboard.press('Escape');
  await editor.waitFor({state:'detached'});
  await p.locator('[data-action=newNote]').click();
  await editor.locator('textarea').fill('unsaved note');
  await p.keyboard.press('Escape');
  await p.locator('dialog[data-phone-question][open] [value=accept]').click();
  await editor.waitFor({state:'detached'});
  assert.equal(await p.locator('[data-action=newNote]').count(),1);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.desktop-view').count(),1);
  assert.equal(await p.evaluate(()=>globalThis.history.length),length);
});

for(const mode of [{android:true},{standalone:true}]){
  test('Escape leaves the screen unchanged in '+(mode.android?'Android browser tabs':'desktop standalone windows'),async t=>{
    const p=await open(t,{},mode);
    await p.locator('#dock [data-go=messages]').tap();
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#dock [data-go=messages].selected').count(),1);
    await p.goBack();
    await p.locator('.desktop-view').waitFor();
  });
}

test('System Back returns one step, dismisses overlays and stays on the desktop',async t=>{
  const p=await open(t);
  const start=p.url();
  await p.locator('#dock [data-go=messages]').click();
  await p.locator('[data-role=synthetic-char]').first().click();
  await p.locator('[data-go=profileFromChat]').click();
  await p.locator('[data-menu=roleMenu]').click();
  await p.goBack();
  assert.equal(p.url(),start);
  assert.equal(await p.locator('#roleMenu[hidden]').count(),1);
  await p.goBack();
  await p.locator('#thread').waitFor();
  await p.goBack();
  await p.locator('#dock [data-go=messages].selected').waitFor();
  await p.goBack();
  await p.locator('.desktop-view').waitFor();
  await p.goBack();
  assert.equal(p.url(),start);
  assert.equal(await p.locator('.desktop-view').count(),1);
});

test('Backdrop and Back both protect edits, cancellation keeps the original form',async t=>{
  const p=await open(t);
  await p.evaluate(()=>globalThis.go('备忘录'));
  const add=p.locator('[data-action=newNote]');
  await add.click();
  const editor=p.locator('dialog.notes-editor[open]');
  await p.mouse.click(2,2);
  assert.equal(await editor.count(),0);
  await add.click();
  await editor.locator('textarea').fill('unsaved note');
  await p.mouse.click(2,2);
  const question=p.locator('dialog[data-phone-question][open]');
  await question.waitFor();
  await p.mouse.click(2,2);
  assert.equal(await editor.locator('textarea').inputValue(),'unsaved note');
  assert.equal(await question.count(),0);
  await p.goBack();
  await question.locator('[value=accept]').click();
  await editor.waitFor({state:'detached'});
  assert.equal(await add.count(),1);
  assert.doesNotMatch(await p.locator('#view').innerText(),/unsaved note/);
});
test('An edited prompt confirms dismissal before losing the draft',async t=>{
  const p=await open(t);
  await p.evaluate(()=>{globalThis.answer=globalThis.SnowPhoneDialogs.prompt('Image description')});
  const editor=p.locator('dialog[data-phone-question=prompt][open] input');
  await editor.fill('cloudy dusk');
  await p.mouse.click(2,2);
  const discard=p.locator('dialog[data-phone-question=confirm][open]');
  await discard.locator('[value=cancel]').click();
  assert.equal(await editor.inputValue(),'cloudy dusk');
  await p.goBack();
  await discard.locator('[value=accept]').click();
  assert.equal(await p.evaluate(()=>globalThis.answer),null);
});

test('Only the backdrop of a full-screen preview closes it',async t=>{
  const p=await open(t);
  await p.locator('#dock [data-go=messages]').click();
  await p.locator('[data-role=synthetic-char]').first().click();
  await p.locator('[data-bubble].chat-photo').first().click();
  const image=p.locator('.chat-photo-preview[open] img');
  await plainControl(p.locator('.chat-photo-preview [data-preview-actions]'));
  await image.click();
  assert.equal(await image.count(),1);
  await image.click({position:{x:10,y:4}});
  assert.equal(await image.count(),0);
  assert.equal(await p.locator('#thread').count(),1);
});

test('Outside a delete confirmation cancels only the confirmation and never deletes',async t=>{
  const p=await open(t);
  await p.locator('#dock [data-go=messages]').click();
  await p.locator('[data-role=synthetic-char]').first().click();
  const before=await p.locator('[data-bubble]').allTextContents();
  assert.equal(before.length,3);
  await p.locator('[data-bubble]').first().press('Enter');
  await p.locator('[data-message=delete]').click();
  await p.locator('[data-phone-question=confirm]').waitFor();
  await p.mouse.click(1,1);
  assert.equal(await p.locator('dialog[open]').count(),1);
  assert.deepEqual(await p.locator('[data-bubble]').allTextContents(),before);
  await p.goBack();
  assert.equal(await p.locator('dialog[open]').count(),0);
  assert.deepEqual(await p.locator('[data-bubble]').allTextContents(),before);
});

test('Right swipes leave the page intact and browser Back unwinds a photo, a conversation and a draft one layer at a time',async t=>{
  const p=await open(t);
  const client=await p.context().newCDPSession(p);
  const swipe=async(x,y)=>{
    // Slow the finger before release so Chromium's native fling cannot consume the next tap.
    let timestamp=Date.now()/1000-1;
    const send=(type,points)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:points,timestamp:timestamp+=.08});
    await send('touchStart',[{x,y}]);
    for(const d of [12,32,56,92,134,161,162,163])await send('touchMove',[{x:x+d,y}]);
    await send('touchEnd',[]);
  };
  await p.locator('#dock [data-go=messages]').tap();
  await p.locator('[data-role=synthetic-char]').first().tap();
  // The synthetic attachment is a single pixel. Give it a finger-sized target.
  await p.addStyleTag({content:'.chat-photo > img.photo { width:80px;height:80px }'});
  await p.locator('[data-bubble].chat-photo').first().tap();
  const preview=p.locator('.chat-photo-preview[open]');
  await preview.waitFor();
  await swipe(60,300);
  assert.equal(await preview.count(),1);
  await p.goBack();
  await preview.waitFor({state:'detached'});
  assert.equal(await p.locator('#thread').count(),1);
  await swipe(70,320);
  assert.equal(await p.locator('#thread').count(),1);
  await p.goBack();
  await p.locator('#dock [data-go=messages].selected').waitFor();
  await swipe(70,320);
  assert.equal(await p.locator('#dock [data-go=messages].selected').count(),1);
  await p.goBack();
  await p.locator('.desktop-view').waitFor();
  await p.goBack();
  assert.equal(await p.locator('.desktop-view').count(),1);
  await p.evaluate(()=>globalThis.go('备忘录'));
  await p.locator('[data-action=newNote]').tap();
  const editor=p.locator('dialog.notes-editor[open]');
  await editor.locator('textarea').fill('draft for swipe');
  const box=await editor.boundingBox();
  await swipe(box.x+15,box.y+12);
  const discard=p.locator('dialog[data-phone-question=confirm][open]');
  assert.equal(await discard.count(),0);
  assert.equal(await editor.locator('textarea').inputValue(),'draft for swipe');
  await p.goBack();
  await discard.locator('[value=cancel]').tap();
  assert.equal(await editor.locator('textarea').inputValue(),'draft for swipe');
});
