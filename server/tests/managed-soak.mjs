import {trace} from './managed-timeline.mjs';
import {judge} from './managed-judge.mjs';
import {fork} from 'node:child_process';
import {channel} from 'node:diagnostics_channel';
import {writeFileSync,appendFileSync,statSync,existsSync,readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID,createHash} from 'node:crypto';
import {cpus,totalmem,release} from 'node:os';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {createCore} from '../dist/core/app.js';
import {isolatedHost} from '../dist/core/isolated-host.js';
import {seed,append,mock,roles} from './managed-fixture.mjs';

const [dir,mode]=process.argv.slice(2);
if(!dir||!['fixed','clear','smoke','endpoint'].includes(mode))throw Error('Missing isolated run directory or mode');
const path=name=>join(dir,name);
const write=(name,data)=>writeFileSync(path(name),JSON.stringify(data,null,2),{flag:'wx'});
const hash=data=>createHash('sha256').update(data).digest('hex');
const log=(name,data)=>appendFileSync(path(name),JSON.stringify(data)+'\n');
if(mode==='endpoint'){
  const retained=[];
  const server=await mock((kind,key)=>{
    if(process.argv[4]==='fixed')retained.push({kind,key});
  });
  process.send(server.port);
  process.on('message',msg=>{
    if(msg==='stop'){server.server.closeAllConnections();server.server.close(()=>process.exit(0));return}
    process.send({rss:process.memoryUsage().rss,cpu:process.cpuUsage(),calls:server.counts,peak:server.peak(),retained:retained.length});
  });
  process.on('disconnect',()=>process.exit(1));
}else{
  const ob=new Set();
  channel('child_process').subscribe(({process:child})=>{
    child.once('spawn',()=>{
      if(child.spawnfile===process.env.SNOW_PHONE_OB_PYTHON){
        ob.add(child.pid);child.once('exit',()=>ob.delete(child.pid));
      }
    });
  });
  const f=await seed();
  const limits={rssDelta:64,heapDelta:32,rssPeak:512,idleCpu:5,p95Cpu:50,maxHotMinutes:4,dbGrowth:256,wal:32,queue:32,
    oldestSeconds:120,drainMinutes:5,concurrency:1,handlesDelta:5,connectionsDelta:5,logFile:10,logTotal:100};
  const smoke=mode==='smoke',step=smoke?1000:60000,warm=smoke?0:30,count=smoke?20:1440;
  const plan={mode,queueClock:'UTC cumulative token intervals via queue.jsonl; rawAge and latest window retained',timeline:hash(readFileSync(new URL('./managed-timeline.mjs',import.meta.url))),judge:hash(readFileSync(new URL('./managed-judge.mjs',import.meta.url))),node:process.version,os:release(),cpu:cpus()[0].model,cores:cpus().length,ram:totalmem(),
    limits,step,warm,count,policy:f.p,root:f.root,load:'4 roles, 5 min rotation, 4 hourly contenders and one F1 batch, no new work min 55-59, daily per role',
    script:hash(readFileSync(fileURLToPath(import.meta.url))),fixture:hash(readFileSync(new URL('./managed-fixture.mjs',import.meta.url)))};
  write('plan.json',plan);write('plan.sha256',hash(readFileSync(path('plan.json'))));
  const child=fork(fileURLToPath(import.meta.url),[dir,'endpoint',mode],{stdio:['ignore','ignore','inherit','ipc']});
  try{
    const [port]=await once(child,'message');
    const host=isolatedHost(f.authority,f.models,f.live,f.proof,[port,port]);
    const caps=new Map(),bindings=new Map();
    let worker,daily;
    host.options.wake.events={adapters:caps,binding:(_s,_t,cap)=>bindings.get(cap)};
    host.options.wake.attach=w=>worker=w;
    host.options.daily.attach=w=>daily=w;
    const app=createCore({...host.options,managedClose:host.close,authority:f.authority,repository:f.models,
      memoryConfig:{root:join(f.root,'vault'),python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER},
      port:mode==='fixed'?18481:18482,bootstrap:randomUUID()});
    const db=f.repo.db;
    const flush=trace(db,row=>log('queue.jsonl',row));
    for(const r of roles)append(f.repo,r);
    await app.listen({host:'127.0.0.1',port:mode==='fixed'?18481:18482});
    const started=performance.now(),wall=Date.now();
    write('start.json',{started:wall,pid:process.pid,mock:child.pid,ends:wall+(count+warm)*step});
    let prior=process.cpuUsage(),last=started,rotation=0,received=0,rejected=0;
    const samples=[],sizes=()=>['snow-phone-business.sqlite3','history.sqlite3'].flatMap(file=>['','-wal'].map(ext=>{
      const p=join(f.live,f.authority.generation,file+ext);return existsSync(p)?statSync(p).size:0;
    }));
    const q=sql=>db.prepare(sql).get().n;
    for(let index=-warm;index<=count;index++){
      const due=started+(warm+index)*step;
      while(performance.now()<due)await sleep(Math.ceil(due-performance.now()));
      const at=Date.now(),min=(index+60)%60;
      for(const [cap,b] of bindings)if(at>=b.expires){caps.delete(cap);bindings.delete(cap)}
      const submit=role=>{
        const cap=Symbol(),id=randomUUID();caps.set(cap,'alpha');
        bindings.set(cap,{scope:'lab',object:id,roles:[role],sourceEpoch:'one',typeEpoch:'one',version:1,expires:at+1800001});
        const outcome=worker.receive(cap,JSON.stringify({id:'alpha-'+id,type:'pulse',at}));
        if(outcome==='waiting')received++;else rejected++;
      };
      if(index<count&&min<55&&min%5===0){
        if(index===0||index>0&&new Date(at).getUTCHours()===0&&new Date(at).getUTCMinutes()<5){
          for(const role of roles.slice(1))append(f.repo,role);
        }
        submit(roles[rotation++%4]);
        if(min===0){
          for(const role of roles)submit(role);
          f.repo.transaction(()=>db.exec("UPDATE memory_settings SET value=json_set(value,'$.organize',json('true'),'$.interval',1) WHERE role_id='a'"));
          append(f.repo,'a');
        }
        await worker.tick();await daily.tick();
      }
      if(smoke&&index===10)await daily.tick();
      const mem=process.memoryUsage(),cpu=process.cpuUsage(),ts=performance.now();
      const cpuPct=(cpu.user+cpu.system-prior.user-prior.system)/Math.max(1,ts-last)/10;
      last=ts;prior=cpu;
      child.send('sample');const [endpoint]=await once(child,'message');
      const pids=[...ob].filter(Number.isInteger);
      const children=pids.length?JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
        '$p=@('+pids.join(',')+');$c=@(Get-CimInstance Win32_Process -Filter "'+pids.map(id=>'ParentProcessId='+id).join(' OR ')+'" | Select-Object -ExpandProperty ProcessId);ConvertTo-Json -Compress -InputObject @(Get-Process -Id ($p+$c) -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,CPU,HandleCount)'],
        {windowsHide:true,encoding:'utf8',timeout:10000})): [];
      const resources=process.getActiveResourcesInfo();
      const waiting=db.prepare("SELECT role,due,deadline,token FROM wake_events WHERE state='waiting'").all();
      const ready=waiting.filter(r=>r.due<=at&&at<r.deadline&&worker.select(r.role)?.event?.token===r.token);
      const active=q("SELECT count(*) n FROM managed_calls WHERE state='sent'");
      const jobs=db.prepare("SELECT created FROM memory_jobs WHERE state='pending'").all();
      // This sealed fixture uses UTC. Waiting through quiet hours or the inter-send
      // embargo is ineligible. Retain original ages and both boundaries for review.
      const quietEnd=Math.floor(at/86400000)*86400000+8*3600000;
      const nextSend=db.prepare('SELECT next_send FROM wake_guard WHERE id=1').get().next_send;
      const rawAge=Math.max(0,...ready.map(r=>at-r.due));
      const eligible=ready.map(r=>Math.max(r.due,quietEnd,nextSend));
      const jobsSince=jobs.map(j=>j.created);
      const sample={index,at,elapsed:ts-started,cpuPct,mem,handles:resources.length,tcp:resources.filter(s=>s.includes('TCP')).length,
        sizes:sizes(),tip:f.repo.watermark().sequence,endpoint,children,received,rejected,waiting:waiting.length,
        ready:ready.length+jobs.length,delayed:waiting.length-ready.length,rawAge,quietEnd,nextSend,due:ready.map(r=>r.due),jobsSince,
        oldest:Math.max(0,...eligible.concat(jobsSince).map(stamp=>at-stamp)),active,
        totals:db.prepare('SELECT task,state,count(*) n FROM managed_calls GROUP BY task,state').all()};
      flush();log('samples.jsonl',sample);
      if(index>=0)samples.push(sample);
    }
    const lastSample=samples.at(-1);
    db.exec('PRAGMA optimize');
    const walCheck=db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
    const integrity=['main','history'].map(scope=>db.prepare('PRAGMA '+scope+'.integrity_check').get().integrity_check);
    const duplicates=q('SELECT count(*) n FROM (SELECT token FROM managed_calls GROUP BY token HAVING count(*)>1)');
    host.stop();flush();await app.close();
    await sleep(1000);
    child.send('sample');const [after]=await once(child,'message');
    const median=values=>{values.sort((a,b)=>a-b);return (values.at(0)+values.at(-1))/2};
    const drain=samples.filter(s=>s.index%60===59),mb=1048576;
    const trend=k=>(median(drain.slice(-2).map(s=>s.mem[k]))-median(drain.slice(0,2).map(s=>s.mem[k])))/mb;
    const peak=f=>Math.max(...samples.map(f)),idle=samples.filter(s=>s.index%60>=55);
    const cpu=samples.map(s=>s.cpuPct).sort((a,b)=>a-b);
    const sum=s=>s.sizes.reduce((a,b)=>a+b,0);
    const result={mode,minutes:samples.length-1,elapsed:lastSample.elapsed-warm*step,integrity,duplicates,
      rssGrowth:trend('rss'),heapGrowth:trend('heapUsed'),peakRSS:peak(s=>s.mem.rss)/mb,dbGrowth:(sum(lastSample)-sum(samples[0]))/mb,
      wal:(lastSample.sizes[1]+lastSample.sizes[3])/mb,p95:cpu[Math.floor(cpu.length*.95)],idleCPU:idle.reduce((n,s)=>n+s.cpuPct,0)/idle.length,
      queue:peak(s=>s.ready),oldest:peak(s=>s.oldest),peak:after.peak,calls:after.calls,
      drain:drain.map(s=>[s.ready,s.active,s.handles,s.tcp]),obRemaining:ob.size,
      extra:JSON.stringify(after.calls)!==JSON.stringify(lastSample.endpoint.calls),totals:lastSample.totals};
    const checks={
      continuous:samples.length===1441&&result.elapsed>=86400000&&samples.every((s,i)=>!i||
        (s.at>samples[i-1].at&&s.at-samples[i-1].at<90000&&s.tip>=samples[i-1].tip)),
      workload:['wake','memory','schedule','diary'].every(k=>after.calls[k]>0)&&samples.some(s=>s.children.length),
      memory:result.rssGrowth<=64&&result.heapGrowth<=32&&result.peakRSS<=512,
      cpu:result.p95<=50&&result.idleCPU<=5&&!samples.some((_,i)=>i>=4&&samples.slice(i-4,i+1).every(s=>s.cpuPct>90)),
      store:result.dbGrowth<=256&&result.wal<=32&&integrity.every(v=>v==='ok')&&!duplicates,
      queue:result.queue<=32&&result.oldest<=120000&&drain.every(s=>!s.active&&!s.ready),
      handles:drain.every(s=>s.handles<=samples[0].handles+5&&s.tcp<=samples[0].tcp+5),
      dispatch:!result.extra&&result.peak<=1&&!result.obRemaining&&!lastSample.active
    };
    write('result.json',{...result,walCheck,checks});
    if(!smoke){const verdict=judge(dir);write('verdict.json',verdict);if(!verdict.pass)process.exitCode=1}
  }finally{child.send('stop');await once(child,'exit')}
}
