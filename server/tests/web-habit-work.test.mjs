import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {openAccount,origin} from './web-account-fixture.mjs';

test('account habit deadlines use server time and discard a list overtaken by a new interaction',async t=>{
  const openedAt=Date.parse('2026-06-06T04:00:00Z'),habitAt=openedAt-30000,day='2026-06-06';
  t.mock.timers.enable({apis:['Date'],now:openedAt});
  const {page,authority}=await openAccount(t,{
    roles:[{id:'a',name:'Synthetic',permissions:{0:true}}],settings:{toggle0:true,interval:1,systemLanguage:'zh-CN'},
    messages:[],coupleDesktopRoleId:'a',habitCheckins:{[day]:{'habit-water':2}},
    habitWakeups:{a:{updatedAt:habitAt,updates:{[day]:{waterCups:2,steps:500}}}}
  });
  const calls=[];
  await page.route('**/api/v1/b2/language/habit-wake-up',route=>{
    calls.push(route.request().postDataJSON());
    return route.fulfill({json:{text:'Synthetic check-in',requestId:randomUUID()}});
  });
  const advance=async ms=>{
    const list=page.waitForResponse(r=>r.url().endsWith('/timed-work'));
    t.mock.timers.tick(ms);
    await page.clock.fastForward(ms);
    const result=await (await list).json();
    assert.deepEqual(result.tasks,[{kind:'habit-wake-up',role:'a',day,habitAt}]);
    await page.waitForLoadState('networkidle');
  };
  const fast=openedAt+300000;
  await page.clock.install({time:new Date(fast-1000)});
  await page.clock.pauseAt(new Date(fast));
  await page.goto(origin,{waitUntil:'networkidle'});
  const before=authority.repo.watermark();
  await page.route('**/api/v1/b2/timed-work',async route=>{
    await page.evaluate(()=>globalThis.document.dispatchEvent(new globalThis.Event('pointerdown')));
    await route.fallback();
  },{times:1});
  await advance(61000);
  assert.deepEqual(calls,[]);
  assert.deepEqual(authority.repo.watermark(),before);
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.request().postData().includes('"kind":"habitCheckin"'));
  await advance(61000);
  assert.equal((await saved).status(),200);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].timed,{role:'a',zone:'Asia/Hong_Kong',day,habitAt,openedAt});
  assert.doesNotMatch(JSON.stringify(calls[0]),/steps/);
  await page.evaluate(id=>globalThis.navigator.locks.request('snow-phone-page-'+id,()=>{}),authority.generation);
  await page.reload({waitUntil:'networkidle'});
  await page.locator('#dock [data-go=messages]').tap();
  await page.locator('[data-role=a][data-go=chat]').tap();
  assert.equal(await page.locator('#thread').getByText('Synthetic check-in',{exact:true}).count(),1);
  assert.equal(calls.length,1);
});
