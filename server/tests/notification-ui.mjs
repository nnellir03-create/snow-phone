import assert from 'node:assert/strict';
import {createECDH,randomBytes} from 'node:crypto';

// The browser's permission and subscription APIs are local doubles. Account requests
// reach Fastify and the last hop to the push service is captured in memory.
export function pushFixture(){
  const endpoint='https://fcm.googleapis.com/fcm/send/'+randomBytes(32).toString('base64url');
  const subscription={endpoint,expirationTime:null,keys:{
    p256dh:createECDH('prime256v1').generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')
  }};
  const sends=[];
  const pushTransport=async(url,request)=>{
    sends.push({url:url.href,method:request.method,length:request.body?.length});
    return new Response(null,{status:201});
  };
  return {subscription,sends,pushTransport};
}

function pushBrowser(subscription){
  const log=[];
  const fake=globalThis.pushFixture={log,permission:'default',answer:'denied',supported:true,ios:false,active:false};
  const manager={
    async getSubscription(){return fake.active?sub:null;},
    async subscribe(options){
      log.push(['subscribe',options.userVisibleOnly,options.applicationServerKey.length]);
      if(fake.fail){fake.fail=false;throw Error('unavailable');}
      fake.active=true;
      return sub;
    }
  };
  const sub={endpoint:subscription.endpoint,toJSON:()=>subscription,
    async unsubscribe(){log.push(['unsubscribe']);fake.active=false;return true;}};
  const registration={pushManager:manager,active:{}};
  const worker=Object.assign(new EventTarget(),{
    async getRegistration(){return registration;},
    async register(path,{scope}){log.push(['register',path,scope]);return registration;},
    ready:Promise.resolve(registration)
  });
  const browser=globalThis.navigator;
  Object.defineProperty(browser,'serviceWorker',{value:worker});
  Object.defineProperty(browser,'userAgent',{get:()=>fake.ios?'iPhone':'Test browser'});
  Object.defineProperty(globalThis,'PushManager',{get:()=>fake.supported?class PushManager{}:undefined});
  Object.defineProperty(globalThis,'Notification',{value:{
    get permission(){return fake.permission;},
    async requestPermission(){
      log.push(['permission',browser.userActivation.isActive]);
      fake.permission=fake.answer;
      return fake.permission;
    }
  }});
}

export async function notificationChecks(main,role,{subscription,sends}){
  const account=await main.locator('meta[name=snow-account]').getAttribute('content');
  const page=await main.context().newPage();
  page.setDefaultTimeout(12000);
  const errors=[],actions=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.addInitScript(pushBrowser,subscription);
  await page.route('**/api/v1/business/notifications',async route=>{
    const request=route.request();
    if((await request.allHeaders())['x-sp-device'])errors.push('unexpected device key');
    actions.push(request.postDataJSON().action);
    await route.fallback();
  });
  const target={type:'snow-push-open',account,role,category:'test'};
  const find=selector=>page.locator(selector);
  const action=key=>find('[data-push-action="'+key+'"]');
  const pref=key=>find('[data-push-pref="'+key+'"]');
  const ready=()=>find('.sp-push[aria-busy=false]').waitFor();
  const read=()=>page.evaluate(()=>globalThis.SnowPhoneModelClient.notifications({action:'state'}));
  const log=()=>page.evaluate(()=>globalThis.pushFixture.log);
  const setup=values=>page.evaluate(values=>Object.assign(globalThis.pushFixture,values),values);
  const click=async button=>{await button.click();await ready();};
  const back=()=>find('.sp-top [data-action=back]').click();
  const open=async()=>{
    await page.getByText(/^(设置|Settings)$/).first().click();
    await find('[data-settings-menu]').click();
    await find('[data-hub-page=notifications]').click();
    await ready();
  };
  const dispatch=patch=>page.evaluate(data=>{
    globalThis.navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{origin:globalThis.location.origin,data}));
  },{...target,...patch});
  try{
    await page.goto(new URL('/#snow-push='+encodeURIComponent(JSON.stringify(target)),main.url()).href);
    await ready();
    assert.equal(new URL(page.url()).hash,'');
    await find('[data-card-preview]').click();
    assert.match(await find('.incoming-card').innerText(),/测试|Test/);
    assert.equal(sends.length,0);
    await find('.incoming-card').click();
    assert.equal(await find('.incoming-card').count(),0);
    const worker=await page.evaluate(async()=>{
      const response=await globalThis.fetch('/snow-phone-push.js');
      return {allowed:response.headers.get('service-worker-allowed'),status:response.status,
        javascript:response.headers.get('content-type')?.includes('javascript'),push:(await response.text()).includes("addEventListener('push'")};
    });
    assert.deepEqual(worker,{allowed:'/',status:200,javascript:true,push:true});
    assert.equal((await read()).enabled,false);
    assert.equal(await action('enable').getAttribute('aria-checked'),'false');
    assert.equal(await pref('preview').getAttribute('aria-checked'),'false');
    assert.deepEqual(await find('.sp-push [data-push-pref]').evaluateAll(rows=>rows.map(r=>r.dataset.pushPref)),
      ['chat','call','sound','vibrate','preview']);
    assert.deepEqual(await log(),[]);
    await page.emulateMedia({colorScheme:'dark'});
    await page.setViewportSize({width:320,height:568});
    assert.ok(await find('#view').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await click(action('enable'));
    assert.equal(await action('enable').isDisabled(),true);
    assert.match(await find('.sp-push-warn').innerText(),/被拒绝|Permission denied/i);
    assert.deepEqual(await log(),[['permission',true]]);
    await setup({ios:true,supported:false});
    await click(find('.sp-push [data-hub-reload]'));
    assert.match(await find('.sp-push-warn').innerText(),/主屏幕|Home Screen/);
    await setup({ios:false});
    await click(find('.sp-push [data-hub-reload]'));
    assert.match(await find('.sp-push-warn').innerText(),/HTTPS/);
    await setup({supported:true,permission:'default',answer:'granted',fail:true});
    await click(find('.sp-push [data-hub-reload]'));
    await back();
    await page.emulateMedia({colorScheme:'light'});
    await page.setViewportSize({width:390,height:844});
    await open();
    assert.deepEqual((await read()).preferences.types,['chat','proactive','call']);
    await click(pref('chat'));
    await click(pref('sound'));
    assert.equal(await pref('vibrate').isDisabled(),true);
    assert.equal(await pref('vibrate').getAttribute('aria-checked'),'false');
    assert.ok(actions.every(name=>name==='state'));
    await click(action('enable'));
    await action('retry').waitFor();
    assert.equal((await read()).enabled,false);
    await click(action('retry'));
    await action('test').waitFor();
    assert.deepEqual((await log()).slice(-2),[['register','/snow-phone-push.js','/'],['subscribe',true,65]]);
    const data=await read();
    assert.equal(data.enabled,true);
    assert.equal(data.preferences.sound,false);
    assert.equal(data.preferences.preview,false);
    assert.deepEqual(data.preferences.types,['call']);
    await click(pref('chat'));
    assert.deepEqual([...(await read()).preferences.types].sort(),['call','chat','proactive']);
    assert.equal(data.preferences.zone,await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone));
    assert.equal(data.preferences.language,await page.locator('html').getAttribute('lang'));
    await click(pref('sound'));
    await click(pref('preview'));
    assert.equal((await read()).preferences.preview,true);
    assert.equal((await read()).preferences.sound,true);
    await back();
    await find('.page-heading .back-key').click();
    await open();
    await action('test').waitFor();
    assert.equal(await pref('preview').getAttribute('aria-checked'),'true');
    await click(action('test'));
    assert.match(await find('.sp-push [role=status]').innerText(),/已接受|accepted/);
    assert.equal(sends.length,1);
    assert.equal(sends[0].url,subscription.endpoint);
    assert.equal(sends[0].method,'POST');
    assert.ok(sends[0].length>0);
    await click(action('disable'));
    assert.equal((await read()).enabled,false);
    assert.equal((await log()).at(-1)[0],'unsubscribe');
    assert.equal((await read()).preferences.types.includes('plugin'),false);
    assert.deepEqual(actions.filter(a=>a!=='state'),['enable','save','save','save','test','disable']);
    await back();
    await find('.page-heading .back-key').click();
    await dispatch({category:'chat',account:'different-account'});
    await dispatch({category:'unsupported'});
    assert.equal(await find('#view.desktop-view').count(),1);
    await dispatch({category:'chat'});
    await find('#chatForm [name=message]').fill('Unsent fixture draft');
    await dispatch({category:'calendar'});
    assert.equal(await find('#chatForm [name=message]').inputValue(),'Unsent fixture draft');
    await find('#chatForm [name=message]').fill('');
    await dispatch({category:'calendar'});
    await find('[data-calendar-event]').first().waitFor();
    assert.deepEqual(errors,[]);
  }finally{
    await page.close();
  }
}
