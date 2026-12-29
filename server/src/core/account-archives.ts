import {createReadStream,createWriteStream,existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {lstat,mkdir,mkdtemp,readdir,realpath,rm,copyFile,stat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import type {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {pipeline} from 'node:stream/promises';
import type {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {openAuthority,publishCandidate,withNotificationSnapshot} from '../business/authority.ts';
import {ProfileRepository} from '../business/profile-repository.ts';
import {backupLibrary} from '../business/library-backup.ts';
import {hash} from '../memory/ob.ts';
import {archiveKey,archiveLimit,seal,unseal,validPath} from './archive-format.ts';
import {clearInteractions} from './clear-interactions.ts';
import {wakeFile} from './wake-worker.ts';

const request=z.union([
  z.strictObject({action:z.enum(['export','import','reset'])}),
  z.strictObject({action:z.literal('clear'),role:z.string().min(1).max(128)})
]);
type Action=z.infer<typeof request>;
const models='models.sqlite3';
const business='business.db';
const present=(db:DatabaseSync,name:string)=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);

function vaultRegistry(db:DatabaseSync){
  const registry=new Map<string,{role:string;owners:string[]}>();
  if(present(db,'memory_runtime_registry')){
    for(const row of db.prepare('SELECT space,role_id FROM memory_runtime_registry').all()){
      const role=String(row.role_id),id=hash(row.space+'\0'+role);
      if(registry.has(id))throw Error('Ambiguous vault');
      const owners=['snow-phone','nellie'].map(prefix=>hash(prefix+'-memory-v1:'+JSON.stringify([row.space,role])));
      registry.set(id,{role,owners});
    }
  }
  return registry;
}

// Inventory the actual tree before omitting a cleared role. Never silently drop
// an unknown file or expand the authenticated archive format to include it.
async function vaultFiles(folder:string,registry:ReturnType<typeof vaultRegistry>,files:Map<string,string>,clear?:string){
  const root=join(folder,'memory');
  if(!(await readdir(folder)).includes('memory'))return;
  async function directory(path:string){
    if(!(await lstat(path)).isDirectory()||await realpath(path)!==path)throw Error('Invalid vault directory');
    return readdir(path);
  }
  let bytes=0;
  async function walk(name:string,include:boolean){
    const path=join(folder,name),info=await lstat(path);
    if(!validPath(name))throw Error('Invalid vault path');
    if(info.isDirectory()){
      for(const entry of await directory(path))await walk(name+'/'+entry,include);
    }else{
      if(!info.isFile()||info.nlink!==1||await realpath(path)!==path)throw Error('Invalid vault entry');
      bytes+=info.size;
      if(bytes>archiveLimit)throw Error('Vault too large');
      if(include)files.set(name,path);
    }
  }
  for(const id of await directory(root)){
    const record=registry.get(id);
    if(!record)throw Error('Unregistered vault');
    const base='memory/'+id,entries=await directory(join(folder,base));
    if(!entries.includes('owner')||entries.some(e=>e!=='owner'&&e!=='vault'))throw Error('Unsupported vault layout');
    const marker=join(folder,base,'owner'),info=await lstat(marker);
    if(!info.isFile()||info.size!==64)throw Error('Invalid vault owner');
    await walk(base+'/owner',record.role!==clear);
    if(!record.owners.includes(readFileSync(marker,'utf8')))throw Error('Vault owner mismatch');
    if(entries.includes('vault')){
      for(const entry of await directory(join(folder,base,'vault')))await walk(base+'/vault/'+entry,record.role!==clear);
    }
  }
}

async function snapshot(folder:string,stage:string,role?:string){
  const files=new Map<string,string>(),requests=new Set<string>();
  const authority=await openAuthority(join(folder,'business'));
  try{
    authority.repo.backupTo(join(stage,business));
    const source=openDatabase('models',join(folder,models),{readOnly:true});
    try{source.prepare('VACUUM INTO ?').run(join(stage,models));}finally{source.close();}
    const config=openDatabase('models',join(stage,models));
    try{
      if(role){
        if(present(config,'model_requests')){
          for(const row of config.prepare("SELECT id,task FROM model_requests WHERE json_extract(summary,'$.role')=?").all(role)){
            requests.add(String(row.id));requests.add(String(row.task));
          }
          config.prepare("DELETE FROM model_requests WHERE json_extract(summary,'$.role')=?").run(role);
        }
      }else{
        config.exec(`DELETE FROM user_locations;
          UPDATE language_model_configs SET api_key='device-only';
          UPDATE voice_configs SET key='device-only';UPDATE image_configs SET key='device-only';`);
      }
      config.exec('VACUUM');
    }finally{config.close();}
    const db=openDatabase('business',join(stage,business));
    try{
      db.exec('DROP TABLE recovery_head; DELETE FROM operations');
      await vaultFiles(folder,vaultRegistry(db),files,role);
      if(role)clearInteractions(db,role,requests);
      else{
        for(const table of ['role_app_grants','role_app_defaults','role_game_matches','role_plugin_grants'])
          if(present(db,table))db.exec('DELETE FROM '+table);
        if(present(db,'account_plugins'))db.exec('UPDATE account_plugins SET enabled=0');
      }
      db.exec('VACUUM');
      files.set(business,join(stage,business));files.set(models,join(stage,models));
      for(const row of db.prepare('SELECT DISTINCT sha256 FROM media_objects').all()){
        const digest=String(row.sha256);
        files.set('media/objects/'+digest,await authority.repo.library!.files.path(digest));
      }
    }finally{db.close();}
    return files;
  }finally{authority.repo.close();}
}

async function prepare(stage:string,next:string){
  const database=join(stage,business);
  for(const file of [database,join(stage,models)]){
    const db=openDatabase(file===database?'business':'models',file,{readOnly:true});
    try{
      if(db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
        throw Error('Archive integrity failure');
    }finally{db.close();}
  }
  const repo=new ProfileRepository(database,join(stage,'media'));
  const backup=join(stage,'backup');
  try{
    const manifest=await backupLibrary(repo,backup);
    const db=openDatabase('business',database,{readOnly:true});
    try{
      const sourceDigest=db.prepare('SELECT digest FROM imports').get()?.digest;
      const files=new Map<string,string>();
      await vaultFiles(stage,vaultRegistry(db),files);
      for(const [name,path] of files){
        const target=join(next,name);
        await mkdir(dirname(target),{recursive:true,mode:0o700});
        await copyFile(path,target);
      }
      await publishCandidate(join(next,'business'),backup,{...manifest,sourceDigest,blockers:[]});
    }finally{db.close();}
  }finally{repo.close();}
  await copyFile(join(stage,models),join(next,models));
  const verify=await openAuthority(join(next,'business'));
  verify.repo.close();
}

type Identity={
  identify:(req:FastifyRequest)=>string|undefined;
  replaced:(owner:string)=>string|undefined;
  replace:(owner:string,stamp:string,role?:string)=>void;
};
type Exclusive=(owner:string,work:()=>Promise<void>)=>Promise<boolean>;
type Ticket=Action&{owner:string;expires:number;generation:string};
export function accountArchives(root:string,origin:string,app:FastifyInstance,identity:Identity,exclusive:Exclusive){
  const tickets=new Map<string,Ticket>();
  const key=archiveKey(root);
  const previous=(id:string)=>join(root,id+'.previous');
  // A crash between the two directory renames and identity commit must roll back on next open.
  function recover(id:string){
    const old=previous(id),folder=join(root,id);
    if(!existsSync(old))return;
    const marker=join(folder,'replacement');
    if(existsSync(marker)&&readFileSync(marker,'utf8')===identity.replaced(id)){
      rmSync(old,{recursive:true,force:true});
    }else{
      if(!existsSync(join(old,'business','active.json')))throw Error('Incomplete account recovery');
      if(existsSync(folder))renameSync(folder,join(root,id+'.interrupted-'+randomUUID()));
      renameSync(old,folder);
    }
  }
  function ticket(owner:string,generation:string,body:unknown){
    const action=request.parse(body);
    for(const [token,t] of tickets)if(t.expires<Date.now()||t.owner===owner)tickets.delete(token);
    const token=randomUUID();
    tickets.set(token,{owner,generation,...action,expires:Date.now()+60000});
    return {token};
  }
  app.register(async scope=>{
    scope.addContentTypeParser('application/octet-stream',(_req,stream,done)=>done(null,stream));
    scope.post('/api/accounts/data/transfer',{bodyLimit:archiveLimit},async(req,reply)=>{
      const owner=identity.identify(req),token=String(req.headers['x-sp-transfer']??'');
      const t=tickets.get(token);
      if(!owner||!t||t.owner!==owner||t.expires<Date.now()||req.headers['x-sp-account']!==owner||
        req.headers.origin!==origin||req.headers.host!==new URL(origin).host||req.headers['sec-fetch-site']==='cross-site'||
        req.headers['content-type']!=='application/octet-stream')return reply.code(403).send({ok:false});
      tickets.delete(token);
      const folder=join(root,owner),work=await mkdtemp(join(root,'.transfer-'));
      const next=join(work,'next'),file=join(work,'save.snow');
      const cleanup=()=>rm(work,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
      let streaming=false;
      try{
        if(t.action==='import'){
          let size=0;
          await pipeline(req.body as Readable,async function*(chunks){
            for await(const chunk of chunks){
              size+=chunk.length;
              if(size>archiveLimit)throw Error('Archive too large');
              yield chunk;
            }
          },createWriteStream(file,{flags:'wx',mode:0o600}));
          await unseal(await key,file,work);
          await prepare(work,next);
        }
        const ok=await exclusive(owner,async()=>{
          recover(owner);
          const pointer=JSON.parse(readFileSync(join(folder,'business','active.json'),'utf8'));
          if(pointer.generation!==t.generation||identity.identify(req)!==owner)throw Error('Account changed');
          if(t.action!=='export'){
            const allowed=new Set(['business','memory',models,models+'-wal',models+'-shm','replacement',wakeFile]);
            if((await readdir(folder)).some(name=>!allowed.has(name)))throw Error('Unexpected account files');
          }
          if(t.action==='import'&&(await readdir(folder)).includes('memory')){
            const registry:ReturnType<typeof vaultRegistry>=new Map();
            withNotificationSnapshot(join(folder,'business'),db=>{
              for(const [id,record] of vaultRegistry(db))registry.set(id,record);
            });
            await vaultFiles(folder,registry,new Map());
          }
          if(t.action==='export'||t.action==='clear'){
            const files=await snapshot(folder,work,t.action==='clear'?t.role:undefined);
            if(t.action==='export'){
              await seal(await key,files,file);
              return;
            }
            for(const [name,path] of files){
              const dest=join(work,name);
              if(dest===path)continue;
              await mkdir(dirname(dest),{recursive:true,mode:0o700});
              await copyFile(path,dest);
            }
            await prepare(work,next);
            // A same-account role clear keeps other roles' private schedules and
            // the independent budget. Neither credentials nor grants are exported.
            if(t.action==='clear'&&existsSync(join(folder,wakeFile))){
              await copyFile(join(folder,wakeFile),join(next,wakeFile));
              const wake=openDatabase('accounts',join(next,wakeFile));
              try{
                wake.prepare('DELETE FROM wake_roles WHERE role=?').run(t.role);
                if(present(wake,'wake_turns'))wake.prepare('DELETE FROM wake_turns WHERE role=?').run(t.role);
                wake.exec('VACUUM');
              }finally{wake.close();}
            }
          }else if(t.action==='reset'){
            const dir=join(next,'business');
            mkdirSync(dir,{recursive:true,mode:0o700});
            const {initialize}=await import(new URL('../../../scripts/init-business.mjs',import.meta.url).href);
            await initialize(dir);
          }
          if(identity.identify(req)!==owner||reply.raw.destroyed)throw Error('Account changed');
          const stamp=randomUUID();
          writeFileSync(join(next,'replacement'),stamp,{flag:'wx',mode:0o600});
          renameSync(folder,previous(owner));
          try{
            renameSync(next,folder);
            identity.replace(owner,stamp,t.action==='clear'?t.role:undefined);
          }catch(error){recover(owner);throw error;}
          await rm(previous(owner),{recursive:true,force:true,maxRetries:3}).catch(()=>{});
        });
        if(!ok)return reply.code(409).send({ok:false});
        if(t.action!=='export')return {ok:true};
        if(identity.identify(req)!==owner)return reply.code(403).send({ok:false});
        reply.header('Content-Length',(await stat(file)).size);
        const stream=createReadStream(file);
        stream.once('close',()=>void cleanup());
        streaming=true;
        return reply.type('application/octet-stream').send(stream);
      }catch{return reply.code(400).send({ok:false});}
      finally{if(!streaming)await cleanup();}
    });
  });
  return {ticket,recover,ready:key.then(()=>undefined)};
}
