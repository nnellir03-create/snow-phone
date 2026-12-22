import type {FastifyInstance} from 'fastify';
import type {LocalAccess} from '../security.ts';
import {fail} from '../contracts.ts';
import {request,type IncomingMessage} from 'node:http';
import {lstatSync,readFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';

const prefix='/api/v1/b2/music/';
const reads=new Set(['playlists','tracks','song','audio','search','netease-audio','lyrics','comments','daily','likes','account/status',
  'hot','featured','artists','artist','liked-tracks']);
const writes=new Set(['qr/new','qr/check','qr/verify','account/logout','like','local']);
export function registerMusic(app:FastifyInstance,access:LocalAccess,origin:string,path:string,accountId?:string){
  if(Boolean(accountId)!==(process.env.SP_ACCOUNTS==='v1'))throw Error('Music account mode mismatch');
  let generation=Symbol();
  const streams=new Set<IncomingMessage>();
  const invalidate=()=>{
    generation=Symbol();
    media.clear();
    for(const stream of streams)stream.destroy();
    streams.clear();
  };
  const media=new Map<string,{generation:symbol;owner:string;expires:number;path:string}>();
  const dir=lstatSync(dirname(path));
  if(!dir.isDirectory()||dir.uid!==process.getuid?.()||(dir.mode&0o777)!==0o700)throw Error('Unsafe music directory');
  app.route({method:['GET','POST'],url:prefix+'*',bodyLimit:16384,async handler(req,reply){
    const {id:owner,expiresAt}=access.authorizedSession(req);
    const raw=req.raw.url??'';
    const target=new URL(raw,origin);
    const route=target.pathname.slice(prefix.length);
    if(!raw.startsWith(prefix)||target.origin!==origin||target.pathname!==raw.split('?')[0]||
      raw.length>2048||raw.includes('#')||req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'||
      (req.headers.origin!==undefined||req.method==='POST')&&req.headers.origin!==origin)return fail(403,'music_denied');
    reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer').header('X-Content-Type-Options','nosniff');
    if(route==='qr/challenge'&&req.method==='GET'){
      return reply.type('text/html').header('Content-Security-Policy',
        "sandbox allow-scripts; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'")
        .send(readFileSync(new URL('../../../netease-challenge.html',import.meta.url)));
    }
    const now=Date.now();
    for(const [key,item] of media)if(item.expires<=now)media.delete(key);
    const issued=generation;
    const item=media.get(route);
    const q=target.searchParams;
    if(req.method==='GET'?(!reads.has(route)&&(!item||item.generation!==issued||item.owner!==owner||target.search)):
      (req.method!=='POST'||!writes.has(route)))return fail(403,'music_denied');
    if(route==='local'&&(q.get('action')!=='play'||!/^[a-f0-9]{32}$/i.test(q.get('id')??'')||
      !/^\d{1,20}$/.test(q.get('original')??'')))return fail(403,'music_denied');
    if(req.body!==undefined&&route!=='qr/verify')return fail(400,'music_body');
    if(!process.env.SP_SCOPE||readFileSync(dirname(path)+'/scope','utf8')!==process.env.SP_SCOPE+(accountId?':accounts-v1':''))return fail(503,'music_scope_mismatch');
    const socket=lstatSync(path);
    if(!socket.isSocket()||socket.uid!==dir.uid||(socket.mode&0o007))return fail(503,'music_unavailable');
    const headers:Record<string,string>={};
    // Derive the owner from the authenticated account core, never from browser headers.
    if(accountId)headers['x-sp-music-owner']=accountId;
    if(item&&req.headers.range){
      if(!/^bytes=(?:\d{1,12}-\d{0,12}|-\d{1,12})$/.test(req.headers.range))return fail(416,'music_range');
      headers.range=req.headers.range;
    }
    const payload=req.body===undefined?undefined:JSON.stringify(req.body);
    if(payload){headers['content-type']='application/json';headers['content-length']=String(Buffer.byteLength(payload))}
    if(route==='account/logout')invalidate();
    const upstream=await new Promise<IncomingMessage>((resolve,reject)=>{
      const out=request({socketPath:path,agent:false,method:req.method,headers,
        path:item?.path??'/api/music/'+route+target.search,signal:AbortSignal.timeout(45000)},resolve);
      out.on('error',reject);
      reply.raw.once('close',()=>out.destroy());
      out.end(payload);
    });
    const status=upstream.statusCode??502;
    if(item){
      if(issued!==generation||item.expires<=Date.now()||media.get(route)!==item){
        upstream.destroy();return fail(403,'music_authorization_changed');
      }
      streams.add(upstream);
      upstream.once('close',()=>streams.delete(upstream));
      const rawType=upstream.headers['content-type']??'';
      // Some MP3 responses include an irrelevant UTF-8 charset. Keep the audio gate strict.
      const mime=/^audio\/mpeg[ \t]*;[ \t]*charset[ \t]*=[ \t]*utf-8$/i.test(rawType)?'audio/mpeg':rawType;
      if(![200,206].includes(status)||!/^audio\/[\w.+-]+$/i.test(mime)){upstream.destroy();return fail(502,'music_media')}
      for(const k of ['accept-ranges','content-length','content-range'])if(upstream.headers[k])reply.header(k,upstream.headers[k]);
      return reply.code(status).type(mime).send(upstream);
    }
    const chunks:Buffer[]=[];
    let size=0;
    for await(const chunk of upstream){
      size+=chunk.length;
      if(size>4194304)return fail(502,'music_response');
      chunks.push(chunk);
    }
    if(status===502&&['daily','likes','liked-tracks','playlists'].includes(route)){
      let code:unknown;
      try{code=JSON.parse(Buffer.concat(chunks).toString('utf8'))?.code;}catch{/* Keep generic errors opaque. */}
      if(code==='music_login_required')return fail(502,'music_login_required');
    }
    if(status!==200)return fail(status>=400&&status<=599?status:502,'music_unavailable');
    const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(route==='account/logout'||route==='qr/check'&&data.code===803||route==='qr/verify'&&data.code===803)invalidate();
    if(data.url){
      if(issued!==generation||expiresAt<=Date.now())return fail(403,'music_authorization_changed');
      if(!['local','audio','netease-audio'].includes(route)||typeof data.url!=='string'||!/^\/api\/music\/media\/[a-f0-9-]{36}$/.test(data.url))
        return fail(502,'music_media');
      if(media.size>=512)return fail(429,'music_limit');
      const key='media/'+randomUUID();
      media.set(key,{generation:issued,owner,expires:Math.min(expiresAt,now+300000),path:data.url});
      data.url=prefix+key;
    }
    return data;
  }});
}
