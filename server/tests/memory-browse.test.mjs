import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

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

const home={online:true,summary:{count:1,anchors:0}};
const library={online:true,items:[{id:'x',title:'Current',text:'Body',category:1,sourceIds:['shared']}],
  settings:{retrieve:true},documents:[],factIds:['x']};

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
