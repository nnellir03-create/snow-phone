import {lstatSync,readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {checkpoint} from './activity.mjs';
function read(dir,file){
 const name=join(dir,file),s=lstatSync(name);
 if(realpathSync(name)!==resolve(name)||!s.isFile()||s.nlink!==1||(s.mode&0o077)!==0||s.size>1048576)
  throw Error('Unsafe evidence');
 return JSON.parse(readFileSync(name,'utf8'));
}
// Caller holds the maintenance lock, with app and publisher stopped.
// Never import live approvals, signing keys, or sessions from the archive.
export function stage(state,journal,target){
 function drained(){
  for(const path of [join(state,'running'),join(journal,'publishing')])
   if(lstatSync(path,{throwIfNoEntry:false}))throw Error('Not drained');
 }
 drained();
 const clean=read(state,'clean.json'),tip=read(journal,'tip.json'),pin=checkpoint(clean,tip);
 checkpoint(read(state,'clean.json'),read(journal,'tip.json'),pin);drained();
 writeFileSync(join(target,'background.json'),JSON.stringify({clean,tip}),{flag:'wx',mode:0o600});
 return pin;
}
export function verifyRestore(dir,external){
 const {clean,tip}=read(dir,'background.json');
 return checkpoint(clean,tip,external);
}
