import {readFileSync} from 'node:fs';
import {createServer,request} from 'node:http';
import {isIPv4} from 'node:net';
import {pathToFileURL} from 'node:url';

export function qwenServer(peer,port=8000,keyFile){
  const server=createServer((req,res)=>{
    const reject=code=>{res.writeHead(code,{'Connection':'close'});res.end();};
    if(req.socket.remoteAddress!==peer)return reject(403);
    const upload=req.method==='POST'&&req.url==='/v1/audio/transcriptions';
    if(!upload&&!(req.method==='GET'&&req.url==='/v1/models'))return reject(404);
    const bytes=Number(req.headers['content-length']??0);
    if(req.headers['transfer-encoding']||!Number.isSafeInteger(bytes)||bytes<0||bytes>11*1024*1024||
      (upload?(!bytes||!/^multipart\/form-data;\s*boundary=/i.test(req.headers['content-type']??'')):bytes!==0))
      return reject(400);
    const headers={Connection:'close'};
    if(upload){headers['Content-Length']=bytes;headers['Content-Type']=req.headers['content-type'];}
    if(upload&&keyFile){
      try{
        const token=readFileSync(keyFile,'utf8').split(/\r?\n/).map(line=>line.trim()).find(line=>line&&!line.startsWith('#'));
        if(!token||!/^[!-~]{1,4096}$/.test(token))return reject(503);
        headers.Authorization='Bearer '+token;
      }catch{return reject(503);}
    }else if(req.headers.authorization)headers.Authorization=req.headers.authorization;
    const upstream=request({host:'127.0.0.1',port,method:req.method,path:req.url,agent:false,headers},reply=>{
      if(reply.statusCode!==200){reply.destroy();return reject(reply.statusCode>=400?reply.statusCode:502);}
      res.writeHead(reply.statusCode,{'Content-Type':'application/json',Connection:'close'});
      reply.on('error',()=>res.destroy());
      reply.pipe(res);
    });
    upstream.on('error',()=>{if(!res.headersSent)reject(502);else res.destroy();});
    upstream.setTimeout(50000,()=>upstream.destroy());
    res.on('close',()=>upstream.destroy());
    req.pipe(upstream);
  });
  server.on('connection',s=>{if(s.remoteAddress!==peer)s.destroy();});
  server.on('connect',(_req,s)=>s.destroy());
  server.on('upgrade',(_req,s)=>s.destroy());
  server.maxConnections=4;
  server.maxRequestsPerSocket=1;
  server.setTimeout(55000);
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [local,peer,keyFile]=process.argv.slice(2);
  for(const ip of [local,peer]){
    if(!isIPv4(ip)||!ip.startsWith('100.')||+ip.split('.')[1]<64||+ip.split('.')[1]>127)throw Error('Expected a private Tailscale address');
  }
  function start(){
    const server=qwenServer(peer,8000,keyFile);
    server.on('error',e=>{if(e.code!=='EADDRNOTAVAIL')throw e;setTimeout(start,10000);});
    server.listen(18765,local);
  }
  start();
}
