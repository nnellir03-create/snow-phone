import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {fail} from '../contracts.ts';
import {proactiveNoteInput} from './app-tool-policy.ts';

const lifetime=60_000;
type Receipt={
  owner:string;
  note:ReturnType<typeof issueContactNote>;
  verify:()=>void;
  grant:number[];
  expires:number;
};
const pending=new WeakMap<ProfileRepository,Map<string,Receipt>>();
const denied=()=>fail(403,'app_tool_permission_denied');

export function issueContactNote(repo:ProfileRepository,owner:string,role:string,id:string,
    args:{title:string;text:string},verify:()=>void){
  verify();
  const grant=repo.noteGrant(role);
  const actor=repo.get('char',role);
  if(!owner||!grant||!actor)return denied();
  const profile=JSON.parse(actor.payload);
  const authorName=[profile.remark,profile.nickname,profile.name].find(value=>typeof value==='string'&&value.trim())||'Char';
  const {title,text}=proactiveNoteInput.parse(args);
  const now=Date.now(),sourceOperation=randomUUID();
  const note={id,sourceTurn:id,sourceOperation,source:'idle' as const,authorRole:role,authorName,
    title,body:text,createdAt:now,updatedAt:now};
  const receipts=pending.get(repo)??new Map<string,Receipt>();
  pending.set(repo,receipts);
  receipts.set(sourceOperation,{owner,note:{...note},grant,verify,expires:now+lifetime});
  setTimeout(()=>receipts.delete(sourceOperation),lifetime).unref();
  return note;
}

// Called inside the page transaction, before any writes. Only release the receipt after commit.
export function checkContactNote(repo:ProfileRepository,owner:string,value:Record<string,unknown>){
  const token=value.sourceOperation;
  if(typeof token!=='string')return denied();
  const receipts=pending.get(repo);
  const receipt=receipts?.get(token);
  if(!receipts||!receipt||receipt.owner!==owner||receipt.expires<=Date.now()||
      !isDeepStrictEqual(receipt.note,value)||
      !isDeepStrictEqual(receipt.grant,repo.noteGrant(receipt.note.authorRole)))return denied();
  receipt.verify();
  return ()=>{receipts.delete(token);};
}
