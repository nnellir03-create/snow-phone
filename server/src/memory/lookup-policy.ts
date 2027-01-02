import {spaceId} from './spaces.ts';
import {automaticMemoryBoundary,declinesMemory,scopedObject} from '../policy/privacy.ts';
import type {MemoryWriter} from './jobs.ts';

export function currentLookup(w:MemoryWriter,role:string,empty=false){
  const history=w.db.prepare(`SELECT id FROM messages WHERE role_id=? AND author='user'
    AND deleted=0 AND replaced_by_attempt IS NULL ORDER BY ordinal DESC LIMIT 100`).all(role)
    .map(r=>w.source(role,String(r.id))).filter(s=>s!==undefined);
  const latest=history.shift();
  if(!latest)return empty;
  return !declinesMemory({current:{text:latest.text},history:history.reverse().map(s=>({role:'user',text:s.text}))});
}

export function sourceAllowed(w:MemoryWriter,role:string,message:string,permitted?:boolean,scope?:'scoped-read'){
  const source=w.source(role,message,scope??true);
  if(!source||source.author!=='user'||automaticMemoryBoundary(source.text)&&!(scope&&scopedObject(source.text)))return false;
  const space=spaceId(w,role);
  const origin=w.db.prepare('SELECT space FROM memory_space_sources WHERE role_id=? AND message=?').get(role,message);
  if((origin?.space??'private:'+role)!==space)return false;
  return (permitted??currentLookup(w,role))&&!declinesMemory({current:{text:source.text},history:[]});
}
