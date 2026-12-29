import {randomUUID} from 'node:crypto';
import {lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {z} from 'zod';
import type {MemoryWriter} from './jobs.ts';
import {hash} from './ob.ts';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const record=z.strictObject({id:z.string().regex(/^[a-f0-9]{12}$/),digest});
const receipt=z.strictObject({
  version:z.literal(1),account:z.uuid(),generation:z.uuid(),role:z.string().min(1).max(256),space:z.uuid(),
  records:z.array(record).min(1).max(10000)
});
// A null digest keeps a local draft private even if it matches an older grant.
const revisions=receipt.extend({records:z.array(record.extend({base:digest,digest:digest.nullable()})).max(10000)});

// Compare the source of consent as well as the content. A host digest alone
// must never match an owner's draft or replace a missing owner receipt.
export const ownerDigest=(value:string)=>'owner:'+value;

function readReceipt(directory:string,path:string){
  const info=lstatSync(path,{throwIfNoEntry:false});
  if(!info)return;
  if(!info.isFile()||info.nlink!==1||info.size>2*1024*1024||realpathSync(path)!==path||
    process.platform!=='win32'&&((info.mode|lstatSync(directory).mode)&0o022)!==0)throw Error('Invalid recall receipt');
  return readFileSync(path);
}

// An owner may replace a single reviewed version, never add to the host's scope.
// Keep the approvals outside account exports and never touch the host manifest.
function reviewedVersions(root:string,grant:z.infer<typeof receipt>,original:Map<string,string>,ownerBytes?:Buffer){
  const {account,generation,role,space}=grant;
  const directory=join(root,'owner-recall'),path=join(directory,account+'.json');
  const digests=new Map(original);
  const current=new Map<string,z.infer<typeof revisions>['records'][number]>();
  let writable=true;
  try{
    if(ownerBytes){
      const saved=revisions.parse(JSON.parse(ownerBytes.toString('utf8')));
      if(saved.account===account&&saved.generation===generation&&saved.role===role&&saved.space===space){
        for(const row of saved.records)if(original.get(row.id)===row.base){
          if(current.has(row.id))throw Error('Duplicate owner approval');
          current.set(row.id,row);
        }
      }
    }
    for(const row of current.values()){
      if(row.digest===null)digests.delete(row.id);
      else digests.set(row.id,ownerDigest(row.digest));
    }
  }catch{
    // A damaged receipt may have suspended an otherwise matching host grant.
    digests.clear();
    writable=false;
  }
  function ownerVersion(id:string,value:string,hidden:boolean,archived:boolean,reviewed:boolean){
    const base=original.get(id);
    if(!base)return;
    const revision=hash(JSON.stringify([account,generation,role,space,id,base,digests.get(id),value,hidden,archived,reviewed]));
    return {revision,writable,save(next:string|null){
      if(!writable)throw Error('Invalid owner approvals');
      if(next===null&&!digests.has(id))return;
      mkdirSync(directory,{recursive:true,mode:0o700});
      if(realpathSync(directory)!==directory||process.platform!=='win32'&&(lstatSync(directory).mode&0o022))
        throw Error('Invalid owner approval directory');
      const changed=new Map(current).set(id,{id,digest:next,base});
      const temp=join(directory,randomUUID()+'.tmp');
      try{
        writeFileSync(temp,JSON.stringify({...grant,records:[...changed.values()]}),{flag:'wx',mode:0o600,flush:true});
        renameSync(temp,path);
      }finally{if(lstatSync(temp,{throwIfNoEntry:false}))unlinkSync(temp)}
    }};
  }
  return {role,space,digests,ownerVersion};
}

// The host keeps consent outside account exports. Read it once per batch, including
// dispatch validation, so removal or replacement takes effect without a restart.
export function accountRecall(root:string,account:string,generation:string){
  let previous:{bytes:Buffer;ownerBytes?:Buffer;grant:ReturnType<typeof reviewedVersions>}|undefined;
  return {accountRecall:()=>{
    if(!z.uuid().safeParse(account).success||!z.uuid().safeParse(generation).success)return;
    const directory=join(root,'approved-recall'),path=join(directory,account+'.json');
    try{
      // Recheck both files on every lookup and dispatch. The owner can change
      // one revision without changing a single byte of the host manifest.
      const bytes=readReceipt(directory,path);
      if(!bytes)return;
      const owner=join(root,'owner-recall');
      const ownerBytes=readReceipt(owner,join(owner,account+'.json'));
      if(previous?.bytes.equals(bytes)&&(ownerBytes?previous.ownerBytes?.equals(ownerBytes):!previous.ownerBytes))
        return previous.grant;
      const parsed=receipt.safeParse(JSON.parse(bytes.toString('utf8')));
      if(!parsed.success||parsed.data.account!==account||parsed.data.generation!==generation)return;
      const {records}=parsed.data;
      const digests=new Map(records.map(row=>[row.id,row.digest]));
      if(digests.size===records.length){
        previous={bytes,ownerBytes,grant:reviewedVersions(root,parsed.data,digests,ownerBytes)};
        return previous.grant;
      }
    }catch{/* Missing, unreadable or malformed consent cannot grant access. */}
  }};
}

// Host-only, after approval. Compare against independently reviewed digests;
// never infer consent by enumerating an uploaded vault. Publishing the returned
// receipt is a separate operator action after verifying the staged account.
export async function prepareAccountRecall(writer:MemoryWriter,account:string,generation:string,role:string,
  expected:ReadonlyMap<string,string>){
  const active=()=>writer.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=? AND archived=0').get(role)?.space;
  const candidate=receipt.safeParse({version:1,account,generation,role,space:active(),
    records:Array.from(expected,([id,digest])=>({id,digest}))});
  if(!candidate.success)throw Error('Invalid memory review scope');
  const grant=candidate.data;
  await writer.manager.run(role,randomUUID(),async ob=>{
    const rows=await ob.list(),byId=new Map(rows.map(row=>[row.id,row]));
    if(byId.size!==rows.length||active()!==grant.space)throw Error('Ambiguous memory review');
    const existing=writer.db.prepare('SELECT decision,digest FROM memory_clearance WHERE role_id=? AND bucket=?');
    const native=writer.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND bucket=?');
    writer.repo.transaction(()=>{
      for(const {id,digest} of grant.records){
        const row=byId.get(id),prior=existing.get(role,id);
        if(!row||writer.digest(role,row)!==digest||native.get(role,id)||
          prior&&(prior.decision!=='local'||prior.digest!==digest))throw Error('Memory review mismatch');
        if(!prior)writer.recordDecision(role,row,'local');
      }
    });
  });
  return grant;
}
