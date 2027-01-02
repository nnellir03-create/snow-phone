import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright';
import {notificationWorker} from '../dist/core/notification-worker.js';

const ticket=()=>randomBytes(32).toString('base64url');
const openData={type:'snow-push-open',account:'synthetic',category:'chat',role:'sample-role'};
async function until(check,label){
  const end=Date.now()+15000;
  do{
    const result=await check();
    if(result)return result;
    await wait(40);
  }while(Date.now()<end);
  assert.fail('Timed out waiting for '+label);
}
function fixture(t){
  const quiet=ticket(),alert=ticket(),offline=ticket(),requests=[];
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(req.url==='/frontend/garden/pool.webp'||req.url.startsWith('/api/v1/business/media?id=')){
      const audio=req.url.endsWith('b');
      const etag='"'+(audio?'b':'a').repeat(64)+'"';
      requests.push([req.url,req.headers['if-none-match']]);
      if(req.headers['x-sp-account']==='denied'||req.headers['x-test-revoked']){res.writeHead(401).end();return;}
      res.writeHead(req.headers['if-none-match']===etag?304:200,{
        'Content-Type':audio?'audio/wav':'image/webp',ETag:etag,'X-SP-Media-Key':Buffer.alloc(32,7).toString('base64')}).end(audio?'voice':'image');
      return;
    }
    if(req.url==='/snow-phone-push.js'){
      res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8'}).end(notificationWorker);
      return;
    }
    if(req.url==='/api/accounts/push/receive'){
      let raw='';
      for await(const chunk of req)raw+=chunk;
      const data=JSON.parse(raw);
      requests.push({method:req.method,headers:req.headers,data});
      if(data.ticket===offline){req.socket.destroy();return;}
      if(![quiet,alert].includes(data.ticket)){res.writeHead(204).end();return;}
      const sound=data.ticket===alert;
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
        account:openData.account,category:openData.category,role:openData.role,
        title:'Snow Phone',body:'Synthetic reminder',sound,vibrate:true,tag:sound?'alert':'quiet'
      }));
      return;
    }
    if(req.url==='/'||req.url==='/snow-phone'){
      res.writeHead(200,{'Content-Type':'text/html','Set-Cookie':'demo=synthetic; HttpOnly; SameSite=Strict; Path=/'})
        .end('<!doctype html><title>Snow Phone fixture</title>');
      return;
    }
    res.writeHead(404).end();
  });
  t.after(()=>{server.close();server.closeAllConnections();});
  return {server,quiet,alert,offline,requests};
}

async function listed(worker,tag){
  return worker.evaluate(async tag=>{
    const items=await globalThis.registration.getNotifications({tag});
    return items.map(n=>({title:n.title,body:n.body,data:n.data,silent:n.silent,vibrate:n.vibrate}));
  },tag);
}

// Synthetic clicks lack OS user activation. Stub only the gesture-gated window methods.
// Keep the production listener, notification.close(), client list and page messaging intact.
async function click(worker,tag){
  return worker.evaluate(async tag=>{
    const scope=globalThis,prototype=scope.WindowClient.prototype;
    const [notification]=await scope.registration.getNotifications({tag});
    const calls=[],focus=prototype.focus;
    try{
      scope.clients.openWindow=async url=>{calls.push(['open',url]);};
      prototype.focus=async function(){calls.push(['focus',this.url]);return this;};
      const event=new Event('notificationclick');
      let done;
      Object.assign(event,{notification,waitUntil:promise=>{done=promise;}});
      scope.dispatchEvent(event);
      await done;
      return calls;
    }finally{
      delete scope.clients.openWindow;
      prototype.focus=focus;
    }
  },tag);
}

// Capture waitUntil for negative cases so assertions cannot run ahead of the handler.
async function simulatedPush(worker,data){
  await worker.evaluate(async data=>{
    let done;
    const event=new globalThis.PushEvent('push',{data});
    Object.defineProperty(event,'waitUntil',{value:promise=>{done=promise;}});
    globalThis.dispatchEvent(event);
    if(!done)throw Error('Push listener was not invoked');
    await done;
  },data);
}

test('device cache reuses static assets and clears only selected media for this account',async t=>{
  const {server,requests}=fixture(t);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(origin);
  await page.evaluate(async()=>{
    await navigator.serviceWorker.register('/snow-phone-push.js');
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  const read=()=>page.evaluate(async()=>{
    const paths=['/frontend/garden/pool.webp',...['a','b'].map(c=>'/api/v1/business/media?id='+c.repeat(64))];
    const result=[];
    for(const url of paths)result.push(await (await fetch(url,{headers:{'X-SP-Account':'synthetic'}})).text());
    return result;
  });
  assert.deepEqual(await read(),['image','image','voice']);
  assert.deepEqual(await page.evaluate(()=>globalThis.caches.keys()),[]);
  await page.evaluate(async()=>{
    for(const kind of ['assets','synthetic.image','synthetic.audio'])await globalThis.caches.open('snow.cache.v1.'+kind);
  });
  requests.length=0;
  assert.deepEqual(await read(),['image','image','voice']);
  assert.equal(await page.evaluate(async()=>{
    const storage=await globalThis.caches.open('snow.cache.v1.synthetic.image');
    const cached=await storage.match('/api/v1/business/media?id='+'a'.repeat(64));
    return !cached.headers.has('X-SP-Media-Key')&&(await cached.text())!=='image';
  }),true);
  await page.reload();
  assert.deepEqual(await read(),['image','image','voice']);
  assert.equal(requests.length,5);
  assert.ok(requests[3][1]&&requests[4][1]);
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/account-data.js',import.meta.url))});
  await page.evaluate(async()=>{
    await (await globalThis.caches.open('snow.cache.v1.other.image')).put('/other',new Response('other'));
    globalThis.document.head.insertAdjacentHTML('beforeend','<meta name="snow-account" content="synthetic">');
    const view=globalThis.document.body;
    const data=globalThis.createAccountData({view,tr:x=>x,icon:()=>'',heading:()=>'',title:()=>'',
      roleOptions:()=>[],isActive:()=>true});
    view.innerHTML=data.data();
    view.onclick=e=>data.click(e.target.closest('button')||e.target);
  });
  const populated=()=>page.evaluate(async()=>{
    const names=[];
    for(const name of await globalThis.caches.keys())if((await (await globalThis.caches.open(name)).keys()).length)names.push(name);
    return names.sort();
  });
  await page.locator('[data-cache-kind=image]').check();
  await page.locator('[data-cache-clear]').click();
  await page.locator('[data-cache-status]').filter({hasText:/已清/}).waitFor({timeout:3000});
  assert.deepEqual(await populated(),
    ['snow.cache.v1.assets','snow.cache.v1.other.image','snow.cache.v1.synthetic.audio']);
  assert.deepEqual(await read(),['image','image','voice']);
  assert.equal(requests[5][1],undefined);
  assert.ok(requests[6][1]);
  assert.equal(await page.evaluate(async()=> (await fetch('/api/v1/business/media?id='+'a'.repeat(64),
    {headers:{'X-SP-Account':'synthetic','X-Test-Revoked':'1'}})).status),401);
  await page.locator('[data-cache-kind=audio]').check();
  await page.locator('[data-cache-kind=assets]').check();
  await page.locator('[data-cache-clear]').click();
  await page.waitForFunction(()=>!globalThis.document.querySelector('[data-cache-kind]:checked'));
  assert.deepEqual(await populated(),
    ['snow.cache.v1.other.image','snow.cache.v1.synthetic.image']);
  assert.deepEqual(await read(),['image','image','voice']);
  assert.equal(requests[8][0],'/frontend/garden/pool.webp');
  assert.ok(requests[9][1]);
  assert.equal(requests[10][1],undefined);
});

test('Chromium Web Push works without an open Snow Phone page',async t=>{
  const {server,quiet,alert,offline,requests}=fixture(t);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  // The headless shell lacks persistent notification support. Use Playwright's locked full Chromium.
  const browser=await chromium.launch({channel:'chromium',headless:true,args:[
    '--disable-background-networking','--disable-system-notifications',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
  ]});
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.grantPermissions(['notifications'],{origin});
  const controller=await context.newPage();
  const cdp=await context.newCDPSession(controller);
  let registrationId,versionId,running;
  const errors=[];
  cdp.on('ServiceWorker.workerErrorReported',({errorMessage})=>errors.push(errorMessage.errorMessage));
  cdp.on('ServiceWorker.workerRegistrationUpdated',({registrations})=>{
    for(const row of registrations)if(row.scopeURL===origin+'/')registrationId=row.registrationId;
  });
  cdp.on('ServiceWorker.workerVersionUpdated',({versions})=>{
    for(const row of versions)if(row.scriptURL===origin+'/snow-phone-push.js'&&row.status==='activated'){
      versionId=row.versionId;
      running=row.runningStatus;
    }
  });
  await cdp.send('ServiceWorker.enable');
  const app=await context.newPage();
  await app.goto(origin);
  const permission=await app.evaluate(async()=>{
    await globalThis.navigator.serviceWorker.register('/snow-phone-push.js',{scope:'/'});
    await globalThis.navigator.serviceWorker.ready;
    return globalThis.Notification.permission;
  });
  assert.equal(permission,'granted');
  await until(()=>registrationId&&versionId&&running==='running','worker activation');
  await app.close();
  assert.deepEqual(context.pages().map(p=>p.url()),['about:blank']);
  await cdp.send('ServiceWorker.stopWorker',{versionId});
  await until(()=>running==='stopped','worker shutdown');
  const deliver=ticket=>cdp.send('ServiceWorker.deliverPushMessage',{origin,registrationId,data:JSON.stringify({ticket})});
  await deliver(quiet);
  await until(()=>running==='running'&&requests.length,'cold push receipt');
  const worker=context.serviceWorkers().find(w=>w.url()===origin+'/snow-phone-push.js');
  assert.ok(worker);

  await t.test('cold delivery uses the device session and displays a silent notification',async()=>{
    const notice=await until(async()=>(await listed(worker,'snow-quiet'))[0],'silent notification');
    assert.equal(requests.length,1);
    const {method,headers,data}=requests[0];
    assert.equal(method,'POST');
    assert.equal(headers.origin,origin);
    assert.equal(headers.cookie,'demo=synthetic');
    assert.equal(headers['x-snow-push'],'1');
    assert.equal(headers['content-type'],'application/json');
    assert.deepEqual(data,{ticket:quiet});
    assert.deepEqual(notice,{title:'Snow Phone',body:'Synthetic reminder',silent:true,vibrate:[],data:openData});
    const opens=await click(worker,'snow-quiet');
    assert.deepEqual(opens,[['open','/#snow-push='+encodeURIComponent(JSON.stringify(openData))]]);
    await until(async()=>!(await listed(worker,'snow-quiet')).length,'notification close');
  });

  await t.test('malformed and expired tickets never display private content',async()=>{
    const before=requests.length;
    await simulatedPush(worker,'malformed');
    await simulatedPush(worker,JSON.stringify({ticket:'invalid'}));
    assert.equal(requests.length,before);
    const expired=ticket();
    await simulatedPush(worker,JSON.stringify({ticket:expired}));
    assert.equal(requests.length,before+1);
    assert.deepEqual(requests.at(-1).data,{ticket:expired});
    assert.deepEqual(await listed(worker),[]);
  });

  await t.test('when the site is offline, only a generic silent notification is shown',async()=>{
    await simulatedPush(worker,JSON.stringify({ticket:offline}));
    const [notice]=await listed(worker,'snow-offline');
    assert.equal(notice.title,'Snow Phone');
    assert.equal(notice.body,'');
    assert.equal(notice.data,null);
    assert.equal(notice.silent,true);
    assert.deepEqual(await click(worker,'snow-offline'),[['open','/']]);
  });

  await t.test('an audible notification targets the existing app and passes only routing information',async()=>{
    const page=await context.newPage();
    await page.goto(origin+'/snow-phone');
    await page.evaluate(()=>globalThis.navigator.serviceWorker.addEventListener('message',event=>{
      globalThis.received=event.data;
    }));
    await deliver(alert);
    const notice=await until(async()=>(await listed(worker,'snow-alert'))[0],'audible notification');
    assert.notEqual(notice.silent,true);
    assert.deepEqual(notice.vibrate,[150,80,150]);
    assert.deepEqual(await click(worker,'snow-alert'),[['focus',page.url()]]);
    await page.waitForFunction(()=>globalThis.received);
    assert.deepEqual(await page.evaluate(()=>globalThis.received),openData);
    await page.close();
  });
  assert.deepEqual(errors,[]);
});
