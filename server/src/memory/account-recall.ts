import {randomUUID} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {z} from 'zod';
import type {MemoryWriter} from './jobs.ts';

const receipt=z.strictObject({
  version:z.literal(1),account:z.uuid(),generation:z.uuid(),role:z.string().min(1).max(256),space:z.uuid(),
  records:z.array(z.strictObject({id:z.string().regex(/^[a-f0-9]{12}$/),digest:z.string().regex(/^[a-f0-9]{64}$/)})).min(1).max(10000)
});

// The host keeps consent outside account exports. Read it once per batch, including
// dispatch validation, so removal or replacement takes effect without a restart.
export function accountRecall(root:string,account:string,generation:string){
  let previous:{bytes:Buffer;grant:{role:string;space:string;digests:ReadonlyMap<string,string>}}|undefined;
  return {accountRecall:()=>{
    if(!z.uuid().safeParse(account).success||!z.uuid().safeParse(generation).success)return;
    const directory=join(root,'approved-recall'),path=join(directory,account+'.json');
    try{
      const info=lstatSync(path,{throwIfNoEntry:false});
      if(!info?.isFile()||info.nlink!==1||info.size>2*1024*1024||realpathSync(path)!==path||
        process.platform!=='win32'&&((info.mode|lstatSync(directory).mode)&0o022)!==0)return;
      // Always re-read the actual receipt, including on dispatch. Only reuse
      // validation for identical bytes, never just a matching size or mtime.
      const bytes=readFileSync(path);
      if(previous?.bytes.equals(bytes))return previous.grant;
      const parsed=receipt.safeParse(JSON.parse(bytes.toString('utf8')));
      if(!parsed.success||parsed.data.account!==account||parsed.data.generation!==generation)return;
      const {role,space,records}=parsed.data;
      const digests=new Map(records.map(row=>[row.id,row.digest]));
      if(digests.size===records.length){
        previous={bytes,grant:{role,space,digests}};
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
