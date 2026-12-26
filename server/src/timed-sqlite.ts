import {DatabaseSync,type StatementSync} from 'node:sqlite';
import {loggingEnabled,recordDatabase} from './runtime-log.ts';

type Database='accounts'|'models'|'business'|'history'|'ob-lease';
type Cursor=ReturnType<StatementSync['iterate']>;
const verbs=/^\s*(select|insert|update|delete|replace|pragma|with|attach|detach|vacuum|explain)\b/i;

function measure<T>(database:Database,operation:string,run:()=>T){
  const start=performance.now();
  let problem;
  try{return run();}
  catch(error){problem=error;throw error;}
  finally{recordDatabase(database,operation,performance.now()-start,problem);}
}

// SQLite steps lazily. Count the native calls, excluding time spent processing rows.
function iterate(database:Database,operation:string,open:()=>Cursor){
  const start=performance.now();
  let cursor:Cursor;
  try{cursor=open();}
  catch(error){recordDatabase(database,operation,performance.now()-start,error);throw error;}
  let elapsed=performance.now()-start,reported=false;
  const step=(run:()=>ReturnType<Cursor['next']>)=>function(this:Cursor){
    const before=performance.now();
    let problem,done=true;
    try{
      const row=run.call(this);
      done=!!row.done;
      return row;
    }catch(error){problem=error;throw error;}
    finally{
      elapsed+=performance.now()-before;
      if(done&&!reported){
        reported=true;
        recordDatabase(database,operation,elapsed,problem);
      }
    }
  };
  cursor.next=step(cursor.next);
  cursor.return=step(cursor.return!);
  return cursor;
}

// Keep native handles for SQLite backup and disposal. No global prototype changes.
export function openDatabase(database:Database,...args:ConstructorParameters<typeof DatabaseSync>){
  if(!loggingEnabled())return new DatabaseSync(...args);
  const db=measure(database,'open',()=>new DatabaseSync(...args));
  const {exec,close,prepare}=db;
  db.exec=function(sql){return measure(database,'exec',()=>exec.call(this,sql));};
  db.close=function(){return measure(database,'close',()=>close.call(this));};
  db.prepare=function(...params){
    const verb=typeof params[0]==='string'&&verbs.exec(params[0])?.[1].toLowerCase()||'other';
    const stmt=measure(database,'prepare.'+verb,()=>prepare.apply(this,params));
    for(const method of ['all','get','run'] as const){
      const native=stmt[method],operation=method+'.'+verb;
      stmt[method]=function(this:StatementSync,...values:unknown[]){
        return measure(database,operation,()=>Reflect.apply(native,this,values));
      };
    }
    const native=stmt.iterate;
    stmt.iterate=function(...values){
      return iterate(database,'iterate.'+verb,()=>Reflect.apply(native,this,values));
    };
    return stmt;
  };
  return db;
}
