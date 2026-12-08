import {randomBytes} from 'node:crypto';
import {createCore} from './app.ts';
import {ConfigRepository} from '../b2/repository.ts';
import {privateLocation} from '../b2/location.ts';

const port=Number(process.env.NELLIE_MUSIC_PORT||8765);
if(process.versions.node!=='24.13.0'||!Number.isInteger(port)||port<1024||port>65535||port===8766){
  console.error('Nellie core requires Node 24.13.0 and a valid loopback port other than 8766.');
  process.exit(1);
}
try{
  const bootstrap=randomBytes(32).toString('base64url');
  const tailnet=process.env.NELLIE_CORE_TAILNET==='1'?{
    origin:process.env.NELLIE_MUSIC_TAILNET_ORIGIN??'',login:process.env.NELLIE_MUSIC_TAILNET_LOGIN??'',
    bootstrap:randomBytes(32).toString('base64url')
  }:undefined;
  const app=createCore({port,bootstrap,tailnet,repository:new ConfigRepository(privateLocation())});
  try{
    const origin=await app.listen({host:'127.0.0.1',port});
    console.log('Nellie: '+origin+'/');
    console.log('Open locally (temporary model settings link): '+origin+'/model-settings/#'+bootstrap);
    if(tailnet)console.log('Open on private Tailnet (temporary model settings link): '+tailnet.origin+'/model-settings/#'+tailnet.bootstrap);
    process.once('SIGINT',()=>{void app.close();});
    process.once('SIGTERM',()=>{void app.close();});
  }catch(error){await app.close();throw error;}
}catch(error){
  console.error('Nellie core startup failed: '+(error instanceof Error&&'code' in error?error.code:'check database permissions and schema'));
  process.exitCode=1;
}
