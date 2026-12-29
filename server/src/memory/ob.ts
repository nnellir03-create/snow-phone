import type {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHash,randomUUID} from 'node:crypto';
import {appendFileSync,existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync,readdirSync} from 'node:fs';
import {cp} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sourceRow,VaultIndex} from './vault-index.ts';

type RpcResult={tools?:{name:string}[];content?:{text:string}[]};
export type AccountReview={role:string;space:string;digests:ReadonlyMap<string,string>;
  ownerVersion?:(id:string,current:string,hidden:boolean,archived:boolean,reviewed:boolean)=>
    {revision:string;writable:boolean;save:(digest:string|null)=>void}|undefined};
export type RuntimeConfig={
  accountRecall?:()=>AccountReview|undefined;
  approvedImport?:{role:string;space:string;ids:ReadonlySet<string>};root:string;python:string;server:string;domainAliases?:ReadonlyMap<string,typeof import('./jobs.ts').domains[number]>};
export type Bucket={id:string;title:string;content:string;domain:string[];tags:string[];importance:number;
  material?:{updated?:number;extracted?:boolean;space?:string;origin:'written'|'document'|'imported';id:string;version:number;paragraph?:number;start?:number;end?:number;chunkIndex?:number};
  anchor?:boolean;pinned?:boolean;archived:boolean;created:string;hidden:boolean};
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export const contentFingerprint=(text:string)=>hash(text.normalize().toLowerCase().replace(/\s+/g,' ').trim());
const tools=['hold','grow','breath','breath_search','trace','anchor','release','letter_write','letter_read','pulse'];
function folder(parent:string,name:string){
  const path=join(parent,name);
  mkdirSync(path,{recursive:true,mode:0o700});
  if(lstatSync(path).isSymbolicLink()||realpathSync(path)!==path)throw Error('Invalid memory directory');
  return path;
}

export class OBAdapter {
  private lease:DatabaseSync;
  private process?:ReturnType<typeof spawn>;
  private stopping?:Promise<void>;
  private neverStarted?:ReturnType<typeof spawn>;
  private closing?:Promise<void>;
  private sequence=0;
  private pending=new Map<number,{resolve:(v:RpcResult)=>void;reject:()=>void}>();
  private ready?:Promise<void>;
  private base:string;
  private vault:string;
  private env:NodeJS.ProcessEnv;
  private index?:VaultIndex;
  constructor(private config:RuntimeConfig,role:string,space:string,private indexedSources=false){
    if(!role||readFileSync(join(dirname(config.server),'VERSION'),'utf8').trim()!=='3.6.14')throw Error('Invalid OB configuration');
    mkdirSync(config.root,{recursive:true,mode:0o700});
    this.base=folder(realpathSync(config.root),hash(space+'\0'+role));
    const marker=join(this.base,'owner');
    const fingerprint=hash('snow-phone-memory-v1:'+JSON.stringify([space,role]));
    if(!existsSync(marker)){
      if(readdirSync(this.base).length)throw Error('Unrecognized memory directory');
      writeFileSync(marker,fingerprint,{flag:'wx',mode:0o600});
    }
    if(lstatSync(marker).isSymbolicLink()||![fingerprint,hash('nellie-memory-v1:'+JSON.stringify([space,role]))].includes(readFileSync(marker,'utf8')))throw Error('Invalid memory owner');
    this.vault=folder(this.base,'vault');
    const path=join(this.base,'config.yaml');
    const settings=JSON.stringify({transport:'stdio',buckets_dir:this.vault,embedding:{enabled:false},
      dehydration:{base_url:'http://127.0.0.1:1/v1',api_key:'',model:'disabled',timeout_seconds:1},
      github_sync:{},merge_threshold:101,log_level:'ERROR'});
    if(!existsSync(path))writeFileSync(path,settings,{flag:'wx',mode:0o600});
    if(lstatSync(path).isSymbolicLink()||readFileSync(path,'utf8')!==settings)throw Error('Memory configuration mismatch');
    this.env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,HOME:this.base,USERPROFILE:this.base,
      TEMP:this.base,TMP:this.base,LOCALAPPDATA:this.base,APPDATA:this.base,XDG_CACHE_HOME:this.base,
      OMBRE_CONFIG_PATH:path,OMBRE_BUCKETS_DIR:this.vault,OMBRE_TRANSPORT:'stdio',PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1'};
    const lock=join(this.base,'writer.sqlite3');
    if(existsSync(lock)&&(lstatSync(lock).isSymbolicLink()||lstatSync(lock).nlink!==1))throw Error('Invalid lease');
    this.lease=openDatabase('ob-lease',lock);
    try{this.lease.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE')}
    catch{this.lease.close();throw Error('Memory space busy')}
  }
  close(){
    this.dropIndex();
    return this.closing??=this.stop().then(()=>this.lease.close());
  }
  dropIndex(){this.index?.close();this.index=undefined}
  reviewSnapshot(check:()=>void){
    check();
    return this.readSnapshot(true);
  }
  async indexed(check:()=>void){
    check();
    const index=this.index??=new VaultIndex(this.config.python,this.base,this.vault,this.env);
    const rows=await index.refresh();
    check();
    return {rows,index};
  }
  private rpc(method:string,params:object){
    if(this.closing||this.stopping||!this.process)return Promise.reject(Error('OB unavailable'));
    const id=++this.sequence;
    return new Promise<RpcResult>((resolve,reject)=>{
      const timer=setTimeout(()=>this.stop(),20000);
      this.pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:()=>{clearTimeout(timer);reject(Error('OB unavailable'))}});
      this.process!.stdin!.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    });
  }
  private async start(){
    const child=spawn(this.config.python,['-B','-u',resolve(this.config.server)],{cwd:this.base,env:this.env,windowsHide:true});
    this.process=child;
    const fail=()=>{if(child===this.process)void this.stop()};
    child.on('error',()=>{
      if(child===this.process&&child.pid===undefined)this.neverStarted=child;
      fail();
    });
    child.once('exit',()=>this.exited(child));
    // Failed spawn has no PID and emits close without exit.
    child.once('close',()=>{if(this.neverStarted===child)this.exited(child)});
    child.stdin.on('error',fail);
    child.stderr.resume();
    createInterface({input:child.stdout}).on('line',line=>{
      if(child!==this.process||this.stopping)return;
      try{
        const response=JSON.parse(line);
        const request=this.pending.get(response.id);
        if(!request)return;
        this.pending.delete(response.id);
        if(response.error||response.result?.isError)request.reject();
        else request.resolve(response.result);
      }catch{fail()}
    });
    await this.rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Snow Phone',version:'1'}});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const list=await this.rpc('tools/list',{});
    if(!tools.every(name=>list.tools?.some((tool:{name:string})=>tool.name===name)))throw Error('Unsupported OB tools');
  }
  startup(){return this.ready;}
  async health(){
    if(this.closing)throw Error('OB closed');
    if(this.stopping)throw Error('OB stopping');
    if(!this.ready){
      const start=this.start();
      this.ready=start;
      void start.catch(()=>{if(this.ready===start)void this.stop()});
    }
    await this.ready;
    await this.rpc('ping',{});
  }
  private disconnect(){
    this.ready=undefined;
    for(const request of this.pending.values())request.reject();
    this.pending.clear();
  }
  private exited(child:ReturnType<typeof spawn>){
    if(this.process!==child)return;
    this.process=undefined;
    this.neverStarted=undefined;
    this.disconnect();
  }
  stop():Promise<void>{
    if(this.stopping)return this.stopping;
    const child=this.process;
    this.disconnect();
    if(!child)return Promise.resolve();
    // Register before signalling. A return value from kill is never proof of exit.
    let escalation:NodeJS.Timeout|undefined;
    const stopped=new Promise<void>(resolve=>{
      const finish=()=>{
        if(this.stopping!==stopped)return;
        clearTimeout(escalation);
        this.exited(child);
        this.stopping=undefined;
        resolve();
      };
      child.once('exit',finish);
      if(child.pid===undefined)child.once('close',()=>{if(this.process!==child)finish()});
    });
    this.stopping=stopped;
    if(process.platform==='linux'&&child.pid!==undefined){
      escalation=setTimeout(()=>{
        if(this.stopping!==stopped||this.process!==child||child.exitCode!==null||child.signalCode!==null)return;
        try{child.kill('SIGKILL')}catch{/* Only confirmed exit releases the writer. */}
      },2000);
    }
    try{child.kill()}catch{/* Retain the lease until exit is confirmed. */}
    return stopped;
  }
  async backup(){
    await this.stop();
    const target=join(folder(this.base,'backups'),randomUUID());
    await cp(this.vault,target,{recursive:true,errorOnExist:true,force:false,filter:path=>{
      if(lstatSync(path).isSymbolicLink())throw Error('Invalid memory backup source');
      return true;
    }});
  }
  private async call(name:string,args:object,beforeDispatch?:()=>void){
    await this.health();
    beforeDispatch?.();
    return this.invoke(name,args);
  }
  private async invoke(name:string,args:object){
    const result=await this.rpc('tools/call',{name,arguments:args});
    if(!Array.isArray(result.content))throw Error('Missing OB result');
    return result.content.map(part=>part.text).join('\n');
  }
  hold(content:string,title:string,domain:string,importance:number,tag:string,beforeDispatch?:()=>void){
    return this.call('hold',{content,title,domain,importance,tags:tag,valence:0.5,arousal:0.3,why_remembered:'Saved from this conversation.'},beforeDispatch);
  }
  async search(query:string,mode:'automatic'|'manual'|'owner'='manual',beforeDispatch?:()=>void,reviewedAccount=false,
      inspect?:(rows:Bucket[])=>void){
    const args={query,mode:mode==='owner'?'manual':mode,with_ids:true,max_results:30};
    let response:string,snapshot:Bucket[]|undefined;
    if(mode==='automatic'&&(reviewedAccount||inspect)){
      // Both operations are read-only. Keep the exclusive role queue until both
      // settle, even when one fails. Never reuse a snapshot across turns.
      await this.health();
      beforeDispatch?.();
      const [result,rows]=await Promise.allSettled([this.invoke('breath_search',args),this.readSnapshot(true)]);
      if(result.status==='rejected'||rows.status==='rejected')throw Error('OB unavailable');
      response=result.value;
      snapshot=rows.value;
    }else response=await this.call('breath_search',args,beforeDispatch);
    const trailer=response.split('=== ombre:result-ids ===').at(-1)?.match(/\x60{3}json\s*(\{[^\n]+\})/);
    if(!trailer&&(!inspect||mode==='owner'))return [];
    const ids:string[]=trailer?JSON.parse(trailer[1]).bucket_ids:[];
    if(mode==='owner'&&!ids.length)return [];
    const all=snapshot??await this.list(beforeDispatch,mode==='owner');
    const rows=all.filter(row=>!row.archived&&!row.hidden);
    // Only the owner's catalog matches labels on hidden and archived records.
    inspect?.(mode==='owner'?all:rows);
    const hits=ids.map(id=>rows.find(row=>row.id===id)).filter((row):row is Bucket=>!!row);
    return mode==='automatic'?[...rows.filter(row=>row.pinned),...hits.filter(row=>!row.pinned)]:hits;
  }
  update(bucket_id:string,fields:{content?:string;title?:string;importance?:number;domain?:string;dont_surface?:number;pinned?:number;tags?:string},beforeDispatch?:()=>void){
    return this.call('trace',{bucket_id,...fields},beforeDispatch);
  }
  archive(bucket_id:string){return this.call('trace',{bucket_id,delete:true})}
  restore(bucket_id:string,beforeDispatch?:()=>void){return this.call('trace',{bucket_id,restore:true},beforeDispatch)}
  anchor(bucket_id:string,value:boolean,beforeDispatch?:()=>void){
    return this.call(value?'anchor':'release',{bucket_id},beforeDispatch);
  }
  letterWrite(content:string,title:string){return this.call('letter_write',{author:'user',content,title})}
  letterRead(query:string){return this.call('letter_read',{query})}
  // Native dashboard operations use the same per-role working directory and writer lease.
  // Keep letter bodies and search terms off the command line and out of diagnostics.
  async native(input:object):Promise<unknown>{
    if(this.closing||this.stopping)throw Error('OB unavailable');
    const script=fileURLToPath(new URL('../../src/memory/native.py',import.meta.url));
    return new Promise((resolveResult,reject)=>{
      const child=spawn(this.config.python,['-B',script,resolve(this.config.server)],{
        cwd:this.base,env:this.env,windowsHide:true,timeout:20000,killSignal:'SIGKILL'
      });
      let data='',overflow=false;
      child.stdout.setEncoding('utf8').on('data',part=>{
        if(overflow)return;
        data+=part;
        if(data.length>8*1024*1024){overflow=true;child.kill('SIGKILL')}
      });
      child.stderr.resume();
      child.stdin.on('error',()=>{/* A closed pipe is handled on process close. */});
      child.on('error',()=>{/* Wait for close before releasing the queue. */});
      child.once('close',code=>{
        if(!overflow&&code===0){
          try{return resolveResult(JSON.parse(data))}catch{/* Reject invalid or incomplete output. */}
        }
        reject(new Error(code===2?'OB operation rejected':'OB unavailable'));
      });
      child.stdin.end(JSON.stringify(input));
    });
  }
  async get(id:string){return (await this.list()).find(item=>item.id===id)}
  async list(beforeDispatch?:()=>void,fast=false):Promise<Bucket[]>{
    await this.health();
    beforeDispatch?.();
    return this.readSnapshot(fast);
  }
  private readSnapshot(fast:boolean):Promise<Bucket[]>{
    const script=fileURLToPath(new URL('../../src/memory/list.py',import.meta.url));
    return new Promise((resolve,reject)=>{
      const args=fast?['-B',script,'--fast']:['-B',script];
      if(this.indexedSources)args.push('--sources');
      const child=spawn(this.config.python,args,{cwd:this.base,env:this.env,windowsHide:true,timeout:15000});
      let data='';
      child.stdout.setEncoding('utf8').on('data',part=>data+=part);
      child.stderr.resume();
      child.on('error',reject);
      child.on('close',code=>{
        try{
          if(code)throw Error();
          const rows=JSON.parse(data);
          resolve(this.indexedSources?rows.map(([path,digest,row]:[string,string,Bucket])=>
            sourceRow(this.vault,path,digest,row)):rows);
        }
        catch{reject(Error('Invalid memory snapshot'))}
      });
    });
  }
}

export class CharacterMemoryManager {
  private runtimes=new Map<string,OBAdapter>();
  private queues=new Map<string,Promise<unknown>>();
  private closing?:Promise<void>;
  private shutdownRequested=false;
  private retiring=new Map<string,Promise<void>>();
  private idle=new Map<string,NodeJS.Timeout>();
  private recent=new Set<string>();
  constructor(private config:RuntimeConfig,private active:(role:string)=>boolean,private space:(role:string)=>string,
    readonly indexed=false){}
  // Join a cold process start without waiting on unrelated writes in a warm role queue.
  startup(role:string){
    if(this.indexed)return this.run(role,randomUUID(),async ob=>{await ob.indexed(()=>{})});
    return this.runtimes.get(role)?.startup()??this.run(role,randomUUID(),adapter=>adapter.health());
  }
  run<T>(role:string,job:string,action:(adapter:OBAdapter)=>Promise<T>):Promise<T>{
    if(this.closing||this.shutdownRequested)return Promise.reject(Error('Memory manager closed'));
    const task=(this.queues.get(role)??Promise.resolve()).catch(()=>{}).then(async()=>{
      if(this.retiring.has(role))await this.retiring.get(role);
      if(!this.active(role))throw Error('Inactive character');
      clearTimeout(this.idle.get(role));
      let adapter=this.runtimes.get(role);
      if(!adapter){
        adapter=new OBAdapter(this.config,role,this.space(role),this.indexed);
        this.runtimes.set(role,adapter);
      }
      appendFileSync(join(this.config.root,hash(this.space(role)+'\0'+role),'runtime.log'),JSON.stringify({time:Date.now(),role:hash(role),job:hash(job)})+'\n');
      return action(adapter);
    });
    this.queues.set(role,task);
    return task.finally(()=>{
      if(this.queues.get(role)!==task)return;
      this.queues.delete(role);
      if(this.closing)return;
      if(this.indexed){
        this.recent.delete(role);this.recent.add(role);
        if(this.recent.size>2){
          const oldest=this.recent.values().next().value!;
          this.recent.delete(oldest);
          if(!this.queues.has(oldest))this.runtimes.get(oldest)?.dropIndex();
        }
      }
      const retire=()=>{
        this.idle.delete(role);
        this.recent.delete(role);
        const adapter=this.runtimes.get(role);
        if(!adapter)return;
        this.runtimes.delete(role);
        this.retiring.set(role,adapter.close().finally(()=>this.retiring.delete(role)));
      };
      this.idle.set(role,setTimeout(()=>{
        if(!this.indexed)return retire();
        // Release the large tool runtime after five minutes. Keep the light
        // reader through ordinary chat gaps, never beyond account shutdown.
        const adapter=this.runtimes.get(role);
        if(!this.recent.has(role))return retire();
        void adapter?.stop();
        this.idle.set(role,setTimeout(retire,3300000).unref());
      },300000).unref());
    });
  }
  shutdown(){
    this.shutdownRequested=true;
    return this.close();
  }
  close(){
    return this.closing??=this.drain().finally(()=>{this.closing=undefined});
  }
  private async drain(){
    for(const timer of this.idle.values())clearTimeout(timer);
    this.idle.clear();
    await Promise.allSettled(this.queues.values());
    await Promise.all([...this.retiring.values(),...Array.from(this.runtimes.values(),adapter=>adapter.close())]);
    this.runtimes.clear();
  }
}
