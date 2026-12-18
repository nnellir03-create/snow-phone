import {createHmac,timingSafeEqual} from 'node:crypto';
import {chmodSync,lstatSync,readFileSync,unlinkSync} from 'node:fs';
import type {IncomingMessage} from 'node:http';

export function privateProxy(env:NodeJS.ProcessEnv){
  const origin=env.SP_PRIVATE_ORIGIN;
  if(origin===undefined&&env.SP_PRIVATE_MODE===undefined)return;
  const dir='/run/sp-edge',path=dir+'/app.sock';
  if(env.SP_PRIVATE_MODE!=='unix'||!origin||origin.length>261||
     !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(origin)||
     new URL(origin).origin!==origin||!['test','local','prod'].includes(env.SP_SCOPE??''))throw Error('Invalid private endpoint');
  const key='/run/secrets/sp-edge';
  const folder=lstatSync(dir),file=lstatSync(key);
  if(!folder.isDirectory()||folder.uid!==process.getuid?.()||(folder.mode&0o027)||
     !file.isFile()||file.uid!==folder.uid||(file.mode&0o7777)!==0o400)throw Error('Unsafe private endpoint');
  const secret=readFileSync(key,'utf8').trim();
  if(!/^[a-f0-9]{64}$/.test(secret))throw Error('Invalid proxy credential');
  const old=lstatSync(path,{throwIfNoEntry:false});
  if(old){
    if(!old.isSocket()||old.uid!==folder.uid)throw Error('Unexpected socket path');
    unlinkSync(path); // Dedicated per-volume directory, after start.py obtains the writer lock.
  }
  const host=new URL(origin).host;
  const probes=new WeakSet<IncomingMessage>();
  const expected=createHmac('sha256',secret).update('SnowPhone Health v1').digest('hex');
  return {origin,path,isHealth(req:IncomingMessage){return probes.has(req)},ready(){chmodSync(path,0o660);},accept(req:IncomingMessage){
    const h=req.headersDistinct,proof=h['x-sp-edge']??[];
    if(req.socket.remoteAddress!==undefined||h.host?.length!==1||h.host[0]!==host||
       proof.length!==1||!/^[a-f0-9]{64}$/.test(proof[0])||
       !timingSafeEqual(Buffer.from(proof[0]),Buffer.from(secret))||
       (h.origin&&(h.origin.length!==1||h.origin[0]!==origin))||
       Object.keys(h).some(k=>/^(?:authorization$|proxy-authorization$|forwarded$|x-forwarded-|tailscale-)/.test(k)))return false;
    const probe=h['x-sp-health'];
    if(probe){
      if(req.method!=='GET'||req.url!=='/'||probe.length!==1||
         !/^[a-f0-9]{64}$/.test(probe[0])||!timingSafeEqual(Buffer.from(probe[0]),Buffer.from(expected)))return false;
      probes.add(req);
      delete req.headers['x-sp-health'];
      delete h['x-sp-health'];
      for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()==='x-sp-health')req.rawHeaders[i+1]='';
    }
    delete req.headers['x-sp-edge'];
    delete h['x-sp-edge'];
    for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()==='x-sp-edge')req.rawHeaders[i+1]='';
    return true;
  }};
}
