import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {newTrail,playTrail} from '../dist/business/profile-routes.js';
import {openAccount,origin} from './web-account-fixture.mjs';

async function fixture(t){
  const {page,authority:{repo}}=await openAccount(t,{
    roles:['a','b'].map(id=>({id,name:'Synthetic '+id,permissions:{}})),
    messages:[],settings:{systemLanguage:'en',behavior4:true}
  });
  const grants=repo.appGrants(true),actions=[],writes=[];
  grants.allow('a','game.play');
  grants.allow('b','game.play');
  const offer=()=>{
    const turnId=randomUUID(),source=randomUUID(),game=newTrail('careful');
    const append=(profile,extra={})=>repo.conversations.saveMessages('a',randomUUID(),{action:'append',...extra,
      messages:[{id:profile.id,profile:{...profile,turnId,role:'a',createdAt:Date.now()}}]});
    append({id:source,author:'user',text:'Play Star Trail'});
    repo.gameTransaction('a',db=>db.prepare('INSERT OR REPLACE INTO role_game_matches VALUES(?,?,?)')
      .run('a',turnId,JSON.stringify(game)));
    append({id:randomUUID(),author:'char',attemptId:randomUUID(),text:'Join me?',gameInvite:{id:game.id}},
      {source:{id:source,revision:1}});
    return game.id;
  };
  const id=offer();
  page.on('request',r=>{
    const path=new URL(r.url()).pathname;
    if(path.endsWith('/app-tools/star-trail'))actions.push(r.postDataJSON().action);
    if(path.startsWith('/api/v1/business/')&&r.method()!=='GET')writes.push(path);
  });
  const tap=selector=>page.locator(selector).tap();
  const enter=async(role='a')=>{
    await tap('#dock [data-go=messages]');
    await tap('[data-role='+role+'][data-go=chat]');
    await page.locator('#thread').waitFor();
  };
  const reload=async()=>{
    actions.length=0;
    await page.reload();
    await page.locator('#dock [data-go=messages]').waitFor();
    assert.deepEqual(actions,[],'cold startup must not load game state');
    await enter();
  };
  await page.goto(origin);
  await enter();
  await page.locator('[data-trail-accept]').waitFor();
  return {page,repo,tap,reload,actions,writes,offer,grants,id};
}

for(const action of ['decline','leave'])test('Star Trail never offers a closed game after reload: '+action,async t=>{
  const {page,repo,tap,reload,actions,writes}=await fixture(t);
  if(action==='leave'){
    await tap('[data-trail-accept]');
    await tap('[data-trail-leave]');
    await page.locator('[data-trail-status=left]').waitFor();
  }else{
    await tap('[data-trail-decline]');
    await page.locator('[data-trail-open]').waitFor();
  }
  const before=repo.watermark();
  await reload();
  assert.equal(await page.locator('[data-trail-accept]').count(),0,'closed invitation must not offer Join game');
  await page.locator('[data-trail-open]').waitFor();
  assert.deepEqual(actions,['read']);
  assert.deepEqual(writes,[]);
  assert.deepEqual(repo.watermark(),before);
});

test('one read verifies only the latest invitation and restores a playing game without another move',async t=>{
  const {page,repo,tap,reload,actions,writes,offer,id}=await fixture(t);
  await tap('[data-trail-decline]');
  await page.locator('[data-trail-open]').waitFor();
  const next=offer(),before=repo.watermark();
  await reload();
  await page.locator('[data-trail-accept="'+next+'"]').waitFor();
  assert.equal(await page.locator('[data-trail-accept]').count(),1);
  assert.equal(await page.locator('[data-trail-card="'+id+'"] button').count(),0);
  assert.deepEqual(actions,['read']);
  assert.deepEqual(repo.watermark(),before);
  await tap('[data-trail-accept]');
  await tap('[data-trail-lane="0"]');
  await page.locator('[data-trail-round="1"]').waitFor();
  const played=repo.watermark();
  await reload();
  const open=page.locator('[data-trail-open]');
  await open.waitFor();
  assert.equal(await open.innerText(),'Continue');
  assert.equal(await page.locator('[data-trail-accept]').count(),0);
  assert.deepEqual(actions,['read']);
  await open.tap();
  await page.locator('[data-trail-status=playing][data-trail-round="1"]').waitFor();
  await tap('[data-trail-role=b]');
  await page.locator('[data-trail-chat]').waitFor();
  assert.equal(await page.locator('[data-trail-lane]').count(),0);
  await tap('[data-trail-role=a]');
  await page.locator('[data-trail-round="1"]').waitFor();
  assert.ok(actions.every(action=>action==='read'));
  assert.deepEqual(writes,[]);
  assert.deepEqual(repo.watermark(),played);
});

test('revoked game access cannot reuse the previous invitation after reload or regrant',async t=>{
  const {page,repo,tap,reload,actions,writes,grants}=await fixture(t);
  grants.remove('a','game.play');
  const before=repo.watermark();
  await reload();
  await page.locator('[data-trail-check]').waitFor();
  assert.equal(await page.locator('[data-trail-accept]').count(),0);
  assert.deepEqual(actions,[]);
  assert.deepEqual(repo.watermark(),before);
  grants.allow('a','game.play');
  const granted=repo.watermark();
  await tap('[data-trail-check]');
  await page.getByText('Invitation expired',{exact:true}).waitFor();
  assert.equal(await page.locator('[data-trail-accept]').count(),0);
  assert.deepEqual(actions,['read']);
  assert.deepEqual(repo.watermark(),granted);
  assert.deepEqual(writes,[]);
});

test('a late game read cannot populate another chat and chats without cards do not read a match',async t=>{
  const {page,repo,tap,reload,actions,writes}=await fixture(t);
  const before=repo.watermark(),release=Promise.withResolvers();
  const read=page.waitForRequest('**/app-tools/star-trail');
  await page.route('**/app-tools/star-trail',async route=>{
    await release.promise;
    await route.fulfill({json:{game:newTrail('bold')}});
  },{times:1});
  try{
    await reload();
    await read;
    assert.equal(await page.locator('[data-trail-accept]').count(),0);
    await tap('.chat-header [data-action=back]');
    await tap('[data-role=b][data-go=chat]');
    await page.locator('#thread').waitFor();
  }finally{release.resolve();}
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.trail-card').count(),0);
  assert.deepEqual(actions,['read']);
  assert.deepEqual(repo.watermark(),before);
  assert.deepEqual(writes,[]);
});

test('a returning chat checks the match again before showing actions',async t=>{
  const {page,repo,actions,writes}=await fixture(t);
  const visible=hidden=>page.evaluate(hidden=>{
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:hidden});
    globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  },hidden);
  actions.length=0;
  await visible(true);
  assert.equal(await page.locator('[data-trail-accept]').count(),0);
  assert.deepEqual(actions,[]);
  repo.gameTransaction('a',db=>{
    const match=JSON.parse(db.prepare('SELECT payload FROM role_game_matches WHERE role=?').get('a').payload);
    db.prepare('UPDATE role_game_matches SET payload=? WHERE role=?').run(JSON.stringify(playTrail(match,'leave')),'a');
  });
  const before=repo.watermark();
  await visible(false);
  await page.locator('[data-trail-open]').waitFor();
  assert.equal(await page.locator('[data-trail-accept]').count(),0);
  assert.deepEqual(actions,['read']);
  assert.deepEqual(repo.watermark(),before);
  assert.deepEqual(writes,[]);
});
