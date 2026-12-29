import {taskInbox} from './task-inbox.ts';
import {AccountTasks} from './account-tasks.ts';
import {taskResponse} from './task-response.ts';
import {accountArchives} from './account-archives.ts';
import {MemoryPulse} from './memory-pulse.ts';
import {ModelQueue} from './account-jobs.ts';
import {WakeService} from './wake-service.ts';
import {wakeFile,wakeWorker} from './wake-worker.ts';
import {AccountLifeClock} from './daily-input.ts';
import Fastify from 'fastify';
import {observeHttp,requestId} from '../runtime-log.ts';
import {randomBytes} from 'node:crypto';
import {mkdir,realpath} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {notificationWorker} from './notification-worker.ts';
import {createPushSender} from './notification-push.ts';
import {openAuthority,withNotificationSnapshot} from '../business/authority.ts';
import {ConfigRepository} from '../b2/repository.ts';
import {createCore} from './app.ts';
import {deviceRoute} from './sense-device.ts';
import {registerAccounts} from './accounts.ts';
import {accountPage,accountScript,accountClient,modelPath,diagnosticPath} from './account-page.ts';
import {foreground} from './foreground.ts';
import type {privateProxy} from './private-proxy.ts';

type Edge=NonNullable<ReturnType<typeof privateProxy>>;
type HostEntry<T>={
  ready:Promise<T>;users:number;idle?:NodeJS.Timeout;closing?:Promise<void>;released?:()=>void;
};
// Wait out the core session lifetime. The gateway's account sessions and pairing outlive a core.
const idleLifetime=60*60*1000;
export class AccountHosts<T extends {core:{close():Promise<void>}}>{
  private entries=new Map<string,HostEntry<T>>();
  private stopping=false;
  private locks=new Map<string,Promise<void>>();
  async exclusive(id:string,work:()=>Promise<void>){
    const entry=this.entries.get(id);
    if(this.stopping||this.locks.has(id)||entry?.users||entry?.closing)return false;
    const job=Promise.resolve().then(async()=>{
      if(entry)await this.retire(id,entry);
      await work();
    });
    this.locks.set(id,job);
    try{await job;return true;}finally{this.locks.delete(id);}
  }
  constructor(private open:(id:string)=>Promise<T>){}
  async use<R>(id:string,action:(host:T)=>R|Promise<R>):Promise<R>{
    if(this.stopping)throw Error('Account gateway closed');
    const lock=this.locks.get(id);
    if(lock){await lock.catch(()=>{});return this.use(id,action);}
    let entry=this.entries.get(id);
    if(entry?.closing){
      // Do not reopen the same SQLite files while the previous memory writer is draining.
      await entry.closing;
      return this.use(id,action);
    }
    if(!entry){
      entry={users:0,ready:this.open(id).catch(error=>{
        this.entries.delete(id);
        throw error;
      })};
      this.entries.set(id,entry);
    }
    clearTimeout(entry.idle);
    entry.users++;
    try{return await action(await entry.ready)}
    finally{
      if(--entry.users===0){
        if(entry.released)entry.released();
        else if(this.entries.get(id)===entry){
          const current=entry;
          current.idle=setTimeout(()=>{
            if(!current.users)void this.retire(id,current).catch(()=>{/* Keep a failed close fenced. */});
          },idleLifetime).unref();
        }
      }
    }
  }
  private retire(id:string,entry:HostEntry<T>){
    clearTimeout(entry.idle);
    return entry.closing??=(async()=>{
      if(entry.users)await new Promise<void>(resolve=>{entry.released=resolve});
      const host=await entry.ready.catch(()=>undefined);
      await host?.core.close();
      this.entries.delete(id);
    })();
  }
  async close(){
    this.stopping=true;
    await Promise.allSettled(this.locks.values());
    await Promise.all(Array.from(this.entries,([id,entry])=>this.retire(id,entry)));
  }
}
type Options={
  pushTransport?:import('../upstream.ts').Transport;
  root:string;proxy:Edge;deliver:Parameters<typeof registerAccounts>[1]['deliver'];
};
export async function accountGateway({root,proxy,deliver,pushTransport}:Options){
  const {origin}=proxy;
  await mkdir(root,{recursive:true,mode:0o700});
  root=await realpath(root);
  const app=Fastify({logger:false,requestIdHeader:false,genReqId:requestId});
  observeHttp(app);
  const queue=new ModelQueue();
  let closing=false;
  const pulse=new MemoryPulse();
  app.addHook('preClose',async()=>{closing=true;pulse.close()});
  const tasks=new AccountTasks();
  const clock=new AccountLifeClock();
  app.setErrorHandler((_error,_request,reply)=>{if(!reply.sent)reply.code(500).send({ok:false})});
  const allowed=new WeakSet<import('node:http').IncomingMessage>();
  async function open(id:string){
    archives.recover(id);
    const folder=join(root,id),business=join(folder,'business');
    await mkdir(business,{recursive:true,mode:0o700});
    if(await realpath(business)!==business)throw Error('Invalid account directory');
    if(!existsSync(join(business,'active.json'))){
      const {initialize}=await import(new URL('../../../scripts/init-business.mjs',import.meta.url).href);
      await initialize(business);
    }
    const authority=await openAuthority(business);
    let repository:ConfigRepository|undefined;
    let wake:WakeService|undefined;
    try{
      repository=new ConfigRepository(join(folder,'models.sqlite3'),true);
      authority.repo.dailyAvailable=(...args)=>accounts.dailyAvailable(id,...args);
      authority.repo.idleAvailable=(...args)=>accounts.idleAvailable(id,...args);
      authority.repo.accountClock=clock;
      authority.repo.dailyDispatch=(proof,phase)=>accounts.dailyDispatch(id,proof,phase);
      const chat=foreground();
      wake=new WakeService(authority.repo,repository,join(folder,wakeFile),join(root,'wake-v2.key'),on=>watchWake(id,on));
      let scanMemory:(()=>Set<string>)|undefined;
      const core=createCore({memoryScan:scan=>{scanMemory=scan},memoryDispatch:token=>pulse.take(id,token),port:8765,bootstrap:randomBytes(32).toString('base64url'),authority,
        senseHub,notifications:accounts.notifications,accountTicket:body=>archives.ticket(id,authority.generation,body),accountId:id,accountClaim:(key,time,interval)=>accounts.claim(id,key,time,interval),accountActive:req=>!closing&&accounts.identify(req)===id,repository,proxy:{...proxy,accept:req=>allowed.delete(req)},managed:false,
        chat});
      await core.ready();
      return {core,scanMemory,device:repository.device!,repo:authority.repo,models:repository,transport:chat.transport};
    }catch(e){wake?.close();repository?.close();authority.repo.close();throw e}
  }
  const hosts=new AccountHosts(open);
  app.addHook('onClose',async()=>{tasks.close();clock.close();await hosts.close();});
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
    if(path==='/snow-phone-push.js'&&req.method==='GET')return reply.header('Service-Worker-Allowed','/').header('X-Content-Type-Options','nosniff')
      .type('application/javascript; charset=utf-8').send(notificationWorker);
    if(path==='/account-client.js'){
      const pending=tasks.hasWork(id,accounts.session(req));
      return reply.type('application/javascript').send('window.snowTaskSupport=true;window.snowTaskPending='+pending+';'+accountClient+taskInbox);
    }
    if(req.headers['x-sp-account']!==undefined&&req.headers['x-sp-account']!==id)return reply.code(409).send();
    const encoded=req.headers['x-sp-device'];
    let keys:unknown=[];
    if(encoded!==undefined){
      if(typeof encoded!=='string'||req.headers['x-sp-account']!==id||!(path.startsWith('/api/v1/b2/')||path.startsWith('/api/v1/business/memory/')))return reply.code(400).send();
      try{keys=JSON.parse(Buffer.from(encoded,'base64').toString())}catch{return reply.code(400).send()}
      delete req.raw.headers['x-sp-device'];
      for(let i=0;i<req.raw.rawHeaders.length;i+=2)if(req.raw.rawHeaders[i].toLowerCase()==='x-sp-device')req.raw.rawHeaders[i+1]='';
    }
    const model=req.method==='POST'&&modelPath.test(path);
    const key=req.headers['x-sp-task'],reader=req.headers['x-sp-reader'];
    const managed=model||req.method==='POST'&&(diagnosticPath.test(path)||path==='/api/v1/business/memory/transfer');
    if(key!==undefined&&(!managed||typeof key!=='string'||typeof reader!=='string'||!/^[a-f0-9-]{36}$/.test(reader)||
      req.headers.origin!==origin||req.headers['x-sp-account']!==id))return reply.code(400).send();
    const job=typeof key==='string'?tasks.start(id,accounts.session(req),key,path,{},String(reader)):undefined;
    if(key!==undefined&&!job)return reply.code(409).send({ok:false});
    const stop=new AbortController(),signal=job?.signal??stop.signal;
    reply.raw.once('close',()=>{
      if(!job)stop.abort();
      else if(!reply.raw.writableFinished)job.detach();
    });
    const gone=()=>signal.aborted||(!job&&reply.raw.destroyed);
    let reservation=job;
    await hosts.use(id,async host=>{
      if(gone())return;
      if(accounts.identify(req)!==id)return reply.code(401).send();
      const chat=path.endsWith('/private-chat');
      let release:(()=>void)|undefined;
      const admit=async()=>{
        if(model)release=await queue.acquire(chat,signal,chat?req.raw:undefined);
        if(signal.aborted){release?.();signal.throwIfAborted();}
      };
      if(!job)await admit();
      try{
        if(gone())return;
        if(accounts.identify(req)!==id)return reply.code(401).send();
        if(path==='/api/v1/business/page'&&req.headers['x-sp-account']===id)clock.watch(req.headers['x-sp-time-zone']);
        await host.device.run(keys,()=>new Promise<void>((resolve,reject)=>{
          reply.hijack();
          // The core consumes and bounds the request body before waiting for a model slot.
          job?.bind(req.raw,admit);
          if(job)Object.defineProperty(req.raw,Symbol.for('snow-phone.acceptedTask'),{
            value:()=>!signal.aborted&&accounts.identify(req)===id
          });
          const output=job?taskResponse(req.raw,reply.raw,signal,job.finish):reply.raw;
          if(job)output.once('close',()=>{
            if(!output.writableFinished)job.finish(502,'application/json',Buffer.from('{"error":"task_incomplete"}'));
          });
          // The response now owns completion, even if the browser disconnects.
          reservation=undefined;
          output.once('close',resolve);
          output.once('finish',resolve);
          allowed.add(req.raw);
          try{host.core.server.emit('request',req.raw,output)}catch(e){output.destroy();reject(e)}
        }));
      }finally{release?.()}
    }).finally(()=>reservation?.discard());
  });
  const pushSender=await createPushSender(root,origin,pushTransport?{transport:pushTransport,approveAddress:async()=>{}}:undefined);
  const accounts=registerAccounts(app,{tasks,memoryPulse:pulse,pushSender,file:join(root,'identity.sqlite3'),origin,deliver,
    dailyState:(owner,role,kind,day,scope)=>hosts.use(owner,({repo})=>repo.accountDailyState(role,kind,day,scope))
  });
  const archives=accountArchives(root,origin,app,accounts,(id,work)=>hosts.exclusive(id,async()=>{
    pulse.clear(id);await work();
  }));
  await archives.ready;
  app.addHook('onReady',async()=>{
    pulse.start(accounts.onlineOwners,async id=>{
      if(!/^[0-9a-f-]{36}$/.test(id)||
        !existsSync(join(root,id,'business','active.json')))return;
      return hosts.use(id,host=>!closing&&accounts.active(id)?host.scanMemory?.():undefined);
    },()=>app.log.warn('Memory schedule unavailable'));
  });
  const watchWake=await wakeWorker(app,root,queue,(owner,work)=>hosts.use(owner,work),accounts.active);
  accounts.notifications?.register(app,origin,(id,read)=>{
    if(!/^[0-9a-f-]{36}$/.test(id))throw Error('Invalid account');
    withNotificationSnapshot(join(root,id,'business'),read);
  });
  const senseHub=accounts.registerSense(foreground().transport,process.env.SP_AMAP_KEY);
  app.get('/account.js',async(_,reply)=>reply.type('application/javascript').send(accountScript));
  return app;
}
