import {probePhone} from '../../tests/phone-fixture.cjs';
import {routeGateway} from './gateway-route.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Agent,request} from 'node:http';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {createCore} from '../dist/core/app.js';
import {accountClient} from '../dist/core/account-page.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {mock} from './sdk-provider.mjs';

const total=5085;
async function archiveFixture(root,promote){
  const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
  const base64=Buffer.from('524946460c000000574156456461746100000000','hex').toString('base64');
  const specials={
    4982:{author:'assistant'},5083:{revoked:true,text:'Withdrawn body'},5082:{text:'<button>Do not render</button>'},
    5081:{photo},5080:{transferCents:1205,text:''},5079:{generatedVoice:{base64,mime:'audio/wav'}},
    5078:{replyToId:'h5083',replyToContent:'Withdrawn body'},5077:{replyToId:'h2',replyToContent:'Available quote'}
  };
  const at=n=>Date.parse('2024-03-09T08:00:00+08:00')+(n-4986)*3600000;
  const messages=Array.from({length:total},(_,i)=>({
    id:'h'+(i+1),role:'a',text:'Archive only '+(i+1),createdAt:at(i+1),
    author:i%60===43?'system':i%2?'char':'user',...specials[i+1]
  }));
  const diaries=[['2024-03-08',4977],['2024-03-09',4990],['2024-03-13',5085]].map(([day,n])=>({
    day,createdAt:at(n)+1800000,text:'Entry after '+n
  }));
  const legacyEntries=[4938,4949].map(n=>({
    date:'2024-03-07',generatedAt:new Date(at(n)+1800000).toISOString(),overallMood:'Bright',messageCount:1,
    periods:[{period:n===4938?'Morning':'Evening',mood:'Happy',content:'Legacy '+n+' <b>literal</b>',messageCount:1,keyphrases:[]}]
  }));
  diaries.unshift({id:'pair',day:'2024-03-07',createdAt:at(4949)+1800000,text:'Two entries',
    periods:legacyEntries.flatMap(e=>e.periods),legacyEntries});
  const early=Array.from({length:15},(_,i)=>{
    const createdAt=at(1)-(15-i)*86400000,generatedAt=new Date(createdAt).toISOString(),day=generatedAt.slice(0,10);
    const periods=[{period:'Evening',mood:'Happy',content:'Earlier '+i}];
    return {id:'early-'+i,day,createdAt,text:'Earlier '+i,periods,legacyEntries:[{date:day,generatedAt,periods}]};
  });
  diaries.unshift(...early);
  const state={user:{name:'Synthetic'},roles:[{id:'a',name:'a',permissions:{},chatDaily:{diaries}},
    {id:'b',name:'b',permissions:{}}],messages,
    settings:{behavior8:true,history:0},desktopNotes:[{roleId:'a',author:'a',text:'Synthetic note',createdAt:Date.now()}]};
  const source=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  const repo=new ProfileRepository(join(root,'source'),join(root,'media'));
  const base=join(root,'base'),target=join(root,'candidate'),live=join(root,'business');
  try{
    await importCandidate(repo,source,()=>{});
    await backupLibrary(repo,base);
    const audit=await auditCandidate(base,source,root);
    assert.deepEqual(audit.blockers,[]);
    assert.equal(repo.conversations.stageAccountHistory(audit.sourceDigest),total);
    const staged=await backupLibrary(repo,target);
    await publishCandidate(live,target,{...audit,...staged});
    if(!promote)return openAuthority(live);
    const {execFile}=await import('node:child_process');
    const {promisify}=await import('node:util');
    const {fileURLToPath}=await import('node:url');
    const snapshotDir=join(root,'verified'),stage=join(root,'stage');
    const account=await openAuthority(live);
    try{await backupLibrary(account.repo,snapshotDir);}finally{account.repo.close();}
    const {stdout}=await promisify(execFile)(process.execPath,[
      fileURLToPath(new URL('../../scripts/promote-account-history.mjs',import.meta.url)),snapshotDir,stage
    ]);
    const report=JSON.parse(stdout);
    assert.equal(report.promoted,total);
    assert.equal(report.switched,false);
    const original=await openAuthority(live);
    try{assert.equal(original.repo.conversations.archivedMessages('a',1).total,total);}finally{original.repo.close();}
    return openAuthority(join(stage,'business'));
  }finally{repo.close()}
}

test('account phone shows imported history and diary notices inline, respecting zero and nonzero private chat windows',t=>exerciseAccount(t,false));
test('promoted account chats show the last sender, page earlier messages and persist owner withdrawals',t=>exerciseAccount(t,true));
async function exerciseAccount(t,promote){
  const root=await realpath(await mkdtemp(join(tmpdir(),'sp-chat-')));
  const authority=await archiveFixture(root,promote),repository=new ConfigRepository(join(root,'models.sqlite3'));
  const base='https://model.example.test/v1/',protocol='openai-compatible';
  repository.approve(base,repository.read().revision);
  const id=repository.save({base,protocol,label:'synthetic',model:'synthetic',key:'fixture-phone-key',parameters:{}},repository.read().revision);
  repository.activate(id,repository.read().revision);
  const packets=[],errors=[],pages=[],submissions=[];
  let failNext=false;
  const transport=async(url,input)=>{
    if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
    const body=JSON.parse(input.body.toString());
    packets.push(body);
    const args=packets.length===4?{reply:['Temporary bubble','Corrected answer'],retract:[0],withdraw:['m2'],
      quotes:[{index:1,refs:['m1','m3']}]}:packets.length===5?{reply:[],withdraw:['m2']}:undefined;
    const response=mock(protocol,body.stream,!!args,false,{id:'c',name:'finish_private_reply',args,text:JSON.stringify({reply:'Synthetic reply'})});
    return new Response(response,{headers:{'content-type':body.stream?'text/event-stream':'application/json'}});
  };
  const origin='https://phone.example',host='phone.example',pool=new Agent({keepAlive:true,maxSockets:3});
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const app=createCore({port:8765,bootstrap:randomUUID(),authority,repository,accountId:randomUUID(),
    accountActive:()=>true,accountClaim:()=>true,chat:{transport,approveAddress:async()=>{}},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  let browser,disposeRoute,deny=false,hold,offlineCapabilities=false;
  t.after(async()=>{
    await disposeRoute?.();await browser?.close();pool.destroy();await app.close();
    await rm(root,{recursive:true,force:true});
  });
  await app.listen({path:socketPath});
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,timezoneId:'Asia/Hong_Kong'});
  disposeRoute=await routeGateway(context,async route=>{
    const info=route.request(),url=new URL(info.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname.endsWith('/private-chat')&&info.method()==='POST'){
      submissions.push(info.postData());
      if(failNext){failNext=false;return route.fulfill({status:503,json:{error:'upstream_connection_failed'}});}
    }
    if(offlineCapabilities&&url.pathname.endsWith('/app-tools/capabilities'))return route.fulfill({status:503,json:{}});
    if(url.pathname==='/account-client.js')return route.fulfill({contentType:'text/javascript',body:accountClient});
    if(url.pathname==='/api/v1/b2/sense')return route.fulfill({json:{paired:false}});
    const headers=await info.allHeaders();
    if(url.pathname==='/api/v1/business/archived-messages'){
      pages.push({role:url.searchParams.get('role'),limit:url.searchParams.get('limit'),generation:headers['x-snow-phone-generation']});
      if(deny)return route.fulfill({status:403,json:{error:'forbidden'}});
    }
    if(url.pathname.endsWith('/settings-session')&&headers.origin===origin&&info.resourceType()==='fetch'){
      Object.assign(headers,{'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty'});
    }
    delete headers['accept-encoding'];
    const result=await new Promise((resolve,reject)=>{
      const req=request({socketPath,agent:pool,path:url.pathname+url.search,method:info.method(),headers:{...headers,host}},res=>{
        const parts=[];res.on('data',data=>parts.push(data));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);req.end(info.postDataBuffer());
    });
    if(result.status>=400)errors.push([url.pathname,result.status]);
    if(url.pathname==='/api/v1/business/archived-messages'&&hold)await hold.promise;
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(info.isNavigationRequest())result.body=probePhone(result.body.toString(),
      'globalThis.fixture={state,applyAccent,applyTransparency,chat:id=>go("chat",id),ready:()=>!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave};');
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(()=>!!globalThis.fixture);
  const thread=page.locator('#thread'),rows=thread.locator('[data-archived-id]');
  const older=thread.locator('[data-older]'),diaries=thread.locator('[data-open-character-diary]');
  const pair=thread.locator('[data-open-character-diary="2024-03-07"]');
  const obsolete=page.locator('dialog.archived-chat,[data-archived-chat]');
  const openChat=role=>page.evaluate(id=>globalThis.fixture.chat(id),role);
  const order=()=>thread.locator('[data-archived-id],[data-open-character-diary],[data-bubble]').evaluateAll(items=>
    items.map(el=>el.dataset.openCharacterDiary||el.textContent.match(/Archive only \d+/)?.[0]||el.textContent));
  const diaryAfter=async(day,n)=>{
    const names=await order(),index=names.indexOf(day);
    assert.equal(names.lastIndexOf(day),index);
    assert.deepEqual(names.slice(index-1,index+2),['Archive only '+n,day,'Archive only '+(n+1)]);
  };
  assert.equal(pages.length,0);
  if(promote){
    // 5085 is from the user, 5084 is a system notice and 5083 was withdrawn.
    assert.equal(await page.locator('[data-card=recent] .hero p').innerText(),'<button>Do not render</button>');
    await page.click('#dock [data-go=messages]');
    assert.equal(await page.locator('.grouped-row[data-role=a] small').innerText(),'Archive only 5085');
    await page.click('.grouped-row[data-role=a]');
    await thread.locator('[data-older]').waitFor();
    assert.equal(await rows.count(),0);
    assert.equal(await thread.locator('[data-older]').count(),1);
    assert.equal(await thread.locator('[data-bubble]').filter({hasText:/^Archive only 1$/}).count(),0);
    assert.match(await thread.innerText(),/Archive only 5085/);
    assert.match(await thread.innerText(),/12\.05/);
    assert.equal(await thread.locator('.chat-quote[data-quote-id=h2]').innerText(),'Archive only 2');
    assert.equal(await thread.locator('.bubble img.photo').count(),1);
    assert.equal(await thread.locator('[data-bubble][data-message-id="h5079"] [data-play-voice]').count(),1);
    assert.doesNotMatch(await thread.innerText(),/Withdrawn body|Archive only 4977/);
    await older.click();
    await thread.getByText('Archive only 4977',{exact:true}).waitFor({state:'attached'});
    assert.match(await thread.innerText(),/Archive only 4977/);
    await diaryAfter('2024-03-08',4977);
    await thread.locator('[data-bubble].mine').filter({hasText:'Archive only 5085'}).first().click();
    const menu=page.locator('dialog.message-dialog[open]');
    for(const action of ['quote','edit','delete','longTerm','couple','withdraw'])
      assert.equal(await menu.locator('[data-message='+action+']').count(),1);
    await menu.locator('[data-message=withdraw]').click();
    await menu.locator('[data-withdraw-confirm]').click();
    await menu.waitFor({state:'hidden'});
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.fixture);
    await openChat('a');
    assert.doesNotMatch(await thread.innerText(),/Archive only 5085|Withdrawn body/);
    assert.equal(authority.repo.conversations.get('a','h5085').profile.revoked,true);
    assert.deepEqual(pages,[]);
    assert.deepEqual(packets,[]);
    assert.deepEqual(errors,[]);
    return;
  }
  await openChat('a');
  assert.equal(await obsolete.count(),0);
  await rows.nth(99).waitFor({state:'attached'});
  assert.equal(await rows.count(),100);
  assert.match(await rows.first().innerText(),/Archive only 4986/);
  assert.match(await rows.last().innerText(),/Archive only 5085/);
  assert.doesNotMatch(await thread.innerText(),/Withdrawn body/);
  assert.match(await thread.innerText(),/Available quote/);
  assert.match(await thread.innerText(),/<button>Do not render<\/button>/);
  assert.match(await thread.innerText(),/12\.05/);
  assert.equal(await rows.locator('button,[data-message],[data-bubble]').count(),0);
  assert.equal(await thread.locator('[data-message],[data-bubble]').count(),0);
  assert.match(await rows.locator('img').getAttribute('src'),/^\/api\/v1\/business\/media\?id=[a-f0-9]{64}$/);
  assert.match(await rows.locator('audio').getAttribute('src'),/^\/api\/v1\/business\/media\?id=[a-f0-9]{64}$/);
  await page.waitForFunction(()=>globalThis.document.querySelector('#thread [data-archived-id] img')?.naturalWidth===1);
  assert.ok(await thread.evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.ok(await thread.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<=1));
  await diaryAfter('2024-03-09',4990);
  assert.deepEqual((await order()).slice(-2),['Archive only 5085','2024-03-13']);
  await thread.locator('[data-open-character-diary="2024-03-09"]').click();
  await page.locator('dialog.character-diary[open]').waitFor();
  assert.match(await page.locator('[data-diary-page]').innerText(),/Entry after 4990/);
  await page.locator('[data-diary-close]').click();
  assert.equal(await pair.count(),0);
  const newest=await rows.last().getAttribute('data-archived-id');
  for(let i=1;i<=50;i++){
    if(i===1)await thread.evaluate(el=>{el.scrollTop=0});
    const anchor=i===1?await rows.first().evaluate(el=>el.getBoundingClientRect().top):undefined;
    await older.click();
    const first=Math.max(1,4986-i*100),count=total-first+1;
    await rows.nth(count-1).waitFor({state:'attached'});
    assert.equal(await rows.count(),count);
    assert.match(await rows.first().innerText(),new RegExp('Archive only '+first+'(?!\\d)'));
    assert.equal(await rows.last().getAttribute('data-archived-id'),newest);
    if(i===1){
      const top=await rows.nth(100).evaluate(el=>el.getBoundingClientRect().top);
      assert.ok(Math.abs(top-anchor)<2,'Prepending messages must preserve the reading position');
      await diaryAfter('2024-03-08',4977);
      assert.equal(await pair.count(),2);
      const list=await order();
      for(const n of [4938,4949]){
        const previous=list.indexOf('Archive only '+n);
        assert.deepEqual(list.slice(previous+1,previous+3),['2024-03-07','Archive only '+(n+1)]);
      }
      assert.equal(await thread.locator('details,[data-archived-diary]').count(),0);
      assert.deepEqual(await pair.allTextContents(),Array(2).fill('They updated their diary'));
      assert.doesNotMatch(await thread.textContent(),/Legacy 4938|Legacy 4949|Bright|Two entries|Earlier 0|Entry after/);
      await pair.first().click();
      await page.locator('dialog.character-diary[open]').waitFor();
      assert.equal(await page.locator('[data-diary-page]').innerText(),'Two entries');
      await page.locator('[data-diary-close]').click();
      assert.doesNotMatch(await thread.textContent(),/Legacy 4938|Legacy 4949|Two entries/);
    }
  }
  assert.equal(pages.length,51);
  assert.ok(pages.every(p=>p.role==='a'&&p.limit==='100'&&p.generation));
  assert.ok(!await older.count()||await older.isDisabled());
  assert.equal(await rows.evaluateAll(items=>new Set(items.map(el=>el.dataset.archivedId)).size),total);
  assert.equal(await diaries.count(),20);
  assert.equal(await pair.count(),2);
  const earliest=(await order()).slice(0,16);
  assert.equal(earliest.at(-1),'Archive only 1');
  assert.deepEqual(earliest.slice(0,15),Array.from({length:15},(_,i)=>{
    const first=Date.parse('2024-03-09T08:00:00+08:00')-4985*3600000;
    return new Date(first-(15-i)*86400000).toISOString().slice(0,10);
  }));
  assert.deepEqual(await diaries.allTextContents(),Array(20).fill('They updated their diary'));
  assert.doesNotMatch(await thread.textContent(),/Legacy 4938|Legacy 4949|Bright|Two entries|Earlier [0-9]|Entry after/);
  await diaryAfter('2024-03-08',4977);
  await diaryAfter('2024-03-09',4990);
  await openChat('b');
  assert.equal(await rows.count(),0);
  assert.equal(await diaries.count(),0);
  assert.equal(await pair.count(),0);
  assert.equal(await older.count(),0);
  deny=true;
  await openChat('a');
  await thread.locator('[role="alert"]').waitFor();
  assert.equal(await rows.count(),0);
  deny=false;
  await older.click();
  await rows.nth(99).waitFor({state:'attached'});
  // Returning to another role while a valid older page is in flight must discard that reply.
  hold=Promise.withResolvers();
  try{
    await Promise.all([
      page.waitForRequest(request=>new URL(request.url()).pathname==='/api/v1/business/archived-messages'),
      older.click()
    ]);
    await openChat('b');
  }finally{hold.resolve();hold=undefined}
  assert.equal(await rows.count(),0);
  await openChat('a');
  await rows.nth(99).waitFor({state:'attached'});
  assert.equal(await rows.count(),100);
  assert.equal(await obsolete.count(),0);
  assert.equal(await page.evaluate(()=>globalThis.fixture.state.messages.length),0);
  await page.locator('#chatForm textarea[name=message]').fill('A new conversation');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await page.waitForFunction(()=>globalThis.fixture.ready()&&globalThis.fixture.state.messages.some(m=>m.author==='char'&&m.text==='Synthetic reply'));
  assert.equal(packets.length,1);
  assert.doesNotMatch(JSON.stringify(packets),/Archive only|Withdrawn body|Do not render|Available quote/);
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.fixture);
  assert.deepEqual(await page.evaluate(()=>globalThis.fixture.state.messages.map(m=>m.text)),['A new conversation','Synthetic reply']);
  await openChat('a');
  await rows.nth(99).waitFor({state:'attached'});
  assert.equal(await rows.count(),100);
  assert.equal(await obsolete.count(),0);
  await diaryAfter('2024-03-09',4990);
  const timeline=await order();
  assert.deepEqual(timeline.slice(-4,-2),['Archive only 5085','2024-03-13']);
  assert.match(timeline.at(-2),/A new conversation/);
  assert.match(timeline.at(-1),/Synthetic reply/);
  await page.evaluate(()=>{globalThis.fixture.state.settings.history=2;});
  await page.locator('#chatForm textarea[name=message]').fill('Continue the conversation');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await page.waitForFunction(()=>globalThis.fixture.ready()&&globalThis.fixture.state.messages.filter(m=>m.author==='char').length===2);
  assert.equal(packets.length,2);
  const sent=JSON.stringify(packets.at(-1));
  assert.match(sent,/Archive only 5085/);
  assert.match(sent,/A new conversation/);
  assert.doesNotMatch(sent,/Archive only 5084|Withdrawn body|Do not render|Available quote|Entry after/);
  const oldUser=thread.locator('[data-archived-id="h5085"]');
  const color=async locator=>locator.evaluate(el=>{
    const {backgroundColor,color,borderRadius,padding,boxShadow}=globalThis.getComputedStyle(el);
    return {backgroundColor,color,borderRadius,padding,boxShadow};
  });
  for(const theme of ['dark','light']){
    await page.evaluate(theme=>{globalThis.document.documentElement.dataset.appearance=theme;},theme);
    assert.deepEqual(await color(oldUser),await color(thread.locator('[data-bubble].mine').first()));
    assert.deepEqual(await color(thread.locator('[data-archived-id="h5076"].char-bubble')),
      await color(thread.locator('[data-bubble].char-bubble').first()));
  }
  const oldChar=thread.locator('[data-archived-id="h5076"].char-bubble');
  const bubblePaint=locator=>locator.evaluate(el=>{
    const {backgroundColor,color,opacity}=globalThis.getComputedStyle(el);
    return [backgroundColor,color,opacity];
  });
  for(const [appearance,transparency,accent,expectedMine,expectedChar] of [
    ['dark',40,'#2255F1','rgba(34, 85, 241, 0.6)','rgba(39, 39, 42, 0.6)'],
    ['light',65,'#124030','rgba(18, 64, 48, 0.35)','rgba(255, 255, 255, 0.35)']
  ]){
    await page.evaluate(([appearance,value,accent])=>{
      globalThis.document.documentElement.dataset.appearance=appearance;
      globalThis.fixture.applyTransparency(value);
      globalThis.fixture.applyAccent(accent);
    },[appearance,transparency,accent]);
    const minePaint=await bubblePaint(oldUser),charPaint=await bubblePaint(oldChar);
    assert.equal(minePaint[0],expectedMine);
    assert.equal(charPaint[0],expectedChar);
    assert.equal(minePaint[2],'1');
    assert.equal(charPaint[2],'1');
    assert.deepEqual(minePaint,await bubblePaint(thread.locator('[data-bubble].mine').first()));
    assert.deepEqual(charPaint,await bubblePaint(thread.locator('[data-bubble].char-bubble').first()));
  }
  await older.click();
  const oldTarget=thread.locator('[data-archived-id="h4982"]');
  await oldTarget.click();
  const menu=page.locator('dialog.message-dialog[open]');
  assert.deepEqual(await menu.locator('[data-message]').evaluateAll(nodes=>nodes.map(el=>el.dataset.message)),['quote']);
  await menu.locator('[data-message=quote]').click();
  await oldUser.click();
  await menu.locator('[data-message=quote]').click();
  assert.deepEqual(await page.locator('[data-quote-drafts] blockquote').allTextContents(),['Archive only 4982','Archive only 5085']);
  offlineCapabilities=true;
  await page.locator('#chatForm textarea[name=message]').fill('Two archive references');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  await page.waitForFunction(()=>globalThis.fixture.ready()&&globalThis.fixture.state.messages.filter(m=>m.author==='char').length===3);
  offlineCapabilities=false;
  assert.match(JSON.stringify(packets.at(-1)),/Archive only 4982/);
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.fixture);
  await openChat('a');
  await rows.nth(99).waitFor({state:'attached'});
  assert.equal(await oldTarget.count(),0);
  const quotes=thread.locator('[data-bubble].mine blockquote');
  assert.deepEqual(await quotes.allTextContents(),['Archive only 4982','Archive only 5085']);
  await quotes.first().click();
  await thread.locator('[data-archived-id="h4982"].source-flash').waitFor();
  assert.equal(await rows.count(),200);
  await thread.getByText('Two archive references',{exact:true}).click();
  await menu.locator('[data-message=withdraw]').click();
  await menu.locator('[data-withdraw-confirm]').click();
  await menu.waitFor({state:'hidden'});
  assert.equal(await quotes.count(),0);
  assert.equal(await oldTarget.count(),1);
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.fixture);
  assert.equal(await page.evaluate(()=>globalThis.fixture.state.messages.filter(m=>m.revoked&&m.text==='').length),1);
  await openChat('a');
  await rows.nth(99).waitFor({state:'attached'});
  await page.evaluate(()=>{
    const f=globalThis.fixture;
    Object.assign(f.state.settings,{history:4,maxReplies:2,replies2:true});
    f.sawInterim=false;
    const observer=new globalThis.MutationObserver(()=>{
      if(globalThis.document.querySelector('#thread')?.innerText.includes('Temporary bubble')){
        f.sawInterim=true;
        observer.disconnect();
      }
    });
    observer.observe(globalThis.document.querySelector('#view'),{childList:true,subtree:true});
  });
  const send=async text=>{
    await page.locator('#chatForm textarea[name=message]').fill(text);
    await page.locator('#chatForm .chat-send[type=submit]').click();
    await page.locator('#chatForm .chat-send[type=submit]').waitFor();
  };
  const agentCount=()=>page.evaluate(()=>globalThis.fixture.state.messages.filter(m=>m.author==='char').length);
  await send('Correct the previous answer');
  await page.waitForFunction(()=>globalThis.fixture.sawInterim);
  await thread.getByText('Corrected answer',{exact:true}).waitFor();
  const kept=thread.locator('[data-bubble].char-bubble').filter({hasText:'Corrected answer'});
  assert.equal(await kept.locator('blockquote').count(),2);
  assert.equal(await kept.locator('blockquote').first().innerText(),'Correct the previous answer');
  assert.doesNotMatch(await thread.innerText(),/Temporary bubble/);
  assert.equal(await agentCount(),5);
  assert.equal(await page.evaluate(()=>globalThis.fixture.state.messages.filter(m=>m.author==='char'&&m.revoked).length),2);
  await send('Withdraw without a reply');
  await page.waitForFunction(()=>globalThis.fixture.ready()&&
    globalThis.fixture.state.messages.filter(m=>m.author==='char'&&m.revoked).length===3);
  assert.equal(await agentCount(),5);
  assert.equal(packets.length,5);
  assert.doesNotMatch(JSON.stringify(packets.at(-1)),/Temporary bubble|Two archive references/);
  await page.reload();
  await page.waitForFunction(()=>!!globalThis.fixture);
  await openChat('a');
  assert.equal(await agentCount(),5);
  assert.equal(await page.evaluate(()=>globalThis.fixture.state.messages.filter(m=>m.revoked&&m.text==='').length),4);
  assert.doesNotMatch(await thread.innerText(),/Temporary bubble|Corrected answer|Two archive references/);
  // The other tab keeps its own copy of the original and an already-saved quote.
  await thread.getByText('Correct the previous answer',{exact:true}).click();
  await menu.locator('[data-message=quote]').click();
  await send('A live quote');
  await page.waitForFunction(()=>globalThis.fixture.ready()&&globalThis.fixture.state.messages.filter(m=>m.author==='char').length===6);
  const liveQuote=thread.locator('[data-bubble].mine blockquote').last();
  assert.equal(await liveQuote.innerText(),'Correct the previous answer');
  const remote=await context.newPage();
  await remote.goto(origin);
  await remote.waitForFunction(()=>!!globalThis.fixture);
  await remote.evaluate(()=>globalThis.fixture.chat('a'));
  const withdrawElsewhere=async text=>{
    await remote.locator('#thread [data-bubble] > span.bubble-text').filter({hasText:text}).first().click();
    const dialog=remote.locator('dialog.message-dialog[open]');
    await dialog.locator('[data-message=withdraw]').click();
    await dialog.locator('[data-withdraw-confirm]').click();
    await dialog.waitFor({state:'hidden'});
  };
  await thread.locator('[data-bubble] > span.bubble-text').filter({hasText:'Correct the previous answer'}).first().click();
  await menu.locator('[data-message=edit]').click();
  assert.equal(await menu.locator('textarea').inputValue(),'Correct the previous answer');
  await withdrawElsewhere('Correct the previous answer');
  await page.waitForFunction(()=>!globalThis.fixture.state.messages.some(m=>m.text==='Correct the previous answer'));
  assert.equal(await menu.count(),0,'Withdrawal closes the obsolete editor');
  failNext=true;
  await send('After a remote withdrawal');
  await page.locator('[data-action=retryChat]').waitFor();
  assert.doesNotMatch(await thread.innerText(),/Correct the previous answer/);
  assert.equal(await liveQuote.getAttribute('data-quote-id'),null);
  assert.doesNotMatch(submissions.at(-1),/Correct the previous answer/);
  await withdrawElsewhere('Withdraw without a reply');
  await page.locator('[data-action=retryChat]').click();
  await page.waitForFunction(()=>globalThis.fixture.ready()&&globalThis.fixture.state.messages.filter(m=>m.author==='char').length===7);
  assert.doesNotMatch(submissions.at(-1),/Correct the previous answer|Withdraw without a reply/);
  assert.doesNotMatch(await thread.innerText(),/Correct the previous answer|Withdraw without a reply/);
  assert.equal(packets.length,7);
  await remote.close();
  assert.deepEqual(errors,[]);
}

test('A marked local message survives a one-turn history window and appears once with two turns',async t=>{
  const {ContextBuilder,LanguageScenes}=await import('../dist/context.js');
  const {fileURLToPath}=await import('node:url');
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(8000);
  const origin='http://127.0.0.1:18765',role='synthetic-char';
  const state={roles:[{id:role,name:'Fixture'}],settings:{behavior0:true,history:1},
    messages:['Saved first turn','Second turn','Other role','Withdrawn'].map((text,i)=>({
      id:'synthetic-'+i,createdAt:i+1,role:i===2?'other':role,author:'user',text,remembered:i!==1,revoked:i===3
    }))};
  await page.addInitScript(value=>localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(value)),state);
  await page.route('**/*',route=>{
    const {origin:where,pathname}=new URL(route.request().url());
    if(where!==origin)return route.abort();
    if(['session','settings-session'].some(s=>pathname==='/api/v1/b2/'+s))return route.fulfill({json:{csrf:'synthetic'}});
    if(pathname==='/'||/^\/(?:storage|frontend|ai)\/[\w.-]+\.(?:js|css)$/.test(pathname))
      return route.fulfill({path:fileURLToPath(new URL('../../'+(pathname==='/'?'小手机.html':pathname.slice(1)),import.meta.url))});
    return route.fulfill({status:401,json:{error:'fixture'}});
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').click();
  await page.locator('[data-go=chat][data-role=synthetic-char]').click();
  await page.locator('#chatForm textarea[name=message]').fill('Current turn');
  const [req]=await Promise.all([page.waitForRequest(origin+'/api/v1/b2/private-chat'),
    page.locator('#chatForm .chat-send[type=submit]').click()]);
  const body=req.postDataJSON();
  assert.deepEqual(body.input.history.map(m=>m.text),['Saved first turn','Second turn']);
  const scene=new LanguageScenes().get('private-chat','text');
  assert.equal(body.context.history,1);
  for(const history of [1,2]){
    const built=new ContextBuilder().build('private-chat',scene,body.input,{input:24000,settings:{history}});
    const selected=built.messages.filter(m=>m.content.includes('Saved first turn'));
    assert.equal(selected.length,1);
    assert.equal(selected[0].content.startsWith('Saved local memories\n'),history===1);
    assert.doesNotMatch(JSON.stringify(built.messages),/Other role|Withdrawn/);
  }
});
