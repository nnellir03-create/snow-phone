import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {openAccount,origin} from './web-account-fixture.mjs';

for(const kind of ['image','voice'])test('active wake commits '+kind+' once through private chat media',async t=>{
  const {page,authority,failures}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true},voiceId:'test-voice'}],
    messages:[],settings:{toggle0:true,interval:1440,systemLanguage:'en',replies2:true,maxReplies:2,
      charAutoImage:kind==='image',charAutoVoice:kind==='voice'}
  },html=>probePhone(html,"globalThis.tryWake=()=>checkAccountContact({scheduled:true,tasks:[{kind:'idle',role:'a'}]});globalThis.done=()=>state.messages[1]?.charMedia?.status;"));
  const calls=[],id=randomUUID(),text='How did it go?';
  await page.route('**/api/v1/b2/account-wake',route=>{
    const {format}=route.request().postDataJSON();
    calls.push(format);
    return route.fulfill({json:{message:{id,author:'char',role:'a',kind:'proactive',text:'Hey',createdAt:Date.now()},
      following:[text],media:{kind,bubbleIndex:1,...(kind==='image'&&{description:'A cup of tea'})}}});
  });
  await page.route('**/api/v1/b2/'+kind+'/settings',route=>route.fulfill({json:{revision:1,configs:[]}}));
  await page.route('**/api/v1/b2/'+kind+'/'+(kind==='voice'?'tts':'generate'),route=>{
    calls.push(route.request().postDataJSON());
    return route.fulfill({json:kind==='voice'?{audio:'SUQzQUJDRA==',mime:'audio/mpeg'}:{
      image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII='}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.tryWake());
  await page.waitForFunction(()=>globalThis.done()==='done');
  await page.waitForLoadState('networkidle');
  await page.reload({waitUntil:'networkidle'});
  const rows=authority.repo.conversations.list('a',10).items.map(row=>row.profile);
  assert.deepEqual(calls[0].media,[kind]);
  assert.equal(calls[0].limit,2);
  assert.equal(calls.length,2);
  assert.equal(rows[1].text,text);
  assert.equal(rows[1].charMedia.status,'done');
  if(kind==='image')assert.equal(rows[2].imageSourceId,rows[1].id);
  else{
    assert.equal(calls[1].voiceId,'test-voice');
    assert.equal(calls[1].text,text);
    assert.ok(rows[1].generatedVoice.base64);
  }
  assert.deepEqual(failures,[]);
});

test('wake heart survives proactive delivery until the user sends a message',async t=>{
  const {page,failures}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    messages:[],settings:{toggle0:true,interval:1440}},html=>probePhone(html,
    "globalThis.tryWake=()=>checkAccountContact({scheduled:true,tasks:[{kind:'idle',role:'a'}]});globalThis.nextHeart=()=>syncHearts([{role:'a',heart:{first:'New thought',third:'He waves.',at:Date.now()+1000}}]);globalThis.openHeart=()=>{state.settings.systemLanguage='zh-CN';go('chat','a');syncHearts([{role:'a',heart:{first:'I feel hopeful.',third:'He waves.',at:Date.UTC(2026,11,30,7,29,13)}}])}"));
  await page.route('**/api/v1/b2/account-wake',route=>route.fulfill({json:{message:{
    id:randomUUID(),role:'a',author:'char',kind:'proactive',text:'Hello there',createdAt:Date.now()}}}));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openHeart());
  const bubble=page.locator('.wake-heart'),summary=bubble.locator('summary');
  await summary.tap();
  assert.equal(await bubble.locator('time').innerText(),'更新于 15:29');
  await page.locator('#chatForm textarea[name=message]').tap();
  assert.equal(await bubble.evaluate(el=>el.open),true,'the composer is not blank chat space');
  await page.locator('#thread').tap({position:{x:10,y:260}});
  const blankClosed=await bubble.evaluate(el=>!el.open);
  if(blankClosed)await summary.tap();
  await page.evaluate(()=>globalThis.tryWake());
  await page.locator('#thread').getByText('Hello there',{exact:true}).waitFor();
  assert.equal(blankClosed,true);
  assert.equal(await bubble.count(),1,'a character message preserves the thought');
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    const data={turnId,attemptId,requestId:randomUUID(),reply:{bubbles:['Welcome back.'],reaction:''}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.fill('#chatForm textarea[name=message]','I am here.');
  await page.tap('#chatForm .chat-send[type=submit]');
  await page.locator('#thread').getByText('I am here.',{exact:true}).waitFor();
  assert.equal(await bubble.count(),0,'the user send retires both the card and the dots');
  await page.locator('#thread').getByText('Welcome back.',{exact:true}).waitFor();
  await page.evaluate(()=>globalThis.openHeart());
  assert.equal(await bubble.count(),0,'polling the previous heart must not resurrect it');
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openHeart());
  assert.equal(await bubble.count(),0,'a saved user send also retires it after reloading');
  await page.evaluate(()=>globalThis.nextHeart());
  await summary.tap();
  assert.match(await bubble.textContent(),/New thought/);
  assert.doesNotMatch(await bubble.textContent(),/He waves/);
  assert.deepEqual(failures,[]);
});

test('wake heart bubble updates in place, collapses and follows contact settings',async t=>{
  const {page}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}},{id:'b',name:'Another',permissions:{0:true}}],
    messages:['user','char'].map((author,i)=>({author,role:'a',id:randomUUID(),text:'Original '+author,createdAt:Date.now()-60000+i})),
    settings:{toggle0:true,interval:1440,systemLanguage:'en'}},html=>probePhone(html,
    "globalThis.tryWake=()=>checkAccountContact({scheduled:true,tasks:[{kind:'idle',role:'a'}]});globalThis.syncTestHeart=(heart,natural=true)=>syncHearts([{role:'a',natural,heart}]);globalThis.openHeart=(id='a')=>go('chat',id);globalThis.disableHeart=()=>{state.settings.toggle0=false;render()}"));
  let calls=0;
  await page.route('**/api/v1/b2/account-wake',route=>route.fulfill({json:{heart:{first:'I miss you '+(++calls),third:'He smiles.',at:Date.now()}}}));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openHeart());
  const bubble=page.locator('.chat-header .wake-heart');
  assert.equal(await bubble.count(),0);
  await page.evaluate(()=>globalThis.syncTestHeart());
  assert.equal(await bubble.count(),0);
  await page.evaluate(()=>globalThis.syncTestHeart({first:'   ',third:'He smiles.',at:Date.now()}));
  assert.equal(await bubble.count(),0);
  await page.route('**/api/v1/b2/account-wake',route=>route.fulfill({json:{}}),{times:1});
  await page.evaluate(()=>globalThis.tryWake());
  assert.equal(await bubble.count(),0);
  await page.evaluate(()=>globalThis.tryWake());
  assert.equal(await bubble.count(),1);
  assert.equal(await bubble.locator('.heart-dots i').count(),3);
  assert.ok(await bubble.locator('.heart-dots i').evaluateAll(dots=>dots.every(dot=>{
    const style=globalThis.getComputedStyle(dot);
    return style.backgroundColor==='rgb(255, 255, 255)'&&style.opacity==='1';
  })));
  assert.equal(await bubble.locator('.heart-dots').evaluate(el=>globalThis.getComputedStyle(el).borderRadius),'20px');
  const thread=page.locator('#thread'),before=await thread.boundingBox();
  const styles=()=>thread.locator('.bubble').evaluateAll(nodes=>nodes.map(el=>{
    const css=globalThis.getComputedStyle(el),rect=el.getBoundingClientRect();
    return [el.textContent,css.color,css.backgroundColor,css.opacity,rect.x,rect.y,rect.width,rect.height];
  }));
  const original=await styles();
  assert.equal(original.length,2);
  const icon=await bubble.locator('.heart-dots').boundingBox();
  assert.deepEqual([icon.width,icon.height],[40,28]);
  const avatar=await page.locator('.chat-identity').boundingBox();
  assert.ok(icon.x+icon.width/2>=avatar.x+avatar.width/2+8);
  assert.ok(icon.height>=24&&icon.width/icon.height<=1.7);
  assert.ok(Math.abs(icon.width/icon.height-40/28)<.01);
  const dots=bubble.locator('.heart-dots i');
  assert.deepEqual(await dots.evaluateAll(nodes=>nodes.map(el=>[el.offsetTop,el.offsetLeft,el.offsetWidth])),[[12,10,4],[12,18,4],[12,26,4]]);
  assert.deepEqual(await dots.evaluateAll(nodes=>nodes.map(el=>globalThis.getComputedStyle(el).animationDelay)),['0s','0.14s','0.28s']);
  assert.ok((await bubble.locator('i').first().boundingBox()).width<=4);
  await bubble.locator('summary').click();
  await bubble.getByText('I miss you 1',{exact:true}).waitFor();
  assert.equal(await bubble.locator('summary .heart-dots').isVisible(),false);
  const card=bubble.locator('.wake-heart-card');
  assert.ok((await card.boundingBox()).width<=228);
  assert.deepEqual(await thread.boundingBox(),before);
  assert.deepEqual(await styles(),original);
  const area=await bubble.boundingBox();
  assert.ok(area.x+area.width/2>icon.x+icon.width/2);
  const bounds=await card.boundingBox();
  assert.ok(bounds.y+bounds.height>before.y);
  assert.equal(await bubble.locator('summary').evaluate(el=>globalThis.getComputedStyle(el,'::after').content),'none');
  assert.equal(await card.evaluate(el=>globalThis.getComputedStyle(el).borderStyle),'none');
  assert.ok(await bubble.evaluate(el=>{
    const dot=globalThis.getComputedStyle(el,'::before');
    return parseFloat(dot.left)>el.clientWidth/2&&parseFloat(dot.top)<0;
  }));
  assert.equal(await card.evaluate(el=>globalThis.getComputedStyle(el).animationName),'wake-heart-expand');
  assert.match(await bubble.innerText(),/I miss you 1/);
  const draft=page.locator('#chatForm textarea[name=message]');
  await draft.fill('Unsent');
  await page.evaluate(()=>globalThis.tryWake());
  assert.match(await bubble.innerText(),/I miss you 2/);
  assert.doesNotMatch(await bubble.innerText(),/I miss you 1/);
  assert.equal(await draft.inputValue(),'Unsent');
  assert.deepEqual(await styles(),original);
  assert.deepEqual(await card.locator(':scope > span').allInnerTexts(),['I miss you 2']);
  assert.doesNotMatch(await card.textContent(),/He smiles\./);
  assert.match(await card.locator('time').innerText(),/^Updated \d{2}:\d{2}$/);
  assert.equal(await bubble.locator('time').count(),1);
  await bubble.locator('summary').click();
  await bubble.locator('time').waitFor({state:'hidden'});
  assert.equal(await bubble.locator('time').isVisible(),false);
  assert.equal(await bubble.locator('summary .heart-dots').isVisible(),true);
  await bubble.locator('summary').tap();
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await card.evaluate(el=>globalThis.getComputedStyle(el).animationName),'none');
  await card.tap();
  await bubble.locator('summary .heart-dots').waitFor();
  assert.equal(await dots.first().evaluate(el=>globalThis.getComputedStyle(el).animationName),'none');
  await page.evaluate(()=>globalThis.openHeart('b'));
  assert.equal(await bubble.count(),0);
  assert.doesNotMatch(await page.locator('.chat-header').textContent(),/I miss you/);
  await page.evaluate(()=>globalThis.openHeart());
  assert.equal(await bubble.count(),1);
  await page.evaluate(()=>globalThis.syncTestHeart());
  assert.match(await bubble.textContent(),/I miss you 2/);
  await page.evaluate(()=>globalThis.syncTestHeart({first:'I feel better.',at:Date.now()+1000}));
  assert.match(await bubble.textContent(),/I feel better/);
  await page.evaluate(()=>globalThis.syncTestHeart(undefined,false));
  await page.evaluate(()=>globalThis.disableHeart());
  assert.equal(await bubble.count(),0);
  assert.equal(calls,2);
});

test('jump to latest floats above the composer and preserves the draft',async t=>{
  const {page,failures}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    messages:Array.from({length:45},(_,i)=>({role:'a',id:randomUUID(),author:i%2?'user':'char',text:'Line '+i,createdAt:Date.now()-60000+i})),
    settings:{toggle0:false,systemLanguage:'en'}},html=>probePhone(html,"globalThis.openChat=()=>go('chat','a')"));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.openChat());
  const thread=page.locator('#thread'),jump=page.locator('.chat-jump'),form=page.locator('#chatForm');
  await thread.getByText('Line 44',{exact:true}).waitFor();
  const draft=form.locator('textarea[name=message]');
  await draft.fill('Unsent');
  assert.equal(await jump.count(),1);
  assert.equal(await jump.isVisible(),false);
  await thread.evaluate(el=>el.scrollTop=0);
  await jump.waitFor();
  const box=await jump.boundingBox(),composer=await form.boundingBox();
  assert.ok(box.y+box.height<=composer.y&&box.x>composer.x+composer.width*.7);
  assert.equal((await jump.locator('svg').boundingBox()).width,16);
  assert.deepEqual(await jump.evaluate(el=>{
    const pill=globalThis.getComputedStyle(el,'::before');
    return [pill.width,pill.height];
  }),['38px','28px']);
  await jump.tap();
  await jump.waitFor({state:'hidden'});
  assert.ok(await thread.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight<2));
  assert.equal(await draft.inputValue(),'Unsent');
  assert.deepEqual(failures,[]);
});

test('disabling natural wake during generation discards media with fixed wake still enabled',async t=>{
  const {page,authority}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    messages:[],settings:{toggle0:true,interval:1440,charAutoImage:true}},html=>probePhone(html,
    "globalThis.tryWake=()=>checkAccountContact({scheduled:true,tasks:[{kind:'idle',role:'a',autonomous:true}]});globalThis.done=()=>state.messages[0]?.charMedia?.status;"));
  let enabled=true;
  await page.route('**/api/v1/b2/wake-v2',route=>route.fulfill({json:{settings:{enabled},grants:{enabled:true}}}));
  await page.route('**/api/v1/b2/account-wake',route=>route.fulfill({json:{message:{id:randomUUID(),role:'a',author:'char',kind:'proactive',text:'Hello',createdAt:Date.now()},
    media:{kind:'image',bubbleIndex:0,description:'A blue mug'}}}));
  await page.route('**/api/v1/b2/image/settings',route=>route.fulfill({json:{revision:1,configs:[]}}));
  await page.route('**/api/v1/b2/image/generate',route=>{
    enabled=false;
    return route.fulfill({json:{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII='}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.tryWake());
  await page.waitForFunction(()=>globalThis.done()!=='pending');
  assert.equal(enabled,false);
  assert.equal(await page.evaluate(()=>globalThis.done()),'cancelled');
  assert.equal(authority.repo.conversations.list('a',10).items.length,1);
});

test('withdrawing a picture derived from an older user message keeps the newer thought',async t=>{
  const {page,failures,authority:{repo}}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    messages:[],settings:{toggle0:true,interval:1440}},html=>probePhone(html,
    "globalThis.openThought=at=>{go('chat','a');syncHearts([{role:'a',heart:{first:'Still visible',at}}])}"));
  const at=Date.now()-1000,source=randomUUID(),id=randomUUID();
  for(const profile of [{id:source,role:'a',author:'user',text:'Before',createdAt:at-100},
    {id,role:'a',author:'user',imageSourceId:source,kind:'photo',text:'Generated picture',createdAt:at+100}]){
    repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:profile.id,profile}]});
  }
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(at=>globalThis.openThought(at),at);
  const heart=page.locator('.wake-heart');
  assert.equal(await heart.count(),1);
  await page.locator('#thread [data-bubble]').last().click();
  await page.locator('[data-message=withdraw]').click();
  await page.locator('[data-withdraw-confirm]').click();
  await page.locator('[data-withdraw-confirm]').waitFor({state:'detached'});
  assert.equal(await heart.count(),1);
  const saved=repo.conversations.get('a',id).profile;
  assert.equal(saved.revoked,true);
  assert.equal(saved.imageSourceId,source);
  assert.equal(saved.text,'');
  await page.reload({waitUntil:'networkidle'});
  await page.evaluate(at=>globalThis.openThought(at),at);
  assert.equal(await heart.count(),1);
  assert.deepEqual(failures,[]);
});

test('a late older proactive message cannot resurrect a delivered heart on re-entry',async t=>{
  const at=Date.now()-1000;
  const {page,failures,authority:{repo}}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],
    messages:[],settings:{toggle0:true,interval:1440}},html=>probePhone(html,
    "globalThis.checkHeart=at=>{go('chat','a');syncHearts([{role:'a',heart:{first:'Saved thought',at}}]);return state.messages.map(m=>m.createdAt)}"));
  for(const createdAt of [at,at-100]){
    const id=randomUUID(),profile={id,role:'a',...createdAt===at?{author:'user'}:{author:'char',kind:'proactive'},createdAt,text:'Hello '+createdAt};
    repo.conversations.saveMessages('a',id,{action:'append',messages:[{id,profile}]});
  }
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(at=>globalThis.checkHeart(at),at),[at,at-100]);
  assert.equal(await page.locator('.wake-heart').count(),0);
  await page.evaluate(at=>globalThis.checkHeart(at+1),at);
  assert.equal(await page.locator('.wake-heart').count(),1);
  assert.deepEqual(failures,[]);
});

test('one delivery counts once after SQLite refresh regardless of bubble count',async t=>{
  const roles=['a','b','c'].map(id=>({id,name:id,permissions:{0:true}}));
  const {page,authority}=await openAccount(t,{user:{name:'User'},roles,messages:[],
    settings:{toggle0:true,interval:1440,replies2:true,maxReplies:3}},html=>probePhone(html,
    "globalThis.deliver=role=>checkAccountContact({scheduled:true,tasks:[{kind:'idle',role}]});"));
  const now=Date.now(),createdAt=now-7200000;
  await page.route('**/api/v1/b2/account-wake',route=>{
    const {role}=route.request().postDataJSON();
    return route.fulfill({json:{message:{id:randomUUID(),role,author:'char',kind:'proactive',text:'First',createdAt},
      following:['Second\nline','Third'].slice(0,'abc'.indexOf(role))}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  for(const {id} of roles)await page.evaluate(role=>globalThis.deliver(role),id);
  await page.reload({waitUntil:'networkidle'});
  const rows=roles.map(({id})=>authority.repo.conversations.list(id,10).items.map(row=>row.profile));
  assert.deepEqual(rows.map(group=>group.length),[1,2,3]);
  const scores=roles.map(({id})=>authority.repo.wakeInput(id,'UTC',now).signals.interaction);
  assert.ok(scores[0]>.49);
  assert.deepEqual(scores,[scores[0],scores[0],scores[0]]);
  assert.equal(rows[0][0].deliveryId,undefined);
  for(const group of rows.slice(1))assert.ok(group.every(row=>row.deliveryId===group[0].id));
});

test('two due roles start independently while the first provider is held',async t=>{
  const {page}=await openAccount(t,{user:{name:'User'},roles:['a','b'].map(id=>({id,name:id,permissions:{0:true}})),
    messages:[],settings:{toggle0:true,interval:1440}},html=>probePhone(html,
    "globalThis.both=()=>checkAccountContact({scheduled:true,tasks:['a','b'].map(role=>({kind:'idle',role}))});globalThis.savedRoles=()=>state.messages.filter(m=>m.text==='Together').map(m=>m.role).sort();"));
  const started=[],held=Promise.withResolvers();
  await page.route('**/api/v1/b2/account-wake',async route=>{
    const {role}=route.request().postDataJSON();started.push(role);
    await held.promise;
    await route.fulfill({json:{message:{id:randomUUID(),role,author:'char',kind:'proactive',text:'Together',createdAt:Date.now()}}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  const pending=page.evaluate(()=>globalThis.both());
  try{
    await new Promise(resolve=>setTimeout(resolve,500));
    assert.deepEqual([...started].sort(),['a','b']);
  }finally{held.resolve();await pending}
  assert.deepEqual(await page.evaluate(()=>globalThis.savedRoles()),['a','b']);
  await page.reload({waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>globalThis.savedRoles()),['a','b']);
});
