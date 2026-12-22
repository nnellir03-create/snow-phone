import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,chmodSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Fastify from 'fastify';
import {LocalAccess} from '../dist/security.js';
import {registerMusic} from '../dist/core/private-music.js';

test('private music keeps origin, session, CSRF, route, credential and media isolation',async t=>{
 const dir=mkdtempSync('/tmp/music-'),path=join(dir,'music.sock'),seen=[];
 process.env.SP_SCOPE='test';writeFileSync(join(dir,'scope'),'test');
 let pause,mediaType='audio/mpeg',failure;
 const upstream=createServer(async(req,res)=>{
   if(pause?.match(req.url)){
     const gate=pause;pause=undefined;
     gate.ready.resolve();await gate.release.promise;
   }
   seen.push(req.headers);
   res.setHeader('set-cookie','untrusted=1');
   if(req.url.startsWith('/api/music/media/')){
     res.writeHead(206,{'Content-Type':mediaType,'Content-Range':'bytes 0-2/5'});res.end('abc');return;
   }
   res.setHeader('Content-Type','application/json');
   if(failure){res.writeHead(502);res.end(failure);return;}
   res.end(JSON.stringify(req.url.includes('qr/')?{code:803}:req.url.includes('audio')||req.url.includes('action=play')?{url:'/api/music/media/'+randomUUID()}:{ok:true}));
 });
 upstream.listen(path);await once(upstream,'listening');chmodSync(path,0o660);
 const app=Fastify(),origin='https://music.example',host='music.example',key='a'.repeat(48);
 const access=new LocalAccess('http://127.0.0.1:8765',key,{name:'sid',path:'/api/v1'},undefined,origin);
 app.setErrorHandler((e,req,reply)=>reply.code(e.status||e.statusCode||500).send({error:e.message}));
 app.post('/open',(req,reply)=>access.openFromSettings(req,reply));
 registerMusic(app,access,origin,path);
 t.after(async()=>{upstream.close();await app.close()});
 const socketPath=join(dir,'sp.sock');
 await app.listen({path:socketPath});
 const send=({url,method,headers})=>new Promise((resolve,reject)=>{
   const req=request({socketPath,path:url,method,headers},async res=>{
     let body='';for await(const chunk of res)body+=chunk;
     resolve({body,headers:res.headers,statusCode:res.statusCode,json:()=>JSON.parse(body)});
   });req.on('error',reject);req.end();
 });
 const prefix='/api/v1/b2/music/';
 const open=async()=>{
   const r=await send({method:'POST',url:'/open',headers:{host,origin,'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1',referer:origin+'/model-settings/'}});
   assert.equal(r.statusCode,200,r.body);
   return {host,origin,cookie:r.headers['set-cookie'][0].split(';')[0],'x-snow-csrf':r.json().csrf};
 };
 const call=(name,headers,method='GET')=>send({url:prefix+name,headers,method});
 const a=await open(),b=await open();
 assert.equal((await call('search?q=a',{host})).statusCode,401);
 for(const name of ['featured','artists','artist?id=1','hot','liked-tracks']){
   assert.equal((await call(name,{host})).statusCode,401);
   assert.equal((await call(name,a,'POST')).statusCode,403);
 }
 for(const name of ['qr/new','qr/check','qr/verify','like','account/logout','local?action=play']){
   assert.equal((await call(name,{...a,'x-snow-csrf':'bad'},'POST')).statusCode,403);
   assert.equal((await call(name,{...a,origin:'https://other.example'},'POST')).statusCode,403);
 }
 assert.equal((await call('local?action=state',a,'POST')).statusCode,403);
 assert.equal((await call('local?action=play&id=bad',a,'POST')).statusCode,403);
 assert.equal((await call('qr/new',a)).statusCode,403);
 assert.equal((await call('media/'+randomUUID(),a)).statusCode,403);
 assert.equal(seen.length,0);
 for(const name of ['qr/new','account/logout','like?id=1&liked=true']){
   assert.equal((await call(name,a,'POST')).statusCode,200);
 }
 for(const name of ['account/status','playlists','search?q=test','daily','tracks?id=1','song?id=1','lyrics?id=1','comments?id=1','likes',
   'featured?offset=30','artists','artist?id=1','hot','liked-tracks']){
   const r=await call(name,a);assert.equal(r.statusCode,200);assert.equal(r.headers['set-cookie'],undefined);
 }
 failure=JSON.stringify({code:'music_login_required',error:'untrusted'});
 for(const route of ['daily','likes','liked-tracks?offset=30','playlists']){
   const r=await call(route,a);
   assert.equal(r.statusCode,502);
   assert.deepEqual(r.json(),{error:'music_login_required'});
 }
 assert.deepEqual((await call('hot',a)).json(),{error:'music_unavailable'});
 for(failure of ['not json','{"code":"other_error"}','{"error":"music_login_required"}']){
   assert.deepEqual((await call('daily',a)).json(),{error:'music_unavailable'});
 }
 failure=undefined;
 const media=(await call('netease-audio?id=1',a)).json().url.slice(prefix.length);
 assert.equal((await call(media,b)).statusCode,403);
 const audio=await call(media,{...a,range:'bytes=0-2'});
 assert.equal(audio.statusCode,206);assert.equal(audio.body,'abc');
 for(mediaType of ['audio/mpeg; charset=UTF-8','Audio/MPEG;charset=utf-8']){
   const part=await call(media,{...a,range:'bytes=0-2'});
   assert.equal(part.statusCode,206);assert.equal(part.body,'abc');
   assert.equal(part.headers['content-type'],'audio/mpeg');
   assert.equal(part.headers['content-range'],'bytes 0-2/5');
   assert.equal((await call(media,b)).statusCode,403);
 }
 for(mediaType of ['text/html; charset=UTF-8','audio/mpeg; charset=utf-8; extra=x',
   'audio/mpeg; charset=utf-7','audio/mpeg; charset=utf-8,text/html','audio/mpegx; charset=UTF-8']){
   assert.equal((await call(media,{...a,range:'bytes=0-2'})).statusCode,502);
 }
 mediaType='audio/mpeg';
 for(const headers of seen)for(const k of ['cookie','x-snow-csrf','authorization','x-sp-edge'])assert.equal(headers[k],undefined);
 await call('account/logout',a,'POST');
 assert.equal((await call(media,a)).statusCode,403);
 const range={...a,range:'bytes=0-2'};
 const fresh=async()=> (await call('netease-audio?id=1',a)).json().url.slice(prefix.length);
 for(const [source,change] of [
   ['netease-audio?id=1','account/logout'],['audio?id=2','qr/check?id=a'],
   ['local?action=play&id='+'a'.repeat(32)+'&original=42','qr/check?id=a'],
   ['netease-audio?id=2','qr/verify?id=b'],['media','account/logout']
 ]){
   const old=await fresh();
   const gate=pause={match:url=>url.startsWith('/api/music/'+source),ready:Promise.withResolvers(),release:Promise.withResolvers()};
   const late=call(source==='media'?old:source,range,source.startsWith('local')?'POST':'GET');
   await Promise.race([gate.ready.promise,late.then(()=>assert.fail('request missed gate'))]);
   try{assert.equal((await call(change,b,'POST')).statusCode,200)}finally{gate.release.resolve()}
   assert.equal((await late).statusCode,403);
   assert.equal((await call(old,range)).statusCode,403);
   const next=await fresh();
   assert.equal((await call(next,b)).statusCode,403);
   assert.equal((await call(next,range)).statusCode,206);
 }
});
