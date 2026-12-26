import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

for(const restore of [true,false])test(restore
  ?'a saved private reply cannot start automatic media after a page restore between bubbles'
  :'an uninterrupted private reply starts automatic media after both bubbles',async t=>{
  const {page,authority}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}}],
    messages:[],settings:{systemLanguage:'en',charAutoImage:true,replies2:true}
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  const account=await page.locator('meta[name=snow-account]').getAttribute('content');
  await page.route('**/api/accounts/state',route=>route.fulfill({json:{id:account}}));
  const bubbles=['First bubble','Second bubble'],media=[];
  await page.route('**/api/v1/b2/private-chat',route=>{
    const {turnId,attemptId}=route.request().postDataJSON();
    const data={turnId,attemptId,requestId:randomUUID(),reply:{bubbles,
      media:{kind:'image',bubbleIndex:1,description:'A ceramic cup'}}};
    return route.fulfill({contentType:'text/event-stream',body:'event: done\ndata: '+JSON.stringify(data)+'\n\n'});
  });
  await page.route('**/api/v1/b2/image/**',route=>{
    const path=new URL(route.request().url()).pathname.split('/').at(-1);
    media.push(path);
    return route.fulfill(path==='settings'?{json:{revision:1,configs:[]}}:{status:503,json:{error:'synthetic'}});
  });
  await page.locator('#chatForm textarea[name=message]').fill('Synthetic question');
  const now=Date.now();
  await page.clock.install({time:new Date(now)});
  await page.clock.pauseAt(new Date(now+1000));
  await page.locator('#chatForm').evaluate(form=>form.requestSubmit());
  const bubble=text=>page.locator('#thread').getByText(text,{exact:true});
  await bubble(bubbles[0]).waitFor();
  assert.equal(await bubble(bubbles[1]).count(),0);
  const saved=()=>authority.repo.conversations.list('a',10).items.map(item=>item.profile).slice(1);
  assert.deepEqual(saved().map(item=>item.text),bubbles);
  assert.equal(saved()[1].charMedia.status,'pending');
  assert.deepEqual(media,[]);
  if(restore){
    assert.equal(await page.evaluate(async()=>{
      const previous=globalThis.snowAccount.signal;
      const restored=new Promise(resolve=>globalThis.addEventListener('snow-account-restored',resolve,{once:true}));
      for(const name of ['pagehide','pageshow'])globalThis.dispatchEvent(new globalThis.PageTransitionEvent(name,{persisted:true}));
      await restored;
      return previous.aborted&&previous!==globalThis.snowAccount.signal&&!globalThis.snowAccount.signal.aborted;
    }),true);
  }
  await page.clock.fastForward(1500);
  await bubble(bubbles[1]).waitFor();
  await page.locator('#chatForm .chat-send[type=submit]').waitFor();
  assert.deepEqual(media,restore?[]:['settings','generate']);
  assert.deepEqual(saved().map(item=>item.text),bubbles);
});
