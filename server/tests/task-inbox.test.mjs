import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {after,before,test} from 'node:test';
import {chromium} from 'playwright';
import {taskInbox} from '../src/core/task-inbox.ts';

let browser;
before(async()=>{browser=await chromium.launch()});
after(async()=>{await browser?.close()});
const root='/api/v1/b2/';
const chat=root+'private-chat';
const speech=root+'voice/tts';
const image=root+'image/generate';
const stream='text/event-stream; charset=utf-8';
const event=(name,data)=>'event: '+name+'\r\ndata: '+JSON.stringify(data)+'\r\n\r\n';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN5sAAAAASUVORK5CYII=';
const secret='synthetic-private-field';
test('recovered chat error explains confirmed writes and pending receipts without exposing tool payloads',async t=>{
  const {page,add,show,panel,confirm}=await setup(t);
  await page.addScriptTag({content:readFileSync(new URL('../../frontend/turn-actions.js',import.meta.url),'utf8')});
  await page.evaluate(()=>{globalThis.snowAgentNotice=globalThis.createTurnActions({voiceAddressText:cn=>cn}).agentNotice;});
  const agentState={partial:true,model:'completed',steps:[
    {state:'completed',write:true,tool:secret},{state:'unknown',reason:'receipt_missing',write:true,tool:secret}]};
  await add(chat,null,{type:stream,body:event('error',{code:'tool_failed',agentState})});
  await show();
  assert.match(await panel.innerText(),/部分完成.*已完成.*未确认/);
  await confirm();
  await add(chat,{error:{code:'tool_failed',agentState:{model:'completed',reason:'declined',
    steps:[{state:'denied',reason:'declined',tool:secret}]}}},{status:409});
  await show();
  assert.match(await panel.innerText(),/已拒绝/);
  assert.doesNotMatch(await panel.innerText(),/结果未确认/);
});
async function setup(t,lang='zh-CN'){
  const context=await browser.newContext({viewport:{width:320,height:530},isMobile:true,hasTouch:true,colorScheme:'dark'});
  t.after(()=>context.close());
  const requests=[],errors=[];
  await context.route('**/*',route=>{requests.push(route.request().url());return route.abort()});
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<html lang="'+lang+'"><meta name="viewport" content="width=device-width"><body><input id="draft"></body></html>');
  await page.addScriptTag({content:taskInbox});
  await page.evaluate(()=>{globalThis.answers=[];globalThis.document.querySelector('input').focus()});
  const add=(path,value,overrides={})=>page.evaluate(task=>{
    void globalThis.snowTaskInbox(task).then(ok=>globalThis.answers.push(ok));
  },{id:randomUUID(),path,status:200,body:JSON.stringify(value),type:'application/json; charset=utf-8',
    context:{apiKey:secret,message:secret},...overrides});
  const answers=()=>page.evaluate(()=>globalThis.answers);
  const toggle=page.locator('[data-inbox-open]');
  const panel=page.getByRole('dialog');
  const list=panel.locator('[data-inbox-item]');
  const show=async(index=0)=>{
    if(!await panel.isVisible())await toggle.click();
    await list.nth(index).click();
    assert.equal(await panel.evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().right<=globalThis.innerWidth),true);
    assert.doesNotMatch(await panel.innerText(),new RegExp(secret));
  };
  const confirm=()=>panel.locator('[data-inbox-confirm]').click();
  t.after(()=>{assert.deepEqual(errors,[]);assert.deepEqual(requests,[])});
  return {page,add,answers,toggle,panel,list,show,confirm};
}

test('account diagnostics show only the outcome, count or transcript',async t=>{
  const {add,show,confirm,panel}=await setup(t);
  for(const [path,data,expected] of [
    ['probe',{localStatus:200,reply:secret},'连接测试成功'],
    ['draft-models',{models:[secret,secret]},'2 项'],
    ['voice/catalog',{items:[{id:secret}]},'1 项'],
    ['voice/stt/test',{text:'合成测试'},'合成测试']
  ]){
    await add(root+path,{...data,detail:secret});
    await show();
    assert.ok((await panel.innerText()).includes(expected));
    await confirm();
  }
});

test('inbox keeps one pending row per task and requires explicit confirmation after viewing',async t=>{
  const {page,add,answers,toggle,panel,list,show,confirm}=await setup(t);
  const id=randomUUID(),text='<img src="https://invalid.test/x"> 原文\n'+'雪'.repeat(180);
  await add(root+'language/character-diary',{text,detail:{token:secret}},{id});
  await add(root+'language/character-diary',{text:secret},{id});
  await add(root+'voice/stt',{text:'第二条'});
  assert.deepEqual(await answers(),[]);
  assert.equal(await page.evaluate(()=>globalThis.document.activeElement.id),'draft');
  await toggle.click();
  assert.equal(await list.count(),2);
  await show();
  assert.equal(await panel.getByText(/<img/).textContent(),text);
  assert.equal(await panel.locator('img').count(),0);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.deepEqual(await answers(),[]);
  await show();
  await panel.locator('[data-inbox-confirm]').evaluate(b=>b.click());
  assert.deepEqual(await answers(),[]);
  await confirm();
  assert.deepEqual(await answers(),[true,true]);
  await show();
  assert.match(await panel.innerText(),/第二条/);
  await confirm();
  assert.deepEqual(await answers(),[true,true,true]);
  assert.equal(await toggle.count(),0);
});

test('SSE exposes only a complete final reply, never tool events, withdrawn bubbles or diagnostics',async t=>{
  const {add,panel,show,confirm}=await setup(t,'en');
  const prefix=event('delta',{text:secret})+event('tool_request',{arguments:{note:secret}});
  await add(chat,null,{type:stream,body:prefix+event('done',{detail:secret,reply:{bubbles:['First',secret,'Last'],
    chatActions:{retract:[1],receipt:secret},musicAction:{title:secret}}})});
  await add(chat,null,{type:stream,body:prefix+event('error',{code:'tool_timed_out',detail:secret,billing:'unknown'})});
  await add(chat,null,{type:stream,body:prefix+'event: done\ndata: {"text":"'+secret+'"}'});
  await add(root+'language/character-diary',null,{type:stream,body:prefix+event('done',{text:'Final only'})});
  for(const expected of [/First\s+Last/,/confirm|unknown/i,/incomplete|confirm/i,/Final only/]){
    await show();
    assert.match(await panel.innerText(),expected);
    await confirm();
  }
});

test('a large memory library and a complete stream fit the gateway byte limit without exposing raw fields',async t=>{
  const {page,panel,show,confirm}=await setup(t);
  await page.evaluate(({chat,stream,secret})=>{
    const limit=32*1024*1024;
    const add=(id,path,type,body)=>{void globalThis.snowTaskInbox({id,path,type,status:200,body})};
    const text=secret.padEnd(16000,'x');
    const items=Array.from({length:1050},(_,id)=>({id,text}));
    add('library','/api/v1/business/memory/action','application/json',JSON.stringify({items,pending:7}));
    const done='event: done\ndata: {"reply":{"bubbles":["Final text"]}}\n\n';
    const prefix='event: tool_request\ndata: {"note":"'+secret;
    const suffix='"}\n\n'+done;
    const fits=prefix.padEnd(limit-suffix.length,'x')+suffix;
    add('stream',chat,stream,fits);
    add('over',chat,stream,fits.replace(secret,'雪'+secret.slice(1)));
  },{chat,stream,secret});
  for(const expected of [/1050[\s\S]*7/,/Final text/,/无法安全显示/]){
    await show();
    assert.match(await panel.innerText(),expected);
    await confirm();
  }
});

test('inline media respects the decoded 8 MiB image and 10 MiB speech limits including padding',async t=>{
  const {page,panel,show,confirm}=await setup(t);
  for(const [path,tag,limit] of [[image,'img',8],[speech,'audio',10]]){
    await page.evaluate(({path,tag,limit})=>{
      for(const extra of [0,1]){
        const bytes=limit*1024*1024+extra;
        const padding=(3-bytes%3)%3;
        const encoded='A'.repeat(Math.ceil(bytes/3)*4-padding)+'='.repeat(padding);
        const data=tag==='img'?{image:'data:image/png;base64,'+encoded}:{mime:'audio/mpeg',audio:encoded};
        void globalThis.snowTaskInbox({id:tag+extra,path,type:'application/json',status:200,body:JSON.stringify(data)});
      }
    },{path,tag,limit});
    await show();
    assert.equal(await panel.locator(tag).count(),1);
    await confirm();
    await show();
    assert.equal(await panel.locator(tag).count(),0);
    assert.match(await panel.innerText(),/无法安全显示/);
    await confirm();
  }
});

test('only inline raster and audio responses render, media is never autoplayed or fetched externally',async t=>{
  const {add,panel,show,confirm}=await setup(t);
  await add(image,{image:png,detail:secret});
  await add(speech,{audio:'SUQzBAAAAAAA',mime:'audio/mpeg'});
  await add(image,{image:'https://invalid.test/'+secret});
  await add(image,{image:'data:image/svg+xml;base64,PHN2Zy8+'});
  await add(speech,{audio:'https://invalid.test/play',mime:'audio/mpeg'});
  await show();
  await panel.locator('img').evaluate(el=>el.decode());
  await confirm();
  await show();
  assert.deepEqual(await panel.locator('audio').evaluate(a=>[a.controls,a.autoplay,a.paused]),[true,false,true]);
  await confirm();
  for(let i=0;i<3;i++){
    await show();
    assert.equal(await panel.locator('img,audio,iframe,object,a').count(),0);
    await confirm();
  }
});

test('memory exposes counts only, errors and unknown contracts do not echo server payloads',async t=>{
  const {add,panel,show,confirm}=await setup(t);
  await add('/api/v1/business/memory/action',{pending:7,logs:[{injected:[secret]}],items:[{text:secret}],settings:{key:secret}});
  await add(root+'account-organize',{ok:true,detail:secret});
  await add(chat,{error:{code:'tool_state_conflict',detail:secret},text:secret},{status:409});
  await add(root+'settings',{text:secret});
  await add(root+'language/character-diary',{text:JSON.stringify({apiKey:secret})});
  await add(chat,null,{body:'{"debug":"'+secret+'"'});
  for(const expected of [/7/,/整理/,/确认|冲突|变化/,/查看|显示|识别/,/查看|显示|识别/,/查看|显示|识别|确认/]){
    await show();
    assert.match(await panel.innerText(),expected);
    await confirm();
  }
});

test('scene previews show public fields, phone counts and reading replies without acting on the content',async t=>{
  const {add,show,panel,confirm}=await setup(t);
  const language=root+'language/';
  const fenced=value=>'\x60\x60\x60json\n'+JSON.stringify(value)+'\n\x60\x60\x60';
  const posts=[{name:'林',text:'今天下雪',bio:secret,handle:secret,comments:[secret]}];
  await add(language+'forum-generate',{text:JSON.stringify(posts)});
  await add(language+'forum-generate',{text:fenced({posts})});
  await add(language+'phone-sync',{text:fenced({photos:[{title:secret,prompt:secret}],chats:[{messages:[secret]}],
    books:[{title:secret},{annotation:secret}],refs:[secret],funds:{cash:secret}})});
  await add(language+'book-discussion',{text:'关于这一段的讨论'});
  await add(language+'book-discussion',{text:fenced({answer:'共读回复',excerpt:secret,anchor:secret})});
  await add(language+'moment-update-with-image',{text:fenced({text:'动态正文',imageDescription:secret})});
  await add(language+'delivery-shops',{text:JSON.stringify([{name:'小店',category:'早餐',description:secret,
    menu:[{name:'面包',description:secret,price:9.5}]}])});
  await add(language+'shopping-recommendation',{text:JSON.stringify([{title:'小灯',description:secret,price:12.45}])});
  for(const expected of [/林[\s\S]*今天下雪/,/林[\s\S]*今天下雪/,/照片\D+1[\s\S]*书籍\D+2/,
      /关于这一段的讨论/,/共读回复/,/动态正文/,/小店[\s\S]*面包[\s\S]*9\.50/,/小灯[\s\S]*12\.45/]){
    await show();
    assert.match(await panel.innerText(),expected);
    assert.equal(await panel.locator('img,audio,iframe,object,a').count(),0);
    await confirm();
  }
});

test('hidden instructions, scheduled and superseded results and unknown envelopes stay private',async t=>{
  const {add,show,panel,confirm}=await setup(t,'en');
  const rows=[
    ['unknown',secret],['chat-image-scene',secret],['desktop-note-plan',JSON.stringify({text:secret,publishAt:'23:59'})],
    ['together-invite-generate',JSON.stringify({answer:secret})],['character-diary',JSON.stringify({answer:secret})],
    ['character-diary','\x60\x60\x60json\n{"text":"'+secret+'"}\n\x60\x60\x60'],
    ['moment-update-with-image','\x60\x60\x60json\n{"text":"'+secret+'"}'],
    ['moment-update-with-image',JSON.stringify({text:JSON.stringify({prompt:secret})})],
    ['phone-sync',JSON.stringify({text:secret,debug:[secret]})],
    ['forum-generate',JSON.stringify(Array(21).fill({name:'A',text:secret}))],
    ['book-discussion',secret,{context:{superseded:true}}]
  ];
  for(const [scene,text,overrides] of rows)await add(root+'language/'+scene,{text},overrides);
  for(let i=0;i<rows.length;i++){
    await show();
    assert.match(await panel.innerText(),/original app|newer attempt/i);
    await confirm();
  }
});

test('page departure releases pending views without acknowledgement, restore requires verified account event',async t=>{
  const {page,add,answers,toggle,panel,show}=await setup(t);
  const fire=name=>page.evaluate(type=>globalThis.dispatchEvent(new Event(type)),name);
  await add(speech,{audio:'SUQzBAAAAAAA',mime:'audio/mpeg'});
  await show();
  await fire('pagehide');
  assert.deepEqual(await answers(),[false]);
  assert.equal(await toggle.count(),0);
  assert.equal(await panel.count(),0);
  await fire('pageshow');
  await add(chat,{reply:{bubbles:['late']}});
  assert.deepEqual(await answers(),[false,false]);
  await fire('snow-account-restored');
  await add(chat,{reply:{bubbles:['restored']}});
  await show();
  assert.match(await panel.innerText(),/restored/);
  await fire('snow-account-closed');
  await fire('snow-account-restored');
  await add(chat,{reply:{bubbles:['stale']}});
  assert.deepEqual(await answers(),[false,false,false,false]);
  assert.equal(await toggle.count(),0);
});

test('a new result does not replace the open detail or acknowledge a different task',async t=>{
  const {page,add,answers,panel,show,confirm}=await setup(t,'en-US');
  await page.emulateMedia({colorScheme:'light'});
  await add(root+'language/character-diary',{text:'Read this first'});
  await show();
  await add(root+'account-wake',{message:{text:'Read this second',role:secret},detail:secret});
  assert.match(await panel.innerText(),/Read this first/);
  assert.doesNotMatch(await panel.innerText(),/second/);
  assert.equal(await panel.evaluate(el=>globalThis.getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
  await confirm();
  assert.deepEqual(await answers(),[true]);
  await show();
  assert.match(await panel.innerText(),/Read this second/);
  await confirm();
  assert.deepEqual(await answers(),[true,true]);
});

test('the isolated inbox keeps its own frosted toggle and dialog with a solid fallback',async t=>{
  const {add,toggle,panel,page}=await setup(t);
  for(const css of ['base','overrides']){
    await page.addStyleTag({content:readFileSync(new URL('../../frontend/'+css+'.css',import.meta.url),'utf8')});
  }
  await add(root+'probe',{localStatus:200});
  await toggle.click();
  for(const el of [toggle,panel]){
    const styles=await el.evaluate(node=>{
      const css=globalThis.getComputedStyle(node);
      return [css.backdropFilter,css.backgroundColor];
    });
    assert.match(styles[0],/blur\(12px\)/);
    assert.match(styles[1],/^rgba/);
  }
  await page.emulateMedia({forcedColors:'active'});
  assert.equal(await panel.evaluate(node=>globalThis.getComputedStyle(node).backdropFilter),'none');
});
