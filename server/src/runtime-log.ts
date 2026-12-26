import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {FastifyInstance} from 'fastify';
import {ServiceError} from './contracts.ts';

// Enable the summary in the actual server entry points, not in tools importing repositories.
let mode=process.env.SP_PERF_LOG;
export function startRuntimeLog(){mode??='summary'}
export function loggingEnabled(){return mode==='summary'||mode==='detail'}

type Trace={
  requestId:string;start:number;route:string;method:string;error?:string;
  dbCount:number;dbMs:number;dbErrors:number;dbMaxMs:number;dbSlowest?:string;
  detached?:boolean;finished?:boolean;action?:string;
};
const context=new AsyncLocalStorage<Trace>();
const requests=new WeakMap<IncomingMessage,{trace:Trace;client:ServerResponse;task?:ServerResponse}>();
function current(){
  const trace=context.getStore();
  return trace?.finished?undefined:trace;
}
const round=(ms:number)=>Math.round(ms*1000)/1000;
let dropped=0;

// No unbounded queue. A slow or failing log sink must never trigger a business retry.
function write(event:string,fields:object){
  try{
    if(process.stderr.writableNeedDrain||process.stderr.destroyed){dropped++;return}
    console.error(JSON.stringify({time:new Date().toISOString(),event,...fields,dropped:dropped||undefined}));
    dropped=0;
  }catch{dropped++}
}

// The input labels here come from the SQLite adapter, never from filenames or SQL text.
export function recordDatabase(database:string,operation:string,durationMs:number,problem?:unknown){
  const trace=current(),failed=problem!==undefined;
  if(trace){
    trace.dbCount++;
    trace.dbMs+=durationMs;
    if(failed)trace.dbErrors++;
    if(durationMs>trace.dbMaxMs){
      trace.dbMaxMs=durationMs;
      trace.dbSlowest=database+'.'+operation;
    }
  }
  if(!failed&&durationMs<50&&mode!=='detail')return;
  const code=problem instanceof Error&&'errcode' in problem?problem.errcode:undefined;
  write('sqlite',{requestId:trace?.requestId,database,operation,durationMs:round(durationMs),
    error:failed?'sqlite_error':undefined,sqliteCode:Number.isInteger(code)?code:undefined});
}

const known=new Set([
  'session_required','csrf_invalid','session_limit','config_changed','configuration_changed',
  'llm_not_configured','upstream_approval_required','context_budget_exceeded','duplicate_attempt',
  'request_cancelled','app_tool_permission_denied','tool_result_invalid','tool_not_registered',
  'agent_queue_full','agent_queue_expired','agent_model_limit','agent_tool_limit','agent_result_limit',
  'agent_nested_limit','agent_step_limit','tool_write_limit','too_many_requests','memory_forbidden',
  'sense_access_revoked','timed_event_changed','daily_task_changed','daily_task_invalid','invalid_structured_output',
  'origin_forbidden','local_access_required','invalid_request','configuration_busy','new_key_required',
  'invalid_tool_arguments','invalid_tool_results','gift_reply_missing','invalid_upstream_reply','empty_upstream_reply',
  'upstream_stream_incomplete','provider_stream_incomplete','upstream_expected_sse','upstream_output_truncated','provider_output_truncated','upstream_failed',
  'upstream_authentication_failed','upstream_payment_required','upstream_permission_denied',
  'upstream_rate_limited','upstream_timeout','upstream_connection_failed','provider_unreachable',
  'provider_redirect','endpoint_forbidden','test_cancelled','memory_stale','model_changed'
]);
const accountActions=new Set(['login','register','reset','logout','code','tasks','sense-page','daily-retries','claim','save','state']);
const reason=(code:string)=>known.has(code)?code:'service_error';

// SSE may report an application error after the HTTP status is already 200.
export function logFailure(raw:IncomingMessage,code:string){
  const entry=requests.get(raw);
  if(entry)entry.trace.error=reason(code);
}
export function requestId(raw:IncomingMessage){
  return requests.get(raw)?.trace.requestId??randomUUID();
}

function begin(raw:IncomingMessage,output:ServerResponse,id?:string){
  const existing=requests.get(raw);
  if(existing&&(existing.client===output||existing.task===output))return existing.trace;
  const trace:Trace=existing?.trace??{
    requestId:id??randomUUID(),route:'unmatched',start:performance.now(),
    method:raw.method??'UNKNOWN',dbCount:0,dbErrors:0,dbMs:0,dbMaxMs:0
  };
  if(!existing)requests.set(raw,{trace,client:output});
  else existing.task=output;
  output.setHeader('X-Request-ID',trace.requestId);
  const finish=(aborted:boolean)=>{
    output.off('finish',complete).off('close',close);
    // A managed request has its own ServerResponse. Only log a second event
    // when the client left early and the accepted task actually outlived it.
    if(existing&&!trace.detached)return;
    if(aborted&&!existing&&requests.get(raw)?.task)trace.detached=true;
    else trace.finished=true;
    const status=output.headersSent||!aborted?output.statusCode:null;
    let error=trace.error;
    if(aborted)error=existing?'task_aborted':'client_disconnected';
    else if(status!==null&&status>=400)error??='http_'+status;
    write(existing?'task':'http',{requestId:trace.requestId,method:trace.method,route:trace.route,action:trace.action,
      status,error,durationMs:round(performance.now()-trace.start),dbCount:trace.dbCount,
      dbMs:round(trace.dbMs),dbErrors:trace.dbErrors,dbMaxMs:round(trace.dbMaxMs),dbSlowest:trace.dbSlowest});
  };
  const complete=()=>finish(false),close=()=>finish(!output.writableFinished);
  output.once('finish',complete).once('close',close);
  return trace;
}

export function observeHttp(app:FastifyInstance){
  if(!loggingEnabled())return;
  // Cover core's pre-router/legacy responses as well as Fastify injection.
  app.server.prependListener('request',(raw,output)=>{begin(raw,output)});
  app.addHook('onRequest',(req,reply,next)=>{
    const trace=begin(req.raw,reply.raw,req.id);
    trace.route=req.routeOptions.url??'unmatched';
    if(trace.route==='/api/accounts/:action'){
      const {action}=req.params as {action:string};
      if(accountActions.has(action))trace.action=action;
    }
    context.run(trace,next);
  });
  app.addHook('onError',(req,_reply,error,next)=>{
    if(error instanceof ServiceError)logFailure(req.raw,error.code);
    next();
  });
}

export function upstreamTimer(method:'POST'|'GET',signal:AbortSignal,mcp?:boolean){
  if(!loggingEnabled())return;
  const requestId=current()?.requestId,start=performance.now();
  let finished=false;
  return (status?:number,failure?:string)=>{
    if(finished)return;
    finished=true;
    let error;
    if(signal.aborted)error='aborted';
    else if(failure)error=reason(failure);
    else if(status!==undefined&&status>=400)error='http_'+status;
    write('upstream',{requestId,method,mcp:!!mcp,status:status??null,error,durationMs:round(performance.now()-start)});
  };
}
