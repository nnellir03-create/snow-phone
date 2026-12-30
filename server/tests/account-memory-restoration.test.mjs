import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {openAccount,origin} from './web-account-fixture.mjs';

test('manual save is idempotent for the current message revision but not another message',async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,write:true});
  const one=f.add('Cedar station'),two=f.add('Cedar station');
  const save=message=>f.action({action:'save',message});
  await save(one);await save(one);
  const read=()=>f.action({action:'view',section:'library'});
  const result=await read();
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].chatQuote,true);
  await save(two);
  assert.equal((await read()).items.length,2);
});
test('authorized library includes real titles, document facets and empty folders without document bodies',async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,write:true});
  const space=(await f.action({action:'view'})).spaces.space;
  await f.action({action:'spaceFolder',space,path:'Empty'});
  await f.action({action:'writeNote',request:randomUUID(),space,title:'Train',content:'Cedar station',category:4,tags:[],folder:''});
  await f.action({action:'attachDocument',space,request:randomUUID(),title:'Guide',content:'Private document body',authorized:true,folder:'Travel',tags:['sea']});
  const result=await f.action({action:'view',section:'library'});
  assert.ok(result.items[0].topics.includes('Train'));
  assert.deepEqual(result.documents[0].tags,['sea']);
  assert.ok(result.documents[0].updated>0);
  assert.ok(result.libraryFolders.includes('Empty'));
  assert.ok(!JSON.stringify(result).includes('Private document body'));
  f.configure({retrieve:false});
  const restricted=(await f.action({action:'view',section:'library'})).documents[0];
  assert.equal(restricted.tags,undefined);
  assert.equal(restricted.updated,undefined);
});

test('space link reversal is atomic, revision guarded and preserves a conflicting reverse link',async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,write:true});
  const view=async()=>(await f.action({action:'view',section:'manage'})).spaces;
  const {space}=await view();
  let state;
  for(const title of ['North','South'])state=await f.action({action:'writeNote',request:randomUUID(),space,title,content:title+' station',category:4,tags:[],folder:''});
  const [source,target]=state.items.map(i=>i.id);
  const link={action:'spaceLink',source,target,space,remove:false,type:'line',weight:0.65,description:'Travel'};
  await f.action(link);
  const reverse={...link,expected:(await view()).stamp,reverse:true};
  await f.action(reverse);
  const links=(await view()).links;
  assert.deepEqual(links.map(x=>({...x})),[{source:target,target:source,type:'line',weight:0.65,description:'Travel'}]);
  await assert.rejects(f.action(reverse),{status:409});
  await f.action(link);
  await assert.rejects(f.action({...reverse,expected:(await view()).stamp}),{status:409});
  assert.equal((await view()).links.length,2);
});

test('reviewed menu, inline selection, archive, filter and permissions use the live account UI',async t=>{
  const {page,failures}=await openAccount(t,{roles:[{id:'a',name:'林舟',permissions:{}}],user:{name:'User'},messages:[],settings:{behavior0:true,behavior1:true}});
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=settings]');await page.tap('[data-go=language]');
  await page.selectOption('[data-setting=systemLanguage]','zh-CN');await page.waitForTimeout(700);
  await page.goto(origin,{waitUntil:'networkidle'});
  const tap=k=>page.locator('[data-mem="'+k+'"]').tap();
  await page.tap('#dock [data-go=messages]');await page.tap('[data-role=a]');
  await page.tap('[data-menu=chatInsights]');await tap('memory');
  await tap('preferences');await page.locator('[data-mem=roleLimit]').waitFor();
  assert.equal(await page.locator('[data-mem=toolPanel]').count(),0);
  await tap('roleLimit');await page.tap('[data-mem-field=count]');await tap('option:3');await tap('apply');
  await page.locator('[data-mem=roleLimit]').filter({hasText:'4'}).waitFor();
  await page.tap('#snow-space [data-action=back]');await tap('library');
  await tap('dock:organizer');await tap('rebuild');await page.locator('[data-member]').waitFor();
  assert.equal(await page.locator('[data-mem=catPreview]').count(),0);
  await page.tap('#snow-space [data-action=back]');await tap('phase');await tap('stageSettings');
  const columns=page.locator('[data-column]');
  const n=await columns.count();
  await tap('phaseAdd');assert.equal(await columns.count(),n+1);
  await page.fill('[data-fact=column'+n+']','旅行记录');
  await tap('phaseRemove:'+n);assert.equal(await columns.count(),n);
  await tap('cancelStage');await page.tap('#snow-space [data-action=back]');await tap('dock:library');
  await tap('addMenu');await page.locator('.sheet [data-mem=noteForm]').waitFor();
  await tap('noteForm');await page.fill('[data-fact=title]','列车座位');await page.fill('[data-fact=content]','靠窗');
  await page.fill('[data-fact=tags]','旅行, 靠窗');await tap('catWrite');
  await tap('filters');assert.equal(await page.locator('[name=tagSearch],[data-tag-filter]').count(),0);
  await page.selectOption('[data-facet=topic]','列车座位');
  await page.locator('[data-mem=glassDone]').filter({hasText:'1'}).waitFor();await tap('glassDone');
  const checkActions=async(n,archive=false)=>{
    for(const k of ['catMove','catTags','catArchive',...archive?[]:['catMerge']])
      assert.equal(await page.locator('[data-mem='+k+']').isDisabled(),n<(k==='catMerge'?2:1),k+' '+n);
    assert.equal(await page.locator('[data-mem=addMenu]').count(),archive?0:1);
  };
  await tap('batchView');await checkActions(0);
  await page.check('[data-select-entry]');await checkActions(1);
  await page.uncheck('[data-select-entry]');await checkActions(0);
  await tap('selectAll');await checkActions(1);await tap('selectAll');await checkActions(0);
  await tap('batchView');await tap('batchView');await checkActions(0);
  await tap('selectAll');assert.equal(await page.locator('[data-select-entry]:checked').count(),1);
  await tap('catArchive');await page.tap('dialog[data-phone-question] [value=accept]');
  await tap('glassDirectory');await tap('archiveView');
  await page.locator('[data-archive-folder]').waitFor();
  await tap('applyArchive');await tap('batchView');await checkActions(0,true);
  await tap('selectAll');await checkActions(1,true);await tap('selectAll');await checkActions(0,true);
  await page.fill('[data-mem-query]','列车');await tap('selectAll');await tap('catArchive');
  await page.waitForFunction(()=>!globalThis.document.querySelector('[data-select-entry]'));
  assert.deepEqual(failures,[]);
});

test('account graph link list and creation honor both filtered endpoints',async t=>{
  const {page,failures}=await openAccount(t,{roles:[{id:'a',name:'林舟',permissions:{13:true}}],user:{name:'User'},messages:[],settings:{behavior0:true,behavior1:true}});
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=settings]');await page.tap('[data-go=language]');
  await page.selectOption('[data-setting=systemLanguage]','zh-CN');await page.waitForTimeout(700);
  const tap=k=>page.locator('[data-mem^="'+k+'"]').first().tap();
  const enter=async()=>{
    await page.goto(origin,{waitUntil:'networkidle'});await page.tap('#dock [data-go=messages]');await page.tap('[data-role=a]');
    await page.tap('[data-menu=chatInsights]');await tap('memory');await tap('library');
  };
  await enter();
  for(const [title,tags] of [['海边旅行','海岸'],['列车座位','靠窗']]){
    await tap('addMenu');await tap('noteForm');
    for(const [k,v] of Object.entries({title,content:title,tags}))await page.fill('[data-fact='+k+']',v);
    await tap('catWrite');await page.locator('.record').filter({hasText:title}).waitFor();
  }
  await tap('batchView');await tap('selectAll');assert.ok(await page.locator('[data-mem=catMerge]').isEnabled());
  await page.locator('[data-select-entry]').first().uncheck();assert.ok(await page.locator('[data-mem=catMerge]').isDisabled());
  await tap('catMove');await page.locator('.sheet [data-fact=folder]').fill('冬天');
  assert.equal(await page.locator('.sheet [data-mem=catApplyLabel]').innerText(),'应用到 1 条');
  await tap('catApplyLabel');await page.waitForFunction(()=>!globalThis.document.querySelector('[data-select-entry]'));
  await enter();await page.locator('.record').filter({hasText:'冬天'}).first().waitFor();
  await tap('batchView');await tap('selectAll');await tap('catTags');
  await page.locator('.sheet [data-fact=tags]').fill('旅行, 靠窗');
  await tap('catApplyLabel');await page.waitForFunction(()=>!globalThis.document.querySelector('[data-select-entry]'));
  await enter();await page.locator('.record').nth(1).waitFor();
  assert.equal(await page.locator('.record').filter({hasText:'靠窗'}).count(),2);
  await tap('batchView');await page.locator('.record').filter({hasText:'海边旅行'}).locator('[data-select-entry]').check();
  await tap('catTags');await page.locator('.sheet [data-fact=tags]').fill('海岸');await tap('catApplyLabel');
  await page.waitForFunction(()=>!globalThis.document.querySelector('[data-select-entry]'));
  await tap('detail:');await tap('facts:');await tap('edgeEdit');await tap('factTarget:');
  await page.fill('[data-fact=description]','一起旅行');await tap('saveEdge');
  await page.locator('[data-mem^="edgeEdit:"]').first().waitFor();
  await enter();await tap('filters');await page.selectOption('[data-facet=topic]','列车座位');await tap('glassDone');await tap('spaceGraph');
  const sheet=page.locator('.sp-layer'),manage=page.locator('.graph-foot [data-mem=linksView]');
  await tap('linksView');assert.doesNotMatch(await sheet.innerText(),/海边旅行/);
  assert.match(await manage.innerText(),/0/);assert.match(await sheet.innerText(),/当前范围内的关系/);
  await sheet.locator('[data-mem=linkFrom]').tap();assert.doesNotMatch(await sheet.innerText(),/海边旅行/);assert.match(await sheet.innerText(),/列车座位/);
  await enter();await tap('spaceGraph');await tap('linksView');
  assert.match(await manage.innerText(),/1/);assert.match(await sheet.innerText(),/创建关联[\s\S]*相关/);
  assert.doesNotMatch(await sheet.innerText(),/related/);
  assert.deepEqual(failures,[]);
});

test('account tool usage, review empty state and history without a configured text model',async t=>{
  const {page,authority,failures}=await openAccount(t,{roles:[{id:'a',name:'林舟',permissions:{13:true}}],user:{name:'User'},
    messages:[],settings:{behavior0:true,behavior1:true}});
  const id=randomUUID();
  authority.repo.db.prepare('INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,?,?,?)')
    .run(id,'a',100,'user',id,JSON.stringify({text:'周五到北站',createdAt:Date.now()-90000}));
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=settings]');await page.tap('[data-go=language]');
  await page.selectOption('[data-setting=systemLanguage]','zh-CN');await page.waitForTimeout(700);
  const tap=k=>page.locator('[data-mem="'+k+'"]').tap();
  async function enter(){
    await page.goto(origin,{waitUntil:'networkidle'});await page.tap('#dock [data-go=messages]');await page.tap('[data-role=a]');
    await page.tap('[data-menu=chatInsights]');await tap('memory');
  }
  await enter();await tap('preferences');await tap('toolPanel');
  assert.equal(await page.locator('[data-tool-usage]').count(),0);
  await page.selectOption('[data-account=message]',{index:1});
  await page.selectOption('[data-account=tool]','recall_character_memory');
  await page.fill('[data-param=query]','*');
  assert.match(await page.locator('[data-tool-usage]').innerText(),/已用额度[\s\S]*0 \/ \d+ 条 · 0 \/ \d+ 字节/);
  assert.equal(await page.locator('[data-param=query]').evaluate(el=>el.ownerDocument.defaultView.getComputedStyle(el).outlineWidth),'0px');
  await tap('toolReviews');await page.locator('.empty').waitFor();
  assert.equal(await page.locator('#snow-space h1').innerText(),'待审工具写入');
  assert.match(await page.locator('.caption').first().innerText(),/当前角色 · 林舟[\s\S]*刷新/);
  await enter();await tap('preferences');await page.check('[data-mem-field=organize]',{force:true});
  await page.locator('[data-mem-field=organize]:checked').waitFor();await tap('advanced');
  await page.check('[data-mem-field=write]',{force:true});await tap('apply');
  const confirm=page.locator('dialog[open] [value=accept]');
  if(await confirm.count())await confirm.tap();
  await page.locator('[data-mem=advanced]').waitFor();
  await enter();await tap('library');await tap('dock:organizer');await tap('rebuild');await tap('catPreview');
  await page.locator('[data-history-preview]').waitFor();
  assert.ok(await page.locator('[data-mem=catStart]').isDisabled());
  assert.match(await page.locator('[data-history-preview]').innerText(),/文字模型未配置/);
  assert.deepEqual(failures,[]);
});
