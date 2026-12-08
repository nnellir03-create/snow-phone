import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createB1} from '../dist/b1/app.js';
import {endpoint} from '../dist/b1/client.js';

const port=18771, origin='http://127.0.0.1:'+port, token='synthetic-session-only';
const key='synthetic-key-for-testing';
const headers={host:'127.0.0.1:'+port,origin,authorization:'Bearer '+token};
const input=()=>({attempt:randomUUID(),base:'https://fixture.invalid/custom/api',key,model:'fixture/model',stream:false,accepted:true});
const call=(app,payload,override={})=>app.inject({method:'POST',url:'/b1/call',headers:{...headers,...override},payload});
const fixture=(text='OK')=>Response.json({choices:[{message:{content:text}}]});

test('B1 normalizes only the optional completion suffix, retains prefixes and rejects forbidden bases',()=>{
  for(const base of ['https://fixture.invalid/custom/api','https://fixture.invalid/custom/api/chat/completions/']){
    assert.equal(endpoint(base).href,'https://fixture.invalid/custom/api/chat/completions');
  }
  assert.equal(endpoint('https://fixture.invalid').href,'https://fixture.invalid/chat/completions');
  for(const invalid of ['http://fixture.invalid','https://127.0.0.1','https://fixture.invalid/v1/models',
    'https://fixture.invalid/api?secret=x','https://user@fixture.invalid','https://fixture.invalid:8443']){
    assert.throws(()=>endpoint(invalid));
  }
});

test('B1 separates HTTP and SSE runs, binds SSE to the successful configuration and rejects replay',async t=>{
  const calls=[];
  const app=createB1({port,token,transport:async(url,request)=>{
    const body=JSON.parse(Buffer.from(request.body).toString());
    calls.push({url:url.href,body,method:request.method,keyMatches:request.headers.Authorization==='Bearer '+key});
    if(!body.stream)return fixture();
    const frames=['data: {"choices":[{"delta":{"content":"O"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"K"}}]}\n\ndata: [DONE]\n\n'];
    return new Response(frames.join(''),{headers:{'Content-Type':'text/event-stream'}});
  }});
  t.after(()=>app.close());
  assert.equal((await call(app,{...input(),stream:true})).statusCode,409);
  const first=input(), json=await call(app,first);
  assert.equal(json.statusCode,200);
  const result=json.json();
  assert.equal(result.reply,'OK');
  assert.equal(result.mode,'json');
  assert.equal(result.upstreamStatus,200);
  assert.equal(result.target,'https://fixture.invalid/custom/api/chat/completions');
  assert.equal((await call(app,first)).json().error,'duplicate_test');
  assert.equal((await call(app,{...input(),stream:true,model:'changed',receipt:result.receipt})).statusCode,409);
  const stream=await call(app,{...input(),stream:true,receipt:result.receipt});
  assert.match(stream.headers['content-type'],/text\/event-stream/);
  assert.equal(stream.headers['referrer-policy'],'no-referrer');
  assert.ok(stream.headers['content-security-policy']);
  assert.match(stream.body,/event: done[\s\S]*"reply":"OK"/);
  assert.match(stream.body,/"mode":"sse"/);
  assert.equal((await call(app,{...input(),stream:true,receipt:result.receipt})).json().error,'nonstream_test_required');
  assert.equal(calls.length,2);
  for(const request of calls){
    assert.equal(request.url,result.target);
    assert.equal(request.method,'POST');
    assert.equal(request.keyMatches,true);
    assert.equal(request.body.model,'fixture/model');
    assert.deepEqual(request.body.messages,[{role:'user',content:'Reply with OK.'}]);
  }
});

test('B1 distinguishes local, endpoint and model 404 and does not expose error bodies',async t=>{
  let calls=0;
  const app=createB1({port,token,transport:async(_url,request)=>{
    calls++;
    const {model}=JSON.parse(Buffer.from(request.body).toString());
    if(model==='raw')return new Response('supplier body '+key,{status:404});
    if(/^status-\d+$/.test(model))return Response.json({error:{
      message:'Provider detail. Bearer '+key+' https://fixture.invalid/?secret=other Bearer another-secret <b>text</b> '+'word '.repeat(80)
    }},{status:Number(model.slice(7))});
    return Response.json({error:{code:model==='missing'?'model_not_found':'endpoint_not_found',
      message:'sensitive '+key}},{status:404});
  }});
  t.after(()=>app.close());
  const missing=await app.inject({url:'/missing',headers});
  assert.equal(missing.statusCode,404);assert.equal(missing.json().error,'local_route_not_found');
  assert.equal((await call(app,input(),{authorization:''})).statusCode,401);
  assert.equal((await call(app,input(),{origin:'https://other.invalid'})).statusCode,403);
  assert.equal(calls,0);
  for (const [model,error] of [['missing','upstream_model_not_found'],['route','upstream_endpoint_not_found'],
    ['raw','upstream_endpoint_or_model_unknown']]){
    const response=await call(app,{...input(),model});
    assert.equal(response.statusCode,502);
    assert.equal(response.json().upstreamStatus,404);
    assert.equal(response.json().error,error);
    assert.ok(!response.body.includes(key));
  }
  assert.equal(calls,3);
  for(const [status,local,error] of [
    [401,502,'upstream_authentication_failed'],[402,402,'upstream_payment_required'],
    [403,502,'upstream_permission_denied'],[429,429,'upstream_rate_limited'],[521,502,'upstream_origin_unavailable']
  ]){
    const response=await call(app,{...input(),model:'status-'+status});
    const result=response.json();
    assert.equal(response.statusCode,local);
    assert.equal(result.upstreamStatus,status);
    assert.equal(result.error,error);
    assert.match(result.upstreamMessage,/^Provider detail\./);
    assert.equal(Array.from(result.upstreamMessage).length,240);
    assert.doesNotMatch(result.upstreamMessage,/<|>|another-secret|fixture\.invalid/);
    assert.ok(!response.body.includes(key));
  }
  assert.equal(calls,8);
});

test('B1 bounds timeout and rejects incomplete SSE without reporting a valid reply',async t=>{
  const timeoutApp=createB1({port,token,timeout:20,transport:(_url,request)=>new Promise((_resolve,reject)=>
    request.signal.addEventListener('abort',()=>reject(request.signal.reason),{once:true}))});
  t.after(()=>timeoutApp.close());
  const timed=await call(timeoutApp,input());
  assert.equal(timed.statusCode,504);
  assert.equal(timed.json().error,'upstream_timeout');
  const app=createB1({port,token,transport:async (_url,request)=>JSON.parse(Buffer.from(request.body).toString()).stream
    ?new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',{headers:{'Content-Type':'text/event-stream'}})
    :fixture(key)});
  t.after(()=>app.close());
  const first=await call(app,input());
  assert.equal(first.json().reply,'[redacted]');
  const stream=await call(app,{...input(),receipt:first.json().receipt,stream:true});
  assert.match(stream.body,/event: error/);
  assert.doesNotMatch(stream.body,/"reply"|"partial"|event: done/);
  assert.equal((await call(app,{...input(),receipt:first.json().receipt,stream:true})).statusCode,409);
});
