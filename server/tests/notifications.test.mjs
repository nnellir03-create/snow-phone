import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempDisposableSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import Fastify from 'fastify';
import {generateVAPIDKeys} from 'web-push';
import {NotificationHub} from '../dist/core/notifications.js';
import {registerAccounts} from '../dist/core/accounts.js';
import {initialize} from '../../scripts/init-business.mjs';
import {openAuthority,withNotificationSnapshot} from '../dist/business/authority.js';

const origin='https://phone.example',host='phone.example';
const prefs={types:['chat','calendar','call','plugin'],preview:false,sound:true,vibrate:true,zone:'UTC',language:'zh-CN'};
const subscription=()=>({endpoint:'https://fcm.googleapis.com/fcm/send/'+randomBytes(60).toString('base64url'),
  expirationTime:null,keys:{p256dh:generateVAPIDKeys().publicKey,auth:randomBytes(16).toString('base64url')}});
const digest=s=>createHash('sha256').update(s).digest('base64url');
const head={generation:randomUUID(),sequence:0};
function sender(){
  const calls=[],replies=[];
  return {calls,replies,publicKey:generateVAPIDKeys().publicKey,async send(sub,payload,active,signal,ttl){
    assert.ok(active()&&!signal.aborted);
    calls.push({sub,payload,active,ttl});
    return replies.shift()??'accepted';
  }};
}
const enable=(preferences=prefs,sub=subscription())=>({action:'enable',subscription:sub,preferences});

test('persisted account devices, same-device login, delivery receipt, logout and reset are isolated',async t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'push-accounts-')),mock=sender(),file=join(dir.path,'identity.sqlite3');
  const mail=new Map(),password='fixture-abc';
  let app,accounts;
  function start(){
    app=Fastify();
    accounts=registerAccounts(app,{origin,file,pushSender:mock,deliver:async(email,purpose,code)=>mail.set(email,code)});
    accounts.notifications.register(app,origin,()=>{});
    app.post('/fixture',req=>accounts.notifications.manage(req,accounts.identify(req),head));
  }
  start();
  t.after(async()=>{await app.close();dir.remove();});
  async function post(path,payload,cookie='',status=200,headers={}){
    const r=await app.inject({method:'POST',url:path==='fixture'?'/fixture':'/api/accounts/'+path,payload,
      headers:{cookie,host,origin,'x-snow-push':'1',...headers}});
    assert.equal(r.statusCode,status,path);
    if(path==='login')return r.headers['set-cookie'].split(';')[0];
    if(status===200)return r.json();
  }
  async function login(username,cookie=''){
    return post('login',{username,password},cookie);
  }
  async function account(username){
    const email=username+'@example.org';
    await post('code',{email,purpose:'register'});
    await post('register',{email,username,password,code:mail.get(email)});
    return login(username);
  }
  const a=await account('alpha'),b=await account('beta'),phone=await login('alpha');
  const owner=(await post('state',{},a)).id;
  const state=cookie=>post('fixture',{action:'state'},cookie);
  const test=cookie=>post('fixture',{action:'test'},cookie);
  const read=(cookie,payload,status=200,headers={})=>post('push/receive',payload,cookie,status,headers);
  assert.equal((await state(a)).enabled,false);
  const sub=subscription();
  const first=await post('fixture',enable(prefs,sub),a);
  assert.equal(first.subscriptionId,digest(sub.endpoint));
  assert.equal(JSON.stringify(first).includes(sub.keys.auth),false);
  await post('fixture',enable({...prefs,preview:true,language:'en'}),phone);
  assert.equal((await state(b)).enabled,false);
  assert.equal((await test(a)).test,'accepted');
  const {payload}=mock.calls.at(-1);
  assert.deepEqual(Object.keys(payload),['ticket']);
  await read(phone,payload,204);
  await read(b,payload,204);
  await read(a,payload,403,{origin:'https://elsewhere.example'});
  await read(a,payload,403,{'x-snow-push':'0'});
  const received=await read(a,payload);
  assert.equal(received.category,'test');
  assert.equal(received.account,owner);
  await read(a,payload,204);
  await app.close();start();
  const renewed=await login('alpha',a);
  assert.equal((await state(renewed)).subscriptionId,first.subscriptionId);
  const rotated=subscription(),rotation={previous:first.subscriptionId,subscription:rotated};
  await read(b,rotation,403);
  await read(renewed,rotation);
  assert.equal((await state(renewed)).subscriptionId,digest(rotated.endpoint));
  await read(renewed,rotation,403);
  accounts.notifications.plugin(owner,'r','Example');
  await accounts.notifications.flush();
  assert.equal(mock.calls.length,3);
  const pending=mock.calls.find(x=>x.sub.endpoint===rotated.endpoint);
  await post('logout',{},renewed);
  await read(renewed,pending.payload,204);
  assert.equal((await state(phone)).enabled,true);
  const email='alpha@example.org';
  await post('code',{purpose:'reset',email});
  await post('reset',{email,code:mail.get(email),password});
  const afterReset=await login('alpha');
  assert.equal((await state(afterReset)).enabled,false);
  accounts.notifications.plugin(owner,'r','Another');
  await accounts.notifications.flush();
  assert.equal(mock.calls.length,3);
});

function fixture(t){
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE devices(digest TEXT PRIMARY KEY,owner TEXT,expires INTEGER);");
  const owner=randomUUID(),mock=sender();
  for(const key of ['a','b'])db.prepare('INSERT INTO devices VALUES(?,?,?)').run(key,owner,Date.now()+86400000);
  const open=()=>new NotificationHub(db,req=>req.device,mock);
  const hub=open();
  const manage=(device,body,cursor=head)=>hub.manage({device,body},owner,cursor);
  t.after(()=>db.close());
  return {hub,db,owner,mock,manage,open};
}

test('closed page: a saved message and a due calendar event survive shutdown and deliver once per subscribed device',async t=>{
  const {hub,mock,owner,manage,open}=fixture(t);
  const dir=mkdtempDisposableSync(join(tmpdir(),'push-offline-'));
  const business=join(realpathSync(dir.path),owner,'business');
  mkdirSync(business,{recursive:true});
  t.after(()=>dir.remove());
  await initialize(business);
  const {repo}=await openAuthority(business);
  const now=Date.now();
  const message=content=>{
    const id=randomUUID();
    repo.conversations.saveMessages('r',randomUUID(),{action:'append',messages:[{id,profile:{
      role:'r',author:'char',id,text:content,createdAt:now
    }}]});
    return id;
  };
  const a=subscription(),b=subscription();
  const due=Math.ceil((now+1000)/60000)*60000,local=new Date(due).toISOString();
  let withdrawn;
  try{
    repo.save('char','r',0,{name:'Demo'},randomUUID(),randomUUID());
    message('Before enrollment');
    repo.life.mutate(randomUUID(),[{domain:'calendar',id:'appointment',role:null,expectedRevision:0,action:'save',
      payload:{title:'Reminder',date:local.slice(0,10),time:local.slice(11,16),repeat:'never'}}]);
    await manage('a',enable(prefs,a),repo.watermark());
    await manage('b',enable({...prefs,types:['calendar'],preview:true,language:'en'},b),repo.watermark());
    message('After enrollment');
    withdrawn=message('Later withdrawn');
  }finally{repo.close();}
  const scan=(id,read)=>{assert.equal(id,owner);withNotificationSnapshot(business,read);};
  withNotificationSnapshot(business,(_,stamp)=>assert.ok(stamp.sequence>0));
  t.mock.timers.enable({apis:['Date'],now:due+300});
  hub.collect(scan,due+100);
  const restarted=open();
  restarted.collect(scan,due+200);
  await Promise.all([restarted.flush(),restarted.flush()]);
  assert.equal(mock.calls.length,4);
  const active=await openAuthority(business);
  try{active.repo.conversations.saveMessages('r',randomUUID(),{action:'delete',target:{id:withdrawn,revision:1}});}
  finally{active.repo.close();}
  const badge=mock.calls.filter(x=>x.sub.endpoint===a.endpoint);
  assert.equal(badge.length,3);
  // An independent worker fetch re-checks the device cookie before showing anything.
  const read=(device,ticket)=>restarted.receive(device,ticket);
  const list=badge.map(x=>read('a',x.payload.ticket)).filter(Boolean);
  assert.deepEqual(list.map(v=>v.category).sort(),['calendar','chat']);
  assert.ok(list.every(x=>!x.body.includes('After enrollment')&&!x.body.includes('Reminder')));
  const other=mock.calls.find(x=>x.sub.endpoint===b.endpoint);
  assert.match(read('b',other.payload.ticket).body,/Reminder/);
  restarted.collect(scan,due+300);
  await restarted.flush();
  assert.equal(mock.calls.length,4);
});

test('validation, category changes, preview revocation, rate limits and delivery expiration',async t=>{
  const {manage,mock,hub,owner,db}=fixture(t);
  await assert.rejects(manage('b',{action:'test'}),/push_missing/);
  await assert.rejects(manage('b',enable({...prefs,zone:'Made/Up'})),/push_invalid/);
  await assert.rejects(manage('b',enable({...prefs,types:['chat','chat']})),/push_invalid/);
  await assert.rejects(manage('b',enable({...prefs,types:['all']})),/push_invalid/);
  const sub=subscription();
  await manage('a',enable({...prefs,preview:true},sub));
  await assert.rejects(manage('b',enable(prefs,sub)),/push_invalid/);
  hub.plugin(owner,'r','Only visible with preview');
  await manage('a',{action:'save',preferences:prefs});
  assert.equal(db.prepare('SELECT preview FROM push_outbox').get().preview,null);
  await hub.flush();
  assert.equal(mock.calls.length,1);
  await manage('a',{action:'save',preferences:{...prefs,types:[]}});
  assert.equal(hub.receive('a',mock.calls[0].payload.ticket),undefined);
  hub.plugin(owner,'r','Muted');
  await hub.flush();
  assert.equal(mock.calls.length,1);
  await manage('a',{action:'test'});
  await assert.rejects(manage('a',{action:'test'}),/push_rate_limit/);
  await manage('a',{action:'disable'});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM push_outbox').get().n,0);
  assert.deepEqual((await manage('a',{action:'state'})).preferences.types,[]);
  await manage('a',enable());
  await assert.rejects(manage('a',{action:'test'}),/push_rate_limit/);
  t.mock.timers.enable({apis:['Date'],now:Date.now()+31000});
  mock.replies.push('expired');
  await assert.rejects(manage('a',{action:'test'}),/push_expired/);
  assert.equal((await manage('a',{action:'state'})).enabled,false);
});

test('backoff reuses the ticket, revocation wins before dispatch, and account replacement clears pending content',async t=>{
  const {manage,mock,hub,owner,db}=fixture(t);
  await manage('a',enable());
  mock.replies.push('retry','accepted');
  hub.plugin(owner,'r','Sample');
  await hub.flush();
  await hub.flush();
  assert.equal(mock.calls.length,1);
  db.exec('UPDATE push_outbox SET due=0');
  await hub.flush();
  assert.equal(mock.calls.length,2);
  assert.equal(mock.calls[1].payload.ticket,mock.calls[0].payload.ticket);
  hub.replace(owner,'r');
  assert.equal(hub.receive('a',mock.calls[0].payload.ticket),undefined);
  assert.equal((await manage('a',{action:'state'})).enabled,true);
  const gate=Promise.withResolvers();
  mock.replies.push(gate.promise);
  hub.plugin(owner,'r','Sample');
  const sending=hub.flush();
  const {active}=mock.calls.at(-1);
  assert.equal(active(),true);
  await manage('a',{action:'disable'});
  assert.equal(active(),false);
  gate.resolve('accepted');
  await sending;
  await manage('a',enable());
  hub.replace(owner);
  assert.equal((await manage('a',{action:'state'})).enabled,false);
});
