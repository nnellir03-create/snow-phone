const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const provider = require('./netease.cjs');

const run = promisify(execFile);
const musicWorker=process.platform==='linux'&&process.env.SP_MUSIC_WORKER==='unix';
const host = '127.0.0.1';
const port = Number((process.env.SNOW_PHONE_MUSIC_PORT??process.env.NELLIE_MUSIC_PORT) || 8765);
const address = host + ':' + port;
const localOrigin = 'http://' + address;
const tailnetOrigin = (process.env.SNOW_PHONE_MUSIC_TAILNET_ORIGIN??process.env.NELLIE_MUSIC_TAILNET_ORIGIN) ? new URL((process.env.SNOW_PHONE_MUSIC_TAILNET_ORIGIN??process.env.NELLIE_MUSIC_TAILNET_ORIGIN)) : null;
const tailnetLogin = (process.env.SNOW_PHONE_MUSIC_TAILNET_LOGIN??process.env.NELLIE_MUSIC_TAILNET_LOGIN);
const cliEntry = 'node_modules/@music163/ncm-cli/dist/index.js';
const dedicated = path.join(__dirname, 'music-runtime', cliEntry);
const cli = fs.existsSync(dedicated) ? dedicated : path.join(__dirname, cliEntry);

const html = path.join(__dirname, '小手机.html');
// These groups contain only classic factory declarations. Pack bytes in the same
// order as file: but keep dialogs, storage, the model bridge and startup separate.
const groups = {
  shell: [
    'catalog', 'desktop', 'desktop-video', 'localization', 'clock', 'wallet', 'fonts', 'ui', 'route',
    'appearance', 'controls', 'home', 'home-actions', 'desktop-notes', 'desktop-gestures',
    'layout-gestures', 'habits', 'calendar', 'ledger', 'history', 'install'
  ],
  memory: [
    'memory-binding', 'memory-network', 'memory-catalog', 'memory-account', 'memory-letters', 'memory-settings',
    'memory-preview', 'daily-work', 'diary', 'schedule', 'account-contact', 'timed-work'
  ],
  chat: [
    'conversation', 'chat-sparks', 'chat-history', 'chat-playback', 'chat-jobs', 'chat-clicks',
    'chat-extras', 'chat-gifts', 'chat-submit', 'bubbles', 'reply-context', 'reply-draft',
    'private-reply', 'task-recovery',
    'message-actions', 'withdrawals', 'reply-media', 'calls', 'speech', 'recording',
    'images'
  ],
  tools: [
    'persistence', 'model-requests', 'tool-binding', 'app-reads', 'private-actions',
    'app-tools', 'turn-actions', 'gift-tools', 'couple-tools', 'persona', 'activity',
    'notifications', 'games', 'trail'
  ],
  settings: [
    'model-settings', 'voice-settings', 'image-settings', 'account-plugins', 'account-push',
    'account-data', 'account-settings', 'preferences', 'weather', 'sense', 'billing',
    'characters', 'identity', 'phone-access'
  ],
  social: [
    'forum', 'forum-posts', 'forum-tools', 'moments', 'moment-actions', 'together',
    'invitations', 'relationships', 'dream-plants', 'dream-scene', 'dream-audio', 'dream-garden', 'toys', 'inspection', 'worldbook',
    'reader', 'notes'
  ],
  media: [
    'player', 'music-account', 'music-library', 'listening', 'music-share', 'music-view',
    'delivery', 'shopping', 'press-events', 'clicks', 'input-events', 'forms', 'screens', 'render',
    'navigation'
  ]
};
const phoneScripts = new Map(Object.entries(groups).map(([name, modules]) =>
  ['/frontend/phone-' + name + '.js', modules.map(id => 'frontend/' + id + '.js')]));
const phoneAssets = new Map([
  'base.css', 'communication.css', 'apps.css', 'layout.css', 'memory.css', 'overrides.css',
  'desktop-layout.css', 'desktop-placement.css', 'desktop-video.css',
  'dialogs.js', 'start.js', 'dream.css', ...Object.values(groups).flat().map(id => id + '.js'),
  'garden/moonlight.mp3', 'garden/touches.mp3', 'garden/petal-serif.woff2',
  ...['pool', 'pot', 'hedge', 'leaves', 'heads0', 'heads1', 'heads2', 'bank', 'sprigs', 'jellies', 'cane',
    'foliage0', 'foliage1', 'foliage2', 'ledge', 'petals0', 'petals1', 'petals2', 'shard'].map(id => 'garden/' + id + '.webp')
].map(name => ['/frontend/' + name, 'frontend/' + name]));

const scriptTag = file => '<script src="' + file + '"></script>';
function httpPhonePage(source) {
  for (const [url, files] of phoneScripts) {
    const tags = files.map(scriptTag).join('\n');
    if (!source.includes(tags)) throw Error('Incomplete page script group ' + url);
    source = source.replace(tags, scriptTag(url.slice(1)));
  }
  return source;
}

// Only fixed allowlisted files enter these process-local buffers. No account,
// storage, runtime options or request data enters the shared source bytes.
// Standalone sections contain the local preview and the standalone memory
// adapter. Both bundled and individual account assets use this same projection.
function accountMemorySource(source) {
  const result = source.replace(/\/\* standalone \*\/[\s\S]*?\/\* end standalone \*\//g, '');
  if (/\/\* (end )?standalone \*\//.test(result)) throw Error('Unbalanced standalone memory section');
  return result;
}
const scriptBytes = new Map();
function readPhoneScript(url, account = false) {
  const key = account && url === '/frontend/phone-memory.js' ? 'account:' + url : url;
  if (!scriptBytes.has(key)) {
    const files = phoneScripts.get(url);
    if (!files) throw Error('Unknown phone script');
    const bytes = files.filter(file => !account || file !== 'frontend/memory-letters.js').map(file => fs.readFileSync(path.join(__dirname, file), 'utf8'));
    const source = bytes.join('\n;\n');
    scriptBytes.set(key, Buffer.from(account && url === '/frontend/phone-memory.js' ? accountMemorySource(source) : source));
  }
  return scriptBytes.get(key);
}

const staticAssets = new Map([
  ...phoneAssets,
  ['/ai/core-client.js', 'ai/core-client.js'],
  ['/book-engine/foliate.mjs', 'book-engine/foliate.mjs'],
  ['/voice-runtime/speech-segmenter.mjs', 'voice-runtime/speech-segmenter.mjs'],
  ['/storage/legacy-store.js', 'storage/legacy-store.js'],
  ['/storage/snapshot.js', 'storage/snapshot.js']
]);
const challengeHTML = path.join(__dirname,'netease-challenge.html');
const mpvHome = path.join(__dirname, 'mpv');
const mpvConfig = path.join(__dirname, 'mpv-config');
const cliEnv = {...process.env, Path:mpvHome+path.delimiter+(process.env.Path||process.env.PATH||''), MPV_HOME:mpvConfig};
for(const key of Object.keys(cliEnv))if(/^SNOW_AI_/i.test(key))delete cliEnv[key];
function createHandler(netease,isolated=false){
let localCommands=Promise.resolve();

const allowedTracks=new Map();
const mediaSessions=new Map();
let account=Symbol();
const playing=new Set();
function invalidateMedia(){
  account=Symbol();
  mediaSessions.clear();
  allowedTracks.clear();
  cache=undefined;inflight=undefined;expires=0;
  for(const stream of playing)stream.destroy();
  playing.clear();
}
function current(issued){
  if(issued!==account)throw Error('Music authorization changed');
}
function registerMedia(result,issued){
  current(issued);
  if(!result?.url)return result;
  const now=Date.now();
  for(const [key,session] of mediaSessions)if(session.expires<=now)mediaSessions.delete(key);
  const key=randomUUID();
  if(musicWorker&&mediaSessions.size>=512)throw Error('Too many media sessions');
  mediaSessions.set(key,{account:issued,url:result.url,expires:now+5*60*1000});
  return {url:'/api/music/media/'+key,trial:result.trial};
}
async function serveMedia(req,res,key){
  const session=mediaSessions.get(key);
  if(!session||session.account!==account||session.expires<=Date.now()){res.writeHead(404).end();return;}
  const headers={};
  if(/^bytes=(?:\d+-\d*|-\d+)$/.test(req.headers.range||''))headers.Range=req.headers.range;
  const abort=new AbortController();
  res.once('close',()=>abort.abort());
  try{
    const upstream=await fetch(session.url,{headers,redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(20000)])});
    if(session.account!==account||session.expires<=Date.now()||mediaSessions.get(key)!==session){
      abort.abort();res.writeHead(403).end();return;
    }
    const type=upstream.headers.get('content-type')||'';
    if(!upstream.ok||!upstream.body||!/^audio\//i.test(type)){
      await upstream.body?.cancel();res.writeHead(502).end();return;
    }
    res.setHeader('Content-Type',type);
    for(const name of ['content-length','content-range','accept-ranges']){
      const value=upstream.headers.get(name);
      if(value)res.setHeader(name,value);
    }
    res.writeHead(upstream.status);
    const stream=Readable.fromWeb(upstream.body);
    stream.on('error',()=>res.destroy());
    playing.add(res);
    res.once('close',()=>playing.delete(res));
    stream.pipe(res);
  }catch{
    if(!res.headersSent&&!res.destroyed)res.writeHead(502).end();
  }
}

const cliLog=path.join(os.homedir(),'.config','ncm-cli','app.log');

async function readAuthorizedAudio(before,original){
  const file=await fs.promises.open(cliLog,'r').catch(()=>null);
  if(!file)return null;
  try{
    const {size}=await file.stat();
    const offset=size>=before?before:0;
    if(size===offset)return null;
    const start=Math.max(offset,size-256*1024);
    const buffer=Buffer.alloc(size-start);
    const {bytesRead}=await file.read(buffer,0,buffer.length,start);
    for(const line of buffer.subarray(0,bytesRead).toString('utf8').split(/\r?\n/).reverse()){
      const match=line.match(/song\/detail\/get\/v2.*?→\s*(\{.*\})$/);
      if(!match)continue;
      let data;
      try{data=JSON.parse(match[1]).data;}catch{continue;}
      if(String(data?.originalId)!==original)continue;
      if(!data.playUrl)return {reason:'unavailable'};
      let url;
      try{url=new URL(data.playUrl);}catch{return {reason:'unavailable'};}
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.port||!/(^|\.)(music\.126\.net|music\.163\.com)$/i.test(url.hostname))return {reason:'unavailable'};
      url.protocol='https:';
      return {url:url.href,trial:Boolean(data.freeTrailFlag)};
    }
    return null;
  }finally{await file.close();}
}
async function authorizedAudio(args,original,issued){
  const before=await fs.promises.stat(cliLog).then(info=>info.size).catch(()=>0);
  const invoke=()=>run(process.execPath,[cli,...args,'--output','json'],{
    env:cliEnv,windowsHide:true,timeout:12000,maxBuffer:1024*1024
  }).then(({stdout})=>{
    if(!stdout.trim())return null;
    try{return JSON.parse(stdout);}catch{return null;}
  }).catch(()=>null);
  // The first command can start the daemon without dispatching playback.
  // Retry while it is still alive if no response for this song arrives.
  current(issued);
  let pending=invoke(), retryAt=Date.now()+3000, attempts=1, result;
  const deadline=Date.now()+22000;
  while(Date.now()<deadline){
    result=await readAuthorizedAudio(before,original);
    if(result)break;
    if(attempts<3&&Date.now()>=retryAt){
      const previous=await Promise.race([pending,new Promise(resolve=>setTimeout(()=>resolve(undefined),50))]);
      if(previous!==undefined){
        if(previous?.success===false&&/登录|授权/.test(previous.message||'')){result={reason:'login'};break;}
        current(issued);attempts++;pending=invoke();retryAt=Date.now()+4000;
      }
    }
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  if(result?.url){
    await run(process.execPath,[cli,'stop','--output','json'],{env:cliEnv,windowsHide:true,timeout:4000,maxBuffer:1024*1024}).catch(()=>{});
  }
  return result||{reason:'timeout'};
}
async function localControl(params,issued){
  const action=params.get('action');
  const id=params.get('id');
  const original=params.get('original');
  let args;
  if(action==='play'){
    if(!id||!original||allowedTracks.get(id)!==original)throw Error('Unknown track');
    args=['play','--song','--encrypted-id',id,'--original-id',original];
  }else if(['pause','resume','stop','state'].includes(action))args=[action];
  else if(action==='seek'){
    const position=Number(params.get('seconds'));
    if(!Number.isFinite(position)||position<0||position>86400)throw Error('Invalid position');
    args=['seek',String(position)];
  }else throw Error('Unknown action');
  const execute=async()=>{
    current(issued);
    if(action==='play')return registerMedia(await authorizedAudio(args,original,issued),issued);
    const {stdout}=await run(process.execPath,[cli,...args,'--output','json'],{env:cliEnv,windowsHide:true,timeout:25000,maxBuffer:1024*1024});
    const response=stdout.trim()?JSON.parse(stdout):null;
    if(response?.success===false)throw Error('CLI rejected command');
    if(action!=='state')return {accepted:true};
    const status=response?.state||{};
    return {
      status:['playing','paused'].includes(status.status)?status.status:'stopped',
      position:Number(status.position)||0,
      duration:Number(status.duration||status.currentTrack?.duration)||0
    };
  };
  const result=localCommands.then(execute,execute);
  localCommands=result.catch(()=>{});
  return result;
}

let inflight;
let cache;
let expires = 0;


async function query(args) {
  const { stdout } = await run(process.execPath, [cli, ...args, '--output', 'json'], {
    windowsHide:true, timeout:25000, maxBuffer:4*1024*1024
  });
  const result=JSON.parse(stdout);
  if(Number(result.code)!==200)throw Error('Unexpected NetEase response');
  return result.data;
}
function coverUrl(input){
  try{
    const url=new URL(input);
    if(!['http:','https:'].includes(url.protocol)||url.port||url.username||url.password||
      !/(^|\.)music\.126\.net$/i.test(url.hostname))return '';
    url.protocol='https:';
    return url.href;
  }catch{return '';}
}
async function trackPage(id,offset,issued){
  const rows=await query(['playlist','tracks','--playlistId',id,'--limit','30','--offset',String(offset)]);
  if(!Array.isArray(rows))throw Error('Unexpected tracks response');
  current(issued);
  for(const row of rows){if(/^[0-9a-f]{32}$/i.test(row.id)&&/^\d+$/.test(String(row.originalId)))allowedTracks.set(row.id,String(row.originalId));}
  return {
    more:rows.length===30,
    tracks:rows.filter(row=>typeof row.name==='string'&&/^[0-9a-f]{32}$/i.test(row.id)).map(row=>({
      id:row.id, title:row.name, artist:(row.artists||[]).map(a=>a.name).join('、'),
      originalId:/^\d+$/.test(String(row.originalId))?String(row.originalId):'',
      cover:coverUrl(row.coverImgUrl), vip:row.vipFlag===true||Number(row.songFee)===1
    }))
  };
}

async function publicSongAudio(id){
  const url='https://music.163.com/song/media/outer/url?id='+id+'.mp3';
  try{
    const options={headers:{Range:'bytes=0-31'},signal:AbortSignal.timeout(9000)};
    let response=await fetch(url,musicWorker?{...options,redirect:'manual'}:options);
    if(musicWorker){
      for(let n=0;n<3&&response.status>=300&&response.status<400;n++){
        const location=response.headers.get('location');
        await response.body?.cancel();
        if(!location)throw Error('Missing audio destination');
        const next=new URL(location,response.url);
        if(!['http:','https:'].includes(next.protocol)||next.port||next.username||next.password||
           !/(^|\.)(music\.126\.net|music\.163\.com)$/i.test(next.hostname))throw Error('Invalid audio destination');
        next.protocol='https:';
        response=await fetch(next,{...options,redirect:'manual'});
      }
    }
    const type=response.headers.get('content-type')||'';
    const resolved=new URL(response.url);
    const allowed=['http:','https:'].includes(resolved.protocol)&&/(^|\.)(music\.126\.net|music\.163\.com)$/i.test(resolved.hostname);
    await response.body?.cancel();
    if(response.status>=500||response.status===429)return {url:'',reason:'upstream'};
    if(!response.ok||!allowed||!type.startsWith('audio/'))return {url:'',reason:'unavailable'};
    if(resolved.protocol==='http:'){
      resolved.protocol='https:';
      const secure=await fetch(resolved,{headers:{Range:'bytes=0-31'},redirect:'error',signal:AbortSignal.timeout(9000)});
      const audio=secure.ok&&(secure.headers.get('content-type')||'').startsWith('audio/');
      await secure.body?.cancel();
      if(!audio)return {url:'',reason:secure.status>=500||secure.status===429?'upstream':'unavailable'};
    }
    return {url:resolved.href};
  }catch{return {url:'',reason:'upstream'};}
}
async function songDetails(id){
  const [lyric,comments]=await Promise.allSettled([
    query(['song','lyric','--songId',id]),
    query(['comment','list-hot','--type','song','--resourceId',id,'--limit','20','--offset','0'])
  ]);
  return {
    lyrics:lyric.status==='fulfilled'?(lyric.value?.lyric||lyric.value?.txtLyric||''):'',
    comments:comments.status==='fulfilled'?(comments.value?.records||[]).filter(row=>typeof row.content==='string').map(row=>({
      text:row.content, likes:Number(row.likedCount)||0, author:row.creator?.nickname||row.creator?.nickName||''
    })):[],
    lyricsError:lyric.status==='rejected', commentsError:comments.status==='rejected'
  };
}
async function playlistGroup(kind) {
  const records = [];
  for (let offset = 0; ; offset += 100) {
    const data=await query(['playlist',kind,'--limit','100','--offset',String(offset)]);
    if(!Array.isArray(data?.records))throw Error('Unexpected playlists response');
    const rows=data.records;
    records.push(...rows);
    const count=Number(data.recordCount);
    if (rows.length < 100 || (Number.isFinite(count) && records.length >= count)) break;
  }
  return records.filter(row => typeof row.name === 'string').map(row => ({
    name: row.name,
    count: Number(row.trackCount) || 0,
    id:row.id, cover:coverUrl(row.coverImgUrl)
  }));
}

function playlists(issued) {
  current(issued);
  if (cache && Date.now() < expires) return Promise.resolve(cache);
  if (!inflight) {
    inflight = Promise.all([playlistGroup('created'), playlistGroup('collected')])
      .then(([created, collected]) => {
        current(issued);
        cache = { created, collected };
        expires = Date.now() + 30000;
        return cache;
      }).finally(() => { if(issued===account)inflight = undefined; });
  }
  return inflight;
}

const catalog=new Map([
  ['/api/music/hot',offset=>netease.playlistTracks('3778678',offset,coverUrl)],
  ['/api/music/featured',offset=>netease.featured(offset,coverUrl)],
  ['/api/music/artists',offset=>netease.artists(offset,coverUrl)],
  ['/api/music/artist',(offset,id)=>netease.artistTracks(id,offset,coverUrl)],
  ['/api/music/liked-tracks',offset=>netease.likedTracks(offset,coverUrl)]
]);
function loginCode(route,error){
  if(error instanceof netease.ExpiredLoginError&&
    ['/api/music/daily','/api/music/likes','/api/music/liked-tracks','/api/music/playlists'].includes(route))
    return 'music_login_required';
}

async function handleLegacyRequest(req, res) {
  const issued=account;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const control=req.url?.startsWith('/api/music/local?');
  const fromTailnet=Boolean(tailnetOrigin?.protocol==='https:'&&tailnetLogin&&
    req.headers.host===tailnetOrigin.host&&req.headers['tailscale-user-login']===tailnetLogin);
  const fromMusicSocket=musicWorker&&req.socket.remoteAddress===undefined&&req.url.startsWith('/api/music/');
  const fromLocal=req.headers.host===address&&!req.headers['x-forwarded-proto']&&!req.headers['tailscale-user-login'];
  const expectedOrigin=fromTailnet?tailnetOrigin.origin:localOrigin;
  let target;
  try{target=new URL(req.url,expectedOrigin);}
  catch{res.writeHead(400).end();return;}
  const route=target.pathname;
  // The desktop CLI and its daemon have no account boundary.
  if(isolated&&(control||route==='/api/music/song'||route==='/api/music/tracks'&&!/^\d{1,20}$/.test(target.searchParams.get('id')))){
    res.writeHead(403).end();return;
  }
  if(route==='/api/v1/ai'||route.startsWith('/api/v1/ai/')){
    const requestId=randomUUID();
    res.writeHead(410,{'Content-Type':'application/json; charset=utf-8','X-Request-ID':requestId});
    res.end(JSON.stringify({error:{code:'legacy_ai_route_retired',requestId,status:410}}));
    return;
  }
  const challengeHost='localhost:'+port;
  const remoteChallenge=tailnetOrigin?.protocol==='https:'&&tailnetLogin&&
    req.headers.host===tailnetOrigin.hostname+':8443'&&req.headers['tailscale-user-login']===tailnetLogin;
  if((req.headers.host===challengeHost||remoteChallenge)&&req.method==='GET'&&req.url==='/api/music/qr/challenge'){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',
      "sandbox allow-scripts allow-same-origin; frame-ancestors "+(remoteChallenge?tailnetOrigin.origin:localOrigin)+"; form-action 'none'; base-uri 'none'");
    fs.createReadStream(challengeHTML).on('error',()=>res.end()).pipe(res);
    return;
  }
  const verifyRequest=route==='/api/music/qr/verify';
  const qrRequest=route==='/api/music/qr/new'||route==='/api/music/qr/check'||verifyRequest;
  const likeRequest=route==='/api/music/like';
  const logoutRequest=route==='/api/music/account/logout';
  const statusRequest=route==='/api/music/account/status';
  const requiresPost=control||qrRequest||likeRequest||logoutRequest;
  const validMethod=requiresPost
    ? req.method==='POST'&&(fromMusicSocket||(req.headers.origin===expectedOrigin&&req.headers['x-snow-phone-control']==='1'))
    : req.method==='GET';
  const asset=staticAssets.get(route);
  const webAsset=route==='/'||Boolean(asset)||phoneScripts.has(route);
  // A link in another site can open the app, but it cannot request music APIs.
  const openingHome=route==='/'&&req.method==='GET'&&
    req.headers['sec-fetch-mode']==='navigate'&&req.headers['sec-fetch-dest']==='document';
  const blockedCrossSite=req.headers['sec-fetch-site']==='cross-site'&&!openingHome;
  if((!fromLocal&&!fromTailnet&&!fromMusicSocket)||blockedCrossSite||!validMethod||
    (fromTailnet&&((!webAsset&&!route.startsWith('/api/music/'))||control||route==='/api/music/local'))){
    res.writeHead(403).end();
    return;
  }

  if(control){
    res.setHeader('Content-Type','application/json; charset=utf-8');
    try{res.end(JSON.stringify(await localControl(target.searchParams,issued)));}
    catch{res.writeHead(502).end(JSON.stringify({error:'本机播放器暂时无法执行。'}));}
    return;
  }
  const media=req.url?.match(/^\/api\/music\/media\/([a-f0-9-]+)$/);
  if(media){await serveMedia(req,res,media[1]);return;}
  if(phoneScripts.has(route)){
    res.setHeader('Content-Type','text/javascript; charset=utf-8');
    res.setHeader('Cache-Control','private, no-store');
    res.end(readPhoneScript(route));
    return;
  }
  if(asset){
    res.setHeader('Content-Type',asset.endsWith('.webp')?'image/webp':asset.endsWith('.mp3')?'audio/mpeg':
      asset.endsWith('.woff2')?'font/woff2':
      asset.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');
    fs.createReadStream(path.join(__dirname,asset)).on('error',()=>res.end()).pipe(res);
    return;
  }
  if (route === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(httpPhonePage(fs.readFileSync(html,'utf8').replaceAll('\r\n','\n')));
    return;
  }
  const id=target.searchParams.get('id')||'';
  const lyricRequest=route==='/api/music/lyrics';
  const commentRequest=route==='/api/music/comments';
  const dailyRequest=route==='/api/music/daily';
  const likesRequest=route==='/api/music/likes';
  if(qrRequest||route==='/api/music/search'||route==='/api/music/netease-audio'||lyricRequest||commentRequest||dailyRequest||likesRequest||likeRequest||statusRequest||logoutRequest){
    res.setHeader('Content-Type','application/json; charset=utf-8');
    const keyword=(target.searchParams.get('q')||'').trim();
    if((route==='/api/music/search'&&(!keyword||keyword.length>120))||
       ((route==='/api/music/netease-audio'||lyricRequest||commentRequest||likeRequest)&&!/^\d{1,20}$/.test(id))||
       (likeRequest&&!['true','false'].includes(target.searchParams.get('liked')))){
      res.writeHead(400).end(JSON.stringify({error:'请输入有效的歌曲或搜索词。'}));
      return;
    }
    try{
      let result;
      if(statusRequest)result=await netease.loginStatus();
      else if(logoutRequest){
        invalidateMedia();
        try{result=await netease.logout()}finally{invalidateMedia()}
      }
      else if(route==='/api/music/qr/new')result=await netease.startLogin();
      else if(route==='/api/music/qr/check')result=await netease.checkLogin(id);
      else if(verifyRequest){
        let body='';
        req.setEncoding('utf8');
        for await(const chunk of req){
          body+=chunk;
          if(body.length>16384){
            res.writeHead(413).end(JSON.stringify({error:'安全验证数据太长。'}));
            return;
          }
        }
        let proof,deviceToken;
        try{({proof,deviceToken}=JSON.parse(body));}catch{}
        const valid=value=>typeof value==='string'&&value.length<=8192&&/^[!-~]+$/.test(value);
        if(!valid(proof)||(deviceToken&&!valid(deviceToken))){
          res.writeHead(400).end(JSON.stringify({error:'安全验证结果无效，请重试。'}));
          return;
        }
        result=await netease.checkLogin(id,proof,deviceToken);
      }
      else if(route==='/api/music/search')result={tracks:await netease.search(keyword,coverUrl)};
      else if(lyricRequest)result=await netease.lyrics(id);
      else if(commentRequest)result=await netease.comments(id);
      else if(dailyRequest)result=await netease.daily(coverUrl);
      else if(likesRequest)result=await netease.likes();
      else if(likeRequest)result=await netease.setLike(id,target.searchParams.get('liked')==='true');
      else result=registerMedia(await netease.audio(id),issued);
      if(qrRequest&&result.code===803)invalidateMedia();
      res.end(JSON.stringify(result));
    }catch(error){
      const detail=verifyRequest?error.name:(error.cause?.code||error.message);
      if(!musicWorker)console.warn('Snow Phone music:',route,detail);
      const message=error instanceof netease.LoginError?error.message:
        statusRequest?'暂时无法读取本地登录状态。':
        logoutRequest?'无法清除本地登录凭证，请重试。':
        route==='/api/music/qr/new'?'暂时连不上网易云二维码接口，请重新获取。':
        route==='/api/music/qr/check'?'暂时连不上网易云扫码确认接口。':
        route==='/api/music/search'?'暂时无法搜索网易云歌曲，请稍后重试。':
        lyricRequest?'暂时无法读取网易云歌词。':
        commentRequest?'暂时无法读取网易云热评。':
        dailyRequest?'暂时无法读取网易云每日推荐。':
        likesRequest?'暂时无法读取网易云红心状态。':
        likeRequest?'网易云未确认更新红心，请稍后重试。':
        '暂时无法获取网易云音源，请稍后重试。';
      res.writeHead(502).end(JSON.stringify({error:message,retryable:!(error instanceof netease.LoginError),code:loginCode(route,error)}));
    }
    return;
  }
  const offset=Number(target.searchParams.get('offset')||0);
  const validId=/^[0-9a-f]{32}$/i.test(id);
  const audioRequest=route==='/api/music/audio'&&/^\d{1,20}$/.test(id);
  const validOffset=Number.isSafeInteger(offset)&&offset>=0&&offset<=100000;
  const browse=catalog.get(route);
  if(browse){
    res.setHeader('Content-Type','application/json; charset=utf-8');
    const params=target.searchParams,artist=route==='/api/music/artist';
    if(!validOffset||!/^\d{1,6}$/.test(params.get('offset')??'0')||
       (artist&&!/^\d{1,20}$/.test(id))||params.size!==Number(params.has('offset'))+Number(artist)){
      res.writeHead(400).end(JSON.stringify({error:'音乐列表参数无效。'}));
      return;
    }
    try{
      const page=await browse(offset,id);
      current(issued);
      res.end(JSON.stringify(page));
    }catch(error){
      const login=error instanceof netease.LoginError;
      res.writeHead(502).end(JSON.stringify({error:login?error.message:'暂时无法读取网易云音乐列表，请重试。',retryable:!login,code:loginCode(route,error)}));
    }
    return;
  }
  const nativeTracks=route==='/api/music/tracks'&&/^\d{1,20}$/.test(id)&&validOffset;
  if(route!=='/api/music/playlists'&&!audioRequest&&!nativeTracks&&!(validId&&(route==='/api/music/song'||(route==='/api/music/tracks'&&validOffset)))){
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    let data;
    if(route==='/api/music/playlists')data=await netease.playlists(coverUrl)??(isolated?{created:[],collected:[]}:await playlists(issued));
    else if(nativeTracks)data=await netease.playlistTracks(id,offset,coverUrl);
    else if(audioRequest){
      data=await publicSongAudio(id);
      if(musicWorker&&data.url)data=registerMedia(data,issued);
    }
    else if(route==='/api/music/song')data=await songDetails(id);
    else data=await trackPage(id,offset,issued);
    res.end(JSON.stringify(data));
  } catch (error) {
    const message=error instanceof netease.LoginError?error.message:'无法读取网易云歌单，请确认小手机已登录网易云后重试。';
    res.writeHead(502).end(JSON.stringify({ error: message, code:loginCode(route,error) }));
  }
}
return handleLegacyRequest;
}

function accountMusic(root){
  const handlers=new Map();
  return id=>{
    if(typeof id!=='string'||!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(id))throw Error('Invalid music account');
    if(!handlers.has(id)){
      const directory=path.join(root,id);
      fs.mkdirSync(directory,{recursive:true,mode:0o700});
      const stat=fs.lstatSync(directory);
      if(!stat.isDirectory()||process.getuid&&(stat.uid!==process.getuid()||(stat.mode&0o777)!==0o700))throw Error('Unsafe account directory');
      handlers.set(id,createHandler(provider.createClient(directory),true));
    }
    return handlers.get(id);
  };
}
const handleLegacyRequest=createHandler(provider);
module.exports = {handleLegacyRequest,accountMemorySource,accountMusic,phoneAssets,phoneScripts,readPhoneScript,httpPhonePage};
if (require.main === module) {
const server = http.createServer(handleLegacyRequest);
server.on('error', error => {
  console.error('Snow Phone music:', error.code || error.name);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  const url = 'http://' + address + '/';
  console.log('Snow Phone: ' + url);
  if (process.argv.includes('--open')) execFile('explorer.exe', [url], () => {});
});
}





