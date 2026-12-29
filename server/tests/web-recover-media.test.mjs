import {probePhone} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII=';
const audio='SUQzQUJDRA==',mime='audio/mpeg';
const text='  一杯茶 🍵\nKeep the exact text.  ';
const speaker={id:'a',name:'Synthetic',permissions:{},voiceId:'synthetic-voice',voiceBase:'https://voice.example'};

test('leaving during managed image generation keeps its pending receipt for the next page',async t=>{
  const {page,authority:{repo}}=await openAccount(t,{
    roles:[speaker],messages:[],settings:{charAutoImage:true,systemLanguage:'en'}
  },html=>probePhone(html,
    "globalThis.mediaComplete=()=>!chatJobs.has('a')&&state.messages[1].charMedia.status;"));
  await page.addInitScript(()=>{globalThis.snowTaskSupport=true;});
  await page.route('**/api/accounts/tasks',route=>route.fulfill({json:{pending:false}}));
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const release=Promise.withResolvers();
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    const data={turnId,attemptId,requestId:randomUUID(),reply:{bubbles:[text],
      media:{kind:'image',bubbleIndex:0,description:'A ceramic cup'}}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.route('**/api/v1/b2/image/settings',route=>route.fulfill({json:{revision:1,configs:[]}}));
  await page.route('**/api/v1/b2/image/generate',async route=>{
    await release.promise;
    await route.abort();
  });
  const started=page.waitForRequest(r=>r.url().endsWith('/image/generate'));
  await page.locator('#chatForm textarea[name=message]').fill('One picture');
  await page.locator('#chatForm .chat-send[type=submit]').tap();
  const {attemptId}=(await started).postDataJSON();
  const saved=()=>repo.conversations.list('a',10).items[1].profile.charMedia;
  assert.equal(saved().id,attemptId);
  try{await page.evaluate(()=>globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide',{persisted:true})));}
  finally{release.resolve();}
  assert.equal(await (await page.waitForFunction(()=>globalThis.mediaComplete())).jsonValue(),'pending');
  assert.equal(saved().status,'pending');
  await page.reload();
  await page.locator('#dock [data-go=messages]').waitFor();
  assert.equal(await page.evaluate(data=>globalThis.snowRecoverTask(data),{
    id:randomUUID(),path:'/api/v1/b2/image/generate',body:JSON.stringify({image}),type:'application/json',status:200,
    context:{role:'a',attemptId,purpose:'private-chat-auto-image'}
  }),true);
  assert.equal(saved().status,'done');
});

async function fixture(t,kind,wake){
  const {page,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:[wake?{...speaker,permissions:wake.permissions}:speaker,{id:'b',name:'Other',permissions:{}}],messages:[],
    settings:{systemLanguage:'en',charAutoImage:true,charAutoVoice:true,...wake&&{toggle0:wake.fixed}}
  });
  // Imported history is read-only. Seed live replies committed before the recovering page opened.
  const seed=(status='pending',revoked=false)=>{
    const id=randomUUID(),attemptId=randomUUID();
    const profile={id,role:'a',author:'char',text,turnId:randomUUID(),attemptId:randomUUID(),createdAt:Date.now(),
      ...wake&&{kind:'proactive'},charMedia:{kind,id:attemptId,status,selectedAt:Date.now(),...wake&&{wake:wake.source},...(kind==='image'&&{description:'A ceramic cup'})},
      ...(revoked&&{revoked:true})};
    repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,profile}]});
    return {id,attemptId};
  };
  const source=seed(),withdrawn=seed('pending',true),cancelled=seed('cancelled');
  const task={id:randomUUID(),path:'/api/v1/b2/'+(kind==='image'?'image/generate':'voice/tts'),
    body:JSON.stringify(kind==='image'?{image}:{audio,mime}),type:'application/json',status:200,
    context:{role:'a',attemptId:source.attemptId,purpose:'private-chat-auto-'+kind,
      ...(kind==='voice'&&{textHash:hash(text),voiceIdHash:hash(speaker.voiceId),voiceBaseHash:hash(speaker.voiceBase)})}};
  const requests=[];
  await page.route(/\/api\/v1\/b2\/(?:private-chat|image\/generate|voice\/tts)$/,route=>{
    requests.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').waitFor();
  const recover=(context={},overrides={})=>page.evaluate(result=>globalThis.snowRecoverTask(result),
    {...task,context:{...task.context,...context},...overrides});
  return {page,repo,source,withdrawn,cancelled,recover,requests};
}

for(const kind of ['image','voice']){
  test('restore a pending private '+kind+' exactly once without generating again',async t=>{
    const {page,repo,source,recover,requests}=await fixture(t,kind);
    assert.equal(await recover(),true);
    const saved=repo.conversations.get('a',source.id).profile;
    assert.equal(saved.text,text);
    assert.equal(saved.charMedia.status,'done');
    assert.equal(saved.charMedia.generated,true);
    assert.equal(saved.charMedia.id,source.attemptId);
    const owner=kind==='voice'?source.id:source.attemptId;
    if(kind==='image'){
      const photo=repo.conversations.get('a',owner).profile;
      assert.equal(photo.kind,'photo');
      assert.equal(photo.imageSourceId,source.id);
      assert.equal(photo.author,'char');
    }else assert.equal(saved.generatedVoice.mime,mime);
    const references=repo.library.references({kind:'message',id:owner,sub:''});
    assert.equal(references.length,1);
    const bytes=Buffer.from(kind==='image'?image.split(',')[1]:audio,'base64');
    assert.equal(repo.library.describe(references[0].id).digest,hash(bytes));
    const head=repo.watermark();
    assert.equal(await recover(),true);
    await page.reload();
    await page.locator('#dock [data-go=messages]').waitFor();
    assert.equal(await recover(),true);
    assert.deepEqual(repo.watermark(),head);
    assert.deepEqual(repo.conversations.list('b',10).items,[]);
    assert.deepEqual(requests,[]);
  });

  test('reject stale, withdrawn or mismatched private '+kind+' results without changing the archive',async t=>{
    const {repo,source,withdrawn,cancelled,recover,requests}=await fixture(t,kind);
    const head=repo.watermark();
    for(const patch of [{superseded:true},{role:'b'},{attemptId:randomUUID()},{attemptId:withdrawn.attemptId},
      {attemptId:cancelled.attemptId},{purpose:'private-chat-auto-'+(kind==='image'?'voice':'image')},
      ...(kind==='voice'?[{textHash:hash(text.trim())},{voiceIdHash:hash('other')},{voiceBaseHash:hash('')}]:[])]){
      assert.equal(await recover(patch),false,JSON.stringify(patch));
    }
    for(const patch of [{status:503},{body:'{'},{path:'/api/v1/b2/'+(kind==='image'?'voice/tts':'image/generate')}]){
      assert.equal(await recover({},patch),false,JSON.stringify(patch));
    }
    assert.deepEqual(repo.watermark(),head);
    // Another page withdrew the source after this page loaded its snapshot.
    repo.conversations.saveMessages('a',randomUUID(),{action:'edit',target:{id:source.id,revision:1},patch:{revoked:true}});
    const latest=repo.watermark();
    assert.equal(await recover(),false);
    assert.deepEqual(repo.watermark(),latest);
    assert.deepEqual(requests,[]);
  });
}

for(const [kind,permissions,fixed,source] of [
  ['image',{0:false},true,{sense:false,autonomous:false}],
  ['voice',{0:true,14:false},true,{sense:true,autonomous:false}],
  ['image',{0:true},false,{sense:false,autonomous:false}],
  ['voice',{0:true},true,{sense:false,autonomous:true}]
])test('proactive '+kind+' recovery respects revoked '+JSON.stringify({permissions,fixed,source}),async t=>{
  const f=await fixture(t,kind,{permissions,fixed,source});
  assert.equal(await f.recover(),false);
  assert.equal(f.repo.conversations.get('a',f.source.id).profile.charMedia.status,'pending');
  assert.deepEqual(f.requests,[]);
});

test('an authorized fixed wake can still restore a pending photo once',async t=>{
  const f=await fixture(t,'image',{permissions:{0:true},fixed:true,source:{autonomous:false,sense:false}});
  assert.equal(await f.recover(),true);
  assert.equal(f.repo.conversations.get('a',f.source.id).profile.charMedia.status,'done');
  assert.deepEqual(f.requests,[]);
});
