import {abortable,EndpointPolicy,readBody,type Transport} from '../upstream.ts';
import {ServiceError} from '../contracts.ts';
import {createHash} from 'node:crypto';

type Link={transport:Transport;approveAddress:(url:URL,signal:AbortSignal)=>Promise<unknown>};
type Guard=()=>boolean;
const policy=new EndpointPolicy();
const unsupported=():never=>{throw Error('plugin_unsupported')};
const network=():never=>{throw Error('plugin_network')};
const versions=['2025-11-25','2025-06-18','2025-03-26'];
export const digest=(data:string|Buffer)=>createHash('sha256').update(data).digest('hex');
export function publicUrl(raw:string,query=false){
  if(raw.length>8192||/[\u0000-\u0020\\]/.test(raw))throw Error('plugin_invalid');
  const url=new URL(raw);
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||(!query&&url.search))
    throw Error('plugin_invalid');
  policy.base(url.origin);
  return url;
}

// Streaming MCP responses may leave the connection open after the matching answer.
async function rpcAnswer(response:Response,id:number,signal:AbortSignal){
  if(!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream'))
    return JSON.parse((await readBody(response,512*1024,signal)).toString('utf8'));
  const reader=response.body?.getReader();
  if(!reader)return network();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let buffer='',size=0;
  try{
    for(;;){
      const {done,value}=await abortable(reader.read(),signal);
      size+=value?.byteLength??0;
      if(size>512*1024)throw Error('plugin_limit');
      buffer+=decoder.decode(value,{stream:!done})+(done?'\n\n':'');
      const blocks=buffer.split(/\r?\n\r?\n/);
      buffer=blocks.pop()!;
      for(const block of blocks){
        const data=block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
        if(!data)continue;
        const event=JSON.parse(data);
        if(event?.id===id)return event;
      }
      if(done)return network();
    }
  }finally{void reader.cancel().catch(()=>{});}
}

export class PluginNetwork{
  constructor(private link:Link){}
  private async send(url:URL,method:'POST'|'GET',body:unknown,signal:AbortSignal,active:Guard,headers:Record<string,string>={}){
    try{
      signal.throwIfAborted();
      if(!active())return network();
      await this.link.approveAddress(new URL(url.origin),signal);
      if(!active())return network();
      const response=await this.link.transport(url,{method,signal,beforeSend:active,mcp:headers.Accept==='application/json, text/event-stream',
        headers:{Accept:'application/json, text/plain, application/octet-stream, application/zip',
          ...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},
        ...(body!==undefined?{body:Buffer.from(JSON.stringify(body))}:{})});
      if(!active()||!response.ok){void response.body?.cancel().catch(()=>{});return network();}
      return response;
    }catch{return network();}
  }
  async download(url:URL,signal:AbortSignal,active:Guard){
    const response=await this.send(url,'GET',undefined,signal,active);
    try{return await readBody(response,8*1024*1024,signal);}
    catch(error){throw Error(error instanceof ServiceError&&error.code==='provider_output_too_large'?'plugin_limit':'plugin_network');}
  }
  async request(origins:string[],raw:string,method:'POST'|'GET',body:unknown,signal:AbortSignal,active:Guard){
    const url=publicUrl(raw,true);
    if(!origins.includes(url.origin))return network();
    const response=await this.send(url,method,body,signal,active);
    const text=(await readBody(response,64*1024,signal)).toString('utf8');
    try{return JSON.parse(text);}catch{return text;}
  }

  // Each discovery or invocation has its own short-lived session. Never forward account or model headers.
  async mcp(url:URL,signal:AbortSignal,active:Guard){
    let session='',version='',serial=0;
    const rpc=async(method:string,params:Record<string,unknown>,notify=false)=>{
      const id=++serial;
      const response=await this.send(url,'POST',{jsonrpc:'2.0',...(notify?{}:{id}),method,params},signal,active,{
        Accept:'application/json, text/event-stream',
        ...(version?{'MCP-Protocol-Version':version}:{}),...(session?{'Mcp-Session-Id':session}:{})
      });
      if(notify){void response.body?.cancel().catch(()=>{});return;}
      if(method==='initialize'){
        session=response.headers.get('mcp-session-id')??'';
        if(!/^[\x21-\x7e]{0,512}$/.test(session)){void response.body?.cancel().catch(()=>{});return network();}
      }
      const reply=await rpcAnswer(response,id,signal);
      if(reply?.jsonrpc!=='2.0'||reply.id!==id||reply.error||!reply.result||!active())return network();
      return reply.result;
    };
    const start=await rpc('initialize',{protocolVersion:versions[0],clientInfo:{name:'snow-phone',version:'1'},capabilities:{}});
    if(!versions.includes(start.protocolVersion)||!start.capabilities?.tools)return unsupported();
    version=start.protocolVersion;
    await rpc('notifications/initialized',{},true);
    const tools:RemoteTool[]=[];
    let cursor:string|undefined;
    for(let page=0;page<8;page++){
      const list=await rpc('tools/list',cursor?{cursor}:{});
      if(!Array.isArray(list.tools))return network();
      for(const row of list.tools){
        if(tools.length>=128)throw Error('plugin_limit');
        if(typeof row?.name!=='string'||!row.name||row.name.length>128||tools.some(t=>t.name===row.name))return unsupported();
        tools.push({name:row.name,description:typeof row.description==='string'?row.description.slice(0,500):'',
          inputSchema:row.inputSchema,fingerprint:digest(JSON.stringify([row.name,row.description,row.inputSchema,row.annotations]))});
      }
      if(!list.nextCursor)break;
      if(typeof list.nextCursor!=='string'||list.nextCursor.length>2048||page===7)throw Error('plugin_limit');
      cursor=list.nextCursor;
    }
    return {name:String(start.serverInfo?.name||url.hostname).slice(0,100),version:String(start.serverInfo?.version??'').slice(0,50),
      description:String(start.serverInfo?.description??'').slice(0,500),tools,
      async call(tool:RemoteTool,args:Record<string,unknown>){
        if(!tools.some(item=>item.name===tool.name&&item.fingerprint===tool.fingerprint))return unsupported();
        const result=await rpc('tools/call',{name:tool.name,arguments:args});
        if(result.isError)return network();
        if(result.structuredContent!==undefined)return result.structuredContent;
        if(!Array.isArray(result.content)||result.content.some((v:unknown)=>!isText(v)))return unsupported();
        return result.content.map((v:{text:string})=>v.text).join('\n');
      }};
  }
}
function isText(value:unknown){
  return value&&typeof value==='object'&&'type' in value&&value.type==='text'&&'text' in value&&typeof value.text==='string';
}
export type RemoteTool={name:string;description:string;inputSchema:Record<string,unknown>;fingerprint:string};
