const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {accountMusic}=require('../snow-phone-music.cjs');

test('cloud music isolates simultaneous scans, credentials, playlists, restart and logout',async t=>{
  const root=mkdtempSync(join(tmpdir(),'music-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const a=randomUUID(),b=randomUUID();
  const router=accountMusic(root);
  assert.throws(()=>router(undefined));
  assert.throws(()=>router('../other'));
  let issued=0;
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    if(url.endsWith('/unikey'))return Response.json({code:200,unikey:randomUUID()});
    if(url.endsWith('/client/login'))return Response.json({code:803,cookie:'MUSIC_U=example'+(++issued)});
    const uid=headers.Cookie.match(/example(\d+)/)[1];
    if(url.includes('/nuser/account/get'))return Response.json({profile:{userId:uid}});
    if(url.includes('/user/playlist?'))return Response.json({code:200,playlist:[{userId:uid,id:uid,name:'sample'}]});
    throw Error('unexpected provider request');
  });
  async function call(handler,route,method='GET'){
    let status=200,data;
    const res={setHeader(){},writeHead(n){status=n;return res},end(v){data=v}};
    await handler({url:'/api/music/'+route,headers:{host:'127.0.0.1:8765',origin:'http://127.0.0.1:8765','x-snow-phone-control':'1'},socket:{},method},res);
    assert.equal(status,200,route);
    return JSON.parse(data);
  }
  const scan=h=>call(h,'qr/new','POST');
  const check=async(h,qr)=>(await call(h,'qr/check?id='+qr.id,'POST')).code;
  const list=async h=>(await call(h,'playlists')).created.map(p=>p.id);
  const [x,y]=await Promise.all([scan(router(a)),scan(router(b))]);
  assert.equal(await check(router(b),x),800);
  assert.equal(await check(router(a),x),803);
  assert.deepEqual(await list(router(b)),[]);
  assert.equal(await check(router(b),y),803);
  const restart=accountMusic(root);
  assert.deepEqual(await list(restart(a)),['1']);
  assert.deepEqual(await list(restart(b)),['2']);
  await call(restart(a),'account/logout','POST');
  assert.deepEqual(await list(restart(a)),[]);
  assert.deepEqual(await list(restart(b)),['2']);
});
