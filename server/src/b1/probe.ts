import type {FastifyRequest,FastifyReply} from 'fastify';
import {ServiceError} from '../contracts.ts';
import {logFailure} from '../runtime-log.ts';
import {DirectFailure} from './client.ts';

export const securityHeaders = {
  'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"
};

type Probe={
  signal:AbortSignal;
  onHeaders:(status:number)=>void;
  emit:(name:string,data:unknown)=>void;
};

// The two test endpoints keep their own authentication, attempt limits and billing.
export async function runProbe(req:FastifyRequest,reply:FastifyReply,
  detail:{mode:string;requestId:string;revision?:number},elapsed:()=>number,timeout:number,
  release:()=>void,run:(probe:Probe)=>Promise<object>){
  const controller=new AbortController();
  const {signal}=controller;
  const timer=setTimeout(()=>controller.abort(new DirectFailure('upstream_timeout',504)),timeout);
  const closed=()=>{if(!reply.raw.writableEnded)controller.abort(new DirectFailure('test_cancelled',409));};
  reply.raw.on('close',closed);
  const emit=(event:string,data:unknown)=>{
    if(!reply.raw.destroyed)reply.raw.write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n');
  };
  let upstreamStatus:number|undefined;
  const summary=()=>({...detail,upstreamStatus,durationMs:elapsed()});
  function onHeaders(status:number){
    upstreamStatus=status;
    if(detail.mode!=='sse'||status<200||status>=300)return;
    reply.hijack();
    reply.raw.writeHead(200,{...securityHeaders,'X-Request-ID':req.id,'Content-Type':'text/event-stream; charset=utf-8'});
    // Only the versioned settings probe reports elapsed time on its start event.
    emit('start',detail.revision===undefined?{...detail,localStatus:200,upstreamStatus}:{...summary(),localStatus:200});
  }
  try{
    if(reply.raw.destroyed)closed();
    signal.throwIfAborted();
    const data=await run({signal,onHeaders,emit});
    const result={...summary(),localStatus:200,...data};
    if(detail.mode!=='sse')return result;
    emit('done',result);
    reply.raw.end();
  }catch(error){
    const reason=signal.aborted?signal.reason:error;
    const failure=reason instanceof ServiceError||reason instanceof DirectFailure?reason:new DirectFailure('upstream_connection_failed');
    logFailure(req.raw,failure.code);
    const result={...summary(),localStatus:reply.raw.headersSent?200:failure.status,error:failure.code,
      upstreamMessage:failure instanceof DirectFailure?failure.upstreamMessage:undefined};
    if(!reply.raw.headersSent)return reply.code(failure.status).send(result);
    emit('error',result);
    reply.raw.end();
  }finally{
    clearTimeout(timer);
    reply.raw.off('close',closed);
    release();
  }
}
