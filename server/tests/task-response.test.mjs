import test from 'node:test';
import assert from 'node:assert/strict';
import {once,getEventListeners} from 'node:events';
import {createServer,get} from 'node:http';
import {taskResponse} from '../dist/core/task-response.js';

async function pair(t){
  const controller=new AbortController(),accepted=Promise.withResolvers(),saved=Promise.withResolvers();
  const calls=[],events=[];
  const server=createServer((req,client)=>{
    const detached=once(client,'close');
    const response=taskResponse(req,client,controller.signal,(status,type,body)=>{
      calls.push(status);saved.resolve({status,type,body});
    });
    for(const event of ['finish','close'])response.on(event,()=>events.push(event));
    accepted.resolve({response,detached});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const request=get('http://127.0.0.1:'+server.address().port+'/',{agent:false});
  request.on('error',()=>{});
  const live=Promise.withResolvers();
  request.on('response',live.resolve);
  t.after(()=>{controller.abort();request.destroy();server.closeAllConnections();server.close();});
  return {...await accepted.promise,request,live:live.promise,controller,events,calls,saved:saved.promise};
}

test('SSE reaches the live client immediately and the detached task captures the final UTF-8 event',async t=>{
  const {request,response,live,detached,saved,events,calls,controller}=await pair(t);
  response.writeHead(200,['Content-Type','text/event-stream; charset=utf-8','X-Request-ID','fixture']);
  response.flushHeaders();
  const stream=await live;
  assert.equal(stream.headers['x-request-id'],'fixture');
  const first=once(stream,'data');
  response.write('event: start\ndata: {}\n\n');
  assert.equal((await first)[0].toString(),'event: start\ndata: {}\n\n');
  request.destroy();
  await detached;
  assert.equal(response.destroyed,false);
  const closed=once(response,'close');
  response.end(Buffer.from('event: done\ndata: 完成\n\n'));
  const result=await saved;
  await closed;
  assert.equal(result.type,'text/event-stream; charset=utf-8');
  assert.equal(result.body.toString(),'event: start\ndata: {}\n\nevent: done\ndata: 完成\n\n');
  assert.deepEqual(calls,[200]);
  assert.deepEqual(events,['finish','close']);
  assert.equal(getEventListeners(controller.signal,'abort').length,0);
});

test('disconnect before headers preserves status and body without a subscriber',async t=>{
  const {request,response,detached,saved}=await pair(t);
  request.destroy();
  await detached;
  response.writeHead(409,'Conflict',{'ConTent-Type':'application/json'});
  const first=Buffer.from('{"ok":');
  response.write(first);
  first.fill(0);
  response.end('false}');
  assert.deepEqual(await saved,{status:409,type:'application/json',body:Buffer.from('{"ok":false}')});
});

test('a lost subscriber releases backpressure and does not truncate a large final result',async t=>{
  const {response,request,saved,detached}=await pair(t);
  const chunk=Buffer.alloc(1024*1024,42);
  request.on('response',stream=>stream.pause());
  const written=response.write(chunk);
  const drain=written?Promise.resolve():once(response,'drain');
  request.destroy();
  await Promise.all([detached,drain]);
  if(!response.write(chunk))await once(response,'drain');
  response.end('ok');
  const result=await saved;
  assert.equal(result.body.length,2*chunk.length+2);
  assert.equal(result.body.subarray(-2).toString(),'ok');
});

test('a normal response forwards byte encoding, distinct cookies and end callbacks without duplicating output',async t=>{
  const {response,live,saved}=await pair(t);
  const completed=Promise.withResolvers();
  response.setHeader('Set-Cookie',['first=1','second=2']);
  response.statusCode=201;
  response.write('e9','hex');
  response.end('ff','hex',completed.resolve);
  const stream=await live,parts=[];
  for await(const chunk of stream)parts.push(chunk);
  await completed.promise;
  assert.equal(stream.statusCode,201);
  assert.deepEqual(stream.headers['set-cookie'],['first=1','second=2']);
  assert.deepEqual(Buffer.concat(parts),Buffer.from([233,255]));
  assert.deepEqual(await saved,{status:201,type:'',body:Buffer.from([233,255])});
});

test('a body forbidden by HTTP semantics cannot appear in a recovered response',async t=>{
  const {response,live,saved}=await pair(t);
  response.writeHead(204);
  response.end('omitted');
  const stream=await live;
  assert.equal(stream.statusCode,204);
  for await(const chunk of stream)assert.fail('unexpected body '+chunk.length);
  assert.deepEqual(await saved,{status:204,type:'',body:Buffer.alloc(0)});
});

for(const extra of [0,1])test('32 MiB capture limit preserves the entire live stream, extra bytes '+extra,async t=>{
  const {response,live,saved}=await pair(t);
  const block=Buffer.alloc(1024*1024,27);
  const bytes=(async()=>{let n=0;for await(const chunk of await live)n+=chunk.length;return n;})();
  response.setHeader('Content-Type','application/octet-stream');
  for(let i=0;i<32;i++)if(!response.write(block))await once(response,'drain');
  response.end(Buffer.alloc(extra));
  const result=await saved;
  assert.equal(await bytes,32*block.length+extra);
  assert.equal(result.status,extra?413:200);
  assert.equal(result.body.length,extra?0:32*block.length);
});

for(const abort of [true,false])test('an incomplete response releases its handlers exactly once · '+(abort?'cancel':'failure'),async t=>{
  const {response,controller,events,calls,detached}=await pair(t);
  const closed=new Promise(resolve=>response.once('close',resolve));
  response.write('partial');
  if(abort)controller.abort();
  else response.destroy(Error('synthetic failure'));
  await Promise.all([closed,detached]);
  assert.equal(response.destroyed,true);
  assert.deepEqual(events,['close']);
  assert.deepEqual(calls,[]);
  assert.equal(getEventListeners(controller.signal,'abort').length,0);
});
