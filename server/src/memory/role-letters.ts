import {z} from 'zod';
import {hash,type OBAdapter} from './ob.ts';
import type {MemoryWriter} from './jobs.ts';

const visible=z.object({title:z.string(),content:z.string(),author:z.string(),date:z.string(),
  locked:z.literal(false),lock_type:z.literal('none')});
const receipt=z.object({ok:z.literal(true),created:z.literal(true),id:z.string().regex(/^[a-f0-9]{12}$/)});

// Caller owns the role's manager queue. Never route a role through the owner's inbox.
export async function readRoleLetters(ob:OBAdapter,query:string,check:()=>void){
  check();
  const result=await ob.native({action:'roleLetters',query});
  check();
  const {letters}=z.object({letters:z.array(z.unknown())}).parse(result);
  return letters.flatMap(row=>{
    const parsed=visible.safeParse(row);
    if(!parsed.success)return [];
    const {title,content,author,date}=parsed.data;
    return [{title,content,author,date}];
  });
}

export async function writeRoleLetter(ob:OBAdapter,writer:MemoryWriter,role:string,turn:string,
  input:{title:string;content:string},check:()=>void):Promise<{status:'saved'|'unchanged'|'unavailable'}>{
  check();
  const db=writer.db;
  const row=db.prepare("SELECT payload FROM profiles WHERE kind='char' AND id=?").get(role);
  if(!row||!turn)return {status:'unavailable'};
  const profile=JSON.parse(String(row.payload));
  const name=[profile.name,profile.remark,profile.nickname].find(x=>typeof x==='string'&&x.trim())?.trim();
  const author=name&&!/^(user|human|human-side)$/i.test(name)?name:'AI';
  // A durable reservation precedes dispatch. A lost response cannot justify
  // a second write, and a completed turn must never match an unrelated letter.
  const key='role-letter:'+hash(JSON.stringify([role,turn]));
  const request=hash(JSON.stringify([author,input.title,input.content]));
  const pending=key+':pending:'+request,complete=key+':saved:'+request+':';
  check();
  const claim=writer.repo.transaction(()=>db.prepare('INSERT INTO memory_intents(role_id,fingerprint,nonce) VALUES(?,?,?) ON CONFLICT(role_id,fingerprint) DO NOTHING')
    .run(role,key,pending));
  if(!claim.changes){
    const prior=db.prepare('SELECT nonce FROM memory_intents WHERE role_id=? AND fingerprint=?').get(role,key);
    return {status:String(prior?.nonce).startsWith(complete)?'unchanged':'unavailable'};
  }
  const result=await ob.native({action:'roleLetter',title:input.title,content:input.content,writer:author}).catch(()=>null);
  const saved=receipt.safeParse(result);
  const committed=saved.success&&writer.repo.transaction(()=>
    db.prepare('UPDATE memory_intents SET nonce=? WHERE role_id=? AND fingerprint=? AND nonce=?')
      .run(complete+saved.data.id,role,key,pending).changes===1);
  check();
  return {status:committed?'saved':'unavailable'};
}
