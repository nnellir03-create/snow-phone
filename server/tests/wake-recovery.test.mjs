import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {AccountTasks,captureTaskContext} from '../dist/core/account-tasks.js';
import {wakeService} from '../dist/core/wake-service.js';
import {addNote,openAccount,origin} from './web-account-fixture.mjs';

async function recovery(t){
  const {page,context,authority:{repo}}=await openAccount(t,{
    roles:[{id:'a',name:'Synthetic A',permissions:{0:true,14:true}},{id:'b',name:'Synthetic B',permissions:{0:true}}],
    settings:{toggle0:true,interval:1440},messages:[]
  });
  const id=randomUUID();
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,
    profile:{id,role:'a',turnId:randomUUID(),author:'user',text:'Later',createdAt:Date.now()}}]});
  const wake=wakeService(repo),grants={enabled:true,plan:false,rhythm:false};
  wake.configure({role:'a',grants,settings:{enabled:true,background:false,zone:'UTC',quietStart:'',quietEnd:''}});
  const tasks=new AccountTasks();
  t.after(()=>tasks.close());
  const message={id:randomUUID(),text:'Back from rehearsal',kind:'proactive',role:'a',author:'char',createdAt:Date.now()};
  const task=async(path='/api/v1/b2/account-wake',result={message},extra={})=>{
    const reader=randomUUID(),job=tasks.start('owner','session',randomUUID(),path,{},reader);
    const req={url:path,headers:{}};
    job.bind(req,async()=>{});
    await captureTaskContext(req,{role:'a',zone:'UTC',...extra},()=>({...repo.pageHead(),autonomous:wake.enabled('a')}));
    job.detach();
    job.finish(200,'application/json',Buffer.from(JSON.stringify(result)));
    return tasks.control('owner','session',{action:'take',reader:randomUUID()}).task;
  };
  const open=async target=>{
    await target.goto(origin);
    await target.locator('#dock [data-go=messages]').waitFor();
  };
  const recover=(data,target=page)=>target.evaluate(task=>globalThis.snowRecoverTask(task),data);
  const rows=()=>repo.conversations.list('a',10).items.map(row=>row.profile);
  return {page,context,repo,wake,grants,message,task,open,recover,rows};
}

test('a completed detached foreground contact returns to its own chat once, even with two readers',async t=>{
  const {page,context,repo,task,open,recover,rows,message}=await recovery(t);
  const result=await task(),second=await context.newPage();
  await Promise.all([open(page),open(second)]);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.locator('#chatForm textarea[name=message]').fill('Unsent draft');
  assert.ok((await Promise.all([recover(result),recover(result,second)])).includes(true));
  assert.equal(rows().length,2);
  assert.deepEqual(rows()[1],message);
  assert.equal(await page.locator('#chatForm textarea[name=message]').inputValue(),'Unsent draft');
  const head=repo.watermark();
  await open(page);
  const confirmation=page.waitForRequest('**/token-bill/result');
  assert.equal(await recover(result),true);
  assert.deepEqual((await confirmation).postDataJSON(),{task:message.id,outcome:'saved'});
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(repo.conversations.list('b',10).items,[]);
});

test('Recovery checks the committed contact after remote deletion and a separate local save',async t=>{
  const {page,repo,message,task,open,recover,rows}=await recovery(t);
  const result=await task();
  await open(page);
  const first=page.waitForRequest('**/token-bill/result');
  assert.equal(await recover(result),true);
  await first;
  const {id,revision}=repo.conversations.list('a',10).items.find(m=>m.id===message.id);
  repo.conversations.saveMessages('a',randomUUID(),{action:'delete',target:{id,revision}});
  await addNote(page,'Unrelated note');
  await page.evaluate(generation=>navigator.locks.request('snow-phone-page-'+generation,()=>{}),repo.pageHead().generation);
  const reports=[];
  page.on('request',r=>{if(r.url().endsWith('/token-bill/result'))reports.push(r.postDataJSON());});
  const head=repo.watermark();
  assert.equal(await recover(result),false);
  assert.deepEqual(rows().map(m=>m.text),['Later']);
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(reports,[]);
});

test('a second cold page waits for the first session response before its recovery check',async t=>{
  const {page,context,task,open,recover,rows}=await recovery(t);
  const result=await task(),second=await context.newPage();
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let parallel=false,waiting=false;
  await page.route('**/api/v1/b2/settings-session',async route=>{
    waiting=true;entered.resolve();
    await release.promise;
    waiting=false;
    await route.fallback();
  });
  second.on('request',r=>{if(waiting&&r.url().endsWith('/settings-session'))parallel=true;});
  const first=open(page);
  await entered.promise;
  const other=open(second);
  try{
    // Wait for the competing document to reach either negotiation or its queue.
    await second.waitForURL(origin+'/',{waitUntil:'commit'});
    await second.waitForFunction(async()=>!!(await navigator.locks.query()).pending.length||
      performance.getEntriesByType('resource').some(e=>e.name.endsWith('/settings-session')));
  }finally{release.resolve();}
  await Promise.all([first,other]);
  assert.equal(parallel,false,'concurrent cold-start session requests');
  assert.ok(await recover(result,second));
  assert.equal(rows().length,2);
});

test('detached contact recovery rejects changed grants, stale pages, mismatches and actions',async t=>{
  const {page,repo,wake,grants,message,task,open,recover,rows}=await recovery(t);
  const original=await task();
  await open(page);
  for(const patch of [{status:403},{context:{role:'a'}},{context:{...original.context,superseded:true}},
    {context:{...original.context,role:'b'}},{body:JSON.stringify({message:{...message,text:'Changed'}})}])
    assert.equal(await recover({...original,...patch}),false);
  for(const invalid of [{message:{...message,author:'user'}},{message:{...message,role:'b'}},
    {message:{...message,kind:'text'}},{message:{...message,voiceCall:true}},{message,care:{}},{message,note:{}},{message,voiceCall:true}])
    assert.equal(await recover(await task(undefined,invalid)),false);
  const sense='/api/v1/b2/sense-contact';
  assert.equal(await recover(await task(sense,{message,handled:true},{habitAt:Date.now()})),false);
  wake.configure({role:'a',grants:{...grants,enabled:false}});
  assert.equal(await recover(original),false);
  wake.configure({role:'a',grants});
  const newer=randomUUID();
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:newer,
    profile:{id:newer,role:'a',author:'user',turnId:randomUUID(),text:'Newer',createdAt:Date.now()}}]});
  assert.equal(await recover(original),false);
  assert.deepEqual(rows().map(m=>m.text),['Later','Newer']);
  await open(page);
  const observation=await task(sense,{message,handled:true});
  assert.equal(await recover(observation),false,'an unpaired source cannot deliver a detached sense message');
  await page.route('**/api/v1/b2/wake-v2',route=>route.fulfill({json:{...wake.configure({role:'a'}),available:{sense:true}}}));
  assert.equal(await recover(await task(sense,{message,handled:true})),true);
  assert.deepEqual(rows().map(m=>m.text),['Later','Newer',message.text]);
});

test('revocation while a detached contact waits for the page save lock prevents its delivery',async t=>{
  const {page,repo,wake,grants,task,open,recover,rows}=await recovery(t);
  const result=await task(),lock='snow-phone-page-'+repo.pageHead().generation;
  await open(page);
  await page.evaluate(name=>new Promise(held=>{
    void globalThis.navigator.locks.request(name,()=>new Promise(resolve=>{
      globalThis.releaseContact=resolve;
      held();
    }));
  }),lock);
  const saving=recover(result);
  try{
    await page.waitForFunction(async name=>(await globalThis.navigator.locks.query()).pending.some(item=>item.name===name),lock);
    wake.configure({role:'a',grants:{...grants,enabled:false}});
  }finally{await page.evaluate(()=>globalThis.releaseContact());}
  assert.equal(await saving,false);
  assert.deepEqual(rows().map(m=>m.text),['Later']);
});

for(const cached of [false,true])test('a '+(cached?'cached':'frozen')+' page reads a background message once and keeps the unsent draft',async t=>{
  const {page,repo,message,open}=await recovery(t);
  await open(page);
  const account=await page.locator('meta[name=snow-account]').getAttribute('content');
  await page.route('**/api/accounts/state',route=>route.fulfill({json:{id:account}}));
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const draft=page.locator('#chatForm textarea[name=message]');
  await draft.fill('Keep this unsent');
  const navigations=[];
  page.on('framenavigated',frame=>navigations.push(frame.url()));
  if(cached)await page.evaluate(()=>globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true})));
  repo.conversations.saveMessages('a',message.id,{action:'append',messages:[{id:message.id,profile:message}]});
  const head=repo.watermark();
  const resume=()=>page.evaluate(()=>globalThis.document.dispatchEvent(new Event('visibilitychange')));
  if(cached)await page.evaluate(()=>globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pageshow',{persisted:true})));
  else await resume();
  const bubble=page.locator('#thread').getByText(message.text,{exact:true});
  await bubble.waitFor();
  await resume();
  await page.evaluate(generation=>globalThis.navigator.locks.request('snow-phone-page-'+generation,()=>{}),head.generation);
  assert.equal(await bubble.count(),1);
  assert.equal(await draft.inputValue(),'Keep this unsent');
  assert.deepEqual(navigations,[]);
  assert.deepEqual(repo.watermark(),head);
});

test('an in-flight background message saved after resume appears on the next ordinary poll without extra idle requests',async t=>{
  const {page,repo,message,open,rows}=await recovery(t);
  await open(page);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const draft=page.locator('#chatForm textarea[name=message]');
  await draft.fill('Unsent while the provider finishes');
  const reads=[],writes=[],model=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path.startsWith('/api/v1/business/'))(request.method()==='GET'?reads:writes).push(path);
    if(/\/(account-wake|sense-contact|private-chat)$/.test(path))model.push(path);
  });
  const poll=async()=>{
    const reply=page.waitForResponse('**/api/v1/b2/timed-work');
    await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
    assert.equal((await reply).status(),200);
    await page.evaluate(generation=>globalThis.navigator.locks.request('snow-phone-page-'+generation,()=>{}),repo.pageHead().generation);
  };
  await poll();
  assert.deepEqual(reads,[]);
  // The already-dispatched worker commits only after the first foreground heartbeat.
  repo.conversations.saveMessages('a',message.id,{action:'append',messages:[{id:message.id,profile:message}]});
  const head=repo.watermark();
  await poll();
  const bubble=page.locator('#thread').getByText(message.text,{exact:true});
  await bubble.waitFor();
  assert.ok(reads.length>0);
  reads.length=0;
  await poll();
  assert.deepEqual(reads,[]);
  assert.equal(await bubble.count(),1);
  assert.equal(await draft.inputValue(),'Unsent while the provider finishes');
  assert.deepEqual(rows().map(m=>m.text),['Later',message.text]);
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(writes,[]);
  assert.deepEqual(model,[]);
});
for(const withContact of [false,true])test('live board adopts a background note '+(withContact?'with a proactive message':'by itself')+' without reloading',async t=>{
  const {page,repo,open}=await recovery(t);
  await open(page);
  const q=s=>page.locator(s);
  await q('[data-go=desktopBoard]').tap();
  await q('.desktop-board').waitFor();
  const id=randomUUID(),createdAt=Date.now(),text='See you at rehearsal';
  const day=await page.evaluate(()=>new Date().toLocaleDateString('sv-SE'));
  repo.life.fromPage(randomUUID(),[
    ...withContact?[]:[{domain:'desktop-note-plan',id:'plan',role:'a',action:'save',expectedRevision:0,payload:{day,roleId:'a',attempt:'desktop-note-'+day}}],
    {domain:'desktop-note',id,role:'a',action:'save',expectedRevision:0,payload:{roleId:'a',author:'Alex',text,createdAt}}
  ]);
  const message={id:randomUUID(),text:'Good morning!',kind:'proactive',role:'a',author:'char',createdAt};
  if(withContact)repo.conversations.saveMessages('a',message.id,{action:'append',messages:[{id:message.id,profile:message}]});
  const head=repo.watermark();
  const poll=async()=>{
    const response=page.waitForResponse('**/api/v1/b2/timed-work');
    await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
    assert.equal((await response).status(),200);
    await page.evaluate(generation=>globalThis.navigator.locks.request('snow-phone-page-'+generation,()=>{}),head.generation);
  };
  await poll();

  await q('.desktop-board article p').waitFor();
  await poll();
  assert.equal(await q('.desktop-board article p').count(),1);
  assert.equal(await q('.desktop-board article p').innerText(),text);
  if(withContact){
    await q('[data-action=back]').first().tap();
    await q('#dock [data-go=messages]').tap();
    await q('[data-role=a][data-go=chat]').tap();
    assert.equal(await q('#thread').getByText(message.text,{exact:true}).count(),1);
  }
  assert.deepEqual(repo.watermark(),head);
});

for(const senseUsed of [false,true])test('independent idle recovery checks only the sensor permission it consumed · '+senseUsed,async t=>{
  const {page,task,open,recover,rows,message}=await recovery(t);
  const result=await task(undefined,{message,senseUsed},{independent:true});
  await open(page);
  for(const invalid of [await task(undefined,{message,senseUsed}),
    await task(undefined,{message,senseUsed:1},{independent:true}),
    await task('/api/v1/b2/sense-contact',{message,senseUsed,handled:true},{independent:true})])
    assert.equal(await recover(invalid),false);
  if(senseUsed){
    assert.equal(await recover(result),false,'an unpaired source cannot restore a sensor-dependent idle reply');
    assert.equal(rows().length,1);
    await page.route('**/api/v1/b2/wake-v2',route=>route.fulfill({json:{settings:{enabled:true},grants:{enabled:true},available:{sense:true}}}));
  }
  assert.equal(await recover(result),true);
  assert.equal(await recover(result),true);
  assert.deepEqual(rows().slice(1),[message]);
});

test('detached proactive delivery preserves the current avatar heart',async t=>{
  const {page,task,open,recover,message}=await recovery(t);
  const heart={first:'I wonder how rehearsal went.',at:message.createdAt};
  const result=await task(undefined,{message,heart});
  await page.route('**/api/v1/b2/timed-work',route=>route.fulfill({json:{
    now:Date.now(),day:'2030-01-01',tasks:[],hearts:[{role:'a',heart,natural:true}]
  }}));
  await open(page);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('online')));
  await page.locator('.wake-heart').waitFor();
  assert.equal(await recover(result),true);
  assert.equal(await page.locator('.wake-heart').count(),1);
  assert.match(await page.locator('.wake-heart').textContent(),/I wonder how rehearsal went/);
});

for(const firstSense of [false,true])test('detached peer delivery tolerates only its matching parallel save · '+firstSense,async t=>{
  const {page,task,open,recover,rows,message}=await recovery(t);
  const peer={...message,id:randomUUID(),text:'I saw the clouds.'};
  const sense=await task('/api/v1/b2/sense-contact',{message:peer,handled:true},{independent:true});
  const idle=await task(undefined,{message,senseUsed:false},{independent:true});
  const secondIdle=await task(undefined,{message:{...message,id:randomUUID()},senseUsed:false},{independent:true});
  const secondSense=await task('/api/v1/b2/sense-contact',{message:{...peer,id:randomUUID()},handled:true},{independent:true});
  await page.route('**/api/v1/b2/wake-v2',route=>route.fulfill({json:{settings:{enabled:true},grants:{enabled:true},available:{sense:true}}}));
  await open(page);
  assert.equal(await recover(firstSense?sense:idle),true);
  assert.equal(await recover(firstSense?secondSense:secondIdle),false);
  assert.equal(await recover(firstSense?idle:sense),true);
  assert.deepEqual(rows().slice(1),firstSense?[peer,message]:[message,peer]);
  assert.equal(await recover(firstSense?secondSense:secondIdle),false);
});

test('concurrent detached peer delivery waits for the first confirmed save',async t=>{
  const {page,task,open,rows,message}=await recovery(t);
  const peer={...message,id:randomUUID(),text:'The rain stopped.'};
  const sense=await task('/api/v1/b2/sense-contact',{message:peer,handled:true},{independent:true});
  const idle=await task(undefined,{message,senseUsed:false},{independent:true});
  await page.route('**/api/v1/b2/wake-v2',route=>route.fulfill({json:{settings:{enabled:true},grants:{enabled:true},available:{sense:true}}}));
  await open(page);
  assert.deepEqual(await page.evaluate(tasks=>Promise.all(tasks.map(item=>globalThis.snowRecoverTask(item))),[idle,sense]),[true,true]);
  assert.deepEqual(rows().slice(1).map(m=>m.id).sort(),[peer.id,message.id].sort());
});

test('a newer user edit still blocks detached peer delivery',async t=>{
  const {page,task,open,recover,rows,message}=await recovery(t);
  const sense=await task('/api/v1/b2/sense-contact',{message:{...message,id:randomUUID()},handled:true},{independent:true});
  const idle=await task(undefined,{message,senseUsed:false},{independent:true});
  await page.route('**/api/v1/b2/wake-v2',route=>route.fulfill({json:{settings:{enabled:true},grants:{enabled:true},available:{sense:true}}}));
  await open(page);
  assert.equal(await recover(sense),true);
  await addNote(page,'An unrelated edit');
  assert.equal(await recover(idle),false);
  assert.equal(rows().length,2);
});
