import {createConnection} from 'node:net';
import {join} from 'node:path';
import {fail} from '../contracts.ts';
import {EndpointPolicy,socketTransport,type Transport} from '../upstream.ts';

export function foreground(dir='/run/sp-foreground'){
  const policy=new EndpointPolicy();
  async function request(url:URL,signal:AbortSignal,mode:'open'|'check'|'chat'){
    if(url.username||url.password||url.protocol!=='https:'||url.port)return fail(422,'endpoint_forbidden');
    const host=policy.base(url.origin).hostname;
    if(host.length>253)return fail(422,'endpoint_forbidden');
    const socket=createConnection({path:join(dir,'control.sock'),signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
    try{
      socket.write(mode+' '+host+'\n');
      let data='';
      for await(const chunk of socket){
        data+=chunk;
        if(data.length>32)break;
      }
      if(data==='denied')return fail(422,'endpoint_forbidden');
      if(mode==='check'?data==='ok':/^[0-9a-f]{32}$/.test(data))return data;
    }finally{socket.destroy();}
    return fail(502,'provider_unreachable');
  }
  const transport:Transport=async(url,input)=>{
    const token=await request(url,input.signal,input.waitForReply?'chat':'open');
    return socketTransport(join(dir,token))(url,input);
  };
  return {transport,approveAddress:async(url:URL,signal:AbortSignal)=>{
    policy.base(url.href);
    await request(url,signal,'check');
  }};
}
