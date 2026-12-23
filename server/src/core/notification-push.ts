import {createECDH,ECDH,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {link,lstat,mkdir,open,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {generateRequestDetails,generateVAPIDKeys} from 'web-push';
import {z} from 'zod';
import {ServiceError} from '../contracts.ts';
import {foreground} from './foreground.ts';

const subscriptionSchema=z.strictObject({
  endpoint:z.string().max(4096),
  keys:z.strictObject({p256dh:z.string().length(87),auth:z.string().length(22)}),
  expirationTime:z.number().min(0).max(8640000000000000).nullish()
});
export type PushSubscriptionData=z.infer<typeof subscriptionSchema>;
type Result='accepted'|'expired'|'retry'|'failed';
const invalid=():never=>{throw Error('push_invalid')};
const windows=/^(?:[a-z0-9-]{1,63}\.)?notify\.windows\.com$/;

// Accept only browser push routes. Never treat an arbitrary authenticated URL as a subscription.
function endpoint(value:string){
  const url=new URL(value);
  const {hostname,pathname,search}=url;
  if(value!==url.href||url.protocol!=='https:'||url.username||url.password||url.port||value.includes('#')||
    hostname.length>253)return invalid();
  if(windows.test(hostname)&&pathname==='/w/'&&/^\?token=(?:[A-Za-z0-9._~+/=-]|%2[bBfF]|%3[dD]){16,}$/.test(search))return;
  if(value.includes('?'))return invalid();
  if(hostname==='fcm.googleapis.com'&&/^\/fcm\/send\/[A-Za-z0-9_:-]{16,}$/.test(pathname))return;
  if(hostname==='updates.push.services.mozilla.com'&&/^\/wpush\/v[12]\/[A-Za-z0-9_-]{16,}={0,2}$/.test(pathname))return;
  if(/^(?:[a-z0-9-]{1,63}\.)+push\.apple\.com$/.test(hostname)&&/^\/[A-Za-z0-9_-]{16,}={0,2}$/.test(pathname))return;
  return invalid();
}
function decode(value:string,size:number){
  const binary=Buffer.from(value,'base64url');
  if(binary.length!==size||binary.toString('base64url')!==value)return invalid();
  return binary;
}
export function validatePushSubscription(raw:unknown):PushSubscriptionData{
  try{
    const data=subscriptionSchema.parse(raw);
    endpoint(data.endpoint);
    decode(data.keys.auth,16);
    const key=decode(data.keys.p256dh,65);
    if(key[0]!==4)return invalid();
    ECDH.convertKey(key,'prime256v1');
    return data;
  }catch{return invalid();}
}

// Publish a complete file without replacing another process's key on simultaneous startup.
async function publishKeys(file:string){
  const temp=file+'.'+randomUUID()+'.tmp';
  const handle=await open(temp,'wx',0o600);
  try{
    try{
      await handle.writeFile(JSON.stringify(generateVAPIDKeys()));
      await handle.sync();
    }finally{await handle.close();}
    try{await link(temp,file);}
    catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  }finally{await unlink(temp);}
}
async function vapidKeys(root:string){
  const file=join(root,'notification-vapid.json');
  try{
    await mkdir(root,{recursive:true,mode:0o700});
    try{await lstat(file);}
    catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      await publishKeys(file);
    }
    const info=await lstat(file);
    if(!info.isFile()||info.size>1024||process.platform!=='win32'&&(info.mode&0o077))return invalid();
    const handle=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    try{
      const current=await handle.stat();
      if(current.ino!==info.ino||current.dev!==info.dev)return invalid();
      const {publicKey,privateKey}=JSON.parse(await handle.readFile('utf8'));
      const signer=createECDH('prime256v1');
      signer.setPrivateKey(decode(privateKey,32));
      if(signer.getPublicKey().toString('base64url')!==publicKey)return invalid();
      return {publicKey:String(publicKey),privateKey:String(privateKey)};
    }finally{await handle.close();}
  }catch{throw Error('push_key_unavailable');}
}

export async function createPushSender(root:string,origin:string,link=foreground()){
  if(!URL.canParse(origin))return invalid();
  const site=new URL(origin);
  if(site.protocol!=='https:'||origin!==site.origin&&origin!==site.origin+'/')return invalid();
  const vapidDetails={subject:site.origin,...await vapidKeys(root)};
  async function send(subscription:PushSubscriptionData,payload:{ticket:string},active:()=>boolean,
    signal:AbortSignal,ttl=3600):Promise<Result>{
    const current=()=>!signal.aborted&&active();
    let url:URL,details:ReturnType<typeof generateRequestDetails>;
    try{
      if(!current()||!Number.isInteger(ttl)||ttl<1||ttl>3600)return 'failed';
      const data=validatePushSubscription(subscription);
      if(data.expirationTime!=null&&data.expirationTime<=Date.now())return 'expired';
      const ticket=payload.ticket;
      if(typeof ticket!=='string'||ticket.length!==43)return 'failed';
      decode(ticket,32);
      url=new URL(data.endpoint);
      // Build just the encrypted envelope. No push library HTTP client or global credentials.
      details=generateRequestDetails(data,JSON.stringify({ticket}),{
        vapidDetails,TTL:ttl,contentEncoding:'aes128gcm',urgency:ttl<=30?'high':'normal',
        ...(windows.test(url.hostname)?{headers:{'X-WNS-Type':'wns/raw'}}:{})
      });
    }catch{return 'failed';}
    try{
      await link.approveAddress(new URL(url.origin),signal);
      if(!current()||!details.body)return 'failed';
      const headers=Object.fromEntries(Object.entries(details.headers).map(([key,value])=>[key,String(value)]));
      const response=await link.transport(url,{method:'POST',headers,body:details.body,signal,beforeSend:current});
      void response.body?.cancel().catch(()=>{});
      if(!current()||response.redirected)return 'failed';
      if(response.ok)return 'accepted';
      if(response.status===404||response.status===410)return 'expired';
      return response.status===408||response.status===429||response.status>=500?'retry':'failed';
    }catch(error){
      if(!current()||error instanceof ServiceError&&['endpoint_forbidden','provider_redirect'].includes(error.code))return 'failed';
      return 'retry';
    }
  }
  return {publicKey:vapidDetails.publicKey,send};
}
