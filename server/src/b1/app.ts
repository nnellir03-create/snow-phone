import {timingSafeEqual} from 'node:crypto';
import {observeHttp,requestId} from '../runtime-log.ts';
import {readFileSync} from 'node:fs';
import Fastify from 'fastify';
import {z} from 'zod';
import {runProbe,securityHeaders} from './probe.ts';
import type {Transport} from '../upstream.ts';
import {callModel,displayEndpoint,endpoint,redact} from './client.ts';

const input = z.strictObject({
  base:z.string().trim().min(1).max(512), model:z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u),
  key:z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/), stream:z.boolean(),
  attempt:z.uuid()
});
const equal = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b)
  && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const files = [
  ['/','index.html','text/html'], ['/style.css','style.css','text/css'], ['/client.js','client.js','text/javascript']
] as const;
export function createB1({port,token,transport,timeout=45000}: {
  port:number; token:string; transport?:Transport; timeout?:number;
}) {
  const origin = 'http://127.0.0.1:'+port;
  const app = Fastify({logger:false, bodyLimit:8192,trustProxy:false,requestIdHeader:false,genReqId:requestId});
  observeHttp(app);
  const attempts = new Set<string>();
  let busy = false;

  app.addHook('onRequest',async(req,reply)=>{
    reply.headers({...securityHeaders,'X-Request-ID':req.id});
    const {headers} = req;
    if (req.ip !== '127.0.0.1' || headers.host !== new URL(origin).host || headers['sec-fetch-site']==='cross-site' ||
        Object.keys(headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')||k.startsWith('tailscale-'))) {
      return reply.code(403).send({localStatus:403,error:'local_access_required',requestId:req.id});
    }
    if (req.method!=='GET' && req.method!=='HEAD') {
      if (headers.origin!==origin) return reply.code(403).send({localStatus:403,error:'origin_forbidden',requestId:req.id});
      if (!equal(headers.authorization??'','Bearer '+token)) {
        return reply.code(401).send({localStatus:401,error:'local_test_token_required',requestId:req.id});
      }
    }
  });
  app.setErrorHandler((error,req,reply)=>{
    const status = error && typeof error==='object' && 'statusCode' in error && typeof error.statusCode==='number'
      ? error.statusCode : 500;
    return reply.code(status).send({localStatus:status,error:'invalid_local_request',requestId:req.id});
  });
  app.setNotFoundHandler((req,reply)=>reply.code(404).send({localStatus:404,error:'local_route_not_found',requestId:req.id}));
  for (const [route,file,type] of files) {
    app.get(route,(_req,reply)=>reply.type(type+'; charset=utf-8').send(readFileSync(new URL('../../b1/'+file,import.meta.url))));
  }

  app.post('/b1/call', async (req,reply)=>{
    const start = performance.now();
    const parsed = input.safeParse(req.body);
    const elapsed = () => Math.round(performance.now()-start);
    if (!parsed.success) return reply.code(400).send({localStatus:400,error:'invalid_test_input',requestId:req.id,durationMs:elapsed()});
    const {base,model,key,stream,attempt} = parsed.data;
    let url: URL;
    try { url=endpoint(base); }
    catch { return reply.code(422).send({localStatus:422,error:'invalid_api_base',requestId:req.id,durationMs:elapsed()}); }

    const detail = {requestId:req.id,mode:stream?'sse':'json',method:'POST',target:displayEndpoint(url,key),model:redact(model,key)};
    const rejected = (status:number,error:string)=>reply.code(status).send({...detail,localStatus:status,error,durationMs:elapsed()});
    if (attempts.has(attempt)) return rejected(409,'duplicate_test');
    if (busy) return rejected(429,'test_in_progress');
    if (attempts.size>=1000) return rejected(503,'test_capacity_reached');
    attempts.add(attempt);
    busy=true;

    return runProbe(req,reply,detail,elapsed,timeout,()=>{busy=false;},async({signal,onHeaders,emit})=>{
      let lastUpdate=0;
      const text=await callModel({url,model,key,stream,signal,transport,onHeaders,
        onProgress(){
          const now=performance.now();
          if(now-lastUpdate>=200&&reply.raw.writableLength<8192){lastUpdate=now;emit('progress',{durationMs:elapsed()});}
        }
      });
      return {reply:text};
    });
  });
  return app;
}
