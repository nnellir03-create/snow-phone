/* global document, requestAnimationFrame -- Playwright page callbacks */
import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

test('account memory uses scoped space operations, persists notes and never offers retired commands at mobile width',async t=>{
  const {page,failures}=await openAccount(t,{roles:[{id:'a',name:'Person',permissions:{}}],user:{name:'User'},
    messages:[],settings:{systemLanguage:'zh-CN',behavior0:true,behavior1:true}});
  const operations=[];
  page.on('request',r=>{
    if(r.method()==='POST'&&r.url().includes('/memory/')){
      const op=r.postDataJSON()?.operation;
      if(op)operations.push(op);
    }
  });
  await page.setViewportSize({width:320,height:720});
  const click=k=>page.locator('[data-mem="'+k+'"]').tap();
  const back=()=>page.locator('.page-heading [data-action=back]').tap();
  const fit=async()=>assert.ok(await page.locator('.memory-ui').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  async function enter(){
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.tap('#dock [data-go=messages]');
    await page.tap('[data-role=a]');
    await page.tap('[data-menu=chatInsights]');
    await click('memory');
    await page.locator('.account-glass .tiles').waitFor();
    assert.equal(await page.locator('.tiles [data-mem=letters]').count(),0);
    assert.equal(await page.evaluate(()=>typeof globalThis.createMemoryLetters),'undefined');
    assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/锚点|置顶|遗忘|信件|Breath|Ombre-Brain/);
    assert.equal(await page.locator('.account-glass .tile').count(),5);
    await fit();
  }
  await enter();
  await click('library');
  await page.locator('[data-mem-query]').waitFor();
  await page.locator('.memdock .selected').waitFor();
  await page.locator('.memdock .selected').click({trial:true});
  const dock=await page.locator('.memdock').boundingBox();
  await page.mouse.move(dock.x+dock.width/6,dock.y+dock.height/2);
  await page.mouse.down();
  await page.mouse.move(dock.x+dock.width*5/6,dock.y+dock.height/2,{steps:8});
  await page.mouse.up();
  await page.locator('[data-mem="dock:catalog"][aria-current=page]').waitFor();
  await fit();
  await page.locator('[data-mem=documents]').waitFor();
  await click('dock:library');
  await page.locator('[data-mem=addMenu]').waitFor();
  await click('addMenu');await click('noteForm');
  await page.fill('[data-fact=title]','Snow route');
  await page.fill('[data-fact=content]','North coast');
  await click('catWrite');
  await page.getByText('Snow route',{exact:true}).first().waitFor();
  await enter();
  await click('library');
  await page.locator('[data-mem^="detail:"]').filter({hasText:'Snow route'}).tap();
  await page.getByText('North coast',{exact:true}).waitFor();
  assert.equal(await page.locator('[data-mem-field=pin],[data-mem-field=anchor],[data-mem-field=forget]').count(),0);
  await back();await click('filters');
  assert.equal(await page.locator('[data-mem="mode:1"],[data-mem="mode:2"]').count(),0);
  await click('glassClose');
  await click('spaceGraph');
  await page.locator('.mem-map [data-node]').first().waitFor();
  await fit();
  await enter();
  await click('library');
  await page.locator('[data-mem^="detail:"]').filter({hasText:'Snow route'}).tap();
  await click('archive');
  await page.locator('[data-mem-query]').waitFor();
  await click('glassDirectory');
  await click('archiveView');await click('batchView');
  await page.locator('[data-select-entry]').first().check();
  await click('catArchive');
  await page.waitForFunction(()=>!document.querySelector('[data-select-entry]'));
  const single=operations.find(o=>o.action==='archive');
  assert.equal(single.space,'private:a');
  assert.equal(single.version,1);
  assert.deepEqual(operations.find(o=>o.action==='archiveBatch'),
    {action:'archiveBatch',ids:[single.id],archived:false,space:single.space,versions:[2]});
  await enter();
  await click('library');
  await page.locator('[data-mem^="detail:"]').filter({hasText:'Snow route'}).waitFor();
  assert(operations.some(o=>o.action==='spaceGraph'));
  assert(operations.some(o=>o.action==='writeNote'));
  assert(!operations.some(o=>['network','run','edit','backup','archiveRole','reauthorize','breath','letters','letter','inbox','sendLetter','letterLock','pin','anchor','forget'].includes(o.action)||'legacyRevision' in o));
  assert.deepEqual(failures,[]);
});

test('Round4 account gateway revalidates revisions and drops a previous role’s late graph at 320px',async t=>{
  const {page,failures}=await openAccount(t,{roles:['a','b'].map(id=>({id,name:'Role '+id,permissions:{}})),
    user:{name:'User'},messages:[],settings:{systemLanguage:'zh-CN',behavior0:true,behavior1:true}});
  const ops=[],roles=[];
  page.on('request',req=>{
    if(req.method()!=='POST'||!req.url().includes('/memory/'))return;
    const body=req.postDataJSON();
    if(body.operation)ops.push(body.operation);
    if(body.role)roles.push(body.role);
  });
  await page.setViewportSize({width:320,height:720});
  const click=k=>page.locator('[data-mem="'+k+'"]').tap();
  const back=()=>page.locator('.page-heading [data-action=back]').tap();
  const open=async id=>{
    await page.tap('[data-role='+id+']');
    await page.tap('[data-menu=chatInsights]');await click('memory');
    await page.locator('.account-glass .tiles').waitFor();
  };
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.tap('#dock [data-go=messages]');await open('a');
  await click('library');await click('addMenu');await click('noteForm');
  await page.fill('[data-fact=title]','Role A only');
  await page.fill('[data-fact=content]','First revision');await click('catWrite');
  await page.getByText('Role A only',{exact:true}).first().waitFor();
  await page.reload({waitUntil:'networkidle'});await page.tap('#dock [data-go=messages]');await open('a');
  await click('library');await page.locator('[data-mem^="detail:"]').first().tap();
  await page.locator('[data-mem^="noteForm:"]').tap();
  await page.fill('[data-fact=content]','Second revision');await click('catWrite');
  await page.getByText('Second revision',{exact:true}).waitFor();
  const change=ops.find(o=>o.action==='reviseNote');
  assert.equal(change.space,'private:a');assert.equal(change.version,1);
  await back();
  await page.evaluate(()=>{
    const api=globalThis.SnowPhoneModelClient,send=api.memoryRequest.bind(api);
    api.memoryRequest=async(...args)=>{
      const data=await send(...args);
      if(args[1].operation?.action==='spaceGraph'){
        globalThis.actualGraph=data.nodes.map(n=>n.title);
        await new Promise(resolve=>{globalThis.finishOldGraph=resolve;});
      }
      return data;
    };
  });
  await click('spaceGraph');
  await page.waitForFunction(()=>globalThis.finishOldGraph!==undefined);
  assert.deepEqual(await page.evaluate(()=>globalThis.actualGraph),['Role A only']);
  await back();await back();await back();
  await page.tap('.chat-header [data-action=back]');
  await open('b');await click('library');await page.locator('[data-mem-query]').waitFor();
  await page.evaluate(()=>globalThis.finishOldGraph());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal(roles.at(-1),'b');
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/Role A only|Second revision/);
  assert.equal(await page.locator('.mem-map,[data-mem^="detail:"]').count(),0);
  assert.ok(await page.locator('.memory-ui').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(failures,[]);
});
