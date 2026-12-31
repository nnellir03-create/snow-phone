import {probePhone} from '../../tests/phone-fixture.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {brotliDecompressSync,gunzipSync} from 'node:zlib';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {account,openAccount,origin} from './web-account-fixture.mjs';

const initial={user:{name:'User'},settings:{},messages:[],
  roles:['a','b','c','d'].map(id=>({id,name:id,permissions:{}}))};

test('the account entry negotiates lossless compression without caching or encoding an error',async t=>{
  const root=await mkdtemp(join(tmpdir(),'open-speed-'));
  const {app,socketPath}=await account(root,initial);
  t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true,maxRetries:4});});
  const host=new URL(origin).host;
  const load=async (path,accept)=>new Promise((resolve,reject)=>{
    const req=request({socketPath,method:'GET',path,headers:{host,'accept-encoding':accept},agent:false},res=>{
      const parts=[];
      res.on('data',chunk=>parts.push(chunk));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
    });
    req.on('error',reject);
    req.end();
  });
  const speech=await load('/voice-runtime/speech-segmenter.mjs','identity');
  assert.equal(speech.status,200);
  assert.match(speech.headers['content-type'],/^text\/javascript/);
  assert.match(speech.body.toString(),/splitSpeech/);
  assert.equal((await load('/voice-runtime/unlisted.mjs','identity')).status,404);
  const plain=await load('/ai/sqlite-page.js','gzip;q=0,br;q=0');
  assert.equal(plain.status,200);
  assert.equal(plain.headers['content-encoding'],undefined);
  for(const [accept,encoding,decode] of [['gzip, br','br',brotliDecompressSync],['gzip, br;q=0','gzip',gunzipSync]]){
    const result=await load('/ai/sqlite-page.js',accept);
    assert.equal(result.headers['content-encoding'],encoding);
    assert.match(result.headers.vary,/Accept-Encoding/i);
    assert.deepEqual(decode(result.body),plain.body);
    const html=await load('/',accept);
    assert.equal(html.headers['content-encoding'],encoding);
    assert.match(html.headers['cache-control'],/no-store/);
    const page=decode(html.body).toString();
    assert.match(page,/openSnowPhonePage/);
    const files=[...page.matchAll(/src="(frontend\/[^"]+\.js)"/g)].map(match=>match[1]);
    assert.equal(files.length,new Set(files).size);
    assert.ok(files.length<=9);
    assert.ok(files.includes('frontend/phone-shell.js'));
    const shell=await load('/frontend/phone-shell.js',accept);
    assert.equal(shell.status,200);
    assert.equal(shell.headers['content-encoding'],encoding);
    assert.match(decode(shell.body).toString(),/function createRoute\(/);
    assert.ok(html.body.length<decode(html.body).length/2);
  }
  const denied=await load('/api/v1/business/messages?role=a','br');
  assert.equal(denied.status,401);
  assert.equal(denied.headers['content-encoding'],undefined);
});

test('a slow role does not delay the next role and saved role order stays intact',async t=>{
  const {page}=await openAccount(t,initial,html=>probePhone(html,
    'globalThis.fixtureRoles=state.roles.map(role=>role.id);'));
  let active=0,peak=0;
  await page.route('**/business/desktop-role?*',async route=>{
    peak=Math.max(peak,++active);
    await new Promise(done=>setTimeout(done,120));
    active--;
    await route.fallback();
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>globalThis.fixtureRoles),['a','b','c','d']);
  assert.ok(peak>=2&&peak<=3,'observed '+peak+' simultaneous role reads');
});

test('account startup stays visible while scripts load and offers retry on failure',async t=>{
  const {page}=await openAccount(t,initial);
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  await page.route('**/frontend/phone-shell.js',async route=>{await gate;await route.abort()});
  await page.goto(origin,{waitUntil:'commit'});
  try{await page.locator('#snow-startup').waitFor({timeout:2000})}finally{release()}
  await page.locator('#snow-startup a').waitFor();
  assert.equal(await page.locator('#snow-startup').getByText('User').count(),0);
  await page.unroute('**/frontend/phone-shell.js');
  await page.locator('#snow-startup a').click();
  await page.locator('#view > *').first().waitFor();
  assert.equal(await page.locator('#snow-startup').count(),0);
});

for(const mode of ['download','execution'])test('account client failure blocks private rendering on '+mode,async t=>{
  const {page}=await openAccount(t,initial);
  await page.route('**/account-client.js',route=>mode==='download'?route.abort():route.fulfill({contentType:'text/javascript',body:'void 0'}));
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(await page.locator('#view > *').count(),0);
  assert.equal(await page.locator('#snow-startup a').isVisible(),true);
});

test('restoration cancels the final version check and releases the save lock',async t=>{
  const {page}=await openAccount(t,initial);
  await page.goto(origin,{waitUntil:'networkidle'});
  const result=await page.evaluate(async()=>{
    const client=globalThis.SnowPhoneModelClient,head=client.pageTransaction.bind(client);
    const stamp=await head();
    let reads=0,cancelled=false;
    client.pageTransaction=(_,signal)=>{
      if(!reads++)return {...stamp,sequence:stamp.sequence+1};
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>{cancelled=true;reject(signal.reason)},{once:true}));
    };
    await Promise.race([client.confirmRestoredPage(AbortSignal.timeout(500)).catch(()=>{}),new Promise(resolve=>setTimeout(resolve,1200))]);
    return {cancelled,locked:(await navigator.locks.query()).held.some(lock=>lock.name.startsWith('snow-phone-page-'))};
  });
  assert.deepEqual(result,{cancelled:true,locked:false});
});

test('desktop and a settings save do not wait for unrelated conversation history',async t=>{
  const {page,authority}=await openAccount(t,initial,html=>probePhone(html,'globalThis.testStore=legacyStore;globalThis.saveSetting=async()=>{state.settings.history=15;return save()};globalThis.openRole=()=>go("chat","d");'));
  const repo=authority.repo.conversations;
  for(let i=0;i<105;i++){
    const id='entry-'+i;
    repo.saveMessages('d',crypto.randomUUID(),{action:'append',messages:[{id,profile:{id,role:'d',author:'user',text:'Synthetic '+i,createdAt:Date.now()+i}}]});
  }
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  for(const url of ['**/business/messages?role=d*','**/business/conversation-window?role=d*','**/business/calls?role=d*','**/business/character-life?*role=d*'])
    await page.route(url,async route=>{await gate;await route.fallback()});
  await page.goto(origin,{waitUntil:'commit'});
  try{
    await page.locator('#dock [data-go=messages]').waitFor({timeout:3500});
    const count=await page.evaluate(async()=>{
      const store=globalThis.testStore,data=store.readState();
      if(!await globalThis.saveSetting())throw Error('settings_save_failed');
      return data.messages.length;
    });
    assert.ok(count<=100);
    assert.equal(repo.list('d',200).items.length,105);
  }finally{release()}
  await page.evaluate(()=>globalThis.openRole());
  await page.locator('[data-older]').click();
  await page.getByText('Synthetic 0',{exact:true}).waitFor({state:'attached'});
});

async function windowFixture(t,size,custom=()=>({})){
  const {page,authority:{repo}}=await openAccount(t,{...initial,settings:{behavior0:true},togetherRoleId:'a',
    couples:{a:{acceptedAt:Date.now()-86400000}}},html=>probePhone(html,`
    globalThis.openRole=id=>go('chat',id);
    globalThis.jumpSource=()=>showChatSource(undefined,{role:'a',id:'a0'});
    globalThis.syncRemote=()=>syncChatWithdrawals(true);
    globalThis.more=()=>pageWrites.earlierMessages('a');
    globalThis.check=()=>({ids:state.messages.filter(m=>m.role==='a').map(m=>m.id),
      preview:state.messages.at(-1).quotePreviews,more:legacyStore.hasEarlierMessages('a'),
      memories:replyContext.history('a',messages('a').at(-1)).memories});
    globalThis.saveWindow=()=>{state.settings.history=15;return save()};
    globalThis.removeLatest=()=>{state.messages.pop();return save()};
  `));
  const append=(i,extra={},role='a')=>{
    const id=role+i;
    repo.conversations.saveMessages(role,crypto.randomUUID(),{action:'append',messages:[{id,
      profile:{role,id,text:'Line'+i,createdAt:1700000000000+i,author:'user',...extra}}]});
  };
  for(let i=0;i<size;i++)append(i,custom(i));
  return {page,repo,append};
}
for(const partial of [false,true])test('window privacy invalidates remote previews, partial='+partial,async t=>{
  const {page,repo}=await windowFixture(t,110,i=>i===0&&partial?
    {bubbleParts:['Line0','Other'],bubbleIds:['first','second'],text:'Line0\nOther'}:
    i===109?{quotes:[{id:'a0',...(partial&&{bubbleId:'first'})}]}:{});
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openRole('a'));
  const quote=page.locator('#thread .chat-quote');
  assert.equal(await quote.textContent(),'Line0');
  const target={id:'a0',revision:1};
  repo.conversations.saveMessages('a',crypto.randomUUID(),partial?
    {action:'edit',target,patch:{bubbleParts:['Other'],bubbleIds:['second'],text:'Other'}}:{action:'withdraw',targets:[target]});
  await page.evaluate(()=>globalThis.syncRemote());
  assert.deepEqual((await page.evaluate(()=>globalThis.check())).preview,[null]);
  assert.notEqual(await quote.textContent(),'Line0');
});
for(const size of [30,115,101])test('window cursor survives save with '+size+' rows',async t=>{
  const {page,append}=await windowFixture(t,size);
  await page.goto(origin,{waitUntil:'networkidle'});
  if(size===101){
    await page.evaluate(()=>globalThis.openRole('a'));
    assert.equal(await page.evaluate(()=>globalThis.removeLatest()),true);
  }else{
    append(size,{author:'char',kind:'proactive'});
    assert.equal(await page.evaluate(()=>globalThis.saveWindow()),true);
    await page.evaluate(()=>globalThis.openRole('a'));
  }
  const result=await page.evaluate(async()=>{
    if(globalThis.check().more)await globalThis.more();
    return globalThis.check();
  });
  assert.deepEqual(result.ids,Array.from({length:size+(size===101?-1:1)},(_,i)=>'a'+i));
  assert.equal(result.more,false);
});
test('window memory is independent of manual pagination',async t=>{
  const {page}=await windowFixture(t,115,i=>i?{}:{remembered:true});
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openRole('a'));
  assert.deepEqual((await page.evaluate(()=>globalThis.check())).memories,['Line0']);
  await page.evaluate(()=>globalThis.more());
  assert.deepEqual((await page.evaluate(()=>globalThis.check())).memories,['Line0']);
});
test('window ignores late role load after switching chats',async t=>{
  const {page,append}=await windowFixture(t,30);
  append(40,{},'b');
  await page.goto(origin,{waitUntil:'networkidle'});
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route('**/business/conversation-window?role=a*',async r=>{await hold;await r.fallback()});
  const request=page.waitForRequest('**/business/conversation-window?role=a*');
  const old=page.evaluate(()=>globalThis.openRole('a'));
  await request;
  try{await page.evaluate(()=>globalThis.openRole('b'))}finally{release()}
  await old;
  assert.equal((await page.evaluate(()=>globalThis.check())).ids.length,12);
  await page.locator('#thread .mine[data-bubble]').click();
  await page.locator('dialog [data-message=quote]').waitFor({timeout:2000});
});
test('window invitation history works directly from desktop',async t=>{
  const {page}=await windowFixture(t,17,i=>i===0?{kind:'togetherInvite'}:i===1?
    {kind:'togetherInvite',author:'char',invitationQuestion:'Which photo?',invitationAnswerId:'a0'}:{});
  await page.goto(origin,{waitUntil:'networkidle'});
  const app=page.locator('[data-desktop-app="情侣空间"]');
  for(let i=1;i<=3&&!await app.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
  await app.tap();
  await page.locator('[data-together-tab=invites]').tap();
  await page.getByText('Which photo?',{exact:true}).first().waitFor({timeout:2000});
});

for(const mode of ['advancing','unstable','replacement'])test('startup bounds read-only snapshot retries for '+mode,async t=>{
  const {page}=await openAccount(t,initial);
  await page.addInitScript(mode=>{
    const request=globalThis.fetch;
    globalThis.headReads=0;
    globalThis.fetch=async(...args)=>{
      const response=await request(...args);
      if(!response.url.endsWith('/business/page')||args[1]?.method==='PUT')return response;
      const head=await response.json(),step=globalThis.headReads++;
      if(mode==='replacement'&&step)head.generation='different';
      else head.sequence+=mode==='advancing'?Math.min(2,step):step;
      return Response.json(head);
    };
  },mode);
  const writes=[];
  page.on('request',r=>{if(r.method()==='PUT')writes.push(r.url())});
  await page.goto(origin,{waitUntil:'networkidle'});
  const ready=mode==='advancing';
  assert.equal(await page.locator('#dock [data-go=messages]').isVisible(),ready);
  assert.equal(await page.locator('#snow-startup a').isVisible(),!ready);
  assert.equal(await page.evaluate(()=>globalThis.headReads),mode==='replacement'?2:4);
  assert.deepEqual(writes,[]);
});
for(const stalled of ['lock','receipt'])test('startup times out a stalled '+stalled+' without dropping recovery evidence',async t=>{
  const {page,context,authority}=await openAccount(t,initial);
  await page.goto(origin,{waitUntil:'networkidle'});
  const id=crypto.randomUUID(),generation=authority.generation,key='snow-phone-page-ack:'+generation+':'+id;
  if(stalled==='lock')await page.evaluate(generation=>new Promise(ready=>{
    void navigator.locks.request('snow-phone-page-'+generation,()=>new Promise(resolve=>{globalThis.unlock=resolve;ready()}));
  }),generation);
  else await page.evaluate(key=>globalThis.localStorage.setItem(key,JSON.stringify({sequence:1,digest:'0'.repeat(64)})),key);
  const peer=await context.newPage();
  await peer.addInitScript(()=>{
    const timer=globalThis.setTimeout;
    globalThis.setTimeout=(fn,ms,...args)=>timer(fn,ms===25000?700:ms,...args);
  });
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  let queries=0;
  await peer.route('**/business/page-receipt?*',async route=>{queries++;await hold;await route.abort()});
  try{
    await peer.goto(origin,{waitUntil:'commit'});
    await peer.locator('#snow-startup a').waitFor({timeout:5000});
    assert.equal(await peer.locator('#view > *').count(),0);
    assert.equal(queries,stalled==='receipt'?1:0);
    if(stalled==='receipt')assert.ok(await page.evaluate(k=>globalThis.localStorage.getItem(k),key));
    else assert.equal(await page.evaluate(async()=>(await navigator.locks.query()).pending.length),0);
  }finally{
    release();
    await page.evaluate(()=>globalThis.unlock?.());
  }
});

test('a calendar source link opens and highlights an unloaded message',async t=>{
  const {page}=await windowFixture(t,115);
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.jumpSource());
  assert.equal(await page.locator('#thread .source-flash[data-message-id=a0]').count(),1);
});
test('message operations resolve a stable identity after an older page changes indices',async t=>{
  const {page}=await windowFixture(t,115);
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openRole('a'));
  await page.evaluate(()=>globalThis.more());
  await page.locator('#thread [data-message-id=a114]').click();
  await page.locator('dialog [data-message=quote]').click();
  assert.equal(await page.locator('[data-quote-drafts] [data-quote-id]').textContent(),'Line114');
});

test('inspection details load only on demand and survive unrelated writes without losing shared summaries',async t=>{
  const seed={...initial,settings:{reversePeek:{mode:'all'}},
    inspectedPhones:{a:{content:{photos:[{title:'private photo'}],posts:[{caption:'private post'}],
      notes:[{title:'private note'}],funds:{bank:12345,savings:23456,cash:34567}}}},
    inspectLikes:{a:{caption:true}},inspectCards:{a:{label:'private card'}},
    inspectSent:{thread:[{text:'private reply'}]},reelSaves:{'a|example':true}};
  const {page,authority:{repo}}=await openAccount(t,seed,html=>probePhone(html,`
    globalThis.inspection=()=>go('查手机');
    globalThis.tryUnloadedWrite=async()=>{
      const base=legacyStore.readState();
      try{
        await legacyStore.commitRaw(JSON.stringify({...base,inspectSent:{},reelSaves:{new:true}}),legacyStore.readVersion());
        return 'unexpected write';
      }catch(error){return error.message}
    };
    globalThis.summary=()=>({funds:roleAccount('a').opening,peek:readPassivePhoneApp(legacyStore.readState(),'a',{app:'peek'})});
    globalThis.currentInspection=()=>[state.inspectedPhones,state.inspectSent,state.inspectCards,state.inspectLikes,state.reelSaves];
    globalThis.editPhone=()=>{state.inspectCards.a.label='new label';return save()};
    globalThis.changePreference=()=>{state.settings.history=30;return save()};
  `));
  const full=()=>[repo.apps.read().apps.filter(r=>r.id.startsWith('inspect')),repo.social.read().reels];
  const before=full();
  let requests=0,release;
  const gate=new Promise(resolve=>{release=resolve});
  const results=[];
  page.on('response',r=>{
    if(/\/business\/(social|remaining-apps)(\?|$)/.test(r.url()))results.push(r.text());
  });
  await page.route('**/business/inspection-page',async r=>{requests++;await gate;await r.fallback()});
  await page.goto(origin,{waitUntil:'networkidle'});
  try{
    assert.equal(await page.evaluate(()=>globalThis.tryUnloadedWrite()),'business_revision_conflict');
    assert.equal(await page.evaluate(()=>globalThis.changePreference()),true);
    assert.deepEqual(full(),before);
    assert.equal(requests,0);
    assert.ok(results.length>=2);
    for(const body of await Promise.all(results))assert.doesNotMatch(body,/private photo|private post|private note|private card|private reply|a\|example/);
    assert.deepEqual(await page.evaluate(()=>globalThis.summary()),{
      funds:{role:'a',bank:12345,savings:23456,cash:34567},peek:{status:'ok',summary:JSON.stringify({saved:true,photos:1,posts:1})}
    });
  }finally{release()}
  await page.evaluate(()=>globalThis.inspection());
  assert.equal(requests,1);
  assert.deepEqual(await page.evaluate(()=>globalThis.currentInspection()),[seed.inspectedPhones,seed.inspectSent,seed.inspectCards,seed.inspectLikes,seed.reelSaves]);
  assert.equal(await page.evaluate(()=>globalThis.editPhone()),true);
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.inspection());
  assert.equal((await page.evaluate(()=>globalThis.currentInspection()))[2].a.label,'new label');
  assert.deepEqual(full()[1],before[1]);
});

test('desktop role summaries do not duplicate shared calendar and board records',async t=>{
  const {page}=await openAccount(t,{...initial,
    desktopNotes:[{id:'shared',roleId:'a',author:'a',text:'Shared board text',createdAt:Date.now()}]});
  const roles=[];
  page.on('response',r=>{if(r.url().includes('/desktop-role?'))roles.push(r.json())});
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.equal(roles.length,4);
  for(const row of await Promise.all(roles)){
    assert.deepEqual(Object.keys(row.details.collections).sort(),['daily-attempt','diary','habit-wakeup','schedule']);
  }
  assert.ok(await page.getByText('Shared board text',{exact:true}).count());
});

test('an inspection load arriving after navigation cannot replace drafts or become a save baseline',async t=>{
  const {page,authority:{repo}}=await openAccount(t,{...initial,inspectSent:{a:[{text:'saved reply'}]}},
    html=>probePhone(html,`globalThis.visit=target=>go(target,target==='chat'?'a':undefined);
      globalThis.loaded=()=>[state.inspectSent,legacyStore.readState().inspectSent,legacyStore.needsInspection()];`));
  await page.goto(origin,{waitUntil:'networkidle'});
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route('**/business/inspection-page',async r=>{await hold;await r.fallback()});
  const request=page.waitForRequest('**/business/inspection-page');
  const result=page.evaluate(()=>globalThis.visit('查手机'));
  const draft=page.locator('#chatForm textarea[name=message]');
  try{
    await request;
    await page.evaluate(()=>globalThis.visit('chat'));
    await draft.fill('keep draft');
  }finally{release()}
  await result;
  assert.equal(await draft.inputValue(),'keep draft');
  assert.deepEqual(await page.evaluate(()=>globalThis.loaded()),[undefined,undefined,true]);
  assert.equal(repo.apps.read().apps.find(r=>r.id==='inspectSent').value.a[0].text,'saved reply');
});
