import {randomBytes} from 'node:crypto';
import {createB1} from './app.ts';

const requiredNode='24.13.0';
console.log('B1 Node.js '+process.versions.node);
if(process.versions.node!==requiredNode){
  console.error('B1 requires Node.js '+requiredNode+'.');
  process.exit(1);
}
const port=Number(process.argv[2]??8771);
if(!Number.isInteger(port)||port<1024||port>65535||[8765,8766].includes(port)){
  console.error('Choose an unused B1 loopback port, excluding 8765 and 8766.');
  process.exit(1);
}
const token=randomBytes(32).toString('base64url');
const app=createB1({port,token});
try {
  const origin=await app.listen({host:'127.0.0.1',port});
  console.log('Open locally (temporary session link): '+origin+'/#'+token);
} catch {
  console.error('B1 could not bind the requested loopback port.');
  process.exitCode=1;
}
