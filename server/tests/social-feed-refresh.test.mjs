import {probePhone} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

async function fixture(t,grant=true){
  const {page,authority}=await openAccount(t,{
    user:{name:'Test'},roles:[{id:'a',name:'Artist',permissions:{}}],messages:[],
    settings:{systemLanguage:'zh-CN',behavior4:true}
  },html=>probePhone(html,`
    globalThis.sample={state,save,go,render,showForumDelete,round:0};
  `,{'model-requests.js':source=>source.replace(/async function requestGlobalText\([^)]*\)\{/,`$&
    const sample=globalThis.sample;
    if(scene==='forum-generate'){
      sample.round++;
      return JSON.stringify(Array.from({length:4},(_,i)=>({name:'Guest '+i,text:'round '+sample.round+' post '+i+' '+'.'.repeat(130)})));
    }
    if(scene==='forum-character-post')return 'Painting number '+sample.round;
    if(scene==='moment-update-with-image'){
      sample.prompt=input.current.text;
      return JSON.stringify({text:'Just a thought',imageDescription:'a sketch'});
    }
    throw Error('unexpected scene');`)}));
  if(grant)authority.repo.appGrants().allow('a','forum.use');
  await page.goto(origin,{waitUntil:'networkidle'});
  return page;
}
async function openForum(page){
  const entry=page.locator('[data-desktop-app="X 论坛"]');
  for(let i=1;i<=3&&!await entry.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
  await entry.tap();
}

test('account X refresh reveals new role posts without hiding earlier posts, including after reopening',async t=>{
  const page=await fixture(t);
  await openForum(page);
  const refresh=page.locator('[data-forum=refresh]');
  const articles=page.locator('.forum-post');
  const initial=await articles.count();
  assert.equal(initial,3);
  let previous=await articles.evaluateAll(rows=>rows.map(row=>row.dataset.forumPost));
  for(let n=1;n<=2;n++){
    if(n>1)await page.locator('.forum-content').evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await refresh.tap();
    await page.waitForFunction(()=>!globalThis.document.querySelector('[data-forum=refresh]').disabled);
    assert.match(await articles.first().innerText(),new RegExp('Painting number '+n));
    const ids=await articles.evaluateAll(rows=>rows.map(row=>row.dataset.forumPost));
    assert.ok([4,5].includes(ids.length-previous.length));
    assert.deepEqual(ids.slice(-previous.length),previous);
    previous=ids;
    assert.equal(await page.locator('.forum-content').evaluate(el=>el.scrollTop),0);
  }
  await page.reload({waitUntil:'networkidle'});
  await openForum(page);
  assert.deepEqual(await articles.evaluateAll(rows=>rows.map(row=>row.dataset.forumPost)),previous);
  await page.locator('.forum-content').evaluate(el=>{el.scrollTop=150;});
  assert.equal(await page.locator('.forum-tabs').evaluate(el=>el.getBoundingClientRect().top-globalThis.document.querySelector('.page-heading').getBoundingClientRect().bottom),0);
  await page.locator('[data-forum=tab][data-forum-id=following]').tap();
  assert.equal(await page.locator('.forum-discover [data-forum-id="char:a"]').count(),1);
});

test('an account with no X grant sees why only guest posts were added',async t=>{
  const page=await fixture(t,false);
  await openForum(page);
  await page.locator('[data-forum=refresh]').tap();
  await page.waitForFunction(()=>!globalThis.document.querySelector('[data-forum=refresh]').disabled);
  assert.match(await page.locator('.forum-status').innerText(),/授权|permission/);
  assert.equal(await page.locator('.forum-author[data-forum-id="char:a"]').count(),0);
  assert.ok(await page.locator('.forum-post').count()>=6);
});

test('Moments keeps portrait and landscape proportions and saves a text-only turn',async t=>{
  const page=await fixture(t);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('#dock [data-go=feed]').tap();
  assert.equal(await page.evaluate(async()=>{
    const {state,save,render}=globalThis.sample;
    for(const [width,height] of [[480,640],[640,480]]){
      const canvas=globalThis.document.createElement('canvas');
      canvas.width=width;
      canvas.height=height;
      canvas.getContext('2d').fillRect(0,0,width,height);
      state.posts.push({id:crypto.randomUUID(),author:'a',text:'Photo '+width,createdAt:Date.now(),
        visibility:'public',comments:[],photo:canvas.toDataURL()});
    }
    const saved=await save();
    render();
    return saved;
  }),true);
  const photos=page.locator('.moments-post img.photo');
  await photos.last().waitFor();
  const sizes=await photos.evaluateAll(async images=>Promise.all(images.map(async img=>{
    await img.decode();
    return {width:img.width,height:img.height,ratio:img.naturalWidth/img.naturalHeight};
  })));
  assert.equal(sizes.length,2);
  for(const {width,height,ratio} of sizes){
    assert.ok(width>100&&width<=200&&height<=180);
    assert.ok(Math.abs(width/height-ratio)<0.02);
  }
  await page.locator('[data-action=refreshMoments]').tap();
  await page.locator('.moments-post').first().getByText('Just a thought').waitFor();
  assert.match(await page.evaluate(()=>globalThis.sample.prompt),/text-only/);
  await page.reload({waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>globalThis.sample.state.posts.map(p=>[!!p.photo,!!p.imageDescription])),[[true,false],[true,false],[false,false]]);
});

test('an older first-open X tab cannot erase posts from another page',async t=>{
  const first=await fixture(t);
  const stale=await first.context().newPage();
  await stale.goto(origin,{waitUntil:'networkidle'});
  await openForum(first);
  await openForum(stale);
  const refresh=async page=>{
    await page.locator('[data-forum=refresh]').tap();
    await page.waitForFunction(()=>!globalThis.document.querySelector('[data-forum=refresh]').disabled);
    await page.locator('.forum-author[data-forum-id="char:a"]').first().waitFor();
    return page.locator('.forum-post').evaluateAll(rows=>rows.map(row=>row.dataset.forumPost));
  };
  const oldIds=await refresh(first);
  assert.equal(await first.evaluate(async()=>{
    const {state,save}=globalThis.sample;
    state.forum.posts=state.forum.posts.filter(post=>post.id!=='forum-window');
    return save();
  }),true);
  await stale.evaluate(()=>{globalThis.sample.round=1;});
  const newIds=await refresh(stale);
  await first.reload({waitUntil:'networkidle'});
  await openForum(first);
  const restored=await first.locator('.forum-post').evaluateAll(rows=>rows.map(row=>row.dataset.forumPost));
  const expected=new Set([...oldIds,...newIds]);
  expected.delete('forum-window');
  assert.deepEqual(new Set(restored),expected);
  assert.ok(!(await first.locator('.forum-author').allTextContents()).includes('?'));
});

test('a first-open X deletion survives another tab publishing first',async t=>{
  const first=await fixture(t);
  const stale=await first.context().newPage();
  await stale.goto(origin,{waitUntil:'networkidle'});
  await openForum(first);
  await openForum(stale);
  await first.locator('[data-forum=refresh]').tap();
  await first.waitForFunction(()=>!globalThis.document.querySelector('[data-forum=refresh]').disabled);
  await first.locator('.forum-author[data-forum-id="char:a"]').first().waitFor();
  const ids=()=>first.locator('.forum-post').evaluateAll(rows=>rows.map(row=>row.dataset.forumPost).sort());
  const before=await ids();
  assert.ok(before.includes('forum-window'));
  await stale.evaluate(()=>globalThis.sample.showForumDelete('forum-window'));
  await stale.locator('.forum-delete-sheet [value=delete]').tap();
  await stale.locator('[data-forum-post="forum-window"]').waitFor({state:'detached'});
  assert.ok(await stale.evaluate(()=>globalThis.sample.save()));
  await first.reload({waitUntil:'networkidle'});
  await openForum(first);
  assert.deepEqual(await ids(),before.filter(id=>id!=='forum-window'));
});
