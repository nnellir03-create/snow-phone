import {test} from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {LocalAccess} from '../dist/security.js';
import {registerActivity} from '../dist/core/activity.js';
import {listener} from '../../deploy/activity-host.mjs';
import {pages} from '../../deploy/activity.mjs';
import {once} from 'node:events';
import {mkdtempSync,chmodSync} from 'node:fs';
test('Unix page admission, session ownership, CSRF and close',async t=>{
 const source=pages(0,0),path=mkdtempSync('/tmp/act-')+'/activity.sock';
 const wire=listener((id,type)=>source.event(id,type,Date.now()));
 wire.listen(path);await once(wire,'listening');chmodSync(path,0o600);
 const app=Fastify(),origin='https://sp.example',host='sp.example';
 t.after(async()=>{wire.close();await app.close()});
 const access=new LocalAccess('http://127.0.0.1:8765','a'.repeat(48),{name:'sid',path:'/api/v1'},undefined,origin);
 app.setErrorHandler((e,req,reply)=>reply.code(e.status||e.statusCode||500).send({error:e.message}));
 app.post('/open',(req,reply)=>access.openFromSettings(req,reply));
 const admit=registerActivity(app,access,origin,path);
 const socketPath=path+'.sp';await app.listen({path:socketPath});
 const {request}=await import('node:http');
 const send=({url,method,headers,payload})=>new Promise((resolve,reject)=>{
  const req=request({socketPath,path:url,method,headers:{...headers,...(payload?{'content-type':'application/json'}:{})}},async res=>{
   let body='';for await(const chunk of res)body+=chunk;
   resolve({statusCode:res.statusCode,headers:res.headers,json:()=>JSON.parse(body)});
  });req.on('error',reject);req.end(JSON.stringify(payload));
 });
 const open=async()=>{
 const r=await send({method:'POST',url:'/open',headers:{host,origin,'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1',referer:origin+'/model-settings/'}});
 assert.equal(r.statusCode,200);
 return {host,origin,cookie:r.headers['set-cookie'][0].split(';')[0],'x-snow-csrf':r.json().csrf};
 };
 const id=await admit(),a=await open(),b=await open();
 const post=async(headers,type,seq=type==='beat'?1:2)=> (await send({url:'/api/v1/b2/page-activity',method:'POST',headers,payload:{id,type,seq}})).statusCode;
 assert.equal(await post({...a,origin:'https://other.example'},'beat'),403);
 assert.equal(await post({...a,'x-snow-csrf':'bad'},'beat'),403);
 assert.equal(await post(a,'beat'),204);
 assert.equal(await post(a,'beat',1),403);
 assert.equal(await post(a,'beat',3),403);
 assert.equal(await post(a,'beat',null),403);
 assert.equal(await post(b,'close'),403);
 assert.equal(source.sample(Date.now()).pages,1);
 assert.equal(await post(a,'close'),204);
 assert.equal(await post(a,'close'),403);
 assert.equal(source.sample(Date.now()).pages,0);
});
