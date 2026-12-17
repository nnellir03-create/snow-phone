import {timeline} from './managed-timeline.mjs';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const mb=1048576;
export function auditLogs(dir){
  let total=0,largest=0,leak=false;
  const names=readdirSync(dir).filter(n=>/\.log(?:\.\d+)?$/.test(n));
  for(const n of names){
    const path=join(dir,n),bytes=statSync(path).size;
    total+=bytes;largest=Math.max(largest,bytes);
    if(bytes<=10*mb&&/fixture-\d+-|Synthetic activity|Synthetic diary|Bearer\s+\S+|[?&]key=|#bootstrap/i.test(readFileSync(path,'utf8')))leak=true;
  }
  return {total,largest,leak,ok:names.includes('stdout.log')&&names.includes('stderr.log')&&total<=100*mb&&largest<=10*mb&&!leak};
}
export function judge(dir){
  const read=name=>readFileSync(join(dir,name),'utf8'),json=name=>JSON.parse(read(name));
  const result=json('result.json'),plan=json('plan.json'),logs=auditLogs(dir);
  const rows=read('samples.jsonl').trim().split('\n').map(line=>JSON.parse(line));
  if(rows.length!==1471)return {pass:false,reason:'Incomplete sampling',samples:rows.length};
  const run=rows.slice(30),a=run[0],b=run.at(-1);
  const drains=run.filter(s=>s.index%60===59);
  const delta=key=>(drains.slice(-2).reduce((n,s)=>n+s.mem[key],0)-drains.slice(0,2).reduce((n,s)=>n+s.mem[key],0))/2/mb;
  const cpu=run.map(s=>s.cpuPct).sort((x,y)=>x-y),idle=run.filter(s=>s.index%60>=55);
  const size=s=>s.sizes.reduce((n,v)=>n+v,0);
  const calls=b.endpoint.calls;
  const {waits,...audit}=timeline(read('queue.jsonl').trim().split('\n').map(line=>JSON.parse(line)),a.at,b.at);
  const checks={
    scripts:['soak','fixture','timeline','judge'].every(key=>{
      const src=readFileSync(new URL('./managed-'+key+'.mjs',import.meta.url),'utf8');
      const sha=text=>createHash('sha256').update(text).digest('hex');
      const lf=src.replaceAll('\r\n','\n');
      return [sha(lf),sha(lf.replaceAll('\n','\r\n'))].includes(plan[key==='soak'?'script':key]);
    }),
    transitions:audit.peak<=32&&audit.oldest<=120000&&audit.received===b.received&&audit.closed+audit.pending===audit.received&&
      audit.dispatched===Object.values(calls).reduce((n,v)=>n+v,0)&&!audit.inFlight,
    plan:createHash('sha256').update(read('plan.json')).digest('hex')===json('plan.sha256')&&
      plan.warm===30&&plan.step===60000&&plan.count===1440&&plan.policy.zone==='UTC',
    complete:rows.length===1471&&b.elapsed>=88200000&&rows.every((s,i)=>s.index===i-30&&(!i||
      s.at>rows[i-1].at&&s.at-rows[i-1].at<90000&&s.tip>=rows[i-1].tip)),
    logs:logs.ok,
    workload:calls.schedule>=4&&calls.diary>=4&&calls.memory>=24&&calls.wake>=1&&b.received+b.rejected>=360&&
      run.some(s=>s.children.length)&&b.totals.every(r=>r.state==='settled')&&
      b.totals.reduce((n,r)=>n+r.n,0)===Object.values(calls).reduce((x,y)=>x+y,0),
    memory:delta('rss')<=64&&delta('heapUsed')<=32&&run.every(s=>s.mem.rss<=512*mb),
    cpu:cpu[Math.floor(cpu.length*.95)]<=50&&idle.reduce((n,s)=>n+s.cpuPct,0)<=5*idle.length&&
      !run.some((s,i)=>i>=4&&run.slice(i-4,i+1).every(r=>r.cpuPct>90)),
    store:size(b)-size(a)<=256*mb&&b.sizes[1]+b.sizes[3]<=32*mb&&result.integrity.length===2&&
      result.integrity.every(v=>v==='ok')&&result.duplicates===0,
    queue:run.every(s=>s.ready<=32&&s.oldest<=120000)&&drains.length===24&&drains.every(s=>!s.ready&&!s.active),
    handles:drains.every(s=>s.handles<=a.handles+5&&s.tcp<=a.tcp+5),
    dispatch:!result.extra&&result.peak<=1&&!result.obRemaining&&!b.active&&run.every(s=>s.endpoint.peak<=1),
    internal:Object.values(result.checks).length>=8&&Object.values(result.checks).every(x=>x===true)
  };
  return {audit,pass:Object.values(checks).every(Boolean),checks,logs,calls,observations:run.length,
    violations:run.filter(s=>s.oldest>120000).map(s=>[s.index,s.oldest]),
    rawAge:Math.max(...run.map(s=>s.rawAge??s.oldest)),oldest:Math.max(...run.map(s=>s.oldest))};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=judge(process.argv[2]);console.log(JSON.stringify(result,null,2));
  if(!result.pass)process.exitCode=1;
}
