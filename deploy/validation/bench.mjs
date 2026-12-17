import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {ProfileRepository} from '/app/server/dist/business/profile-repository.js';
import {ConfigRepository} from '/app/server/dist/b2/repository.js';
import {createCore} from '/app/server/dist/core/app.js';
import {BackgroundQueue} from '/app/server/dist/core/background.js';
import {OBAdapter} from '/app/server/dist/memory/ob.js';
const start=Date.now(),url='https://provider.example/custom/',port=8765,origin='http://127.0.0.1:8765',bootstrap=randomUUID();
const repository=new ConfigRepository(':memory:');repository.approve(url,0);
repository.activate(repository.save({base:url,key:randomUUID(),label:'fixture',model:'fixture',protocol:'openai-compatible',parameters:{temperature:0,topP:0}},1),2);
let inv=0,calls=0,chat=0,sse=0,writes=0,reads=0;
const repo=new ProfileRepository('/state/q.db');
repo.db.exec("INSERT INTO profiles VALUES('char','a',0,1,'{}')");
const q=new BackgroundQueue(repo,new Map([['work',{enabled:()=>true,allows:()=>true,run:()=>{calls++;return 'done'}}]]));
const role=q.forRole('a');
const app=createCore({port,bootstrap,repository,transport:async(_,req)=>{
 inv++;const b=JSON.parse(req.body);await wait(30);
 const content=JSON.stringify({reply:'Synthetic response'});
 return b.stream?new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}}):Response.json({choices:[{message:{content}}]});
}});
const obs=['alpha','beta'].map(r=>new OBAdapter({root:'/state/mem',python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER},r,'synthetic'));
const headers={host:'127.0.0.1:8765',origin},pre='/api/v1/b2';
const rss=o=>o.process?Number(readFileSync('/proc/'+o.process.pid+'/status','utf8').match(/VmRSS:\s+(\d+)/)[1]):0;
const sample=phase=>console.log(JSON.stringify({phase,ms:Date.now()-start,rssKiB:process.memoryUsage().rss/1024,heap:process.memoryUsage().heapUsed,ob:obs.map(rss),chat,sse,inv,calls,writes,reads,peak:+readFileSync('/sys/fs/cgroup/memory.peak','utf8')}));
const times=[];
async function request(stream,long){
 const t=Date.now(),input={current:{text:'Synthetic chat'},history:[]};
 if(long)input.persona={name:'Sample',background:'a'.repeat(16000),prompt:'b'.repeat(5000)};
 const res=await app.inject({url:pre+'/language/private-chat',method:'POST',headers,payload:{turnId:randomUUID(),attemptId:randomUUID(),stream,input,context:{}}});
 assert.equal(res.statusCode,200);if(stream){assert.match(res.body,/event: done/);sse++}else{assert.equal(res.json().reply.bubbles[0],'Synthetic response');chat++}
 times.push(Date.now()-t);assert(times.at(-1)<4000);
}
async function cycle(i,peak){
 const t=Date.now(),ob=obs[peak?i%2:0],j={kind:'work',event:'e'+i,due:1};
 const f=request(i%2===1,peak);
 assert(role.schedule(j));assert(!role.schedule(j));q.tick(5);q.tick(6);assert.equal(role.query({kind:j.kind,event:j.event}).state,'done');
 await f;
 const term=ob===obs[0]?'quokkafern':'maplegrove';
 if(i===0||i===1||i%5===0){await ob.hold(term+' synthetic '+i,'sample '+i,'event',6,'synthetic');writes++}
 if(peak){await Promise.all([obs[0].search('quokkafern'),obs[1].hold('maplegrove synthetic parallel '+i,'parallel '+i,'event',6,'synthetic')]);writes++;reads++}
 assert((await ob.search(term)).length>0);reads++;
 assert.equal(calls,i+1);
 assert(Date.now()-t<20000);
}
try{
 const session=await app.inject({url:pre+'/session',method:'POST',headers:{...headers,authorization:'Bearer '+bootstrap}});
 headers.cookie=session.headers['set-cookie'].split(';')[0];headers['x-snow-csrf']=session.json().csrf;
 await obs[0].health();await wait(2000);sample('idle');
 await cycle(0,false);sample('normal');
 {
 const begin=Date.now();
 for(let i=1;i<=(process.argv[2]==='quick'?2:60);i++){
  if(i===1)await obs[1].health();
  await cycle(i,i<=4);
  if(i<=4||i%5===0)sample(i<=4?'peak':'steady');
  await wait(Math.max(0,begin+i*5000-Date.now()));
 }
 }
 sample('end'); times.sort((a,b)=>a-b);console.log('latency_ms',times[Math.floor(times.length/2)],times[Math.floor(times.length*.95)],times.at(-1));
}finally{
 const pids=obs.filter(o=>o.process).map(o=>o.process.pid);await Promise.all(obs.map(o=>o.close()));await app.close();repo.close();await wait(200);assert(pids.every(pid=>!existsSync('/proc/'+pid)));console.log('reaped',pids.length)
}
