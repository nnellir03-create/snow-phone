// node scripts/measure-account-page.mjs [rounds] [client-commit] [extra-baseline] [--compare-serving] [same-server-control] [--scroll] [--archive-phases]. Build server first.
// The private-origin harness follows archived-chat-browser.test.mjs. The client changes,
// while the synthetic login, account script and SQLite fixture stay fixed. See WEB_PERFORMANCE.md.
// Interception disables the HTTP cache, so reload only means the same browser context.
import {mobileContext,metrics,work} from './browser-metrics.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm,writeFile,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {phoneScripts,httpPhonePage} from '../snow-phone-music.cjs';
import {accountClient} from '../server/dist/core/account-page.js';

import {account,origin,routeAccount} from '../server/tests/web-account-fixture.mjs';
import {traceArchive,archivePhases} from './archive-phases.mjs';

const rounds=Number(process.argv[2]??1);
assert.ok(Number.isSafeInteger(rounds)&&rounds>0);
const trace=process.argv.includes('--archive-phases');
const [candidate='working',extra,mode,control]=process.argv.slice(3).filter(arg=>!['--scroll','--archive-phases'].includes(arg));
const clients=['snowphone/00-base','94c2b42',extra,control,candidate].filter(Boolean).map(version=>{
  const read=name=>version==='working'?readFileSync(new URL('../'+name,import.meta.url),'utf8'):
    execFileSync('git',['show',version+':'+name],{encoding:'utf8',maxBuffer:4*1024*1024});
  const html=read('小手机.html');
  const assets=new Map([['/account-client.js',accountClient],['/ai/sqlite-page.js',read('ai/sqlite-page.js')]]);
  for(const [,name] of html.matchAll(/(?:src|href)="((?:frontend|storage|ai)\/[a-z0-9-]+\.(?:css|js))"/g)){
    assets.set('/'+name,read(name).replace('/*private-origin*/false','location.origin==='+JSON.stringify(origin)));
  }
  const history='/frontend/chat-history.js';
  if(trace&&assets.has(history))assets.set(history,traceArchive(assets.get(history)));
  // Keep historical clients on their own asset lists. The working client uses
  // exactly the HTTP page and group boundaries the account entry serves.
  if(version==='working'){
    for(const [url,files] of phoneScripts){
      const modules=files.map(file=>assets.get('/'+file));
      assert.ok(modules.every(Boolean),url);
      assets.set(url,modules.join('\n;\n'));
    }
    return {version,html:httpPhonePage(html.replaceAll('\r\n','\n')),assets};
  }
  return {version,html:trace&&!assets.has(history)?traceArchive(html):html,assets};
});

function scenario(total){
  return {roles:[{id:'a',name:'Synthetic',permissions:{}}],settings:{systemLanguage:'zh-CN'},
      wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]},
      desktopNotes:[{roleId:'a',author:'a',text:'Today',createdAt:Date.now()}],
      messages:Array.from({length:total},(_,i)=>({id:'m'+i,role:'a',author:i%2?'char':'user',
        text:'Synthetic message '+i,createdAt:1700000000000+i}))};
}

// Reuse the server's real account and generation injection on each version of the page.
function instrument(html,served){
  const title=served.match(/<title>Snow Phone<\/title>.*<\/script>/)[0];
  const module=served.match(/<script src="\/ai\/sqlite-page.js"[^>]*><\/script><script type="module">.*/)[0];
  const storage=served.match(/const legacyStore=await globalThis\.openSnowPhonePage\("[^"]+"\);/)[0];
  const start=html.lastIndexOf('<script>',html.indexOf('const legacyStore='));
  assert.ok(start>0);
  return html.slice(0,start).replace('<title>Snow Phone</title>',title)+module+
    html.slice(start+8).replace('const legacyStore=SnowPhoneLegacyStore.createStore();',
      "performance.mark('read-start');"+storage+"performance.mark('read-end');");
}

async function measure(browser,{socketPath},client,total){
  const context=await mobileContext(browser);
  const {failures,close}=await routeAccount(context,socketPath,client.assets,html=>instrument(client.html,html));
  try{
    const page=await context.newPage(),results=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',err=>failures.push(err.message));
    const session=await context.newCDPSession(page);
    await session.send('Performance.enable');
    await page.addInitScript(()=>{
      globalThis.tasks=[];
      globalThis.addEventListener('click',()=>performance.mark('dock-click'),{capture:true,once:true});
      globalThis.addEventListener('click',()=>performance.mark('dock-rendered'),{once:true});
      new globalThis.PerformanceObserver(list=>{
        for(const entry of list.getEntries())globalThis.tasks.push(entry.duration);
      }).observe({type:'longtask'});
    });
    for(const phase of ['first','reload']){
      const before=await metrics(session);
      if(phase==='first')await page.goto(origin);
      else await page.reload();
      await page.locator('#dock [data-go=messages]').click();
      const role=page.locator('[data-role=a][data-go=chat]');
      await role.waitFor();
      const row=await page.evaluate(()=>{
        const list=[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')];
        const reads=list.filter(item=>item.name.includes('/api/v1/business/'));
        const startupMs=performance.now(),rendered=performance.getEntriesByName('dock-rendered')[0].startTime;
        return {startupMs,dockClickMs:performance.getEntriesByName('dock-click')[0].startTime,renderedMs:rendered,
          afterRenderMs:startupMs-rendered,readMs:performance.getEntriesByName('read-end')[0].startTime-
          Math.min(performance.getEntriesByName('read-start')[0].startTime,
            ...list.filter(item=>item.name.endsWith('/settings-session')).map(item=>item.startTime)),
          requests:list.length,businessReads:reads.length,decodedBytes:list.reduce((n,item)=>n+item.decodedBodySize,0)};
      });
      const ready=await metrics(session);
      Object.assign(row,work(before,ready));
      row.heapMiB=ready.JSHeapUsedSize/1048576;
      const rows=page.locator('#thread [data-archived-id]');
      const mark=archive=>page.evaluate(observe=>globalThis.document.addEventListener('click',()=>{
        performance.mark('action');
        if(!observe)return;
        const observer=new globalThis.MutationObserver(()=>{
          if(!globalThis.document.querySelector('#thread [data-archived-id]'))return;
          observer.disconnect();
          performance.mark('archive-attached');
        });
        observer.observe(globalThis.document.getElementById('view'),{childList:true,subtree:true});
      },{capture:true,once:true}),archive);
      const elapsed=()=>page.evaluate(()=>performance.measure('elapsed','action').duration);
      await mark(true);
      await role.click();
      await rows.nth(Math.min(100,total)-1).waitFor({state:'attached'});
      row.chatMs=await elapsed();
      const spans=await page.evaluate(()=>{
        const start=performance.getEntriesByName('action')[0].startTime;
        const resource=performance.getEntriesByType('resource').find(item=>item.name.includes('/archived-messages?'));
        return {archiveDomMs:performance.getEntriesByName('archive-attached')[0].startTime-start,
          archiveStartMs:resource.startTime-start,archiveEndMs:resource.responseEnd-start};
      });
      Object.assign(row,spans);
      assert.equal(await rows.count(),Math.min(100,total));
      assert.equal(await rows.last().innerText(),'Synthetic message '+(total-1));
      if(total>100){
        await mark(false);
        await page.locator('#thread [data-older]').click();
        await rows.nth(199).waitFor({state:'attached'});
        row.olderMs=await elapsed();
        assert.equal(await rows.count(),200);
      }
      row.longestTaskMs=await page.evaluate(()=>Math.max(0,...globalThis.tasks));
      if(total>=1000&&process.argv.includes('--scroll')){
        // After the original endpoints, keep all ten pages attached and verify both ends.
        const start=await metrics(session);
        for(let n=300;n<=1000;n+=100){
          await page.locator('#thread [data-older]').click();
          await rows.nth(n-1).waitFor({state:'attached'});
          assert.equal(await rows.count(),n);
        }
        const loaded=await metrics(session);
        row.moreLayoutMs=1000*(loaded.LayoutDuration-start.LayoutDuration);
        row.moreTaskMs=1000*(loaded.TaskDuration-start.TaskDuration);
        Object.assign(row,await page.locator('#thread').evaluate(async thread=>{
          const start=performance.now();
          let last=start,worstFrameMs=0;
          for(const fraction of [.75,.5,.25,0,.25,.5,.75,1]){
            thread.scrollTop=fraction*(thread.scrollHeight-thread.clientHeight);
            await new Promise(resolve=>globalThis.requestAnimationFrame(resolve));
            const now=performance.now();
            worstFrameMs=Math.max(worstFrameMs,now-last);
            last=now;
          }
          return {scrollMs:last-start,worstFrameMs};
        }));
        const end=await metrics(session);
        row.scrollTaskMs=1000*(end.TaskDuration-loaded.TaskDuration);
        row.chatHeapMiB=end.JSHeapUsedSize/1048576;
        assert.equal(await rows.first().innerText(),'Synthetic message '+(total-1000));
        assert.equal(await rows.last().innerText(),'Synthetic message '+(total-1));
        assert.ok(await page.locator('#thread').evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<=1));
      }
      if(trace)Object.assign(row,await archivePhases(page,row,total));
      results.push({phase,...row});
    }
    return results;
  }finally{
    await close();
  }
}

function summarize(rows){
  return Object.fromEntries(Object.keys(rows[0]).filter(key=>key!=='phase').map(key=>{
    const sorted=rows.map(row=>row[key]).sort((a,b)=>a-b),i=(rows.length-1)/2;
    const p50=(sorted[Math.floor(i)]+sorted[Math.ceil(i)])/2,p95=sorted[Math.ceil(rows.length*.95)-1];
    return [key,[p50,p95].map(n=>Number(n.toFixed(2)))];
  }));
}

// In this optional experiment only, route the earlier clients through the
// 1be6822 HTTP entry compiled alongside the same repository and account services.
async function previousEntry(){
  const ts=createRequire(new URL('../server/package.json',import.meta.url))('typescript');
  const source=execFileSync('git',['show','1be6822:server/src/core/app.ts'],{encoding:'utf8'});
  const {outputText}=ts.transpileModule(source,{compilerOptions:{
    target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext,rewriteRelativeImportExtensions:true
  }});
  const entry=new URL('../server/dist/core/measure-'+randomUUID()+'.js',import.meta.url);
  await writeFile(entry,outputText,{flag:'wx'});
  try{return (await import(entry.href)).createCore;}
  finally{await unlink(entry);}
}
const previous=mode==='--compare-serving'?await previousEntry():undefined;
const browser=await chromium.launch();
try{
  for(const messages of [20,5085]){
    const groups=new Map();
    // A Fastify instance admits 32 sessions. Use a fresh synthetic account and
    // database before that limit, even with additional controls.
    const batch=Math.floor(32/clients.length);
    for(let offset=0;offset<rounds;offset+=batch){
      const root=await mkdtemp(join(tmpdir(),'sp-measure-account-'));
      let target,baseline;
      try{
        const seed=scenario(messages);
        target=await account(root,seed);
        if(previous)baseline=await account(await mkdtemp(join(root,'baseline-')),seed,previous);
        const before=target.authority.repo.watermark(),old=baseline?.authority.repo.watermark();
        for(let run=offset+1;run<=Math.min(offset+batch,rounds);run++){
          for(let i=0;i<clients.length;i++){
            const client=clients[(run-1+i)%clients.length];
            const server=baseline&&client.version!==candidate&&client.version!==control?baseline:target;
            const results=await measure(browser,server,client,messages);
            console.log(JSON.stringify({version:client.version,run,messages,chromium:browser.version(),results}));
            for(const row of results){
              const group=client.version+' '+row.phase;
              if(!groups.has(group))groups.set(group,[]);
              groups.get(group).push(row);
            }
          }
        }
        assert.deepEqual(target.authority.repo.watermark(),before);
        if(baseline)assert.deepEqual(baseline.authority.repo.watermark(),old);
      }finally{
        await baseline?.app.close();
        await target?.app.close();
        await rm(root,{recursive:true,force:true,maxRetries:4});
      }
    }
    for(const [group,rows] of groups)console.log(JSON.stringify({group,messages,rounds,p50p95:summarize(rows)}));
  }
}finally{await browser.close();}
