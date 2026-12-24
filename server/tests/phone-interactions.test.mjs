import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {chromium} from 'playwright';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

let browser;
before(async()=>{browser=await chromium.launch()});
after(async()=>{await browser?.close()});

async function open(t){
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[])});
  await page.route(/^https?:/,route=>route.abort());
  await page.addInitScript(seed=>{
    globalThis.snowPhoneTestPreview=true;
    seed.settings.systemLanguage='zh-CN';
    const char=seed.roles[0];
    Object.assign(char,{remark:'Former alias',nickname:'Nickname'});
    seed.posts=Array.from({length:7},(_,i)=>({id:'p'+i,author:char.id,text:'post '+i,
      photo:i<4?seed.messages[1].photo:'',comments:[]}));
    localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(seed));
  },fixture);
  await page.goto(new URL('../../小手机.html',import.meta.url).href);
  await page.locator('#dock [data-go=messages]').waitFor();
  return page;
}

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
