import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate} from '../dist/business/migration-audit.js';

async function setup(t,state,{imported=[],offline=false,unconfigured=false,extract=()=>'Beta event'}={}){
  const root=await mkdtemp(join(tmpdir(),'snow-phone-ui-'));
  const generation=randomUUID();
  const repo=new ProfileRepository(join(root,'db.sqlite3'),join(root,'media'),{generation,path:join(root,'history.sqlite3'),initialize:true});
  const input=await snapshot.capture({readRaw:()=>JSON.stringify({...state,messages:imported}),books:async()=>[]},'synthetic');
  await importCandidate(repo,input,()=>{});
  // Exercise the ordinary append path. Imported messages are deliberately not writable.
  for(const m of state.messages)repo.conversations.saveMessages(m.role,randomUUID(),{action:'append',messages:[{id:m.id,profile:m}]});
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const repository=new ConfigRepository(':memory:');
  const base='https://provider.example/custom/';
  repository.approve(base,0);
  const id=repository.save({base,key:'synthetic-test-key',label:'Example',model:'fixture',protocol:'openai-compatible',parameters:{temperature:0,topP:0}},1);
  repository.activate(id,2);
  const requests=[];
  const app=createCore({port,authority:{repo,generation,guard(){}},bootstrap:randomUUID(),repository,
    memoryConfig:unconfigured?undefined:{root:join(root,'memory'),python:process.env.SNOW_PHONE_OB_PYTHON,server:offline?join(root,"missing.py"):process.env.SNOW_PHONE_OB_SERVER},
    transport:async(_url,request)=>{
      const body=JSON.parse(request.body);
      requests.push(body);
      if(body.messages[0].content.startsWith('Read the saved messages')){
        const {messages}=JSON.parse(body.messages[1].content);
        return Response.json({choices:[{message:{content:JSON.stringify([{content:extract(messages),title:'周末计划',
          domain:'event',importance:6,sources:[messages[0].id]}])}}]});
      }
      if(body.stream){
        const event={choices:[{delta:{content:JSON.stringify({reply:'hello'})}}]};
        return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
      }
      return Response.json({choices:[{message:{content:JSON.stringify({reply:'hello'})}}]});
    }});
  t.after(()=>app.close());
  const origin=await app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('response',r=>{if(r.status()>=400)t.diagnostic(new URL(r.url()).pathname+' '+r.status())});
  await page.route('**/*',async route=>{
    if(new URL(route.request().url()).origin!==origin)return route.abort();
    if(!route.request().isNavigationRequest())return route.continue();
    const res=await route.fetch();
    const html=(await res.text()).replace('async function save(avatarUpdate){',
      'globalThis.fixture={state,save,go,get memoryPreview(){return memoryPreview}};async function save(avatarUpdate){');
    await route.fulfill({response:res,body:html});
  });
  await page.goto(origin);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(()=>globalThis.fixture.memoryPreview.live),!unconfigured);
  await page.evaluate(()=>{globalThis.fixture.go('chat','Alpha');globalThis.fixture.memoryPreview.open('memory')});
  await page.locator(unconfigured?'[data-mem=saved]':offline?'[data-mem=test]':'[data-mem=library]').waitFor();
  const invoke=async(role,op)=>page.evaluate(async({role,op})=>{
    const ref=await globalThis.fixture.memoryPreview.binding(role);
    return globalThis.SnowPhoneModelClient.memoryRequest('action',{ref,operation:op});
  },{role,op});
  return {invoke,page,repo,requests,errors};
}

test('same-origin SQLite page, per-role bindings, private chat and OB',async t=>{
  const turnId=randomUUID();
  const state={user:{name:'User'},settings:{behavior0:true,behavior1:true},roles:['Alpha','Beta'].map(id=>({id,name:id,permissions:{}})),
    messages:[{id:'a1',turnId,role:'Alpha',author:'user',text:'xyzzylarch',createdAt:1},
      {id:'b1',role:'Beta',author:'user',text:'quokkafern',createdAt:2}],notes:[],
    shopping:{cart:[],addresses:[],orders:[]},wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
  const {invoke,page,repo,requests,errors}=await setup(t,state);
  const message=await page.evaluate(()=>globalThis.fixture.state.messages.find(m=>m.role==='Alpha'));
  const view=await invoke('Alpha',{action:'save',message:message.id});
  assert.equal(view.items.length,1);
  assert.equal(view.items[0].text,'xyzzylarch');
  const {id:bucket,title,category,date}=view.items[0];
  const edited=await invoke('Alpha',{action:'edit',item:{id:bucket,title,category,date,text:'xyzzylarch synthetic remembered detail'}});
  assert.equal(edited.items[0].text,'xyzzylarch synthetic remembered detail');
  await page.evaluate(()=>{globalThis.fixture.state.user.name='Updated';return globalThis.fixture.save()});
  assert.equal(JSON.parse(repo.snapshot().rows.find(r=>r.kind==='user').payload).name,'Updated');
  await page.evaluate(async({turnId,message})=>{
    const ref=await globalThis.fixture.memoryPreview.binding('Alpha');
    return globalThis.SnowPhoneModelClient.language('/private-chat',{turnId,attemptId:crypto.randomUUID(),stream:false,
      memory:{...ref,message:message.id},context:{},input:{history:[],persona:{name:'Alpha'},current:{text:message.text,id:turnId}}});
  },{turnId,message});
  const chat=requests.filter(r=>r.messages[0].content.startsWith('Reply in character.'));
  assert.equal(chat.length,1);
  assert.ok(!JSON.stringify(chat).includes('quokkafern'));
  assert.ok(JSON.stringify(chat).includes('synthetic remembered detail'));
  await page.evaluate(()=>globalThis.fixture.go('chat','Beta'));
  const other=await invoke('Beta',{action:'view'});
  assert.deepEqual(other.items,[]);
  assert.deepEqual(other.logs,[]);
  await assert.rejects(invoke('Beta',{action:'save',message:message.id}),/memory_source_invalid/);
  await invoke('Beta',{action:'settings',value:{...other.settings,organize:true,review:true}});
  const review=await invoke('Beta',{action:'run'});
  const job=review.logs.find(log=>log.type==='review');
  assert.ok(job);
  const accepted=await invoke('Beta',{action:'approve',job:job.job});
  assert.deepEqual(accepted.items.map(i=>i.text),['Beta event']);
  await invoke('Beta',{action:'run'});
  const extractions=requests.filter(r=>r.messages[0].content.startsWith('Read the saved messages'));
  assert.equal(extractions.length,1);
  assert.ok(!JSON.stringify(extractions).includes('xyzzylarch'));
  assert.deepEqual(errors,[]);
});

const words={Alpha:'auroracafe',Beta:'quokkafern',Gamma:'maplegrove'};
const plan=word=>'周末约好一起去 '+word+' 看日落。';
function sample(){
  return {user:{name:'User'},settings:{behavior0:true,behavior1:true,systemLanguage:'zh-CN'},
    roles:['Alpha','Beta'].map(id=>({id,name:id,permissions:{}})),
    messages:['Alpha','Beta'].map(role=>({id:randomUUID(),turnId:randomUUID(),role,author:'user',text:words[role],createdAt:1,remembered:true})),
    notes:[],shopping:{cart:[],addresses:[],orders:[]},wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
}
async function nextTurn(page,role){
  return page.evaluate(async({role,text})=>{
    const {state,save,memoryPreview}=globalThis.fixture;
    const turnId=crypto.randomUUID(),id=crypto.randomUUID();
    state.messages.push({id,role,turnId,text,author:'user',createdAt:Date.now()});
    await save();
    const ref=await memoryPreview.binding(role);
    return globalThis.SnowPhoneModelClient.language('/private-chat',{turnId,attemptId:crypto.randomUUID(),stream:false,
      memory:{...ref,message:id},context:{},input:{history:[],persona:{name:role},current:{text,id:turnId}}});
  },{role,text:words[role]});
}
async function shot(page,name){
  if(!process.env.SNOW_PHONE_SHOTS)return;
  await page.screenshot({path:join(process.env.SNOW_PHONE_SHOTS,name+'.png'),animations:'disabled'});
}
test('three characters, automatic batch, real turn, nested settings and actual UI',async t=>{
  const {page,requests,errors,invoke}=await setup(t,sample(),{extract:messages=>plan(messages[0].text)});
  const action=key=>page.click('[data-mem="'+key+'"]');
  const field=key=>page.locator('[data-mem-field="'+key+'"]');
  const back=()=>page.click('[data-action=back]');
  const select=role=>page.evaluate(role=>globalThis.fixture.go('chat',role),role);
  const view=role=>invoke(role,{action:'view'});
  await page.evaluate(async()=>{
    const {state,save}=globalThis.fixture;
    state.roles.push({id:'Gamma',name:'Gamma',permissions:{}});
    state.messages.push({id:crypto.randomUUID(),turnId:crypto.randomUUID(),role:'Gamma',author:'user',text:'maplegrove',createdAt:1});
    await save();
  });
  for(const role of ['Gamma','Beta','Alpha']){
    await select(role);
    const empty=await view(role);
    assert.deepEqual(empty.items,[]);
    assert.equal(empty.pending,1);
    if(role==='Alpha')break;
    await invoke(role,{action:'settings',value:{...empty.settings,organize:true,interval:1,write:true,review:false}});
  }
  await page.click('[data-go=profileFromChat]');
  await shot(page,'01-profile');
  await action('memory');
  await action('preferences');
  await field('organize').check();
  await shot(page,'02-settings');
  await action('advanced');
  await field('write').check();
  await field('review').uncheck();
  await field('budget').fill('800');
  await shot(page,'03-advanced');
  await action('apply');
  await field('organize').waitFor();
  await action('apply');
  await page.waitForSelector('[data-mem=run]:enabled');
  assert.equal((await view('Alpha')).settings.budget,800);
  const finished=page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON().operation.action==='run');
  await action('run');
  assert.equal((await finished).status(),200);
  await page.waitForFunction(()=>globalThis.document.querySelector('.mem-stats b')?.textContent==='1');
  await shot(page,'04-center');
  await action('library');
  await page.waitForSelector('[data-mem^="detail:"]');
  await shot(page,'05-library');
  await page.click('[data-mem^="detail:"]');
  await shot(page,'06-detail');
  await back();
  await back();
  await action('history');
  assert.equal(await page.locator('[data-mem="mode:1"]').count(),0);
  await page.fill('[data-mem-query]',words.Alpha);
  await shot(page,'07-history');
  await page.click('[data-mem^="detail:"]');
  await action('source:0');
  await page.waitForSelector('.source-flash');
  await page.click('[data-menu=chatInsights]');
  await action('memory');
  await action('saved');
  await page.waitForSelector('[data-mem="source:0"]');
  await shot(page,'08-saved');
  for(const role of Object.keys(words)){
    await select(role);
    let data=await view(role);
    const deadline=Date.now()+30000;
    while(!data.items.length&&Date.now()<deadline){
      await new Promise(resolve=>setTimeout(resolve,500));
      data=await view(role);
    }
    assert.deepEqual(data.items.map(i=>i.text),[plan(words[role])]);
    assert.ok(data.logs.some(l=>l.type==='done'));
    await invoke(role,{action:'settings',value:{...data.settings,organize:false}});
    await nextTurn(page,role);
    const after=await view(role);
    assert.equal(after.pending,1);
    const actual=after.logs.find(l=>l.type==='recall');
    assert.deepEqual(actual.injected.map(i=>i.text),[plan(words[role])]);
    const prompt=JSON.stringify(requests.filter(r=>r.messages[0].content.startsWith('Reply in character.')).at(-1));
    assert.ok(prompt.includes(actual.injected[0].text));
    for(const other of Object.keys(words))if(other!==role)assert.ok(!prompt.includes(words[other]));
    if(role==='Alpha'){
      await page.click('[data-menu=chatInsights]');
      await action('memory');
      await action('journal');
      await page.waitForSelector('[data-mem^="turn:"]');
      await shot(page,'09-journal');
      await page.click('[data-mem^="turn:"]');
      assert.ok((await page.locator('.memory-ui').innerText()).includes(actual.injected[0].text));
      await shot(page,'10-turn');
    }
    await invoke(role,{action:'settings',value:{...after.settings,read:false}});
    await nextTurn(page,role);
    assert.deepEqual((await view(role)).logs.find(l=>l.type==='recall').injected,[]);
    assert.ok(!JSON.stringify(requests.at(-1)).includes(plan(words[role])));
  }
  assert.equal(requests.filter(r=>r.messages[0].content.startsWith('Read the saved messages')).length,3);
  assert.deepEqual(errors,[]);
});

test('missing OB process preserves chat, original search and favorites',async t=>{
  const {page,requests,errors}=await setup(t,sample(),{offline:true});
  await page.waitForSelector('[data-mem=test]');
  await shot(page,'11-offline');
  for(const key of ['history','saved']){
    await page.click('[data-mem='+key+']');
    await page.fill('[data-mem-query]',words.Alpha);
    if(key==='history'){
      assert.equal(await page.locator('[data-mem^="source:"],[data-mem="mode:1"]').count(),0);
      await page.click('[data-action=back]');continue;
    }
    await page.locator('[data-mem="source:0"]').waitFor();
    assert.ok(!(await page.locator('.memory-ui').innerText()).includes(words.Beta));
    await page.click('[data-action=back]');
  }
  await nextTurn(page,'Alpha');
  assert.ok(requests.some(r=>r.messages[0].content.startsWith('Reply in character.')));
  assert.deepEqual(errors,[]);
});

test('message menu, persisted edits and flags, stale response and failure retry',async t=>{
  let attempts=0;
  const {page,invoke,errors}=await setup(t,sample(),{extract:()=>++attempts===1?'':plan(words.Beta)});
  const action=key=>page.click('[data-mem="'+key+'"]');
  const field=key=>page.locator('[data-mem-field="'+key+'"]');
  const go=role=>page.evaluate(role=>globalThis.fixture.go('chat',role),role);
  const waitForAction=key=>page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON().operation.action===key);
  await go('Alpha');
  await page.locator('[data-bubble]').first().press('Enter');
  page.once('dialog',dialog=>dialog.accept());
  await page.click('[data-message=longTerm]');
  await page.getByText(/^(已保存|Saved)$/).last().waitFor();
  await page.click('[data-message=close]');
  await page.click('[data-menu=chatInsights]');
  await action('memory');
  await action('library');
  await page.click('[data-mem^="detail:"]');
  await action('editor');
  await field('text').fill(plan(words.Alpha));
  await action('apply');
  await field('pin').waitFor();
  for(const [key,value] of [['pin',true],['pin',false],['anchor',true]]){
    const pending=waitForAction(key);
    await field(key).click();
    const res=await pending;
    assert.equal(res.status(),200);
    assert.equal((await res.json()).items[0][key],value);
    await page.waitForFunction(({key,value})=>globalThis.document.querySelector('[data-mem-field="'+key+'"]')?.checked===value,{key,value});
  }
  assert.equal((await invoke('Alpha',{action:'view'})).items[0].text,plan(words.Alpha));
  let release,arrive;
  const received=new Promise(resolve=>{arrive=resolve});
  const pause=new Promise(resolve=>{release=resolve});
  await page.route('**/memory/action',async route=>{
    const res=await route.fetch();
    arrive();
    await pause;
    await route.fulfill({response:res});
  },{times:1});
  await go('Alpha');
  await page.evaluate(()=>globalThis.fixture.memoryPreview.open('memory'));
  await received;
  await go('Beta');
  const empty=await invoke('Beta',{action:'view'});
  assert.deepEqual(empty.items,[]);
  await invoke('Beta',{action:'settings',value:{...empty.settings,organize:true,review:false,write:true}});
  await page.evaluate(()=>globalThis.fixture.memoryPreview.open('memory'));
  await page.waitForSelector('[data-mem=run]:enabled');
  const late=waitForAction('view');
  release();
  await late;
  assert.equal(await page.locator('.mem-stats b').first().innerText(),'0');
  const failed=waitForAction('run');
  await action('run');
  assert.ok(!(await failed).ok());
  await page.waitForSelector('.memory-ui [role=status]');
  await action('journal');
  const retry=waitForAction('retry');
  await page.click('[data-mem^="retry:"]');
  assert.deepEqual((await (await retry).json()).items.map(i=>i.text),[plan(words.Beta)]);
  assert.equal(attempts,2);
  assert.deepEqual(errors,[]);
});

test('chat composer persists a batch and receives OB memory in the next streamed reply',async t=>{
  const state=sample();
  state.messages=[];
  const {page,invoke,requests,errors}=await setup(t,state,{extract:messages=>plan(messages[0].text)});
  await page.evaluate(()=>globalThis.fixture.go('chat','Alpha'));
  const send=async text=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/private-chat'));
    await page.fill('#chatForm textarea[name=message]',text);
    await page.click('#chatForm .chat-send[type=submit]');
    const res=await pending;
    assert.equal(res.status(),200);
    assert.ok(res.request().postDataJSON().memory.message);
    await page.locator('[data-chat-pending]').waitFor({state:'hidden'});
  };
  await send(words.Alpha);
  const data=await invoke('Alpha',{action:'view'});
  assert.equal(data.pending,2);
  await invoke('Alpha',{action:'settings',value:{...data.settings,write:true,review:false,organize:true}});
  const done=await invoke('Alpha',{action:'run'});
  assert.equal(done.pending,0);
  assert.equal(done.logs.find(log=>log.type==='done').count,2);
  await send(words.Alpha);
  const chat=requests.filter(r=>r.messages[0].content.startsWith('Reply in character.'));
  assert.equal(chat.length,2);
  assert.ok(JSON.stringify(chat[1]).includes(plan(words.Alpha)));
  assert.ok(await page.evaluate(()=>{
    const {state,save}=globalThis.fixture;
    state.messages.at(-1).remembered=true;
    return save();
  }));
  await page.locator('[data-bubble]').last().press('Enter');
  await page.click('[data-message=clearRemembered]',{timeout:3000});
  await page.locator('dialog.message-dialog').waitFor({state:'hidden'});
  assert.deepEqual((await invoke('Alpha',{action:'view'})).items,done.items);
  await page.locator('[data-bubble]').last().press('Enter');
  await page.locator('[data-message=turnMemory]').click({timeout:3000});
  await page.locator('[data-turn-memory]').filter({hasText:plan(words.Alpha)}).waitFor();
  assert.deepEqual(errors,[]);
});

test('no OB configuration on Fastify keeps chat and local history available',async t=>{
  const {page,errors}=await setup(t,sample(),{unconfigured:true});
  assert.match(await page.locator('.memory-ui').innerText(),/未配置|not configured/i);
  await shot(page,'12-unconfigured');
  for(const action of ['saved','history']){
    await page.click('[data-mem='+action+']');
    if(action==='history'){
      assert.equal(await page.locator('[data-mem^="source:"],[data-mem="mode:1"]').count(),0);
      await page.click('[data-action=back]');continue;
    }
    await page.locator('[data-mem="source:0"]').waitFor();
    assert.ok((await page.locator('.memory-ui').innerText()).includes(words.Alpha));
    await page.click('[data-action=back]');
  }
  await page.evaluate(()=>globalThis.fixture.go('chat','Alpha'));
  const response=page.waitForResponse(r=>r.url().endsWith('/private-chat'));
  await page.fill('#chatForm textarea[name=message]','hello');
  await page.click('#chatForm .chat-send[type=submit]');
  const reply=await response;
  assert.equal(reply.status(),200);
  assert.equal(reply.request().postDataJSON().memory,undefined);
  await page.locator('[data-chat-pending]').waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
});

test('pending count includes messages beyond one extraction batch',async t=>{
  const state=sample();
  for(let i=0;i<40;i++)state.messages.push({id:randomUUID(),role:'Alpha',author:'user',text:'example '+i,createdAt:i+3});
  const {invoke}=await setup(t,state);
  assert.equal((await invoke('Alpha',{action:'view'})).pending,41);
});

test('nonpreset settings match the server before save and after switching roles',async t=>{
  const {page,invoke,errors}=await setup(t,sample());
  const keys=['interval','idle','count'];
  const original=(await invoke('Alpha',{action:'view'})).settings;
  const custom={...original,interval:1,idle:1,count:10,organize:true,review:true};
  await invoke('Alpha',{action:'settings',value:custom});
  for(const role of ['Alpha','Beta','Alpha']){
    await page.evaluate(role=>{
      globalThis.fixture.go('chat',role);
      globalThis.fixture.memoryPreview.open('memory');
    },role);
    await page.click('.memory-ui [data-mem=preferences]');
    const expected=role==='Alpha'?custom:original;
    const shown=await Promise.all(keys.map(key=>page.locator('[data-mem-field="'+key+'"]').inputValue()));
    assert.deepEqual(shown.map(Number),keys.map(key=>expected[key]));
    await page.click('[data-mem=apply]');
    await page.waitForSelector('[data-mem=library]');
    assert.deepEqual((await invoke(role,{action:'view'})).settings,expected);
  }
  assert.deepEqual(errors,[]);
});

test('imported history stays searchable and absent from composer and extraction after reload',async t=>{
  const state=sample();
  state.messages=[];
  const imported=[{id:'archive',role:'Alpha',author:'user',text:'archivedskylark',createdAt:1,remembered:true},
    {id:'archive-reply',role:'Alpha',author:'char',text:'archivedskylark reply',createdAt:2,remembered:true}];
  const {page,invoke,requests,errors}=await setup(t,state,{imported});
  assert.equal((await invoke('Alpha',{action:'view'})).pending,0);
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.fixture.go('chat','Alpha'));
  await page.getByText('archivedskylark',{exact:true}).first().waitFor();
  await page.locator('[data-bubble]').last().press('Enter');
  assert.equal(await page.locator('[data-message=turnMemory]').count(),1);
  assert.equal(await page.locator('[data-message=clearRemembered]').count(),0);
  await page.click('[data-message=close]');
  const request=page.waitForResponse(r=>r.url().endsWith('/private-chat'));
  await page.fill('#chatForm textarea[name=message]','new question');
  await page.click('#chatForm .chat-send[type=submit]');
  const response=await request;
  assert.equal(response.status(),200);
  assert.ok(!response.request().postData().includes('archivedskylark'));
  await page.locator('[data-chat-pending]').waitFor({state:'hidden'});
  assert.equal((await invoke('Alpha',{action:'view'})).pending,2);
  assert.ok(!JSON.stringify(requests).includes('archivedskylark'),requests.filter(r=>JSON.stringify(r).includes('archivedskylark')).map(r=>r.messages[0].content.slice(0,100)).join());
  assert.deepEqual(errors,[]);
});

test('legacy reply flag can be removed independently and stays off after reload',async t=>{
  const state=sample();
  const marker='old-maple-flag';
  state.messages=Array.from({length:14},(_,i)=>({id:randomUUID(),role:'Alpha',author:i?'user':'char',
    text:i?'later '+i:marker,createdAt:i+1,remembered:i===0}));
  const {page,errors}=await setup(t,state);
  const enter=()=>page.evaluate(()=>globalThis.fixture.go('chat','Alpha'));
  const menu=()=>page.locator('[data-bubble]').first().press('Enter');
  const send=async()=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/private-chat'));
    await page.fill('#chatForm textarea[name=message]','question');
    await page.click('#chatForm .chat-send[type=submit]');
    const res=await pending;
    assert.equal(res.status(),200);
    await page.locator('[data-chat-pending]').waitFor({state:'hidden'});
    return res.request().postDataJSON().input.memories;
  };
  await enter();
  assert.deepEqual(await send(),[marker]);
  await menu();
  await page.click('[data-message=couple]');
  await page.locator('dialog.message-dialog').waitFor({state:'detached'});
  await menu();
  assert.equal(await page.locator('[data-message=clearRemembered]').count(),1);
  await page.click('[data-message=clearRemembered]');
  await page.locator('dialog.message-dialog').waitFor({state:'detached'});
  await page.reload({waitUntil:'networkidle'});
  await enter();
  const first=await page.evaluate(()=>globalThis.fixture.state.messages[0]);
  assert.equal(first.remembered,false);
  assert.equal(first.text,marker);
  await menu();
  assert.equal(await page.locator('[data-message=couple]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('[data-message=clearRemembered]').count(),0);
  await page.click('[data-message=close]');
  assert.deepEqual(await send(),[]);
  assert.deepEqual(errors,[]);
});

import {wakeSeal} from '../dist/business/wake-budget.js';

for(const mode of ['bound','retyped','optional','latebind']){
  const retyped=mode==='retyped',omit=mode==='optional'||mode==='latebind';
  test('F207 authenticated event history cannot relay into OB: '+mode,async t=>{
    const root=await mkdtemp(join(tmpdir(),'snow-relay-')),generation=randomUUID(),guard=()=>{};
    const repo=new ProfileRepository(join(root,'db'),join(root,'media'),{generation,path:join(root,'log'),initialize:true});
    const initial={roles:[{id:'a',name:'A'}],user:{name:'U'},notes:[],messages:[],
      settings:{behavior0:true,behavior1:true,toggle0:true,interval:1},wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
    await importCandidate(repo,await snapshot.capture({readRaw:()=>JSON.stringify(initial),books:async()=>[]},'synthetic'),()=>{});
    repo.guardWrites(guard);
    const repository=new ConfigRepository(':memory:'),base='https://wake.example/';
    repository.approve(base,0);
    repository.activate(repository.save({base,key:'synthetic',label:'Mock',model:'mock',protocol:'openai-compatible',
      parameters:{temperature:0}},1),2);
    const cap=Symbol(),now=Date.parse('2026-06-01T20:01:00Z'),bootstrap=randomUUID(),port=18767;
    const mark='E'+randomUUID().replaceAll('-',''),requests=[],batch=[];
    let worker;
    const app=createCore({authority:{repo,guard,generation},port,repository,bootstrap,
      memoryConfig:{root:join(root,'vault'),python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER},
      wake:{verifiedHead:repo.watermark(),drained:true,zone:'UTC',grant:()=> 'one',desktop:()=> 'a',now:()=>now,
        protection:{seal:wakeSeal(repo.db),enabled:true,tariff:'mock-v1'},attach:w=>worker=w,
        events:{adapters:new Map([[cap,'alpha']]),binding:()=>({scope:'lab',object:'one',roles:['a'],sourceEpoch:'one',typeEpoch:'one',version:1})}},
      transport:async(_url,req)=>{
        assert.equal(repo.db.isTransaction,false);
        const messages=JSON.parse(req.body).messages;
        let result;
        if(messages[0].content.startsWith('Read the saved messages')){
          const items=JSON.parse(messages[1].content).messages;batch.push(...items);
          result=items.map(m=>({content:m.text,title:'Example',importance:6,domain:'event',sources:[m.id]}));
        }else if(messages[0].content.startsWith('Reply in character.')){
          requests.push(JSON.stringify(messages));
          result={reply:requests.at(-1).includes(mark)?'Echo '+mark:'Neutral'};
        }else result={decision:'send',text:mark};
        return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
      }});
    t.after(()=>app.close());await app.ready();await worker.tick();
    const append=(id,author,text,turnId=randomUUID())=>repo.conversations.saveMessages('a',randomUUID(),
      {action:'append',messages:[{id,profile:{role:'a',author,text,createdAt:now,turnId,...author==='char'?{attemptId:randomUUID()}:{}}}]});
    append('A','user','ordinary');
    assert.equal(worker.receive(cap,JSON.stringify({id:'alpha-only',type:'pulse',at:now})),'waiting');
    await worker.tick();
    const b=repo.db.prepare("SELECT id,payload FROM messages WHERE author='char'").get();
    assert.equal(JSON.parse(b.payload).text,mark);
    repo.conversations.saveMessages('a',randomUUID(),{action:'remember',target:{id:b.id,revision:1},remembered:true});
    const origin='http://127.0.0.1:'+port,same={host:new URL(origin).host,origin};
    const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{...same,authorization:'Bearer '+bootstrap}});
    const headers={...same,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf,'x-snow-phone-generation':generation};
    const post=(url,payload)=>app.inject({method:'POST',url:'/api/v1/'+url,headers,payload});
    const bind=async()=>{const res=await post('business/memory/bind',{role:'a',channel:randomUUID(),order:1});
      assert.equal(res.statusCode,200);return res.json()};
    let ref=mode==='latebind'?undefined:await bind();
    const act=operation=>post('business/memory/action',{ref,operation});
    async function chat(id,text,history,withRef=true){
      const turnId=randomUUID();append(id,'user',text,turnId);
      const answer=await post('b2/language/private-chat',{turnId,attemptId:randomUUID(),stream:false,
        input:{persona:{name:'A'},current:{id:turnId,text},history,memories:[mark]},memory:withRef?{...ref,message:id}:undefined,context:{}});
      assert.equal(answer.statusCode,200);
      return {turnId,reply:answer.json().reply.bubbles[0]};
    }
    const c=await chat('C',retyped?mark:'Tell me more',[{id:'prior-0',role:'user',text:'ordinary'},
      {role:'assistant',text:mark},{id:'prior-2',role:'assistant',text:mark}],!omit);
    append('D','char',c.reply,c.turnId);
    if(!ref)ref=await bind();
    const view=(await act({action:'view'})).json();
    assert.equal((await act({action:'save',message:b.id})).statusCode,403);
    assert.equal((await act({action:'settings',value:{...view.settings,organize:true,write:true,review:false}})).statusCode,200);
    const result=await act({action:'run'});assert.equal(result.statusCode,200);
    const found=await act({action:'search',query:mark});assert.equal(found.statusCode,200);
    const next=await chat('E','Echo',[]);
    const log=repo.db.prepare('SELECT injected FROM memory_recall_logs WHERE turn=?').get(next.turnId);
    assert.ok(log);
    if(!omit)assert.match(requests[0],/ordinary/);
    assert.equal(c.reply.includes(mark),retyped);
    assert.deepEqual(batch.map(m=>m.id).sort(),['A','C','D']);
    assert.equal(requests[0].includes(mark),retyped);
    assert.equal(batch.some(m=>m.text.includes(mark)),retyped);
    assert.equal(result.json().items.some(m=>m.text.includes(mark)),retyped);
    assert.equal(found.json().items.some(m=>m.text.includes(mark)),retyped);
    if(!retyped){
      assert.ok(!log.injected.includes(mark));assert.ok(!requests[1].includes(mark));
      // An independent, ordinary assistant message with identical text remains eligible.
      append('ordinary-copy','char',mark);
      await chat('follow','Continue',[{role:'assistant',text:mark},{role:'assistant',text:mark}]);
      assert.equal(requests[2].split(mark).length-1,1);
      if(omit){
        assert.equal((await act({action:'settings',value:{...view.settings,read:false,organize:false,write:false}})).statusCode,200);
        await chat('plain','Current input only',[],false);
        assert.match(requests[3],/Current input only/);
        assert.ok(!requests[3].includes(mark));
        await chat('off','Reading disabled',[{role:'assistant',text:mark}],false);
        assert.match(requests[4],/Reading disabled/);
        assert.ok(!requests[4].includes(mark));
        await chat('explicit','Retyped '+mark,[],false);
        assert.match(requests[5],/Retyped /);
        assert.equal(requests[5].split(mark).length-1,1);
      }
    }
  });
}
