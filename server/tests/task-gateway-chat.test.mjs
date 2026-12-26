import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {request} from 'node:http';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ModelQueue} from '../dist/core/account-jobs.js';
import {AccountTasks} from '../dist/core/account-tasks.js';
import {AccountLifeClock} from '../dist/core/daily-input.js';
import {mock} from './sdk-provider.mjs';

// Replace only the gateway's outbound provider. Both Fastify servers, the
// original request, device key lookup, normal authentication and SSE stay live.
let provider;
export const foreground=()=>({transport:(url,input)=>provider(url,input)});
const gatewayUrl=new URL('../dist/core/account-gateway.js',import.meta.url).href;
async function loadGateway(){
  const hooks=registerHooks({resolve(specifier,context,next){
    if(context.parentURL===gatewayUrl&&specifier==='./foreground.js')
      return {shortCircuit:true,url:import.meta.url};
    return next(specifier,context);
  }});
  try{return (await import(gatewayUrl)).accountGateway;}finally{hooks.deregister();}
}

const origin='https://phone.example',host='phone.example',path='/api/v1/b2/private-chat';
const base='https://provider.example/v1/',protocol='openai-compatible';
async function start(t){
  const root=mkdtempSync(join(tmpdir(),'task-chat-'));
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'gateway.sock');
  const accountGateway=await loadGateway();
  const detached=Promise.withResolvers(),finished=Promise.withResolvers(),upstream=Promise.withResolvers();
  const task=randomUUID(),reader=randomUUID(),turnId=randomUUID(),attemptId=randomUUID();
  const queue=ModelQueue.prototype.acquire;
  const slots=t.mock.method(ModelQueue.prototype,'acquire',async function(...args){
    const release=await queue.apply(this,args);
    return ()=>{release();finished.resolve();};
  });
  const jobs=t.mock.method(AccountTasks.prototype,'start');
  let code,controller,db,calls=0;
  provider=async(url,input)=>{
    assert.equal(url.href,base+'chat/completions');
    assert.equal(input.beforeSend(),true);
    assert.equal(JSON.parse(input.body).stream,true);
    calls++;
    upstream.resolve(input.signal);
    return new Response(new ReadableStream({start(stream){controller=stream;}}),
      {headers:{'content-type':'text/event-stream'}});
  };
  const gateway=await accountGateway({root,deliver:async(_,__,value)=>{code=value;},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  gateway.server.prependListener('request',(req,res)=>{
    if(req.headers['x-sp-task']===task)res.once('close',()=>detached.resolve(res.writableFinished));
  });
  await gateway.listen({path:socketPath});
  t.after(async()=>{
    try{controller?.close();}catch{}
    db?.close();
    await gateway.close();
    rmSync(root,{recursive:true,force:true});
  });
  function send(url,payload,cookie='',headers={},status=200){
    return new Promise((resolve,reject)=>{
      const req=request({socketPath,agent:false,path:url,method:payload?'POST':'GET',
        headers:{origin,host,cookie,...payload&&{'content-type':'application/json'},...headers}},res=>{
        let data='';
        res.setEncoding('utf8');
        res.on('data',chunk=>data+=chunk);
        res.on('end',()=>resolve({status:res.statusCode,data,cookie:res.headers['set-cookie']?.[0].split(';')[0]}));
      });
      req.on('error',reject);
      req.end(JSON.stringify(payload));
    }).then(res=>{assert.equal(res.status,status,url);return res;});
  }
  const login={username:'chatfixture',password:'Synthetic password 123'},email='chat@example.org';
  await send('/api/accounts/code',{email,purpose:'register'});
  await send('/api/accounts/register',{...login,email,code});
  const {cookie}=await send('/api/accounts/login',login);
  const {id}=JSON.parse((await send('/api/accounts/state',{},cookie)).data);
  const headers={'x-sp-account':id};
  const session=await send('/api/v1/b2/settings-session',{},cookie,{...headers,'sec-fetch-mode':'same-origin',
    'sec-fetch-site':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'});
  const inner=cookie+'; '+session.cookie;
  const csrf=JSON.parse(session.data).csrf;
  await send('/api/v1/business/page',undefined,inner,{...headers,'x-sp-time-zone':'UTC','x-snow-csrf':csrf});
  db=new ConfigRepository(join(root,id,'models.sqlite3'),true);
  db.approve(base,0);
  const key='synthetic-model-key',model=db.save({base,protocol,key,model:'fixture',label:'mock',parameters:{}},1);
  db.activate(model,2);
  const device=Buffer.from(JSON.stringify([{id:model,base,protocol,key}])).toString('base64');
  const first=Promise.withResolvers();
  const req=request({socketPath,path,method:'POST',agent:false,headers:{...headers,host,origin,
    cookie:inner,'content-type':'application/json','x-sp-device':device,
    'x-snow-csrf':csrf,'x-sp-task':task,'x-sp-reader':reader}},res=>{
    let body='';
    res.setEncoding('utf8');
    res.on('data',part=>{body+=part;if(body.includes('event: start\n'))first.resolve(body);});
    res.on('end',()=>first.reject(Error('Missing SSE start, status '+res.statusCode+' '+body.slice(-150))));
  });
  req.on('error',first.reject);
  req.end(JSON.stringify({turnId,attemptId,stream:true,context:{},input:{history:[],current:{id:turnId,text:'合成问候'}}}));
  const initial=await first.promise;
  const signal=await upstream.promise;
  req.destroy();
  assert.equal(await detached.promise,false);
  assert.ok(!signal.aborted);
  const control=async(body,sessionCookie=cookie,status=200)=>
    JSON.parse((await send('/api/accounts/tasks',body,sessionCookie,headers,status)).data);
  const complete=()=>{
    controller.enqueue(Buffer.from(mock(protocol,true,false,false,{text:'{"reply":"回来见"}'})));
    controller.close();
  };
  const once=()=>{
    assert.equal(calls,1);
    assert.equal(slots.mock.callCount(),1);
    assert.equal(jobs.mock.callCount(),1);
  };
  return {task,reader,turnId,attemptId,initial,signal,control,complete,once,finished:finished.promise,socketPath,cookie,
    revoke:()=>db.revoke(base,3),logout:()=>send('/api/accounts/logout',{},cookie),
    otherSession:async()=>(await send('/api/accounts/login',login)).cookie};
}

test('private SSE survives the last connection and only one returning page receives the result',{timeout:15000},async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:Date.parse('2031-01-10T11:59:58Z')});
  const watch=t.mock.method(AccountLifeClock.prototype,'watch');
  const f=await start(t);
  const zone=watch.mock.calls.find(call=>call.arguments[0]==='UTC').result;
  const tick=zone.tick;
  f.complete();
  await f.finished;
  // No HTTP connection is open while the server's own clock crosses a quarter hour.
  t.mock.timers.tick(65_000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(zone.tick>tick);
  f.once();
  const other=await f.otherSession();
  assert.deepEqual(await f.control({action:'take',reader:randomUUID()},other),{pending:false});
  const readers=[randomUUID(),randomUUID()];
  const results=await Promise.all(readers.map(reader=>f.control({action:'take',reader})));
  const delivered=results.findIndex(r=>r.task);
  assert.ok(delivered>=0);
  assert.deepEqual(results[1-delivered],{pending:true});
  const {task}=results[delivered];
  assert.equal(task.id,f.task);
  assert.equal(task.path,path);
  assert.equal(task.status,200);
  assert.match(task.type,/^text\/event-stream/);
  assert.ok(task.body.startsWith(f.initial));
  assert.equal(task.context.turnId,f.turnId);
  assert.equal(task.context.attemptId,f.attemptId);
  assert.doesNotMatch(JSON.stringify(task),/synthetic-model-key|合成问候/);
  const done=JSON.parse(task.body.split('event: done\ndata: ')[1]);
  assert.deepEqual(done.reply.bubbles,['回来见']);
  assert.equal(done.calls,1);
  await f.control({action:'ack',id:f.task,reader:readers[delivered]});
  assert.deepEqual(await f.control({action:'take',reader:randomUUID()}),{pending:false});
  f.once();
});

test('a fresh account page displays the detached gateway result and consumes it only after confirmation',{timeout:25000},async t=>{
  const f=await start(t);
  f.complete();
  await f.finished;
  const {chromium}=await import('playwright');
  const {routeAccount}=await import('./web-account-fixture.mjs');
  const browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const [name,value]=f.cookie.split('=');
  await context.addCookies([{name,value,url:origin+'/',secure:true,httpOnly:true,sameSite:'Strict'}]);
  const channel=await routeAccount(context,f.socketPath,new Map());
  try{
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.goto(origin);
    await page.locator('[data-inbox-open]').tap();
    await page.locator('[data-inbox-item]').tap();
    assert.match(await page.getByRole('dialog').innerText(),/回来见/);
    assert.deepEqual(await f.control({action:'take',reader:randomUUID()}),{pending:true});
    const saved=page.waitForResponse(r=>r.url().endsWith('/accounts/tasks')&&r.request().postDataJSON().action==='ack');
    await page.locator('[data-inbox-confirm]').tap();
    assert.equal((await saved).status(),200);
    assert.deepEqual(await f.control({action:'take',reader:randomUUID()}),{pending:false});
    await page.reload();
    await page.locator('#dock [data-go=messages]').waitFor();
    assert.equal(await page.locator('[data-inbox-open]').count(),0);
    assert.deepEqual(errors,[]);
    f.once();
  }finally{
    try{await channel.close();}finally{await browser.close();}
  }
});

for(const reason of ['cancel','logout'])test('detached chat stops on explicit '+reason,{timeout:15000},async t=>{
  const f=await start(t);
  const take={action:'take',reader:randomUUID()};
  assert.deepEqual(await f.control(take),{pending:true});
  if(reason==='cancel')await f.control({action:'cancel',id:f.task,reader:f.reader});
  else await f.logout();
  await f.finished;
  assert.equal(f.signal.aborted,true);
  if(reason==='logout')await f.control(take,undefined,401);
  assert.deepEqual(await f.control(take,reason==='logout'?await f.otherSession():undefined),{pending:false});
  f.once();
});

test('loss of model approval during detached chat prevents delivery of the late reply',{timeout:15000},async t=>{
  const f=await start(t);
  f.revoke();
  f.complete();
  await f.finished;
  const {task}=await f.control({action:'take',reader:randomUUID()});
  assert.equal(task.id,f.task);
  assert.match(task.body,/event: error/);
  assert.doesNotMatch(task.body,/event: done|回来见/);
  f.once();
});

test('a detached chat logs one disconnect and one separate task result under the same request ID',{timeout:15000},async t=>{
  const {startRuntimeLog}=await import('../dist/runtime-log.js');
  startRuntimeLog();
  const lines=[];
  t.mock.method(console,'error',line=>{if(line.startsWith('{'))lines.push(JSON.parse(line));});
  const f=await start(t);
  f.complete();
  await f.finished;
  const chat=lines.filter(row=>row.route===path);
  assert.deepEqual(chat.map(row=>row.event),['http','task']);
  assert.equal(chat[0].error,'client_disconnected');
  assert.equal(chat[1].error,undefined);
  assert.equal(chat[1].requestId,chat[0].requestId);
  assert.equal(chat[1].status,200);
  assert.ok(chat[1].durationMs>=chat[0].durationMs);
  assert.doesNotMatch(JSON.stringify(lines),/synthetic-model-key|chatfixture|合成问候|回来见|fixture\.example/);
  f.once();
});
