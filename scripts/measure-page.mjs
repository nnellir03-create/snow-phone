// Run node scripts/measure-page.mjs [runs] [--base] from the repository root.
// --base loads the original client from the local snowphone/00-base Git tag.
// The local provider returns synthetic memory data, so these are not OB or device timings.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {isDeepStrictEqual} from 'node:util';
import {chromium} from 'playwright';
import fixture from '../tests/fixtures/legacy-save.json' with {type:'json'};

const runs=Number(process.argv[2]??1);
assert.ok(Number.isSafeInteger(runs)&&runs>0,'Expected a positive run count');
const base=process.argv[3]==='--base';
function read(name){
  if(!base)return readFileSync(new URL('../'+name,import.meta.url),'utf8');
  return execFileSync('git',['show','snowphone/00-base:'+name],{encoding:'utf8',maxBuffer:4*1024*1024});
}
const assets=new Map([['/',read('小手机.html')]]);
for(const [,name] of assets.get('/').matchAll(/(?:src|href)="((?:frontend|storage|ai)\/[a-z0-9-]+\.(?:css|js))"/g)){
  assets.set('/'+name,read(name));
}
assets.set('/ai/core-client.js',assets.get('/ai/core-client.js')+'\nSnowPhoneModelClient.memoryEnabled=true;');
assets.set('/seed','<!doctype html><script src="/storage/legacy-store.js"></script>');

function scenario(messages,memories){
  const seed=structuredClone(fixture);
  const role=seed.roles[0].id;
  seed.settings.systemLanguage='zh-CN';
  seed.messages=Array.from({length:messages},(_,i)=>({
    id:'m'+i,role,author:'user',text:'Synthetic message '+i,createdAt:1700000000000+i
  }));
  const items=Array.from({length:memories},(_,i)=>({
    id:'item'+i,title:'Sample '+i,text:'Synthetic memory '+i,date:'2024-05-01',category:2,sourceIds:['m'+i]
  }));
  return {seed,items};
}

// Use a loopback origin instead of Playwright routing, which disables the HTTP cache.
function localHost(items){
  const view=JSON.stringify({online:true,settings:{read:true},effective:{read:true},logs:[],items});
  return createServer(async(req,res)=>{
    const path=req.url.split('?')[0];
    res.setHeader('Content-Security-Policy',"default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'");
    if(assets.has(path)){
      let type='text/html';
      if(path.endsWith('.css'))type='text/css';
      if(path.endsWith('.js'))type='text/javascript';
      return res.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(assets.get(path));
    }
    res.setHeader('Content-Type','application/json');
    if(path==='/api/v1/b2/session')return res.end(JSON.stringify({csrf:'synthetic'}));
    if(path==='/api/v1/business/memory/bind')return res.end(JSON.stringify({binding:'synthetic'}));
    if(path==='/api/v1/business/memory/action'){
      let body='';
      for await(const chunk of req)body+=chunk;
      if(JSON.parse(body).operation.summary)return res.end(JSON.stringify({online:true,summary:{count:items.length,anchors:0}}));
      return res.end(view);
    }
    res.writeHead(404).end('{}');
  });
}

function observeMutations(){
  const attempts=globalThis.storageAttempts={};
  function observe(type,methods){
    for(const name of methods){
      const original=type.prototype[name];
      type.prototype[name]=function(...args){
        if(this!==globalThis.sessionStorage){
          const op=type.name+'.'+name;
          attempts[op]=(attempts[op]||0)+1;
        }
        return original.apply(this,args);
      };
    }
  }
  observe(globalThis.Storage,['setItem','removeItem','clear']);
  observe(globalThis.IDBFactory,['deleteDatabase']);
  observe(globalThis.IDBObjectStore,['add','put','delete','clear']);
}

async function memoryTime(page,count){
  await page.locator('[data-menu=chatInsights]').click();
  // Let the browser clock start on the click itself, after Playwright's actionability wait.
  await page.evaluate(()=>globalThis.document.addEventListener('click',()=>performance.mark('open-memory'),
    {capture:true,once:true}));
  await page.locator('[data-mem=memory]').click();
  await page.waitForFunction(expected=>{
    const stat=globalThis.document.querySelector('.mem-stats b');
    return stat?.textContent===String(expected)&&stat.offsetWidth>0;
  },count);
  const elapsed=await page.evaluate(()=>performance.measure('memory-ready','open-memory').duration);
  await page.locator('.page-heading [data-action=back]').click();
  return Math.round(elapsed);
}

async function measure(browser,origin,seed,count){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
  try{
    const errors=[];
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.name));
    page.setDefaultTimeout(10000);
    await page.goto(origin+'/seed');
    await page.evaluate(async data=>{
      const store=globalThis.SnowPhoneLegacyStore.createStore();
      store.writeState(data);
      globalThis.localStorage.setItem('synthetic-sentinel','keep');
      await store.books('readwrite',books=>books.put({id:'synthetic-book',text:'keep'}));
    },seed);
    await page.addInitScript(observeMutations);
    async function snapshot(){
      const state=await context.storageState({indexedDB:true});
      const data=state.origins.find(o=>o.origin===origin);
      assert.ok(data.localStorage.some(row=>row.name==='synthetic-sentinel'&&row.value==='keep'));
      assert.ok(data.indexedDB.some(db=>db.name==='snow-phone-books'&&db.stores.some(store=>store.records.length>0)));
      return data;
    }
    const results=[];
    for(const phase of ['first','reload']){
      const before=await snapshot();
      if(phase==='first')await page.goto(origin);
      else await page.reload();
      await page.locator('#dock [data-go=messages]').click();
      const role=page.locator('[data-role=synthetic-char]');
      await role.waitFor();
      const startupMs=Math.round(await page.evaluate(()=>performance.now()));
      const after=await snapshot();
      const attempts=await page.evaluate(()=>globalThis.storageAttempts);
      assert.ok(isDeepStrictEqual(before.indexedDB,after.indexedDB),'Synthetic book database changed');
      assert.ok(isDeepStrictEqual(before.localStorage,after.localStorage),'Synthetic browser data changed');
      await role.click();
      const firstMemoryMs=await memoryTime(page,count);
      const repeatMemoryMs=await memoryTime(page,count);
      results.push({phase,startupMs,firstMemoryMs,repeatMemoryMs,attempts,localStorageUnchanged:true});
    }
    assert.deepEqual(errors,[]);
    return results;
  }finally{
    await context.close();
  }
}

const browser=await chromium.launch();
try{
  for(const [messages,memories] of [[20,4],[5085,500]]){
    const {seed,items}=scenario(messages,memories);
    const server=localHost(items);
    try{
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
      const origin='http://127.0.0.1:'+server.address().port;
      for(let run=1;run<=runs;run++){
        const results=await measure(browser,origin,seed,memories);
        console.log(JSON.stringify({base,run,messages,memories,chromium:browser.version(),results}));
      }
    }finally{
      server.close();
      server.closeAllConnections();
    }
  }
}finally{
  await browser.close();
}
