import {ServerResponse,type IncomingMessage} from 'node:http';
import type {Socket} from 'node:net';
import {Writable} from 'node:stream';

const limit=32*1024*1024;

// Keep the original request for Fastify's transport and session checks. Node
// owns HTTP framing on both responses. Capture only the application bytes.
export function taskResponse(req:IncomingMessage,client:ServerResponse,signal:AbortSignal,
  done:(status:number,type:string,body:Buffer)=>void):ServerResponse{
  const response=new ServerResponse(req);
  // This sink consumes framing synchronously. Only a connected client can
  // apply backpressure, and disconnecting it must wake a waiting producer.
  const sink=new Writable({highWaterMark:Number.MAX_SAFE_INTEGER,write(_chunk,_encoding,next){next();}});
  response.assignSocket(sink as Socket);
  // Use Node's incremental header store even for a direct writeHead(rawHeaders).
  response.setHeader('Content-Type','').removeHeader('Content-Type');
  const chunks:Buffer[]=[];
  let size=0,waiting=false;
  let subscriber:ServerResponse|undefined=client;
  function drain(){
    if(!waiting)return;
    waiting=false;
    response.emit('drain');
  }
  function detach(){
    subscriber?.off('drain',drain).off('close',detach).off('error',detach);
    subscriber=undefined;
    drain();
  }
  client.once('close',detach).once('error',detach);
  if(client.destroyed||client.writableEnded)detach();
  const head=response.writeHead,flush=response.flushHeaders,write=response.write,end=response.end;
  response.writeHead=function(...args){
    if(subscriber)for(const name of this.getHeaderNames())subscriber.setHeader(name,this.getHeader(name)!);
    Reflect.apply(head,this,args);
    if(subscriber){
      subscriber.statusMessage=this.statusMessage;
      Reflect.apply(subscriber.writeHead,subscriber,args);
    }
    return this;
  };
  response.flushHeaders=function(){
    flush.call(this);
    subscriber?.flushHeaders();
  };
  function forward(data:unknown,encoding:unknown){
    if(data==null||typeof data==='function'||req.method==='HEAD'||response.statusCode===204||response.statusCode===304)return true;
    const chunk=typeof data==='string'?Buffer.from(data,typeof encoding==='string'?encoding as BufferEncoding:'utf8'):
      Buffer.from(data as Uint8Array);
    size+=chunk.length;
    if(size<=limit)chunks.push(chunk);
    else chunks.length=0;
    if(!subscriber||subscriber.write(chunk))return true;
    if(!waiting)subscriber.once('drain',drain);
    waiting=true;
    return false;
  }
  response.write=function(...args){
    const ok=Reflect.apply(write,this,args);
    return forward(args[0],args[1])&&ok;
  };
  response.end=function(...args:unknown[]){
    if(this.writableEnded||this.destroyed)return Reflect.apply(end,this,args);
    Reflect.apply(end,this,args);
    forward(args[0],args[1]);
    subscriber?.end();
    return this;
  };
  const cancel=()=>response.destroy();
  sink.on('error',cancel);
  response.on('error',cancel);
  response.once('close',()=>{
    signal.removeEventListener('abort',cancel);
    if(!response.writableFinished)subscriber?.destroy();
    detach();
    chunks.length=0;
  });
  response.once('finish',()=>{
    try{
      if(!signal.aborted)done(size>limit?413:response.statusCode,String(response.getHeader('content-type')??''),
        size>limit?Buffer.alloc(0):chunks.length===1?chunks[0]:Buffer.concat(chunks,size));
    }finally{sink.destroy();}
  });
  if(signal.aborted)cancel();
  else signal.addEventListener('abort',cancel,{once:true});
  return response;
}
