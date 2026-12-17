import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {chmodSync,lstatSync,writeFileSync,unlinkSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {privateProxy} from '../server/dist/core/private-proxy.js';

const key='/run/secrets/sp-edge',socket='/run/sp-edge/app.sock';
const env={SP_SCOPE:'test',SP_PRIVATE_MODE:'unix',SP_PRIVATE_ORIGIN:'https://edge.test'};
assert(!lstatSync(socket,{throwIfNoEntry:false}));
writeFileSync(key,randomBytes(32).toString('hex'),{flag:'wx',mode:0o400});
const server=createServer();
server.listen(socket);
await once(server,'listening');
try{
  const inode=lstatSync(socket).ino;
  for(const mode of [0o600,0o640,0o660,0o644,0o440,0o420,0o500,0o000,0o1400]){
    chmodSync(key,mode);
    assert.throws(()=>privateProxy(env),/Unsafe private endpoint/,mode.toString(8));
    assert.equal(lstatSync(socket).ino,inode);
    console.log(mode.toString(8),'rejected; socket preserved');
  }
}finally{server.close();}
chmodSync(key,0o400);
assert.equal(privateProxy(env).path,socket);
unlinkSync(key);
console.log('400 accepted');
