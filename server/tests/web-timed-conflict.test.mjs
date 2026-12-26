import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {account,origin,routeAccount} from './web-account-fixture.mjs';

const day='2026-06-07',acceptedAt=Date.parse('2026-06-01');
const plan={day,roleId:'a',minute:1080,text:'  原稿 🌿\nDo not replace  '};
const invitation={day,kind:'answer',question:'保留这条邀请',generationAttempted:true};

async function edit(page,patch){
  return page.evaluate(async fields=>{
    const store=globalThis.accountStore;
    const current=store.readState();
    if(fields.invitation){
      current.couples.a.invitation=fields.invitation;
      delete fields.invitation;
    }
    await store.commitRaw(JSON.stringify({...current,...fields}),store.readVersion());
  },patch);
}

for(const kind of ['plan','invitation','publication'])test('an older account page cannot replace another page’s '+kind,async t=>{
  const root=await mkdtemp(join(tmpdir(),'web-timed-'));
  let app,browser,channel;
  t.after(async()=>{
    try{await channel?.close();}finally{
      await browser?.close();
      await app?.close();
      await rm(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const target=await account(root,{roles:[{id:'a',name:'Synthetic',permissions:{}}],messages:[],
    settings:{systemLanguage:'zh-CN'},notes:[],togetherRoleId:'a',couples:{a:{acceptedAt}},
    ...(kind==='publication'&&{desktopNotePlan:plan})});
  app=target.app;
  const repo=target.authority.repo;
  browser=await chromium.launch();
  const context=await browser.newContext({serviceWorkers:'block',timezoneId:'UTC'});
  channel=await routeAccount(context,target.socketPath,undefined,html=>html.replace('async function save(avatarUpdate){',
    'globalThis.accountStore=legacyStore;async function save(avatarUpdate){'));
  const stale=await context.newPage(),writer=await context.newPage();
  await stale.clock.install({time:new Date('2026-06-07T17:58:58Z')});
  await stale.clock.pauseAt(new Date('2026-06-07T17:59:00Z'));
  for(const page of [stale,writer]){
    await page.goto(origin);
    await page.locator('#dock [data-go=messages]').waitFor();
  }
  const note={roleId:'a',author:'Synthetic',text:plan.text,createdAt:Date.parse(day+'T18:00Z')};
  await edit(writer,kind==='publication'?{desktopNotes:[{...note,id:'first'}]}:
    kind==='plan'?{desktopNotePlan:plan}:{invitation});
  // This save refreshes the server version but leaves the old page's local draft untouched.
  await edit(stale,{note:'Independent edit'});
  const head=repo.pageHead();
  const placeholder=kind==='publication'?{desktopNotes:[{...note,id:'another'}]}:
    kind==='plan'?{desktopNotePlan:{day,roleId:'a'}}:
    {invitation:{day,kind:'answer',generationAttempted:true}};
  await assert.rejects(edit(stale,placeholder),/business_revision_conflict/);
  assert.deepEqual(repo.pageHead(),head);
  assert.equal(repo.apps.read().apps.find(row=>row.id==='note').value,'Independent edit');
  if(kind==='invitation')assert.deepEqual(repo.social.read().couples[0].payload.invitation,invitation);
  else assert.deepEqual(repo.life.read().collections['desktop-note-plan'][0].payload,plan);
  if(kind==='publication')assert.deepEqual(repo.life.read().collections['desktop-note'].map(row=>row.id),['first']);
});
