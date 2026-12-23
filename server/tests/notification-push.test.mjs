import test from 'node:test';
import assert from 'node:assert/strict';
import {createECDH,randomBytes} from 'node:crypto';
import {chmod,mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPushSender,validatePushSubscription} from '../dist/core/notification-push.js';
import {ServiceError} from '../dist/contracts.js';

// Use the locked Web Push library's ECE codec as a synthetic browser. No network client.
const ece=createRequire(import.meta.resolve('web-push'))('http_ece');
const token='x'.repeat(100),site='https://phone.example';
const endpoints=[
  'https://fcm.googleapis.com/fcm/send/prefix:'+token,
  'https://updates.push.services.mozilla.com/wpush/v2/'+token,
  'https://web.push.apple.com/'+token,
  'https://wns2-db5p.notify.windows.com/w/?token='+token+'%2B%2F%3D'
];
function browser(endpoint=endpoints[0]){
  const key=createECDH('prime256v1'),auth=randomBytes(16).toString('base64url');
  const keys={p256dh:key.generateKeys().toString('base64url'),auth};
  return {subscription:{endpoint,keys,expirationTime:null},read:bytes=>JSON.parse(ece.decrypt(bytes,{
    version:'aes128gcm',privateKey:key,authSecret:auth
  }).toString('utf8'))};
}
async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'snow-push-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}
const payload=()=>({ticket:randomBytes(32).toString('base64url')});
const live=()=>true;
const newSignal=()=>new AbortController().signal;
const offline={approveAddress:async()=>{throw Error('No network');},transport:async()=>{throw Error('No network');}};

test('browser subscriptions require an exact HTTPS provider route and canonical keys',()=>{
  const {subscription}=browser();
  for(const endpoint of endpoints){
    const value={...subscription,endpoint,expirationTime:Date.now()+3600000};
    assert.deepEqual(validatePushSubscription(value),value);
  }
  for(const endpoint of [
    'https://localhost/fcm/send/'+token,'https://127.0.0.1/'+token,'http://fcm.googleapis.com/fcm/send/'+token,
    'https://fcm.googleapis.com:8443/fcm/send/'+token,'https://fcm.googleapis.com.example/fcm/send/'+token,
    'https://user@web.push.apple.com/'+token,'https://examplepush.apple.com/'+token,
    'https://updates.push.services.mozilla.com/status','https://fcm.googleapis.com/fcm/send/x',
    'https://fcm.googleapis.com/other/../fcm/send/'+token,endpoints[0]+'?other='+token,
    endpoints[1]+'#part',endpoints[2]+'#',endpoints[3]+'&other=test'
  ])assert.throws(()=>validatePushSubscription({...subscription,endpoint}),/^Error: push_invalid$/);
  const {keys}=subscription;
  for(const patch of [
    {keys:{...keys,auth:keys.auth+'='}},{keys:{...keys,auth:'x'}},
    {keys:{...keys,p256dh:Buffer.alloc(65,4).toString('base64url')}},
    {keys:{...keys,p256dh:'x'}},{expirationTime:-1},{expirationTime:Infinity},{privateKey:'extra'}
  ])assert.throws(()=>validatePushSubscription({...subscription,...patch}),/^Error: push_invalid$/);
});

test('simultaneous initialization and restart share one private VAPID file',async t=>{
  const root=await setup(t);
  const group=await Promise.all(Array.from({length:6},()=>createPushSender(root,site,offline)));
  assert.equal(new Set(group.map(s=>s.publicKey)).size,1);
  assert.deepEqual(Object.keys(group[0]).sort(),['publicKey','send']);
  assert.equal(Buffer.from(group[0].publicKey,'base64url').length,65);
  assert.equal((await createPushSender(root,site,offline)).publicKey,group[0].publicKey);
  assert.deepEqual(await readdir(root),['notification-vapid.json']);
  const file=join(root,'notification-vapid.json');
  if(process.platform!=='win32'){
    assert.equal((await stat(file)).mode&0o777,0o600);
    await chmod(file,0o644);
    await assert.rejects(createPushSender(root,site,offline),/push_key_unavailable/);
    await chmod(file,0o600);
  }
  await writeFile(file,'broken');
  await assert.rejects(createPushSender(root,site,offline),/^Error: push_key_unavailable$/);
  assert.equal(await readFile(file,'utf8'),'broken');
  await assert.rejects(createPushSender(root,'http://phone.example',offline),/push_invalid/);
  await assert.rejects(createPushSender(root,site+'/path',offline),/push_invalid/);
});

test('all four synthetic providers receive a signed, encrypted ticket and no message fields',async t=>{
  const root=await setup(t),requests=[],approved=[];
  const sender=await createPushSender(root,site,{
    approveAddress:async url=>{approved.push(url.href);},
    transport:async(url,input)=>{requests.push({url,input});return new Response(null,{status:201});}
  });
  for(const endpoint of endpoints){
    const {subscription,read}=browser(endpoint);
    const {ticket}=payload(),signal=newSignal();
    const ttl=endpoint===endpoints[0]?30:undefined;
    let active=true;
    assert.equal(await sender.send(subscription,{ticket,other:'omit'},()=>active,signal,ttl),'accepted');
    const {url,input}=requests.at(-1);
    assert.equal(input.method,'POST');
    assert.equal(input.signal,signal);
    assert.equal(input.beforeSend(),true);
    active=false;
    assert.equal(input.beforeSend(),false);
    assert.equal(url.href,endpoint);
    assert.equal(approved.at(-1),url.origin+'/');
    assert.equal(input.headers.TTL,String(ttl??3600));
    assert.equal(input.headers.Urgency,ttl?'high':'normal');
    assert.equal(input.headers['Content-Encoding'],'aes128gcm');
    assert.equal(input.headers['Content-Type'],'application/octet-stream');
    assert.equal(input.headers['X-WNS-Type'],endpoint===endpoints[3]?'wns/raw':undefined);
    assert.ok(input.headers.Authorization.endsWith('k='+sender.publicKey));
    const claims=JSON.parse(Buffer.from(input.headers.Authorization.split('.')[1],'base64url'));
    assert.equal(claims.sub,site);
    assert.equal(claims.aud,url.origin);
    assert.ok(claims.exp*1000>Date.now());
    assert.equal(input.body.includes(ticket),false);
    assert.deepEqual(read(input.body),{ticket});
  }
  assert.equal(requests.length,endpoints.length);
});

test('status mapping distinguishes permanent failures, expired endpoints and transient errors',async t=>{
  const root=await setup(t),{subscription}=browser();
  let result;
  const sender=await createPushSender(root,site,{
    approveAddress:async()=>{},
    transport:async()=>{
      if(result instanceof Error)throw result;
      return new Response(null,{status:result});
    }
  });
  for(const [value,expected] of [
    [200,'accepted'],[202,'accepted'],[204,'accepted'],[404,'expired'],[410,'expired'],
    [302,'failed'],[400,'failed'],[403,'failed'],[413,'failed'],[408,'retry'],[429,'retry'],[503,'retry'],
    [new ServiceError(502,'provider_redirect'),'failed'],[new ServiceError(502,'provider_unreachable'),'retry']
  ]){
    result=value;
    assert.equal(await sender.send(subscription,payload(),live,newSignal()),expected);
  }
});

test('offline guards stop invalid, expired, revoked, aborted and denied dispatches',async t=>{
  const root=await setup(t),{subscription}=browser();
  let approved=0,sent=0,alive=true,deny=false;
  const sender=await createPushSender(root,site,{
    approveAddress:async()=>{
      approved++;
      if(deny)throw new ServiceError(422,'endpoint_forbidden');
      alive=false;
    },
    transport:async()=>{sent++;return new Response(null,{status:201});}
  });
  assert.equal(await sender.send({...subscription,expirationTime:1},payload(),live,newSignal()),'expired');
  assert.equal(await sender.send({...subscription,endpoint:'https://localhost/test'},payload(),live,newSignal()),'failed');
  assert.equal(await sender.send(subscription,{ticket:'x'},live,newSignal()),'failed');
  assert.equal(await sender.send(subscription,payload(),live,newSignal(),-1),'failed');
  assert.equal(await sender.send(subscription,payload(),()=>false,newSignal()),'failed');
  assert.equal(await sender.send(subscription,payload(),live,AbortSignal.abort()),'failed');
  assert.equal(approved,0);
  assert.equal(await sender.send(subscription,payload(),()=>alive,newSignal()),'failed');
  deny=true;
  assert.equal(await sender.send(subscription,payload(),live,newSignal()),'failed');
  assert.equal(approved,2);
  assert.equal(sent,0);
});
