import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import test from 'node:test';
import Fastify from 'fastify';
import {LocalAccess} from '../dist/security.js';
import {taskResponse} from '../dist/core/task-response.js';

test('task responses keep the original Fastify request, session, Origin and CSRF checks',async t=>{
  const core=Fastify(),forwarded=new WeakSet(),bootstrap=randomBytes(32).toString('base64url');
  const cookies=['gateway=synthetic; HttpOnly; Path=/','marker=one; SameSite=Strict'];
  const completed=[];
  let authorized=0;
  const gateway=createServer((req,client)=>{
    forwarded.add(req);
    if(req.url==='/session')return core.server.emit('request',req,client);
    client.setHeader('Set-Cookie',cookies);
    const response=taskResponse(req,client,AbortSignal.timeout(5000),(status,type,body)=>{
      completed.push({status,type,body:body.toString()});
    });
    core.server.emit('request',req,response);
  });
  gateway.listen(0,'127.0.0.1');
  await once(gateway,'listening');
  t.after(async()=>{await gateway[Symbol.asyncDispose]();await core.close();});
  const origin='http://127.0.0.1:'+gateway.address().port;
  const access=new LocalAccess(origin,bootstrap,{name:'task_session',path:'/'});
  core.setErrorHandler((err,req,reply)=>reply.code(err.status??500).send({error:err.code}));
  core.addHook('onRequest',async req=>{
    assert.ok(forwarded.delete(req.raw));
    access.checkTransport(req);
  });
  core.post('/session',async(req,reply)=>access.open(req,reply));
  core.post('/task',async req=>{
    access.authorize(req);
    authorized++;
    const raw=req.raw.rawHeaders,index=raw.findIndex(k=>k.toLowerCase()==='cookie');
    assert.ok(index>=0&&raw[index+1]===cookie&&req.headers.cookie===cookie);
    return {task:req.body.task};
  });
  await core.ready();
  const session=await fetch(origin+'/session',{method:'POST',headers:{origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.status,200);
  const cookie='account=synthetic; '+session.headers.get('set-cookie').split(';')[0]+'; other=value';
  const headers={origin,cookie,'x-snow-csrf':(await session.json()).csrf,'content-type':'application/json'};
  for(const [override,status,expected] of [
    [{cookie:'account=synthetic'},401,{error:'session_required'}],
    [{'x-snow-csrf':'wrong'},403,{error:'csrf_invalid'}],
    [{origin:'https://other.example'},403,{error:'origin_forbidden'}],
    [{},200,{task:'合成任务'}]
  ]){
    const response=await fetch(origin+'/task',{method:'POST',headers:{...headers,...override},
      body:JSON.stringify({task:'合成任务'}),signal:AbortSignal.timeout(5000)});
    assert.equal(response.status,status);
    assert.match(response.headers.get('content-type'),/^application\/json/);
    assert.deepEqual(response.headers.getSetCookie(),cookies);
    const body=await response.text();
    assert.deepEqual(JSON.parse(body),expected);
    assert.deepEqual(completed.at(-1),{status,type:response.headers.get('content-type'),body});
  }
  assert.equal(completed.length,4);
  assert.equal(authorized,1);
});
