import {existingDatabase} from './database-path.ts';
import {createHash,randomUUID} from 'node:crypto';
import {constants,createReadStream} from 'node:fs';
import {copyFile,mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {openDatabase} from '../timed-sqlite.ts';
import {MediaFiles,type MediaObject} from './media-files.ts';
import type {ProfileRepository} from './profile-repository.ts';

type Manifest={format:1;generation:string;databaseSha256:string;version:number;files:MediaObject[]};
const databaseName='snow-phone-business.sqlite3';
async function digest(path:string){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  return hash.digest('hex');
}
function inspect(path:string){
  const db=openDatabase('business',path,{readOnly:true});
  try{
    if(db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)
      throw Error('Business backup SQLite integrity check failed');
    return {version:Number(db.prepare('PRAGMA user_version').get()?.user_version),
      files:db.prepare('SELECT * FROM media_objects ORDER BY id').all() as MediaObject[]};
  }finally{db.close();}
}

async function transfer(source:MediaFiles,target:MediaFiles,items:MediaObject[]){
  const copied=new Set<string>();
  for(const item of items){
    const origin=await source.verify(item);
    if(!copied.has(item.sha256)){
      await copyFile(origin,await target.path(item.sha256),constants.COPYFILE_EXCL);
      copied.add(item.sha256);
    }
    await target.verify(item);
  }
}
async function publishManifest(directory:string,manifest:Manifest){
  const partial=join(directory,'manifest.pending');
  await writeFile(partial,JSON.stringify(manifest),{flag:'wx',mode:0o600});
  await rename(partial,join(directory,'manifest.json'));
}

export async function backupLibrary(repo:ProfileRepository,directory:string){
  if(!repo.library)throw Error('Media storage is not enabled');
  const target=resolve(directory);
  await mkdir(target,{mode:0o700});
  const database=join(target,databaseName);
  repo.backupTo(database);
  const state=inspect(database);
  const files=new MediaFiles(join(target,'media'));
  await transfer(repo.library.files,files,state.files);
  const manifest:Manifest={format:1,generation:randomUUID(),databaseSha256:await digest(database),...state};
  await publishManifest(target,manifest);
  return manifest;
}
export async function verifyLibraryBackup(directory:string){
  const target=resolve(directory);
  const manifest=JSON.parse(await readFile(join(target,'manifest.json'),'utf8')) as Manifest;
  const database=existingDatabase(target);
  if(manifest.format!==1||typeof manifest.generation!=='string'||manifest.databaseSha256!==await digest(database))
    throw Error('Business backup generation or digest mismatch');
  const state=inspect(database);
  if(manifest.version!==state.version||JSON.stringify(manifest.files)!==JSON.stringify(state.files))
    throw Error('Business backup inventory mismatch');
  const files=new MediaFiles(join(target,'media'));
  for(const item of state.files)await files.verify(item);
  return manifest;
}
export async function restoreLibraryBackup(source:string,directory:string){
  const manifest=await verifyLibraryBackup(source);
  const target=resolve(directory);
  await mkdir(target,{mode:0o700});
  await copyFile(existingDatabase(source),join(target,databaseName),constants.COPYFILE_EXCL);
  if(await digest(join(target,databaseName))!==manifest.databaseSha256)throw Error('Copied database digest mismatch');
  await transfer(new MediaFiles(join(resolve(source),'media')),new MediaFiles(join(target,'media')),manifest.files);
  await publishManifest(target,manifest);
  return verifyLibraryBackup(target);
}
