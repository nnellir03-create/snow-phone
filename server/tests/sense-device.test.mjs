import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {registerAccounts} from '../dist/core/accounts.js';
import {SenseAccess} from '../dist/core/sense.js';
import {SenseDevice} from '../dist/core/sense-device.js';
import {SenseJournal,day} from '../dist/core/sense-store.js';

const origin='https://phone.example',host='phone.example';
const now=Date.UTC(2026,0,5,12),minute=60_000;
const body=(at,heartRate)=>({kind:'body',source:'xiaomi',at,data:{heartRate}});
const active=()=>true;

function fixture(t){
  t.mock.timers.enable({apis:['Date'],now});
  return serve(t,':memory:');
}
function serve(t,file,transport=async()=>assert.fail('Unexpected provider request')){
  const app=Fastify(),mail=new Map();
  t.after(()=>app.close());
  const accounts=registerAccounts(app,{file,origin,
    deliver:async(email,purpose,code)=>{mail.set(purpose+email,code)}});
  const hub=accounts.registerSense(transport);
  // In the gateway this handler is attached to the authenticated account's application.
  app.post('/test/manage',async(req,reply)=>{
    const owner=accounts.identify(req);
    if(!owner)return reply.code(401).send({ok:false});
    return hub.manage(owner,req.body.action,req);
  });
  async function post(url,payload,headers={},status=200){
    const res=await app.inject({method:'POST',url,headers:{origin,host,...headers},payload});
    assert.equal(res.statusCode,status,url);
    return res;
  }
  const account=(op,input,cookie,status)=>post('/api/accounts/'+op,input,cookie?{cookie}:{},status);
  const manage=async(cookie,action)=>(await post('/test/manage',{action},{cookie})).json();
  const companion=async(op,input,token,status,headers)=>(await post('/api/sense/'+op,input,
    {...token&&{'x-sp-sense':token},...headers},status)).json();
  async function register(username){
    const email=username+'@example.org',password=randomUUID();
    await account('code',{email,purpose:'register'});
    await account('register',{username,email,password,code:mail.get('register'+email)});
    const login=async current=> (await account('login',{username,password},current)).headers['set-cookie'].split(';')[0];
    const cookie=await login();
    const {id}= (await account('state',{},cookie)).json();
    const reset=async()=>{
      await account('code',{email,purpose:'reset'});
      await account('reset',{email,password:randomUUID(),code:mail.get('reset'+email)});
    };
    return {id,cookie,login,reset};
  }
  const pair=async cookie=>{
    const {code}=await manage(cookie,'pairing');
    const {token}=await companion('pair',{code});
    assert.match(token,/^[\w-]{43}$/);
    return token;
  };
  return {app,hub,account,register,pair,post,manage,companion,close:()=>app.close()};
}

test('a paired companion alone can report a location but cannot start external lookups',async t=>{
  const calls=[];
  const {register,pair,companion,manage}=serve(t,':memory:',async url=>{
    calls.push(url.hostname);
    return new Response(null,{status:503});
  });
  const {cookie}=await register('offlinefix');
  const token=await pair(cookie);
  const fix={latitude:1,longitude:2,accuracy:12,at:Date.now(),place:'Synthetic park',moving:false};
  await companion('sync',{samples:[],fix},token);
  assert.deepEqual(calls,[]);
  assert.equal((await manage(cookie,'summary')).records.location[0].data.place,fix.place);
});

test('only authenticated pages start passive enrichment, and leaving lets the accepted lookup finish', {timeout:10000},async t=>{
  const calls=[],started=Promise.withResolvers(),finish=Promise.withResolvers();
  const {app,hub,register,pair,post,companion}=serve(t,':memory:',async(url,{signal})=>{
    calls.push(signal);
    started.resolve();
    return finish.promise;
  });
  const {cookie,id}=await register('watchfix');
  const route='/api/accounts/sense-page',headers={cookie,'x-sp-account':id};
  assert.equal((await post(route,{},headers)).json().paired,false);
  const token=await pair(cookie);
  await post(route,{},{cookie},403);
  await post(route,{}, {...headers,'x-sp-account':'other'},409);
  await post(route,{extra:true},headers,403);
  const address=await app.listen({host:'127.0.0.1',port:0});
  const device=hub.find(id);
  const {request}=await import('node:http');
  async function open(){
    const ready=Promise.withResolvers(),closed=Promise.withResolvers();
    const watch=device.watch.bind(device);
    const spy=t.mock.method(device,'watch',(signal,valid)=>{
      watch(signal,valid);
      signal.addEventListener('abort',closed.resolve,{once:true});
      ready.resolve();
    });
    const req=request(address+route,{method:'POST',headers:{...headers,host,origin,'content-type':'application/json'}});
    req.on('error',ready.reject);
    req.on('response',res=>ready.reject(Error(String(res.statusCode))));
    req.end('{}');
    await ready.promise;
    spy.mock.restore();
    return ()=>{req.destroy();return closed.promise};
  }
  const a=await open(),b=await open();
  const sync=companion('sync',{samples:[],fix:{latitude:1,longitude:2,accuracy:10,at:Date.now()}},token);
  await started.promise;
  await a();
  assert.equal(calls[0].aborted,false);
  await b();
  assert.equal(calls[0].aborted,false);
  finish.resolve(new Response(null,{status:503}));
  await sync;
  await device.sync({samples:[],fix:{latitude:4,longitude:5,accuracy:10,at:Date.now()}},active);
  assert.equal(calls.length,1);
  const c=await open();
  const inFlight=device.sync({samples:[],fix:{latitude:7,longitude:8,accuracy:10,at:Date.now()}},active);
  assert.equal(calls.length,2);
  assert.equal(calls[1].aborted,false);
  device.close();
  assert.equal(calls[1].aborted,true);
  await c();
  await inFlight;
});

test('sense pairing requires a current account session, an unused five-minute code and a native request',async t=>{
  const {register,manage,companion,post}=fixture(t);
  const {cookie}=await register('pairtest');
  await post('/test/manage',{action:'pairing'},{},401);
  assert.deepEqual(await manage(cookie,'status'),{paired:false});
  const old=await manage(cookie,'pairing');
  assert.equal(old.until,now+5*minute);
  const {code}=await manage(cookie,'pairing');
  await companion('pair',{code:old.code},null,401);
  for(const headers of [{origin:'https://other.example'},{host:'other.example'},{cookie},
    {'sec-fetch-site':'same-origin'},{'content-type':'text/plain'}]){
    await companion('pair',{code},null,403,headers);
  }
  await companion('pair',{code,owner:'not accepted'},null,400);
  t.mock.timers.tick(5*minute);
  await companion('pair',{code},null,401);
  const fresh=await manage(cookie,'pairing');
  const {token}=await companion('pair',{code:fresh.code});
  await companion('pair',{code:fresh.code},null,401);
  await companion('sync',{samples:[]},null,401);
  await companion('sync',{samples:[]},token,403,{cookie});
  await post('/api/accounts/state',{}, {'x-sp-sense':token},401);
  await post('/test/manage',{action:'unpair'},{'x-sp-sense':token},401);
  assert.deepEqual(await manage(cookie,'status'),{paired:true,ready:[],online:false});
});

test('Closing the browser and signing back in keeps an existing Xiaomi pairing and rotates only the web session',async t=>{
  const {hub,register,manage,account,companion,pair}=fixture(t);
  const a=await register('reopen');
  const token=await pair(a.cookie);
  const device=hub.find(a.id);
  // The companion continues to sync while the web page is closed.
  t.mock.timers.tick(30*minute);
  await companion('sync',{samples:[body(Date.now(),73)]},token);
  const {code}=await manage(a.cookie,'pairing');
  const next=await a.login(a.cookie);
  await account('state',{},a.cookie,401);
  await companion('pair',{code},null,401);
  assert.equal((await manage(next,'status')).paired,true);
  assert.equal(hub.find(a.id),device);
  assert.equal((await manage(next,'summary')).records.body[0].data.heartRate,73);
  const latest=await a.login(next);
  t.mock.timers.tick(minute);
  await companion('sync',{samples:[body(Date.now(),77)]},token);
  assert.equal((await manage(latest,'summary')).records.body[0].data.heartRate,77);
  await account('logout',{},latest);
  await companion('sync',{samples:[]},token,401);
});

test('Reauthentication cannot inherit another account’s pairing or revive an expired binding',async t=>{
  const {register,manage,companion,pair}=fixture(t);
  const a=await register('first'),b=await register('second');
  const first=await pair(a.cookie);
  const switched=await b.login(a.cookie);
  assert.deepEqual(await manage(switched,'status'),{paired:false});
  await companion('sync',{samples:[]},first,401);
  const second=await pair(switched);
  t.mock.timers.tick(366*day);
  const renewed=await b.login(switched);
  assert.deepEqual(await manage(renewed,'status'),{paired:false});
  await companion('sync',{samples:[]},second,401);
});

test('sense journals and device credentials are isolated across owners, replacements and revoked sessions',async t=>{
  const {hub,register,manage,account,companion,pair}=fixture(t);
  const a=await register('alice'),b=await register('bobby');
  const otherSession=await a.login();
  const one=await pair(a.cookie),two=await pair(b.cookie);
  const journal=hub.find(a.id).journal;
  await companion('sync',{samples:[body(now,73)]},one);
  await companion('sync',{samples:[body(now,95)]},two);
  assert.equal(journal.read('body',24,false)[0].data.heartRate,73);
  assert.equal(hub.find(b.id).journal.read('body',24,false)[0].data.heartRate,95);
  assert.equal((await manage(otherSession,'summary')).records.body[0].data.heartRate,73);
  assert.equal((await manage(b.cookie,'summary')).records.body[0].data.heartRate,95);
  const next=await pair(a.cookie);
  await companion('sync',{samples:[]},one,401);
  assert.deepEqual(journal.read('body',24,false),[]);
  assert.deepEqual((await manage(otherSession,'status')).ready,[]);
  assert.deepEqual((await manage(otherSession,'summary')).records.body,[]);
  const code=(await manage(a.cookie,'pairing')).code;
  await account('logout',{},a.cookie);
  await companion('pair',{code},null,401);
  await companion('sync',{samples:[]},next,401);
  assert.deepEqual(await manage(otherSession,'status'),{paired:false});
  const linked=await pair(otherSession);
  await a.reset();
  await companion('sync',{samples:[]},linked,401);
  assert.equal(hub.find(a.id),undefined);
  assert.deepEqual((await manage(b.cookie,'status')).ready,['body']);
  await companion('unpair',{},two);
  assert.deepEqual(await manage(b.cookie,'status'),{paired:false});
  await companion('sync',{samples:[]},two,401);
});

test('The dashboard reads only the signed-in owner’s existing observations without polling or consuming events',async t=>{
  const {hub,register,account,pair,companion}=fixture(t);
  const {id,cookie}=await register('dashboard');
  const app=Fastify();
  t.after(()=>app.close());
  app.setErrorHandler((error,_,reply)=>reply.code(error.status??500).send({ok:false}));
  const access=new SenseAccess(hub,id,{},active);
  access.register(app,{authorize:req=>assert.equal(req.headers.origin,origin)});
  const summary=async(headers={cookie},extra={},status=200)=>{
    const response=await app.inject({method:'POST',url:'/api/v1/b2/sense',
      headers:{origin,...headers},payload:{action:'summary',...extra}});
    assert.equal(response.statusCode,status);
    return response.json();
  };
  const empty={paired:false,online:false,ready:[],records:{body:[],sleep:[],activity:[],location:[],weather:[]}};
  assert.deepEqual(await summary(),empty);
  const token=await pair(cookie);
  await summary({'x-sp-sense':token},{},403);
  await summary({cookie},{owner:'other'},400);
  const readings=Array.from({length:16},(_,i)=>body(now-i*minute,72+i));
  await companion('sync',{samples:[...readings,{kind:'sleep',source:'xiaomi',at:now-3*minute,data:{napMinutes:25}}]},token);
  const journal=hub.find(id).journal;
  const result=await summary();
  assert.equal(result.paired,true);
  assert.equal(result.online,false);
  assert.equal(result.latest,now);
  assert.deepEqual(result.ready,['body','sleep']);
  assert.deepEqual(result.records.body,readings.map(({at,source,data})=>({measuredAt:new Date(at).toISOString(),source,data})));
  assert.deepEqual(result.records.sleep[0].data,{napMinutes:25});
  assert.equal(journal.request,undefined);
  assert.deepEqual(await journal.decide('example',async events=>events.map(e=>e.reason)),['nap_recorded']);
  t.mock.timers.tick(day);
  assert.deepEqual(await summary(),{...empty,paired:true});
  await account('logout',{},cookie);
  await summary({cookie},{},403);
});

test('A paired companion can replay daily reports after the account service restarts',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const root=mkdtempSync(join(tmpdir(),'sp-sense-')),file=join(root,'accounts.sqlite');
  try{
    const first=serve(t,file);
    const {cookie}=await first.register('restart');
    const token=await first.pair(cookie);
    const samples=[
      {kind:'body',source:'xiaomi',at:now,data:{heartRate:71,spo2:98}},
      {kind:'activity',source:'xiaomi',at:now-minute,data:{steps:0}},
      {kind:'sleep',source:'xiaomi',at:now-10*minute,data:{sleepMinutes:405}}
    ];
    await first.companion('sync',{samples},token);
    const initial=await first.manage(cookie,'summary');
    assert.equal(initial.records.sleep[0].data.sleepMinutes,405);
    assert.equal(initial.records.activity[0].data.steps,0);
    await first.close();
    const second=serve(t,file);
    const empty=await second.manage(cookie,'summary');
    assert.equal(empty.paired,true);
    assert.deepEqual(empty.ready,[]);
    await second.companion('sync',{samples},token);
    assert.deepEqual(await second.manage(cookie,'summary'),initial);
  }finally{
    t.after(()=>rmSync(root,{recursive:true,force:true}));
  }
});

test('A full sense journal keeps late Xiaomi steps and main sleep beside frequent body readings',()=>{
  let clock=now;
  const journal=new SenseJournal(()=>clock);
  const steps={kind:'activity',source:'xiaomi',at:now-10*60*minute,data:{steps:3500}};
  const sleep={kind:'sleep',source:'xiaomi',at:now-12*60*minute,data:{sleepMinutes:405}};
  journal.add(steps);
  journal.add(sleep);
  for(let i=0;i<2048;i++)journal.add({kind:'body',source:'xiaomi',at:now-i*15000,data:{heartRate:71,spo2:98}});
  journal.add({kind:'activity',source:'xiaomi',at:now,data:{calories:205}});
  journal.add({kind:'sleep',source:'xiaomi',at:now,data:{napMinutes:20}});
  journal.add({kind:'activity',source:'phone',at:now,data:{steps:123}});
  const daily=()=>[journal.summary().records.activity.find(r=>r.data.steps!=null)?.data.steps,
    journal.summary().records.sleep.find(r=>r.data.sleepMinutes!=null)?.data.sleepMinutes];
  assert.deepEqual(daily(),[3500,405]);
  journal.add({...steps,at:steps.at+minute,data:{steps:3600}});
  journal.add({...sleep,at:sleep.at+minute,data:{sleepMinutes:415}});
  journal.add(steps);
  journal.add(sleep);
  assert.deepEqual(daily(),[3600,415]);
  const {records}=journal.summary();
  assert.deepEqual(records.body[0].data,{heartRate:71,spo2:98});
  assert.ok(Object.values(records).flat().length<=2048);
  clock+=4*60*minute;
  assert.deepEqual(daily(),[undefined,415]);
  clock+=8*60*minute+minute;
  assert.deepEqual(daily(),[undefined,undefined]);
});

test('Only current Beijing-day Xiaomi steps are visible, including zero and independent workout fields',async()=>{
  let clock=Date.UTC(2026,0,5,15,59,59);
  const journal=new SenseJournal(()=>clock);
  const add=(source,at,data)=>journal.add({kind:'activity',source,at,data});
  add('xiaomi',clock-minute,{steps:5});
  add('xiaomi',clock,{steps:3500,calories:240});
  assert.equal(journal.summary().records.activity[0].data.steps,3500);
  clock+=1000;
  assert.deepEqual(journal.summary().records.activity,[]);
  assert.deepEqual(journal.read('activity',24,false).map(r=>r.data),[{calories:240}]);
  assert.equal(await journal.decide('role',()=>assert.fail('Yesterday’s steps triggered a contact')),undefined);
  add('xiaomi',clock-100,{steps:6200});
  add('xiaomi',clock,{steps:0,distanceMeters:0});
  clock+=minute;
  add('phone',clock,{steps:734,workout:'Test',workoutMinutes:10});
  clock+=minute;
  add('phone',clock,{steps:4500});
  assert.deepEqual(journal.summary().records.activity.map(r=>r.data),[
    {workout:'Test',workoutMinutes:10},{steps:0,distanceMeters:0}
  ]);
  assert.deepEqual(journal.read('activity',24,true).map(r=>r.data),[
    {workout:'Test',workoutMinutes:10},{steps:0,distanceMeters:0},{calories:240}
  ]);
  assert.deepEqual(await journal.decide('role',async events=>events.map(e=>e.data)),[{workout:'Test',workoutMinutes:10}]);
});

test('sense sync validates the complete batch, limits retries and filters observations by measurement time',async t=>{
  const {hub,register,manage,pair,companion}=fixture(t);
  const {id,cookie}=await register('datauser'), token=await pair(cookie);
  const journal=hub.find(id).journal,reading=body(now-4*minute,73);
  for(const invalid of [
    {samples:[reading,{...reading,data:{heartRate:301}}]},
    {samples:Array(65).fill(reading)},
    {samples:[{...reading,source:'unknown'}]},
    {samples:[{...reading,data:{heartRate:90,note:'unexpected'}}]},
    {samples:[],fix:{at:now,latitude:99,longitude:0,accuracy:5}},
    {samples:[reading,body(now+minute+1,74)]}
  ])await companion('sync',invalid,token,400);
  assert.deepEqual(journal.read('body',24,false),[]);
  t.mock.timers.tick(1000);
  const sleep={kind:'sleep',source:'xiaomi',at:now-2*minute,
    data:{sleepStart:now-day,sleepEnd:now-2*minute,sleepMinutes:400,sleepScore:87}};
  const input={samples:[reading,reading,body(now-day,72),sleep]};
  assert.deepEqual(await companion('sync',input,token),{ok:true});
  await companion('sync',input,token,429);
  await companion('sync',{...input,liveId:randomUUID()},token,409);
  t.mock.timers.tick(1000);
  await companion('sync',input,token);
  assert.deepEqual(journal.read('body',24,false),
    [{source:'xiaomi',measuredAt:new Date(reading.at).toISOString(),ageMinutes:4,data:{heartRate:73}}]);
  assert.deepEqual(journal.read('sleep',24,true)[0].data,{sleepEnd:sleep.at,sleepMinutes:400,sleepScore:87});
  assert.deepEqual(await manage(cookie,'status'),{paired:true,ready:['body','sleep'],latest:sleep.at,online:false});
  t.mock.timers.tick(day);
  assert.deepEqual((await manage(cookie,'status')).ready,[]);
  assert.deepEqual(journal.read('sleep',24,false),[]);
});

for(const kind of ['heart','location'])test('last page withdraws a shared live '+kind+' request before the next device poll',async t=>{
  const journal=new SenseJournal();
  t.after(()=>journal.close());
  const device=new AbortController(),a=new AbortController(),b=new AbortController();
  const online=journal.poll(device.signal);
  device.abort();
  await online;
  const first=journal.refresh(kind,a.signal),second=journal.refresh(kind,b.signal);
  const pending=journal.request;
  assert.equal(pending.kind,kind);
  a.abort();
  assert.equal(journal.request,pending);
  b.abort();
  assert.equal(journal.request,undefined);
  const next=journal.refresh(kind,new AbortController().signal);
  const request=await journal.poll(new AbortController().signal);
  assert.notEqual(request.id,pending.id);
  journal.complete(pending.id,now-1);
  assert.equal(journal.request,request);
  journal.complete(request.id,now);
  assert.deepEqual(await Promise.all([first,second,next]),[undefined,undefined,now]);
});

test('sense poll delivers just the pending request, matches the live reply once and cancels on unpair',async t=>{
  const {hub,register,pair,manage,companion}=fixture(t);
  const {id,cookie}=await register('polluser'),token=await pair(cookie);
  const journal=hub.find(id).journal,signal=new AbortController().signal;
  await journal.refresh('heart',signal);
  assert.equal(journal.request,undefined);
  // Observe the real poll opening without sleeping or changing its 20-second timeout.
  const opened=Promise.withResolvers(),poll=journal.poll.bind(journal);
  t.mock.method(journal,'poll',signal=>{
    const pending=poll(signal);
    opened.resolve();
    return pending;
  });
  const message=companion('poll',{},token);
  await opened.promise;
  await companion('poll',{},token,409);
  const first=journal.refresh('heart',signal),same=journal.refresh('heart',signal);
  const {request}=await message;
  assert.equal(request.kind,'heart');
  assert.deepEqual(Object.keys(request).sort(),['id','kind']);
  await companion('sync',{samples:[],liveId:randomUUID()},token,409);
  assert.equal(journal.request.id,request.id);
  const answer={samples:[{...body(now,81),source:'ble'}],liveId:request.id};
  await companion('sync',answer,token);
  await Promise.all([first,same]);
  assert.equal(journal.request,undefined);
  assert.equal(journal.read('body',1,true)[0].data.heartRate,81);
  await companion('sync',answer,token,409);
  const waiting=journal.refresh('location',signal);
  assert.equal((await companion('poll',{},token)).request.kind,'location');
  await manage(cookie,'unpair');
  await waiting;
  assert.equal(journal.request,undefined);
  assert.deepEqual(journal.read('body',24,false),[]);
  await companion('poll',{},token,401);
});

test('closing the last live location caller during coordinate conversion prevents a follow-up request',async t=>{
  const calls=[],converted=Promise.withResolvers();
  const phone=new SenseDevice('fixture',async(url,{signal})=>{
    calls.push({path:url.pathname,signal});
    if(url.pathname.endsWith('/convert'))return converted.promise;
    return new Response(null,{status:503});
  },'synthetic');
  t.after(()=>phone.journal.close());
  const a=new AbortController(),b=new AbortController();
  const poll=phone.journal.poll(new AbortController().signal);
  const first=phone.journal.refresh('location',a.signal),second=phone.journal.refresh('location',b.signal);
  const {id}=await poll;
  const fix={latitude:1,longitude:2,accuracy:25,at:Date.now(),moving:false};
  const result=phone.sync({liveId:id,fix,samples:[]},active);
  a.abort();
  assert.equal(calls[0].signal.aborted,false);
  b.abort();
  converted.resolve(Response.json({status:'1',locations:'2,1'}));
  await Promise.all([first,second,result]);
  assert.deepEqual(calls.map(c=>c.path),['/v3/assistant/coordinate/convert','/v1/forecast']);
  assert.ok(calls.every(c=>c.signal.aborted));
  assert.deepEqual(phone.journal.read('location',24,true),[]);
});

test('sense place and weather use bounded mock provider data and keep exact coordinates out of the journal',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const calls=[];
  const transport=async(url,options)=>{
    calls.push({url,method:options.method});
    if(url.pathname==='/v3/assistant/coordinate/convert')return Response.json({status:'1',locations:'20.1,10.2'});
    if(url.pathname==='/v3/geocode/regeo')return Response.json({status:'1',regeocode:{
      addressComponent:{city:'云城',district:'星区',streetNumber:{street:'春路'}},
      pois:[{name:'公园'},{name:'<invalid>'},{name:'图书馆'},{name:'书店'},{name:'不应出现'}]}});
    return Response.json({timezone:'UTC',current:{time:'2026-01-05T12:15',temperature_2m:16,weather_code:61},
      hourly:{time:['2026-01-05T12:00'],temperature_2m:[16],weather_code:[61],precipitation_probability:[75]}});
  };
  const phone=new SenseDevice('fixture',transport,'synthetic');
  phone.watch(new AbortController().signal,active);
  const fix={latitude:10.123456,longitude:20.654321,accuracy:7.5,moving:false,at:now};
  const response=await phone.sync({fix,samples:[]},active);
  const places=calls.filter(c=>c.url.hostname==='restapi.amap.com');
  const forecast=calls.find(c=>c.url.hostname==='api.open-meteo.com');
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.method==='GET'&&c.url.protocol==='https:'));
  assert.equal(places[0].url.searchParams.get('locations'),'20.654321,10.123456');
  assert.equal(places[1].url.searchParams.get('location'),'20.1,10.2');
  assert.equal(forecast.url.searchParams.get('latitude'),'10.12');
  assert.equal(forecast.url.searchParams.get('longitude'),'20.65');
  assert.ok(!forecast.url.searchParams.has('key'));
  const place='云城 星区 春路 · Nearby: 公园, 图书馆, 书店';
  const weather={condition:'Light rain',temperatureC:16,precipitationProbabilityPercent:75};
  assert.equal(response.place,place);
  assert.deepEqual(response.weather,weather);
  assert.deepEqual(phone.journal.read('location',24,true)[0].data,{place,moving:false,accuracyMeters:8});
  assert.deepEqual(phone.journal.read('weather',24,true)[0].data,weather);
  const snapshot=phone.journal.summary();
  assert.deepEqual(snapshot.records.location[0].data,{place,moving:false,accuracyMeters:8});
  assert.deepEqual(snapshot.records.weather[0].data,weather);
  assert.doesNotMatch(JSON.stringify(snapshot),/latitude|longitude|10\.123456|20\.654321/);
  await phone.sync({fix,samples:[]},active);
  assert.equal(calls.length,3);
  assert.equal(phone.journal.read('weather',24,false).length,1);
});

test('stale locations never refresh weather and unavailable providers leave authorized device labels intact',async()=>{
  const calls=[];
  const phone=new SenseDevice('fixture',async url=>{calls.push(url.hostname);return new Response(null,{status:503})});
  phone.watch(new AbortController().signal,active);
  const fix={latitude:1,longitude:2,accuracy:10,place:'合成地点',at:Date.now()-day};
  await phone.sync({fix,samples:[]},active);
  assert.deepEqual(phone.journal.read('location',24,false),[]);
  await phone.sync({fix:{...fix,at:Date.now()-31*minute},samples:[]},active);
  assert.deepEqual(calls,[]);
  assert.equal(phone.journal.read('location',24,true)[0].data.place,fix.place);
  const result=await phone.sync({fix:{...fix,at:Date.now()},samples:[]},active);
  assert.deepEqual(calls,['api.open-meteo.com']);
  assert.equal(result.weather,undefined);
  assert.equal(result.place,fix.place);
  assert.deepEqual(phone.journal.read('weather',24,false),[]);
});

test('an unpaired device discards the pending provider response',async()=>{
  const waiting=Promise.withResolvers();
  const phone=new SenseDevice('fixture',()=>waiting.promise);
  phone.watch(new AbortController().signal,active);
  let valid=true;
  const sync=phone.sync({samples:[],fix:{latitude:1,longitude:2,at:Date.now(),accuracy:4,place:'test'}},()=>valid);
  valid=false;
  waiting.resolve(Response.json({timezone:'UTC',current:{time:'2026-01-05T12:00',temperature_2m:18,weather_code:0}}));
  await assert.rejects(sync,{code:'device_unpaired'});
  assert.deepEqual(phone.journal.status().ready,[]);
});

test('sense changes coalesce by reason and are consumed once per role even when contact is skipped',async()=>{
  let clock=now;
  const journal=new SenseJournal(()=>clock);
  const steps=(at,steps)=>({kind:'activity',at,source:'xiaomi',data:{steps}});
  const place=(at,place)=>({kind:'location',at,source:'phone',data:{place,moving:false}});
  for(const row of [steps(now-5*minute,200),steps(now-4*minute,2300),steps(now-3*minute,4900),
    place(now-2*minute,'first'),place(now-minute,'second'),place(now-minute,'second')])journal.add(row);
  const gate=Promise.withResolvers();
  const first=journal.decide('alice',async(events,valid)=>{
    assert.equal(valid(),true);
    assert.deepEqual(events.map(e=>e.reason),['place_changed','walking_increased']);
    assert.equal(events[0].data.place,'second');
    await gate.promise;
    return 'skip';
  });
  assert.equal(await journal.decide('alice',()=>assert.fail('parallel decision')),undefined);
  gate.resolve();
  assert.equal(await first,'skip');
  assert.equal(await journal.decide('alice',()=>assert.fail('already considered')),undefined);
  assert.equal(await journal.decide('bob',async events=>events.length),2);
  assert.equal(await journal.decide('later',async(_,valid)=>{
    clock+=day;
    assert.equal(valid(),false);
    return 'expired';
  }),undefined);
  assert.deepEqual(journal.status().ready,[]);
});

test('A truncated sense batch handles only selected reasons and their older duplicates per role',async()=>{
  const journal=new SenseJournal(()=>now);
  let at=now-20*minute;
  const add=(kind,data)=>{at+=minute;journal.add({kind,source:'phone',at,data});};
  add('location',{place:'Earlier'});
  add('sleep',{sleepMinutes:420});
  add('sleep',{sleepStart:now-18*minute});
  add('sleep',{sleepEnd:now-16*minute,sleepMinutes:420});
  add('sleep',{sleepEnd:now-15*minute,sleepMinutes:280});
  add('sleep',{napMinutes:20});
  add('activity',{workout:'Walk'});
  add('activity',{workoutMinutes:20});
  add('weather',{condition:'Clear',temperatureC:22});
  add('weather',{condition:'Rain',temperatureC:22});
  add('weather',{condition:'Rain',temperatureC:14});
  add('location',{place:'Later'});
  add('location',{moving:true});
  const checked=[];
  assert.equal(journal.due('a',0,id=>{checked.push(id);return false}),true);
  assert.equal(checked.length,8);
  const batch=role=>journal.decide(role,async events=>events.map(e=>e.reason));
  const first=['started_moving','place_changed','temperature_dropped','rain_started','workout_recorded',
    'workout_started','nap_recorded','short_sleep_recorded'];
  const rest=['sleep_ended','sleep_started','sleep_summary'];
  assert.deepEqual(await batch('a'),first);
  assert.deepEqual(await batch('a'),rest);
  assert.equal(await batch('a'),undefined);
  await assert.rejects(journal.decide('b',async events=>{
    assert.deepEqual(events.map(e=>e.reason),first);
    throw Error('Unknown delivery');
  }),/Unknown delivery/);
  assert.deepEqual(await batch('b'),rest);
  assert.equal(await batch('b'),undefined);
});

test('An unknown sense outcome is never replayed by repeated checks or a second tab',async()=>{
  let clock=now;
  const journal=new SenseJournal(()=>clock);
  const place=name=>journal.add({kind:'location',source:'phone',at:clock,data:{place:name}});
  place('One');
  const gate=Promise.withResolvers();
  const seen=[];
  const run=async events=>{
    seen.push(events.map(e=>e.data.place));
    await gate.promise;
    throw Error('Dispatch outcome unknown');
  };
  const first=journal.decide('a',run);
  assert.equal(await journal.decide('a',run),undefined);
  assert.equal(await journal.decide('b',async events=>events.length),1);
  gate.resolve();
  await assert.rejects(first,/Dispatch outcome unknown/);
  for(let i=0;i<10;i++){
    clock+=minute;
    await journal.decide('a',run).catch(()=>{});
  }
  assert.deepEqual(seen,[['One']]);
  place('Two');
  assert.deepEqual(await journal.decide('a',async events=>events.map(e=>e.data.place)),['Two']);
});

test('sense changes distinguish repeated body readings, newly rainy weather and short sleep',async()=>{
  const journal=new SenseJournal(()=>now);
  for(const [i,hr] of [68,69,92,96,113].entries())journal.add(body(now-(7-i)*minute,hr));
  journal.add({kind:'weather',at:now-2*minute,source:'open-meteo',data:{condition:'Clear sky'}});
  journal.add({kind:'weather',at:now-minute,source:'open-meteo',data:{condition:'Moderate rain'}});
  journal.add({kind:'sleep',at:now,source:'xiaomi',data:{sleepMinutes:240,sleepEnd:now}});
  assert.deepEqual(await journal.decide('role',async events=>events.map(e=>e.reason)),
    ['short_sleep_recorded','rain_started','body_change']);
  const live=new SenseJournal(()=>now);
  for(const [i,hr] of [68,69,92,96].entries())live.add(body(now-(7-i)*minute,hr),true);
  assert.equal(await live.decide('role',()=>assert.fail('live query triggered unsolicited contact')),undefined);
});

test('Weather-only updates never request a street address and idle lookups expire',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const hosts=[];
  const phone=new SenseDevice('fixture',async url=>{
    hosts.push(url.hostname);
    if(url.hostname==='restapi.amap.com')return Response.json(url.pathname.endsWith('convert')?
      {status:'1',locations:'20.1,10.2'}:{status:'1',regeocode:{addressComponent:{city:'Test'}}});
    return Response.json({timezone:'UTC',current:{time:'2026-01-05T12:00',temperature_2m:18,weather_code:0}});
  },'synthetic');
  const fix={latitude:1,longitude:2,accuracy:15,at:now};
  phone.watch(new AbortController().signal,active);
  await phone.sync({fix:{...fix,resolve:false},samples:[]},active);
  assert.deepEqual(hosts,['api.open-meteo.com']);
  await phone.sync({fix:{...fix,resolve:true},samples:[]},active);
  assert.equal(phone.places.previous.place,'Test');
  assert.equal(phone.weather.cache.size,1);
  t.mock.timers.tick(day);
  phone.prune();
  assert.equal(phone.weather.cache.size,0);
  assert.equal(phone.places.previous,undefined);
  assert.deepEqual(phone.journal.status().ready,[]);
});

test('An optional home label triggers departures and returns, never disclosing the home address',async()=>{
  const phone=new SenseDevice('fixture',async()=>new Response(null,{status:503}));
  const send=(age,home,place)=>phone.sync({samples:[],fix:{
    at:Date.now()-age*minute,latitude:1,longitude:2,accuracy:10,place,resolve:true,home
  }},active);
  await send(5,true,'住宅路99号');
  await send(4,false,'合成公园');
  await send(3,false,'合成公园');
  await send(2,true,'住宅路99号');
  const readings=phone.journal.read('location',24,false);
  assert.equal(readings[0].data.home,true);
  assert.equal(phone.journal.read('location',24,true).length,1);
  assert.deepEqual(phone.journal.summary().records.location.map(row=>row.data),[{home:true,accuracyMeters:10}]);
  assert.doesNotMatch(JSON.stringify(readings),/住宅路|latitude|longitude/);
  assert.deepEqual(await phone.journal.decide('a',async e=>e.map(v=>v.reason)),['arrived_home','left_home']);
});
