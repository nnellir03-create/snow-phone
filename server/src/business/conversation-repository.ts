import {readSnapshot,applyOperation,canonicalDigest} from './operation.ts';
import {toolSettings} from './apps-schema.ts';
import {chatId,recordReply} from './chat-timeline.ts';
import {chatContext} from './chat-context.ts';
import {canWithdraw,checkChatReceipt,validateQuotes,withdrawn,withPreviews,type AgentReply} from './chat-actions.ts';
import {archivedCount,archivedPage,hasAccountHistory,stageAccountHistory} from './account-history.ts';
import {userActivity} from './wake-repository.ts';
import type {DatabaseSync} from 'node:sqlite';
import {fail} from '../contracts.ts';
import {field,type ConversationImport,type SourceRow} from './conversation-import.ts';
import type {Profile} from './profile-repository.ts';

type MessageRow={entry_id:string;sent_at:number;source_ordinal:number|null;id:string;role_id:string;ordinal:number;bubble:number;revision:number;payload:string;turn_id:string|null;attempt_id:string|null;author:string|null};
type CallRow={source_ordinal:number|null;id:string;role_id:string;ordinal:number;revision:number;payload:string;end_message_id:string|null};
type Ref={id:string;revision:number};
type MessageInput={id:string;profile:Profile};
type MessageCommand=
  |AgentReply
  |{action:'withdraw';targets:Ref[]}
  |{action:'append';messages:MessageInput[];source?:Ref}
  |{action:'regenerate';source:Ref;replaces:Ref[];messages:MessageInput[]}
  |{action:'edit';target:Ref;patch:Profile}
  |{action:'delete';target:Ref}
  |{action:'remember';target:Ref;remembered:boolean};
export type MessageCursor={ordinal:number;bubble:number;id:string};
export type CallCursor={ordinal:number;id:string};

const message=(row:MessageRow)=>({id:row.id,role:row.role_id,revision:row.revision,
  profile:JSON.parse(row.payload) as Profile});
const stringOrNull=(value:unknown)=>JSON.stringify(value)??null;

// Published local stores keep imported rows in messages. Only detached
// migration candidates can reconcile these rows or their attachments.
export function requireWritableMessage(db:DatabaseSync,id:string){
  if(db.prepare(`SELECT 1 FROM messages WHERE id=? AND source_ordinal IS NOT NULL
      AND EXISTS (SELECT 1 FROM sqlite_schema WHERE name='recovery_head')`).get(id))
    return fail(403,'app_tool_permission_denied');
}

// An invitation is a chat card, never consent to a session or a device action.
// Use only a direct request in the latest user turn. Quoted, past or ambiguous wishes do not qualify.
export function wantsToyInvitation(text:string){
  if(!text||text.length>160)return false;
  const current=text.trim().replace(/[。.!！?？~～]+$/u,'');
  const ask=/^(?:(?:我(?:也|现在|現在)?(?:想|想要)|想|可以|能不能|能|请|請)?(?:和你|跟你|与你|與你|咱们|咱們|我们|我們|邀[请請]我|你陪我)(?:一起|一块|一塊)?|(?:我们|我們|咱们|咱們)?一起)(?:来|來)?(?:玩玩|玩|试试|試試|体验|體驗|使用|打开|打開)(?:一下|下)?(?:这个|這個)?玩具(?:互动|互動|应用|應用|App)?(?:好不好|好吗|好嗎|吗|嗎|吧|呀|啊)?$/iu;
  return ask.test(current)||/^(?:(?:let['’]s|can we|could we|please invite me to) (?:try|use|open|play with) (?:the )?toys(?: app)? together|i(?: want to|['’]d like to) (?:try|use|open|play with) (?:the )?toys(?: app)? with you)$/iu.test(current);
}

export class ConversationRepository{
  constructor(private readonly db:DatabaseSync,private readonly transaction:<T>(run:()=>T)=>T){}

  sentSince(role:string,at:number){
    // Withdrawals and deletions do not undo a send.
    return !!this.db.prepare(`SELECT 1 FROM messages WHERE role_id=? AND author='user'
      AND json_extract(payload,'$.createdAt')>=? AND json_type(payload,'$.createdAt')='integer'
      AND json_extract(payload,'$.imageSourceId') IS NULL AND json_extract(payload,'$.kind') IS NOT 'voiceCall'
      ORDER BY ordinal DESC LIMIT 1`).get(role,at);
  }

  import(digest:string,plan:ConversationImport){
    const existing=this.db.prepare('SELECT conversation_summary FROM imports WHERE digest=?').get(digest);
    if(typeof existing?.conversation_summary==='string')return {summary:JSON.parse(existing.conversation_summary),replayed:true};
    for(const row of plan.messages)this.insertMessage(row.role,row.id,row.ordinal,0,row.payload,row.ordinal,row.legacyId);
    for(const call of plan.calls)this.insertCall(call.role,call.id,call.ordinal,call.payload,call.turns,
      call.endMessageId,call.ordinal,call.legacyId);
    const issue=this.db.prepare('INSERT INTO import_issues VALUES(?,?,?,?,?)');
    for(const row of plan.issues)issue.run(digest,row.kind,row.ordinal,row.code,JSON.stringify(row.payload));
    this.db.prepare('UPDATE imports SET conversation_summary=? WHERE digest=?').run(JSON.stringify(plan.summary),digest);
    return {summary:plan.summary,replayed:false};
  }

  private ready(role:string){
    if(!this.db.prepare('SELECT 1 FROM imports WHERE conversation_summary IS NOT NULL').get())return fail(409,'business_conversation_legacy');
    if(!this.db.prepare("SELECT 1 FROM profiles WHERE kind='char' AND id=?").get(role))return fail(404,'business_role_missing');
  }

  private readMessage(role:string,id:string){
    const row=this.db.prepare(`SELECT m.*,e.sent_at FROM conversation_parts m JOIN chat_entries e
      ON e.chat_id=? AND e.entry_id=m.entry_id WHERE m.role_id=? AND m.id=? AND m.deleted=0`).get(chatId(role),role,id) as MessageRow|undefined;
    if(!row)return fail(404,'business_message_missing');
    return row;
  }

  chatContext(source:{role:string;id:string},turnId:string,text:string,history:number|undefined,inputLimit?:number,after?:import('./chat-context.ts').SummaryBoundary){
    return chatContext(this.db,source,turnId,text,history,inputLimit,after);
  }

  chatSourceCurrent(source:{role:string;id:string},turn:string,text:string){
    return !!this.db.prepare(`SELECT 1 FROM messages WHERE id=? AND role_id=? AND turn_id=? AND author='user'
      AND source_ordinal IS NULL AND deleted=0 AND replaced_by_attempt IS NULL
      AND NOT coalesce(json_extract(payload,'$.revoked'),0) AND json_extract(payload,'$.text')=?`)
      .get(source.id,source.role,turn,text);
  }

  private readable(row:MessageRow){
    const out=message(row);
    if(row.source_ordinal==null)out.profile=withPreviews(this.db,row.role_id,out.profile);
    return out;
  }

  get(role:string,id:string){
    this.ready(role);
    return this.readable(this.readMessage(role,id));
  }

  stageAccountHistory(digest:string){
    return this.transaction(()=>stageAccountHistory(this.db,digest));
  }

  archivedMessages(role:string,limit:number,after?:MessageCursor){
    this.ready(role);
    return archivedPage(this.db,role,limit,after);
  }

  list(role:string,limit:number,after?:MessageCursor,recent=false,through?:MessageCursor){
    this.ready(role);
    const chat=chatId(role);
    // Resolve the old public cursor against the bound chat, including a row
    // deleted between page requests. No client-supplied clock can change scope.
    const position=(key:MessageCursor)=>this.db.prepare(`SELECT e.sent_at FROM conversation_parts m JOIN chat_entries e
      ON e.chat_id=? AND e.entry_id=m.entry_id WHERE m.role_id=? AND m.id=? AND m.ordinal=? AND m.bubble=?`)
      .get(chat,role,key.id,key.ordinal,key.bubble);
    const anchor=after&&position(after),boundary=through&&position(through);
    if(after&&!anchor||through&&!boundary)return fail(409,'business_revision_conflict');
    const direction=recent?'DESC':'ASC';
    const comparison=recent?'<':'>';
    const rows=this.db.prepare(`SELECT m.*,e.sent_at FROM chat_entries e CROSS JOIN conversation_parts m
      WHERE e.chat_id=? AND m.role_id=? AND m.entry_id=e.entry_id AND m.deleted=0
      ${after?`AND e.sent_at${comparison}=? AND (e.sent_at,m.ordinal,m.bubble,m.id)${comparison}(?,?,?,?)`:''}
      ${through?'AND (e.sent_at,m.ordinal,m.bubble,m.id)>=(?,?,?,?)':''}
      ORDER BY e.sent_at ${direction},m.ordinal ${direction},m.bubble ${direction},m.id ${direction} LIMIT ?`)
      .iterate(chat,role,...(after&&anchor?[anchor.sent_at,anchor.sent_at,after.ordinal,after.bubble,after.id]:[]),
        ...(through&&boundary?[boundary.sent_at,through.ordinal,through.bubble,through.id]:[]),limit+1);
    // Bulk page refreshes can span thousands of short messages. Stop before large
    // payloads accumulate, always advancing by at least one row.
    const items=[];
    let bytes=0,more=false,last:MessageRow|undefined;
    for(const entry of rows){
      if(items.length===limit){more=true;break;}
      const row=entry as MessageRow;
      const item=row.source_ordinal==null?this.readable(row):{...message(row),historyOnly:true};
      if(recent&&row.source_ordinal==null)item.profile=withPreviews(this.db,role,item.profile,true);
      if(recent||limit>100)bytes+=Buffer.byteLength(JSON.stringify(item));
      if(items.length&&bytes>1024*1024){more=true;break;}
      items.push(item);
      last=row;
    }
    const next=more&&last?{ordinal:last.ordinal,bubble:last.bubble,id:last.id}:null;
    if(recent)items.reverse();
    const count=after?0:archivedCount(this.db,role);
    return {...(count?{archivedCount:count}:{}),items,next};
  }

  private call(row:CallRow){
    const turns=this.db.prepare('SELECT id,payload FROM call_turns WHERE call_id=? ORDER BY ordinal')
      .all(row.id).map(turn=>({id:turn.id,profile:JSON.parse(String(turn.payload))}));
    return {...(row.source_ordinal==null?{}:{historyOnly:true}),id:row.id,role:row.role_id,revision:row.revision,endMessageId:row.end_message_id,profile:JSON.parse(row.payload),turns};
  }

  replacedMessages(role:string,ids:string[]){
    this.ready(role);
    // Only committed replacements prove retirement. A missing or off-page row proves nothing.
    return this.db.prepare(`SELECT id FROM messages WHERE role_id=? AND author='char' AND deleted=1
      AND replaced_by_attempt IS NOT NULL AND id IN (SELECT value FROM json_each(?))`)
      .all(role,JSON.stringify(ids)).map(row=>String(row.id));
  }

  rememberedBefore(role:string,before:MessageCursor){
    this.ready(role);
    return this.db.prepare(`SELECT m.id,json_extract(m.payload,'$.text') text
      FROM memory_links l JOIN messages m ON m.role_id=l.role_id AND m.id=l.message_id
      WHERE l.role_id=? AND m.deleted=0 AND m.source_ordinal IS NULL AND m.replaced_by_attempt IS NULL
        AND m.author IN ('user','char','assistant') AND NOT coalesce(json_extract(m.payload,'$.revoked'),0)
        AND json_type(m.payload,'$.remembered')='true' AND length(json_extract(m.payload,'$.text')) BETWEEN 1 AND 500
        AND (m.ordinal,m.bubble,m.id)<(?,?,?)
      ORDER BY m.ordinal DESC,m.bubble DESC,m.id DESC LIMIT 12`)
      .all(role,before.ordinal,before.bubble,before.id).reverse();
  }

  invitationMessages(role:string,limit:number,after?:MessageCursor){
    this.ready(role);
    const rows=this.db.prepare(`SELECT ordinal,bubble,id,payload FROM messages WHERE role_id=? AND deleted=0
      AND replaced_by_attempt IS NULL AND json_extract(payload,'$.kind')='togetherInvite'
      ${after?'AND (ordinal,bubble,id)>(?,?,?)':''}
      ORDER BY ordinal,bubble,id LIMIT ?`).iterate(role,...(after?[after.ordinal,after.bubble,after.id]:[]),limit+1);
    const items:Profile[]=[];
    let bytes=0,next:MessageCursor|undefined;
    for(const row of rows){
      bytes+=Buffer.byteLength(String(row.payload));
      if(items.length&&(items.length===limit||bytes>1024*1024))return {items,next};
      const {ordinal,bubble,id}=row as MessageRow;
      items.push({...JSON.parse(String(row.payload)),role,id});
      next={ordinal,bubble,id};
    }
    return {items};
  }

  hasCalls(role:string){
    this.ready(role);
    return !!this.db.prepare('SELECT 1 FROM call_sessions WHERE role_id=? LIMIT 1').get(role);
  }

  calls(role:string,limit:number,after?:CallCursor){
    this.ready(role);
    return readSnapshot(this.db,()=>{
      const rows=(after
        ?this.db.prepare('SELECT * FROM call_sessions WHERE role_id=? AND (ordinal,id)>(?,?) ORDER BY ordinal,id LIMIT ?')
          .all(role,after.ordinal,after.id,limit+1)
        :this.db.prepare('SELECT * FROM call_sessions WHERE role_id=? ORDER BY ordinal,id LIMIT ?').all(role,limit+1)) as CallRow[];
      const items=rows.slice(0,limit);
      const last=items.at(-1);
      return {items:items.map(row=>this.call(row)),next:rows.length>limit&&last?{ordinal:last.ordinal,id:last.id}:null};
    });
  }

  private mutate<T>(role:string,operationId:string,command:unknown,apply:()=>T){
    const digest=canonicalDigest({role,command});
    return this.transaction(()=>{
      this.ready(role);
      return applyOperation(this.db,operationId,digest,apply);
    });
  }

  private setMessageMemory(role:string,id:string,remembered:unknown){
    this.db.prepare('DELETE FROM memory_links WHERE role_id=? AND message_id=?').run(role,id);
    if(remembered)this.db.prepare('INSERT INTO memory_links(role_id,message_id) VALUES(?,?)').run(role,id);
  }

  private insertMessage(role:string,id:string,ordinal:number,bubble:number,payload:Profile,source:number|null,legacyId:string|null){
    if(this.db.prepare('SELECT 1 FROM messages WHERE id=?').get(id)||
       (hasAccountHistory(this.db)&&this.db.prepare('SELECT 1 FROM account_history_messages WHERE id=?').get(id)))
      return fail(409,'business_message_exists');
    this.db.prepare(`INSERT INTO messages(id,role_id,ordinal,bubble,revision,payload,author,turn_id,attempt_id,source_ordinal,legacy_id)
      VALUES(?,?,?,?,1,?,?,?,?,?,?)`).run(id,role,ordinal,bubble,JSON.stringify(payload),field(payload.author),
      field(payload.turnId),field(payload.attemptId),source,legacyId);
    this.setMessageMemory(role,id,payload.remembered);
  }

  private insertCall(role:string,id:string,ordinal:number,payload:Profile,turns:SourceRow[],end:string|null,source:number|null,legacyId:string|null){
    this.db.prepare(`INSERT INTO call_sessions(id,role_id,ordinal,revision,payload,end_message_id,source_ordinal,legacy_id)
      VALUES(?,?,?,1,?,?,?,?)`).run(id,role,ordinal,JSON.stringify(payload),end,source,legacyId);
    const insert=this.db.prepare('INSERT INTO call_turns(call_id,id,ordinal,legacy_id,payload) VALUES(?,?,?,?,?)');
    for(const turn of turns){
      insert.run(id,turn.id,turn.ordinal,turn.legacyId,JSON.stringify(turn.payload));
      if(turn.payload.remembered)this.db.prepare('INSERT INTO memory_links(role_id,call_id,call_turn_id) VALUES(?,?,?)')
        .run(role,id,turn.id);
    }
  }

  private nextOrdinal(table:'messages'|'call_sessions',role:string){
    return Number(this.db.prepare(`SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM ${table} WHERE role_id=?`).get(role)?.next);
  }

  private checkRevision(role:string,ref:Ref){
    const row=this.readMessage(role,ref.id);
    if(row.source_ordinal!==null)requireWritableMessage(this.db,ref.id);
    if(ref.revision!==row.revision)return fail(409,'business_revision_conflict');
    return row;
  }

  hasImportedHistory(){
    return !!this.db.prepare('SELECT 1 FROM messages WHERE source_ordinal IS NOT NULL LIMIT 1').get()||
      !!this.db.prepare('SELECT 1 FROM call_sessions WHERE source_ordinal IS NOT NULL LIMIT 1').get();
  }

  appendHabitReport(role:string,id:string,profile:Profile){
    return this.appendLinkedMessage(role,id,profile);
  }

  appendLinkedMessage(role:string,id:string,profile:Profile){
    this.ready(role);
    return this.saveBatch(role,{action:'append',messages:[{id,profile}]})[0];
  }

  canInviteToToys(role:string,turnId:string,text?:string){
    const row=this.db.prepare("SELECT turn_id,payload,source_ordinal FROM messages WHERE role_id=? AND author='user' AND deleted=0 ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 1").get(role);
    if(!row||row.turn_id!==turnId||row.source_ordinal!==null)return false;
    const user=JSON.parse(String(row.payload));
    if(user.revoked||typeof user.text!=='string'||text!==undefined&&user.text!==text||!wantsToyInvitation(user.text))return false;
    const profile=this.db.prepare("SELECT payload FROM profiles WHERE kind='char' AND id=?").get(role);
    return !!profile&&JSON.parse(String(profile.payload)).permissions?.[0]===true&&
      !!this.db.prepare(`SELECT 1 ${toolSettings}`).get();
  }

  bindUserTurn(role:string,operationId:string,target:Ref,turnId:string){
    return this.mutate(role,operationId,{kind:'bind-user-turn',target,turnId},()=>{
      const row=this.checkRevision(role,target);
      if(row.author!=='user'||row.turn_id||this.db.prepare('SELECT 1 FROM messages WHERE role_id=? AND turn_id=?').get(role,turnId))
        return fail(409,'business_message_source_mismatch');
      this.db.prepare('UPDATE messages SET turn_id=?,payload=?,revision=revision+1 WHERE id=? AND role_id=?')
        .run(turnId,JSON.stringify({...JSON.parse(row.payload),turnId}),target.id,role);
      return {id:target.id,revision:row.revision+1};
    });
  }

  private withdraw(role:string,targets:Ref[],actor:'user'|'char'){
    if(new Set(targets.map(t=>t.id)).size!==targets.length)return fail(400,'business_revision_conflict');
    const rows=targets.map(t=>this.checkRevision(role,t));
    for(const row of rows){
      if(row.author!==actor||row.source_ordinal!==null||!canWithdraw(JSON.parse(row.payload)))
        return fail(403,'app_tool_permission_denied');
    }
    const media=rows.length&&this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='media_references'").get()?
      this.db.prepare("UPDATE media_references SET state='deleted',revision=revision+1 WHERE owner_kind='message' AND owner_id=? AND state!='deleted'"):undefined;
    return rows.map(row=>{
      media?.run(row.id);
      const value=withdrawn(JSON.parse(row.payload));
      this.db.prepare('UPDATE messages SET payload=?,revision=revision+1 WHERE id=? AND role_id=?')
        .run(JSON.stringify(value),row.id,role);
      this.setMessageMemory(role,row.id,false);
      return {id:row.id,revision:row.revision+1,revoked:true};
    });
  }

  saveMessages(role:string,operationId:string,command:MessageCommand,web?:{session:string;afterCommit?:(action:()=>void)=>void}){
    return this.mutate(role,operationId,{kind:'messages',...command},()=>{
      if(command.action==='withdraw')return this.withdraw(role,command.targets,'user');
      if(command.action==='agent-reply'){
        if(!web?.afterCommit)return fail(403,'app_tool_permission_denied');
        const consume=checkChatReceipt(this,web.session,role,command);
        const source=this.checkRevision(role,command.source);
        if(source.source_ordinal!==null)return fail(403,'app_tool_permission_denied');
        this.withdraw(role,command.withdraw,'char');
        const {replaces}=command;
        const messages=command.messages.map(({id,profile})=>({id,profile:profile.revoked?withdrawn(profile):profile}));
        const result=messages.length?this.saveBatch(role,{source:command.source,messages,
          ...(replaces?{action:'regenerate',replaces}:{action:'append'})}):[];
        web.afterCommit(consume);
        return result;
      }
      if(web&&'messages' in command&&command.messages.some(({profile:p})=>p.revoked||
         p.author!=='user'&&p.quotes!==undefined))return fail(403,'app_tool_permission_denied');
      if(command.action==='append'&&!command.source){
        for(const {id,profile} of command.messages)userActivity(this.db,role,id,profile);
      }
      if(command.action==='append'||command.action==='regenerate')return this.saveBatch(role,command);
      const row=this.checkRevision(role,command.target);
      if(command.action==='delete'){
        this.db.prepare('UPDATE messages SET deleted=1,revision=revision+1 WHERE id=?').run(row.id);
        this.setMessageMemory(role,row.id,false);
        return {id:row.id,revision:row.revision+1,deleted:true};
      }
      const patch=command.action==='remember'?{remembered:command.remembered}:command.patch;
      const prior=JSON.parse(row.payload);
      const parts=patch.bubbleParts??prior.bubbleParts;
      if(Object.hasOwn(patch,'bubbleIds')||prior.bubbleIds&&('text' in patch||'bubbleParts' in patch)){
        const ids=patch.bubbleIds??prior.bubbleIds;
        if(!Array.isArray(parts)||!Array.isArray(ids)||!parts.length||ids.length!==parts.length||
          !Array.isArray(prior.bubbleParts)||parts.some(p=>typeof p!=='string'||!p.trim())||
          (prior.voiceCaption?patch.voiceCaption??prior.voiceCaption:patch.text??prior.text)!==parts.join('\n'))return fail(400,'business_message_identity_mismatch');
        const original:string[]=prior.bubbleIds??prior.bubbleParts.map((_:unknown,i:number)=>'part-'+i);
        if(ids.length<original.length&&web&&(row.author!=='user'||row.source_ordinal!==null||!canWithdraw(prior)))
          return fail(403,'app_tool_permission_denied');
        const retained=original.filter(id=>ids.includes(id));
        if(JSON.stringify(retained)!==JSON.stringify(ids))return fail(400,'business_message_identity_mismatch');
        if(web&&Object.hasOwn(patch,'quotes')){
          const kept=(prior.quotes??[]).filter((_:unknown,i:number)=>ids.includes(original[prior.quoteParts?.[i]??0]));
          if(JSON.stringify(kept)!==JSON.stringify(patch.quotes))return fail(403,'app_tool_permission_denied');
        }
      }
      if(web&&(prior.revoked||'quotes' in patch&&!Object.hasOwn(patch,'bubbleIds')||['revoked','quotePreviews'].some(k=>Object.hasOwn(patch,k))))
        return fail(403,'app_tool_permission_denied');
      for(const key of ['id','role','author','turnId','attemptId','deliveryId','createdAt','chatId','entryId','timestamp'])
        if(Object.hasOwn(patch,key))return fail(400,'business_message_identity_immutable');
      if(Object.hasOwn(patch,'toysInvite')){
        const previous=JSON.parse(row.payload);
        if(row.author!=='char'||previous.revoked||!row.turn_id||previous.toysInvite!==true||
            Object.keys(patch).length!==1||!['joined','declined'].includes(String(patch.toysInvite))||
            patch.toysInvite!=='declined'&&(patch.toysInvite!=='joined'||!this.canInviteToToys(role,row.turn_id)))
          return fail(403,'app_tool_permission_denied');
      }
      const payload={...JSON.parse(row.payload),...patch};
      this.db.prepare('UPDATE messages SET payload=?,revision=revision+1 WHERE id=?').run(JSON.stringify(payload),row.id);
      this.setMessageMemory(role,row.id,payload.remembered);
      return message(this.readMessage(role,row.id));
    });
  }

  private legacyReplySource(role:string,reply:MessageRow){
    return this.db.prepare(`SELECT id FROM messages
      WHERE role_id=? AND deleted=0 AND author='user'
      AND json_type(payload,'$.text')='text' AND json_extract(payload,'$.text')<>''
      AND (ordinal,bubble,id)<(?,?,?)
      ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 1`)
      .get(role,reply.ordinal,reply.bubble,reply.id)?.id;
  }

  private saveBatch(role:string,command:Extract<MessageCommand,{action:'append'|'regenerate'}>){
    const source=command.source&&this.checkRevision(role,command.source);
    if(source&&JSON.parse(source.payload).revoked)return fail(409,'business_message_source_mismatch');
    for(const {profile} of command.messages){
      if(Object.hasOwn(profile,'quotePreviews'))return fail(400,'business_message_identity_mismatch');
      if(profile.bubbleIds!==undefined){
        const ids=profile.bubbleIds,parts=profile.bubbleParts;
        if(!Array.isArray(ids)||!Array.isArray(parts)||!ids.length||ids.length!==parts.length||
          new Set(ids).size!==ids.length||ids.some(id=>!field(id))||parts.some(p=>typeof p!=='string'||!p.trim())||
          (profile.voiceCaption??profile.text)!==parts.join('\n'))return fail(400,'business_message_identity_mismatch');
      }
      validateQuotes(this.db,role,profile);
    }
    const first=command.messages[0]?.profile;
    if(!first)return fail(400,'business_empty_message_batch');
    const delivery=first.deliveryId;
    if(command.messages.some(({profile})=>Object.hasOwn(profile,'deliveryId'))){
      if(source||command.action!=='append'||!field(delivery)||delivery!==command.messages[0]!.id||
        command.messages.length>100||command.messages.some(({profile:p})=>p.author!=='char'||p.kind!=='proactive'||
          p.deliveryId!==delivery||p.turnId||p.attemptId||typeof p.text!=='string'||!p.text.trim()||p.text.length>16000))
        return fail(400,'business_message_identity_mismatch');
    }
    if(!source&&!delivery&&command.messages.length!==1)return fail(400,'business_message_source_required');
    if(command.messages.some(({profile})=>!['user','char'].includes(profile.author as string)
      ||(profile.role!==undefined&&profile.role!==role)))return fail(400,'business_message_identity_mismatch');
    if(source&&(source.author!=='user'||!field(first.turnId)||!field(first.attemptId)||
        (source.turn_id&&source.turn_id!==first.turnId)||command.messages.some(({profile})=>
          profile.author!=='char'||profile.turnId!==first.turnId||profile.attemptId!==first.attemptId)))
      return fail(409,'business_message_source_mismatch');
    const cards=command.messages.filter(({profile})=>Object.hasOwn(profile,'toysInvite'));
    if(cards.length&&(cards.length!==1||cards[0]!.profile.toysInvite!==true||!source?.turn_id||
        command.action!=='append'||!this.canInviteToToys(role,source.turn_id)||
        this.db.prepare("SELECT 1 FROM messages WHERE role_id=? AND turn_id=? AND author='char' AND json_type(payload,'$.toysInvite') IS NOT NULL").get(role,source.turn_id)))
      return fail(403,'app_tool_permission_denied');
    let ordinal=this.nextOrdinal('messages',role);
    let previousAttempt:string|null=null;
    const provenance=(row:MessageRow)=>this.db.prepare('SELECT source_ordinal FROM messages WHERE role_id=? AND id=?').get(role,row.id)?.source_ordinal;
    let imported=source?provenance(source):null;
    let retained=new Map<string,MessageRow>();
    if(source&&(this.db.prepare('SELECT 1 FROM messages WHERE role_id=? AND attempt_id=?').get(role,String(first.attemptId))||
      this.db.prepare('SELECT 1 FROM chat_entries WHERE chat_id=? AND entry_id=?').get(chatId(role),'reply:'+first.attemptId)))
      return fail(409,'business_attempt_already_saved');
    if(command.action==='regenerate'){
      const targets=command.replaces.map(ref=>this.checkRevision(role,ref));
      if(targets.some(row=>JSON.parse(row.payload).revoked))return fail(409,'business_regenerate_conflict');
      const original=targets[0];
      if(!source||!original||targets.some(row=>row.author!=='char'||row.turn_id!==original.turn_id||row.attempt_id!==original.attempt_id)
        ||(original.turn_id&&source.turn_id!==original.turn_id)||source.ordinal>=original.ordinal
        ||original.attempt_id===first.attemptId)return fail(409,'business_regenerate_mismatch');
      if(!original.turn_id&&targets.some(row=>this.legacyReplySource(role,row)!==source.id))
        return fail(409,'business_regenerate_source_mismatch');
      const deliveryId=JSON.parse(original.payload).deliveryId;
      const members=deliveryId?this.db.prepare(`SELECT id FROM messages WHERE role_id=? AND ordinal=? AND deleted=0
        AND json_extract(payload,'$.deliveryId')=?`).all(role,original.ordinal,deliveryId):original.attempt_id?this.db.prepare(`SELECT id FROM messages WHERE role_id=? AND attempt_id=? AND deleted=0`)
        .all(role,original.attempt_id):[{id:original.id}];
      const ids=new Set(targets.map(row=>row.id));
      if(ids.size!==members.length||members.some(row=>!ids.has(String(row.id))))return fail(409,'business_regenerate_conflict');
      ordinal=Math.min(...targets.map(row=>row.ordinal));
      previousAttempt=original.attempt_id;
      for(const target of targets)imported??=provenance(target);
      retained=new Map(targets.map(row=>[row.id,row]));
      const replacements=new Set(command.messages.map(row=>row.id));
      for(const row of targets){
        if(replacements.has(row.id))continue;
        this.db.prepare('UPDATE messages SET deleted=1,revision=revision+1,replaced_by_attempt=? WHERE id=?').run(String(first.attemptId),row.id);
        this.setMessageMemory(role,row.id,false);
      }
    }
    if(source&&!source.turn_id){
      const payload={...JSON.parse(source.payload),turnId:first.turnId};
      this.db.prepare('UPDATE messages SET payload=?,turn_id=?,revision=revision+1 WHERE id=?')
        .run(JSON.stringify(payload),String(first.turnId),source.id);
    }
    // Encode one reply timestamp, even when an older client sends a different
    // display timestamp for every bubble. Regeneration stays in its original slot.
    const replyTime=source&&imported===null?recordReply(this.db,role,String(first.attemptId),
      retained.values().next().value?.sent_at??first.createdAt):undefined;
    return command.messages.map(({id,profile},bubble)=>{
      if(profile.id!==undefined&&profile.id!==id)return fail(400,'business_message_identity_mismatch');
      const target=retained.get(id);
      const payload={...profile,role,id,...(replyTime!==undefined&&{createdAt:replyTime})};
      if(target){
        const previous=JSON.parse(target.payload) as Profile;
        if(previous.charMedia&&typeof previous.charMedia==='object'&&'kind' in previous.charMedia&&previous.charMedia.kind==='image')
          delete previous.photo;
        delete previous.deliveryId;
        delete previous.quotes;
        delete previous.quotePreviews;
        delete previous.agentActivity;
        delete previous.charMedia;
        delete previous.generatedVoice;
        delete previous.voiceCall;
        delete previous.toysInvite;
        delete previous.listenInvite;
        delete previous.musicShare;
        delete previous.musicQuote;
        delete previous.musicArtwork;
        delete previous.songComment;
        delete previous.gameInvite;
        const replacement:Profile={...(profile.revoked?{}:previous),...payload,...(replyTime===undefined&&Object.hasOwn(previous,'createdAt')&&{createdAt:previous.createdAt})};
        this.db.prepare(`UPDATE messages SET payload=?,ordinal=?,bubble=?,revision=revision+1,turn_id=?,attempt_id=?,
           replaces_attempt=? WHERE id=?`).run(JSON.stringify(replacement),ordinal,bubble,field(profile.turnId),field(profile.attemptId),
          previousAttempt,id);
        this.setMessageMemory(role,id,replacement.remembered);
        if(typeof imported==='number')this.db.prepare('UPDATE messages SET source_ordinal=? WHERE role_id=? AND id=? AND source_ordinal IS NULL').run(imported,role,id);
        retained.delete(id);
      }else{
        this.insertMessage(role,id,ordinal,bubble,payload,typeof imported==='number'?imported:null,null);
        if(previousAttempt)this.db.prepare('UPDATE messages SET replaces_attempt=? WHERE id=?').run(previousAttempt,id);
      }
      return message(this.readMessage(role,id));
    });
  }

  saveCall(role:string,operationId:string,id:string,profile:Profile,turns:{id:string;profile:Profile}[],endMessage?:MessageInput){
    return this.mutate(role,operationId,{kind:'call',id,profile,turns,endMessage},()=>{
      if(new Set(turns.map(turn=>turn.id)).size!==turns.length||turns.some(({id,profile})=>
        (profile.id!==undefined&&profile.id!==id)||!['user','char'].includes(profile.author as string)))
        return fail(400,'business_invalid_call_turns');
      if(this.db.prepare('SELECT 1 FROM call_sessions WHERE id=?').get(id))return fail(409,'business_call_exists');
      if((profile.id!==undefined&&profile.id!==id)||(profile.role!==undefined&&profile.role!==role)||Object.hasOwn(profile,'turns'))
        return fail(400,'business_call_identity_mismatch');
      if(endMessage){
        if(endMessage.id!==id||endMessage.profile.kind!=='voiceCall'||endMessage.profile.author!=='user'
          ||(endMessage.profile.id!==undefined&&endMessage.profile.id!==id)
          ||(endMessage.profile.role!==undefined&&endMessage.profile.role!==role))return fail(400,'business_call_end_mismatch');
        this.insertMessage(role,id,this.nextOrdinal('messages',role),0,{...endMessage.profile,role,id},null,null);
      }
      const existing=this.db.prepare("SELECT id FROM messages WHERE role_id=? AND id=? AND deleted=0 AND json_extract(payload,'$.kind')='voiceCall'")
        .get(role,id);
      this.insertCall(role,id,this.nextOrdinal('call_sessions',role),{...profile,role,id},
        turns.map((turn,ordinal)=>({id:turn.id,ordinal,payload:turn.profile,legacyId:stringOrNull(turn.profile.id)})),
        existing?id:null,null,null);
      return this.call(this.db.prepare('SELECT * FROM call_sessions WHERE id=?').get(id) as CallRow);
    });
  }
}
