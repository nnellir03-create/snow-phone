import assert from 'node:assert/strict';
import test from 'node:test';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {createCore} from '../dist/core/app.js';
import {openAccount,origin} from './web-account-fixture.mjs';
import {mock} from './sdk-provider.mjs';

async function phone(t,behavior4=true){
  const packets=[];
  const {page,authority,failures}=await openAccount(t,{user:{name:'Synthetic'},roles:[{id:'a',name:'Alex',permissions:{}}],
    messages:[],settings:{systemLanguage:'zh-CN',behavior4}},html=>probePhone(html,'globalThis.fixture={go};'),options=>{
    const models=options.repository,base='https://provider.example/v1/',protocol='openai-compatible';
    models.approve(base,0);
    models.activate(models.save({base,key:'synthetic',label:'Local',model:'Test',protocol,parameters:{}},1),2);
    return createCore({...options,chat:{...options.chat,transport:async(_,request)=>{
      assert.ok(request.beforeSend());
      const packet=JSON.parse(request.body.toString());
      packets.push(packet);
      const schema=packet.tools.find(tool=>tool.function.name==='finish_private_reply').function.parameters.properties;
      const args={reply:['Received '+packets.length],...(schema.desktopNote&&{desktopNote:'About rehearsal '+packets.length}),
        ...(schema.stickerIndex&&{stickerIndex:0})};
      return new Response(mock(protocol,true,true,false,{name:'finish_private_reply',id:'reply-'+packets.length,args}),
        {headers:{'content-type':'text/event-stream'}});
    }}});
  });
  const q=s=>page.locator(s);
  await page.goto(origin,{waitUntil:'networkidle'});
  const png=await page.evaluate(()=>{
    const canvas=globalThis.document.createElement('canvas');
    canvas.getContext('2d').fillRect(12,12,80,80);
    return canvas.toDataURL().split(',')[1];
  });
  const image={name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')};
  const enter=async()=>{
    await q('#dock [data-go=messages]').click();
    await q('[data-go=chat][data-role=a]').click();
  };
  return {page,q,enter,image,packets,repo:authority.repo,failures};
}

// Similar rehearsal updates become eligible again once their reference window expires.
function nextRehearsal(t,repo){
  let offset=0;
  t.mock.method(repo.life,'noteNow',()=>Date.now()+offset);
  return ()=>{offset+=8*86400000;};
}

test('the desktop character can leave one distinct contextual note per eligible turn without extra requests',async t=>{
  const {page,q,enter,packets,repo,failures}=await phone(t);
  const advance=nextRehearsal(t,repo);
  await enter();
  for(let n=1;n<=3;n++){
    await q('#chatForm textarea[name=message]').fill('Rehearsal '+n);
    await q('#chatForm .chat-send').click();
    await q('#thread').getByText('Received '+n,{exact:true}).waitFor();
    const notes=repo.life.read().collections['desktop-note'];
    assert.equal(notes.length,n);
    assert.equal(new Set(notes.map(row=>row.payload.sourceTurn)).size,n);
    assert.deepEqual(notes.map(row=>row.payload.text),Array.from({length:n},(_,i)=>'About rehearsal '+(n-i)));
    advance();
    if(n===2){await page.reload({waitUntil:'networkidle'});await enter();}
  }
  assert.equal(packets.length,3);
  assert.deepEqual(failures,[]);
});

test('a cooling board leaves later chat replies intact without offering another note',async t=>{
  const {q,enter,packets,repo,failures}=await phone(t);
  await enter();
  for(let n=1;n<=3;n++){
    await q('#chatForm textarea[name=message]').fill('Rehearsal '+n);
    await q('#chatForm .chat-send').click();
    await q('#thread').getByText('Received '+n,{exact:true}).waitFor();
    assert.deepEqual(repo.life.read().collections['desktop-note'].map(r=>r.payload.text),['About rehearsal 1']);
  }
  assert.equal(packets.length,3);
  assert.deepEqual(failures,[]);
});

test('the board is available even when app tools are off',async t=>{
  const {q,enter,packets,repo}=await phone(t,false);
  await enter();
  await q('#chatForm textarea[name=message]').fill('We finished the rehearsal!');
  await q('#chatForm .chat-send').click();
  await q('#thread').getByText('Received 1',{exact:true}).waitFor();
  assert.equal(packets.length,1);
  assert.equal(repo.life.read().collections['desktop-note'][0].payload.text,'About rehearsal 1');
});

test('a photo is a private turn with actual image bytes',async t=>{
  const {page,q,enter,image,packets}=await phone(t);
  await enter();
  await q('[data-action=extras]').click();
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),q('[data-extra="图片"]').click()]);
  await picker.setFiles(image);
  await q('#thread .chat-photo').waitFor();
  await q('#thread').getByText('Received 1',{exact:true}).waitFor();
  assert.equal(packets.length,1);
  assert.match(JSON.stringify(packets[0].messages),/data:image\/jpeg;base64,\/9j/);
});

for(const mode of ['single','staged','double','limit'])test('sent stickers are visible and the character can choose a named sticker, mode='+mode,async t=>{
  const staged=mode==='staged'||mode==='limit';
  const {page,q,image,packets,failures}=await phone(t);
  await page.evaluate(()=>globalThis.fixture.go('stickerManagement'));
  await q('#stickers').setInputFiles(image);
  const field=q('[data-sticker-name="0"]');
  await field.fill('Wave');
  await field.blur();
  await q('#stickerStatus').filter({hasText:/名称已保存|Name saved/}).waitFor();
  const open=()=>page.evaluate(()=>globalThis.fixture.go('chat','a'));
  await open();
  if(staged){
    const input=q('#chatForm textarea[name=message]');
    await input.fill('How does this look?');
    await input.press('Enter');
  }
  const add=async()=>{
    await q('[data-action=extras]').click();
    await q('[data-extra="表情包"]').click();
    const choice=q('.chat-sticker-tray button').first();
    if(mode==='double')await choice.evaluate(button=>{button.click();button.click();});
    else await choice.click();
  };
  await add();
  if(staged){
    for(let i=1;i<(mode==='limit'?7:2);i++)await add();
    if(mode==='limit')assert.match(await q('#extraStatus').innerText(),/6/);
    await q('#chatForm .chat-send').click();
  }
  await q('#thread').getByText('Received 1',{exact:true}).waitFor();
  assert.equal(packets.length,1);
  assert.equal(JSON.stringify(packets[0].messages).match(/data:image\/jpeg;base64,/g)?.length,mode==='limit'?6:staged?2:1);
  if(mode==='double')assert.equal(await q('#thread .chat-sticker:not(.from-role)').count(),1);
  await q('#thread .chat-sticker.from-role').waitFor();
  await page.reload({waitUntil:'networkidle'});
  await open();
  assert.equal(await q('#thread .chat-sticker.from-role').getAttribute('alt'),'Wave');
  assert.deepEqual(failures,[]);
});

test('the account board displays the daily count without a manual generation button',async t=>{
  const {page,q,packets}=await phone(t);
  await page.evaluate(()=>globalThis.fixture.go('desktopBoard'));
  await q('.desktop-board').waitFor();
  assert.equal(await q('[data-action=desktopNote]').count(),0);
  assert.match(await q('.desktop-board').innerText(),/(?:今日留言|Notes today) 0(?!\s*\/)/);
  assert.equal(packets.length,0);
});

test('ordinary descriptions and unrelated refusals do not silence current or later desktop notes',async t=>{
  const {q,enter,repo,failures}=await phone(t);
  const advance=nextRehearsal(t,repo);
  await enter();
  for(const [index,text] of ["I don't need coffee.",'今天特别开心！','Rehearsal went really well.'].entries()){
    await q('#chatForm textarea[name=message]').fill(text);
    await q('#chatForm .chat-send').click();
    await q('#thread').getByText('Received '+(index+1),{exact:true}).waitFor();
    advance();
  }
  assert.deepEqual(repo.life.read().collections['desktop-note'].map(r=>r.payload.text),['About rehearsal 3','About rehearsal 2','About rehearsal 1']);
  assert.deepEqual(failures,[]);
});

test('the desktop board preserves privacy, read-only and direct refusals',async()=>{
  const {boardPrivacyBoundary}=await import('../dist/core/tool-selection.js');
  for(const text of ['特别开心，想给你留言。',"I don't need coffee.",'别忘了音乐会。'])
    assert.equal(boardPrivacyBoundary(text),false,text);
  for(const text of ['别再留言了。','不要给我留言。','不要记录','只读','这是隐私。','不要。','算了。',
    'Please do not leave a note.','Do not record this.','Keep this private.','Read only.',"Don't.",'No.'])
    assert.equal(boardPrivacyBoundary(text),true,text);
});
