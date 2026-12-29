import {probePhone} from '../../tests/phone-fixture.cjs';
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
  const speech=await load('/voice-runtime/speech-segmenter.mjs','identity');
  assert.equal(speech.status,200);
  assert.match(speech.headers['content-type'],/^text\/javascript/);
  assert.match(speech.body.toString(),/splitSpeech/);
  assert.equal((await load('/voice-runtime/unlisted.mjs','identity')).status,404);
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
    const page=decode(html.body).toString();
    assert.match(page,/openSnowPhonePage/);
    const files=[...page.matchAll(/src="(frontend\/[^"]+\.js)"/g)].map(match=>match[1]);
    assert.equal(files.length,new Set(files).size);
    assert.ok(files.length<=9);
    assert.ok(files.includes('frontend/phone-shell.js'));
    const shell=await load('/frontend/phone-shell.js',accept);
    assert.equal(shell.status,200);
    assert.equal(shell.headers['content-encoding'],encoding);
    assert.match(decode(shell.body).toString(),/function createRoute\(/);
    assert.ok(html.body.length<decode(html.body).length/2);
  }
  const denied=await load('/api/v1/business/messages?role=a','br');
  assert.equal(denied.status,401);
  assert.equal(denied.headers['content-encoding'],undefined);
});

test('a slow role does not delay the next role and saved role order stays intact',async t=>{
  const {page}=await openAccount(t,initial,html=>probePhone(html,
    'globalThis.fixtureRoles=state.roles.map(role=>role.id);'));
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
