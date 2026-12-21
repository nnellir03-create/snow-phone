import {chromium} from 'playwright';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {accountGateway} from '../dist/core/account-gateway.js';
import {randomUUID} from 'node:crypto';
import {request,Agent} from 'node:http';

async function accountPage(t){
  const root=mkdtempSync(join(tmpdir(),'sp-ui-')),origin='https://phone.example';
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const codes={};
  const gateway=await accountGateway({root,deliver:async(_,purpose,value)=>{codes[purpose]=value},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:r=>r.headers.host==='phone.example'}});
  await gateway.listen({path:socketPath});

  t.after(async()=>{await gateway.close();rmSync(root,{recursive:true,force:true})});
  const browser=await chromium.launch();
  t.after(async()=>{await context.unrouteAll({behavior:'wait'});await browser.close();pool.destroy()});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,locale:'zh-CN'});
  const pool=new Agent({keepAlive:true,maxSockets:3});
  const errors=[];
  t.after(()=>{if(errors.length)t.diagnostic(JSON.stringify(errors.slice(0,6)))});
  await context.route('**/*',async route=>{
    const requestInfo=route.request(),url=new URL(requestInfo.url());
    if(url.origin!==origin)return route.abort();
    const headers=await requestInfo.allHeaders();
    // Playwright interception runs before Chromium appends Fetch Metadata.
    // Model the same-origin settings fetch only on the synthetic transport.
    if(url.pathname==='/api/v1/b2/settings-session'&&headers.origin===origin&&requestInfo.resourceType()==='fetch'){
      headers['sec-fetch-mode']='same-origin';
      headers['sec-fetch-site']='same-origin';
      headers['sec-fetch-dest']='empty';
    }
    delete headers['accept-encoding'];
    const result=await new Promise((resolve,reject)=>{
      const req=request({method:requestInfo.method(),socketPath,path:url.pathname+url.search,agent:pool,
        headers:{...headers,host:url.host}},res=>{
        const parts=[];res.on('data',p=>parts.push(p));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);req.end(requestInfo.postDataBuffer());
    });
    if(result.status>=400&&result.status!==401)errors.push([url.pathname,result.status]);
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(requestInfo.isNavigationRequest())result.body=Buffer.from(result.body.toString().replace('async function save(avatarUpdate){',
      'globalThis.testPage={state,save,go,checkAccountContact,busy:()=>checkingContact};async function save(avatarUpdate){'));
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message.slice(0,90)));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const field=(name,value)=>page.locator('input[name='+name+']').fill(value);
  const form=()=>page.locator('button[type=submit]').click();
  const username='synthetic',password='短';
  await page.goto(origin);
  await click('注册账号');
  await field('username',username);
  await field('email','sense@example.org');
  await click('获取验证码');
  await page.locator('output').getByText(/10 分钟/).waitFor();
  await field('code',codes.register);await field('password',password);await form();
  await page.getByText('操作成功，请登录。').waitFor();
  await field('username',username);await field('password',password);await form();
  const ready=async()=>{
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await page.waitForFunction(()=>!!globalThis.testPage);
  };
  await ready();
  const roles=await page.evaluate(async()=>{
    const {state,save}=globalThis.testPage;
    for(const name of ['Synthetic A','Synthetic B']){
      state.roles.push({id:globalThis.crypto.randomUUID(),name,nickname:name,permissions:{}});
    }
    if(!await save())throw Error('Synthetic profile save failed');
    return state.roles.slice(-2).map(r=>r.id);
  });
  return {page,roles,ready,errors,gateway,origin};
}

test('Account pairing codes are ephemeral and reality access is opt-in per character',async t=>{
  const {page,roles,ready,errors,gateway,origin}=await accountPage(t);
  const permission=page.locator('[data-feature-id="sense.read"]');
  async function profile(id){
    await page.evaluate(id=>globalThis.testPage.go('profile',id),id);
    await page.locator('details').filter({has:permission}).locator('summary').click();
    await permission.waitFor();
  }
  async function toggle(enabled){
    await permission.locator('..').click();
    await page.waitForFunction(value=>{
      const box=globalThis.document.querySelector('[data-feature-id="sense.read"]');
      return box&&!box.disabled&&box.checked===value;
    },enabled);
  }
  await profile(roles[0]);
  assert.equal(await permission.isChecked(),false);
  await toggle(true);
  await profile(roles[1]);
  assert.equal(await permission.isChecked(),false);
  await page.reload();await ready();
  await profile(roles[0]);
  assert.equal(await permission.isChecked(),true);
  await toggle(false);
  await page.evaluate(()=>globalThis.testPage.go('settings'));
  await page.locator('[data-go="behavior"]').click();
  await page.locator('[data-action="sensePair"]').click();
  const code=page.locator('[data-sense-code]');
  await code.waitFor();
  const validCode=await code.evaluate(el=>/[0-9A-F]{16}/.test((el.value||el.textContent).replace(/[\s-]/g,'')));
  assert.equal(validCode,true);
  const headers={origin,host:new URL(origin).host};
  const pair=await gateway.inject({method:'POST',url:'/api/sense/pair',headers,payload:{code:(await code.textContent()).trim()}});
  assert.equal(pair.statusCode,200);
  const sync=()=>gateway.inject({method:'POST',url:'/api/sense/sync',headers:{...headers,'x-sp-sense':pair.json().token},
    payload:{samples:[{kind:'activity',source:'phone',at:Date.now(),data:{steps:1234}}]}});
  assert.equal((await sync()).statusCode,200);
  assert.equal(await page.evaluate(()=>{
    const value=globalThis.document.querySelector('[data-sense-code]');
    const token=(value.value||value.textContent).replace(/[\s-]/g,'').match(/[0-9A-F]{16}/)[0];
    return [globalThis.testPage.state,globalThis.localStorage,globalThis.sessionStorage].every(data=>!JSON.stringify(data).includes(token));
  }),true);
  await page.reload();await ready();
  await profile(roles[0]);
  assert.equal(await permission.isChecked(),false);
  await page.evaluate(()=>globalThis.testPage.go('behavior'));
  await page.locator('[data-action="sensePair"]').waitFor();
  assert.equal(await code.isVisible(),false);
  const feedback=page.locator('[data-sense-feedback]');
  await page.locator('[data-action="senseStatus"]').click();
  await feedback.filter({hasText:/已配对|Paired/}).waitFor();
  assert.match(await feedback.innerText(),/运动|Activity/);
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('[data-action="senseUnpair"]').click();
  await feedback.filter({hasText:/尚未配对|Disconnected/}).waitFor();
  assert.equal((await sync()).statusCode,401);
  assert.deepEqual(errors,[]);
});

test('Visible account checks recent conversations independently after a failed sense decision',async t=>{
  const {page,roles,ready,errors,gateway,origin}=await accountPage(t);
  const attempts=[],idle=[],id=randomUUID();
  await page.route('**/api/v1/b2/account-wake',async route=>{
    idle.push(route.request().postDataJSON().role);
    await route.fulfill({json:{}});
  });
  await page.route('**/api/v1/b2/sense-contact',async route=>{
    const {role}=route.request().postDataJSON();
    attempts.push(role);
    if(role===roles[0])return route.fulfill({status:503,json:{ok:false}});
    await route.fulfill({json:{handled:true,message:{id,role,author:'char',kind:'proactive',text:'Synthetic outreach',createdAt:Date.now()}}});
  });
  await page.evaluate(async ids=>{
    const {state,save,checkAccountContact}=globalThis.testPage;
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:true});
    Object.assign(state.settings,{toggle0:true,interval:1440});
    for(const role of ids){
      state.roles.find(r=>r.id===role).permissions={0:true,14:true};
      state.messages.push({id:globalThis.crypto.randomUUID(),role,author:'user',text:'Synthetic recent chat',createdAt:Date.now()});
    }
    if(!await save())throw Error('Conversation fixture save failed');
    await checkAccountContact();
  },roles);
  assert.deepEqual(attempts,[]);
  await page.evaluate(()=>{
    Object.defineProperty(globalThis.document,'hidden',{configurable:true,value:false});
    globalThis.document.dispatchEvent(new globalThis.Event('visibilitychange'));
  });
  await page.waitForFunction(()=>!globalThis.testPage.busy());
  assert.deepEqual(attempts,roles);
  assert.deepEqual(idle,[]);
  await page.reload();await ready();
  const saved=await page.evaluate(messageId=>globalThis.testPage.state.messages.filter(m=>m.id===messageId).map(m=>m.role),id);
  assert.deepEqual(saved,[roles[1]]);
  assert.deepEqual(errors,[]);
});
