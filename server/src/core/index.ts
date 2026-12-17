import {openTestHost} from './test-host.ts';
import {privateProxy} from './private-proxy.ts';
import {randomBytes} from 'node:crypto';
import {renameSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {openAuthority} from '../business/authority.ts';
import {createCore} from './app.ts';
import {ConfigRepository} from '../b2/repository.ts';
import {privateLocation} from '../b2/location.ts';

const port=Number(process.env.SNOW_PHONE_MUSIC_PORT??process.env.NELLIE_MUSIC_PORT??8765);
if(process.versions.node!=='24.13.0'||!Number.isInteger(port)||port<1024||port>65535||port===8766){
  console.error('Snow Phone core requires Node 24.13.0 and a valid loopback port other than 8766.');
  process.exit(1);
}
try{
  const proxy=privateProxy(process.env);
  const bootstrap=randomBytes(32).toString('base64url');
  const tailnet=(process.env.SNOW_PHONE_CORE_TAILNET??process.env.NELLIE_CORE_TAILNET)==='1'?{
    origin:(process.env.SNOW_PHONE_MUSIC_TAILNET_ORIGIN??process.env.NELLIE_MUSIC_TAILNET_ORIGIN)??'',login:(process.env.SNOW_PHONE_MUSIC_TAILNET_LOGIN??process.env.NELLIE_MUSIC_TAILNET_LOGIN)??'',
    bootstrap:randomBytes(32).toString('base64url')
  }:undefined;
  const database=privateLocation();
  const authorityRoot=(process.env.SNOW_PHONE_BUSINESS_ROOT??process.env.NELLIE_BUSINESS_ROOT);
  if(authorityRoot!==undefined&&!authorityRoot.trim())throw Error('Missing authority root');
  const authority=authorityRoot===undefined?undefined:await openAuthority(authorityRoot);
  const root=process.env.SNOW_PHONE_MEMORY_ROOT??process.env.NELLIE_MEMORY_ROOT;
  const server=process.env.SNOW_PHONE_OB_SERVER??process.env.NELLIE_OB_SERVER;
  const python=process.env.SNOW_PHONE_OB_PYTHON??process.env.NELLIE_OB_PYTHON;
  const memoryConfig=root&&server&&python?{root,server,python}:undefined;
  if(proxy&&tailnet)throw Error('Conflicting access modes');
  const repository=new ConfigRepository(database);
  const test=process.env.SP_F2_TEST===undefined?undefined:
    authority&&memoryConfig&&!proxy&&!tailnet?await openTestHost(authority.repo,repository):
    (()=>{throw Error('Incompatible TEST configuration')})();
  const app=createCore({proxy,memoryConfig,port,bootstrap,tailnet,authority,repository,...test?.options});
  if(test)app.addHook('preClose',async()=>test.stop());
  try{
    if(proxy){
      await app.listen({path:proxy.path});
      proxy.ready();
    }else{
    const origin=await app.listen({host:'127.0.0.1',port});
    const links=join(dirname(database),'session-links.txt');
    const pending=links+'.'+randomBytes(8).toString('hex')+'.tmp';
    const settingsLinks=[origin+'/model-settings/#'+bootstrap];
    if(tailnet)settingsLinks.push(tailnet.origin+'/model-settings/#'+tailnet.bootstrap);
    try{
      writeFileSync(pending,settingsLinks.join('\n')+'\n',{flag:'wx',mode:0o600});
      renameSync(pending,links);
    }finally{rmSync(pending,{force:true});}
    console.log('Snow Phone: '+origin+'/');
    console.log('Temporary model settings links are in session-links.txt in the private configuration directory.');
    }
    process.once('SIGINT',()=>{void app.close();});
    process.once('SIGTERM',()=>{void app.close();});
  }catch(error){await app.close();throw error;}
}catch(error){
  console.error('Snow Phone core startup failed: '+(error instanceof Error&&'code' in error?error.code:'check database permissions and schema'));
  process.exitCode=1;
}
