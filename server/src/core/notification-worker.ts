// The service worker never intercepts page requests or stores account data in a cache.
export const notificationWorker=String.raw`
'use strict';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

const send=body=>fetch('/api/accounts/push/receive',{
  method:'POST',mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',
  referrerPolicy:'same-origin',headers:{'Content-Type':'application/json','X-Snow-Push':'1'},
  body:JSON.stringify(body),signal:AbortSignal.timeout(10000)
});
self.addEventListener('push',event=>{
  event.waitUntil((async()=>{
    let ticket;
    try{ticket=event.data?.json()?.ticket;}catch{return;}
    if(typeof ticket!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(ticket))return;
    let response;
    try{response=await send({ticket});}
    catch{
      // A push service can be reachable while the private site is offline.
      return self.registration.showNotification('Snow Phone',{silent:true,tag:'snow-offline'});
    }
    if(response.status!==200)return;
    const {account,category,role,title,body,tag,sound,vibrate}=await response.json();
    if(typeof account!=='string'||typeof body!=='string')return;
    return self.registration.showNotification(title,{
      body,tag:'snow-'+tag,icon:'/snow-phone-icon-192.png',
      ...(sound?{vibrate:vibrate?[150,80,150]:[]}:{silent:true}),
      data:{type:'snow-push-open',account,category,role}
    });
  })());
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const data=event.notification.data;
  event.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const tab=tabs.find(c=>{
      const u=new URL(c.url);
      return u.origin===self.location.origin&&['/','/snow-phone','/nellie'].includes(u.pathname);
    });
    if(tab){
      await tab.focus();
      if(data)tab.postMessage(data);
    }else await self.clients.openWindow(data?'/#snow-push='+encodeURIComponent(JSON.stringify(data)):'/');
  })());
});
self.addEventListener('pushsubscriptionchange',event=>{
  event.waitUntil((async()=>{
    const old=event.oldSubscription;
    if(!old||Notification.permission!=='granted')return;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(old.endpoint));
    const previous=btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    const sub=event.newSubscription||await self.registration.pushManager.subscribe(old.options);
    const response=await send({previous,subscription:sub.toJSON()});
    if(response.status===403&&!event.newSubscription)await sub.unsubscribe();
  })());
});`;
