import test from 'node:test';
import assert from 'node:assert/strict';
import {openAccount,origin} from './web-account-fixture.mjs';

const now=Date.parse('2026-12-08T04:00:00Z');
const minute=60000;
for(const resume of [false,true])test('Timed work renews an expired '+(resume?'resumed':'new')+' session before polling',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const {page}=await openAccount(t,{user:{name:'User'},roles:[{id:'a',name:'A',permissions:{}}],settings:{},messages:[]});
  const requests=[];
  page.on('request',request=>{
    const name=request.url().split('/').at(-1);
    if(['settings-session','timed-work','garden-visit','account-wake'].includes(name))requests.push(name);
  });
  async function setMinute(n){
    const time=now+n*minute;
    t.mock.timers.setTime(time);
    await page.clock.setFixedTime(new Date(time));
  }
  await setMinute(0);
  await page.goto(origin,{waitUntil:'networkidle'});
  if(resume){
    await setMinute(40);
    await page.reload({waitUntil:'networkidle'});
  }
  async function poll(n){
    requests.length=0;
    const pending=page.waitForResponse(r=>r.url().endsWith('/timed-work'));
    await setMinute(n);
    await page.evaluate(()=>globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange')));
    const response=await pending;
    assert.equal(response.status(),200);
    await response.finished();
  }
  await poll(resume?61:1440);
  assert.deepEqual(requests,['settings-session','timed-work']);
  await poll(resume?62:1441);
  assert.deepEqual(requests,['timed-work']);
});
