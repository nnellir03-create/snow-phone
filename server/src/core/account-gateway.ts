import {ModelQueue,contact} from './account-jobs.ts';
import Fastify from 'fastify';
import {randomBytes} from 'node:crypto';
import {mkdir,realpath} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {openAuthority} from '../business/authority.ts';
import {ConfigRepository} from '../b2/repository.ts';
import {createCore} from './app.ts';
import {deviceRoute} from './sense-device.ts';
import {registerAccounts} from './accounts.ts';
import {accountPage,accountScript,accountClient} from './account-page.ts';
import {foreground} from './foreground.ts';
import type {privateProxy} from './private-proxy.ts';
import type {RuntimeConfig} from '../memory/ob.ts';

type Edge=NonNullable<ReturnType<typeof privateProxy>>;
type Options={
  root:string;proxy:Edge;deliver:Parameters<typeof registerAccounts>[1]['deliver'];
  memory?:Pick<RuntimeConfig,'server'|'python'>;
};
export async function accountGateway({root,proxy,deliver,memory}:Options){
  const {origin}=proxy;
  await mkdir(root,{recursive:true,mode:0o700});
  root=await realpath(root);
  const app=Fastify({logger:false,requestIdHeader:false});
  const queue=new ModelQueue();
  app.setErrorHandler((_,req,reply)=>{if(!reply.sent)reply.code(500).send({ok:false})});
  const allowed=new WeakSet<import('node:http').IncomingMessage>();
  async function open(id:string){
    const folder=join(root,id),business=join(folder,'business');
    await mkdir(business,{recursive:true,mode:0o700});
    if(await realpath(business)!==business)throw Error('Invalid account directory');
    if(!existsSync(join(business,'active.json'))){
      const {initialize}=await import(new URL('../../../scripts/init-business.mjs',import.meta.url).href);
      await initialize(business);
    }
    const authority=await openAuthority(business);
    let repository:ConfigRepository|undefined;
    try{
      repository=new ConfigRepository(join(folder,'models.sqlite3'),true);
      const ob=join(folder,'memory');
      if(memory)await mkdir(ob,{recursive:true,mode:0o700});
      const chat=foreground();
      const core=createCore({port:8765,bootstrap:randomBytes(32).toString('base64url'),authority,
        senseHub,accountId:id,accountClaim:(key,time)=>accounts.claim(id,key,time),accountActive:req=>accounts.identify(req)===id,repository,proxy:{...proxy,accept:req=>allowed.delete(req)},managed:false,
        chat,memoryConfig:memory?{...memory,root:ob}:undefined});
      await core.ready();
      return {core,device:repository.device!};
    }catch(e){repository?.close();authority.repo.close();throw e}
  }
  const hosts=new Map<string,ReturnType<typeof open>>();
  app.addHook('onClose',async()=>{
    await Promise.all([...hosts.values()].map(async pending=>(await pending).core.close()));
  });
  app.addHook('onRequest',async(req,reply)=>{
    if(!proxy.accept(req.raw))return reply.code(403).send();
    reply.header('Cache-Control','private, no-store');
    if(proxy.isHealth(req.raw))return reply.type('text/html').send(accountPage);
    const path=req.url.split('?')[0];
    if(req.method==='POST'&&deviceRoute.test(req.url))return;
    if(path.startsWith('/api/accounts/')||path==='/account.js')return;
    const id=accounts.identify(req);
    if(!id){
      if(req.method==='GET'&&path==='/')return reply.header('Content-Security-Policy',
        "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        .type('text/html; charset=utf-8').send(accountPage);
      return reply.code(401).send({ok:false});
    }
    if(path==='/account-client.js')return reply.type('application/javascript').send(accountClient);
    if(req.headers['x-sp-account']!==undefined&&req.headers['x-sp-account']!==id)return reply.code(409).send();
    const encoded=req.headers['x-sp-device'];
    let keys:unknown=[];
    if(encoded!==undefined){
      if(typeof encoded!=='string'||req.headers['x-sp-account']!==id||!(path.startsWith('/api/v1/b2/')||path.startsWith('/api/v1/business/memory/')))return reply.code(400).send();
      try{keys=JSON.parse(Buffer.from(encoded,'base64').toString())}catch{return reply.code(400).send()}
      delete req.raw.headers['x-sp-device'];
      for(let i=0;i<req.raw.rawHeaders.length;i+=2)if(req.raw.rawHeaders[i].toLowerCase()==='x-sp-device')req.raw.rawHeaders[i+1]='';
    }
    if(!hosts.has(id))hosts.set(id,open(id).catch(e=>{hosts.delete(id);throw e}));
    const host=await hosts.get(id)!;
    if(accounts.identify(req)!==id)return reply.code(401).send();
    const model=req.method==='POST'&&/^\/api\/v1\/(?:b2\/(?:account-wake|sense-contact|account-organize|private-chat|language\/|voice\/generate|image\/generate)|business\/memory\/action)/.test(path);
    const stop=new AbortController();
    reply.raw.once('close',()=>stop.abort());
    const release=model?await queue.acquire(path.endsWith('/private-chat'),stop.signal):undefined;
    try{
      if(accounts.identify(req)!==id)return reply.code(401).send();
      await host.device.run(keys,()=>new Promise<void>((resolve,reject)=>{
      reply.hijack();
      reply.raw.once('close',resolve);
      reply.raw.once('finish',resolve);
      allowed.add(req.raw);
      try{host.core.server.emit('request',req.raw,reply.raw)}catch(e){reject(e)}
    }));
    }finally{release?.()}
  });
  const accounts=registerAccounts(app,{file:join(root,'identity.sqlite3'),origin,deliver});
  const senseHub=accounts.registerSense(foreground().transport,process.env.SP_AMAP_KEY);
  app.get('/account.js',async(_,reply)=>reply.type('application/javascript').send(accountScript));
  return app;
}
