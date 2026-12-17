import {openSync,writeFileSync,renameSync,fsyncSync,closeSync,readFileSync,statSync,statfsSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ManagedBudget} from '../business/managed-budget.ts';
import {wakeSeal} from '../business/wake-budget.ts';
import type {openAuthority} from '../business/authority.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {Transport} from '../upstream.ts';
import type {WakeOptions} from './character-wake.ts';
import type {DailyOptions} from './character-daily.ts';

type Authority=Awaited<ReturnType<typeof openAuthority>>;
export function evidence(gate:ManagedBudget){
  return {head:gate.repo.watermark(),ledger:gate.seal(),wake:wakeSeal(gate.db)};
}
function durable(path:string,value:unknown){
  const temp=path+'.'+randomUUID(),fd=openSync(temp,'wx',0o600);
  try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd)}finally{closeSync(fd)}
  renameSync(temp,path);
}
export function room(root:string,generation:string,limit=256*1024*1024){
  const dir=join(root,generation),fs=statfsSync(dir);
  let total=0;
  for(const f of ['snow-phone-business.sqlite3','history.sqlite3']){
    for(const suffix of ['','-wal','-journal']){
      const path=join(dir,f+suffix);
      if(!suffix||existsSync(path))total+=statSync(path).size;
    }
  }
  return total<limit&&fs.bavail*fs.bsize>64*1024*1024;
}

// Reserved synthetic destinations only. Never forward a header or credential to a different origin.
export function simulation(ports:readonly number[]):Transport{
  if(ports.length!==2||ports.some(port=>!Number.isInteger(port)||port<10240||port>65535))throw Error('Invalid mock ports');
  return async(url,req)=>{
    const index=['https://wake.example','https://second.example'].indexOf(url.origin);
    if(index<0||req.method!=='POST'||!req.body||url.username||url.password)throw Error('Simulation only');
    const values=Object.entries(req.headers).filter(([k])=>/authorization|api-key/i.test(k)).map(([,v])=>v.replace(/^Bearer /,''));
    if(values.length!==1||!new RegExp('^fixture-'+index+'-[0-9]+$').test(values[0]))throw Error('Synthetic binding mismatch');
    return fetch('http://127.0.0.1:'+ports[index]+'/',{method:'POST',redirect:'error',signal:req.signal,
      headers:{'content-type':'application/json','x-fixture-version':values[0].split('-')[2]},body:Uint8Array.from(req.body)});
  };
}

export function isolatedHost(authority:Authority,models:ConfigRepository,root:string,proof:string,ports:number[],now=Date.now){
  const lease=proof+'.lock';
  // Crash leaves the lease in place. Only offline reconciliation may release it.
  writeFileSync(lease,JSON.stringify({pid:process.pid,generation:authority.generation}),{flag:'wx',mode:0o600});
  const transport=simulation(ports);
  const gate=new ManagedBudget(authority.repo,models,now,()=>room(root,authority.generation),
    ()=>durable(proof+'.flight',evidence(gate)));
  const record=JSON.parse(readFileSync(proof,'utf8'));
  const p=gate.read()?.p;
  if(!p||p.source!==authority.generation||record.drained!==true||
    JSON.stringify(record.evidence)!==JSON.stringify(evidence(gate))||
    gate.db.prepare("SELECT 1 FROM managed_calls WHERE state='sent'").get())
    throw Error('Offline reconciliation required');
  const common={verifiedHead:record.evidence.head,zone:p.zone,drained:true,managed:gate,now};
  const daily:DailyOptions={...common,modes:{diary:'server',schedule:'server'},permission:(role,kind)=>gate.grant(role,kind)};
  const wake:WakeOptions={...common,grant:role=>gate.grant(role,'habit')??gate.grant(role,'event')??gate.grant(role,'idle'),
    desktop:()=>record.desktop,protection:{enabled:true,tariff:'mock-v1',managedFixture:true,seal:record.evidence.wake}};
  return {options:{daily,wake,managed:gate,transport},stop:()=>{gate.stopped=true},close:()=>{
    gate.stopped=true;
    authority.guard();
    if(gate.db.prepare("SELECT 1 FROM managed_calls WHERE state='sent'").get())throw Error('Drain required');
    durable(proof,{...record,evidence:evidence(gate)});
    unlinkSync(lease);
  }};
}
