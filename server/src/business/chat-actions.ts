import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {validId} from './conversation-import.ts';
import {hasAccountHistory} from './account-history.ts';
import type {ConversationRepository} from './conversation-repository.ts';

type Profile=Record<string,unknown>;
type Target={id:string;revision:number};
const link=z.strictObject({bubbleId:z.string().refine(validId).optional(),id:z.string().refine(validId),archived:z.literal(true).optional(),
  attemptId:z.string().refine(validId).optional()});
type Link=z.infer<typeof link>;
type Choice={
  role:string;source:string;turn:string;attempt:string;bubbles:string[];verify?:()=>boolean;
  withdraw:Target[];retract:number[];quotes:{index:number;refs:(Link&{preview:string})[]}[];
};
export type AgentReply={
  action:'agent-reply';receipt:string;source:Target;withdraw:Target[];
  messages:{id:string;profile:Profile}[];replaces?:Target[];
};
const denied=()=>fail(403,'app_tool_permission_denied');
export function canWithdraw(m:Profile){
  return !m.revoked&&['user','char'].includes(String(m.author))&&
    (!m.kind||['text','voiceMessage','photo','image','sticker','proactive'].includes(String(m.kind)))&&
    !['transferId','transferCents','shopOrderId','deliveryOrderId','gift','amberCard','gameInvite','toysInvite',
      'voiceCall','listenInvite','musicShare','songComment','musicQuote'].some(key=>m[key]!=null);
}
export function quotePreview(m:Profile){
  if(typeof m.text==='string'&&m.text.trim())return m.text;
  if(m.photo)return '[Image]';
  if(m.recording||m.generatedVoice)return '[Voice message]';
  return '[Attachment]';
}
export function resolveQuote(db:DatabaseSync,role:string,ref:Link){
  if(ref.archived&&!hasAccountHistory(db))return;
  const row=ref.archived?
    db.prepare('SELECT payload FROM account_history_messages WHERE role_id=? AND id=?').get(role,ref.id):
    db.prepare('SELECT payload FROM messages WHERE role_id=? AND id=? AND deleted=0 AND replaced_by_attempt IS NULL').get(role,ref.id);
  if(!row)return;
  const data=JSON.parse(String(row.payload));
  if(!['char','user','assistant'].includes(data.author)||data.revoked||(!ref.archived&&data.attemptId!==ref.attemptId))return;
  if(ref.bubbleId){
    if(!Array.isArray(data.bubbleParts))return;
    const i=data.bubbleParts.findIndex((_:unknown,i:number)=>(data.bubbleIds?.[i]??'part-'+i)===ref.bubbleId);
    return i>=0&&typeof data.bubbleParts[i]==='string'?data.bubbleParts[i]:undefined;
  }
  return quotePreview(data);
}
export function validateQuotes(db:DatabaseSync,role:string,m:Profile){
  if(m.quotes===undefined)return;
  const refs=z.array(link).min(1).safeParse(m.quotes);
  if(!refs.success||refs.data.some(ref=>!resolveQuote(db,role,ref)))return denied();
}
// Derive archive previews at read time. They never become a second copy in a live message.
export function withPreviews(db:DatabaseSync,role:string,m:Profile,includeLive=false){
  if(!Array.isArray(m.quotes)||m.revoked)return m;
  const refs=z.array(link).safeParse(m.quotes);
  if(!refs.success||!includeLive&&!refs.data.some(r=>r.archived))return m;
  return {...m,quotePreviews:refs.data.map(r=>includeLive||r.archived?resolveQuote(db,role,r)??null:null)};
}
export function withdrawn(m:Profile){
  const {id,role,author,turnId,attemptId,createdAt}=m;
  return {id,role,author,turnId,attemptId,createdAt,revoked:true,text:'',...typeof m.imageSourceId==='string'&&{imageSourceId:m.imageSourceId}};
}

// The model sees only turn-local references. Bind the resolved choice to the page
// session and source until its single, atomic save. Nothing is written during inference.
const pending=new WeakMap<ConversationRepository,Map<string,{owner:string;expires:number;choice:Choice}>>();
export function issueChatReceipt(repo:ConversationRepository,owner:string,choice:Choice){
  if(!owner)return denied();
  const token=randomUUID(),entries=pending.get(repo)??new Map();
  pending.set(repo,entries);
  entries.set(token,{owner,choice,expires:Date.now()+60_000});
  setTimeout(()=>entries.delete(token),60_000).unref();
  return token;
}
export function checkChatReceipt(repo:ConversationRepository,owner:string,role:string,cmd:AgentReply){
  const entries=pending.get(repo),ticket=entries?.get(cmd.receipt);
  if(!entries||!ticket||ticket.owner!==owner||ticket.expires<=Date.now())return denied();
  const c=ticket.choice;
  if(c.verify&&!c.verify()||c.role!==role||cmd.source.id!==c.source||cmd.messages.length!==c.bubbles.length||
     !isDeepStrictEqual(c.withdraw,cmd.withdraw)||!c.bubbles.length&&!c.withdraw.length)return denied();
  const source=repo.get(role,c.source);
  if(source.revision!==cmd.source.revision||source.profile.turnId!==c.turn||source.profile.revoked||
     source.profile.author!=='user')return denied();
  for(const [index,{profile:m}] of cmd.messages.entries()){
    const refs=c.quotes.find(v=>v.index===index)?.refs.map(({preview,...r})=>r);
    if(m.author!=='char'||m.attemptId!==c.attempt||m.turnId!==c.turn)return denied();
    if(c.retract.includes(index)){
      if(m.revoked!==true||m.text!==''||m.quotes)return denied();
    }else if(m.revoked||m.text!==c.bubbles[index]||!isDeepStrictEqual(m.quotes,refs))return denied();
  }
  return ()=>entries.delete(cmd.receipt);
}
