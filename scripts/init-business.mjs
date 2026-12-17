import {mkdirSync,readFileSync} from 'node:fs';
import {cp,lstat,readFile,mkdtemp,readdir,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve,sep} from 'node:path';
import snapshot from '../storage/snapshot.js';
import {ProfileRepository} from '../server/dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../server/dist/business/migration-audit.js';
import {recoverGeneration} from '../server/dist/business/recovery.js';
import {backupLibrary} from '../server/dist/business/library-backup.js';
import {openAuthority,publishCandidate} from '../server/dist/business/authority.js';

// Only content-addressed media may share an inode. Check before copying:
// a copy would hide hard links from the SQLite open checks.
async function checkFiles(root,parts=[]){
  const dir=join(root,...parts);
  for(const name of await readdir(dir)){
    const entry=await lstat(join(dir,name));
    if(entry.isSymbolicLink())throw Error('Linked entry in business directory');
    if(entry.isDirectory()){
      await checkFiles(root,[...parts,name]);
      continue;
    }
    if(!entry.isFile())throw Error('Unexpected business file type');
    const object=parts.at(-1)==='objects'&&['media','recovery-media'].includes(parts.at(-2))
      &&/^[a-f0-9]{64}$/.test(name);
    if(!object&&entry.nlink!==1)throw Error('Shared business file');
  }
}

async function verifyExisting(root){
  await checkFiles(root);
  // Scope the copy before E3 validates the full pointer and publication receipt.
  const {generation}=JSON.parse(await readFile(join(root,'active.json'),'utf8'));
  if(typeof generation!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(generation))
    throw Error('Invalid generation identifier');
  const temp=await realpath(tmpdir());
  if(temp===root||temp.startsWith(root+sep))throw Error('Temporary directory must be outside the business root');
  const scratch=await mkdtemp(join(temp,'snow-rehearsal-'));
  try{
    // Opening history can change journal mode and media verification can create
    // directories. Run both against a private copy, never the original files.
    for(const name of ['active.json',generation+'.published',generation])
      await cp(join(root,name),join(scratch,name),{recursive:true,force:false,errorOnExist:true});
    const a=await openAuthority(scratch);
    let tip;
    try{tip=a.repo.watermark();}finally{a.repo.close();}
    const dir=join(scratch,a.generation);
    await recoverGeneration(join(dir,'baseline'),join(scratch,'replayed'),
      join(dir,'history.sqlite3'),join(dir,'recovery-media'),tip);
    return {status:'existing',generation:a.generation};
  }finally{await rm(scratch,{recursive:true,force:true});}
}

// Offline only. The operator provides an existing, private business directory.
export async function initialize(path,checkpoint){
  if(!path||!isAbsolute(path))throw Error('Supply an absolute business directory');
  const root=resolve(path);
  if(!(await lstat(root)).isDirectory()||await realpath(root)!==root)
    throw Error('Use a real directory without links');
  const names=await readdir(root);
  if(names.includes('switch.pending'))throw Error('Incomplete E3 switch. Preserve the directory for recovery.');
  if(names.length){
    if(!names.includes('active.json'))throw Error('Unknown nonempty directory. Refusing initialization.');
    return verifyExisting(root);
  }

  const scratch=await mkdtemp(join(tmpdir(),'snow-empty-'));
  try{
    const input=await snapshot.capture({readRaw:()=>'{}',books:async()=>[]},'empty');
    const backup=join(scratch,'backup');
    const seed=new ProfileRepository(join(scratch,'seed.sqlite3'),join(scratch,'media'));
    try{
      await importCandidate(seed,input,()=>{});
      await backupLibrary(seed,backup);
    }finally{seed.close();}
    const audit=await auditCandidate(backup,input,scratch);
    if((await readdir(root)).length)throw Error('Business directory changed during initialization');
    const info=await publishCandidate(root,backup,audit,step=>{
      if(step==='restored'){
        const {next}=JSON.parse(readFileSync(join(root,'switch.pending'),'utf8'));
        if(!/^[0-9a-f-]{36}$/.test(next.generation))throw Error('Invalid staged generation');
        for(const name of ['media','recovery-media'])
          mkdirSync(join(root,next.generation,name),{mode:0o700});
      }
      checkpoint?.(step);
    });
    return {status:'created',generation:info.generation};
  }finally{await rm(scratch,{recursive:true,force:true});}
}

if(import.meta.main){
  try{
    if(process.argv.length!==3)throw Error('Expected one absolute business directory');
    console.log(JSON.stringify(await initialize(process.argv[2])));
  }catch(error){
    console.error('Business initialization refused:',error.message);
    process.exitCode=1;
  }
}
