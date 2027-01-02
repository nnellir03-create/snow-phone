// Only bundled assets and complete, account-bound media reads participate in caching.
export const notificationWorker=String.raw`
'use strict';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

const cachePrefix='snow.cache.v1.';
const asset=/^\/(?:frontend\/garden\/[a-z0-9]+\.(?:webp|mp3)|ai\/amber\/(?:bar-scene-view|spirit-\d+)\.jpg|snow-phone-icon-(?:180|192|512)\.png)$/;
async function mediaKey(response){
  const raw=Uint8Array.from(atob(response.headers.get('X-SP-Media-Key')||''),c=>c.charCodeAt(0));
  return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
}
async function cachedMedia(request,account){
  const url=request.url;
  const kinds=account?[account+'.image',account+'.audio']:['assets'];
  let hit,store;
  const targets=new Map();
  try{
    for(const kind of kinds){
      const name=cachePrefix+kind;
      if(!await caches.has(name))continue;
      const bucket=await caches.open(name);
      targets.set(kind,bucket);
      if(!hit){store=bucket;hit=await store.match(url);}
    }
  }catch{return fetch(request,{cache:'no-store'});}
  if(!targets.size)return fetch(request);
  if(hit&&!account)return hit;
  const headers=new Headers(request.headers);
  if(account)headers.set('X-SP-Cache','1');
  if(hit)headers.set('If-None-Match',hit.headers.get('ETag'));
  let response=await fetch(request,{headers,cache:'no-store'});
  if(hit&&response.status===304){
    try{
      const bytes=new Uint8Array(await hit.arrayBuffer());
      const body=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await mediaKey(response),bytes.slice(12));
      return new Response(body,{headers:hit.headers});
    }catch{
      headers.delete('If-None-Match');
      response=await fetch(request,{headers,cache:'no-store'});
    }
  }
  if(hit&&[404,410].includes(response.status))await store.delete(url).catch(()=>{});
  const type=response.headers.get('Content-Type')||'';
  const kind=type.split('/')[0];
  if(response.status!==200||response.redirected||!['image','audio'].includes(kind))return response;
  const etag=response.headers.get('ETag');
  if(account&&!/^"[a-f0-9]{64}"$/.test(etag))return response;
  try{
    // Store only the URL and media bytes, never session, device or CSRF headers.
    // Keep the original handle. Deleting the bucket detaches all pending writes.
    const target=targets.get(account?account+'.'+kind:'assets');
    if(!target)return response;
    let body;
    if(account){
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},await mediaKey(response),await response.clone().arrayBuffer());
      body=new Blob([iv,encrypted]);
    }else body=response.clone().body;
    const copy=new Response(body,{headers:{'Content-Type':type,'X-Content-Type-Options':'nosniff',
      'Cache-Control':'no-store',...(etag?{ETag:etag}:{})}});
    await target.put(url,copy);
  }catch{/* Quota or storage restrictions must not block playback. */}
  return response;
}
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==self.location.origin||req.headers.has('Range')||
     req.headers.has('If-None-Match')||req.cache==='no-store')return;
  if(asset.test(url.pathname)&&!url.search)event.respondWith(cachedMedia(req,null));
  else if(url.pathname==='/api/v1/business/media'&&/^\?id=[a-f0-9]{64}$/.test(url.search)){
    const account=req.headers.get('X-SP-Account');
    if(account&&/^[a-zA-Z0-9-]{1,64}$/.test(account))event.respondWith(cachedMedia(req,account));
  }
});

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
