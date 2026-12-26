import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {fail} from '../contracts.ts';

export function canonical(value:unknown):unknown{
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0)
    .map(([key,item])=>[key,canonical(item)]));
  return value;
}

export function canonicalDigest(value:unknown):string{
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

export function readSnapshot<T>(db:DatabaseSync,read:()=>T):T{
  db.exec('BEGIN');
  try{return read();}
  finally{db.exec('ROLLBACK');}
}

// Call inside the domain's write transaction after its access checks.
export function applyOperation<T>(db:DatabaseSync,id:string,digest:string,apply:()=>T){
  const receipt=db.prepare('SELECT digest,result FROM operations WHERE id=?').get(id);
  if(receipt){
    if(receipt.digest!==digest)return fail(409,'business_operation_conflict');
    return {result:JSON.parse(String(receipt.result)) as T,replayed:true};
  }
  const result=apply();
  db.prepare('INSERT INTO operations VALUES(?,?,?)').run(id,digest,JSON.stringify(result));
  return {result,replayed:false};
}
