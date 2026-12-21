import {chromium} from 'playwright';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {accountGateway} from '../dist/core/account-gateway.js';
import {randomUUID} from 'node:crypto';
import {request,Agent} from 'node:http';

test('mobile signup, refresh, settings, device logout and email reset',async t=>{
  const root=mkdtempSync(join(tmpdir(),'sp-ui-')),origin='https://phone.example';
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const codes={};
  const gateway=await accountGateway({root,deliver:async(_,purpose,value)=>{codes[purpose]=value},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:r=>r.headers.host==='phone.example'}});
  await gateway.listen({path:socketPath});

  const browser=await chromium.launch();
  t.after(async()=>{await context.unrouteAll({behavior:'wait'});await browser.close();pool.destroy();await gateway.close();rmSync(root,{recursive:true,force:true})});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,locale:'zh-CN'});
  const pool=new Agent({keepAlive:true,maxSockets:3});
  const errors=[];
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
      'globalThis.testPage={state,save};async function save(avatarUpdate){'));
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message.slice(0,90)));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const field=(name,value)=>page.locator('input[name='+name+']').fill(value);
  const form=()=>page.locator('button[type=submit]').click();
  const username='synthetic',password='短';
  try{
    await page.goto(origin);
    assert.equal(await page.locator('input[name=password]').evaluate(el=>globalThis.getComputedStyle(el,'::placeholder').fontSize),'12px');
    assert.deepEqual(await page.locator('input[name=password]').evaluate(el=>[el.minLength,el.maxLength,el.required]),[-1,-1,true]);
    for(const link of ['注册账号','忘记密码']){
      await click(link);
      assert.ok(await page.locator('header button[aria-label="返回登录"] svg').isVisible());
      await click('返回登录');
      assert.equal(await page.locator('h1').textContent(),'登录');
    }
    await click('注册账号');
    await field('username',username);
    await field('email','sample@example.org');
    await click('获取验证码');
    await page.locator('output').getByText(/10 分钟/).waitFor();
    assert.ok(await page.locator('section + output').isVisible());
    await field('code',codes.register);await field('password',password);await form();
    await page.getByText('操作成功，请登录。').waitFor();
    await field('username',username);await field('password',password);await form();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await page.waitForLoadState('networkidle');
    await page.reload();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await page.waitForFunction(()=>!!globalThis.testPage);
    const other=await context.newPage();
    await other.goto(origin);
    await other.waitForFunction(()=>!!globalThis.testPage);
    const edit=(tab,changes)=>tab.evaluate(async patch=>{
      Object.assign(globalThis.testPage.state.settings,patch);
      return globalThis.testPage.save();
    },changes);
    const chatWallpaper=await page.evaluate(()=>globalThis.document.createElement('canvas').toDataURL('image/png'));
    assert.equal(await edit(page,{font:11,systemFont:'smiley',chatWallpaper}),true);
    const desktop={
      appOrder:['habit-meals','habit-water','habit-steps',null,'感知'],desktopLayoutVersion:5,desktopPageCount:3,
      cards:['board','ourDays','recent'],appIconStyles:{'感知':{shape:'circle',tone:'light'}}
    };
    const appearance={desktopCardHeights:{board:196,ourDays:145},fontColor:'#225566'};
    const verifyDesktop=async()=>{
      await page.waitForFunction(()=>!!globalThis.testPage);
      assert.deepEqual(await page.evaluate(()=>{
        const {appOrder,desktopLayoutVersion,desktopPageCount,cards,appIconStyles,settings}=globalThis.testPage.state;
        return {appOrder,desktopLayoutVersion,desktopPageCount,cards,appIconStyles,
          desktopCardHeights:settings.desktopCardHeights,fontColor:settings.fontColor};
      }),{...desktop,...appearance});
      assert.deepEqual(await page.locator('.desktop-cards [data-card]').evaluateAll(rows=>rows.map(el=>el.dataset.card)),desktop.cards);
    };
    assert.equal(await edit(page,appearance),true);
    // A layout-only edit must reach SQLite even when no setting or profile changed.
    assert.equal(await page.evaluate(layout=>{
      Object.assign(globalThis.testPage.state,layout);
      return globalThis.testPage.save();
    },desktop),true);
    assert.equal(await edit(other,{font:15}),true);
    await other.close();
    await page.reload();
    await page.waitForFunction(()=>!!globalThis.testPage);
    assert.deepEqual(await page.evaluate(()=>[globalThis.testPage.state.settings.font,globalThis.testPage.state.settings.systemFont]),[15,'smiley']);
    assert.ok(await page.evaluate(image=>globalThis.testPage.state.settings.chatWallpaper===image,chatWallpaper),'saved wallpaper survived');
    await verifyDesktop();
    await page.getByText(/^(设置|Settings)$/).first().click();
    await page.getByRole('button',{name:/^(退出当前设备|Sign out on this device)$/}).click();
    await click('忘记密码');
    await field('email','sample@example.org');await click('获取验证码');
    await page.locator('output').getByText(/10 分钟/).waitFor();
    assert.ok(await page.locator('section + output').isVisible());
    await field('code',codes.reset);await field('password','x'.repeat(300));await form();
    await page.getByText('操作成功，请登录。').waitFor();
    await field('username',username);await field('password','x'.repeat(300));await form();
    await page.locator('meta[name=snow-account]').waitFor({state:'attached'});
    await verifyDesktop();
    assert.deepEqual(errors,[]);
  }catch(e){console.error(errors.slice(0,8), (await page.locator('body').innerText()).slice(0,200));throw e}
});
