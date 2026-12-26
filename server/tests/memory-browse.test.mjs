import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright';
import fixture from '../../tests/fixtures/legacy-save.json' with {type:'json'};

test('memory search keeps the latest repeated query and shows only unambiguous role sources',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.route(/^https?:/,route=>route.abort());
  await page.route('**/ai/core-client.js',route=>route.fulfill({contentType:'application/javascript',body:`
    globalThis.searches=[];
    globalThis.views=[];
    globalThis.SnowPhoneModelClient={
      memoryEnabled:true,
      async memoryRequest(path,{operation}){
        if(path==='bind')return {binding:'synthetic'};
        if(operation.action==='search')return new Promise(resolve=>searches.push(resolve));
        views.push(operation);
        if(operation.summary)return {online:true,summary:{count:2,anchors:1}};
        return {online:true,logs:[],settings:{retrieve:true},items:[
          {id:'first',title:'Earlier',text:'Old',category:2},
          {id:'second',title:'Later',text:'New',category:2,sourceIds:['duplicate','absent','shared','other']}
        ]};
      }
    };
  `}));
  await page.addInitScript(seed=>{
    const message=(id,text,role='synthetic-char')=>({role,id,text,author:'user'});
    seed.messages=[message('shared','Expected'),message('shared','Different role','another-role'),
      message('duplicate','One'),message('duplicate','Two'),message('other','Unrelated','another-role')];
    globalThis.localStorage.setItem('xiaoshouji-demo-v1',JSON.stringify(seed));
  },fixture);
  await page.goto(new URL('../../小手机.html',import.meta.url).href);
  await page.click('#dock [data-go=messages]');
  await page.click('[data-role=synthetic-char]');
  await page.click('[data-menu=chatInsights]');
  await page.click('[data-mem=memory]');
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
