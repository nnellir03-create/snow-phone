import {readFileSync,writeFileSync,unlinkSync,renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {evidence} from './isolated-host.ts';
import type {ManagedBudget} from '../business/managed-budget.ts';

// Offline only. The caller supplies the separately sealed, verified E3 tip.
// A stale on-disk snapshot or an in-process operator cannot clear the lease.
export function reconcileFlight(gate:ManagedBudget,path:string,tip:ReturnType<typeof evidence>['head']){
  const lease=path+'.lock',read=(key:string)=>JSON.parse(readFileSync(key,'utf8'));
  const owner=read(lease),flight=read(path+'.flight'),record=read(path);
  if(!tip||!Number.isSafeInteger(owner.pid)||owner.pid<=0||owner.generation!==tip?.generation||
    record.drained!==true||record.evidence.head.generation!==tip.generation||
    JSON.stringify(flight.head)!==JSON.stringify(tip)||JSON.stringify(evidence(gate))!==JSON.stringify(flight))
    throw Error('Flight proof mismatch');
  try{process.kill(owner.pid,0);throw Error('Live scheduler')}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ESRCH')throw e}
  const archive=path+'.interruption-'+randomUUID();
  writeFileSync(archive,JSON.stringify({owner,flight,record}),{flag:'wx',flush:true,mode:0o600});
  const db=gate.db;
  gate.repo.transaction(()=>{
    if(JSON.stringify(evidence(gate))!==JSON.stringify(flight))throw Error('Changed head');
    if(db.prepare("UPDATE managed_calls SET state='unknown' WHERE state='sent'").run().changes!==1)
      throw Error('Missing interrupted flight');
    db.exec('UPDATE managed_guard SET failures=failures+1');
    const has=(table:string)=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
    if(has('daily_runs'))db.exec("UPDATE daily_runs SET state='unknown' WHERE state='sent'");
    if(has('wake_runs')&&db.prepare("UPDATE wake_runs SET state='unknown' WHERE state='sent'").run().changes)
      db.exec('UPDATE wake_guard SET failures=failures+1');
    if(has('wake_events'))db.exec("UPDATE wake_events SET state='unknown',size=0 WHERE state='sent'");
  });
  writeFileSync(archive+'.new',JSON.stringify({...record,evidence:evidence(gate)}),{flag:'wx',flush:true,mode:0o600});
  renameSync(archive+'.new',path);
  unlinkSync(lease);
  return archive;
}
