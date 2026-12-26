import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {brotliDecompressSync,gunzipSync} from 'node:zlib';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {account,openAccount,origin} from './web-account-fixture.mjs';

const initial={user:{name:'User'},settings:{},messages:[],
  roles:['a','b','c','d'].map(id=>({id,name:id,permissions:{}}))};

test('the account entry negotiates lossless compression without caching or encoding an error',async t=>{
  const root=await mkdtemp(join(tmpdir(),'open-speed-'));
  const {app,socketPath}=await account(root,initial);
  t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true,maxRetries:4});});
  const host=new URL(origin).host;
  const load=async (path,accept)=>new Promise((resolve,reject)=>{
    const req=request({socketPath,method:'GET',path,headers:{host,'accept-encoding':accept},agent:false},res=>{
      const parts=[];
      res.on('data',chunk=>parts.push(chunk));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
    });
    req.on('error',reject);
    req.end();
  });
  const plain=await load('/ai/sqlite-page.js','gzip;q=0,br;q=0');
  assert.equal(plain.status,200);
  assert.equal(plain.headers['content-encoding'],undefined);
  for(const [accept,encoding,decode] of [['gzip, br','br',brotliDecompressSync],['gzip, br;q=0','gzip',gunzipSync]]){
    const result=await load('/ai/sqlite-page.js',accept);
    assert.equal(result.headers['content-encoding'],encoding);
    assert.match(result.headers.vary,/Accept-Encoding/i);
    assert.deepEqual(decode(result.body),plain.body);
    const html=await load('/',accept);
    assert.equal(html.headers['content-encoding'],encoding);
    assert.match(html.headers['cache-control'],/no-store/);
    assert.match(decode(html.body).toString(),/openSnowPhonePage/);
    assert.ok(html.body.length<decode(html.body).length/2);
  }
  const denied=await load('/api/v1/business/messages?role=a','br');
  assert.equal(denied.status,401);
  assert.equal(denied.headers['content-encoding'],undefined);
});

test('a slow role does not delay the next role and saved role order stays intact',async t=>{
  const {page}=await openAccount(t,initial,html=>html.replace('async function save(avatarUpdate){',
    'globalThis.fixtureRoles=state.roles.map(role=>role.id);async function save(avatarUpdate){'));
  let active=0,peak=0;
  await page.route('**/business/messages?*',async route=>{
    peak=Math.max(peak,++active);
    await new Promise(done=>setTimeout(done,120));
    active--;
    await route.fallback();
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  assert.deepEqual(await page.evaluate(()=>globalThis.fixtureRoles),['a','b','c','d']);
  assert.ok(peak>=2&&peak<=3,'observed '+peak+' simultaneous role reads');
});
