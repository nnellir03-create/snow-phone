// Run node scripts/measure-page.mjs [runs] [--base | --compare] from the repository root.
// --compare rotates the three clients each round and prints per-phase P50/P95 summaries.
// --base loads the original client from the local snowphone/00-base Git tag.
// Append --retained to sample the JS heap after GC, after both timed phases and all checks.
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
const baseline='snowphone/00-base';
const compare=process.argv[3]==='--compare';
const versions=compare?[baseline,'94c2b42','working']:[process.argv[3]==='--base'?baseline:'working'];
function client(version){
  function read(name){
    if(version==='working')return readFileSync(new URL('../'+name,import.meta.url),'utf8');
    return execFileSync('git',['show',version+':'+name],{encoding:'utf8',maxBuffer:4*1024*1024});
  }
  const assets=new Map([['/',read('小手机.html')]]);
  for(const [,name] of assets.get('/').matchAll(/(?:src|href)="((?:frontend|storage|ai)\/[a-z0-9-]+\.(?:css|js))"/g)){
    assets.set('/'+name,read(name));
  }
  assets.set('/ai/core-client.js',assets.get('/ai/core-client.js')+'\nSnowPhoneModelClient.memoryEnabled=true;');
  assets.set('/seed','<!doctype html><script src="/storage/legacy-store.js"></script>');
  return assets;
}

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
function localHost(items,assets){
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
  const probe=globalThis.pageProbe={reads:0,longTasks:[]};
  const observer=new globalThis.MutationObserver(()=>{
    if(!globalThis.document.querySelector('#dock [data-go=messages]'))return;
    probe.homeDomMs=performance.now();
    observer.disconnect();
  });
  observer.observe(globalThis.document,{childList:true,subtree:true});
  new globalThis.PerformanceObserver(list=>{
    for(const task of list.getEntries())probe.longTasks.push({start:task.startTime,ms:task.duration});
  }).observe({type:'longtask'});
  const read=globalThis.Storage.prototype.getItem;
  globalThis.Storage.prototype.getItem=function(key){
    if(this===globalThis.localStorage){
      probe.reads++;
      probe.firstRead??=performance.now();
    }
    return read.call(this,key);
  };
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

// Keep the original startup and memory endpoints. Collect additional timings independently.
function navigationStats(){
  const {homeDomMs,firstRead,reads}=globalThis.pageProbe;
  const [nav]=performance.getEntriesByType('navigation');
  const resources=[nav,...performance.getEntriesByType('resource')];
  const home=resources.filter(r=>r.startTime<=homeDomMs);
  return {homeRequests:home.length,homeBytes:home.reduce((sum,r)=>sum+r.decodedBodySize,0),
    homeDomMs,reads,initFromReadMs:homeDomMs-firstRead,interactiveMs:nav.domInteractive,
    responseMs:nav.responseEnd,requests:resources.length,
    bytes:resources.reduce((sum,r)=>sum+r.decodedBodySize,0),
    transferBytes:resources.reduce((sum,r)=>sum+r.transferSize,0)};
}

async function metrics(session){
  const {metrics}=await session.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map(({name,value})=>[name,value]));
}

function work(before,after){
  const result={};
  for(const name of ['Task','Layout','RecalcStyle','V8Compile','Script']){
    const key=name+'Duration';
    result[name+'Ms']=(after[key]-before[key])*1000;
    assert.ok(result[name+'Ms']>=0,'Missing or reset Chromium metric: '+key);
  }
  return result;
}

async function exerciseChat(page,total){
  return page.evaluate(async size=>{
    const thread=globalThis.document.querySelector('#thread');
    const frame=()=>new Promise(resolve=>globalThis.requestAnimationFrame(resolve));
    const gaps=[];
    let last=performance.now();
    const start=last;
    for(const fraction of [0.75,0.5,0.25,0,0.25,0.5,0.75,1]){
      thread.scrollTop=fraction*(thread.scrollHeight-thread.clientHeight);
      await frame();
      const now=performance.now();
      gaps.push(now-last);
      last=now;
    }
    const nodes=thread.querySelectorAll('[data-bubble]');
    if(nodes.length!==size||!nodes[0].textContent.includes('Synthetic message 0')||
      !nodes[size-1].textContent.includes('Synthetic message '+(size-1)))throw Error('Incomplete chat');
    const input=globalThis.document.querySelector('#chatForm textarea[name=message]');
    input.focus();
    const begin=performance.now();
    for(let i=0;i<5;i++){
      input.value='Synthetic draft '+i;
      input.dispatchEvent(new globalThis.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    }
    if(thread.querySelectorAll('.chat-staged .bubble').length!==5||globalThis.document.activeElement!==input)
      throw Error('Staged input lost');
    // Include the scheduled paint so deferred updates are measured before the idle window.
    await frame();
    await frame();
    return {scrollMs:last-start,worstFrameMs:Math.max(...gaps),stageFiveMs:performance.now()-begin};
  },total);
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
    const session=await context.newCDPSession(page);
    await session.send('Performance.enable');
    const results=[];
    for(const phase of ['first','reload']){
      const before=await snapshot(),initial=await metrics(session);
      if(phase==='first')await page.goto(origin);
      else await page.reload();
      await page.locator('#dock [data-go=messages]').click();
      const role=page.locator('[data-role=synthetic-char]');
      await role.waitFor();
      const startupMs=Math.round(await page.evaluate(()=>performance.now()));
      const ready=await metrics(session);
      const navigation=await page.evaluate(navigationStats);
      const after=await snapshot();
      const attempts=await page.evaluate(()=>globalThis.storageAttempts);
      assert.ok(isDeepStrictEqual(before.indexedDB,after.indexedDB),'Synthetic book database changed');
      assert.ok(isDeepStrictEqual(before.localStorage,after.localStorage),'Synthetic browser data changed');
      await page.evaluate(()=>globalThis.document.addEventListener('click',()=>{
        globalThis.pageProbe.chatStart=performance.now();
      },{capture:true,once:true}));
      const beforeChat=await metrics(session);
      await role.click();
      await page.waitForFunction(index=>globalThis.document.querySelector('#thread [data-bubble="'+index+'"]')?.offsetWidth>0,seed.messages.length-1);
      const chat=await metrics(session);
      const chatMs=await page.evaluate(()=>performance.now()-globalThis.pageProbe.chatStart);
      const firstMemoryMs=await memoryTime(page,count);
      const repeatMemoryMs=await memoryTime(page,count);
      const interactions=await exerciseChat(page,seed.messages.length);
      const idleStart=await metrics(session);
      await new Promise(resolve=>setTimeout(resolve,250));
      const idleEnd=await metrics(session);
      assert.ok(isDeepStrictEqual(before,await snapshot()),'Synthetic browser data changed during interactions');
      const {longTasks,chatStart}=await page.evaluate(()=>globalThis.pageProbe);
      const longest=(from,to)=>Math.max(0,...longTasks.filter(t=>t.start+t.ms>from&&t.start<to).map(t=>t.ms));
      const {TaskMs:chatTaskMs,LayoutMs:chatLayoutMs}=work(beforeChat,chat);
      results.push({phase,startupMs,firstMemoryMs,repeatMemoryMs,attempts,localStorageUnchanged:true,
        ...navigation,...work(initial,ready),startupLongestMs:longest(0,startupMs),homeHeapBytes:ready.JSHeapUsedSize,
        chatMs,chatTaskMs,chatLayoutMs,chatLongestMs:longest(chatStart,chatStart+chatMs),chatHeapBytes:chat.JSHeapUsedSize,
        ...interactions,idleTaskMs:work(idleStart,idleEnd).TaskMs,idleMs:(idleEnd.Timestamp-idleStart.Timestamp)*1000});
    }
    assert.deepEqual(errors,[]);
    if(process.argv.includes('--retained')){
      await session.send('HeapProfiler.collectGarbage');
      results.at(-1).retainedHeapBytes=(await metrics(session)).JSHeapUsedSize;
    }
    return results;
  }finally{
    await context.close();
  }
}

function summarize(rows){
  const summary={};
  for(const [key,value] of Object.entries(rows[0])){
    if(typeof value!=='number')continue;
    const sorted=rows.map(r=>r[key]).sort((a,b)=>a-b);
    assert.ok(sorted.every(Number.isFinite),key);
    const middle=(sorted.length-1)/2;
    const p50=(sorted[Math.floor(middle)]+sorted[Math.ceil(middle)])/2;
    const p95=sorted[Math.ceil(sorted.length*0.95)-1];
    summary[key]=[p50,p95].map(n=>Number(n.toFixed(2)));
  }
  return summary;
}

const clients=new Map(versions.map(version=>[version,client(version)]));
const browser=await chromium.launch();
try{
  for(const [messages,memories] of [[20,4],[5085,500]]){
    const {seed,items}=scenario(messages,memories);
    const groups=new Map();
    for(let run=1;run<=runs;run++){
      for(let index=0;index<versions.length;index++){
        const version=versions[(run-1+index)%versions.length];
        const server=localHost(items,clients.get(version));
        try{
          server.listen(0,'127.0.0.1');
          await once(server,'listening');
          const origin='http://127.0.0.1:'+server.address().port;
          const results=await measure(browser,origin,seed,memories);
          console.log(JSON.stringify({base:version===baseline,version,run,messages,memories,chromium:browser.version(),results}));
          for(const result of results){
            const group=version+' '+result.phase;
            if(!groups.has(group))groups.set(group,[]);
            groups.get(group).push(result);
          }
        }finally{
          server.close();
          server.closeAllConnections();
        }
      }
    }
    if(compare)for(const [group,rows] of groups){
      console.log(JSON.stringify({group,messages,memories,runs,p50p95:summarize(rows)}));
    }
  }
}finally{
  await browser.close();
}
