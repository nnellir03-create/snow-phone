import {probePhone} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

const day='2026-06-06',zone='Asia/Hong_Kong',now=Date.parse(day+'T10:00:00Z'); // 18:00 local.
const note='desktop-note-plan',invite='together-invite-generate';
const message='晚些见 🌿\nSee you soon.',question='今天最喜欢哪张照片？';
const output=scene=>scene===note?JSON.stringify({publishAt:'19:15',text:message}):question;

function task(scene){
  const turnId=randomUUID(),attemptId=randomUUID();
  return {id:randomUUID(),path:'/api/v1/b2/language/'+scene,type:'application/json',status:200,
    context:{role:'a',turnId,attemptId,day,zone},
    body:JSON.stringify({requestId:randomUUID(),scene,turnId,attemptId,text:output(scene)})};
}

async function fixture(t,edit=()=>{},instrument){
  t.mock.timers.enable({apis:['Date'],now});
  const tasks={[note]:task(note),[invite]:task(invite)};
  const invitation={day,kind:'photo',options:['A','B','C'],correctIndex:2,generationAttempted:true,
    generationAttemptId:tasks[invite].context.attemptId};
  const state={user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}},{id:'b',name:'Other',permissions:{}}],
    messages:[],settings:{systemLanguage:'zh-CN'},togetherRoleId:'a',coupleDesktopRoleId:'a',
    desktopNotePlan:{day,roleId:'a',generationAttemptId:tasks[note].context.attemptId},
    couples:{a:{acceptedAt:now-86400000,invitation},b:{acceptedAt:now-86400000}}};
  edit(state);
  const {page,authority:{repo}}=await openAccount(t,state,instrument);
  await page.addInitScript(()=>{globalThis.snowTaskSupport=true;});
  await page.route('**/api/accounts/tasks',route=>route.fulfill({json:{pending:false}}));
  const calls=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path.startsWith('/api/v1/b2/language/'))calls.push(path.split('/').at(-1));
  });
  await page.clock.setFixedTime(new Date(now));
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').waitFor();
  const recover=(scene,context={},overrides={})=>page.evaluate(result=>globalThis.snowRecoverTask(result),
    {...tasks[scene],context:{...tasks[scene].context,...context},...overrides});
  const plan=()=>repo.life.read().collections[note][0].payload;
  const invitationRow=()=>repo.social.read('a').couples[0].payload.invitation;
  return {page,repo,tasks,recover,plan,invitationRow,calls};
}

for(const allowed of [true,false])test('automatic account invitation recovery checks current permission '+allowed,async t=>{
  const {recover,invitationRow,calls}=await fixture(t,state=>{
    state.couples.a.invitation.generationAutomatic=true;
    state.roles[0].permissions[0]=allowed;
  });
  assert.equal(await recover(invite),allowed);
  assert.equal(invitationRow().question,allowed?question:undefined);
  assert.deepEqual(calls,[]);
});

test('recover the original timed note and invitation once, retaining their schedule and choices on reload',async t=>{
  const {page,repo,tasks,recover,plan,invitationRow,calls}=await fixture(t);
  const prior=invitationRow();
  assert.equal(plan().generationAttemptId,tasks[note].context.attemptId);
  assert.equal(prior.generationAttemptId,tasks[invite].context.attemptId);
  assert.equal(await recover(note),true);
  assert.equal(await recover(invite),true);
  const saved=repo.watermark();
  const verify=()=>{
    const {roleId,day:date,minute,text}=plan();
    assert.deepEqual({roleId,date,minute,text},{roleId:'a',date:day,minute:19*60+15,text:message});
    assert.deepEqual(repo.life.read().collections['desktop-note'],[]);
    const current=invitationRow();
    assert.equal(current.question,question);
    for(const key of ['day','kind','options','correctIndex','generationAttempted'])assert.deepEqual(current[key],prior[key]);
    assert.deepEqual(repo.watermark(),saved);
    assert.deepEqual(calls,[]);
  };
  verify();
  await page.reload();
  await page.locator('#dock [data-go=messages]').waitFor();
  for(const scene of [note,invite]){
    assert.equal(await recover(scene),true);
    const text=scene===note?JSON.stringify({publishAt:'19:15',text:'Other note'}):'Other question?';
    assert.equal(await recover(scene,{},{body:JSON.stringify({...JSON.parse(tasks[scene].body),text})}),false);
  }
  verify();
});

test('reject stale, unbound and invalid timed results before writing or sending a new request',async t=>{
  const {page,repo,tasks,recover,calls}=await fixture(t);
  const version=repo.watermark();
  for(const scene of [note,invite]){
    const body=patch=>({body:JSON.stringify({...JSON.parse(tasks[scene].body),...patch})});
    for(const patch of [{role:'b'},{day:'2026-06-05'},{zone:'UTC'},{superseded:true}]){
      assert.equal(await recover(scene,patch),false,JSON.stringify(patch));
    }
    const other=randomUUID();
    assert.equal(await recover(scene,{attemptId:other},body({attemptId:other})),false,'unrelated attempt for the same day');
    for(const patch of [{status:503},{body:'{'},body({turnId:randomUUID()}),body({attemptId:other}),
      body({scene:scene===note?invite:note}),body({text:scene===note?'{"publishAt":"24:00","text":"invalid"}':'  '})]){
      assert.equal(await recover(scene,{},patch),false,JSON.stringify(patch));
    }
  }
  await page.evaluate(()=>globalThis.dispatchEvent(new Event('snow-account-closed')));
  for(const scene of [note,invite])assert.equal(await recover(scene),false);
  assert.deepEqual(repo.watermark(),version);
  assert.deepEqual(calls,[]);
});

test('leave legacy placeholders without a bound attempt untouched',async t=>{
  const {repo,recover,calls}=await fixture(t,state=>{
    delete state.desktopNotePlan.generationAttemptId;
    delete state.couples.a.invitation.generationAttemptId;
  });
  const version=repo.watermark();
  for(const scene of [note,invite])assert.equal(await recover(scene),false);
  assert.deepEqual(repo.watermark(),version);
  assert.deepEqual(calls,[]);
});

test('respect a completed note and a partner change made elsewhere after the recovering page opened',async t=>{
  const {repo,recover,calls}=await fixture(t);
  const row=repo.life.read().collections[note][0],settings=repo.social.read().settings;
  repo.life.fromPage(randomUUID(),[{domain:note,id:'plan',role:'a',action:'save',expectedRevision:row.revision,
    payload:{...row.payload,minute:1200,text:'Already set elsewhere'}}]);
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',id:'selection',role:null,expectedRevision:settings.revision,
    value:{...settings.payload,togetherRoleId:'b'}});
  const version=repo.watermark();
  for(const scene of [note,invite])assert.equal(await recover(scene),false);
  assert.deepEqual(repo.watermark(),version);
  assert.deepEqual(calls,[]);
});

test('bind the durable placeholder to the exact timed attempt before dispatch',async t=>{
  const {page,plan,invitationRow,calls}=await fixture(t,state=>{
    delete state.desktopNotePlan;
    delete state.couples.a.invitation;
  },html=>probePhone(html,
    'globalThis.runTimed=async()=>{await refreshPlannedDesktopNote(Date.now());await refreshDailyInvitation();};'));
  await page.route('**/api/v1/b2/settings',route=>route.fulfill({json:{activeId:'synthetic'}}));
  await page.evaluate(()=>{
    globalThis.acks=[];
    globalThis.snowAccount={...globalThis.snowAccount,confirmTurn:id=>globalThis.acks.push(id)};
  });
  const observed=[];
  await page.route('**/api/v1/b2/language/*',route=>{
    const scene=new URL(route.request().url()).pathname.split('/').at(-1);
    const {attemptId,turnId}=route.request().postDataJSON();
    const slot=scene===note?plan():invitationRow();
    observed.push({scene,attemptId,stored:slot.generationAttemptId});
    return route.fulfill({json:{requestId:randomUUID(),scene,attemptId,turnId,text:output(scene)}});
  });
  await page.evaluate(()=>globalThis.runTimed());
  assert.deepEqual(calls,[note,invite]);
  assert.equal(new Set(observed.map(item=>item.attemptId)).size,2);
  assert.deepEqual(await page.evaluate(()=>globalThis.acks),observed.map(item=>item.attemptId));
  for(const {scene,attemptId,stored} of observed){
    assert.ok(attemptId);
    assert.equal(stored,attemptId,scene);
  }
});

test('a recovered plan already due publishes once without launching another generation',async t=>{
  const {repo,recover,tasks,calls}=await fixture(t);
  const body=JSON.stringify({...JSON.parse(tasks[note].body),text:JSON.stringify({publishAt:'16:20',text:message})});
  assert.equal(await recover(note,{},{body}),true);
  const before=repo.watermark();
  assert.equal(await recover(note,{},{body}),true);
  assert.deepEqual(repo.life.read().collections['desktop-note'].map(row=>row.payload.text),[message]);
  assert.deepEqual(repo.watermark(),before);
  assert.deepEqual(calls,[]);
});
async function invitationPage(page){
  const app=page.locator('[data-desktop-app="情侣空间"]');
  for(let i=1;i<=3&&!await app.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
  await app.tap();
  await page.locator('[data-together-tab=invites]').tap();
}
test('SQLite releases a first automatic invitation revoked before dispatch across reload',async t=>{
  const {page,invitationRow,calls}=await fixture(t,state=>{
    delete state.couples.a.invitation;
    state.roles[0].permissions[0]=true;
  },html=>probePhone(html,`
    globalThis.runInvite=()=>refreshDailyInvitation(Date.now(),{automatic:true});
    globalThis.revokeInvite=()=>{state.roles.find(r=>r.id==='a').permissions[0]=false;};
    globalThis.readInvite=()=>state.couples.a.invitation;
  `));
  await page.route('**/api/v1/b2/settings',route=>route.fulfill({json:{activeId:'synthetic'}}));
  let writes=0,reservation;
  await page.route('**/api/v1/business/page',async route=>{
    if(route.request().method()==='PUT'){
      if(++writes===1)await page.evaluate(()=>globalThis.revokeInvite());
      else if(writes===2)reservation=invitationRow();
    }
    await route.fallback();
  });
  await page.evaluate(()=>globalThis.runInvite());
  assert.equal(writes,2);
  assert.equal(reservation.generationAutomatic,true);
  assert.equal(reservation.generationAttempted,true);
  assert.ok(reservation.generationAttemptId);
  assert.deepEqual(calls,[]);
  assert.deepEqual(invitationRow(),{day});
  await page.reload();
  await page.locator('#dock [data-go=messages]').waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.readInvite()),{day});
  await invitationPage(page);
  await page.locator('.together-invite-history').waitFor();
  assert.equal(await page.locator('[data-action=requestInvitation],.together-block.together-invite').count(),0);
  assert.doesNotMatch(await page.locator('#view').innerText(),/17:00|更新邀请/);
  assert.deepEqual(calls,[]);
});

test('a malformed recovered invitation ends the wait without replaying the request or exposing model text',async t=>{
  const {page,tasks,recover,repo,invitationRow,calls}=await fixture(t,state=>{
    const slot=state.couples.a.invitation;
    delete slot.kind;delete slot.options;delete slot.correctIndex;
  });
  const prior=invitationRow();
  const body=JSON.stringify({...JSON.parse(tasks[invite].body),text:'{"kind":"answer","question":"unfinished'});
  await invitationPage(page);
  assert.equal(await recover(invite,{},{body}),true);
  assert.deepEqual(invitationRow(),{...prior,generationError:'invitation_unavailable'});
  const saved=repo.watermark();
  for(const reload of [false,true]){
    if(reload){await page.reload();await page.locator('#dock [data-go=messages]').waitFor();await invitationPage(page);}
    await page.getByText('Today’s invitation is unavailable.',{exact:true}).waitFor();
    assert.equal(await recover(invite,{},{body}),true);
    assert.equal(await recover(invite),false);
    assert.deepEqual(repo.watermark(),saved);
    assert.deepEqual(calls,[]);
  }
});

for(const [kind,caption] of [['answer',true],['photo',false],['photo',true]])
  test('recovered character-led '+kind+' invitation saves an expandable exchange across reload, text='+caption,async t=>{
  const {page,tasks,recover,invitationRow}=await fixture(t,state=>{
    const slot=state.couples.a.invitation;
    delete slot.kind;delete slot.options;delete slot.correctIndex;
  });
  const question=kind==='photo'?'Show me your favorite view?':'Which path did you take?';
  const body=JSON.stringify({...JSON.parse(tasks[invite].body),text:JSON.stringify({kind,question})});
  assert.equal(await recover(invite,{},{body}),true);
  assert.equal(invitationRow().question,question);
  assert.equal(invitationRow().kind,kind);
  const sent=[],answer='Along the river.',reply='I remember that bridge.';
  await page.route('**/api/v1/b2/language/together-invite',route=>{
    const data=route.request().postDataJSON();
    sent.push(data);
    return route.fulfill({json:{requestId:randomUUID(),scene:'together-invite',attemptId:data.attemptId,turnId:data.turnId,text:reply}});
  });
  await invitationPage(page);
  if(kind==='photo'){
    const sky=await page.evaluate(()=>{
      const canvas=globalThis.document.createElement('canvas');
      canvas.width=640;canvas.height=360;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#d9e8f1';ctx.fillRect(0,0,640,360);
      ctx.fillStyle='#f3c276';ctx.beginPath();ctx.arc(472,95,39,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#a6bfbc';ctx.beginPath();ctx.moveTo(0,248);ctx.lineTo(168,72);
      ctx.lineTo(392,248);ctx.fill();
      ctx.fillStyle='#688e89';ctx.beginPath();ctx.moveTo(142,248);ctx.lineTo(378,128);
      ctx.lineTo(640,212);ctx.lineTo(640,248);ctx.fill();
      ctx.fillStyle='#7da9c1';ctx.fillRect(0,248,640,112);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#togetherReply input[type=file]').setInputFiles({name:'sky.png',mimeType:'image/png',
      buffer:Buffer.from(sky,'base64')});
  }
  if(caption)await page.locator('#togetherReply textarea').fill(answer);
  if(caption&&process.env.SNOW_INVITE_SHOTS)await page.screenshot({path:'/tmp/invite-'+kind+'-request.png'});
  await page.locator('#togetherReply button').tap();
  const card=page.locator('.together-invite-history details');
  await card.waitFor();
  assert.equal(sent.length,1);
  assert.equal(sent[0].input.app.question,question);
  if(kind==='photo')assert.ok(sent[0].chatImages[0].base64.length>24);
  assert.equal(sent[0].input.current.text,caption?answer:'The user shared a photo.');
  assert.equal(invitationRow().done,true);
  for(const reload of [false,true]){
    if(reload){await page.reload();await page.locator('#dock [data-go=messages]').waitFor();await invitationPage(page);}
    assert.equal(await card.count(),1);
    assert.equal(await card.evaluate(el=>el.open),false);
    assert.equal(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await card.locator('summary').tap();
    await card.locator('.invite-exchange').waitFor();
    if(kind==='photo')await card.locator('img').evaluate(img=>img.decode());
    // Chromium runs the disclosure transition on a browser-owned pseudo-element.
    await page.waitForFunction(()=>{
      const el=globalThis.document.querySelector('.together-invite-history details[open]');
      if(!el)return false;
      const content=el.querySelector('.invite-exchange').getBoundingClientRect();
      const box=el.getBoundingClientRect();
      return content.height>0&&content.bottom<=box.bottom+1&&el.scrollHeight<=el.clientHeight+1&&
        el.clientHeight+1>=el.querySelector('summary').offsetHeight+el.querySelector('.invite-exchange').offsetHeight;
    });
    const sizes=await card.evaluate(el=>[el.clientHeight,el.querySelector('summary').offsetHeight,
      el.querySelector('.invite-exchange').offsetHeight]);
    assert.ok(sizes[0]+1>=sizes[1]+sizes[2],JSON.stringify(sizes));
    assert.ok((await card.innerText()).includes(question));
    assert.ok((await card.innerText()).includes(reply));
    assert.equal((await card.innerText()).includes(answer),caption);
    if(kind==='photo'){
      const size=await card.locator('img').evaluate(img=>{
        const rect=img.getBoundingClientRect(),box=img.closest('details').getBoundingClientRect();
        return [img.naturalWidth,img.naturalHeight,rect.width,rect.height,
          rect.left>=box.left&&rect.right<=box.right&&rect.bottom<=box.bottom];
      });
      assert.deepEqual(size.slice(0,2),[640,360]);
      assert.ok(size[2]>200&&size[3]>100&&Math.abs(size[2]/size[3]-16/9)<0.02&&size[4],JSON.stringify(size));
    }
    if(reload&&caption&&process.env.SNOW_INVITE_SHOTS)await page.screenshot({path:'/tmp/invite-'+kind+'-history.png'});
  }
});

for(const failed of [false,true])test('a background invitation appears on the open tab without changing an unrelated draft, failed='+failed,async t=>{
  const {page,repo,calls}=await fixture(t,state=>{
    state.couples.a.invitation={day:'2026-06-05',kind:'answer',question:'Yesterday?',done:true};
  },html=>probePhone(html,`globalThis.inspectInvite=()=>state.couples.a.invitation;
    globalThis.markDraft=()=>{state.couples.a.unsaved='Keep this draft';};
    globalThis.readDraft=()=>state.couples.a.unsaved;`));
  await invitationPage(page);
  await page.evaluate(()=>globalThis.markDraft());
  const row=repo.social.read('a').couples[0];
  const invitation=failed?{day,generationAttempted:true,generationError:'invitation_unavailable'}:
    {day,kind:'answer',question:'How was rehearsal?',generationAttempted:true};
  repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:row.revision,value:{...row.payload,invitation}});
  const before=repo.watermark();
  assert.equal(await page.evaluate(()=>globalThis.SnowPhoneModelClient.confirmRestoredPage()),true);
  assert.deepEqual(await page.evaluate(()=>globalThis.inspectInvite()),invitation);
  assert.equal(await page.evaluate(()=>globalThis.readDraft()),'Keep this draft');
  await page.getByText(failed?'Today’s invitation is unavailable.':invitation.question,{exact:true}).waitFor();
  assert.deepEqual(repo.watermark(),before);
  assert.deepEqual(calls,[]);
});

for(const cached of [false,true])for(const failed of [false,true])
  test('same-day empty invitation resumes with message and board, cached='+cached+', failed='+failed,async t=>{
    const {page,repo,calls}=await fixture(t,state=>{
      state.couples.a.invitation={day};
    },html=>probePhone(html,`
      globalThis.keepDraft=()=>{state.couples.a.unsaved='Local draft';};
      globalThis.resumeState=()=>({invitation:state.couples.a.invitation,draft:state.couples.a.unsaved,
        notes:state.desktopNotes?.map(n=>n.text),messages:state.messages.map(m=>m.text)});
    `));
    const account=await page.locator('meta[name=snow-account]').getAttribute('content');
    await page.route('**/api/accounts/state',route=>route.fulfill({json:{id:account}}));
    await page.locator('#dock [data-go=messages]').tap();
    await page.locator('[data-role=a][data-go=chat]').tap();
    const draft=page.locator('#chatForm textarea[name=message]');
    await draft.fill('Unsent message');
    await page.evaluate(()=>globalThis.keepDraft());
    const navigations=[];
    page.on('framenavigated',frame=>navigations.push(frame.url()));
    if(cached)await page.evaluate(()=>globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true})));
    const role='a',createdAt=now,letter='Meet at the gate';
    const chat={id:randomUUID(),role,author:'char',kind:'proactive',text:'Good evening!',createdAt};
    repo.conversations.saveMessages(role,chat.id,{action:'append',messages:[{id:chat.id,profile:chat}]});
    repo.life.mutate(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role,action:'save',expectedRevision:0,
      payload:{roleId:role,author:'Synthetic',text:letter,createdAt,sourceTurn:randomUUID()}}]);
    const invitation=failed?{day,generationAttempted:true,generationError:'invitation_unavailable'}:
      {day,generationAttempted:true,kind:'photo',question};
    repo.social.saveRecord(randomUUID(),{domain:'couple',role,id:role,
      expectedRevision:repo.social.read(role).couples[0].revision,value:{invitation}});
    const head=repo.watermark();
    if(cached)await page.evaluate(()=>globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pageshow',{persisted:true})));
    else await page.evaluate(()=>globalThis.document.dispatchEvent(new Event('visibilitychange')));
    const bubble=page.locator('#thread').getByText(chat.text,{exact:true});
    await bubble.waitFor();
    assert.equal(await page.evaluate(()=>globalThis.SnowPhoneModelClient.confirmRestoredPage()),true);
    assert.deepEqual(await page.evaluate(()=>globalThis.resumeState()),{
      invitation,draft:'Local draft',notes:[letter],messages:[chat.text]});
    assert.equal(await bubble.count(),1);
    assert.equal(await draft.inputValue(),'Unsent message');
    assert.deepEqual(navigations,[]);
    assert.deepEqual(repo.watermark(),head);
    assert.deepEqual(calls,[]);
  });

for(const local of [false,true])test('same-day invitation keeps a conflicting '+(local?'local draft':'saved reservation'),async t=>{
  const pending={day,generationAttempted:true,generationAttemptId:randomUUID()};
  const {page,repo,calls}=await fixture(t,state=>{
    state.couples.a.invitation=local?{day}:pending;
  },html=>probePhone(html,`
    globalThis.setDraft=value=>{state.couples.a.invitation=value;};
    globalThis.readInvite=()=>state.couples.a.invitation;
  `));
  if(local)await page.evaluate(value=>globalThis.setDraft(value),pending);
  const row=repo.social.read('a').couples[0];
  repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:row.revision,
    value:{invitation:{day,generationAttempted:true,kind:'answer',question}}});
  const head=repo.watermark();
  assert.equal(await page.evaluate(()=>globalThis.SnowPhoneModelClient.confirmRestoredPage()),false);
  assert.deepEqual(await page.evaluate(()=>globalThis.readInvite()),pending);
  assert.deepEqual(repo.watermark(),head);
  assert.deepEqual(calls,[]);
});

test('17:00 two tabs keep a draft and one authorized invitation alongside one multi-bubble delivery',async t=>{
  const at=Date.parse(day+'T09:00:00Z');
  t.mock.timers.enable({apis:['Date'],now:at-60000});
  const {page,context,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:['a','b'].map(id=>({id,name:id,permissions:{0:true}})),messages:[],
    settings:{toggle0:true},togetherRoleId:'a',couples:{a:{acceptedAt:at-86400000,invitation:{day}}}
  },html=>probePhone(html,`
    globalThis.checkInvite=()=>refreshDailyInvitation(Date.now(),{automatic:true});
    globalThis.thread=id=>go('chat',id);
    globalThis.lines=()=>state.messages.filter(m=>m.role==='b').map(m=>[m.text,m.deliveryId]);
  `));
  const sent=[];
  await context.route('**/api/v1/b2/settings',route=>route.fulfill({json:{activeId:'synthetic'}}));
  await context.route('**/api/v1/b2/language/*',route=>{
    const scene=new URL(route.request().url()).pathname.split('/').at(-1);
    const {attemptId,turnId}=route.request().postDataJSON();
    sent.push(scene);
    return route.fulfill({json:{requestId:randomUUID(),scene,attemptId,turnId,text:JSON.stringify({kind:'answer',question})}});
  });
  await page.clock.setFixedTime(new Date(at-60000));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(()=>globalThis.checkInvite());
  assert.deepEqual(sent,[]);
  await page.evaluate(()=>globalThis.thread('a'));
  const draft=page.locator('#chatForm textarea[name=message]');
  await draft.fill('Unsent at 16:59');
  const peer=await context.newPage();
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  await peer.route('**/frontend/phone-shell.js',async route=>{await hold;await route.fallback()});
  await peer.goto(origin,{waitUntil:'commit'});
  const deliveryId=randomUUID(),texts=['First','Second','Third'];
  try{
    await peer.locator('#snow-startup').waitFor({timeout:3000});
    t.mock.timers.tick(60000);
    await page.clock.setFixedTime(new Date(at));
    await page.evaluate(()=>globalThis.checkInvite());
    assert.deepEqual(sent,[invite]);
    assert.equal(repo.social.read('a').couples[0].payload.invitation.question,question);
    const messages=texts.map((text,i)=>{
      const id=i?randomUUID():deliveryId;
      return {id,profile:{id,role:'b',author:'char',kind:'proactive',deliveryId,text,createdAt:at}};
    });
    repo.conversations.saveMessages('b',deliveryId,{action:'append',messages});
    const reads=[];
    page.on('request',request=>reads.push(new URL(request.url()).pathname));
    assert.equal(await page.evaluate(()=>globalThis.SnowPhoneModelClient.confirmRestoredPage()),true);
    assert.ok(reads.some(path=>path.endsWith('/page-updates')));
    assert.equal(reads.some(path=>path.endsWith('/desktop-role')),false);
    assert.equal(await draft.inputValue(),'Unsent at 16:59');
    assert.ok(Math.abs(repo.wakeInput('b',zone,at+7200000).signals.interaction-.5)<.001);
  }finally{release();await peer.waitForLoadState('networkidle')}
  const head=repo.watermark();
  for(const reload of [false,true]){
    if(reload)await peer.reload();
    await peer.locator('#dock [data-go=messages]').waitFor({timeout:5000});
    await peer.evaluate(()=>globalThis.checkInvite());
    for(const tab of [page,peer])assert.deepEqual(await tab.evaluate(()=>globalThis.lines()),texts.map(text=>[text,deliveryId]));
    assert.deepEqual(sent,[invite]);
    assert.deepEqual(repo.watermark(),head);
    assert.equal(await draft.inputValue(),'Unsent at 16:59');
  }
  await peer.evaluate(()=>globalThis.thread('b'));
  await peer.locator('#thread [data-bubble]').nth(1).click();
  await peer.locator('dialog [data-message=quote]').click();
  assert.equal(await peer.locator('[data-quote-drafts] [data-quote-id]').textContent(),'Second');
});

for(const failed of [false,true])test('delayed invitation history keeps the active answer and focus, failed='+failed,async t=>{
  const {page,repo}=await fixture(t,state=>{state.couples.a.invitation={day,kind:'answer',question}});
  for(let i=0;i<17;i++){
    const id='invite-'+i;
    repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,profile:{
      id,role:'a',author:i===1?'char':'user',text:'Text '+i,createdAt:now-2000+i,
      ...(i<2&&{kind:'togetherInvite'}),...(i===1&&{invitationAnswerId:'invite-0',invitationQuestion:'Yesterday?'})
    }}]});
  }
  await page.reload({waitUntil:'networkidle'});
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route('**/business/invitation-messages?*',async route=>{
    await hold;
    if(failed)await route.abort();else await route.fallback();
  });
  const answer=page.locator('#togetherReply textarea');
  try{
    await invitationPage(page);
    await answer.fill('Keep my answer');
    await answer.focus();
  }finally{release()}
  await page.locator('.together-invite-history').getByText(failed?/Invitation history unavailable|邀请记录加载失败/:/Yesterday\?/).first().waitFor();
  assert.equal(await answer.inputValue(),'Keep my answer');
  assert.equal(await answer.evaluate(el=>el.ownerDocument.activeElement===el),true);
});
