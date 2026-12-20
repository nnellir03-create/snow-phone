import {test} from 'node:test';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer,request} from 'node:http';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';

async function fixture(t){
  const host='phone.example.test';
  const name='sp-launch-'+randomUUID();
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+name:join(tmpdir(),name);
  let reads=0;
  const app=createB2({port:8765,bootstrap:randomUUID(),repository:new ConfigRepository(':memory:'),
    transport:async()=>{throw Error('unexpected transport');},
    core:{privateOrigin:'https://'+host,serverFactory:handler=>createServer(handler),register(server){
      server.get('/',async()=>{reads++;return 'synthetic private home';});
      server.get('/api/example',async()=>{reads++;return 'private api';});
    }}});
  t.after(()=>app.close());
  await app.listen({path:socketPath});
  const navigate={'sec-fetch-mode':'navigate','sec-fetch-dest':'document','sec-fetch-site':'cross-site',accept:'text/html'};
  function get(path,extra={},method='GET'){
    return new Promise((resolve,reject)=>{
      const req=request({socketPath,path,method,agent:false,headers:{host,...navigate,...extra}},res=>{
        let body='';res.setEncoding('utf8');res.on('data',part=>{body+=part;});
        res.on('end',()=>resolve({status:res.statusCode,body,headers:res.headers}));
      });
      req.on('error',reject);req.end();
    });
  }
  return {get,reads:()=>reads};
}
test('PRIVATE desktop navigation offers a safe user-initiated return to the site without reading the app',async t=>{
  const {get,reads}=await fixture(t);
  const r=await get('/?source=untrusted');
  assert.equal(r.status,403);
  assert.equal(reads(),0);
  assert.match(r.headers['content-type'],/text\/html/);
  assert.equal(r.headers['cache-control'],'no-store');
  assert.match(r.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.match(r.body,/<a href="\/"/);
  assert.doesNotMatch(r.body,/untrusted|<script|http-equiv|synthetic private home|local_access_required/);
  assert.equal(r.headers['set-cookie'],undefined);
  const home=await get('/',{'sec-fetch-site':'same-origin'});
  assert.equal(home.body,'synthetic private home');
  assert.equal((await get('/',{'sec-fetch-site':'none'})).status,200);
  assert.equal(reads(),2);
});
test('PRIVATE shortcut recovery excludes mismatched hosts, origins, APIs, fetches and frames',async t=>{
  const {get,reads}=await fixture(t);
  for(const args of [['/api/example'],['/',{host:'untrusted.example.test'}],['/',{origin:'https://untrusted.example.test'}],
    ['/',{'sec-fetch-dest':'iframe'}],['/',{'sec-fetch-mode':'cors'}],['/',{accept:'application/json'}],['/',{},'POST']]){
    const result=await get(...args);
    assert.equal(result.status,403);
    assert.equal(JSON.parse(result.body).error,'local_access_required');
  }
  assert.equal(reads(),0);
});

test('PRIVATE Chromium shortcut from another site needs one explicit click and never loops',async t=>{
  const {get,reads}=await fixture(t);
  const start=async handler=>{
    const server=createServer(handler);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{server.closeAllConnections();server.close();});
    return server.address().port;
  };
  const sites=[];
  const entry=await start(async(req,res)=>{
    if(req.url!=='/'){res.writeHead(404).end();return;}
    const site=req.headers['sec-fetch-site'];
    sites.push(site);
    const response=await get('/',{'sec-fetch-site':site,'sec-fetch-dest':req.headers['sec-fetch-dest'],
      'sec-fetch-mode':req.headers['sec-fetch-mode'],accept:req.headers.accept});
    res.writeHead(response.status,{'Content-Type':response.headers['content-type'],
      'Content-Security-Policy':response.headers['content-security-policy']}).end(response.body);
  });
  const source=await start((_,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end(
    '<a href="http://127.0.0.1:'+entry+'/">Shortcut</a>'));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.goto('http://localhost:'+source+'/');
  await page.getByText('Shortcut').click();
  const link=page.getByRole('link',{name:'打开 Snow Phone'});
  await link.waitFor();
  assert.equal(reads(),0);
  await link.click();
  await page.getByText('synthetic private home').waitFor();
  assert.equal(reads(),1);
  assert.deepEqual(sites,['cross-site','same-origin']);
});
