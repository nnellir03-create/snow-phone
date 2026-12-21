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
  await call('state',{},a,403,'https://other.example');
  await app.close();app=open();
  assert.deepEqual((await call('state',{},a)).settings,{background:'默认白色',font:15});
  assert.deepEqual((await call('state',{},b)).settings,{});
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

test('gateway uses verified mail, separate phone generations and cold restart',async t=>{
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
  function send(path,body,cookie=''){
    return new Promise((resolve,reject)=>{
      const req=request({socketPath,path,agent:false,headers:{host:'phone.example',origin,cookie,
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
  const one=await login('first');
  const g=await generation(one);
  assert.notEqual(await generation(await login('second')),g);
  await server.close();server=await open();
  assert.equal(await generation(one),g);
  await send('/api/accounts/logout',{},one);
  assert.match((await send('/',null,one)).data,/获取验证码/);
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