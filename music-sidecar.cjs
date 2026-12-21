// Linux only. Private socket, no TCP listener and no SP credentials.
const {createServer}=require('node:http');
const fs=require('node:fs');
const {join}=require('node:path');
const {handleLegacyRequest,accountMusic}=require('./snow-phone-music.cjs');
const dir='/run/sp-music',home='/music';
const accounts=process.env.SP_ACCOUNTS;
if((accounts!==undefined&&accounts!=='v1')||!['test','prod','local'].includes(process.env.SP_SCOPE)||process.env.SP_MUSIC_WORKER!=='unix'||process.getuid()===0)throw Error('Invalid music scope');
const scope=process.env.SP_SCOPE+(accounts?':accounts-v1':'');
const select=accounts&&accountMusic(home);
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
const socket=join(dir,accounts?'accounts.sock':'music.sock');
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
  let handler;
  try{
    if(!select&&req.headers['x-sp-music-owner']!==undefined)throw Error('Unexpected account');
    handler=select?select(req.headers['x-sp-music-owner']):handleLegacyRequest;
  }catch{res.writeHead(403).end();return;}
  handler(req,res).catch(()=>{if(!res.headersSent)res.writeHead(502);res.end()});
});
server.maxConnections=12;
server.listen(socket,()=>fs.chmodSync(socket,0o600));
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close());
