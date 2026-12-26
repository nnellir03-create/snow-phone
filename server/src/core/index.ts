import {startRuntimeLog} from '../runtime-log.ts';
import {ownerHost} from './owner-host.ts';
import {foreground} from './foreground.ts';
import {addressApproval} from './address-approval.ts';
import {productionHost,productionRequested} from './production-host.ts';
import {isolatedHost} from './isolated-host.ts';
import {openTestHost} from './test-host.ts';
import {privateProxy} from './private-proxy.ts';
import {randomBytes} from 'node:crypto';
import {renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir,homedir} from 'node:os';
import {realpathSync,lstatSync} from 'node:fs';
import {dirname, join,basename,resolve} from 'node:path';
import {openAuthority} from '../business/authority.ts';
import {createCore} from './app.ts';
import {ConfigRepository} from '../b2/repository.ts';
import {privateLocation} from '../b2/location.ts';

startRuntimeLog();
const port=Number(process.env.SNOW_PHONE_MUSIC_PORT??process.env.NELLIE_MUSIC_PORT??8765);
if(process.versions.node!=='24.13.0'||!Number.isInteger(port)||port<1024||port>65535||port===8766){
  console.error('Snow Phone core requires Node 24.13.0 and a valid loopback port other than 8766.');
  process.exit(1);
}
try{
  const synthetic=process.env.SNOW_PHONE_SYNTHETIC_PROOF!==undefined||
    process.env.SNOW_PHONE_SYNTHETIC_ONLY!==undefined||process.env.SNOW_PHONE_SYNTHETIC_PORTS!==undefined;
  if(synthetic&&(process.env.SP_PRIVATE_MODE!==undefined||process.env.SP_PRIVATE_ORIGIN!==undefined||
    process.env.SP_F2_TEST!==undefined||process.env.SP_SCOPE!==undefined&&process.env.SP_SCOPE!=='test'))
    throw Object.assign(Error('Conflicting synthetic startup'),{code:'Conflicting synthetic startup'});
  const production=productionRequested(process.env);
  const proxy=privateProxy(process.env);
  const bootstrap=randomBytes(32).toString('base64url');
  const tailnet=(process.env.SNOW_PHONE_CORE_TAILNET??process.env.NELLIE_CORE_TAILNET)==='1'?{
    origin:(process.env.SNOW_PHONE_MUSIC_TAILNET_ORIGIN??process.env.NELLIE_MUSIC_TAILNET_ORIGIN)??'',login:(process.env.SNOW_PHONE_MUSIC_TAILNET_LOGIN??process.env.NELLIE_MUSIC_TAILNET_LOGIN)??'',
    bootstrap:randomBytes(32).toString('base64url')
  }:undefined;
  const proof=process.env.SNOW_PHONE_SYNTHETIC_PROOF;
  const authorityRoot=process.env.SNOW_PHONE_BUSINESS_ROOT??process.env.NELLIE_BUSINESS_ROOT;
  const root=process.env.SNOW_PHONE_MEMORY_ROOT??process.env.NELLIE_MEMORY_ROOT;
  if(proof!==undefined||process.env.SNOW_PHONE_SYNTHETIC_ONLY!==undefined||process.env.SNOW_PHONE_SYNTHETIC_PORTS!==undefined){
    // Check containment before privateLocation creates directories or adjusts permissions.
    const dir=tmpdir(),config=process.platform==='win32'?process.env.LOCALAPPDATA:homedir();
    if(!proof||!authorityRoot||!config||tailnet||port===8765||process.env.SNOW_PHONE_SYNTHETIC_ONLY!=='1'||
      !/^snow-isolated-[a-zA-Z0-9]{6}$/.test(basename(dir))||resolve(config)!==resolve(dir)||
      resolve(authorityRoot)!==resolve(dir,'live')||resolve(proof)!==resolve(dir,'independent.json')||
      root!==undefined&&resolve(root)!==resolve(dir,'vault'))throw Error('Invalid isolated startup');
    // Never follow a redirected fixture ancestor, including the temporary root itself.
    const inspect=(path:string)=>{
      for(let part=resolve(path);;part=dirname(part)){
        const info=lstatSync(part,{throwIfNoEntry:false});
        if(info&&(info.isSymbolicLink()||!info.isDirectory()&&(!info.isFile()||info.nlink!==1)))
          throw Error('Unsafe fixture path');
        if(part===dirname(part))break;
      }
    };
    for(const path of [dir,authorityRoot,proof,proof+'.flight',join(dir,'vault')])inspect(path);
    for(const configDir of [join(dir,'Snow Phone','config'),join(dir,'Nellie','config'),
      join(dir,'.local','share','snow-phone','config'),join(dir,'.local','share','nellie','config')]){
      for(const ext of ['','-wal','-shm','-journal'])inspect(join(configDir,'language-model.sqlite3'+ext));
    }
    if(realpathSync(dir)!==resolve(dir))throw Error('Redirected temporary root');
  }
  const database=privateLocation();
  if(authorityRoot!==undefined&&!authorityRoot.trim())throw Error('Missing authority root');
  const authority=authorityRoot===undefined?undefined:await openAuthority(authorityRoot);
  const server=process.env.SNOW_PHONE_OB_SERVER??process.env.NELLIE_OB_SERVER;
  const python=process.env.SNOW_PHONE_OB_PYTHON??process.env.NELLIE_OB_PYTHON;
  const memoryConfig=root&&server&&python?{root,server,python}:undefined;
  if(proxy&&tailnet)throw Error('Conflicting access modes');
  const repository=new ConfigRepository(database);
  const test=process.env.SP_F2_TEST===undefined?undefined:
    authority&&memoryConfig&&!proxy&&!tailnet?await openTestHost(authority.repo,repository):
    (()=>{throw Error('Incompatible TEST configuration')})();
  const owner=process.env.SP_OWNER_BUDGET;
  if(owner!==undefined&&(owner!=='settings-v1'||!production||process.env.SP_FOREGROUND!=='chat-v1'||
     process.env.SP_PAGE_ACTIVITY!=='unix'||proof||process.env.SP_ADDRESS_APPROVAL!==undefined))
    throw Error('Incompatible self-service configuration');
  const host=production
    ? authority&&authorityRoot&&memoryConfig&&proxy&&!tailnet&&!test&&!synthetic
      ? owner?await ownerHost(authority,repository,authorityRoot):productionHost(authority,repository,authorityRoot)
      : (()=>{throw Error('Missing production prerequisites')})()
    :proof?isolatedHost(authority!,repository,authorityRoot!,proof,
    JSON.parse(process.env.SNOW_PHONE_SYNTHETIC_PORTS??'[]')):undefined;
  const addressMode=process.env.SP_ADDRESS_APPROVAL;
  if(addressMode!==undefined&&(addressMode!=='operator-v1'||!proxy||process.env.SP_SCOPE!=='prod'||synthetic||test))
    throw Error('Unsafe approval mode');
  const mode=process.env.SP_FOREGROUND;
  if(mode!==undefined&&(mode!=='chat-v1'||!authority||!proxy||process.env.SP_SCOPE!=='prod'||
    (production&&process.env.SP_PAGE_ACTIVITY!=='unix')||test||proof||synthetic||tailnet||addressMode!==undefined||process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0'))
    throw Error('Incompatible foreground configuration');
  const app=createCore({chat:mode?foreground():undefined,approveAddress:addressMode?addressApproval():undefined,proxy,memoryConfig,port,bootstrap,tailnet,authority,repository,
    managed:test?undefined:false,...test?.options,...host?.options,managedClose:host?.close});
  if(host)app.addHook('preClose',async()=>host.stop());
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
