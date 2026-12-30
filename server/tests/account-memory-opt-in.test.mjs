import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

test('account memory automation requires separate per-character opt-ins and persists revocation',async t=>{
  const {page,failures}=await openAccount(t,{roles:['a','b'].map(id=>({id,name:id,permissions:{}})),
    user:{name:'User'},messages:[],settings:{systemLanguage:'zh-CN',behavior0:true,behavior1:true}});
  await page.setViewportSize({width:320,height:720});
  const click=k=>page.locator('[data-mem="'+k+'"]').tap();
  const field=k=>page.locator('[data-mem-field="'+k+'"]');
  async function check(role,recall,agent){
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.tap('#dock [data-go=messages]');
    await page.tap('[data-role='+role+']');
    await page.tap('[data-menu=chatInsights]');
    for(const k of ['memory','preferences','advanced'])await click(k);
    await field('retrieve').waitFor();
    for(const [key,value] of Object.entries({automaticRecall:recall,organizerAgent:agent})){
      assert.equal(await field(key).count(),1,key);
      assert.equal(await field(key).isChecked(),value,key);
    }
    assert.ok(await page.locator('.memory-ui').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  async function save(key){
    await field(key).tap();
    await click('apply');
    await page.locator('[data-mem=advanced]').waitFor();
  }
  await check('a',false,false);
  await save('automaticRecall');
  await check('a',true,false);
  await save('organizerAgent');
  await check('b',false,false);
  await check('a',true,true);
  await save('automaticRecall');
  await check('a',false,true);
  assert.deepEqual(failures,[]);
});
