// node scripts/measure-account-page.mjs [rounds] [client-commit]. Build server first.
// The private-origin harness follows archived-chat-browser.test.mjs. The client changes,
// while the synthetic login, Fastify build, account script and SQLite snapshot stay fixed.
// Interception disables the HTTP cache, so reload only means the same browser context.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {Agent,request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {routeGateway} from '../server/tests/gateway-route.mjs';
import snapshot from '../storage/snapshot.js';
import {ConfigRepository} from '../server/dist/b2/repository.js';
import {ProfileRepository} from '../server/dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../server/dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../server/dist/business/authority.js';
import {backupLibrary} from '../server/dist/business/library-backup.js';
import {createCore} from '../server/dist/core/app.js';
import {accountClient} from '../server/dist/core/account-page.js';

const rounds=Number(process.argv[2]??1);
assert.ok(Number.isSafeInteger(rounds)&&rounds>0);
const origin='https://phone.example';
const clients=['snowphone/00-base','94c2b42',process.argv[3]??'working'].map(version=>{
  const read=name=>version==='working'?readFileSync(new URL('../'+name,import.meta.url),'utf8'):
    execFileSync('git',['show',version+':'+name],{encoding:'utf8',maxBuffer:4*1024*1024});
  const html=read('小手机.html');
  const assets=new Map([['/account-client.js',accountClient],['/ai/sqlite-page.js',read('ai/sqlite-page.js')]]);
  for(const [,name] of html.matchAll(/(?:src|href)="((?:frontend|storage|ai)\/[a-z0-9-]+\.(?:css|js))"/g)){
    assets.set('/'+name,read(name).replace('/*private-origin*/false','location.origin==='+JSON.stringify(origin)));
  }
  return {version,html,assets};
});

async function account(root,total){
  const repo=new ProfileRepository(join(root,'source.sqlite3'),join(root,'media'));
  const base=join(root,'base'),target=join(root,'staged'),live=join(root,'business');
  try{
    const state={roles:[{id:'a',name:'Synthetic',permissions:{}}],settings:{systemLanguage:'zh-CN'},
      wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]},
      desktopNotes:[{roleId:'a',author:'a',text:'Today',createdAt:Date.now()}],
      messages:Array.from({length:total},(_,i)=>({id:'m'+i,role:'a',author:i%2?'char':'user',
        text:'Synthetic message '+i,createdAt:1700000000000+i}))};
    const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
    await importCandidate(repo,input,()=>{});
    await backupLibrary(repo,base);
    const audit=await auditCandidate(base,input,root);
    assert.deepEqual(audit.blockers,[]);
    assert.equal(repo.conversations.stageAccountHistory(audit.sourceDigest),total);
    const staged=await backupLibrary(repo,target);
    await publishCandidate(live,target,{...audit,...staged});
  }finally{repo.close();}
  const authority=await openAuthority(live);
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'account.sock');
  const app=createCore({port:8765,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
    authority,accountId:randomUUID(),accountActive:()=>true,accountClaim:()=>true,
    chat:{transport:async()=>assert.fail('Unexpected model request'),approveAddress:async()=>{}},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host==='phone.example'}});
  await app.listen({path:socketPath});
  return {app,socketPath,authority};
}

// Reuse the server's real account and generation injection on each version of the page.
function instrument(html,served){
  const title=served.match(/<title>Snow Phone<\/title>.*<\/script>/)[0];
  const module=served.match(/<script src="\/ai\/sqlite-page.js"><\/script><script type="module">.*/)[0];
  const storage=served.match(/const legacyStore=await globalThis\.openSnowPhonePage\("[^"]+"\);/)[0];
  const start=html.lastIndexOf('<script>',html.indexOf('const legacyStore='));
  assert.ok(start>0);
  return html.slice(0,start).replace('<title>Snow Phone</title>',title)+module+
    html.slice(start+8).replace('const legacyStore=SnowPhoneLegacyStore.createStore();',
      "performance.mark('read-start');"+storage+"performance.mark('read-end');");
}

async function measure(browser,{socketPath},client,total){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
  const agent=new Agent({keepAlive:true,maxSockets:3});
  const failures=[];
  const dispose=await routeGateway(context,async route=>{
    const info=route.request(),url=new URL(info.url());
    if(url.origin!==origin)return route.abort();
    const body=client.assets.get(url.pathname);
    if(body)return route.fulfill({body,contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript'});
    if(url.pathname==='/api/v1/b2/sense')return route.fulfill({json:{paired:false}});
    const headers=await info.allHeaders();
    if(url.pathname.endsWith('/settings-session')&&headers.origin===origin&&info.resourceType()==='fetch'){
      Object.assign(headers,{'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty'});
    }
    delete headers['accept-encoding'];
    const result=await new Promise((resolve,reject)=>{
      const req=request({socketPath,agent,path:url.pathname+url.search,method:info.method(),headers:{...headers,host:url.host}},res=>{
        const parts=[];
        res.on('data',part=>parts.push(part));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);
      req.end(info.postDataBuffer());
    });
    for(const key of ['connection','transfer-encoding','content-length'])delete result.headers[key];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(info.isNavigationRequest())result.body=instrument(client.html,result.body.toString());
    if(result.status>=400)failures.push([url.pathname,result.status]);
    await route.fulfill(result);
  });
  try{
    const page=await context.newPage(),results=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',err=>failures.push(err.message));
    const session=await context.newCDPSession(page);
    await session.send('Performance.enable');
    const metrics=async()=>Object.fromEntries((await session.send('Performance.getMetrics')).metrics
      .map(({name,value})=>[name,value]));
    await page.addInitScript(()=>{
      globalThis.tasks=[];
      new globalThis.PerformanceObserver(list=>{
        for(const entry of list.getEntries())globalThis.tasks.push(entry.duration);
      }).observe({type:'longtask'});
    });
    for(const phase of ['first','reload']){
      const before=await metrics();
      if(phase==='first')await page.goto(origin);
      else await page.reload();
      await page.locator('#dock [data-go=messages]').click();
      const role=page.locator('[data-role=a][data-go=chat]');
      await role.waitFor();
      const row=await page.evaluate(()=>{
        const list=[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')];
        const reads=list.filter(item=>item.name.includes('/api/v1/business/'));
        return {startupMs:performance.now(),readMs:performance.measure('read','read-start','read-end').duration,
          requests:list.length,businessReads:reads.length,decodedBytes:list.reduce((n,item)=>n+item.decodedBodySize,0)};
      });
      const ready=await metrics();
      for(const name of ['Task','Layout','RecalcStyle','V8Compile','Script']){
        const key=name+'Duration';
        row[name+'Ms']=(ready[key]-before[key])*1000;
        assert.ok(row[name+'Ms']>=0);
      }
      row.heapMiB=ready.JSHeapUsedSize/1048576;
      const rows=page.locator('#thread [data-archived-id]');
      const mark=()=>page.evaluate(()=>globalThis.document.addEventListener('click',()=>performance.mark('action'),
        {capture:true,once:true}));
      const elapsed=()=>page.evaluate(()=>performance.measure('elapsed','action').duration);
      await mark();
      await role.click();
      await rows.nth(Math.min(100,total)-1).waitFor({state:'attached'});
      row.chatMs=await elapsed();
      assert.equal(await rows.count(),Math.min(100,total));
      assert.equal(await rows.last().innerText(),'Synthetic message '+(total-1));
      if(total>100){
        await mark();
        await page.locator('#thread [data-older]').click();
        await rows.nth(199).waitFor({state:'attached'});
        row.olderMs=await elapsed();
        assert.equal(await rows.count(),200);
      }
      row.longestTaskMs=await page.evaluate(()=>Math.max(0,...globalThis.tasks));
      results.push({phase,...row});
    }
    return results;
  }finally{
    await dispose();
    await context.close();
    agent.destroy();
    assert.deepEqual(failures,[]);
  }
}

function summarize(rows){
  return Object.fromEntries(Object.keys(rows[0]).filter(key=>key!=='phase').map(key=>{
    const sorted=rows.map(row=>row[key]).sort((a,b)=>a-b),i=(rows.length-1)/2;
    const p50=(sorted[Math.floor(i)]+sorted[Math.ceil(i)])/2,p95=sorted[Math.ceil(rows.length*.95)-1];
    return [key,[p50,p95].map(n=>Number(n.toFixed(2)))];
  }));
}

const browser=await chromium.launch();
try{
  for(const messages of [20,5085]){
    const groups=new Map();
    // A Fastify instance admits 32 sessions. Use a fresh synthetic account and
    // database every ten rounds (30 isolated contexts), keeping the limit intact.
    for(let offset=0;offset<rounds;offset+=10){
      const root=await mkdtemp(join(tmpdir(),'sp-measure-account-'));
      let target;
      try{
        target=await account(root,messages);
        const before=target.authority.repo.watermark();
        for(let run=offset+1;run<=Math.min(offset+10,rounds);run++){
          for(let i=0;i<clients.length;i++){
            const client=clients[(run-1+i)%clients.length];
            const results=await measure(browser,target,client,messages);
            console.log(JSON.stringify({version:client.version,run,messages,chromium:browser.version(),results}));
            for(const row of results){
              const group=client.version+' '+row.phase;
              if(!groups.has(group))groups.set(group,[]);
              groups.get(group).push(row);
            }
          }
        }
        assert.deepEqual(target.authority.repo.watermark(),before);
      }finally{
        await target?.app.close();
        await rm(root,{recursive:true,force:true,maxRetries:4});
      }
    }
    for(const [group,rows] of groups)console.log(JSON.stringify({group,messages,rounds,p50p95:summarize(rows)}));
  }
}finally{await browser.close();}
