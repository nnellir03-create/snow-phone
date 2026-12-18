// Linux only. Private socket, no TCP listener and no SP credentials.
const {createServer}=require('node:http');
const fs=require('node:fs');
const {join}=require('node:path');
const {handleLegacyRequest}=require('./snow-phone-music.cjs');
const dir='/run/sp-music',home='/music';
const scope=process.env.SP_SCOPE;
if(!['test','prod','local'].includes(scope)||process.env.SP_MUSIC_WORKER!=='unix'||process.getuid()===0)throw Error('Invalid music scope');
process.umask(0o077);
for(const root of [dir,home]){
  const info=fs.lstatSync(root);
  if(!info.isDirectory()||info.uid!==process.getuid()||(info.mode&0o777)!==0o700)throw Error('Invalid music storage');
  const marker=join(root,'scope');
  if(!fs.existsSync(marker)){
    if(fs.readdirSync(root).length)throw Error('Unknown music storage');
    fs.writeFileSync(marker,scope,{mode:0o600,flag:'wx'});
  }
  if(fs.readFileSync(marker,'utf8')!==scope)throw Error('Scope mismatch');
}
const socket=join(dir,'music.sock');
// The image entrypoint holds the directory lock for the process lifetime.
const old=fs.lstatSync(socket,{throwIfNoEntry:false});
if(old){
  if(!old.isSocket()||old.uid!==process.getuid())throw Error('Unexpected music socket path');
  fs.unlinkSync(socket);
}
const server=createServer({requestTimeout:15000,headersTimeout:10000},(req,res)=>{
  if(req.socket.remoteAddress!==undefined||!/^\/api\/music\/[a-z0-9/-]+(?:\?|$)/.test(req.url)||
     req.headers.authorization||req.headers.cookie||req.headers['x-sp-edge']||req.headers['transfer-encoding']||
     Number(req.headers['content-length']||0)>16384){res.writeHead(403).end();return;}
  if(req.url.startsWith('/api/music/local')&&new URL(req.url,'http://unix').searchParams.get('action')!=='play'){
    res.writeHead(403).end();return;
  }
  handleLegacyRequest(req,res).catch(()=>{if(!res.headersSent)res.writeHead(502);res.end()});
});
server.maxConnections=12;
server.listen(socket,()=>fs.chmodSync(socket,0o600));
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close());
