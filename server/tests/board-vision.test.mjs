import assert from 'node:assert/strict';
import test from 'node:test';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {createCore} from '../dist/core/app.js';
import {openAccount,origin} from './web-account-fixture.mjs';
import {mock} from './sdk-provider.mjs';
import {zipSync,strToU8} from 'fflate';

async function phone(t,behavior4=true,quotedReply){
  const packets=[];
  const {page,authority,failures}=await openAccount(t,{user:{name:'Synthetic'},roles:[{id:'a',name:'Alex',permissions:{}}],
    messages:[],settings:{systemLanguage:'zh-CN',behavior4,...quotedReply&&{replies2:true,maxReplies:4}}},html=>probePhone(html,'globalThis.fixture={go,state,readImages:modelRequestsApi.chatImages};'),options=>{
    const models=options.repository,base='https://provider.example/v1/',protocol='openai-compatible';
    models.approve(base,0);
    models.activate(models.save({base,key:'synthetic',label:'Local',model:'Test',protocol,parameters:{}},1),2);
    return createCore({...options,chat:{...options.chat,transport:async(_,request)=>{
      assert.ok(request.beforeSend());
      const packet=JSON.parse(request.body.toString());
      packets.push(packet);
      const schema=packet.tools.find(tool=>tool.function.name==='finish_private_reply').function.parameters.properties;
      const args=quotedReply??{reply:['Received '+packets.length],...(schema.desktopNote&&{desktopNote:'About rehearsal '+packets.length}),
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

test('a single response binds each quote to the exact queued user bubble, including after reload',async t=>{
  const reply=['Dinner sounds great.','Rest a little.','I missed you.','All day.'];
  const {page,q,enter,packets,failures}=await phone(t,true,{reply,quotes:[
    {index:2,refs:['m3']},{index:0,refs:['m2','m3']},{index:1,refs:['m1']},{index:0,refs:['m1']}]});
  await enter();
  const input=q('#chatForm textarea[name=message]');
  for(const text of ['I am tired.','Hot pot tonight?']){
    await input.fill(text);
    await input.press('Enter');
  }
  await input.fill('Did you miss me?');
  await q('#chatForm .chat-send').click();
  const check=async()=>{
    await q('#thread').getByText('All day.',{exact:true}).waitFor({timeout:10000});
    const answers=q('#thread .char-bubble');
    assert.equal(await answers.count(),4);
    assert.deepEqual(await answers.locator('blockquote').allTextContents(),['Hot pot tonight?','I am tired.','Did you miss me?']);
    assert.equal(await answers.last().locator('blockquote').count(),0);
    await answers.first().locator('blockquote').click();
    await q('#thread .mine[data-part="1"].source-flash').waitFor({timeout:2000});
  };
  await check();
  await page.reload({waitUntil:'networkidle'});
  await enter();
  await check();
  assert.equal(packets.length,1);
  const tool=packets[0].tools.find(t=>t.function.name==='finish_private_reply').function;
  assert.match(tool.parameters.properties.quotes.description,/m1, m2, m3/);
  assert.match(tool.description,/each reply bubble/i);
  assert.deepEqual(failures,[]);
});

test('regeneration replaces the previous quote and persists only the selected bubble',async t=>{
  const args={reply:['First answer'],quotes:[{index:0,refs:['m1']}]};
  const {page,q,enter,packets,failures}=await phone(t,true,args);
  await enter();
  const input=q('#chatForm textarea[name=message]');
  await input.fill('First point');
  await input.press('Enter');
  await input.fill('Second point');
  await q('#chatForm .chat-send').click();
  const answer=q('#thread .char-bubble');
  await answer.getByText('First answer',{exact:true}).waitFor();
  assert.deepEqual(await answer.locator('blockquote').allTextContents(),['First point']);
  args.reply=['New answer'];
  args.quotes=[{index:0,refs:['m2','m1']},{index:0,refs:['m1']}];
  await answer.getByText('First answer',{exact:true}).click();
  await q('[data-message=regen]').click();
  const check=async()=>{
    await answer.getByText('New answer',{exact:true}).waitFor({timeout:10000});
    assert.equal(await answer.count(),1);
    assert.deepEqual(await answer.locator('blockquote').allTextContents(),['Second point']);
  };
  await check();
  await page.reload({waitUntil:'networkidle'});
  await enter();
  await check();
  assert.equal(packets.length,2);
  assert.deepEqual(failures,[]);
});

test('a photo is a private turn with actual image bytes',async t=>{
  const {page,q,enter,image,packets}=await phone(t);
  await enter();
  await q('[data-action=extras]').click();
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),q('[data-extra="图片"]').click()]);
  await picker.setFiles(image);
  await q('#thread .chat-photo').waitFor();
  assert.equal(packets.length,0);
  assert.equal(await q('.chat-staged .chat-photo').count(),1);
  await q('#chatForm .chat-send').click();
  await q('#thread').getByText('Received 1',{exact:true}).waitFor();
  assert.equal(packets.length,1);
  assert.match(JSON.stringify(packets[0].messages),/data:image\/jpeg;base64,\/9j/);
});

function samplePdf(){
  const stream='BT /F1 12 Tf 30 100 Td (Synthetic PDF text) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
  let data='%PDF-1.4\n',xref='xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((value,i)=>{
    xref+=String(data.length).padStart(10,'0')+' 00000 n \n';
    data+=(i+1)+' 0 obj\n'+value+'\nendobj\n';
  });
  return Buffer.from(data+xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+data.length+'\n%%EOF');
}

test('document queue extracts PDF and DOCX locally and rejects unreadable files',async t=>{
  const {page,q,enter,packets,failures}=await phone(t);
  await enter();
  const pick=async(name,buffer)=>{
    await q('[data-action=extras]').click();
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),q('[data-extra="文件"]').click()]);
    await picker.setFiles({name,mimeType:'application/octet-stream',buffer});
    await page.waitForFunction(()=>!globalThis.document.querySelector('#chatForm').dataset.reading);
  };
  const input=q('#chatForm textarea[name=message]');
  await input.fill('Unsent draft');
  await pick('bad.txt',Buffer.from([255,255,0]));
  assert.equal(await input.inputValue(),'Unsent draft');
  await input.fill('');
  assert.match(await q('#extraStatus').innerText(),/UTF-8/);
  assert.equal(await q('.chat-staged .bubble').count(),0);
  await page.evaluate(()=>{
    const read=globalThis.File.prototype.arrayBuffer;
    globalThis.File.prototype.arrayBuffer=async function(){
      if(this.name==='sample.pdf')await new Promise(resolve=>{globalThis.releasePdf=resolve;});
      return read.call(this);
    };
  });
  const pendingPdf=pick('sample.pdf',samplePdf());
  await page.waitForFunction(()=>!!globalThis.releasePdf);
  const locked=await input.evaluate(node=>node.readOnly);
  await page.evaluate(()=>globalThis.releasePdf());
  await pendingPdf;
  assert.equal(locked,true);
  assert.equal(await input.isEditable(),true);
  assert.equal(await q('.chat-staged .bubble').count(),1,await q('#extraStatus').innerText());
  await q('.chat-staged .bubble').click();
  assert.match(await q('.chat-attachment-preview').innerText(),/Synthetic PDF text/);
  await q('[data-message=close]').click();
  const xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Synthetic Word text</w:t></w:r></w:p></w:body></w:document>';
  await pick('sample.docx',Buffer.from(zipSync({'word/document.xml':strToU8(xml)})));
  assert.equal(await q('.chat-staged .bubble').count(),2,await q('#extraStatus').innerText());
  await pick('remove.txt',Buffer.from('Do not send this'));
  await q('.chat-staged .bubble').last().click();
  await q('dialog.message-dialog [data-message=delete]').click();
  await q('dialog[data-phone-question=confirm] [value=accept]').click();
  await q('dialog.message-dialog[open]').waitFor({state:'hidden'});
  assert.equal(await q('.chat-staged .bubble').count(),2);
  assert.equal(packets.length,0);
  await q('#chatForm .chat-send').click();
  await q('#thread').getByText('Received 1',{exact:true}).waitFor({timeout:6000});
  assert.equal(packets.length,1);
  assert.match(JSON.stringify(packets[0].messages),/Synthetic PDF text.*Synthetic Word text/);
  assert.doesNotMatch(JSON.stringify(packets[0]),/Do not send this|remove\.txt/);
  assert.deepEqual(failures,[]);
});

test('photos, camera, file and text wait in order for a single private send',async t=>{
  const {page,q,enter,image,packets,failures}=await phone(t);
  await enter();
  const input=q('#chatForm textarea[name=message]');
  const pick=async(label,file)=>{
    await q('[data-action=extras]').click();
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),q('[data-extra="'+label+'"]').click()]);
    await picker.setFiles(file);
  };
  await input.fill('Before the photos');
  await pick('图片',[image,{...image,name:'second.png'}]);
  await q('.chat-staged .chat-photo').nth(1).waitFor({timeout:3000});
  await pick('图片',Array.from({length:5},(_,i)=>({...image,name:i+'.png'})));
  await q('#extraStatus').filter({hasText:/6/}).waitFor({timeout:3000});
  assert.equal(await q('.chat-staged .chat-photo').count(),2);
  await pick('拍摄',image);
  await q('.chat-staged .chat-photo').nth(2).waitFor({timeout:3000});
  await pick('文件',{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic document body')});
  await q('.chat-staged').getByText(/notes\.txt/).waitFor({timeout:3000});
  assert.equal(packets.length,0);
  await input.fill('After the file');
  await q('#chatForm .chat-send').click();
  await q('#thread').getByText('Received 1',{exact:true}).waitFor({timeout:6000});
  assert.equal(packets.length,1);
  const packet=JSON.stringify(packets[0].messages);
  assert.equal(packet.match(/data:image\/jpeg;base64,/g)?.length,3);
  assert.match(packet,/Synthetic document body/);
  assert.match(packet,/Before the photos.*notes\.txt.*After the file/);
  assert.equal(await q('.chat-staged .bubble').count(),0);
  await page.reload({waitUntil:'networkidle'});
  await enter();
  assert.equal(await q('#thread .chat-photo').count(),3);
  const retry=await page.evaluate(async()=>{
    const {state,readImages}=globalThis.fixture;
    const message=state.messages.find(m=>m.attachments?.length);
    return readImages(message).then(images=>images.length).catch(error=>error.message);
  });
  await q('#thread .chat-photo').first().click();
  await q('dialog.chat-photo-preview[open] img').waitFor({timeout:3000});
  await q('[data-preview-favorite]').click();
  await q('[data-preview-favorite][aria-pressed=true]').waitFor({timeout:3000});
  await q('[data-preview-close]').click();
  await q('#thread .chat-photo').nth(1).click();
  assert.equal(await q('[data-preview-favorite]').getAttribute('aria-pressed'),'false',String(retry));
  await q('[data-preview-favorite]').click();
  await q('[data-preview-favorite][aria-pressed=true]').waitFor({timeout:3000});
  await q('[data-preview-close]').click();
  await page.reload({waitUntil:'networkidle'});
  await enter();
  const photos=await page.evaluate(()=>Object.values(globalThis.fixture.state.couples.a.keepsakes).map(row=>row.photo));
  assert.equal(photos.length,2);
  assert.ok(photos.every(photo=>/^(snow-phone|nellie)-media:/.test(photo)));
  assert.equal(new Set(photos).size,2);
  assert.equal(retry,3);
  assert.deepEqual(failures,[]);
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
