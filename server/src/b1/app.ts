import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import Fastify from 'fastify';
import {z} from 'zod';
import {GatewayError} from '../contracts.ts';
import type {Transport} from '../upstream.ts';
import {callModel,DirectFailure,displayEndpoint,endpoint,redact} from './client.ts';

const input = z.strictObject({
  base:z.string().trim().min(1).max(512), model:z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u),
  key:z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/), stream:z.boolean(),
  accepted:z.literal(true), attempt:z.uuid(), receipt:z.string().max(128).optional()
});
const equal = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b)
  && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const files = [
  ['/','index.html','text/html'], ['/style.css','style.css','text/css'], ['/client.js','client.js','text/javascript']
] as const;
const securityHeaders = {
  'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"
};

export function createB1({port,token,transport,timeout=45000}: {
  port:number; token:string; transport?:Transport; timeout?:number;
}) {
  const origin = 'http://127.0.0.1:'+port;
  const app = Fastify({logger:false, bodyLimit:8192,trustProxy:false,requestIdHeader:false,genReqId:()=>randomUUID()});
  const attempts = new Set<string>();
  const receipts = new Map<string,{until:number; digest:string}>();
  let busy = false;
  const signature = (until:number,url:URL,model:string,key:string) => createHmac('sha256',token)
    .update(JSON.stringify([until,url.href,model,key])).digest('hex');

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
    const {base,model,key,stream,attempt,receipt} = parsed.data;
    let url: URL;
    try { url=endpoint(base); }
    catch { return reply.code(422).send({localStatus:422,error:'invalid_api_base',requestId:req.id,durationMs:elapsed()}); }

    const detail = {requestId:req.id,mode:stream?'sse':'json',method:'POST',target:displayEndpoint(url,key),model:redact(model,key)};
    const rejected = (status:number,error:string)=>reply.code(status).send({...detail,localStatus:status,error,durationMs:elapsed()});
    if (stream) {
      const issued=receipt&&receipts.get(receipt);
      if (!issued||issued.until<=Date.now()||!equal(issued.digest,signature(issued.until,url,model,key))) {
        return rejected(409,'nonstream_test_required');
      }
    }
    if (attempts.has(attempt)) return rejected(409,'duplicate_test');
    if (busy) return rejected(429,'test_in_progress');
    if (attempts.size>=1000) return rejected(503,'test_capacity_reached');
    attempts.add(attempt);
    if(stream&&receipt)receipts.delete(receipt);
    busy=true;

    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(new DirectFailure('upstream_timeout',504)),timeout);
    const disconnect = ()=>{if(!reply.raw.writableEnded)controller.abort(new DirectFailure('test_cancelled',409));};
    reply.raw.on('close',disconnect);
    if(reply.raw.destroyed)disconnect();
    let upstreamStatus:number|undefined;
    const emit = (event:string,data:unknown)=>{
      if(!reply.raw.destroyed)reply.raw.write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n');
    };
    let lastUpdate=0;
    try {
      controller.signal.throwIfAborted();
      const text = await callModel({url,model,key,stream,signal:controller.signal,transport,
        onHeaders(status) {
          upstreamStatus=status;
          if (stream&&status>=200&&status<300) {
            reply.hijack();
            reply.raw.writeHead(200,{...securityHeaders,'Content-Type':'text/event-stream; charset=utf-8','X-Request-ID':req.id});
            emit('start',{...detail,localStatus:200,upstreamStatus});
          }
        },
        onProgress(){
          const now=performance.now();
          if(now-lastUpdate>=200&&reply.raw.writableLength<8192){lastUpdate=now;emit('progress',{durationMs:elapsed()});}
        }
      });
      const result={...detail,localStatus:200,upstreamStatus,durationMs:elapsed(),reply:text};
      if(stream){emit('done',result);reply.raw.end();return;}
      const until=Date.now()+15*60*1000;
      for(const [id,issued] of receipts)if(issued.until<=Date.now())receipts.delete(id);
      const id=randomUUID();
      receipts.set(id,{until,digest:signature(until,url,model,key)});
      return {...result,receipt:id};
    } catch(error) {
      const reason=controller.signal.aborted?controller.signal.reason:error;
      const failure=reason instanceof DirectFailure||reason instanceof GatewayError?reason:new DirectFailure('upstream_connection_failed');
      const result={...detail,localStatus:reply.raw.headersSent?200:failure.status,
        upstreamStatus,error:failure.code,durationMs:elapsed(),
        upstreamMessage:failure instanceof DirectFailure?failure.upstreamMessage:undefined};
      if(reply.raw.headersSent){emit('error',result);reply.raw.end();return;}
      return reply.code(failure.status).send(result);
    } finally {
      clearTimeout(timer);
      reply.raw.off('close',disconnect);
      busy=false;
    }
  });
  return app;
}
