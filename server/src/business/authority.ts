import {existingDatabase} from './database-path.ts';
import {recoverGeneration} from './recovery.ts';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {mkdir,open,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import type {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {z} from 'zod';
import {ProfileRepository} from './profile-repository.ts';
import {backupLibrary,restoreLibraryBackup,verifyLibraryBackup} from './library-backup.ts';
import type {MediaObject} from './media-files.ts';
import {fail} from '../contracts.ts';

const pointer=z.strictObject({generation:z.uuid(),backup:z.uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/)});
type Pointer=z.infer<typeof pointer>;
const active='active.json',pending='switch.pending';
const database='snow-phone-business.sqlite3';
function read(root:string){
  if(existsSync(join(root,pending)))throw Error('Incomplete authority switch');
  return pointer.parse(JSON.parse(readFileSync(join(root,active),'utf8')));
}
// A scheduled read must not start a model host or keep an idle account core alive.
export function withNotificationSnapshot(root:string,readSnapshot:(db:DatabaseSync,head:{generation:string;sequence:number})=>void){
  const {generation}=read(root);
  const dir=join(root,generation),history=join(dir,'history.sqlite3');
  if(!existsSync(history))throw Error('Missing account history');
  const db=openDatabase('business',existingDatabase(dir),{readOnly:true});
  try{
    db.prepare('ATTACH DATABASE ? AS history').run(history);
    db.exec('PRAGMA query_only=ON; BEGIN');
    const current=db.prepare('SELECT generation,sequence FROM main.recovery_head WHERE singleton=1 AND EXISTS ('+
      'SELECT 1 FROM history.recovery_head h WHERE h.generation=main.recovery_head.generation AND '+
      'h.sequence=main.recovery_head.sequence AND h.digest=main.recovery_head.digest)').get();
    if(current?.generation!==generation)throw Error('Account history changed');
    readSnapshot(db,{generation,sequence:Number(current.sequence)});
  }finally{db.close();}
}

async function durable(path:string,value:unknown){
  const handle=await open(path,'wx',0o600);
  try{await handle.writeFile(JSON.stringify(value));await handle.sync();}finally{await handle.close();}
}
async function inspect(root:string,info:Pointer,initialize=false){
  const directory=join(root,info.generation);
  const filename=existingDatabase(directory);
  const history=join(directory,'history.sqlite3');
  const db=openDatabase('business',filename,{readOnly:true});
  try{
    if(db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length||
      db.prepare('PRAGMA user_version').get()?.user_version!==7)throw Error('Invalid generation database');
    const row=db.prepare('SELECT * FROM imports').get();
    if(!row||row.digest!==info.digest||Object.values(row).includes(null))throw Error('Incomplete generation');
  }finally{db.close();}
  if(!initialize&&!existsSync(history))throw Error('Recovery log missing');
  const repo=new ProfileRepository(filename,join(directory,'media'),{generation:info.generation,path:history,initialize});
  try{
    repo.library!.files.mirrorTo(join(directory,"recovery-media"));
    const check=openDatabase('business',filename,{readOnly:true});
    try{
      for(const item of check.prepare('SELECT * FROM media_objects').all())await repo.library!.files.verify(item as MediaObject);
      for(const ref of check.prepare("SELECT id FROM media_references WHERE state='published'").all())repo.library!.verifyPublishedReference(String(ref.id));
    }finally{check.close();}
    return repo;
  }catch(error){repo.close();throw error;}
}

// Only the offline host invokes this after stopping the old listener and freezing both sources.
export async function publishCandidate(root:string,backup:string,audit:{generation:string;databaseSha256:string;sourceDigest:unknown;blockers:string[]},
  checkpoint?:(step:'pending'|'restored'|'baseline'|'ready'|'active'|'published')=>void){
  const manifest=await verifyLibraryBackup(backup);
  if(audit.databaseSha256!==manifest.databaseSha256||audit.blockers.length||audit.generation!==manifest.generation)throw Error('Candidate not cleared');
  await mkdir(root,{recursive:true,mode:0o700});
  const info=pointer.parse({generation:randomUUID(),backup:manifest.generation,digest:audit.sourceDigest});
  if(existsSync(join(root,active)))throw Error('Existing authority requires frozen recovery');
  const previous=null;
  await durable(join(root,pending),{previous,next:info});
  checkpoint?.('pending');
  const restored=await restoreLibraryBackup(backup,join(root,info.generation));
  checkpoint?.('restored');
  if(restored.databaseSha256!==manifest.databaseSha256||restored.generation!==info.backup)throw Error('Candidate changed');
  const candidate=await inspect(root,info,true);
  try{
    const baseline=join(root,info.generation,'baseline');
    await backupLibrary(candidate,baseline);
    await verifyLibraryBackup(baseline);
    checkpoint?.('baseline');
  }finally{candidate.close();}
  const path=join(root,info.generation+'.ready');
  await durable(path,info);
  checkpoint?.('ready');
  await rename(path,join(root,active));
  checkpoint?.('active');
  await durable(join(root,info.generation+'.published'),{previous,next:info});
  checkpoint?.('published');
  await unlink(join(root,pending));
  return info;
}

// Rebase only an independently recovered copy. The original history and its receipts remain intact.
export async function publishRecovery(root:string,backup:string,history:string,media:string,expected:Parameters<typeof recoverGeneration>[4]){
  await mkdir(root,{mode:0o700});
  const stage=join(root,'replayed');
  await recoverGeneration(backup,stage,history,media,expected);
  await durable(join(root,'parent-watermark.json'),expected);
  const db=openDatabase('business',join(stage,database));
  let sourceDigest;
  try{
    sourceDigest=db.prepare('SELECT digest FROM imports').get()?.digest;
    db.exec('DROP TABLE recovery_head');
  }finally{db.close();}
  const candidate=new ProfileRepository(join(stage,database),join(stage,'media'));
  const target=join(root,'verified');
  try{
    const manifest=await backupLibrary(candidate,target);
    return await publishCandidate(root,target,{...manifest,sourceDigest,blockers:[]});
  }finally{candidate.close();}
}

export async function openAuthority(root:string){
  const info=read(root);
  const published=pointer.parse(JSON.parse(readFileSync(join(root,info.generation+'.published'),'utf8')).next);
  if(JSON.stringify(info)!==JSON.stringify(published))throw Error('Publication mismatch');
  const repo=await inspect(root,info);
  const guard=()=>{
    try{
      if(JSON.stringify(read(root))===JSON.stringify(info))return;
    }catch{/* An unreadable or pending pointer closes access. */}
    return fail(503,'business_generation_inactive');
  };
  try{guard();repo.guardWrites(guard);}catch(error){repo.close();throw error;}
  return {repo,guard,generation:info.generation};
}
