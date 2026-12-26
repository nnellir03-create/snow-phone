import {closeSync, fstatSync, readFileSync} from 'node:fs';
import {accountGateway} from './account-gateway.ts';
import {startRuntimeLog} from '../runtime-log.ts';
import {resendMail} from './account-mail.ts';
import {foreground} from './foreground.ts';
import {privateProxy} from './private-proxy.ts';
import type {Transport} from '../upstream.ts';

// A privileged supervisor passes the read-only descriptor, never the key in argv or env.
// Close it before the application starts or launches any workers.
export function deliveryFromDescriptor(fd:number,send:Transport){
  try{
    const info=fstatSync(fd);
    if(!info.isFile()||info.nlink!==1||info.uid!==0||(info.mode&0o777)!==0o600||info.size>256)
      throw Error('Invalid sender credential file');
    const bytes=readFileSync(fd);
    try{return resendMail(send,bytes.toString('ascii').trim())}
    finally{bytes.fill(0)}
  }finally{closeSync(fd)}
}

if(import.meta.main){
  startRuntimeLog();
  const env=process.env;
  if(process.versions.node!=='24.13.0'||env.SP_SCOPE!=='prod'||env.SP_ACCOUNTS!=='v1'||
     env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||process.getuid?.()!==21091||
     !env.SNOW_PHONE_OB_SERVER||!env.SNOW_PHONE_OB_PYTHON||env.SP_OWNER_BUDGET||env.SP_BACKGROUND)
    throw Error('Incompatible account runtime');
  const deliver=deliveryFromDescriptor(3,foreground().transport);
  const proxy=privateProxy(env);
  if(!proxy)throw Error('Missing authenticated private proxy');
  const app=await accountGateway({root:'/state/accounts',proxy,deliver,
    memory:{server:env.SNOW_PHONE_OB_SERVER,python:env.SNOW_PHONE_OB_PYTHON}});
  try{
    await app.listen({path:proxy.path});
    proxy.ready();
    process.once('SIGINT',()=>{void app.close()});
    process.once('SIGTERM',()=>{void app.close()});
  }catch(error){await app.close();throw error}
}
