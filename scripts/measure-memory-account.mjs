// From the built repository run node scripts/measure-memory-account.mjs 1 5085 500 [current|1be6822|94c2b42|snowphone/00-base].
// One synthetic account, real Fastify gateway over a local pipe, fresh Chromium context and mock OB per run.
// Playwright routing disables the browser HTTP cache. Timings start at the click or input event.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {Agent,request} from 'node:http';
import {createRequire,registerHooks,syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {mock} from 'node:test';
import {chromium} from 'playwright';
import {routeGateway} from '../server/tests/gateway-route.mjs';

// Use one revision per process, before loading server code. No checkout or temporary source tree.
export async function loadRevision(ref){
  if(ref==='current')return;
  assert.ok(['snowphone/00-base','94c2b42','1be6822'].includes(ref));
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:8*1024*1024});
  const files=git('diff','--diff-filter=MD','--name-only','-z',ref,'--','server/src','小手机.html','ai','frontend','snow-phone-music.cjs');
  const ts=createRequire(new URL('../server/package.json',import.meta.url))('typescript');
  const source=new Map(),assets=new Map();
  for(const file of files.split('\0').filter(Boolean)){
    const original=git('show',ref+':'+file);
    const url=new URL('../'+file,import.meta.url).href;
    if(file.endsWith('.ts')){
      const result=ts.transpileModule(original,{compilerOptions:{
        target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext,rewriteRelativeImportExtensions:true
      }});
      source.set(url.replace('/server/src/','/server/dist/').replace(/\.ts$/,'.js'),{format:'module',source:result.outputText});
    }else if(file.endsWith('.cjs'))source.set(url,{format:'commonjs',source:original});
    else assets.set(url,original);
  }
  registerHooks({load(url,context,next){
    return source.has(url)?{...source.get(url),shortCircuit:true}:next(url,context);
  }});
  const read=fs.readFileSync;
  mock.method(fs,'readFileSync',(file,encoding)=>{
    if(!assets.has(file?.href))return read(file,encoding);
    return encoding?assets.get(file.href):Buffer.from(assets.get(file.href));
  });
  syncBuiltinESMExports();
}

const [runs,messages,memories]=[1,20,4].map((fallback,i)=>Number(process.argv[2+i]??fallback));
const origin='https://phone.example',host=new URL(origin).host;
const counts={scans:0,bytes:0,requests:0};
function seed(w){
  const {db,repo}=w;
  const rows={Alpha:[],Beta:[]};
  w.manager.run=async(role,_job,run)=>run({
    async health(){},async stop(){},
    async list(check){
      check?.();
      counts.scans++;
      return structuredClone(rows[role]);
    },
    async search(query,mode,check,account,inspect){
      const all=await this.list(check);
      inspect?.(all);
      return query==='remote'?[all.at(-1)]:[];
    },
    async native({action,ids}){
      assert.equal(action,'network');
      const nodes=ids.map((id,i)=>({id,label:'Topic '+i,kind:'tag',freq:1,buckets:[id],anchor:!i}));
      const edges=ids.slice(1).map((target,i)=>({source:ids[i],target,kind:'cooccur',weight:1}));
      return {mode:'concept',nodes,edges};
    }
  });
  repo.transaction(()=>{
    db.exec("INSERT INTO profiles VALUES('char','Alpha',0,1,'{\"name\":\"Alpha\",\"id\":\"Alpha\"}'),('char','Beta',1,1,'{\"name\":\"Beta\",\"id\":\"Beta\"}')");
    db.exec("INSERT INTO wallets(id,ordinal,payload) VALUES('user',0,'{\"nextSalaryMonth\":30000}')");
    db.exec("INSERT INTO wallet_ledger VALUES('user',0,'{\"id\":\"opening\",\"kind\":\"opening\",\"cents\":1000}','opening',1000)");
    db.exec("INSERT OR REPLACE INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{\"systemLanguage\":\"zh-CN\",\"behavior0\":true,\"behavior1\":false}','remaining-app')");
    const append=db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,'user',?,?)");
    for(const role of Object.keys(rows))for(let i=0;i<(role==='Alpha'?messages:1);i++){
      const id=role+i;
      append.run(id,role,i,randomUUID(),JSON.stringify({id,role,author:'user',text:'Source '+id,createdAt:1700000000000+i,remembered:i===0}));
    }
  });
  w.initialize();
  repo.transaction(()=>{
    const job=db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,'manual','done',?)");
    const receipt=db.prepare("INSERT INTO memory_write_records VALUES(?,?,?,?,?)");
    const source=db.prepare("INSERT INTO memory_source_map VALUES(?,?,?,1)");
    for(const role of Object.keys(rows))for(let i=0;i<(role==='Alpha'?memories:1);i++){
      const id='record'+i;
      const row={id,content:'Synthetic memory '+role+i,title:role+i,domain:[i%2?'preference':'event'],tags:[],
        created:'2024-05-01',importance:6,anchor:!i,pinned:false,hidden:false,archived:false};
      rows[role].push(row);
      w.recordDecision(role,row,'native');
      job.run(role,id,1700000000000+i);
      receipt.run(role,id,id,id,JSON.stringify([role+i]));
      source.run(role,id,role+i);
    }
  });
}
async function run(browser,root,accountGateway){
  let code;
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'phone.sock');
  const agent=new Agent({keepAlive:true,maxSockets:3});
  const gateway=await accountGateway({root,memory:{server:'synthetic',python:'synthetic'},
    deliver:async(_,purpose,value)=>{assert.equal(purpose,'register');code=value},
    proxy:{origin,path:socketPath,accept:req=>req.headers.host===host,isHealth:()=>false}});
  await gateway.listen({path:socketPath});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
  const errors=[];
  const operations=[];
  const release=await routeGateway(context,async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    const headers=await req.allHeaders();
    if(url.pathname==='/api/v1/b2/settings-session'&&headers.origin===origin&&req.resourceType()==='fetch')
      Object.assign(headers,{'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty'});
    delete headers['accept-encoding'];
    const response=await new Promise((resolve,reject)=>{
      const incoming=request({method:req.method(),path:url.pathname+url.search,headers:{...headers,host},socketPath,agent},res=>{
        const chunks=[];
        res.on('error',reject);
        res.on('data',chunk=>chunks.push(chunk));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });
      incoming.on('error',reject);
      incoming.end(req.postDataBuffer());
    });
    if(response.status>=400&&!(url.pathname==='/api/accounts/state'&&response.status===401))errors.push([url.pathname,response.status]);
    if(url.pathname.startsWith('/api/v1/business/memory/')){
      counts.bytes+=response.body.length;
      counts.requests++;
      const op=req.postDataJSON().operation;
      if(op)operations.push(op);
    }
    const out=response.headers;
    for(const h of ['connection','transfer-encoding','content-length'])delete out[h];
    if(Array.isArray(out['set-cookie']))out['set-cookie']=out['set-cookie'].join('\n');
    return route.fulfill(response);
  });
  try{
    const login={username:'synthetic',password:randomUUID()},email='synthetic@example.org';
    const post=async(action,payload)=>{
      const response=await gateway.inject({method:'POST',url:'/api/accounts/'+action,headers:{host,origin},payload});
      assert.equal(response.statusCode,200);
    };
    await post('code',{email,purpose:'register'});
    await post('register',{email,code,...login});
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror',err=>errors.push(err.name));
    await page.goto(origin);
    assert.equal(await page.evaluate(async data=>(await fetch('/api/accounts/login',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
    })).status,login),200);
    await page.reload();
    const result=await exercise(page);
    if((process.argv[5]??'current')==='current'){
      assert.ok(operations.some(op=>op.action==='network'&&op.includeItems),'Expected graph with titles');
      for(const section of ['library','manage'])
        assert.ok(operations.some(op=>op.action==='view'&&op.section===section),'Missing section '+section);
      assert.ok(!operations.some(op=>op.action==='view'&&!op.summary&&!op.section),'Unexpected full view');
    }
    assert.deepEqual(errors,[]);
    return result;
  }catch(error){
    console.error('Synthetic request errors',errors);
    throw error;
  }finally{
    await release();
    await context.close();
    agent.destroy();
    await gateway.close();
  }
}

async function exercise(page){
  const result={};
  const click=selector=>page.locator(selector).click();
  const back=()=>click('[data-action=back]');
  async function measure(name,selector,ready,text,query){
    const start={...counts};
    await page.evaluate(event=>globalThis.document.addEventListener(event,()=>performance.mark('started'),{once:true,capture:true}),
      query?'input':'click');
    if(query)await page.locator(selector).fill(query);
    else await click(selector);
    await page.waitForFunction(([selector,text])=>{
      const el=globalThis.document.querySelector(selector);
      return el?.getBoundingClientRect().width>0&&(!text||el.textContent===text);
    },[ready,text]);
    const ms=await page.evaluate(()=>performance.measure('visible','started').duration);
    result[name]={ms:Math.round(ms*10)/10};
    for(const key of Object.keys(counts))result[name][key]=counts[key]-start[key];
  }
  const home=async(name,n)=>{
    await click('[data-menu=chatInsights]');
    await measure(name,'[data-mem=memory]','.mem-stats b',String(n));
    assert.deepEqual((await page.locator('.mem-stats b').allTextContents()).slice(0,2),[String(n),'1']);
  };
  await click('#dock [data-go=messages]');
  await click('[data-role=Alpha]');
  await home('first',memories);
  await back();
  await home('repeat',memories);
  await measure('graph','[data-mem=network]','[data-node="0"]');
  await back();
  await measure('list','[data-mem=library]','[data-mem="detail:record0"] strong','Alpha0');
  if(memories>20)await measure('more','[data-mem=more]','[data-mem="detail:record20"] strong','Alpha20');
  await measure('detail','[data-mem="detail:record0"]','[data-mem^="source:"] .mem-summary','Source Alpha0');
  await back();
  await measure('filter','[data-mem="filter:1"]','[data-mem="detail:record1"] strong','Alpha1');
  assert.equal(await page.locator('[data-mem="detail:record0"]').count(),0);
  await click('[data-mem="filter:0"]');
  await measure('search','[data-mem-query]','[data-mem="detail:record'+(memories-1)+'"] strong','Alpha'+(memories-1),'remote');
  assert.equal(await page.locator('[data-mem-results] .mem-card').count(),1);
  await measure('manage','[data-mem=catalog]','[data-select-entry]');
  for(let i=0;i<4;i++)await back();
  await click('[data-role=Beta]');
  await home('switch',1);
  await measure('secondList','[data-mem=library]','[data-mem="detail:record0"] strong','Beta0');
  assert.equal(await page.locator('[data-mem-results] .mem-card').count(),1);
  return result;
}

if(import.meta.main){
  assert.ok([runs,messages,memories].every(n=>Number.isSafeInteger(n)&&n>0)&&messages>=memories&&memories>=4);
  const ref=process.argv[5]??'current';
  await loadRevision(ref);
  const {accountGateway}=await import('../server/dist/core/account-gateway.js');
  const {MemoryService}=await import('../server/dist/memory/service.js');
  const register=MemoryService.prototype.register;
  mock.method(MemoryService.prototype,'register',function(...args){
    seed(this.writer);
    return register.apply(this,args);
  });
  const temp=await realpath(tmpdir());
  const browser=await chromium.launch();
  try{
    for(let index=1;index<=runs;index++){
      const root=await mkdtemp(join(temp,'sp-synthetic-memory-'));
      assert.equal(dirname(await realpath(root)),temp);
      try{
        const result=await run(browser,root,accountGateway);
        console.log(JSON.stringify({ref,index,messages,memories,chromium:browser.version(),result}));
      }finally{await rm(root,{recursive:true,force:true})}
    }
  }finally{await browser.close()}
}
