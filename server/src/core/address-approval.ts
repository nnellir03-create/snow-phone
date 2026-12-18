import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {isIPv4} from 'node:net';
import {z} from 'zod';
import {EndpointPolicy} from '../upstream.ts';
import {fail} from '../contracts.ts';

// Mounted read-only from the operator. A short DNS proof only permits saving
// the base. It is never a request grant or an instruction to dial an address.
const proof=z.strictObject({base:z.string(),observed:z.number().int(),addresses:z.array(z.string()).min(1).max(64)});
export function addressApproval(dir='/run/sp-address',now=Date.now){
 return async(url:URL,signal:AbortSignal)=>{
  try{
   const d=lstatSync(dir);
   const name=join(dir,'address.json'),s=lstatSync(name);
   if(!d.isDirectory()||realpathSync(dir)!==dir||d.uid!==process.getuid?.()||(d.mode&0o7777)!==0o700||
      s.uid!==d.uid||!s.isFile()||s.nlink!==1||(s.mode&0o7777)!==0o400||s.size>8192)throw Error();
   const data=proof.parse(JSON.parse(readFileSync(name,'utf8')));
   const policy=new EndpointPolicy(async()=>data.addresses.map(address=>({address})));
   const age=now()-data.observed;
   if(age<0||age>=300000||url.href!==data.base||policy.base(data.base).href!==data.base||
      !data.addresses.every(isIPv4))throw Error();
   await policy.connect(url,signal);
  }catch{return fail(422,'endpoint_forbidden')}
 };
}
