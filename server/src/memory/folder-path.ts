import {fail} from '../contracts.ts';

export function folderPath(raw:string){
  const parts=raw.split(/[\\/]/).map(s=>s.trim()).filter(Boolean);
  if(!parts.length||parts.length>8||parts.some(p=>p==='.'||p==='..'||/[\x00-\x1f]/.test(p)))return fail(409,'memory_stale');
  return parts.join('/');
}
