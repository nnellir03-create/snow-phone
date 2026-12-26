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
  },html=>html.replace('async function save(avatarUpdate){',
    'globalThis.runTimed=async()=>{await refreshPlannedDesktopNote(Date.now());await refreshDailyInvitation();};async function save(avatarUpdate){'));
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
