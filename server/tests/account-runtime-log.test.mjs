import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';

test('gateway logs one correlated HTTP event through core forwarding without exposing request or SQLite data',async t=>{
  const previous=process.env.SP_PERF_LOG;
  process.env.SP_PERF_LOG='detail';
  t.after(()=>{
    if(previous===undefined)delete process.env.SP_PERF_LOG;
    else process.env.SP_PERF_LOG=previous;
  });
  const lines=[];
  t.mock.method(console,'error',(...args)=>lines.push(args.join(' ')));
  const {accountGateway}=await import('../dist/core/account-gateway.js');
  const tmp=mkdtempDisposableSync(join(tmpdir(),'sp-log-')),root=tmp.path;
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'gateway.sock');
  const host='phone.example',origin='https://'+host,spoofed=randomUUID();
  let code,app;
  t.after(async()=>{try{await app?.close();}finally{tmp.remove();}});
  app=await accountGateway({root,deliver:async(_,__,value)=>{code=value;},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  await app.listen({path:socketPath});

  const calls=[];
  async function send(path,payload,headers={},status=200){
    const method=payload?'POST':'GET';
    // A local pipe client can see the last byte before ServerResponse emits finish.
    const sent=new Promise(resolve=>app.server.once('request',(_,res)=>res.once('finish',resolve)));
    const response=await new Promise((resolve,reject)=>{
      const req=request({socketPath,path,method,agent:false,headers:{host,origin,'x-request-id':spoofed,
        authorization:'Bearer opaque-header',...payload&&{'content-type':'application/json'},...headers}},res=>{
        let body='';
        res.setEncoding('utf8').on('data',part=>{body+=part;});
        res.on('end',()=>resolve({code:res.statusCode,id:res.headers['x-request-id'],body,
          cookie:res.headers['set-cookie']?.[0].split(';')[0]}));
      });
      req.on('error',reject).end(JSON.stringify(payload));
    });
    assert.equal(response.code,status,path);
    await sent;
    calls.push({method,status,id:response.id});
    return response;
  }
  const path='/api/v1/b2/settings',email='log-test@example.org',user={username:'fixturelog',password:'private-password'};
  await send('/private-path?query=private-query',undefined,{},401);
  await send('/api/accounts/code',{email,purpose:'register'});
  await send('/api/accounts/register',{...user,email,code});
  const {cookie}=await send('/api/accounts/login',user);
  const owner=JSON.parse((await send('/api/accounts/state',{},{cookie})).body).id;
  const session=await send(path+'-session',{},{cookie,'x-sp-account':owner,
    'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'});
  const device=Buffer.from(JSON.stringify([{id:randomUUID(),base:'https://provider.example/',
    protocol:'openai-compatible',key:'private-device-key'}])).toString('base64');
  const auth={cookie:cookie+'; '+session.cookie,'x-sp-account':owner,'x-sp-device':device};
  const settings=await send(path+'?key=private-query',undefined,auth);
  const denied=await send(path,{label:'private-body'},{...auth,'x-snow-csrf':'private-token'},403);
  const db=new DatabaseSync(join(root,'identity.sqlite3'));
  try{
    db.exec("CREATE TRIGGER fail_write BEFORE UPDATE ON accounts BEGIN SELECT RAISE(ABORT,'private-database-message'); END;");
  }finally{db.close();}
  const failed=await send('/api/accounts/save',{changes:{font:13}},{cookie},500);

  const events=lines.map(line=>JSON.parse(line)),http=events.filter(e=>e.event==='http');
  assert.deepEqual(calls.map(c=>http.find(e=>e.requestId===c.id)?.status),calls.map(c=>c.status));
  assert.equal(http.length,calls.length,'one HTTP log per outer request, including forwarded and denied requests');
  assert.equal(new Set(http.map(e=>e.requestId)).size,calls.length);
  for(const {id,method,status} of calls){
    assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i);
    const entry=http.find(e=>e.requestId===id);
    assert.equal(entry.method,method);
    assert.equal(entry.status,status);
    assert.ok(Number.isFinite(entry.durationMs)&&entry.durationMs>=0);
    if(status>=400)assert.ok(entry.error);
  }
  const read=http.find(e=>e.requestId===settings.id);
  assert.equal(read.route,path);
  assert.equal(read.dbErrors,0);
  assert.ok(read.dbCount>0&&Number.isFinite(read.dbMs)&&read.dbMs>=0);
  const operations=events.filter(e=>e.event==='sqlite'&&e.requestId===settings.id);
  assert.equal(operations.length,read.dbCount);
  assert.deepEqual(new Set(operations.map(e=>e.database)),new Set(['accounts','models']));
  assert.equal(JSON.parse(denied.body).requestId,denied.id);
  assert.equal(http.find(e=>e.requestId===denied.id).error,'csrf_invalid');
  assert.equal(http.find(e=>e.requestId===failed.id).action,'save');
  assert.equal(http.find(e=>e.requestId===failed.id).dbErrors,1);
  const failure=events.find(e=>e.event==='sqlite'&&e.requestId===failed.id&&e.error);
  assert.equal(failure?.database,'accounts');
  assert.equal(failure.operation,'run.update');
  const raw=lines.join('\n');
  for(const secret of [spoofed,'private-','opaque-header',user.username,email,owner,cookie.split('=')[1],
    session.cookie.split('=')[1],JSON.parse(session.body).csrf,device,'UPDATE accounts','identity.sqlite3'])
    assert.ok(!raw.includes(secret),'log contains private request or SQLite data');
});
