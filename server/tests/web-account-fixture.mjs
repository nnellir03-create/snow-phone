import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {Agent,request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {routeGateway} from './gateway-route.mjs';
import snapshot from '../../storage/snapshot.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {accountClient} from '../dist/core/account-page.js';
import {createCore} from '../dist/core/app.js';

export const origin='https://phone.example';

export async function addNote(page,body){
  const app=page.locator('[data-desktop-app="备忘录"]');
  for(let i=1;i<=3&&!await app.count();i++)await page.locator('[data-desktop-page="'+i+'"]').tap();
  await app.tap();
  await page.locator('[data-action=newNote]').tap();
  await page.locator('.notes-editor textarea[name=body]').fill(body);
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/business/page'));
  await page.locator('.notes-editor button.primary').tap();
  const response=await saved;
  assert.equal(response.status(),200);
  await response.finished();
  return response.request().postDataJSON().changes;
}

export async function openAccount(t,state,instrument,core=createCore){
  const root=await mkdtemp(join(tmpdir(),'web-arrival-'));
  let app,browser,close;
  t.after(async()=>{
    try{await close?.();}
    finally{
      await browser?.close();
      await app?.close();
      await rm(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const target=await account(root,state,core);
  app=target.app;
  const {socketPath,authority}=target;
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
  const channel=await routeAccount(context,socketPath,undefined,instrument);
  close=channel.close;
  const {failures}=channel;
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>failures.push(e.message));
  return {context,page,authority,failures};
}

export async function account(root,state,core=createCore){
  const repo=new ProfileRepository(join(root,'source.sqlite3'),join(root,'media'));
  const base=join(root,'base'),target=join(root,'staged'),live=join(root,'business');
  try{
    const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
    await importCandidate(repo,input,()=>{});
    await backupLibrary(repo,base);
    const audit=await auditCandidate(base,input,root);
    assert.deepEqual(audit.blockers,[]);
    assert.equal(repo.conversations.stageAccountHistory(audit.sourceDigest),state.messages.length);
    const staged=await backupLibrary(repo,target);
    await publishCandidate(live,target,{...audit,...staged});
  }finally{repo.close();}
  const authority=await openAuthority(live);
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'account.sock');
  const app=core({port:8765,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
    authority,accountId:randomUUID(),accountActive:()=>true,accountClaim:()=>true,
    chat:{transport:async()=>assert.fail('Unexpected model request'),approveAddress:async()=>{}},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host==='phone.example'}});
  await app.listen({path:socketPath});
  return {app,socketPath,authority};
}

export async function routeAccount(context,socketPath,assets=new Map([['/account-client.js',accountClient]]),instrument){
  const agent=new Agent({keepAlive:true,maxSockets:3});
  const failures=[];
  const dispose=await routeGateway(context,async route=>{
    const info=route.request(),url=new URL(info.url());
    if(url.origin!==origin)return route.abort();
    const body=assets.get(url.pathname);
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
    if(instrument&&info.isNavigationRequest())result.body=instrument(result.body.toString());
    if(result.status>=400)failures.push([url.pathname,result.status]);
    await route.fulfill(result);
  });
  return {failures,async close(){
    await dispose();
    await context.close();
    agent.destroy();
    assert.deepEqual(failures,[]);
  }};
}
