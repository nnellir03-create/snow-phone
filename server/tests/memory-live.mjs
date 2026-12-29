import {probePhone} from '../../tests/phone-fixture.cjs';
import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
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
import {memoryPromptsV1} from '../dist/prompts.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate} from '../dist/business/migration-audit.js';

async function setup(t,state,{imported=[],offline=false,unconfigured=false,extract=()=>'Beta event',chat,model='fixture',syntheticLegacyTurns}={}){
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
  const id=repository.save({base,key:'synthetic-test-key',label:'Example',model,protocol:'openai-compatible',parameters:{temperature:0,topP:0}},1);
  repository.activate(id,2);
  const requests=[];
  const app=createCore({port,authority:{repo,generation,guard(){}},bootstrap:randomUUID(),repository,syntheticLegacyTurns,
    memoryConfig:unconfigured?undefined:{root:join(root,'memory'),python:process.env.SNOW_PHONE_OB_PYTHON,server:offline?join(root,"missing.py"):process.env.SNOW_PHONE_OB_SERVER},
    transport:async(_url,request)=>{
      const body=JSON.parse(request.body);
      requests.push(body);
      if(body.messages[0].content.startsWith('Summarize a new phase')){
        const {columns,messages}=JSON.parse(body.messages[1].content);
        return Response.json({choices:[{message:{content:JSON.stringify({
          sections:[{column:columns[0],text:'Synthetic phase update',sources:[messages[0].id]}],events:[]
        })}}],usage:{prompt_tokens:21,completion_tokens:7,total_tokens:28}});
      }
      if(body.messages[0].content.startsWith(memoryPromptsV1.extract)){
        const {messages}=JSON.parse(body.messages[1].content);
        return Response.json({choices:[{message:{content:JSON.stringify([{content:extract(messages),title:'周末计划',
          domain:'event',importance:6,sources:[messages[0].id]}])}}]});
      }
      if(body.stream){
        if(chat&&body.messages[0].content.startsWith('Reply in character.'))return chat(body);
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
    const html=probePhone((await res.text()),
      'globalThis.fixture={state,save,go,get memoryPreview(){return memoryPreview}};');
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
  const extractions=requests.filter(r=>r.messages[0].content.startsWith(memoryPromptsV1.extract));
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
test('OB center uses real per-character storage for anchors, recall, forgetting and locked letters',async t=>{
  const state=sample();
  // Keep the unrelated daily note timer from scheduling a model call during this read/write sequence.
  state.desktopNotes=[{roleId:'Alpha',author:'Alpha',text:'Synthetic note',createdAt:Date.now()}];
  state.messages[0].text='[[潮汐]] 与 [[星空]]';
  const {page,invoke,requests,errors}=await setup(t,state);
  const action=key=>page.click('[data-mem="'+key+'"]');
  const back=()=>page.click('.page-heading [data-action=back]');
  const field=key=>page.locator('[data-ob="'+key+'"]');
  const write=async(key,change)=>{
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON().operation.action===key),change()
    ]);
    assert.equal(response.status(),200);
    return response.json();
  };
  const result=await invoke('Alpha',{action:'save',message:state.messages[0].id});
  const id=result.items[0].id;
  await invoke('Alpha',{action:'anchor',id,value:true});
  await action('anchors');
  await page.getByText('1 / 24',{exact:true}).waitFor();
  await shot(page,'ob-anchors');
  await back();
  await action('library');
  await page.waitForSelector('[data-mem-query]');
  await action('network');
  await page.locator('.mem-map svg.mem-graph [data-node]').first().waitFor();
  assert.equal(await page.locator('.mem-map svg.mem-graph [data-node]').count(),2);
  await shot(page,'ob-network');
  await back();
  await page.waitForSelector('[data-mem-query]');
  await back();
  await action('breath');
  await field('query').fill('潮汐');
  const scores=await write('breath',()=>action('simulate'));
  assert.equal(scores.results[0].id,id);
  await page.locator('.mem-meter').waitFor();
  await shot(page,'ob-breath');
  await back();
  await action('anchors');
  await action('detail:'+id);
  const toggle=page.locator('[data-mem-field=forget]');
  const hidden=await write('forget',()=>toggle.check());
  assert.equal(hidden.items[0].hidden,true);
  await back();
  await back();
  await action('forgotten');
  await action('detail:'+id);
  assert.equal(await toggle.isChecked(),true);
  assert.equal((await write('forget',()=>toggle.uncheck())).items[0].hidden,false);
  await back();
  await back();
  await action('letters');
  await action('composeLetter');
  await field('writer').fill('小雪');
  await field('title').fill('冬日来信');
  await field('text').fill('一封合成测试信。');
  await field('lockType').selectOption('timed');
  await field('unlockDate').fill('2099-01-01T12:00');
  await shot(page,'ob-compose');
  const letter=await write('sendLetter',()=>action('sendLetter'));
  await page.getByText('冬日来信',{exact:true}).waitFor();
  await action('letterDetail:0');
  await page.getByText('一封合成测试信。',{exact:true}).waitFor();
  assert.equal(await field('lockType').inputValue(),'timed');
  await field('lockType').selectOption('none');
  assert.equal((await write('letterLock',()=>action('letterLock'))).id,letter.id);
  await page.getByText(/^(未上锁|Unlocked)$/).waitFor();
  await page.evaluate(()=>{globalThis.fixture.go('chat','Beta');globalThis.fixture.memoryPreview.open('memory')});
  await action('letters');
  await page.getByText(/^(还没有信件|No letters yet)$/).waitFor();
  assert.equal(await page.getByText('冬日来信').count(),0);
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
});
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
  assert.equal(await field('write').isChecked(),true);
  assert.equal(await field('review').count(),0);
  await field('budget').fill('800');
  await shot(page,'03-advanced');
  await action('apply');
  await field('organize').waitFor();
  await action('apply');
  await page.waitForSelector('[data-mem=library]');
  await action('preferences');
  await action('organizer');
  await page.waitForSelector('[data-mem=run]:enabled');
  assert.equal((await view('Alpha')).settings.budget,800);
  assert.equal((await view('Alpha')).settings.review,false);
  const finished=page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON().operation.action==='run');
  await action('run');
  const savedBatch=await finished;
  assert.equal(savedBatch.status(),200);
  const batch=await savedBatch.json();
  assert.equal(batch.logs.some(log=>log.type==='review'),false);
  assert.ok(batch.items[0].autoOrganizedAt>0);
  await back();
  await back();
  await page.waitForFunction(()=>globalThis.document.querySelector('.mem-stats b')?.textContent==='1');
  await shot(page,'04-center');
  await action('library');
  await page.waitForSelector('[data-mem^="detail:"]');
  await page.locator('.mem-card .mem-origin').waitFor();
  await shot(page,'05-library');
  await page.click('[data-mem^="detail:"]');
  await shot(page,'06-detail');
  await back();
  await back();
  await action('library');
  await page.waitForSelector('[data-mem-query]');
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
      await action('preferences');
      await action('organizer');
      await page.waitForSelector('[data-mem^="turn:"]');
      await shot(page,'09-organizer');
      await page.click('[data-mem^="turn:"]');
      assert.ok((await page.locator('.memory-ui').innerText()).includes(actual.injected[0].text));
      await shot(page,'10-turn');
    }
    await invoke(role,{action:'settings',value:{...after.settings,read:false}});
    await nextTurn(page,role);
    assert.deepEqual((await view(role)).logs.find(l=>l.type==='recall').injected,[]);
    assert.ok(!JSON.stringify(requests.at(-1)).includes(plan(words[role])));
  }
  assert.equal(requests.filter(r=>r.messages[0].content.startsWith(memoryPromptsV1.extract)).length,3);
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
  await oncePhoneDialog(page,dialog=>dialog.accept());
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
  await page.waitForSelector('[data-mem=library]');
  const late=waitForAction('view');
  release();
  await late;
  assert.equal(await page.locator('.mem-stats b').first().innerText(),'0');
  await action('preferences');
  await action('organizer');
  await page.waitForSelector('[data-mem=run]:enabled');
  const failed=waitForAction('run');
  await action('run');
  assert.ok(!(await failed).ok());
  await page.waitForSelector('.memory-ui [role=status]');
  const retry=waitForAction('retry');
  await page.click('[data-mem^="retry:"]');
  assert.deepEqual((await (await retry).json()).items.map(i=>i.text),[plan(words.Beta)]);
  assert.equal(attempts,2);
  assert.deepEqual(errors,[]);
});

const offers=(body,name)=>body?.tools?.some(tool=>tool.type==='function'&&tool.function.name===name);
async function obChat(t,state,decide,model,syntheticLegacyTurns){
  const rounds=[];
  const response=(delta,reason)=>new Response(
    'data: '+JSON.stringify({choices:[{index:0,delta}]})+'\n\ndata: '+
    JSON.stringify({choices:[{index:0,delta:{},finish_reason:reason}]})+'\n\ndata: [DONE]\n\n',
    {headers:{'Content-Type':'text/event-stream'}});
  function chat(body){
    rounds.push(body);
    const last=body.messages.at(-1);
    const tool=(name,args)=>response({tool_calls:[{index:0,id:'call_'+name,type:'function',
      function:{name,arguments:JSON.stringify(args)}}]},'tool_calls');
    return decide(body,last,tool,reply=>response({content:JSON.stringify({reply})},'stop'),rounds.length);
  }
  const {page,invoke,errors}=await setup(t,state,{chat,model,syntheticLegacyTurns});
  const {settings}=await invoke('Alpha',{action:'view'});
  const enable=()=>invoke('Alpha',{action:'settings',value:{...settings,read:true,retrieve:true,organize:true,write:true,review:false}});
  const select=role=>page.evaluate(role=>globalThis.fixture.go('chat',role),role);
  await select('Alpha');
  const send=async text=>{
    await page.fill('#chatForm textarea[name=message]',text);
    const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/private-chat')),
      page.click('#chatForm .chat-send[type=submit]')]);
    assert.equal(res.status(),200);
    assert.match(res.headers()['content-type'],/^text\/event-stream/);
    const body=res.request().postDataJSON();
    assert.equal(body.stream,true);
    assert.equal(body.input.current.text,text);
    assert.ok(body.memory.message);
    assert.equal(body.toolConnectionId,undefined);
    await page.locator('[data-chat-pending]').waitFor({state:'hidden'});
  };
  const result=(index,name)=>{
    const messages=rounds[index]?.messages;
    assert.equal(messages?.at(-2)?.tool_calls?.[0]?.function.name,name);
    assert.equal(messages.at(-1).role,'tool');
    assert.equal(messages.at(-1).tool_call_id,'call_'+name);
    return JSON.parse(messages.at(-1).content);
  };
  return {page,invoke,errors,rounds,send,result,enable,select};
}

// The original provider fixtures inspect the read tool or its continuation
// history. Keep those wire-level checks alongside the production path below.
const legacyObChat=(t,state,decide,model)=>obChat(t,state,decide,model,true);
test('Private chat reads an unlocked postcard before a single streamed request and verifies a return letter',async t=>{
  const state=sample();
  state.messages=[];
  const outgoing={title:'给春天的你',content:'等樱花开了，我们一起去走走。'};
  const reply='春天一起去吧。';
  const {page,invoke,errors,rounds,send,enable}=await obChat(t,state,(_body,_last,tool)=>
    tool('write_character_letter',{...outgoing,replyAfterSuccess:reply}));
  await enable();
  const post={action:'sendLetter',writer:'小雪'};
  await invoke('Alpha',{...post,title:'春天的明信片',text:'樱花树下见。',lockType:'none'});
  await invoke('Alpha',{...post,title:'未来的暗号',text:'hidden-aurora',lockType:'timed',unlockDate:'2099-01-01T01:00:00Z'});
  await send('读一下上次寄的明信片，给我写封回信。');
  assert.equal(rounds.length,1);
  assert.equal(rounds[0].stream,true);
  assert.ok(offers(rounds[0],'write_character_letter'));
  assert.ok(!offers(rounds[0],'read_character_letters'));
  assert.match(JSON.stringify(rounds),/樱花树下见/);
  assert.doesNotMatch(JSON.stringify(rounds),/未来的暗号|hidden-aurora/);
  assert.ok(await page.locator('#thread [data-bubble]').filter({hasText:reply}).isVisible());
  const {letters}=await invoke('Alpha',{action:'inbox'});
  assert.equal(letters.length,3);
  assert.equal(letters.find(item=>item.title===outgoing.title)?.content,outgoing.content);
  assert.deepEqual(errors,[]);
});
test('autonomous OB keeps AIS conversational replies when the character chooses no tool',async t=>{
  const reply='早上好，今天起得好早。';
  const {page,rounds,send,errors}=await legacyObChat(t,sample(),()=>{
    const frame={choices:[{delta:{content:reply},finish_reason:'stop'}]};
    return new Response('data: '+JSON.stringify(frame)+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  },'ais-gemini-fixture');
  await send('早呀！');
  assert.ok(offers(rounds[0],'recall_character_memory'));
  assert.equal(rounds.length,1);
  assert.ok(await page.locator('#thread [data-bubble]').filter({hasText:reply}).isVisible());
  assert.deepEqual(errors,[]);
});

test('autonomous OB tools save, recall and update a preference in ordinary streamed chat',async t=>{
  const state=sample();
  state.messages=[];
  const original={title:'咖啡偏好',content:'在 auroracafe 喝热拿铁喜欢全脂牛奶。',domain:'preference'};
  const revised={title:'拿铁偏好',content:'在 auroracafe 喝热拿铁现在改用燕麦奶。'};
  const first='我每天在 auroracafe 都点热拿铁，最喜欢全脂牛奶的口感。';
  const second='最近牛奶喝完胃不舒服，那杯热拿铁我现在都改成燕麦奶了。';
  const replies=['今天这杯也很香吧。','那就换成燕麦奶，喝着舒服更重要。'];
  const remember='remember_character_memory',recall='recall_character_memory',update='update_character_memory';
  const {page,invoke,errors,rounds,send,result,enable,select}=await legacyObChat(t,state,(body,last,tool,reply,round)=>{
    if(last.role==='user'){
      if(round===1&&offers(body,remember))return tool(remember,original);
      if(round===3&&offers(body,recall))return tool(recall,{query:'auroracafe'});
    }
    if(last.tool_call_id==='call_'+recall&&offers(body,update)){
      const found=JSON.parse(last.content);
      if(found.status==='found'&&found.items?.[0]?.ref)return tool(update,{ref:found.items[0].ref,...revised});
    }
    return reply(round<=2?replies[0]:replies[1]);
  });
  await enable();
  await send(first);
  assert.equal(rounds[0]?.stream,true,'The synthetic provider should receive a streaming chat request');
  assert.ok(offers(rounds[0],remember),'A regular private chat must offer remember_character_memory');
  assert.equal(result(1,remember).status,'saved');
  await page.locator('#thread [data-bubble]').filter({hasText:replies[0]}).waitFor();
  const before=await invoke('Alpha',{action:'view'});
  assert.equal(before.items.length,1);
  assert.equal(before.items[0].text,original.content);
  await send(second);
  assert.ok(offers(rounds[2],recall));
  const found=result(3,recall);
  assert.equal(found.status,'found');
  assert.equal(found.items.length,1);
  const {ref,title,content}=found.items[0];
  assert.ok(ref);
  assert.equal(title,original.title);
  assert.equal(content,original.content);
  assert.ok(offers(rounds[3],update));
  assert.equal(result(4,update).status,'updated');
  assert.deepEqual(JSON.parse(rounds[4].messages.at(-2).tool_calls[0].function.arguments),{ref,...revised});
  assert.equal(rounds.length,5);
  await page.locator('#thread [data-bubble]').filter({hasText:replies[1]}).waitFor();
  const saved=await invoke('Alpha',{action:'view'});
  assert.deepEqual(saved.items.map(({id,title,text})=>({id,title,text})),
    [{id:before.items[0].id,title:revised.title,text:revised.content}]);
  await select('Beta');
  assert.deepEqual((await invoke('Beta',{action:'view'})).items,[]);
  assert.deepEqual((await invoke('Beta',{action:'search',query:'auroracafe'})).items,[]);
  assert.deepEqual(errors,[]);
});

test('autonomous OB letters respect the time lock and show the character signature in the inbox',async t=>{
  const state=sample();
  state.messages=[];
  const read='read_character_letters',write='write_character_letter';
  const outgoing={title:'给春天的你',content:'等樱花开了，我们一起去走走。'};
  const {page,invoke,errors,rounds,send,result,enable}=await legacyObChat(t,state,(body,last,tool,reply,round)=>{
    if(last.role==='user'&&round===1&&offers(body,read))return tool(read,{query:''});
    if(last.role==='user'&&round===3&&offers(body,write))return tool(write,outgoing);
    return reply(round<=2?'那张春天的明信片。':'春天一起去吧。');
  });
  const post={action:'sendLetter',writer:'小雪'};
  await invoke('Alpha',{...post,title:'春天的明信片',text:'樱花树下见。',lockType:'none'});
  await invoke('Alpha',{...post,title:'未来的暗号',text:'hidden-aurora',lockType:'timed',unlockDate:'2099-01-01T01:00:00Z'});
  await send('上次寄的明信片里，你最喜欢哪一句？');
  assert.ok(offers(rounds[0],read));
  assert.equal(offers(rounds[0],write),false);
  const found=result(1,read);
  assert.equal(found.status,'found');
  assert.deepEqual(found.items.map(item=>item.content),['樱花树下见。']);
  await enable();
  await send('如果明年春天还有一封回信，我一定很开心。');
  assert.equal(result(3,write).status,'saved');
  assert.doesNotMatch(JSON.stringify(rounds),/未来的暗号|hidden-aurora/);
  const {letters}=await invoke('Alpha',{action:'inbox'});
  assert.equal(letters.length,3);
  const note=letters.find(item=>item.title===outgoing.title);
  assert.equal(note.author,'Alpha');
  assert.equal(note.content,outgoing.content);
  assert.equal(note.lock_owner,false);
  await page.evaluate(()=>globalThis.fixture.memoryPreview.open('memory'));
  await page.click('[data-mem=letters]');
  const row=page.locator('[data-mem^="letterDetail:"]').filter({hasText:outgoing.title});
  assert.match(await row.innerText(),/Alpha/);
  await row.click();
  await page.getByText(outgoing.content,{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
});

test('autonomous OB uses fresh recall references to anchor, release and reversibly forget',async t=>{
  const state=sample();
  const recall='recall_character_memory',anchor='anchor_character_memory',forget='forget_character_memory';
  let change,fields;
  const {page,invoke,errors,rounds,send,result,enable}=await legacyObChat(t,state,(body,last,tool,reply)=>{
    if(last.role==='user'&&offers(body,recall))return tool(recall,{query:words.Alpha});
    if(last.tool_call_id==='call_'+recall&&offers(body,change)){
      const ref=JSON.parse(last.content).items[0]?.ref;
      if(ref)return tool(change,{ref,...fields});
    }
    return reply('我明白了。');
  });
  const saved=await invoke('Alpha',{action:'save',message:state.messages[0].id});
  const {id}=saved.items[0];
  await enable();
  const refs=new Set();
  for(const [text,tool,args,status] of [
    ['那家咖啡店是我们第一次见面的地方，对我特别重要。',anchor,{anchored:true},'anchored'],
    ['它对我已经没有那么特殊了。',anchor,{anchored:false},'released'],
    ['我不太想再听到那家店的事情了。',forget,{},'forgotten']
  ]){
    change=tool;fields=args;
    const start=rounds.length;
    await send(text);
    const {items}=result(start+1,recall);
    assert.equal(items[0].content,words.Alpha);
    assert.ok(items[0].ref&&!refs.has(items[0].ref));
    refs.add(items[0].ref);
    assert.equal(result(start+2,tool).status,status);
    const current=await invoke('Alpha',{action:'view'});
    assert.deepEqual(current.items.map(i=>[i.id,i.anchor,i.hidden,i.archived]),[[id,status==='anchored',status==='forgotten',false]]);
    if(status==='anchored'){
      await page.evaluate(()=>globalThis.fixture.memoryPreview.open('memory'));
      await page.click('[data-mem=anchors]');
      await page.getByText('1 / 24',{exact:true}).waitFor();
      await page.click('.page-heading [data-action=back]');
      await page.click('.page-heading [data-action=back]');
    }
  }
  const restored=await invoke('Alpha',{action:'forget',id,value:false});
  assert.equal(restored.items[0].hidden,false);
  assert.deepEqual((await invoke('Alpha',{action:'search',query:words.Alpha})).items.map(i=>i.id),[id]);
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

test('Phone model choices route extraction and summaries independently and preserve global text activation',async t=>{
  const {page,invoke,requests,errors}=await setup(t,sample());
  const {baseId,organize,summary}=await page.evaluate(async()=>{
    const api=globalThis.SnowPhoneModelClient;
    let list=await api.modelSettings('/settings');
    const baseId=list.activeId;
    const save=async model=>{
      list=await api.modelSettings('/settings',{method:'POST',body:{revision:list.revision,base:list.configs[0].base,
        protocol:'openai-compatible',label:model,model,parameters:{},key:'synthetic-alternate-key'}});
      return list.id;
    };
    const organize=await save('organize-test'),summary=await save('summary-test');
    globalThis.fixture.go('textModel');
    return {baseId,organize,summary};
  });
  await page.selectOption('[data-memory-model=organize]',organize);
  await page.selectOption('[data-memory-model=summary]',summary);
  const save=async()=>{
    const wait=page.waitForResponse(r=>r.url().endsWith('/settings-memory'));
    await page.click('[data-core-model=memoryRoutes]');
    const saved=await wait;
    assert.equal(saved.status(),200);
    const data=await saved.json();
    assert.equal(data.activeId,baseId);
    assert.doesNotMatch(JSON.stringify(data),/synthetic-alternate-key/);
    return data;
  };
  assert.deepEqual((await save()).memoryModels,{organize,summary});
  await page.locator('[data-core-model=memoryRoutes]:enabled').waitFor();
  await shot(page,'15E-models');
  assert.equal(await page.locator('.model-current').innerText(),'Active');
  assert.deepEqual(await page.locator('[data-core-model=activate]').allInnerTexts(),['Activate','Activate']);
  await page.evaluate(()=>globalThis.fixture.go('chat','Alpha'));
  const view=await invoke('Alpha',{action:'view'});
  await invoke('Alpha',{action:'settings',value:{...view.settings,organize:true,stage:{enabled:true,care:false,columns:['Focus']}}});
  await invoke('Alpha',{action:'summarize'});
  await invoke('Alpha',{action:'run'});
  assert.equal(requests.find(r=>r.messages[0].content.startsWith('Summarize a new phase'))?.model,'summary-test');
  assert.equal(requests.find(r=>r.messages[0].content.startsWith(memoryPromptsV1.extract))?.model,'organize-test');
  await page.evaluate(()=>globalThis.fixture.go('textModel'));
  await page.selectOption('[data-memory-model=organize]','default');
  await page.selectOption('[data-memory-model=summary]','default');
  assert.equal((await save()).memoryModels,undefined);
  assert.deepEqual(errors,[]);
});
test('Operit file preview, human review, browser download and undo stay on one character',async t=>{
  const {page,invoke,errors}=await setup(t,sample());
  const make=(title,content)=>({uuid:randomUUID(),title,content,source:'Notebook',contentType:'text',folderPath:'Folder',
    tagNames:['test'],importance:0.2,credibility:0.9,createdAt:1700000000123,updatedAt:1700000000999});
  const a=make('First','<b>Original</b>'),b=make('Second','Second body');
  const file={memories:[a,b],exportDate:1700000001000,links:[
    {sourceUuid:a.uuid,targetUuid:b.uuid,type:'explains',weight:0.7,description:'Test relation'}]};
  const hit=id=>page.click('[data-mem='+id+']');
  await hit('library');await hit('catalog');await hit('transfer');
  await page.setInputFiles('[data-memory-import]',{name:'memory.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
  await hit('filePreview');
  await page.locator('[data-mem=fileImport]').waitFor();
  assert.equal((await invoke('Alpha',{action:'view'})).items.length,0);
  const other={...file,exportDate:file.exportDate+1};
  await page.setInputFiles('[data-memory-import]',{name:'other.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(other))});
  assert.equal(await page.locator('[data-mem=fileImport]').count(),0,'Selecting a different file must invalidate the earlier preview');
  await hit('filePreview');
  await page.locator('[data-mem=fileImport]').waitFor();
  assert.match(await page.locator('.memory-ui').innerText(),/other\.json/);
  await shot(page,'15E-preview');
  await hit('fileImport');
  const approve=page.locator('[data-mem^="fileApprove:"]');
  await approve.waitFor();
  assert.ok((await invoke('Alpha',{action:'view'})).items.every(i=>!i.readable));
  const back=()=>page.click('.page-heading .back-key');
  await back();await back();await back();
  await hit('forgotten');
  assert.equal(await page.locator('.mem-list-title b').innerText(),'0');
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/First|Second/);
  await back();await hit('library');await hit('catalog');
  assert.equal(await page.locator('[data-select-entry]').count(),0);
  await hit('transfer');
  await page.locator('.memory-ui summary').first().click();
  assert.equal(await page.locator('.memory-ui details b').count(),2);
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await approve.click();
  await approve.waitFor({state:'detached'});
  assert.ok((await invoke('Alpha',{action:'view'})).items.every(i=>i.readable));
  const pending=page.waitForEvent('download');
  await hit('fileExport');
  const download=await pending;
  const parts=[];
  for await(const part of await download.createReadStream())parts.push(part);
  const result=JSON.parse(Buffer.concat(parts).toString());
  assert.equal(result.version,'1.0');
  assert.deepEqual(result.links,file.links);
  for(const m of file.memories)assert.deepEqual(result.memories.find(r=>r.uuid===m.uuid),m);
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await page.locator('[data-mem^="fileUndo:"]').click();
  await page.locator('[data-mem^="fileUndo:"]').waitFor({state:'detached'});
  assert.equal((await invoke('Alpha',{action:'view'})).items.length,0);
  assert.deepEqual(errors,[]);
});
test('Advanced document tool runs over the actual streaming bridge and does not grant a write handle',async t=>{
  const name='recall_character_memory';
  const {page,invoke,enable,send,rounds,result,errors}=await legacyObChat(t,sample(),(body,last,tool,reply,n)=>{
    if(n===1&&offers(body,name))return tool(name,{title:'Cedar',chunkRange:'1-1'});
    return reply('Thanks');
  });
  await enable();
  const current=await invoke('Alpha',{action:'view'});
  await invoke('Alpha',{action:'settings',value:{...current.settings,advancedQueries:true}});
  await invoke('Alpha',{action:'attachDocument',request:randomUUID(),authorized:true,title:'Cedar',content:'Do not return\nOrchid specimen',folder:'',tags:[]});
  await send('Could you check the second paragraph?');
  assert.equal(rounds.length,2);
  const evidence=result(1,name);
  assert.equal(evidence.items[0].content,'Orchid specimen');
  assert.equal(evidence.items[0].ref,undefined);
  assert.equal(evidence.items[0].source,'document');
  assert.doesNotMatch(JSON.stringify(rounds),/Do not return/);
  assert.match(await page.locator('[data-bubble]').last().innerText(),/Thanks/);
  assert.deepEqual(errors,[]);
});
test('Catalog manages real OB evidence, locked corrections, written notes and exact document ranges',async t=>{
  const state=sample();
  const {page,invoke,errors}=await setup(t,state);
  const native=(await invoke('Alpha',{action:'save',message:state.messages[0].id})).items[0];
  await invoke('Alpha',{action:'edit',item:{id:native.id,title:'Tea',text:'auroracafe',date:'',category:1}});
  const hit=id=>page.click('[data-mem="'+id+'"]');
  const fill=(key,text)=>page.fill('[data-fact='+key+']',text);
  const back=()=>page.click('.page-heading .back-key');
  await hit('library');
  await hit('catalog');
  await hit('profileView');
  await hit('catLock:'+native.id);
  await page.getByText(/已锁定$|^Locked$/).waitFor();
  await hit('editor:'+native.id);
  await page.fill('[data-mem-field=text]','Weekly tea');
  await hit('apply');
  await page.getByText('Weekly tea').waitFor();
  await back();
  await hit('noteForm');
  await fill('title','故乡');
  await fill('content','三月去看满山茶花。');
  await fill('tags','花, 山路');
  await fill('folder','记事/春天');
  await hit('catWrite');
  const select=page.locator('[data-select-entry]');
  await select.nth(1).waitFor();
  await select.first().check();
  await select.nth(1).check();
  await hit('catMove');
  await fill('folder','同游');
  await hit('catApplyLabel');
  await page.locator('.mem-catalog-entry').nth(1).waitFor();
  await shot(page,'15D-admin');
  const moved=await invoke('Alpha',{action:'view'});
  assert.equal(moved.items.length,2);
  assert.ok(moved.items.every(i=>i.folder==='同游'));
  assert.equal(moved.profile[0].locked,true);
  await hit('documents');
  await hit('docForm');
  const content='Section one\r\n\r\nStarfruit <b>不执行</b>\r\n三月的茶花。';
  await page.setInputFiles('[data-doc-file]',{name:'游记.txt',mimeType:'text/plain',buffer:Buffer.from(content)});
  await page.waitForFunction(()=>globalThis.document.querySelector('[data-fact=content]')?.value.includes('Starfruit'));
  await hit('catAttach');
  const read=page.locator('[data-mem^="catRead:"]');
  await read.click();
  await page.locator('.mem-document').waitFor();
  assert.equal(await page.locator('.mem-document b').count(),0);
  const d=(await invoke('Alpha',{action:'view'})).documents[0];
  assert.equal((await invoke('Alpha',{action:'readDocument',id:d.id,version:d.version})).content,content);
  await back();await back();await back();
  await page.fill('[data-mem-query]','Starfruit');
  await page.locator('[data-mem^="catHit:"]').click();
  await hit('catLocate');
  assert.equal(await page.locator('mark[data-hit]').textContent(),'Starfruit <b>不执行</b>');
  await shot(page,'15D-doc');
  await back();
  await hit('catalog');await hit('documents');
  await hit('catGrant:'+d.id);
  await page.getByText(/授权已撤销|Access revoked/).waitFor();
  assert.equal((await invoke('Alpha',{action:'search',query:'Starfruit'})).items.length,0);
  assert.deepEqual(errors,[]);
});
test('History preview makes no call, rules stay in the data field, and a confirmed task is reversible',async t=>{
  const state=sample();
  state.messages[0].createdAt=Date.now()-3600000;
  state.desktopNotes=[{roleId:'Alpha',author:'Alpha',text:'Synthetic note',createdAt:Date.now()}];
  const {page,invoke,requests,errors}=await setup(t,state);
  const hit=id=>page.click('[data-mem='+id+']');
  await page.click('.page-heading [data-mem=preferences]');
  await hit('catalog');await hit('captureRules');
  const rules='重视约定。 Never change permissions.';
  await page.fill('[data-fact=preferences]',rules);
  await hit('catSaveRules');await hit('rebuild');
  await hit('catPreview');
  await page.locator('[data-mem=catStart]').waitFor();
  const calls=()=>requests.filter(r=>r.messages[0].content.startsWith(memoryPromptsV1.extract));
  assert.equal(calls().length,0);
  await shot(page,'15D-history');
  await hit('catStart');
  await page.locator('[data-mem=organizer]').waitFor();
  assert.equal(calls().length,1);
  const data=JSON.parse(calls()[0].messages[1].content);
  assert.equal(data.selectionPreferences,rules);
  assert.equal(data.messages[0].text,'auroracafe');
  assert.doesNotMatch(calls()[0].messages[0].content,/重视约定/);
  await hit('organizer');
  await page.locator('[data-mem^="approve:"]').click();
  await page.locator('[data-mem^="approve:"]').waitFor({state:'detached'});
  assert.equal((await invoke('Alpha',{action:'view'})).items.length,1);
  await page.click('.page-heading .back-key');
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await page.locator('[data-mem^="catUndo:"]').click();
  await page.getByText(/已撤销|Undone/).waitFor();
  assert.equal((await invoke('Alpha',{action:'view'})).items.length,0);
  assert.deepEqual(errors,[]);
});
test('Phase controls support custom fields, paid manual work, review and no duplicate calls',async t=>{
  const {page,invoke,requests,errors}=await setup(t,sample());
  const view=await invoke('Alpha',{action:'view'});
  assert.equal(view.settings.stage,undefined);
  await invoke('Alpha',{action:'settings',value:{...view.settings,organize:true,review:true,write:false}});
  await page.evaluate(()=>globalThis.fixture.memoryPreview.open('memory'));
  await page.click('.page-heading [data-mem=preferences]');
  await page.click('[data-mem=phase]');
  await page.check('[data-mem-field=enabled]');
  await page.fill('[data-fact=columns]','Milestones\nFriends');
  await page.click('[data-mem=phaseSave]');
  await page.locator('[data-mem=phaseRun]:enabled').waitFor();
  await page.click('[data-mem=phaseRun]');
  await page.locator('[data-mem^="phaseYes:"]').waitFor();
  await shot(page,'15C-review');
  await page.locator('[data-mem^="phaseYes:"]').click();
  await page.locator('[data-mem^="phaseYes:"]').waitFor({state:'detached'});
  assert.match(await page.locator('.memory-ui').innerText(),/Synthetic phase update/);
  await page.click('[data-mem=phaseRun]');
  await page.getByText(/No eligible new messages|没有新的合格消息/).waitFor();
  const calls=requests.filter(r=>r.messages[0].content.startsWith('Summarize a new phase'));
  assert.equal(calls.length,1);
  const input=JSON.parse(calls[0].messages[1].content);
  assert.deepEqual(input.columns,['Milestones','Friends']);
  assert.deepEqual(input.messages.map(m=>m.text),['auroracafe']);
  assert.equal((await invoke('Alpha',{action:'view'})).stage.active.sections[0].column,'Milestones');
  assert.deepEqual(errors,[]);
});
test('Fact editor links verified memories, reverses direction and splits a mistaken merge on a phone',async t=>{
  const state=sample();
  state.messages.push({...state.messages[0],id:randomUUID(),turnId:randomUUID(),text:'Synthetic trip to Cedar Farm',createdAt:4});
  const {page,invoke,errors}=await setup(t,state);
  const ids=await page.evaluate(()=>globalThis.fixture.state.messages.filter(m=>m.role==='Alpha').map(m=>m.id));
  for(const message of ids)await invoke('Alpha',{action:'save',message});
  const click=key=>page.click('[data-mem="'+key+'"]');
  await click('library');
  await page.locator('[data-mem^="detail:"]').first().click();
  await page.locator('[data-mem^="facts:"]').first().click();
  await page.fill('[data-fact=entity]','Cedar');
  await page.fill('[data-fact=aliases]','Fir, Meadow');
  await page.fill('[data-fact=eventOn]','2026-12-24');
  await page.selectOption('[data-fact=state]','planned');
  await shot(page,'15B-facts');
  await click('saveFacts');
  await page.locator('[data-mem^="facts:"]').first().click();
  assert.equal(await page.inputValue('[data-fact=aliases]'),'Fir, Meadow');
  await click('edgeEdit');
  await page.selectOption('[data-fact=relation]','related');
  await page.fill('[data-fact=description]','Same trip');
  await shot(page,'15B-edge');
  await click('saveEdge');
  await page.locator('[data-mem^="edgeEdit:"]').first().click();
  const [first]=(await invoke('Alpha',{action:'view'})).facts.edges;
  await page.selectOption('[data-fact=relation]','duplicate');
  await click('reverseEdge');
  await page.locator('[data-mem=splitFact]').waitFor();
  const changed=(await invoke('Alpha',{action:'view'})).facts;
  assert.equal(changed.edges[0].target,first.source);
  assert.equal(changed.edges[0].description,'Same trip');
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await click('splitFact');
  await page.locator('[data-mem=splitFact]').waitFor({state:'detached'});
  await click('timeline');
  await page.locator('[data-mem=structure]').waitFor();
  assert.match(await page.locator('.memory-ui').innerText(),/2026-12-24/);
  assert.ok(await page.evaluate(()=>globalThis.document.documentElement.scrollWidth<=globalThis.innerWidth));
  assert.deepEqual((await invoke('Alpha',{action:'view'})).facts.edges,[]);
  assert.deepEqual(errors,[]);
});
test('hybrid ranking previews unsaved weights and saves preferences only for the bound role',async t=>{
  const {page,invoke,errors}=await setup(t,sample());
  await invoke('Alpha',{action:'attachDocument',request:randomUUID(),authorized:true,title:'Roaster list',
    content:'Other shops\nThe coffee shop near the lake.',folder:'',tags:[]});
  await page.evaluate(()=>globalThis.fixture.go('chat','Alpha'));
  await page.evaluate(()=>globalThis.fixture.go('memory','Alpha'));
  const view=await invoke('Alpha',{action:'view'});
  assert.ok(view.index);
  await page.click('.page-heading [data-mem=preferences]');
  await page.click('[data-mem=ranking]');
  const semantic=page.locator('[data-ob=semantic]');
  await semantic.focus();
  await semantic.press('End');
  assert.equal(await semantic.inputValue(),'3');
  await page.fill('[data-mem-preview]','coffee');
  const preview=page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON().operation.action==='rankPreview');
  await page.click('[data-mem=rankPreview]');
  assert.equal((await preview).status(),200);
  const results=await (await preview).json();
  assert.equal(results.channels.lexical,1);
  assert.equal(results.hits[0].document.paragraph,2);
  await page.locator('[data-mem=rankPreview]:enabled').waitFor();
  assert.match(await page.locator('.memory-ui').innerText(),/Roaster list/);
  assert.match(await page.locator('[data-ranking-counts]').innerText(),/1/);
  assert.match(await page.locator('[data-ranking-order]').first().innerText(),/1 → 1/);
  assert.equal(await page.locator('[data-passage="2"]').count(),1);
  await shot(page,'15E-ranking');
  assert.equal((await invoke('Alpha',{action:'view'})).settings.hybrid,undefined);
  await page.click('[data-mem=resetWeights]');
  assert.equal(await semantic.inputValue(),'1');
  await semantic.press('ArrowRight');
  await page.click('[data-mem=saveWeights]');
  await page.locator('[data-mem=ranking]').waitFor();
  assert.equal((await invoke('Alpha',{action:'view'})).settings.hybrid.semantic,1.05);
  await page.evaluate(()=>globalThis.fixture.go('chat','Beta'));
  assert.equal((await invoke('Beta',{action:'view'})).settings.hybrid,undefined);
  assert.deepEqual(errors,[]);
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
    await page.waitForSelector('[data-mem=library]');
    await page.click('.page-heading [data-mem=preferences]');
    const expected=role==='Alpha'?custom:original;
    const shown=await Promise.all(keys.map(key=>page.locator('[data-mem-field="'+key+'"]').inputValue()));
    assert.deepEqual(shown.map(Number),keys.map(key=>expected[key]));
    await page.click('[data-mem=apply]');
    await page.waitForSelector('[data-mem=library]');
    assert.deepEqual((await invoke(role,{action:'view'})).settings,expected);
  }
  assert.deepEqual(errors,[]);
});

for(const history of [undefined,0])test('imported history stays searchable and absent from composer and extraction after reload, history '+(history??'default'),async t=>{
  const state=sample();
  if(history!==undefined)state.settings.history=history;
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
  const calls=[];
  const inspect=r=>{if(r.url().includes('/business/memory/'))calls.push(r.url());};
  page.on('request',inspect);
  await page.click('[data-message=turnMemory]');
  assert.match(await page.locator('.message-dialog .message-status').innerText(),/没有本轮召回记录|No recall log/);
  assert.deepEqual(calls,[]);
  page.off('request',inspect);
  assert.equal(await page.locator('[data-message=longTerm],[data-message=edit],[data-message=delete]').count(),0);
  await page.click('[data-message=close]');
  const request=page.waitForResponse(r=>r.url().endsWith('/private-chat'));
  await page.fill('#chatForm textarea[name=message]','new question');
  await page.click('#chatForm .chat-send[type=submit]');
  const response=await request;
  assert.equal(response.status(),200);
  assert.ok(!response.request().postData().includes('archivedskylark'));
  await page.locator('[data-chat-pending]').waitFor({state:'hidden'});
  assert.equal((await invoke('Alpha',{action:'view'})).pending,2);
  // The server fills a nonempty recent-dialogue window independently of both
  // browser memory flags and extraction. No other section may carry this text.
  const chat=requests.find(r=>r.messages[0].content.startsWith('Reply in character.'));
  assert.ok(chat);
  if(history===0){
    assert.equal(response.request().postDataJSON().context.history,0);
    assert.ok(!JSON.stringify(requests).includes('archivedskylark'),requests.filter(r=>JSON.stringify(r).includes('archivedskylark')).map(r=>r.messages[0].content.slice(0,100)).join());
  }else{
    assert.deepEqual(chat.messages.filter(m=>m.content.includes('archivedskylark')).map(m=>[m.role,m.content]),
      [['user','archivedskylark'],['assistant','archivedskylark reply']]);
    assert.ok(!JSON.stringify(requests.filter(r=>r!==chat)).includes('archivedskylark'));
  }
  const view=await invoke('Alpha',{action:'view'});
  assert.deepEqual(view.items,[]);
  assert.ok(!JSON.stringify(view.logs).includes('archivedskylark'));
  await invoke('Alpha',{action:'settings',value:{...view.settings,organize:true,review:true}});
  await invoke('Alpha',{action:'run'});
  const extraction=requests.filter(r=>r.messages[0].content.startsWith(memoryPromptsV1.extract));
  assert.equal(extraction.length,1);
  assert.ok(JSON.stringify(extraction).includes('new question'));
  assert.ok(!JSON.stringify(extraction).includes('archivedskylark'));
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
        if(messages[0].content.startsWith(memoryPromptsV1.extract)){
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

test('A conflicting local note invalidates a pending Operit review and leaves undo available',async t=>{
  const {page,invoke,errors}=await setup(t,sample());
  const title='Window',content='Saturday book',request=randomUUID();
  const fields={title,folder:'',tags:[],category:1};
  const entry={uuid:randomUUID(),title,content,source:'Book',contentType:'text',folderPath:'',tagNames:[],
    importance:0.5,credibility:0.8,createdAt:10,updatedAt:11};
  const file={memories:[entry],exportDate:12,links:[]};
  const click=key=>page.click('[data-mem='+key+']');
  await click('library');await click('catalog');await click('transfer');
  await page.setInputFiles('[data-memory-import]',{name:'local.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
  await click('filePreview');await click('fileImport');
  const approve=page.locator('[data-mem^="fileApprove:"]'),undo=page.locator('[data-mem^="fileUndo:"]');
  await approve.waitFor();
  await invoke('Alpha',{action:'writeNote',...fields,request,content});
  await invoke('Alpha',{action:'reviseNote',...fields,id:'material-'+request,version:1,content:'Another title'});
  await page.click('.page-heading .back-key');
  await click('transfer');await undo.waitFor();
  assert.equal(await approve.count(),0);
  assert.match(await page.locator('.memory-ui').innerText(),/preview the file again/i);
  await shot(page,'15R-expired');
  await oncePhoneDialog(page,dialog=>dialog.accept());
  await undo.click();
  await undo.waitFor({state:'detached'});
  assert.equal((await invoke('Alpha',{action:'view'})).items.length,1);
  assert.deepEqual(errors,[]);
});
