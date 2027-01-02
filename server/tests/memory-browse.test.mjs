/* global document -- Playwright page callbacks */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};
test('Account stale proposals hide previous detail and only allow rejection',async t=>{
  const {f,page,click,accept}=await accountScreen(t);
  await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Cedar',content:'Cedar station',category:4,tags:[],folder:'Travel'});
  const message=f.add('Please search my memories');
  const {session,usage}=await f.action({action:'toolPanel',message});
  const {count,budget}=f.writer.permissions('A').value;
  assert.deepEqual(usage,{count:0,spent:0,limit:count,budget});
  const {result,usage:used}=await f.action({action:'toolRun',name:'recall_character_memory',session,args:{query:'*',limit:1}});
  assert.equal(used.count,1);assert.ok(used.spent>0&&used.spent<=budget);
  assert.deepEqual((await f.action({action:'toolPanel',message})).usage,usage);
  const args={entity_ref:result.items[0].entity_ref,target_folder_path:'SensitiveFolder'};
  await f.action({action:'toolRun',session,name:'move_memory',args,confirm:true});
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.locked',json('true')) WHERE json_extract(value,'$.title')='Cedar'").run();
  await click('preferences');await click('toolReviews');
  await page.locator('[data-mem="acctReject:0"]').waitFor();
  assert.equal(await page.locator('[data-mem^="acctApprove:"]').count(),0);
  assert.doesNotMatch(await page.locator('.memory-ui').textContent(),/SensitiveFolder/);
  await click('acctReject:0');await accept();
  await page.locator('[data-mem="acctReject:0"]').waitFor({state:'detached'});
  assert.deepEqual((await f.action({action:'toolReviews'})).items,[]);
});
test('Round4 stale archive clears the exact selection before any retry',async t=>{
  const {f,page,click,accept,ops}=await accountScreen(t);
  const op={request:crypto.randomUUID(),title:'Versioned',content:'First',category:1,tags:[],folder:''};
  const id='material-'+op.request;
  await f.action({action:'writeNote',...op});
  await click('dock:catalog');
  const box=page.locator('[data-select-entry]');
  await box.check();
  await f.action({action:'reviseNote',id,space:'private:A',version:1,title:'New revision',content:'Second',category:1,tags:[],folder:''});
  await click('catArchive');await accept();
  await page.getByText('New revision',{exact:true}).waitFor();
  assert.equal(await box.isChecked(),false);
  assert.equal(await page.locator('[data-count]').innerText().then(x=>x.endsWith('0')),true);
  assert.deepEqual(ops.filter(o=>o.action==='archiveBatch').map(o=>o.versions),[[1]]);
  await box.check();await click('catArchive');await accept();
  await box.waitFor({state:'detached'});
  assert.deepEqual(ops.filter(o=>o.action==='archiveBatch').map(o=>o.versions),[[1],[2]]);
});

test('Round4 library revisions bind to the displayed material, never turn into a create after a conflict',async t=>{
  const {f,page,click,ops}=await accountScreen(t);
  const request=crypto.randomUUID(),id='material-'+request;
  await f.action({action:'writeNote',request,title:'Original',content:'Initial',category:1,tags:[],folder:''});
  await click('library');await click('detail:'+id);await click('noteForm:'+id);
  await page.fill('[data-fact=content]','Draft');
  await f.action({action:'archive',id,version:1,space:'private:A',value:true});
  await click('catWrite');
  await page.getByText(/空间或内容已变化|Space or content changed/).waitFor();
  assert.equal(ops.find(o=>o.action==='reviseNote').space,'private:A');
  assert.equal(await page.locator('[data-mem=catWrite]:enabled').count(),0);
  assert.equal(ops.filter(o=>o.action==='writeNote').length,0);
});

test('Round4 denied search clears the cached library until permissions are checked again',async t=>{
  const {f,page,click}=await accountScreen(t);
  await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Private Cedar',content:'Hidden in search',category:1,tags:[],folder:''});
  await click('library');
  await page.getByText('Private Cedar',{exact:true}).waitFor();
  await page.evaluate(()=>{
    const api=globalThis.SnowPhoneModelClient,send=api.memoryRequest;
    api.memoryRequest=async(...args)=>{
      if(args[1].operation?.action==='search'){globalThis.denied=true;throw Error('memory_forbidden');}
      return send(...args);
    };
  });
  await page.fill('[data-mem-query]','Cedar');
  await page.waitForFunction(()=>globalThis.denied);
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/Private Cedar|Hidden in search/);
  assert.equal(await page.locator('[data-mem^="detail:"]').count(),0);
});

test('Round4 identical note and quote follow separate origins and revalidate on returning from withdrawn chat',async t=>{
  const {f,page,click}=await accountScreen(t);
  const request=crypto.randomUUID(),id='material-'+request;
  f.add('Expected',{id:'shared'});
  await f.action({action:'save',message:'shared'});
  await f.action({action:'writeNote',request,title:'Independent',content:'Expected',category:1,tags:[],folder:''});
  const quote=(await f.action({action:'view',section:'library'})).items.find(i=>i.id!==id);
  assert.deepEqual(quote.sourceIds,['shared']);
  await click('library');
  const card=page.locator('[data-mem="detail:'+quote.id+'"]');
  await card.waitFor();
  assert.doesNotMatch(await card.innerText(),/手写|Written/);
  await card.click();
  await page.locator('[data-mem^="source:"]').click();
  await page.locator('.source-flash').waitFor();
  f.db.prepare("UPDATE messages SET deleted=1 WHERE id='shared'").run();
  await page.locator('[data-action=back]:visible').first().click();
  await page.locator('.memory-ui').waitFor();
  await page.getByText(/记忆已变化或当前不可用|This memory changed or is unavailable/).waitFor();
  await page.click('.page-heading [data-action=back]');
  await page.locator('[data-mem="detail:'+id+'"]').waitFor();
  assert.equal(await card.count(),0);
  await click('detail:'+id);
  assert.equal(await page.locator('[data-mem^="source:"]').count(),0);
  assert.match(await page.locator('.memory-ui').innerText(),/Expected/);
});



test('Round4 graph opens an authorized document by ID and version even when a note shares its title',async t=>{
  const {f,page,click,ops}=await accountScreen(t);
  const common={title:'Same title',tags:[],folder:'',space:'private:A'};
  await f.action({...common,action:'writeNote',request:crypto.randomUUID(),content:'Different note',category:1});
  await f.action({...common,action:'attachDocument',request:crypto.randomUUID(),content:'Authorized document',authorized:true});
  const graph=await f.action({action:'spaceGraph'});
  const pos=graph.nodes.findIndex(n=>n.kind==='document');
  assert.ok(pos>=0);
  await click('library');await click('spaceGraph');
  await page.locator('[data-node="'+pos+'"]').press('Enter');
  const read=page.locator('.mem-matches [data-mem^="catRead:"]');
  assert.equal(await read.count(),1);
  await read.click();
  await page.locator('.mem-document').waitFor();
  assert.equal(await page.locator('.mem-document').textContent(),'Authorized document');
  assert.deepEqual(ops.at(-1),{action:'readDocument',id:graph.nodes[pos].id,version:graph.nodes[pos].version});
});

test('Round4 browser undo isolates the approved history output from identical independent material',async t=>{
  const {f,page,click,accept}=await accountScreen(t);
  const text='Expected',range={from:'2026-02-01',through:'2026-02-01',startOffset:0,endOffset:0};
  f.add(text,{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
  f.writer.extractor.extract=async([m])=>[{title:'History output',content:text,importance:5,domain:'fact',sources:[m.id]}];
  const roles=['A'];
  const {preview}=await f.action({action:'previewHistory',range,roles});
  const [group]=(await f.action({action:'startHistory',range,roles,preview,confirm:true})).groups;
  assert.deepEqual([group.completed,group.review],[0,1]);
  const job=group.sessions[0].steps[0].job;
  await f.action({action:'approve',job});
  assert.equal((await f.action({action:'view',section:'library'})).items.find(i=>i.title==='History output').fromHistory,true);
  f.add(text,{id:'shared'});
  await f.action({action:'save',message:'shared'});
  await f.action({action:'writeNote',request:crypto.randomUUID(),content:text,title:'Separate note',category:1,tags:[],folder:''});
  await click('dock:catalog');await click('rebuild');
  await page.locator('[data-mem^="catUndo:"]').click();await accept();
  await page.locator('[data-mem^="catUndo:"]').waitFor({state:'detached'});
  await page.click('.page-heading [data-action=back]');await click('dock:library');
  await page.getByText('Separate note',{exact:true}).waitFor();
  assert.equal(await page.locator('[data-mem^="detail:"]').count(),2);
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/History output/);
  await click('filters');await click('mode:3');
  assert.equal(await page.locator('[data-mem^="detail:"]').count(),1);
  assert.match(await page.locator('.memory-ui').innerText(),/History output/);
});

test('Round4 legacy receipts cannot crowd out an eligible turn or show stale references after revocation',async t=>{
  const {f,page,click}=await accountScreen(t);
  const {materialRows,materials}=await import('../dist/memory/catalog.js');
  const message=f.add('Read Cedar');
  await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Cedar',content:'Cedar walk',category:1,folder:'Trail',tags:[]});
  f.service.recordToolRead('A','turn','current',message,materialRows(materials(f.writer,'A')),4);
  const recent=(await f.action({action:'view',section:'organizer'})).logs.find(log=>log.type==='recall');
  assert.equal(recent.toolOnly,true);
  assert.doesNotMatch(f.db.prepare("SELECT injected FROM memory_recall_logs WHERE attempt='current'").get().injected,/Cedar|toolOnly/);
  const insert=f.db.prepare("INSERT INTO memory_recall_logs VALUES('A',?,'turn',?,?,?,1)");
  for(let n=0;n<120;n++)insert.run(crypto.randomUUID(),message,Date.now()+10000+n,JSON.stringify([{id:'prior',text:'OB old receipt'}]));
  await click('dock:organizer');
  const turn=page.locator('[data-mem^="turn:"]');
  await turn.waitFor();
  assert.equal(await turn.count(),1);
  await turn.click();
  await page.locator('.mem-card').filter({hasText:'v1'}).waitFor();
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/OB old receipt/);
  await page.click('.page-heading [data-action=back]');
  await turn.waitFor();
  f.configure({read:false});
  await turn.click();
  await page.waitForFunction(()=>!document.querySelector('[data-mem^="turn:"]'));
  assert.equal(await page.locator('.mem-card').count(),0);
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/OB old receipt|Cedar|v1/);
});

async function openPhone(t,replies,sections,seed=fixture,exposeMessages=false){
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.route(/^https?:/,route=>route.abort());
  await page.route('**/ai/core-client.js',route=>route.fulfill({contentType:'application/javascript',body:`
    globalThis.searches=[];
    globalThis.lookups=[];
    globalThis.views=[];
    globalThis.bindings=[];
    globalThis.viewRoles=[];
    globalThis.pending=[];
    globalThis.SnowPhoneModelClient={
      memoryEnabled:true,
      memorySections:${sections},
      async memoryRequest(path,{operation,role,ref},signal){
        if(path==='bind'){bindings.push(role);return {binding:role};}
        if(operation.action==='search'){
          lookups.push({query:operation.query,signal});
          return new Promise(resolve=>searches.push(resolve));
        }
        views.push(operation);
        viewRoles.push(ref.binding);
        if(replies[0]==='stale'){replies.shift();throw Error('memory_stale');}
        if(replies[0]==='wait'){replies.shift();return new Promise(resolve=>pending.push(resolve));}
        if(replies.length)return replies.shift();
        if(operation.summary)return {online:true,summary:{count:2,anchors:1}};
        if(operation.action==='sendLetter'){globalThis.sent=operation;return {ok:true};}
        if(operation.action==='inbox'&&globalThis.sent)return {letters:[{title:sent.title,content:sent.text,locked:false,lock_owner:true}]};
        if(operation.action==='inbox')return {letters:[{title:'Example',content:'Hello',locked:false,lock_owner:true}]};
        if(operation.action==='network')return {nodes:[],edges:[]};
        return {online:true,logs:[],settings:{retrieve:true},items:[
          {id:'first',title:'Earlier',text:'Old',category:2},
          {id:'second',title:'Later',text:'New',category:2,sourceIds:['duplicate','absent','shared','other']}
        ]};
      }
    };
  `}));
  await page.addInitScript(({seed,replies})=>{
    globalThis.replies=replies;
    const message=(id,text,role='synthetic-char')=>({role,id,text,author:'user'});
    seed.messages=[message('shared','Expected'),message('shared','Different role','another-role'),
      message('duplicate','One'),message('duplicate','Two'),message('other','Unrelated','another-role')];
    seed.messages[0].remembered=true;
    seed.messages.push({...message('recalled','Withdrawn source'),revoked:true});
    globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(seed));
  },{seed,replies});
  const url=new URL('../../小手机.html',import.meta.url);
  if(exposeMessages)await page.route('**/frontend/memory-preview.js',route=>route.fulfill({
    contentType:'application/javascript',body:readFileSync(new URL('../../frontend/memory-preview.js',import.meta.url),'utf8').replace('  const sessions=new Map();',
      'globalThis.getSyntheticMessages=conversation;const sessions=new Map();')
  }));
  await page.goto(url.href);
  await page.click('#dock [data-go=messages]');
  return page;
}

async function openMemory(t,replies=[],sections=false,exposeMessages=false){
  const page=await openPhone(t,replies,sections,fixture,exposeMessages);
  await page.click('[data-role=synthetic-char]');
  await page.click('[data-menu=chatInsights]');
  await page.click('[data-mem=memory]');
  return page;
}

test('saved messages use the local conversation without loading management data',async t=>{
  const page=await openMemory(t);
  await page.click('[data-mem=saved]');
  assert.equal(await page.locator('[data-mem^="source:"] .mem-summary').textContent(),'Expected');
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true}]);
});

for(const change of ['revision','revoked','private','auth','replace','text'])test('Account open evidence expires without a click on '+change,async t=>{
  const {f,page,click}=await accountScreen(t,true);
  f.add('Expected',{id:'shared'});
  await f.action({action:'save',message:'shared'});
  await click('library');
  await page.locator('[data-mem^="detail:"]').first().click();
  await page.locator('[data-mem^="source:"]').waitFor();
  await page.evaluate(change=>{
    const rows=globalThis.getSyntheticMessages();
    const i=rows.findIndex(m=>m.role==='synthetic-char'&&m.id==='shared');
    if(change==='replace')rows[i]={...rows[i]};
    else rows[i][change]=change==='revision'?9:change==='auth'?false:change==='text'?'Changed':true;
  },change);
  await page.locator('[data-mem^="source:"]').waitFor({state:'detached',timeout:1500});
  assert.equal(await page.locator('[data-mem=archive],[data-mem^="noteForm:"]').count(),0);
  assert.doesNotMatch(await page.locator('.memory-ui').innerText(),/Expected/);
});

async function accountScreen(t,expose=false){
  const {memoryFixture}=await import('./memory-15-fixture.mjs');
  const f=memoryFixture(t,{account:true});
  f.configure({organize:true,read:true,retrieve:true,structure:true,write:true,review:false,advancedQueries:true,budget:6000,count:8});
  const page=await openPhone(t,[],true,fixture,expose);
  const ops=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.exposeFunction('accountAction',async op=>{ops.push(op);return f.action(op);});
  await page.evaluate(()=>{
    globalThis.SnowPhoneModelClient.memoryRequest=async(path,{operation})=>path==='bind'?{binding:'A'}:globalThis.accountAction(operation);
  });
  await page.setViewportSize({width:320,height:720});
  const click=key=>page.click('[data-mem="'+key+'"]');
  const accept=()=>page.click('dialog[data-phone-question] [value=accept]');
  await page.click('[data-role=synthetic-char]');
  await page.click('[data-menu=chatInsights]');
  await click('memory');
  await page.locator('.account-glass .tiles').waitFor();
  t.after(()=>assert.deepEqual(errors,[]));
  return {f,page,ops,click,accept};
}

test('Space agent profile review shows both versions and requires confirmation on a narrow phone',async t=>{
  const {f,page,click,accept,ops}=await accountScreen(t);
  const {extractClaim}=await import('./memory-15-fixture.mjs');
  f.configure({organizerAgent:true,review:true});
  await f.action({action:'spaceProfile',space:'private:A',revision:0,automatic:true,locked:false,markdown:'# Original'});
  const next='# Original\n\nTea <b>notes</b> & more';
  f.writer.extractor.extract=async()=>({main:null,new:[],update:[],merge:[],links:[],profile_markdown:next});
  f.add('I enjoy tea.');
  await extractClaim(f);
  await click('library');
  await click('dock:organizer');
  await page.getByText('Proposed full profile',{exact:true}).waitFor();
  await page.locator('[data-mem^="approve:"]').waitFor();
  assert.match(await page.locator('.memory-ui').innerText(),/Tea <b>notes<\/b> & more/);
  await page.locator('[data-mem^="approve:"]').click();
  assert.equal(ops.filter(o=>o.action==='approve').length,0);
  await accept();
  await page.locator('[data-mem^="approve:"]').waitFor({state:'detached'});
  assert.equal(ops.find(o=>o.action==='approve').profileRevision,1);
  await click('dock:catalog');
  await click('profileView');
  assert.equal(await page.locator('[data-fact=markdown]').inputValue(),next);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=globalThis.innerWidth));
});

test('Account panel pages within one session, confirms, reviews and persists a real move',async t=>{
  const {f,page,ops,click,accept}=await accountScreen(t);
  for(const title of ['Elm','Cedar'])await f.action({action:'writeNote',request:crypto.randomUUID(),
    title,content:title+' station',category:4,tags:[],folder:'Travel'});
  const message=f.add('Please search my memories');
  await click('preferences');await click('toolPanel');
  await page.selectOption('[data-account=message]',message);
  await page.selectOption('[data-account=tool]','recall_character_memory');
  await page.fill('[data-param=query]','*');
  await page.fill('[data-param=limit]','1');
  await click('acctRun');
  await page.locator('[data-mem=acctMore]').waitFor();
  const receipt=page.locator('.memory-ui section>pre').last();
  const first=JSON.parse(await receipt.innerText());
  await click('acctMore');
  await page.waitForFunction(ref=>!document.querySelector('.memory-ui section>pre').textContent.includes(ref),first.items[0].entity_ref);
  const second=JSON.parse(await receipt.innerText());
  assert.equal(second.items.length,1);
  assert.equal(second.snapshotId,first.snapshotId);
  assert.notEqual(second.items[0].entity_ref,first.items[0].entity_ref);
  await page.selectOption('[data-account=tool]','move_memory');
  await page.fill('[data-param=entity_ref]',second.items[0].entity_ref);
  await page.fill('[data-param=target_folder_path]','Road/North');
  await click('acctRun');
  assert.equal(ops.filter(o=>o.action==='toolRun').length,2);
  await accept();
  await page.getByText(/待审核，尚未执行|Pending review, not executed/).waitFor();
  assert.deepEqual(ops.at(-1).args,{entity_ref:second.items[0].entity_ref,target_folder_path:'Road/North'});
  const folder=async()=>(await f.action({action:'view',section:'manage'})).items.find(i=>i.title===second.items[0].title).folder;
  assert.equal(await folder(),'Travel');
  await click('toolReviews');
  await page.locator('[data-mem="acctApprove:0"]').waitFor();
  const review=await page.locator('.memory-ui').innerText();
  assert.ok(review.includes('Travel')&&review.includes('Road/North')&&review.includes(second.items[0].title));
  assert.doesNotMatch(review,/move_memory|entity_ref|target_folder_path/);
  await click('acctApprove:0');await accept();
  await page.locator('[data-mem^="acctApprove:"]').waitFor({state:'detached'});
  assert.equal(await folder(),'Road/North');
});

test('Account root moves submit an explicit empty path and separate earlier tool receipts',async t=>{
  const {f,page,ops,click,accept}=await accountScreen(t);
  await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Cedar',content:'Cedar station',category:4,tags:[],folder:'Travel'});
  const message=f.add('Please search my memories');
  await click('preferences');await click('toolPanel');
  await page.selectOption('[data-account=message]',message);
  await page.selectOption('[data-account=tool]','recall_character_memory');
  await page.fill('[data-param=query]','*');await page.fill('[data-param=limit]','1');
  await click('acctRun');await page.locator('[data-mem=acctMore]').waitFor();
  const ref=JSON.parse(await page.locator('.memory-ui section>pre').innerText()).items[0].entity_ref;
  await page.selectOption('[data-account=tool]','move_memory');
  const path=page.locator('[data-param=target_folder_path]');
  assert.equal(await path.evaluate(el=>el.checkValidity()),true,'empty folder path is the root');
  assert.match(await page.locator('.memory-ui').innerText(),/根目录|root folder/);
  assert.equal(await page.locator('[data-tool-receipt]').count(),0);
  assert.match(await page.locator('[data-tool-history]').textContent(),new RegExp(ref));
  await page.fill('[data-param=entity_ref]',ref);
  await click('acctRun');await accept();
  await page.getByText(/待审核，尚未执行|Pending review, not executed/).waitFor();
  assert.deepEqual(ops.at(-1).args,{entity_ref:ref,target_folder_path:''});
  await click('toolReviews');await click('acctApprove:0');await accept();
  await page.locator('[data-mem^="acctApprove:"]').waitFor({state:'detached'});
  assert.equal((await f.action({action:'view',section:'manage'})).items[0].folder,'');
});

test('Account controls rename, retire and restore shared spaces and cancel unfinished sessions without undo',async t=>{
  const {f,page,ops,click,accept}=await accountScreen(t);
  const target=(await f.action({action:'spaceCreate',name:'East'})).spaces.choices[0].id;
  await f.action({action:'spaceCreate',name:'West'});
  const ref=f.service.bind('owner',crypto.randomUUID(),'B',Date.now()+300000,1);
  const peer=op=>f.service.handle('owner',ref,op);
  for(const act of [f.action,peer])await act({action:'spaceBind',target});
  await peer({action:'settings',value:f.writer.permissions('A').value});
  for(const role of ['A','B'])f.add('I like pears '+role,{role,extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
  f.writer.extractor.extract=async()=>[];
  await click('dock:catalog');
  async function expand(){
    await page.locator('[data-rename]').first().waitFor();
    assert.ok(await page.locator('[data-mem="acctRetire:0"]').isDisabled());
  }
  await expand();await page.fill('[data-rename="1"]','North');await click('acctRename:1');
  await page.locator('[data-rename="1"][value=North]').waitFor({state:'attached'});
  await expand();await click('acctRetire:1');await accept();
  await page.locator('[data-mem="acctRestore:0"]').waitFor({state:'attached'});
  await expand();await click('acctRestore:0');await accept();
  await page.locator('[data-rename="1"][value=North]').waitFor({state:'attached'});
  await click('rebuild');
  await page.check('[data-member=B]');
  for(const key of ['from','through'])await page.fill('[data-fact='+key+']','2026-02-01');
  await click('catPreview');await click('catStart');
  await page.locator('[data-mem^="acctCancel:"]').click();await accept();
  await page.getByText(/已取消，已完成结果保留|Cancelled. Completed results kept/).waitFor();
  assert.deepEqual(ops.find(o=>o.action==='startHistory').roles,['A','B']);
  const [g]=(await f.action({action:'historyProgress'})).groups;
  assert.equal(g.cancelled,true);
  assert.equal(g.sessions[1].steps[0].state,'cancelled');
  assert.equal(g.sessions[0].undone,false);
});

test('Account refresh and cancellation remain available during an outstanding history extraction',async t=>{
  const {f,page,click,accept}=await accountScreen(t);
  const hold=Promise.withResolvers();
  t.after(()=>hold.resolve());
  let running=false;
  f.writer.extractor.extract=async()=>{running=true;await hold.promise;return [];};
  f.add('A short story',{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
  await click('dock:catalog');await click('rebuild');
  for(const key of ['from','through'])await page.fill('[data-fact='+key+']','2026-02-01');
  await click('catPreview');await click('catStart');
  try{
    await page.getByText(/处理中|Working…/).waitFor();
    await click('acctProgress');
    await page.locator('[data-mem^="acctCancel:"]').click();await accept();
    await page.getByText(/已取消，已完成结果保留|Cancelled. Completed results kept/).waitFor();
    assert.ok(running);
    const [g]=(await f.action({action:'historyProgress'})).groups;
    assert.equal(g.cancelled,true);
    assert.equal(g.completed,0);
  }finally{hold.resolve();}
});

test('Replacing an import file immediately invalidates the previous preview and pending submit',async t=>{
  const {f,page,click}=await accountScreen(t);
  await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Sea',content:'Open sea',category:1,tags:[],folder:''});
  const file=await f.action({action:'exportMemories'});
  await click('dock:catalog');await click('transfer');await click('fileStrategy:create_new');
  const select=name=>page.locator('[data-memory-import]').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
  await select('first.json');await click('filePreview');
  await page.locator('[data-mem=fileImport]').waitFor();
  await select('next.json');
  assert.equal(await page.locator('[data-transfer-preview],[data-mem=fileImport]').count(),0);
  await click('fileStrategy:update');
  assert.equal(await page.locator('[data-transfer-preview]').count(),0);
});

test('Account import re-previews every strategy, keeps existing content until approval and handles update-only files',async t=>{
  const {f,page,ops,click,accept}=await accountScreen(t);
  await f.action({action:'writeNote',request:crypto.randomUUID(),title:'Sky',content:'Blue sky',category:1,tags:[],folder:''});
  const exported=()=>f.action({action:'exportMemories'});
  const file=await exported();
  file.memories[0].content='Night sky';
  await click('dock:catalog');await click('transfer');
  await page.locator('[data-memory-import]').setInputFiles({name:'sky.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
  await click('filePreview');
  await page.locator('[data-transfer-preview]').waitFor();
  assert.equal(await page.locator('[data-mem=fileImport]').count(),0);
  for(const strategy of ['create_new','update']){
    await click('fileStrategy:'+strategy);
    await page.locator('[data-mem=fileImport]').waitFor();
    assert.equal(ops.at(-1).strategy,strategy);
  }
  await click('fileImport');
  await page.locator('[data-mem^="fileApprove:"]').waitFor();
  assert.deepEqual(ops.filter(o=>o.action==='previewImport').map(o=>o.strategy),['skip','create_new','update']);
  assert.equal(ops.at(-1).strategy,'update');
  assert.equal((await exported()).memories[0].content,'Blue sky');
  const changes=page.locator('[data-transfer-update]');
  assert.equal(await changes.count(),1);
  assert.match(await changes.textContent(),/Blue sky[\s\S]*Night sky/);
  await page.locator('[data-mem^="fileApprove:"]').click();await accept();
  await page.locator('[data-mem^="fileApprove:"]').waitFor({state:'detached'});
  assert.equal((await exported()).memories[0].content,'Night sky');
});

test('Account tools discard a delayed detached session even after a new panel opens',async t=>{
  const {f,page,click}=await accountScreen(t);
  f.add('Search my notes');
  await click('preferences');
  await page.evaluate(()=>{
    const client=globalThis.SnowPhoneModelClient,send=client.memoryRequest;
    client.memoryRequest=async(...args)=>{
      if(args[1].operation?.action!=='toolPanel')return send(...args);
      client.memoryRequest=send;
      return new Promise(resolve=>{globalThis.finishDetached=()=>resolve({messages:[{id:'late',text:'DETACHED'}],tools:[]});});
    };
  });
  await click('toolPanel');
  await page.waitForFunction(()=>!!globalThis.finishDetached);
  await page.click('.page-heading [data-action=back]');
  await click('toolPanel');
  await page.locator('[data-account=message]').waitFor();
  await page.evaluate(()=>globalThis.finishDetached());
  assert.match(await page.locator('[data-account=message]').textContent(),/Search my notes/);
  assert.doesNotMatch(await page.locator('.memory-ui').textContent(),/DETACHED/);
});

test('Account summary needs no anchors and a delayed library cannot expose a disposable drag target',async t=>{
  const header={online:true,replyQueue:true,summary:{count:0},center:{target:'private',documents:0,reviews:0}};
  const page=await openMemory(t,[header,'wait'],true);
  await page.click('[data-mem=library]');
  await page.waitForFunction(()=>globalThis.pending.length===1);
  assert.equal(await page.locator('.memdock').count(),0);
  await page.evaluate(()=>globalThis.pending.shift()({online:true,replyQueue:true,settings:{retrieve:true},
    effective:{read:true},items:[],logs:[]}));
  await page.locator('.memdock .selected').waitFor();
  const rect=await page.locator('.memdock').boundingBox();
  assert.ok(rect&&rect.width>0&&rect.height>0);
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true},{action:'view',section:'library'}]);
});

const home={online:true,summary:{count:1,anchors:0}};

test('Merge review shows both original records and the proposal, and blocks locked targets',async t=>{
  const settings={online:true,replyQueue:true,settings:{organize:true,read:true,count:6},effective:{auto:true,read:true}};
  const organizer={...settings,pending:0,queued:0,items:[
    {id:'a',text:'Old Saturday trip',locked:true},{id:'b',text:'Older train plan'}],
    facts:{records:[{bucket:'a'},{bucket:'b'}]},logs:[{type:'review',job:'merge',review:[
      {content:'Sunday train trip',merge:['a','b']}]}]};
  const page=await openMemory(t,[home,settings,organizer],true);
  await page.click('[data-mem=preferences]');
  await page.click('[data-mem=organizer]');
  await page.getByText('Sunday train trip',{exact:true}).waitFor();
  assert.ok(await page.getByText('Old Saturday trip',{exact:true}).isVisible());
  assert.ok(await page.getByText('Older train plan',{exact:true}).isVisible());
  assert.ok(await page.locator('[data-mem="approve:0"]').isDisabled());
});

test('Organizer submits the chosen user message by revision and never posts preview text',async t=>{
  const settings={online:true,replyQueue:true,settings:{organize:true,read:true,interval:20,idle:10,count:6},effective:{auto:true,read:true}};
  const organizer={...settings,organizerSpace:'private:synthetic-char',logs:[],items:[],pending:2,queued:0,selectable:[
    {id:'a',revision:1,preview:'First'},{id:'b',revision:3,preview:'Second <img>'}]};
  const page=await openMemory(t,[home,settings,organizer,{...organizer,selectable:[]},{...organizer,queued:1,selectable:[]}],true);
  await page.click('[data-mem=preferences]');
  await page.click('[data-mem=organizer]');
  await page.locator('details:has([data-memory-source]) summary').click();
  await page.locator('[data-memory-source="1"]').check();
  await page.click('[data-mem=runSelected]');
  await page.waitForFunction(()=>globalThis.views.some(r=>r.action==='spaceQueue'));
  assert.deepEqual(await page.evaluate(()=>globalThis.views.find(r=>r.action==='spaceQueue')),
    {action:'spaceQueue',space:'private:synthetic-char',selection:[{id:'b',revision:3}]});
  await page.waitForFunction(()=>globalThis.views.length===5);
  assert.ok(await page.locator('[data-mem=spaceCheck]').isDisabled());
});
const library={online:true,items:[{id:'x',title:'Current',text:'Body',category:1,sourceIds:['shared']}],
  settings:{retrieve:true},documents:[],factIds:['x']};

test('Account catalog creates spaces and saves versioned Markdown through the bound role',async t=>{
  const space='private:synthetic-char';
  const own={id:space,name:'',target:'private',active:false};
  const data={...library,profile:[],effective:{read:true,auto:true},spaces:{space,revision:3,choices:[own],target:'private',
    members:[{id:'synthetic-char'}],bindings:[own],schedule:{interval:11,revision:2},
    links:[],markdown:'Old',automatic:false,locked:false}};
  const page=await openMemory(t,[{online:true,summary:{count:1,anchors:0}},library,data,data,data,data],true);
  await page.click('[data-mem=library]');
  await page.click('[data-mem=catalog]');
  assert.equal(await page.locator('[data-fact=privateInterval]').inputValue(),'11');
  assert.equal(await page.locator('[data-fact=binding]').inputValue(),'private');
  assert.equal(await page.locator('[data-mem=catCheck]').count(),1);
  await page.fill('[data-fact=spaceName]','Family');
  await page.click('[data-mem=catSpaceCreate]');
  await page.waitForFunction(()=>globalThis.views.some(o=>o.action==='spaceCreate'));
  assert.deepEqual(await page.evaluate(()=>globalThis.views.at(-1)),{action:'spaceCreate',name:'Family'});
  await page.click('[data-mem=profileView]');
  await page.fill('[data-fact=markdown]','# Tea');
  await page.selectOption('[data-fact=profileLock]','true');
  await page.click('[data-mem=catProfile]');
  await page.waitForFunction(()=>globalThis.views.some(o=>o.action==='spaceProfile'));
  assert.deepEqual(await page.evaluate(()=>globalThis.views.at(-1)),{action:'spaceProfile',space,revision:3,markdown:'# Tea',automatic:false,locked:true});
});

test('memory preferences opened during a slow summary wait for the settings route',async t=>{
  const settings={online:true,settings:{organize:false,read:true,interval:20,idle:10,count:6},effective:{read:true}};
  const page=await openMemory(t,['wait',settings],true);
  await page.waitForFunction(()=>globalThis.pending.length===1);
  await page.click('[data-mem=preferences]');
  await page.evaluate(summary=>globalThis.pending[0](summary),home);
  await page.locator('[data-mem-field=organize],[data-mem=test]').first().waitFor();
  assert.equal(await page.locator('[data-mem-field=organize]').count(),1);
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[
    {action:'view',summary:true},{action:'view',section:'settings'}]);
  await page.click('.page-heading [data-action=back]');
  await page.locator('.mem-stats').waitFor();
});

test('leaving memory while preferences wait cancels the pending navigation',async t=>{
  const page=await openMemory(t,['wait'],true);
  await page.waitForFunction(()=>globalThis.pending.length===1);
  await page.click('[data-mem=preferences]');
  await page.click('.page-heading [data-action=back]');
  await page.evaluate(summary=>globalThis.pending[0](summary),home);
  assert.equal(await page.locator('#thread').count(),1);
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true}]);
});

test('after three role selections early profile preferences use only the final role',async t=>{
  const roles=['Gamma','Beta','Alpha'].map(id=>({id,name:id,permissions:{}}));
  const settings={online:true,settings:{organize:false,read:true,interval:20,idle:10,count:6},effective:{read:true}};
  const page=await openPhone(t,['wait',settings],true,{...fixture,roles});
  for(const {id} of roles){
    await page.click('[data-role="'+id+'"]');
    if(id!=='Alpha')await page.click('.chat-header [data-action=back]');
  }
  await page.click('[data-go=profileFromChat]');
  await page.click('[data-mem=memory]');
  await page.waitForFunction(()=>globalThis.pending.length===1);
  await page.click('[data-mem=preferences]');
  await page.evaluate(summary=>globalThis.pending[0](summary),home);
  const organize=page.locator('[data-mem-field=organize]');
  await organize.check();
  assert.equal(await organize.isChecked(),true);
  assert.deepEqual(await page.evaluate(()=>globalThis.bindings),['Gamma','Beta','Alpha']);
  assert.deepEqual(await page.evaluate(()=>globalThis.viewRoles),['Alpha','Alpha']);
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[
    {action:'view',summary:true},{action:'view',section:'settings'}]);
});

test('Section-aware navigation loads graph titles once, then list, source and timeline only as needed',async t=>{
  const page=await openMemory(t,[home,{nodes:[],edges:[],items:[]},library,
    {...library,facts:{records:[{bucket:'x',details:{},evidence:1,credibility:1}],retired:[],versions:[],edges:[]}}],true);
  await page.click('[data-mem=network]');
  await page.locator('.mem-map').waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views.slice(1)),[{action:'network',includeItems:true}]);
  await page.click('.page-heading [data-action=back]');
  await page.click('[data-mem=library]');
  await page.click('[data-mem="detail:x"]');
  assert.equal(await page.locator('[data-mem^="source:"] .mem-summary').textContent(),'Expected');
  await page.click('[data-mem="facts:x"]');
  await page.locator('[data-mem=saveFacts]').waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views.slice(2)),[
    {action:'view',section:'library'},{action:'view',section:'timeline'}]);
});

test('Returning from a forget action refreshes the network without reusing the old title',async t=>{
  const graph={nodes:[{id:'n',label:'Topic',kind:'tag',freq:1,buckets:['x']}],edges:[],items:[{id:'x',title:'Current'}]};
  const hidden={...library,items:[{...library.items[0],hidden:true}]};
  const page=await openMemory(t,[home,graph,library,hidden,{nodes:[],edges:[],items:[]}],true);
  await page.click('[data-mem=network]');
  await page.locator('.mem-map [data-node]').press('Enter');
  await page.click('[data-mem="detail:x"]');
  await page.locator('[data-mem-field=forget]').check();
  await page.waitForFunction(()=>globalThis.views.some(op=>op.action==='forget'));
  await page.click('.page-heading [data-action=back]');
  await page.locator('.mem-map').waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views.map(op=>op.action)),['view','network','view','forget','network']);
  assert.equal(await page.locator('.mem-map [data-node]').count(),0);
});

test('Leaving an unfinished library request allows immediate reopening and discards its late result',async t=>{
  const page=await openMemory(t,[home,'wait',library],true);
  const back=()=>page.click('.page-heading [data-action=back]');
  await page.click('[data-mem=library]');
  await page.waitForFunction(()=>globalThis.pending.length===1);
  await back();
  await page.locator('[data-mem=library]').waitFor();
  await page.click('[data-mem=library]');
  await page.locator('[data-mem="detail:x"]').waitFor();
  await page.evaluate(()=>globalThis.pending[0]({online:true,items:[],logs:[]}));
  assert.equal(await page.locator('[data-mem="detail:x"]').count(),1);
});

test('Details retain independent memory text and omit withdrawn chat sources',async t=>{
  const item={...library.items[0],sourceIds:['shared','recalled']};
  const page=await openMemory(t,[home,{...library,items:[item]}],true);
  await page.click('[data-mem=library]');
  await page.click('[data-mem="detail:x"]');
  assert.deepEqual(await page.locator('[data-mem^="source:"] .mem-summary').allTextContents(),['Expected']);
  assert.match(await page.locator('.memory-ui').textContent(),/Body/);
});

test('Editing a remote hit invalidates the old query and refreshes results on return',async t=>{
  const updated={...library,items:[{...library.items[0],title:'Changed',text:'Edited'}]};
  const page=await openMemory(t,[home,library,updated],true);
  await page.click('[data-mem=library]');
  await page.locator('[data-mem-query]').fill('remote');
  await page.waitForFunction(()=>globalThis.searches.length===1);
  await page.evaluate(()=>globalThis.searches[0]({items:[{id:'x'}]}));
  await page.click('[data-mem="detail:x"]');
  await page.click('[data-mem=editor]');
  await page.locator('[data-mem-field=title]').fill('Changed');
  await page.locator('[data-mem-field=text]').fill('Edited');
  await page.click('[data-mem=apply]');
  await page.locator('.mem-card').getByText('Edited',{exact:true}).waitFor();
  await page.click('.page-heading [data-action=back]');
  assert.equal(await page.locator('[data-mem="detail:x"]').count(),0);
  await page.waitForFunction(()=>globalThis.searches.length===2);
  await page.evaluate(()=>globalThis.searches[1]({items:[]}));
  assert.equal(await page.locator('[data-mem-results] .mem-card').count(),0);
  await page.locator('[data-mem-query]').fill('');
  assert.equal(await page.locator('[data-mem="detail:x"] strong').textContent(),'Changed');
});

const legacy=(version,text,localOnly=false)=>({...library,items:[
  {id:'x',title:'Island',text,date:'2026-01-01',category:2,origin:'legacy',legacyRevision:version.repeat(64),
    localOnly,readable:!localOnly,...(localOnly&&{canReauthorize:true,unavailableReason:'permission'})},
  {id:'y',title:'Outside scope',text:'Private',category:2,origin:'legacy',localOnly:true,readable:false}
]});

test('Legacy edits keep using the revision returned by the last save',async t=>{
  const page=await openMemory(t,[home,legacy('a','One'),legacy('b','Two'),legacy('c','Three')],true);
  await page.click('[data-mem=library]');
  await page.click('[data-mem="detail:x"]');
  for(const [version,text] of [['a','Two'],['b','Three']]){
    await page.click('[data-mem=editor]');
    await page.locator('[data-mem-field=text]').fill(text);
    await page.click('[data-mem=apply]');
    await page.locator('.mem-card').getByText(text,{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>globalThis.views.at(-1)),{
      action:'edit',legacyRevision:version.repeat(64),item:{id:'x',title:'Island',text,date:'2026-01-01',category:2}
    });
    assert.match(await page.locator('.memory-ui .mem-row small').first().textContent(),/^(是|Yes)$/);
    assert.equal(await page.locator('[data-mem=reauthorize]').count(),0);
  }
});

test('Legacy reauthorization requires confirmation of one saved revision and excludes unreviewed entries',async t=>{
  const page=await openMemory(t,[home,legacy('a','Old',true),legacy('b','Updated',true),legacy('c','Updated')],true);
  await page.click('[data-mem=library]');
  const marker=/可重新授权|Can restore access/;
  assert.match(await page.locator('[data-mem="detail:x"]').textContent(),marker);
  assert.doesNotMatch(await page.locator('[data-mem="detail:y"]').textContent(),marker);
  await page.click('[data-mem="detail:x"]');
  const grant=page.locator('[data-mem=reauthorize]');
  assert.equal(await grant.count(),1);
  await page.click('[data-mem=editor]');
  await page.locator('[data-mem-field=text]').fill('Updated');
  await page.click('[data-mem=apply]');
  await page.locator('.mem-card').getByText('Updated',{exact:true}).waitFor();
  assert.match(await page.locator('.memory-ui .mem-row small').first().textContent(),/^(否|No)$/);
  await grant.click();
  const dialog=page.locator('dialog[data-phone-question=confirm][open]');
  assert.match(await dialog.textContent(),/Island/);
  await dialog.locator('[value=cancel]').click();
  assert.deepEqual(await page.evaluate(()=>globalThis.views.map(op=>op.action)),['view','view','edit']);
  await grant.click();
  await dialog.locator('[value=accept]').click();
  await grant.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>globalThis.views.at(-1)),{action:'reauthorize',id:'x',legacyRevision:'b'.repeat(64)});
  assert.match(await page.locator('.memory-ui .mem-row small').first().textContent(),/^(是|Yes)$/);
  await page.click('.page-heading [data-action=back]');
  assert.doesNotMatch(await page.locator('[data-mem="detail:x"]').textContent(),marker);
  await page.click('[data-mem="detail:y"]');
  assert.equal(await grant.count(),0);
  assert.equal(await page.locator('[data-mem=editor]').count(),0);
});

test('Legacy archive restoration and unforgetting stay separate from reauthorization',async t=>{
  const hidden=(version,archived)=>{
    const data=legacy(version,'Private island',true);
    Object.assign(data.items[0],{hidden:true,archived,canReauthorize:false,unavailableReason:'hidden'});
    return data;
  };
  const page=await openMemory(t,[home,hidden('a',true),hidden('b',false),legacy('c','Private island',true)],true);
  await page.click('[data-mem=library]');
  await page.click('[data-mem=filters]');
  await page.click('[data-mem="mode:3"]');
  await page.click('[data-mem="detail:x"]');
  const grant=page.locator('[data-mem=reauthorize]');
  const restore=page.locator('[data-mem=restoreLegacy]');
  const unforget=page.locator('[data-mem=unforgetLegacy]');
  assert.equal(await grant.count(),0);
  assert.equal(await unforget.count(),0);
  assert.equal(await restore.count(),1);
  await restore.click();
  await unforget.waitFor();
  assert.equal(await grant.count(),0);
  assert.equal(await restore.count(),0);
  await unforget.click();
  await grant.waitFor();
  assert.match(await page.locator('.memory-ui .mem-row small').first().textContent(),/^(否|No)$/);
  assert.deepEqual(await page.evaluate(()=>globalThis.views.slice(2)),[
    {action:'archive',id:'x',value:false,legacyRevision:'a'.repeat(64)},
    {action:'forget',id:'x',value:false,legacyRevision:'b'.repeat(64)}]);
});

test('Legacy reauthorization refreshes a stale preview without approving a replacement',async t=>{
  const page=await openMemory(t,[home,legacy('a','Old',true),'stale',legacy('b','Replacement',true)],true);
  await page.click('[data-mem=library]');
  await page.click('[data-mem="detail:x"]');
  const grant=page.locator('[data-mem=reauthorize]');
  assert.equal(await grant.count(),1);
  await grant.click();
  await page.click('dialog[data-phone-question=confirm][open] [value=accept]');
  await page.locator('.mem-card').getByText('Replacement',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views.slice(2)),[
    {action:'reauthorize',id:'x',legacyRevision:'a'.repeat(64)},{action:'view'}]);
  assert.equal(await grant.count(),1);
  assert.match(await page.locator('.memory-ui .mem-row small').first().textContent(),/^(否|No)$/);
});

test('A failed section can be reopened from home without loading unrelated views',async t=>{
  const page=await openMemory(t,[home,{},home,library],true);
  await page.click('[data-mem=library]');
  await page.locator('[data-mem=test]').waitFor();
  await page.click('.page-heading [data-action=back]');
  await page.locator('[data-mem=library],[data-mem=test]').first().waitFor();
  assert.equal(await page.locator('[data-mem=library]').count(),1);
  await page.click('[data-mem=library]');
  await page.locator('[data-mem="detail:x"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views.map(op=>op.section??op.summary)),[true,'library',true,'library']);
});

test('Pagination appends the next twenty cards, preserves earlier nodes and resets on an empty query result',async t=>{
  const items=Array.from({length:65},(_,id)=>({id:String(id),title:'Row '+id,text:'Text',category:1}));
  const page=await openMemory(t,[home,{...library,items,logs:[]}],true);
  await page.click('[data-mem=library]');
  const cards=page.locator('[data-mem-results] .mem-card');
  await cards.first().waitFor();
  const first=await cards.first().elementHandle();
  await page.click('[data-mem=more]');
  assert.equal(await cards.count(),40);
  assert.ok(await first.evaluate(el=>el.isConnected));
  await page.locator('[data-mem-query]').fill('unmatched');
  assert.equal(await cards.count(),0);
  await page.locator('[data-mem-query]').fill('');
  assert.equal(await cards.count(),20);
});

test('mailbox navigation needs only the inbox while the concept map still loads the full view',async t=>{
  const page=await openMemory(t);
  const back=()=>page.click('.page-heading [data-action=back]');
  await page.click('[data-mem=letters]');
  await page.click('[data-mem="letterDetail:0"]');
  assert.equal(await page.locator('.mem-letter').textContent(),'Hello');
  await back();
  await page.click('[data-mem=composeLetter]');
  await page.locator('[data-mem=sendLetter]').waitFor();
  await back();
  await back();
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true},{action:'inbox'}]);
  await page.click('[data-mem=network]');
  await page.locator('.mem-map').waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views.slice(2).map(op=>op.action).sort()),['network','view']);
});

test('incomplete counts use the existing error screen without requesting a second view',async t=>{
  const page=await openMemory(t,[{online:true,summary:{count:2}}]);
  await page.locator('[data-mem=test],.mem-stats').first().waitFor();
  assert.equal(await page.locator('[data-mem=test]').count(),1);
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true}]);
});

test('an unexpected summary on a full view cannot start a request loop',async t=>{
  const summary={online:true,summary:{count:2,anchors:1}};
  const page=await openMemory(t,[summary,summary]);
  await page.click('[data-mem=library]');
  await page.locator('[data-mem=test],[data-mem-query]').first().waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true},{action:'view'}]);
  assert.equal(await page.locator('[data-mem=test]').count(),1);
});

async function searchPage(t,data=library){
  const page=await openMemory(t,[home,data],true);
  await page.click('[data-mem=library]');
  await page.locator('[data-mem-query]').waitFor();
  const now=Date.now();
  await page.clock.install({time:new Date(now-1000)});
  await page.clock.pauseAt(new Date(now));
  return page;
}

test('memory search cancels the previous lookup when composition starts and sends only committed text',async t=>{
  const page=await searchPage(t);
  const input=page.locator('[data-mem-query]');
  await input.fill('old');
  await page.clock.runFor(250);
  await input.dispatchEvent('compositionstart');
  assert.equal(await page.evaluate(()=>globalThis.lookups[0].signal.aborted),true);
  await page.evaluate(()=>globalThis.searches[0]({items:[{id:'x'}]}));
  assert.equal(await page.locator('[data-mem="detail:x"]').count(),0);
  await input.evaluate(el=>{
    el.value='ni';
    el.dispatchEvent(new globalThis.InputEvent('input',{bubbles:true,isComposing:true}));
  });
  await page.clock.runFor(300);
  assert.equal(await page.evaluate(()=>globalThis.searches.length),1);
  await input.evaluate(el=>{
    el.value='你好';
    el.dispatchEvent(new globalThis.InputEvent('input',{bubbles:true,isComposing:true}));
    el.dispatchEvent(new globalThis.CompositionEvent('compositionend',{bubbles:true,data:el.value}));
  });
  await page.clock.runFor(250);
  assert.deepEqual(await page.evaluate(()=>globalThis.lookups.map(row=>row.query)),['old','你好']);
});

test('memory search merges quick edits, starts within 150 ms and ignores a late result after leaving',async t=>{
  const page=await searchPage(t);
  const input=page.locator('[data-mem-query]');
  for(const value of ['a','ab','abc']){
    await input.fill(value);
    await page.clock.runFor(50);
    assert.equal(await page.evaluate(()=>globalThis.searches.length),0);
  }
  await page.clock.runFor(100);
  assert.deepEqual(await page.evaluate(()=>globalThis.lookups.map(row=>row.query)),['abc']);
  await page.click('.page-heading [data-action=back]');
  assert.equal(await page.evaluate(()=>globalThis.lookups[0].signal.aborted),true);
  await page.evaluate(()=>globalThis.searches[0]({items:[{id:'x'}]}));
  await page.locator('.mem-stats').waitFor();
  assert.equal(await page.locator('[data-mem="detail:x"]').count(),0);
});

test('disabled memory retrieval keeps local matches without sending search text',async t=>{
  const page=await searchPage(t,{...library,settings:{retrieve:false}});
  await page.locator('[data-mem-query]').fill('Curr');
  await page.clock.runFor(300);
  assert.equal(await page.locator('[data-mem="detail:x"]').count(),1);
  assert.equal(await page.evaluate(()=>globalThis.searches.length),0);
});

test('memory search keeps the latest repeated query and shows only unambiguous role sources',async t=>{
  const page=await openMemory(t);
  await page.locator('.mem-stats').waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true}]);
  assert.deepEqual((await page.locator('.mem-stats b').allTextContents()).slice(0,2),['2','1']);
  await page.click('[data-mem=library]');
  const search=page.locator('[data-mem-query]');
  await search.waitFor();
  assert.deepEqual(await page.evaluate(()=>globalThis.views),[{action:'view',summary:true},{action:'view'}]);
  await search.fill('needle');
  await page.waitForFunction(()=>globalThis.searches.length===1);
  await search.fill('different');
  await search.fill('needle');
  await page.waitForFunction(()=>globalThis.searches.length===2);
  await page.evaluate(()=>globalThis.searches[1]({items:[{id:'second'}]}));
  const result=page.locator('[data-mem="detail:second"]');
  await result.waitFor();
  await page.evaluate(()=>globalThis.searches[0]({items:[{id:'first'}]}));
  assert.equal(await result.count(),1,'An older search for the same query must not replace the later result');
  await result.click();
  assert.deepEqual(await page.locator('[data-mem^="source:"] .mem-summary').allTextContents(),['Expected']);
});

test('details retain a shifted source and reject a replaced or edited message with the same ID',async t=>{
  const page=await openMemory(t,[],false,true);
  await page.click('[data-mem=library]');
  const detail=page.locator('[data-mem="detail:second"]');
  await detail.waitFor();
  await page.evaluate(()=>globalThis.getSyntheticMessages().unshift({id:'inserted',role:'synthetic-char',author:'user',text:'earlier'}));
  await detail.click();
  const originals=page.locator('[data-mem^="source:"] .mem-summary');
  assert.deepEqual(await originals.allTextContents(),['Expected']);
  for(const replace of [false,true]){
    await page.click('.page-heading [data-action=back]');
    await page.evaluate(replace=>{
      const rows=globalThis.getSyntheticMessages();
      if(replace)rows[1]={...rows[1],text:'Expected'};
      else rows[1].text='corrected';
    },replace);
    await detail.click();
    assert.deepEqual(await originals.allTextContents(),[]);
  }
});

test('Standalone mailbox persists a sent letter through its own transport',async t=>{
  const page=await openMemory(t);
  const click=key=>page.click('[data-mem="'+key+'"]');
  await click('letters');
  await click('composeLetter');
  for(const [key,text] of Object.entries({writer:'Owner',title:'Inbox test',text:'Private text'}))
    await page.fill('[data-ob='+key+']',text);
  await click('sendLetter');
  await page.locator('[data-mem="letterDetail:0"]').click();
  assert.equal(await page.locator('.mem-letter').innerText(),'Private text');
});

test('Account glass navigation rejects obsolete commands and persists scoped changes',async t=>{
  const {memoryFixture}=await import('./memory-15-fixture.mjs');
  const {randomUUID}=await import('node:crypto');
  const f=memoryFixture(t,{account:true});
  f.configure({organize:true,read:true,retrieve:true,structure:true,write:true});
  const request=randomUUID(),id='material-'+request;
  await f.action({action:'writeNote',request,title:'Aspen',content:'Aspen trail',category:1,tags:[],folder:''});
  const page=await openPhone(t,[],true);
  const actions=[];
  await page.exposeFunction('accountAction',async op=>{
    actions.push(op);
    return f.action(op);
  });
  await page.evaluate(()=>{
    globalThis.SnowPhoneModelClient.memoryRequest=async(path,{operation})=>path==='bind'?{binding:'A'}:globalThis.accountAction(operation);
  });
  const click=key=>page.click('[data-mem="'+key+'"]');
  await page.click('[data-role=synthetic-char]');
  await page.click('[data-menu=chatInsights]');
  await click('memory');
  await page.locator('.memdock').waitFor();
  assert.equal(await page.locator('[data-mem=breath]').count(),0);
  const back=()=>page.click('.page-heading [data-action=back]');
  for(const key of ['vector','indexer']){
    await click(key);
    await page.locator('[data-panel='+key+']').waitFor();
    await back();
  }
  for(const action of ['letters','inbox','breath','network','run','reauthorize','backup','archiveRole']){
    assert.equal(await page.locator('[data-mem="'+action+'"]').count(),0);
    await assert.rejects(f.action({action}),e=>e.status===403);
  }
  await click('preferences');
  await click('phase');
  await page.locator('[data-mem-field=dialogueReview]').waitFor();
  await back();
  await back();
  await click('dock:library');
  await click('detail:'+id);
  for(const key of ['pin','anchor','forget']){
    assert.equal(await page.locator('[data-mem-field='+key+']').count(),0);
    await assert.rejects(f.action({action:key,id,value:true,space:'private:A',version:1}),e=>e.status===403);
  }
  const row=(await f.action({action:'view',section:'library'})).items[0];
  assert.ok(!row.pin&&!row.anchor&&!row.hidden&&!row.canFlag);
  await click('archive');
  await click('filters');
  await click('mode:3');
  await click('detail:'+id);
  await click('archive');
  await click('mode:0');
  await page.locator('[data-mem="detail:'+id+'"]').waitFor();
  f.writer.extractor.extract=async([m])=>{
    const entity=title=>({title,content:title+' trail',domain:'fact',importance:7,folder:'Trips',tags:[],sources:[m.id]});
    return {main:null,new:[entity('Birch'),entity('Pine')],update:[],merge:[],
      links:[{source:'new1',target:'new2',description:'Forest path',type:'related',weight:0.65,sources:[m.id]}]};
  };
  f.configure({review:true});
  const selection=Array.from({length:5},(_,i)=>({id:f.add('Birch and Pine trail '+i),revision:1}));
  await f.action({action:'spaceQueue',space:'private:A',selection});
  await f.action({action:'spaceCheck',space:'private:A'});
  await click('dock:organizer');
  await page.locator('[data-mem^="approve:"]').waitFor();
  assert.match(await page.locator('.memory-ui').innerText(),/Forest path/);
  await page.locator('[data-mem^="approve:"]').click();
  await page.locator('[data-mem^="approve:"]').waitFor({state:'detached'});
  assert.equal(actions.filter(o=>o.action==='approve').length,1);
  assert.equal((await f.action({action:'spaceGraph'})).edges.length,1);
  await page.locator('[data-mem=spaceCheck]').waitFor();
  await click('dock:catalog');
  for(const key of ['profileView','documents','rebuild','transfer']){
    await click(key);
    if(key==='profileView'){
      await page.fill('[data-fact=markdown]','Only this synthetic account');
      await click('catProfile');
      await page.locator('[data-fact=markdown]').waitFor();
      assert.equal((await f.action({action:'view',section:'manage'})).spaces.markdown,'Only this synthetic account');
    }else if(key==='documents'){
      await click('docForm');
      await page.fill('[data-fact=title]','Map');
      await page.fill('[data-fact=content]','Trail head\n\nEnd point');
      await click('catAttach');
      await page.locator('[data-mem^="catRead:"]').click();
      await page.locator('.mem-document').waitFor();
      await back();
      await page.locator('[data-mem^="catGrant:"]').click();
      await page.getByText(/授权已撤销|Access revoked/).first().waitFor();
    }else if(key==='rebuild'){
      f.add('I like pears',{extra:{author:'user',createdAt:Date.parse('2026-02-01T08:00:00Z')}});
      f.writer.extractor.extract=async([m])=>[{title:'Pears',domain:'preference',importance:6,content:m.text,sources:[m.id]}];
      for(const key of ['from','through'])await page.fill('[data-fact='+key+']','2026-02-01');
      await click('catPreview');
      await page.getByText(/预计模型调用|Estimated calls/).waitFor();
      assert.ok(actions.some(o=>o.action==='previewHistory'));
      await click('catStart');
      await click('organizer');
      await page.locator('[data-mem^="approve:"]').click();
      await page.locator('[data-mem^="approve:"]').waitFor({state:'detached'});
      await back();
      await page.locator('[data-mem^="catUndo:"]').click();
      await page.click('dialog[data-phone-question] [value=accept]');
      await page.locator('[data-mem^="catUndo:"]').waitFor({state:'detached'});
      assert.ok((await f.action({action:'view',section:'manage'})).rebuilds[0].undone);
    }else{
      const now=Date.now();
      const file={version:'1.0',exportDate:now,memories:[{title:'External tree',content:'Hemlock',contentType:'text',
        uuid:randomUUID(),source:'Synthetic',credibility:0.85,importance:0.7,folderPath:null,tagNames:[],createdAt:now,updatedAt:now}],links:[]};
      await page.locator('[data-memory-import]').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
      await click('filePreview');
      await click('fileImport');
      await page.locator('[data-mem^="fileApprove:"]').click();
      await page.click('dialog[data-phone-question] [value=accept]');
      await page.locator('[data-mem^="fileApprove:"]').waitFor({state:'detached'});
      assert.ok((await f.action({action:'exportMemories'})).memories.some(m=>m.uuid===file.memories[0].uuid));
    }
    await back();
  }
  await click('ranking');
  await page.fill('[data-mem-preview]','Aspen');
  await click('rankPreview');
  await page.locator('[data-space-debug]').waitFor();
  assert.match(await page.locator('.memory-ui').innerText(),/Aspen/);
  await page.locator('[data-mem-field=toolThreshold]').check();
  await click('rankPreview');
  await page.locator('[data-space-debug]').waitFor();
  assert.equal(actions.at(-1).threshold,0);
  await back();
  await click('dock:library');
  await page.locator('[data-mem^="detail:"]').filter({hasText:'Birch'}).click();
  await page.locator('[data-mem^="facts:"]').click();
  await page.locator('[data-mem=saveFacts]').waitFor();
  await back();
  await back();
  await click('spaceGraph');
  await page.locator('.mem-map [data-node]').first().waitFor();
  assert.ok(actions.some(o=>o.section==='organizer'));
  assert.ok(actions.some(o=>o.section==='manage'));
});

test('Turning on account organization preserves independent approval and write choices',async t=>{
  const settings={online:true,replyQueue:true,settings:{organize:false,read:true,write:false,review:true,count:5,budget:4000},effective:{read:true}};
  const page=await openMemory(t,[{...home,replyQueue:true},settings,{...settings,items:[],logs:[]}],true);
  await page.click('[data-mem=preferences]');
  await page.locator('[data-mem-field=organize]').check();
  await page.click('[data-mem=apply]');
  await page.waitForFunction(()=>globalThis.views.some(o=>o.action==='settings'));
  const op=await page.evaluate(()=>globalThis.views.find(o=>o.action==='settings'));
  assert.deepEqual(op.value,{...settings.settings,organize:true});
});

test('Account bubble saves the exact source and batch restoration preserves flags',async t=>{
  const {memoryFixture}=await import('./memory-15-fixture.mjs');
  const {randomUUID}=await import('node:crypto');
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,structure:true,organize:true,write:true});
  f.add('Expected',{id:'shared'});
  const request=randomUUID(),id='material-'+request;
  await f.action({action:'writeNote',request,title:'Cypress',content:'Cypress tree',category:1,folder:'',tags:[]});
  await assert.rejects(f.action({action:'forget',id,value:true,space:'private:A',version:1}),e=>e.status===403);
  const hidden=randomUUID();
  await f.action({action:'writeNote',request:hidden,title:'Hidden',content:'Hidden tree',category:1,folder:'',tags:[]});
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.hidden',json('true')) WHERE id=?").run('material-'+hidden);
  const page=await openPhone(t,[],true);
  const ops=[];
  await page.exposeFunction('accountAction',op=>{ops.push(op);return f.action(op)});
  await page.evaluate(()=>{
    globalThis.SnowPhoneModelClient.memoryRequest=async(path,{operation})=>path==='bind'?{binding:'A'}:globalThis.accountAction(operation);
  });
  await page.click('[data-role=synthetic-char]');
  await page.locator('[data-bubble]').filter({hasText:'Expected'}).first().click();
  await page.click('[data-message=longTerm]');
  await page.click('dialog[data-phone-question] [value=accept]');
  await page.locator('.message-dialog .message-status').filter({hasText:/已保存|Saved/}).waitFor();
  assert.deepEqual(ops.find(o=>o.action==='save'),{action:'save',message:'shared'});
  await page.click('[data-message=close]');
  await page.click('[data-menu=chatInsights]');
  const click=key=>page.click('[data-mem="'+key+'"]');
  await click('memory');
  await click('dock:catalog');
  const boxes=page.locator('[data-select-entry]');
  for(const restore of [false,true]){
    await boxes.first().waitFor();
    assert.equal(await boxes.count(),2);
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await click('catArchive');
    if(!restore)await page.click('dialog[data-phone-question] [value=accept]');
    await boxes.first().waitFor({state:'detached'});
    await click('catSwitch');
  }
  const entries=(await f.action({action:'view',section:'library'})).items;
  assert.equal(entries.length,2);
  assert.ok(entries.every(m=>!m.archived));
  assert.ok(!entries.some(m=>m.id==='material-'+hidden));
  assert.equal(f.db.prepare("SELECT json_extract(value,'$.hidden') AS hidden FROM memory_entities WHERE id=?").get('material-'+hidden).hidden,1);
  assert.ok(entries.some(m=>m.text==='Expected'));
});
