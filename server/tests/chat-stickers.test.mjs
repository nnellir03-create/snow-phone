/* global fixture */
import {probePhone} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

test('named stickers retain their place in a staged turn and private replies use only enabled labels',async t=>{
  const {page}=await openAccount(t,{roles:[{id:'a',name:'Person',permissions:{}}],user:{name:'User'},
    messages:[],settings:{systemLanguage:'zh-CN'}},html=>probePhone(html,
    'globalThis.fixture={state,save,go,replyContext,applyChatQuotes};',{
      'chat-submit.js':source=>{
        const call='return replyToPrivateMessage(message);';
        assert.ok(source.includes(call),'sticker fixture must intercept the reply request');
        return source.replace(call,'return render();');
      }}));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>fixture.go('stickerManagement'));
  const pngs=await page.evaluate(()=>Array.from({length:6},(_,i)=>{
    const canvas=globalThis.document.createElement('canvas');
    canvas.width=24+i;
    return canvas.toDataURL().split(',')[1];
  }));
  await page.locator('#stickers').setInputFiles(pngs.map((png,i)=>({
    name:'private-file-'+i+'.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')
  })));
  const field=page.locator('[data-sticker-name="0"]');
  await field.fill('挥手');
  await field.blur();
  await page.locator('#stickerStatus').filter({hasText:/名称已保存|Name saved/}).waitFor();
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>fixture.go('chat','a'));
  const input=page.locator('#chatForm textarea[name=message]');
  await input.fill('Hello');
  await input.press('Enter');
  await page.locator('[data-action=extras]').tap();
  await page.locator('[data-extra="表情包"]').tap();
  const choices=page.locator('.chat-sticker-tray button');
  assert.equal(await choices.count(),6);
  assert.equal(await choices.evaluateAll(buttons=>{
    const rects=buttons.map(b=>b.getBoundingClientRect());
    return rects[0].top===rects[1].top&&rects.at(-1).top>rects[0].top&&
      rects.every(r=>r.width>=44&&r.left>=0&&r.right<=globalThis.innerWidth);
  }),true);
  const choice=choices.first();
  assert.equal(await choice.textContent(),'挥手');
  await choice.tap();
  const order=()=>page.locator('#thread .bubble-text,#thread .chat-sticker').evaluateAll(nodes=>nodes.map(n=>n.alt||n.textContent));
  assert.deepEqual(await order(),['Hello','挥手']);
  await input.fill('Good morning');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  await page.locator('#thread [data-bubble]').first().waitFor();
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>fixture.go('chat','a'));
  assert.deepEqual(await order(),['Hello','挥手','Good morning']);
  const output=await page.evaluate(async()=>{
    const {state,replyContext,applyChatQuotes}=fixture;
    const catalog=(enabled,restricted)=>{
      state.settings.behavior4=enabled;
      return replyContext.stickerCatalog(restricted);
    };
    const rows=['Hello','Morning'].map(text=>({id:crypto.randomUUID(),role:'a',author:'char',text,createdAt:Date.now()}));
    const choice={index:0,name:'挥手'};
    const hidden=catalog(false,false);
    applyChatQuotes(rows,undefined,choice);
    const blocked=rows.at(-1).stickerIndex;
    const restricted=catalog(true,true),allowed=catalog(true,false);
    applyChatQuotes(rows,undefined,{...choice,name:'stale'});
    const stale=rows.at(-1).stickerIndex;
    applyChatQuotes(rows,undefined,choice);
    state.messages.push(...rows);
    return [hidden,blocked,restricted,allowed,stale,rows[0].stickerIndex,await fixture.save()];
  });
  assert.deepEqual(output,[undefined,undefined,undefined,'[[0,"挥手"]]',undefined,undefined,true]);
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>fixture.go('chat','a'));
  assert.deepEqual(await order(),['Hello','挥手','Good morning','Hello','Morning','挥手']);
  await page.locator('.chat-sticker.from-role').waitFor();
  const [user,role]=await page.locator('#thread .chat-sticker').evaluateAll(images=>
    images.map(img=>img.getBoundingClientRect().left));
  assert.ok(user>role);
});

test('editing several bubbles into one retains stickers in sending order after reload',async t=>{
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const {page}=await openAccount(t,{roles:[{id:'a',name:'Person',permissions:{}}],user:{name:'User'},
    messages:[],
    settings:{systemLanguage:'zh-CN',stickers:[image,image],stickerNames:['First','Second']}},html=>probePhone(html,
    'globalThis.fixture={state,go,messageMenu,save};'));
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.ok(await page.evaluate(async()=>{
    fixture.state.messages.push({role:'a',author:'user',text:'Hello\nAgain',createdAt:Date.now(),turnId:crypto.randomUUID(),
      bubbleParts:['Hello','Again'],stickerParts:[[0],[1]]});
    return fixture.save();
  }));
  await page.evaluate(()=>{fixture.go('chat','a');fixture.messageMenu(fixture.state.messages[0]);});
  await page.locator('[data-message=edit]').tap();
  await page.locator('[data-message-edit] textarea').fill('Merged');
  await page.locator('[data-message=commit]').tap();
  await page.locator('#thread').getByText('Merged',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>fixture.save()));
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>fixture.go('chat','a'));
  assert.deepEqual(await page.locator('#thread .bubble-text,#thread .chat-sticker').evaluateAll(nodes=>
    nodes.map(n=>n.alt||n.textContent)),['Merged','First','Second']);
});
