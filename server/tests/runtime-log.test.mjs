import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate as tick} from 'node:timers/promises';
import test,{after} from 'node:test';

const previous=process.env.SP_PERF_LOG;
process.env.SP_PERF_LOG='summary';
after(()=>{
  if(previous===undefined)delete process.env.SP_PERF_LOG;
  else process.env.SP_PERF_LOG=previous;
});
const {createB1}=await import('../dist/b1/app.js');
const {ServiceError}=await import('../dist/contracts.js');
const {httpsTransport,EndpointPolicy}=await import('../dist/upstream.js');
const secret='synthetic-leak-canary';
const port=18771,host='127.0.0.1:'+port;
const headers={host,origin:'http://'+host,authorization:'Bearer '+secret,cookie:secret,'x-request-id':secret};

function fixture(t,transport){
  const lines=[];
  t.mock.method(console,'error',line=>{if(!line.startsWith('(node:'))lines.push(JSON.parse(line));});
  const app=createB1({port,token:secret,transport});
  t.after(()=>app.close());
  return {app,lines};
}

test('dynamic paths, unexpected errors and unmatched routes never expose input',async t=>{
  const {app,lines}=fixture(t);
  app.get('/trace/:id',async()=>{throw Object.assign(new ServiceError(422,secret),{statusCode:422})});
  for(const [path,status] of [['/trace/',422],['/unknown/',404]]){
    const reply=await app.inject({url:path+secret+'?key='+secret,headers});
    await tick();
    const [row]=lines.splice(0,1);
    assert.ok(row,'request lacks a completion log');
    assert.equal(row.event,'http');
    assert.equal(row.requestId,reply.headers['x-request-id']);
    assert.notEqual(row.requestId,secret);
    assert.equal(row.status,status);
    assert.equal(row.route,status===422?'/trace/:id':'unmatched');
    assert.ok(row.durationMs>=0&&row.error);
    assert.doesNotMatch(JSON.stringify(row),/synthetic-leak|Bearer|key=/);
  }
  assert.deepEqual(lines,[]);
});

test('an HTTP 200 with a failed SSE terminal is an error, with no body or key in logs',async t=>{
  const {app,lines}=fixture(t,async()=>new Response('data: {"choices":[{"delta":{"content":"'+secret+'"}}]}\n\n',
    {headers:{'content-type':'text/event-stream'}}));
  const response=await app.inject({url:'/b1/call',method:'POST',headers,
    payload:{attempt:randomUUID(),base:'https://fixture.invalid/custom/api',key:secret,model:secret,stream:true}});
  await tick();
  assert.match(response.body,/event: error/);
  assert.equal(lines.length,1);
  const [row]=lines;
  assert.equal(row.status,200);
  assert.match(response.body,/"error":"provider_stream_incomplete"/);
  assert.equal(row.error,'provider_stream_incomplete');
  assert.equal(row.requestId,response.headers['x-request-id']);
  assert.doesNotMatch(JSON.stringify(lines),/synthetic-leak|fixture.invalid|Bearer/);
});

test('concurrent requests keep separate IDs when a shared operation fails before connection',async t=>{
  const {app,lines}=fixture(t);
  const gate=Promise.withResolvers();
  let ready=0;
  const send=httpsTransport(new EndpointPolicy(async()=>{
    if(++ready===2)gate.resolve();
    await gate.promise;
    throw Error(secret);
  }));
  app.get('/work/:id',async req=>{
    await assert.rejects(send(new URL('https://fixture.invalid/'+secret),{
      method:req.params.id==='one'?'POST':'GET',headers:{authorization:secret},signal:new AbortController().signal
    }),{code:'provider_unreachable'});
    return {ok:true};
  });
  const replies=await Promise.all(['one','two'].map(k=>app.inject({url:'/work/'+k,headers})));
  await tick();
  assert.equal(lines.length,4);
  assert.notEqual(replies[0].headers['x-request-id'],replies[1].headers['x-request-id']);
  for(const [i,reply] of replies.entries()){
    const pair=lines.filter(row=>row.requestId===reply.headers['x-request-id']);
    assert.deepEqual(pair.map(r=>r.event),['upstream','http']);
    assert.equal(pair[0].method,i?'GET':'POST');
    assert.equal(pair[0].error,'provider_unreachable');
    assert.ok(pair[0].durationMs>=0);
    assert.equal(pair[1].status,200);
  }
  assert.doesNotMatch(JSON.stringify(lines),/synthetic-leak|fixture.invalid|Bearer/);
});

test('logging failures do not affect reply delivery',async t=>{
  const {app}=fixture(t);
  console.error.mock.mockImplementation(()=>{throw Error('synthetic sink failure')});
  const result=await app.inject({url:'/client.js',headers});
  assert.equal(result.statusCode,200);
  assert.ok(result.body.length>0);
});

test('summary mode counts fast calls, reports slow and failed operations, and isolates reused statements',async t=>{
  const {app,lines}=fixture(t);
  const {openDatabase}=await import('../dist/timed-sqlite.js');
  const {recordDatabase}=await import('../dist/runtime-log.js');
  const db=openDatabase('business',':memory:');
  t.after(()=>db.close());
  const stmt=db.prepare('SELECT json_extract(?,?) AS answer');
  app.post('/query',async req=>{
    await tick();
    if(req.body.valid)return stmt.get('{"a":1}','$.a');
    recordDatabase('business','get.select',50);
    return stmt.get(secret,'$');
  });
  const responses=await Promise.all([true,false].map(valid=>app.inject({method:'POST',url:'/query',headers,payload:{valid}})));
  await tick();
  const byReq=i=>lines.filter(row=>row.requestId===responses[i].headers['x-request-id']);
  assert.deepEqual(responses.map(r=>r.statusCode),[200,500]);
  const [ok]=byReq(0);
  assert.equal(ok.event,'http');
  assert.equal(ok.dbCount,1);
  assert.equal(ok.dbErrors,0);
  const [slow,failed,http]=byReq(1);
  assert.equal(slow.durationMs,50);
  assert.equal(failed.sqliteCode,1);
  assert.equal(failed.error,'sqlite_error');
  assert.equal(http.dbCount,2);
  assert.equal(http.dbErrors,1);
  assert.ok(http.dbMs>=50);
  assert.doesNotMatch(JSON.stringify(lines),/synthetic-leak|json_extract|malformed JSON/);
});

test('the clock for upstream status and errors reports once, with no provider data',async t=>{
  const {lines}=fixture(t);
  const {upstreamTimer}=await import('../dist/runtime-log.js');
  const controller=new AbortController();
  const respond=upstreamTimer('POST',controller.signal,true);
  respond(429);
  respond(429,'upstream_stream_incomplete');
  const stop=upstreamTimer('GET',controller.signal);
  controller.abort(Error(secret));
  stop();
  assert.deepEqual(lines.map(row=>[row.method,row.status,row.error,row.mcp]),[
    ['POST',429,'http_429',true],['GET',null,'aborted',false]
  ]);
  assert.doesNotMatch(JSON.stringify(lines),/synthetic-leak/);
});

test('late background work does not inherit a completed request ID',async t=>{
  const {app,lines}=fixture(t);
  const {recordDatabase}=await import('../dist/runtime-log.js');
  const work=Promise.withResolvers(),done=Promise.withResolvers();
  app.get('/after',async()=>{
    void work.promise.then(()=>{
      recordDatabase('accounts','exec',55);
      done.resolve();
    });
    return {ok:true};
  });
  await app.inject({url:'/after',headers});
  await tick();
  work.resolve();
  await done.promise;
  assert.deepEqual(lines.map(r=>r.event),['http','sqlite']);
  assert.equal(lines[1].requestId,undefined);
});

test('daily proof refusal is distinguishable without recording input',async t=>{
  const {app,lines}=fixture(t);
  app.get('/daily/:id',async()=>{throw Object.assign(new ServiceError(403,'daily_task_invalid'),{statusCode:403})});
  await app.inject({url:'/daily/'+secret,headers});
  await tick();
  assert.equal(lines[0].error,'daily_task_invalid');
  assert.doesNotMatch(JSON.stringify(lines),/synthetic-leak/);
});
