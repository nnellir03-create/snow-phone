import assert from 'node:assert/strict';
import test from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';
import * as spaces from '../dist/memory/spaces.js';
import {openAccount,origin} from './web-account-fixture.mjs';

test('Per-role vector policy is optional, validated, preserved by older clients and independent of both grants',async t=>{
  const f=memoryFixture(t,{account:true});
  const {settings}=await f.action({action:'view'});
  assert.equal(settings.vectorPolicy,undefined);
  const value={...settings,automaticRecall:false,organizerAgent:false};
  for(const vectorPolicy of ['always','off','smart']){
    const saved=await f.action({action:'settings',value:{...value,vectorPolicy}});
    assert.equal(saved.settings.vectorPolicy,vectorPolicy);
    assert.equal(saved.settings.automaticRecall,false);
    assert.equal(saved.settings.organizerAgent,false);
    const old=await f.action({action:'settings',value:{...value,count:3}});
    assert.equal(old.settings.vectorPolicy,vectorPolicy);
    assert.equal(f.writer.permissions('B').value.vectorPolicy,undefined);
  }
  await assert.rejects(f.action({action:'settings',value:{...value,vectorPolicy:'force'}}));
});

test('Only unsaved automatic weights get a semantic default, including after shared schedule and embedding changes',async t=>{
  const f=memoryFixture(t,{account:true});
  const weights=()=>spaces.automaticWeights(f.writer,'A');
  const old={enabled:true,lexical:10,semantic:0,links:0.4,tags:0,mode:'balanced'};
  assert.equal(typeof spaces.automaticWeights,'function');
  assert.deepEqual(weights(),{...old,semantic:10});
  f.configure({hybrid:old,vectorPolicy:'always'});
  assert.deepEqual(weights(),old);
  const space=(await f.action({action:'spaceCreate',name:'Team'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:space});
  assert.equal(weights().semantic,10);
  const save=changes=>f.repo.transaction(()=>spaces.applySpace(f.writer,'A',{action:'spacePolicy',
    space,revision:spaces.spacePolicy(f.writer,space).revision,...changes}));
  save({interval:12});
  save({embedding:{provider:'mock',model:'test',dimensions:128}});
  assert.equal(weights().semantic,10);
  assert.deepEqual(spaces.spacePolicy(f.writer,space).weights,old);
  save({weights:old});
  save({rules:'Keep confirmed trips.'});
  assert.deepEqual(weights(),old);
  save({weights:{...old,semantic:2.5}});
  assert.equal(weights().semantic,2.5);
  await f.action({action:'spaceBind',target:'private'});
  assert.deepEqual(weights(),old);
});

test('Mobile policy defaults to smart and retains all three choices without changing recall consent',async t=>{
  const {page,failures}=await openAccount(t,{roles:[{id:'a',name:'Robin',permissions:{}}],
    user:{name:'Avery'},messages:[],settings:{systemLanguage:'zh-CN',behavior0:true,behavior1:true}});
  await page.setViewportSize({width:320,height:720});
  const field=page.locator('[data-mem-field=vectorPolicy]');
  const click=k=>page.locator('[data-mem="'+k+'"]').tap();
  async function enter(expected){
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.tap('#dock [data-go=messages]');
    await page.tap('[data-role=a]');
    await page.tap('[data-menu=chatInsights]');
    for(const k of ['memory','preferences','advanced'])await click(k);
    await page.locator('[data-mem-field=retrieve]').waitFor();
    assert.equal(await field.count(),1);
    assert.equal(await field.inputValue(),expected);
    assert.equal(await page.locator('[data-mem-field=automaticRecall]').isChecked(),false);
    assert.ok(await page.locator('.memory-ui').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await enter('smart');
  for(const value of ['always','off','smart']){
    await field.selectOption(value);
    await click('apply');
    await page.locator('[data-mem=advanced]').waitFor();
    await enter(value);
  }
  assert.deepEqual(failures,[]);
});

test('A partial legacy settings form cannot clear a saved zero semantic weight',async t=>{
  const f=memoryFixture(t,{account:true});
  const {settings}=await f.action({action:'view'});
  const hybrid={enabled:true,mode:'balanced',lexical:2,semantic:0,tags:1,links:.5};
  f.configure({hybrid,automaticRecall:true,vectorPolicy:'always'});
  const saved=await f.action({action:'settings',value:{...settings,count:4}});
  assert.deepEqual(saved.settings.hybrid,hybrid);
  assert.equal(spaces.automaticWeights(f.writer,'A').semantic,0);
  assert.equal(saved.settings.vectorPolicy,'always');
  assert.equal(saved.settings.automaticRecall,true);
});
