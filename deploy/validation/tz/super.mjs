import fs from 'node:fs';
import http from 'node:http';
import {uptime} from 'node:os';
import {createPrivateKey,createPublicKey,sign,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(process.cwd()+'/package.json')('playwright');
const read=p=>JSON.parse(fs.readFileSync(p));
function save(path,x){
 const temp=path+'.'+randomUUID();
 const fd=fs.openSync(temp,'wx',0o600);
 fs.writeFileSync(fd,JSON.stringify(x));fs.fsyncSync(fd);fs.closeSync(fd);
 fs.renameSync(temp,path);
 const d=fs.openSync(path.slice(0,path.lastIndexOf('/')),'r');fs.fsyncSync(d);fs.closeSync(d);
}
const epoch=process.env.SP_F2_EPOCH;
const ticket=read('/ledger/status');
assert.equal(ticket.state,'CLEAN');
assert.equal(fs.existsSync('/ledger/claim'+ticket.round),false);
assert.equal(fs.existsSync('/ledger/clean'+(ticket.round+1)),false);
const marker=fs.openSync('/ledger/started'+ticket.round,'wx',0o600);
fs.fsyncSync(marker);fs.closeSync(marker);
assert.deepEqual(ticket,read('/ledger/clean'+ticket.round));
assert.equal(ticket.volume,process.env.SP_F2_VOLUME);
assert.equal(ticket.image,process.env.SP_F2_IMAGE);
const key=createPrivateKey(fs.readFileSync('/ledger/key'));
save('/ledger/status',{...ticket,state:'RUNNING',epoch});
fs.writeFileSync('/pub/pub',createPublicKey(key).export({format:'pem',type:'spki'}));
function packet(fields){
 const data=JSON.stringify({...fields,epoch});
 return {data,sig:sign(null,Buffer.from(data),key).toString('base64')};
}
let state='active',serial=0,revision=1,pages=1,claimed=false,last=0;
function pulse(){
 const stamp=Math.floor(uptime()*1000);
 if(last&&(stamp-last>=6000||stamp<last))changeLost();
 last=stamp;
 save('/pub/pulse',packet({state,serial:++serial,revision,pages,stamp,role:'a'}));
}
function changeLost(){state='lost';revision++}
function lost(){changeLost();pulse()}
pulse();setInterval(pulse,2000);
const log=ticket.round===1?[]:read('/ledger/calls');
const replies={wake:JSON.stringify({decision:'send',text:'Synthetic greeting'}),diary:'Diary test',
 schedule:['00','05','08','11','14','17','20','23'].map(h=>h+':00 walk '+h).join('\n'),
 memory:JSON.stringify([{content:'synthetic skylight',title:'Light',importance:6,domain:'event',sources:['r3-source']}])};
let finished=false;
const server=http.createServer(async(req,res)=>{
 try{
 let raw='';for await(const chunk of req){raw+=chunk;assert(raw.length<4096)}
 const m=JSON.parse(raw);
 assert(req.method==='POST'&&m.epoch===epoch&&m.proof===process.env.SP_F2_PROOF);
 const nonce=m.nonce;
 let output;
 if(req.url==='/claim'&&!claimed){
  claimed=true;save('/ledger/claim'+ticket.round,{epoch,nonce});
  output={...ticket,nonce};
 }else{
  assert(req.url==='/model'&&claimed&&state==='offline'&&m.grant===epoch+'-'+revision&&pages===0);
  assert(Math.floor(uptime()*1000)-last<6000);
  const {kind,token,bytes}=m;
  assert(Object.hasOwn(replies,kind)&&typeof token==='string'&&token.length&&bytes>0);
  assert(!log.some(x=>x.token===token||x.kind===kind));
  log.push({kind,token,bytes,epoch,result:false});save('/ledger/calls',log);
  output={content:replies[kind],nonce};
  log.at(-1).result=true;save('/ledger/calls',log);
  console.log('simulated',kind,'total',log.length);
 }
 res.end(JSON.stringify(packet(output)));
 }catch{console.log('request refused');res.writeHead(403);res.end()}
});
server.listen(19761,'127.0.0.1',()=>console.log('READY',ticket.round));
async function watch(){
 while(!fs.existsSync('/tmp/link'))await new Promise(r=>setTimeout(r,200));
 const secret=fs.readFileSync('/tmp/link','utf8').trim().split('#').at(-1);
 fs.unlinkSync('/tmp/link');
 const browser=await chromium.launch();
 let expected=false;
 browser.on('disconnected',()=>{if(!expected)lost()});
 const context=await browser.newContext();
 const origin='http://127.0.0.1:8765';
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 const page=await context.newPage();
 context.on('page',lost);page.on('crash',lost);
 let closing=false;
 page.on('close',()=>{if(!closing)lost()});
 const response=await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
 assert.equal(response.status(),200);
 const html=await response.text();
 for(const marker of ['wakeManaged=true','dailyManaged=','memoryEnabled=true'])assert(html.includes(marker),marker);
 const statuses=await page.evaluate(async({secret,gen,first})=>{
  const start=await fetch('/api/v1/b2/session',{method:'POST',headers:{authorization:'Bearer '+secret}});
  if(!start.ok)return [start.status];
  const headers={'x-snow-csrf':(await start.json()).csrf,'x-snow-phone-generation':gen,'content-type':'application/json'};
  const res=await fetch('/api/v1/business/profiles');
  if(!first)return [start.status,res.status];
  const write=await fetch('/api/v1/business/messages',{method:'PUT',headers,body:JSON.stringify({role:'a',operationId:crypto.randomUUID(),command:{action:'append',messages:[{id:'r3-source',profile:{role:'a',author:'user',text:'synthetic skylight',createdAt:Date.now(),turnId:crypto.randomUUID()}}]}})});
  return [start.status,res.status,write.status];
 },{secret,gen:ticket.head.generation,first:ticket.round===1});
 console.log('authenticated status',statuses);
 assert.deepEqual(statuses,ticket.round===1?[200,200,200]:[200,200]);
 assert.equal(context.pages().length,1);assert(browser.isConnected());assert(!page.isClosed());
 closing=true;await page.close();assert.equal(context.pages().length,0);
 expected=true;await browser.close();assert(!browser.isConnected());assert.equal(state,'active');
 pages=0;revision++;state='offline';pulse();
 console.log('OFFLINE_CONFIRMED',Date.now());
 const at=Date.now();
 while(!fs.existsSync('/tmp/drain'))await new Promise(r=>setTimeout(r,300));
 lost();console.log('DRAINED',Date.now()-at,log.length);
 finished=true;
}
watch().catch(e=>{lost();console.log('WATCH FAILED',e.name,e.stack?.split('\n').filter(l=>l.includes('super.mjs')).at(-1));});
process.on('SIGTERM',()=>{lost();if(finished)save('/ledger/stop',{epoch});process.exit(finished?0:1)});
