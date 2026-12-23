import {randomBytes} from 'node:crypto';
import {createServer,connect} from 'node:net';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {rmSync} from 'node:fs';
import {EndpointPolicy} from '../server/dist/upstream.js';

// The relay receives a hostname only. API keys, paths and messages stay inside TLS.
export function listen(dir,policy=new EndpointPolicy(),dial=connect){
  let count=0;
  const server=createServer(client=>{
    client.on('error',()=>client.destroy());
    client.setTimeout(8000,()=>client.destroy());
    let line='';
    function read(chunk){
      line+=chunk;
      if(line.length>260)return client.destroy();
      if(!line.includes('\n'))return;
      client.off('data',read);
      handle().catch(()=>client.end('denied'));
    }
    client.on('data',read);
    async function handle(){
      const match=/^(check|open|chat) ([a-z0-9.-]{1,253})\n$/.exec(line);
      if(!match||match[2].split('.').some(label=>label.length>63))throw Error();
      const url=policy.base('https://'+match[2]);
      if(url.hostname!==match[2])throw Error();
      const {address}=await policy.connect(url,AbortSignal.timeout(6000));
      if(client.destroyed)return;
      if(match[1]==='check')return client.end('ok');
      if(count>=8)throw Error();
      const token=randomBytes(16).toString('hex');
      count++;
      let used=false;
      const one=createServer(local=>{
        if(used)return local.destroy();
        used=true;
        one.close();
        clearTimeout(timer);
        const peer=dial({host:address,port:443,family:4});
        const close=()=>{local.destroy();peer.destroy();};
        for(const socket of [local,peer]){
          socket.on('error',close).on('close',close);
          if(match[1]!=='chat')socket.setTimeout(90000,close);
        }
        if(match[1]==='chat')peer.setKeepAlive(true,15000);
        local.pipe(peer).pipe(local);
      });
      const timer=setTimeout(()=>one.close(),4000);
      one.once('close',()=>{count--;clearTimeout(timer);});
      one.once('error',()=>{one.close();client.destroy();});
      one.listen(join(dir,token),()=>client.end(token));
    }
  });
  server.maxConnections=12;
  return server.listen(join(dir,'control.sock'));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.umask(0o077);
  const dir='/run/sp-foreground';
  rmSync(join(dir,'control.sock'),{force:true});
  listen(dir);
}
