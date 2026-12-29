import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify from 'fastify';
import {registerAccounts} from '../dist/core/accounts.js';

test('account persistence, archive isolation, current-device logout and password reset',async t=>{
  const root=mkdtempSync(join(tmpdir(),'sp-account-'));
  const codes=new Map(), origin='https://phone.example';
  function open(){
    const app=Fastify();
    app.accounts=registerAccounts(app,{file:join(root,'accounts.db'),origin,deliver:async (email,_,code)=>{codes.set(email,code)}});
    return app;
  }
  let app=open();
  t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true})});
  async function call(path,payload,cookie='',status=200,site=origin){
    const r=await app.inject({url:'/api/accounts/'+path,method:'POST',headers:{origin:site,cookie,host:'phone.example'},payload});
    assert.equal(r.statusCode,status,path+' '+r.body);
    return path==='login'&&status===200?r.headers['set-cookie'].split(';')[0]:r.json();
  }
  const password='synthetic passphrase 123';
  async function user(username){
    const email=username+'@example.org';
    await call('code',{email,purpose:'register'});
    await call('register',{username,email,password,code:codes.get(email.toLowerCase())});
    return call('login',{username,password});
  }
  const a=await user('testOne'),b=await user('testTwo');
  const phone=await call('login',{username:'testOne',password});
  await call('save',{changes:{background:'默认白色',font:13}},a);
  await call('save',{changes:{font:15}},phone);
  await call('save',{changes:{apiKey:'never'}},a,400);
  await call('save',{changes:{englishFont:'invalid'}},a,400);
  await call('state',{},a,403,'https://other.example');
  await app.close();app=open();
  assert.deepEqual((await call('state',{},a)).settings,{background:'默认白色',font:15});
  assert.deepEqual((await call('state',{},b)).settings,{});
  await call('save',{changes:{englishFont:'manrope'}},a);
  await call('save',{changes:{systemFont:'sans'}},phone);
  assert.deepEqual((await call('state',{},a)).settings,{background:'默认白色',font:15,systemFont:'sans',englishFont:'manrope'});
  const {id}=await call('state',{},a);
  await call('logout',{},a);
  assert.equal(app.accounts.active(id),true);
  await call('state',{},a,401);
  assert.equal((await call('state',{},phone)).settings.font,15);
  const other=await call('login',{username:'testOne',password});
  const email='testOne@example.org';
  await call('code',{email,purpose:'reset'});
  const reset={email,password:password+'!',code:codes.get(email.toLowerCase())};
  await call('reset',reset);
  assert.equal(app.accounts.active(id),false);
  await call('reset',reset,'',400);
  for(const token of [phone,other])await call('state',{},token,401);
  await call('login',{username:'testOne',password},'',401);
  const fresh=await call('login',{username:'testOne',password:reset.password});
  assert.equal((await call('state',{},fresh)).settings.font,15);
});
import {ConfigRepository} from '../dist/b2/repository.js';
import {readFileSync} from 'node:fs';

test('account device supplies individual keys for the approved endpoint only',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sp-keys-')),file=join(dir,'config.db');
  const db=new ConfigRepository(file,true);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  const base='https://api.example.org',protocol='openai-compatible';
  const item={base,protocol,model:'synthetic',parameters:{},label:'example',revision:0,key:'fixture-only-secret'};
  const id=db.save(item,0,undefined,true);
  db.activate(id,1);
  db.image.save(item);
  const image=db.image.read().configs[0].id;
  db.image.activate(image,1);
  const voice=db.voice.save({...item,protocol:'elevenlabs-native',capability:'tts',voiceId:'fixture'});
  db.voice.activate(voice,1);
  assert.equal(readFileSync(file).includes(item.key),false);
  assert.throws(()=>db.snapshot());
  assert.throws(()=>db.image.snapshot());
  assert.throws(()=>db.voice.snapshot('tts'));
  const entries=[{id,base,protocol,key:item.key},{id:image,base,protocol,key:'only-image'},
    {id:voice,base,protocol:'elevenlabs-native',key:'only-voice'}];
  await db.device.run(entries,async()=>{
    assert.equal(db.snapshot().key,item.key);
    assert.equal(db.voice.snapshot('tts').key,'only-voice');
    assert.equal(db.image.snapshot().key,'only-image');
  });
  await db.device.run([{...entries[0],base:'https://other.example.org'}],async()=>assert.throws(()=>db.snapshot()));
  assert.throws(()=>db.snapshot());
});
import {accountGateway} from '../dist/core/account-gateway.js';
import {resendMail} from '../dist/core/account-mail.js';
import {request} from 'node:http';
import {randomUUID} from 'node:crypto';

async function gatewayFixture(t){
  const root=mkdtempSync(join(tmpdir(),'sp-host-')),origin='https://phone.example';
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  let code;
  const deliver=resendMail(async(url,req)=>{
    assert.equal(url.href,'https://api.resend.com/emails');
    const mail=JSON.parse(req.body.toString());
    assert.equal(mail.from,'Snow Phone <noreply@snowphone.app>');
    code=mail.text.match(/\d{8}/)[0];
    return new Response('{}');
  },'re_synthetic_mail_fixture');
  async function open(){
    const gateway=await accountGateway({root,deliver,proxy:{origin,path:socketPath,
      isHealth:()=>false,accept:r=>r.headers.host==='phone.example'}});
    await gateway.listen({path:socketPath});
    return gateway;
  }
  let server=await open();
  t.after(async()=>{await server.close();rmSync(root,{recursive:true,force:true})});
  function send(path,body,cookie='',extra={}){
    return new Promise((resolve,reject)=>{
      const req=request({socketPath,path,agent:false,headers:{host:'phone.example',origin,cookie,...extra,
        ...(body?{'content-type':'application/json'}:{})},method:body?'POST':'GET'},res=>{
        let data='';res.setEncoding('utf8');res.on('data',s=>data+=s);
        res.on('end',()=>resolve({status:res.statusCode,data,cookie:res.headers['set-cookie']?.[0]?.split(';')[0]}));
      });req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
    });
  }
  assert.match((await send('/')).data,/获取验证码/);
  assert.equal((await send('/api/v1/b2/settings')).status,401);
  async function login(username){
    const email=username+'@example.org',password='synthetic passphrase 123';
    assert.equal((await send('/api/accounts/code',{email,purpose:'register'})).status,200);
    assert.equal((await send('/api/accounts/register',{username,email,password,code})).status,200);
    return (await send('/api/accounts/login',{username,password})).cookie;
  }
  async function generation(cookie){
    const r=await send('/',null,cookie);
    assert.equal(r.status,200,r.data.slice(0,280));
    assert.ok(r.data.includes('/account-client.js'));
    const g=r.data.match(/openSnowPhonePage\("([a-f0-9-]+)"\)/)?.[1];
    assert.ok(g);return g;
  }
  return {root,login,generation,send,socketPath,restart:async()=>{await server.close();server=await open()}};
}

for(const authenticated of [false,true])test('accepted work outlives its socket with inner session '+authenticated,{timeout:15000},async t=>{
  const {login,send,socketPath}=await gatewayFixture(t);
  const cookie=await login('continuation');
  const {id}=JSON.parse((await send('/api/accounts/state',{},cookie)).data);
  const headers={'x-sp-account':id};
  const taskScript=async()=>(await send('/account-client.js',null,cookie)).data;
  assert.ok((await taskScript()).includes('window.snowTaskPending=false;'));
  const control=async body=>JSON.parse((await send('/api/accounts/tasks',body,cookie,headers)).data);
  const key=randomUUID(),reader=randomUUID(),next=randomUUID();
  const path=authenticated?'/api/v1/b2/account-wake':'/api/v1/b2/private-chat';
  let cookies=cookie;
  if(authenticated){
    const session=await send('/api/v1/b2/settings-session',{},cookie,{
      'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'
    });
    assert.equal(session.status,200);
    headers['x-snow-csrf']=JSON.parse(session.data).csrf;
    cookies+='; '+session.cookie;
  }
  const {ModelQueue}=await import('../dist/core/account-jobs.js');
  const acquire=ModelQueue.prototype.acquire,started=Promise.withResolvers(),resume=Promise.withResolvers();
  t.mock.method(ModelQueue.prototype,'acquire',async function(...args){
    const release=await acquire.apply(this,args);
    started.resolve(args[1]);
    await resume.promise;
    return release;
  });
  const client=request({socketPath,path,method:'POST',headers:{...headers,origin:'https://phone.example',
    host:'phone.example',cookie:cookies,'content-type':'application/json','x-sp-task':key,'x-sp-reader':reader}});
  client.on('error',()=>{});
  client.end(authenticated?JSON.stringify({role:'absent',zone:'UTC'}):'{}');
  const signal=await started.promise;
  client.destroy();
  await control({action:'detach',id:key,reader});
  resume.resolve();
  assert.equal(signal.aborted,false);
  assert.ok((await taskScript()).includes('window.snowTaskPending=true;'));
  const take={action:'take',reader:next};
  let result;
  for(let i=0;i<30&&!result;i++){
    result=(await control(take)).task;
    if(!result)await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.equal(result?.id,key);
  if(authenticated){
    assert.equal(result.status,200);
    assert.deepEqual(JSON.parse(result.body),{});
    assert.equal(result.context.role,'absent');
  }else assert.equal(result.status,401,'the original core still requires a valid inner session');
  assert.equal(ModelQueue.prototype.acquire.mock.callCount(),1);
  assert.equal((await send('/api/accounts/tasks',take,cookie)).status,403);
  assert.equal((await send('/api/accounts/tasks',take,cookie,{'x-sp-account':randomUUID()})).status,409);
  await control({action:'ack',id:key,reader:next});
  assert.equal((await control(take)).task,undefined);
  assert.ok((await taskScript()).includes('window.snowTaskPending=false;'));
});

test('managed diagnostics retain inner authorization without entering the account model queue',async t=>{
  const {login,send}=await gatewayFixture(t);
  const cookie=await login('diagnostics');
  const {id}=JSON.parse((await send('/api/accounts/state',{},cookie)).data);
  const {ModelQueue}=await import('../dist/core/account-jobs.js');
  const acquire=t.mock.method(ModelQueue.prototype,'acquire');
  for(const route of ['probe','draft-models','voice/catalog','voice/stt/test','image/catalog','settings','timed-work']){
    const headers={'x-sp-account':id,'x-sp-task':randomUUID(),'x-sp-reader':randomUUID()};
    const result=await send('/api/v1/b2/'+route,{},cookie,headers);
    assert.equal(result.status,['settings','timed-work'].includes(route)?400:401,route);
  }
  assert.equal(acquire.mock.callCount(),0);
});

test('account request history stays isolated across browser sessions, logout and cold restart',async t=>{
  const {root,login,generation,send,restart}=await gatewayFixture(t);
  const list='/api/v1/b2/token-bill',result=list+'/result';
  const connect=async account=>{
    const {id}=JSON.parse((await send('/api/accounts/state',{},account)).data);
    const session=await send('/api/v1/b2/settings-session',{},account,{
      'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'
    });
    assert.equal(session.status,200);
    const cookies=account+'; '+session.cookie,headers={'x-sp-account':id,'x-snow-csrf':JSON.parse(session.data).csrf};
    const read=async()=>{
      const res=await send(list,null,cookies,headers);
      assert.equal(res.status,200);
      return JSON.parse(res.data).rows;
    };
    return {id,cookies,headers,read};
  };
  const first=await login('ledgerOne'),second=await login('ledgerTwo');
  await generation(first);await generation(second);
  const a=await connect(first),b=await connect(second);
  assert.deepEqual(await a.read(),[]);assert.deepEqual(await b.read(),[]);
  // Seed the same local meter used by providers, in this test's temporary account database only.
  const models=new ConfigRepository(join(root,a.id,'models.sqlite3'),true);
  const task=randomUUID();
  try{
    const meter=models.enableBill(()=>undefined).task('character-diary',{label:'One',model:'synthetic'},{id:task,source:'manual'});
    const round=meter.round();
    await round.wrap(async(_url,input)=>{assert.ok(input.beforeSend());return Response.json({})})(
      new URL('https://provider.example.test'),{signal:new AbortController().signal,body:Buffer.from('synthetic')});
    round.observe({prompt_tokens:5});
    round.finish(true);
    meter.result('pending');
  }finally{models.close();}
  assert.equal((await a.read())[0].task,task);
  assert.deepEqual(await b.read(),[]);
  assert.equal((await send(list)).status,401);
  assert.equal((await send(list,null,b.cookies,a.headers)).status,409);
  const payload={task,outcome:'save_failed'};
  assert.equal((await send(result,payload,a.cookies)).status,403);
  assert.equal((await send(result,{...payload,usage:{}},a.cookies,a.headers)).status,400);
  assert.equal(JSON.parse((await send(result,payload,b.cookies,b.headers)).data).updated,false);
  assert.equal((await a.read())[0].outcome,'pending');
  assert.equal(JSON.parse((await send(result,payload,a.cookies,a.headers)).data).updated,true);
  const report=reason=>send(result,{...payload,reason},a.cookies,a.headers);
  assert.equal((await report('PRIVATE NOTE')).status,400);
  assert.equal((await send(result,{task,outcome:'saved',reason:'conflict'},a.cookies,a.headers)).status,400);
  assert.equal(JSON.parse((await report('unconfirmed')).data).updated,true);
  assert.deepEqual((await a.read()).map(r=>[r.outcome,r.saveReason]),[['pending','unconfirmed']]);
  assert.equal(JSON.parse((await report('conflict')).data).updated,true);
  await restart();
  assert.deepEqual(await (await connect(second)).read(),[]);
  const current=await connect(first),rows=await current.read();
  assert.deepEqual(rows.map(r=>[r.alias,r.source,r.outcome,r.usage]),[['One','manual','save_failed',{input:5}]]);
  assert.equal(rows[0].saveReason,'conflict');
  assert.equal(JSON.parse((await send(result,{task,outcome:'saved'},current.cookies,current.headers)).data).updated,true);
  assert.equal(JSON.parse((await send(result,{...payload,reason:'timeout'},current.cookies,current.headers)).data).updated,false);
  const [saved]=await current.read();
  assert.equal(saved.outcome,'saved');
  assert.equal(Object.hasOwn(saved,'saveReason'),false);
  await send('/api/accounts/logout',{},first);
  assert.equal((await send(list,null,current.cookies,current.headers)).status,401);
});

test('gateway uses verified mail, separate phone generations and cold restart',async t=>{
  const {login,generation,send,restart}=await gatewayFixture(t);
  const one=await login('first');
  const g=await generation(one);
  assert.notEqual(await generation(await login('second')),g);
  await restart();
  assert.equal(await generation(one),g);
  await send('/api/accounts/logout',{},one);
  assert.match((await send('/',null,one)).data,/获取验证码/);
});

test('Idle account hosts close their databases and concurrently reopen one isolated generation',async t=>{
  const {login,generation}=await gatewayFixture(t);
  const first=await login('first'),second=await login('second');
  const hour=3600000;
  const close=t.mock.method(ConfigRepository.prototype,'close');
  const {ProfileRepository}=await import('../dist/business/profile-repository.js');
  const profiles=t.mock.method(ProfileRepository.prototype,'close');
  const {AccountHosts}=await import('../dist/core/account-gateway.js');
  const retire=t.mock.method(AccountHosts.prototype,'retire');
  const active=t.mock.method(AccountHosts.prototype,'use');
  // The pipe client can finish reading before the gateway's response emits finish.
  const drain=()=>Promise.all(active.mock.calls.map(call=>call.result));
  t.mock.timers.enable({apis:['setTimeout']});
  const a=await generation(first),b=await generation(second);
  await drain();
  assert.notEqual(a,b);
  const start=close.mock.callCount(),startProfiles=profiles.mock.callCount();
  t.mock.timers.tick(hour/2);
  assert.equal(await generation(second),b);
  await drain();
  t.mock.timers.tick(hour/2);
  assert.equal(retire.mock.callCount(),1);
  await retire.mock.calls[0].result;
  assert.equal(close.mock.callCount()-start,1);
  assert.equal(profiles.mock.callCount()-startProfiles,1);
  assert.deepEqual(await Promise.all([generation(first),generation(first)]),[a,a]);
  await drain();
  t.mock.timers.tick(hour/2);
  assert.equal(retire.mock.callCount(),2);
  await retire.mock.calls[1].result;
  assert.equal(close.mock.callCount()-start,2);
  assert.equal(profiles.mock.callCount()-startProfiles,2);
  t.mock.timers.tick(hour/2);
  assert.equal(retire.mock.callCount(),3);
  await retire.mock.calls[2].result;
  assert.equal(close.mock.callCount()-start,3);
  assert.equal(profiles.mock.callCount()-startProfiles,3);
  t.mock.timers.reset();
  assert.equal(await generation(second),b);
});

test('Idle account hosts keep streams alive and await memory shutdown before one concurrent reopen',async t=>{
  const {AccountHosts}=await import('../dist/core/account-gateway.js');
  t.mock.timers.enable({apis:['setTimeout']});
  const stream=Promise.withResolvers(),memory=Promise.withResolvers();
  let opened=0,closed=0;
  const hosts=new AccountHosts(async()=>({number:++opened,core:{async close(){closed++;await memory.promise}}}));
  const use=action=>hosts.use('user',action);
  const first=use(async host=>{await stream.promise;return host.number});
  assert.equal(await use(host=>host.number),1);
  t.mock.timers.tick(7200000);
  assert.equal(closed,0);
  stream.resolve();
  assert.equal(await first,1);
  t.mock.timers.tick(3600000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,1);
  const requests=[use(host=>host.number),use(host=>host.number)];
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opened,1);
  memory.resolve();
  assert.deepEqual(await Promise.all(requests),[2,2]);
  await hosts.close();
  assert.equal(closed,2);
  t.mock.timers.tick(7200000);
  assert.equal(closed,2);
});
import {deliveryFromDescriptor} from '../dist/core/account-runtime.js';
import {openSync,fstatSync} from 'node:fs';

test('mail adapter refuses unsafe credential files and never follows redirects',async()=>{
  const fd=openSync(new URL(import.meta.url),'r');
  assert.throws(()=>deliveryFromDescriptor(fd,async()=>{throw Error('Unexpected network')}));
  assert.throws(()=>fstatSync(fd));
  const sent=[];
  const deliver=resendMail(async(url,input)=>{
    const message=JSON.parse(input.body.toString());
    assert.equal(url.href,'https://api.resend.com/emails');
    assert.equal(input.method,'POST');
    assert.deepEqual(message.to,['sample@example.org']);
    assert.ok(!message.text.includes('re_synthetic_mail_fixture'));
    sent.push(message.subject);
    return new Response(null,{status:307,headers:{Location:'https://other.example.org'}});
  },'re_synthetic_mail_fixture');
  for(const purpose of ['register','reset'])await assert.rejects(deliver('sample@example.org',purpose,'12345678'),/delivery failed/);
  assert.deepEqual(sent,['Snow Phone · 注册账号验证码','Snow Phone · 重置密码验证码']);
});
