import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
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
