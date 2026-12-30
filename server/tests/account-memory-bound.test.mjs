import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {openAccount,origin} from './web-account-fixture.mjs';
import {memoryFixture} from './memory-15-fixture.mjs';

test('stage originals require current authorization, stage and source revision',async t=>{
  const f=memoryFixture(t,{account:true,extractor:{extract:assert.fail,async summarize(packet){
    return {sections:[{column:'Progress',text:'Planning a trip',sources:[packet.messages[0].id]}],events:[]};
  }}});
  f.configure({organize:true,write:true,review:false,stage:{enabled:true,care:true,columns:['Progress']}});
  const id=f.add('Trip by train',{hours:0});
  await f.writer.stages.generate('A',true);
  const state=f.writer.stages.view('A'),stage=(state.active??state.pending).id;
  const request={action:'stageOriginals',stage};
  const result=await f.action(request);
  assert.equal(result.originals[0].text,'Trip by train');
  assert.equal(result.originals[0].id,id);
  await assert.rejects(f.action({...request,stage:randomUUID()}));
  f.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1),revision=revision+1 WHERE id=?").run(id);
  await assert.rejects(f.action(request));
});

test('reference reads recheck authorization and versions while the owner can still manage documents',async t=>{
  const f=memoryFixture(t,{account:true});
  const created=await f.action({action:'attachDocument',request:randomUUID(),title:'Map',content:'South',authorized:true,tags:[],folder:''});
  const {id,space,version}=created.documents[0];
  const proof={action:'checkEvidence',kind:'document',space,id,version};
  assert.deepEqual(await f.action(proof),{valid:true});
  await f.action({action:'documentAccess',id,version,authorized:false});
  assert.deepEqual(await f.action(proof),{valid:false});
  const read={action:'readDocument',id,version:version+1};
  await assert.rejects(f.action(read),/memory_forbidden/);
  assert.equal((await f.action({...read,manage:true})).content,'South');
});

test('facts reject intervening edits including label changes',async t=>{
  const f=memoryFixture(t,{account:true});
  const data=await f.action({action:'writeNote',title:'Trip',content:'By train',category:2,request:randomUUID(),tags:[],folder:'',space:'private:A'});
  const bucket=data.items[0].id;
  const expected=data.facts.stamp;
  await f.action({action:'label',ids:[bucket],tags:['changed']});
  await assert.rejects(f.action({action:'describe',bucket,expected,details:{entity:'Train'}}),/memory_stale/);
  const fresh=await f.action({action:'view',section:'timeline'});
  assert.ok(fresh.facts.stamp);
  await f.action({action:'describe',bucket,expected:fresh.facts.stamp,details:{entity:'Train'}});
});

test('account phone stores role switches, sorts by update, intersects topic and source, and merges through Fastify',async t=>{
  const {page,failures}=await openAccount(t,{roles:[{id:'a',name:'Person',permissions:{}}],user:{name:'User'},
    messages:[],settings:{systemLanguage:'zh-CN',behavior0:true,behavior1:true}});
  page.setDefaultTimeout(5500);
  const tap=k=>page.locator('[data-mem="'+k+'"]').tap();
  async function enter(){
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.tap('#dock [data-go=messages]');
    await page.tap('[data-role=a]');
    await page.tap('[data-menu=chatInsights]');
    await tap('memory');
    await page.locator('.account-glass .tiles').waitFor();
  }
  await enter();
  assert.doesNotMatch(await page.locator('.account-glass .stats').innerText(),/参考资料/);
  await tap('preferences');
  const write=page.locator('[data-mem-field=writeRole]');
  assert.ok(await write.isChecked());
  const stored=page.waitForResponse(r=>r.url().endsWith('/memory/action')&&r.request().postDataJSON()?.operation?.action==='settings');
  await write.uncheck();assert.ok((await stored).ok());await page.locator('.page-heading [data-action=back]').tap();await page.locator('.tiles').waitFor();
  await enter();await tap('preferences');assert.equal(await write.isChecked(),false);
  await enter();await tap('library');
  for(const [title,tags] of [['Train','travel,window'],['Coast','travel']]){
    await tap('addMenu');await tap('noteForm');await page.fill('[data-fact=title]',title);
    await page.fill('[data-fact=content]',title+' note');
    await page.fill('[data-fact=tags]',tags);await tap('catWrite');
    await page.locator('.record b').filter({hasText:title}).first().waitFor();
  }
  const titles=()=>page.locator('[data-mem-results] .record b').allTextContents();
  const order=page.locator('[data-mem=sortTime]');
  assert.equal(await order.count(),1);
  assert.deepEqual(await titles(),['Coast','Train']);
  assert.match(await order.getAttribute('aria-label'),/最近更新|Newest/);
  await tap('sortTime');
  assert.deepEqual(await titles(),['Train','Coast']);
  assert.match(await order.getAttribute('aria-label'),/最早更新|Oldest/);
  await tap('sortTime');
  assert.deepEqual(await titles(),['Coast','Train']);
  assert.match(await page.locator('.record').filter({hasText:'Train'}).innerText(),/#travel.*#window/);
  await page.locator('.record').filter({hasText:'Train'}).tap();
  await page.locator('[data-mem^="noteForm:"]').tap();
  await page.fill('[data-fact=content]','Updated train note');
  await tap('catWrite');
  await page.locator('[data-mem^="noteForm:"]').waitFor();
  await page.tap('#snow-space [data-action=back]');
  await page.locator('.record').filter({hasText:'Updated train note'}).waitFor();
  assert.deepEqual(await titles(),['Train','Coast']);
  await page.setViewportSize({width:320,height:680});
  const bounds=await page.locator('#snow-space .toolbar').evaluate(el=>[...el.children].map(child=>{
    const {left,right,width,height}=child.getBoundingClientRect();return {left,right,width,height};
  }));
  assert.equal(bounds.length,3);
  assert.ok(bounds[0].left>=0&&bounds[0].right<=bounds[1].left&&bounds[1].right<=bounds[2].left&&bounds[2].right<=320);
  assert.ok(bounds[1].width>=40&&bounds[1].height>=40);
  if(process.env.SNOW_LIBRARY_EVIDENCE)await page.screenshot({path:process.env.SNOW_LIBRARY_EVIDENCE+'/library.png'});
  await tap('filters');
  if(process.env.SNOW_LIBRARY_EVIDENCE)await page.screenshot({path:process.env.SNOW_LIBRARY_EVIDENCE+'/filters.png',animations:'disabled'});
  assert.equal(await page.locator('[data-tag-filter],[name=tagSearch]').count(),0);
  await tap('facetOrigin:written');
  await page.selectOption('[data-facet=topic]','Train');
  assert.deepEqual(await titles(),['Train']);
  assert.equal(await page.locator('[data-mem-results] [data-mem^="detail:"]').count(),1);
  await page.setViewportSize({width:390,height:844});
  await tap('clearFacets');await tap('batchView');
  await page.locator('[data-select-entry]').first().check();
  await page.locator('[data-select-entry]').last().check();
  await tap('catMerge');
  await page.fill('[data-fact=title]','Together');await tap('catWrite');
  await page.locator('.mem-catalog-entry b').filter({hasText:'Together'}).first().waitFor();
  await enter();await tap('library');
  await page.locator('[data-mem^="detail:"]').filter({hasText:'Together'}).tap();
  await page.locator('[data-mem^="catUndo:"]').tap();
  await page.tap('dialog[data-phone-question] [value=accept]');
  await page.locator('[data-mem^="detail:"]').filter({hasText:'Train'}).waitFor();
  assert.equal(await page.locator('[data-mem^="detail:"]').count(),2);
  await enter();await tap('library');await tap('dock:catalog');await tap('documents');
  await tap('docForm');await page.fill('[data-fact=title]','Sailing');
  await page.fill('[data-fact=content]','灯塔在岸边。\n\n南岸的灯塔。');await tap('catAttach');
  await page.locator('[data-mem^="catRead:"]').first().waitFor();
  await enter();await tap('library');await page.fill('[data-mem-query]','灯塔');
  await page.locator('[data-mem^="catHit:"]').first().tap();
  await page.locator('.mem-document').waitFor();
  assert.equal(await page.locator('[data-mem=catReplace],[data-mem^="catChunk:"]').count(),0);
  await page.fill('[data-fact=findText]','南岸');await tap('catFind');
  assert.equal(await page.locator('.mem-document mark').innerText(),'南岸');
  await tap('catLocate');
  assert.match(await page.locator('.mem-document [data-hit]').innerText(),/灯塔/);
  assert.deepEqual(failures,[]);
});
