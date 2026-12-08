import {randomBytes} from 'node:crypto';
import {createB2} from './app.ts';
import {ConfigRepository} from './repository.ts';

import {privateLocation} from './location.ts';

const port=Number(process.argv[2]??8772);
if(process.versions.node!=='24.13.0'||!Number.isInteger(port)||port<1024||port>65535||[8765,8766,8771].includes(port)){
  console.error('B2 requires Node 24.13.0 and an isolated loopback port other than 8765, 8766 or 8771.');
  process.exit(1);
}
try{
  const bootstrap=randomBytes(32).toString('base64url');
  const repository=new ConfigRepository(privateLocation());
  const app=createB2({port,bootstrap,repository});
  try {
    const origin=await app.listen({host:'127.0.0.1',port});
    console.log('Open locally (temporary B2 setup link): '+origin+'/#'+bootstrap);
    process.once('SIGINT',()=>{void app.close();});
    process.once('SIGTERM',()=>{void app.close();});
  }catch(error){await app.close();throw error;}
}catch{
  console.error('B2 startup failed. Check the loopback port, configuration schema and private directory permissions.');
  process.exitCode=1;
}
