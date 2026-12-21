import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'snow-phone-restart-'));
  const base=join(root,'base'),live=join(root,'live');
  const seed=new ProfileRepository(join(root,'seed.sqlite3'),join(root,'media'));
  const state={user:{name:'原名'},roles:[{id:'a',name:'甲',permissions:{}}],notes:[],messages:[],
    shopping:{cart:[{id:'item',title:'茶',qty:2,cents:125,selected:true}],addresses:[],orders:[]},
    wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  await publishCandidate(live,base,await auditCandidate(base,input,root));
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  let app,context,calls=0;
  const finish=async()=>{await context?.close();await app?.close();};
  t.after(async()=>{await finish();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});assert.equal(calls,0);});
  return async(path='/')=>{
    await finish();
    const authority=await openAuthority(live);
    app=createCore({port,authority,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
      transport:()=>{calls++;throw Error('Unexpected upstream');}});
    const origin=await app.listen({host:'127.0.0.1',port});
    context=await chromium.launchPersistentContext(join(root,'browser'),{headless:true});
    const page=context.pages()[0];
    const receipts=[],errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('dialog',dialog=>dialog.dismiss());
    page.on('request',request=>{if(request.url().includes('/page-receipt?'))receipts.push(request.url());});
    page.on('response',async response=>{
      if(response.url().endsWith('/business/page')&&response.status()>=400)t.diagnostic(await response.text().catch(()=>''));});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||url.pathname.startsWith('/api/music'))return route.abort();
      if(!route.request().isNavigationRequest())return route.continue();
      const res=await route.fetch();
      // Test-only handles to the original module closure. No replacement storage or save functions.
      const html=(await res.text()).replace('async function save(avatarUpdate){',
        'globalThis.testPage={state,save,go,get saving(){return outstandingSaves;},apps,giveSimulatedGift,useBookStore,loadBookShelf,showChatTransfer};async function save(avatarUpdate){');
      await route.fulfill({response:res,body:html});
    });
    await page.goto(origin+path);
    await page.waitForLoadState('networkidle');
    assert.deepEqual(errors,[]);
    assert.ok(await page.evaluate(()=>!!globalThis.testPage));
    return {page,repo:authority.repo,receipts,errors};
  };
}

test('E3 lost PUT and receipt across full browser and Fastify restart reconcile before same-turn retry',async t=>{
  const boot=await setup(t);
  const first=await boot();
  first.repo.appGrants().allow('a','wallet.gift');
  let id;
  await first.page.route('**/business/page-receipt?*',route=>route.abort());
  await first.page.route('**/business/page',async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    id=route.request().postDataJSON().changes[0].body.operationId;
    assert.equal((await route.fetch()).status(),200);
    await route.abort();
  });
  const gift=()=>globalThis.testPage.giveSimulatedGift('a','turn-1',{cents:10},new AbortController().signal).then(row=>row.status,()=> 'unknown');
  assert.equal(await first.page.evaluate(gift),'unknown');
  assert.equal(first.receipts.length,1);
  const before=first.repo.watermark();
  assert.equal(first.repo.apps.read().wallet.balance,1010);
  const next=await boot('/snow-phone');
  assert.equal(await next.page.evaluate(gift),'already_recorded');
  assert.equal(next.repo.apps.read().wallet.balance,1010);
  assert.deepEqual(next.repo.watermark(),before);
  assert.equal(await next.page.evaluate(()=>globalThis.testPage.state.messages.filter(m=>m.kind==='transfer').length),1);
  assert.equal(next.receipts.filter(url=>url.endsWith(id)).length,1);
  assert.equal(await next.page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('snow-phone-page-ack:')).length),0);
});

test('E3 original module save through all six domains persists across restart without changing Legacy',async t=>{
  const boot=await setup(t);
  const {page}=await boot();
  const result=await page.evaluate(async()=>{
    const {state:s,save,useBookStore}=globalThis.testPage;
    const day='2035-06-04';
    s.user.name='测试';s.roles[0].nickname='昵称';
    s.messages.push({id:'call',kind:'voiceCall',role:'a',author:'user',text:'结束'});
    s.callHistory.push({role:'a',id:'call',turns:[{author:'char',text:'原话'}]});
    if(!await save())return 'profile/chat';
    s.roles[0].chatDaily={diaries:[{day,text:'日记'}],schedule:{day,text:['00','05','08','11','14','17','20','23'].map(h=>h+':00 活动').join('\n')}};
    s.roles[0].chatInsights={thought:'想法'};
    s.events.push({role:'a',date:day,time:'09:00',title:'日历'});
    s.desktopNotes.push({roleId:'a',text:'留言',createdAt:1});
    s.habitCheckins[day]={'habit-water':2};
    if(!await save())return 'life';
    s.posts.push({id:'post',text:'动态',visibility:'public',comments:[{author:'a',text:'回应'}]});
    s.forum={profile:{name:'用户'},posts:[{id:'root',text:'帖子',author:'user',at:10}],people:{},following:[],likes:{},reposts:{}};
    s.couples.a={acceptedAt:1,garden:{journal:[{text:'收获'}]}};
    s.reelSaves={clip:true};
    if(!await save())return 'social';
    await useBookStore('readwrite',store=>store.put({id:'b',title:'书',text:'甲😀乙',format:'txt'}));
    s.worldbooks.push({id:'wb',name:'规则',entries:[{id:'e',text:'原文',keywords:['茶']}],roles:['a']});
    s.musicImport=[{id:'song',originalId:'001',title:'歌'}];
    s.sharedMusicPlaylists.a={title:'共创',tracks:[{id:'song'}]};
    s.inspectedPhones={a:{name:'查手机'}};
    s.settings.behavior7=true;
    if(!await save())return 'apps';
    const {selected,...line}=s.shopping.cart[0];
    s.shopping.orders.unshift({id:'shop',recipientId:'char:a',roleId:'a',lines:[line],createdAt:20});
    s.shopping.cart=[];
    s.deliveryOrders.meal={id:'meal',roleId:'a',payment:'self',total:1.25,status:'delivering',items:[{price:1.25}]};
    s.messages.push({id:'card',role:'a',author:'user',deliveryOrderId:'meal',text:'外卖'});
    s.wallet.ledger.push({id:'shopping:shop',kind:'shopping',cents:-250},{id:'takeout:meal',kind:'takeout',cents:-125});
    return await save()?'ok':'orders';
  });
  assert.equal(result,'ok');
  const next=await boot('/snow-phone');
  const read=await next.page.evaluate(async()=>{
    const {state:s,useBookStore}=globalThis.testPage;
    const shelf=await useBookStore('readonly',store=>store.getAll());
    return [s.user.name,s.roles[0].nickname,s.callHistory[0]?.turns[0]?.text,s.roles[0].chatDaily.diaries[0]?.text,
      s.roles[0].chatDaily.schedule?.day,s.roles[0].chatInsights?.thought,s.events[0]?.title,s.desktopNotes[0]?.text,
      s.habitCheckins['2035-06-04']?.['habit-water'],s.posts[0]?.comments[0]?.text,s.forum?.posts[0]?.text,
      s.couples.a?.garden?.journal[0]?.text,!!s.reelSaves.clip,shelf[0]?.title,s.worldbooks[0]?.entries[0]?.text,
      s.musicImport[0]?.originalId,s.sharedMusicPlaylists.a?.title,s.inspectedPhones.a?.name,s.settings.behavior7,
      s.shopping.orders[0]?.id,s.deliveryOrders.meal?.id,s.messages.some(m=>m.deliveryOrderId==='meal'),
      localStorage.getItem('xiaoshouji-demo-v1')];
  });
  assert.deepEqual(read,['测试','昵称','原话','日记','2035-06-04','想法','日历','留言',2,'回应','帖子','收获',true,'书','原文','001','共创','查手机',true,'shop','meal',true,null]);
  assert.equal(next.repo.apps.read().wallet.balance,625);
});

test('E3 original app launcher renders all desktop entries with a fresh isolated store',async t=>{
  const boot=await setup(t);
  const {page,errors}=await boot();
  const targets=await page.evaluate(()=>globalThis.testPage.apps.map(([label])=>label));
  assert.ok(targets.length>=14);
  for(const target of targets){
    const visible=await page.evaluate(name=>{
      globalThis.testPage.go(name);
      return globalThis.document.querySelector('#view').childElementCount;
    },target);
    assert.ok(visible,target);
  }
  await page.waitForLoadState('networkidle');
  assert.deepEqual(errors,[]);
  t.diagnostic(targets.join(' / '));
});

test('E3 real transfer form loses both acknowledgements, restarts and replays exact debit once',async t=>{
  const boot=await setup(t);
  const first=await boot();
  let batch;
  await first.page.route('**/business/page-receipt?*',route=>route.abort());
  await first.page.route('**/business/page',async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    batch=route.request().postDataJSON();
    assert.equal((await route.fetch()).status(),200);
    await route.abort();
  });
  await first.page.evaluate(()=>{
    const host=globalThis.document.createElement('div');
    globalThis.document.body.appendChild(host);
    globalThis.testPage.showChatTransfer(host,'a');
    const form=host.querySelector('form');
    form.elements.amount.value='1.05';
    form.elements.note.value='仅测试用途';
    form.requestSubmit();
  });
  await first.page.waitForFunction(()=>globalThis.document.querySelector('#chatTransfer [role=status]')?.textContent,{},{timeout:5000});
  assert.equal(first.receipts.length,1);
  const head=first.repo.watermark();
  assert.equal(first.repo.apps.read().wallet.balance,895);
  const markers=await first.page.evaluate(()=>Object.entries(localStorage).filter(([name])=>name.startsWith('snow-phone-page-ack:')));
  assert.equal(markers.length,1);
  assert.deepEqual(Object.keys(JSON.parse(markers[0][1])).sort(),['digest','sequence']);
  assert.ok(!JSON.stringify(markers).includes('仅测试用途'));
  const next=await boot('/snow-phone');
  assert.equal(next.receipts.length,1);
  const result=await next.page.evaluate(async body=>{
    const receipt=await globalThis.SnowPhoneModelClient.pageTransaction(body);
    const {wallet,messages}=globalThis.testPage.state;
    return [receipt.sequence,wallet.ledger.filter(row=>row.kind==='transfer').length,
      messages.filter(row=>row.kind==='transfer').map(row=>row.transferNote)];
  },batch);
  assert.deepEqual(result,[head.sequence,1,['仅测试用途']]);
  assert.deepEqual(next.repo.watermark(),head);
  assert.equal(next.repo.apps.read().wallet.balance,895);
});

test('PRIVATE appearance and a character JPEG survive a reload',async t=>{
  const {page}=await (await setup(t))();
  await page.evaluate(()=>globalThis.testPage.go('editRole','a'));
  const image=await page.evaluate(()=>globalThis.document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
  await page.locator('#roleForm [name=avatar]').setInputFiles({name:'sample.jpg',mimeType:'image/jpeg',buffer:Buffer.from(image,'base64')});
  await page.locator('#roleForm [name=name]').fill('新名字');
  await page.click('button[form=roleForm]');
  await page.waitForFunction(()=>globalThis.document.querySelector('#error')?.textContent);
  assert.match(await page.textContent('#error'),/已保存角色|saved/i);
  assert.equal(await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    Object.assign(state.settings,{font:11,systemFont:'qingke',accent:'#2255F1',transparency:0});
    return save();
  }),true);
  await page.reload({waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>{
    const {roles,settings:s}=globalThis.testPage.state;
    return [roles[0].name,!!roles[0].avatar,s.font,s.systemFont,s.accent,s.transparency];
  }),['新名字',true,11,'qingke','#2255F1',0]);
});

test('PRIVATE font controls start at 13 and allow 10 through 16',async t=>{
  const {page}=await (await setup(t))();
  await page.evaluate(()=>globalThis.testPage.go('font'));
  const slider=page.locator('[name=fontSize]');
  assert.deepEqual(await slider.evaluate(el=>[el.min,el.value,el.max]),['10','13','16']);
  for(const size of [10,16,13]){
    const done=page.waitForResponse(r=>r.url().endsWith('/business/page')&&r.request().method()==='PUT');
    await page.click('[data-font-preset="'+size+'"]');
    assert.equal((await done).status(),200);
    await page.waitForFunction(()=>globalThis.testPage.saving===0);
    await page.reload({waitUntil:'networkidle'});
    assert.equal(await page.locator('.phone').evaluate(el=>globalThis.getComputedStyle(el).fontSize),size+'px');
    await page.evaluate(()=>globalThis.testPage.go('font'));
  }
});

test('PRIVATE save conflicts are not reported as browser storage failures',async t=>{
  const {page}=await (await setup(t))();
  let message='';
  page.on('dialog',dialog=>{message=dialog.message();});
  await page.route('**/business/page',route=>route.request().method()==='PUT'?
    route.fulfill({status:409,json:{error:{code:'business_revision_conflict'}}}):route.continue());
  assert.equal(await page.evaluate(()=>{
    const {state,save}=globalThis.testPage;
    state.settings.font=14;
    return save();
  }),false);
  assert.match(message,/版本|另一|其他标签页/);
  assert.doesNotMatch(message,/浏览器存储不可用/);
});

test('PRIVATE system typefaces load locally, retain selection and leave X posts unchanged',async t=>{
  const {page}=await (await setup(t))();
  await page.setViewportSize({width:375,height:812});
  const go=target=>page.evaluate(target=>globalThis.testPage.go(target),target);
  const saved=()=>page.waitForFunction(()=>globalThis.testPage.saving===0);
  const sample=()=>page.evaluate(()=>{
    const doc=globalThis.document;
    const block=doc.createElement('div');
    block.className='forum-screen';
    block.innerHTML='<article class="forum-post"><button class="forum-post-text">测试 X</button></article><article class="forum-post forum-thread-post"><button class="forum-post-text">测试</button></article>';
    doc.querySelector('.phone').append(block);
    const result=[...block.querySelectorAll('button')].map(el=>{
      const style=globalThis.getComputedStyle(el);
      return [style.fontFamily,style.fontSize,style.color];
    });
    block.remove();
    return result;
  });
  const baseline=await sample();
  const key=()=>page.evaluate(()=>globalThis.document.documentElement.dataset.systemFont);
  assert.equal(await key(),'xihei');
  await go('fontFamily');
  assert.equal(await page.locator('[data-system-font-choice]').count(),3);
  for(const [id,en,zh] of [['qingke','Orbitron','ZCOOL QingKe HuangYou'],['smiley','Roboto Mono','Smiley Sans'],['xihei','Roboto','LXGW Neo XiHei']]){
    await page.click('[data-system-font-choice="'+id+'"]');
    await saved();
    await page.reload({waitUntil:'networkidle'});
    assert.equal(await key(),id);
    assert.deepEqual(await page.evaluate(async()=>{
      const doc=globalThis.document;
      const family=globalThis.getComputedStyle(doc.querySelector('.phone')).fontFamily;
      const fonts=await doc.fonts.load('13px '+family,'中文 ABC 123');
      return fonts.map(f=>f.family.replaceAll('"','')).sort();
    }),[en,zh].sort());
    await go('font');
    await page.click('[data-font-preset="'+(id==='qingke'?10:16)+'"]');
    await saved();
    assert.deepEqual(await sample(),baseline);
    await go('fontFamily');
  }
  await go('accent');
  const colors=()=>page.evaluate(()=>{
    const doc=globalThis.document;
    return ['link','primary'].map(cls=>{
      const el=doc.createElement('button');el.className=cls;doc.querySelector('.phone').append(el);
      const value=globalThis.getComputedStyle(el).color;el.remove();return value;
    });
  });
  const before=await colors();
  await page.fill('[name=interfaceColor]','#ffdd33');await saved();
  assert.deepEqual(await colors(),before);
  assert.deepEqual(await sample(),baseline);
});
