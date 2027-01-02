import type {DatabaseSync} from 'node:sqlite';
import {chatId} from './chat-timeline.ts';
import {fail,messageParts,userBubbles} from '../contracts.ts';
export {messageParts} from '../contracts.ts';
import {recentOrderPriceIntent} from '../policy/order-price.ts';
import {hasAccountHistory} from './account-history.ts';
import {canWithdraw,quotePreview} from './chat-actions.ts';
import {record,validId} from './conversation-import.ts';

export type ChatRef={id:string;bubbleId?:string;archived?:true;attemptId?:string;revision:number;author:string;withdrawable:boolean;preview:string};
export type ChatEntry={deliveryId?:string;bubbleIds?:string[];role:'user'|'assistant';text:string;bubbleParts?:string[];ref?:ChatRef;withdrawn?:true};
export type OrderPriceTool='read_shopping_orders'|'read_takeout_orders';
type OrderPrice={tool:OrderPriceTool;title:string;cents:number;verify:()=>boolean};
export type LocalMemoryRef={call:string|null;id:string;revision:number};
export type SummaryBoundary={ordinal:number;bubble:number;id:string};
type HistoryQuery={keyword:string;sender?:'user'|'character';from?:number;until?:number};
type HistoryHit={ref:ChatRef;time:string|null;offset:number};
export type ChatContext={spaceProfile?:string;summary?:string;dialogueReview?:string;history:ChatEntry[];historyLimited?:true;hasEarlierTurn?:true;current:ChatRef;currentIds?:string[];currentParts?:string[];quotes:(ChatRef|null)[];
  searchHistory?:(query:HistoryQuery)=>HistoryHit[];
  recentOrderPrice?:(allowed:(tool:OrderPriceTool)=>boolean,visible?:ReadonlyMap<string,ChatRef>)=>OrderPrice|undefined;
  localMemoryRefs?:ReadonlyMap<string,LocalMemoryRef>;
  localMemories?:(submitted:readonly string[])=>string[];verify?:()=>boolean};
type Row={id:string;revision:number;ordinal:number;payload:string;attempt_id?:string|null;source_ordinal?:number|null};

function reference(row:Row,message:Record<string,unknown>,archived=false):ChatRef{
  return {id:row.id,revision:row.revision,author:String(message.author),
    ...(archived?{archived:true}:row.attempt_id?{attemptId:row.attempt_id}:{}),
    withdrawable:!archived&&row.source_ordinal===null&&message.author==='char'&&canWithdraw(message),
    preview:quotePreview(message)};
}

function dialogueSource(db:DatabaseSync){
  const event=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='wake_runs'").get()
    ? "AND NOT EXISTS (SELECT 1 FROM wake_runs w WHERE w.role=messages.role_id AND w.message_id=messages.id AND json_extract(w.snapshot,'$.kind')='event')" : '';
  const conversation=`role_id=? AND deleted=0 AND replaced_by_attempt IS NULL
    AND author IN ('user','char','assistant') ${event}`;
  const active=`source_ordinal IS NULL AND ${conversation}`;
  const archive=hasAccountHistory(db);
  // Local pages can retain read-only imports in messages. Never use these as
  // a turn source, local memory, or withdrawal target. Account archives stay separate.
  const dialogue=archive?active:conversation;
  const live=db.prepare(`SELECT id,ordinal,revision,payload,attempt_id,source_ordinal FROM messages
    WHERE ${dialogue} AND id=? AND ordinal<?`);
  const calls=`FROM call_sessions c JOIN call_turns t ON c.id=t.call_id
    WHERE c.role_id=? AND c.source_ordinal IS NULL AND t.author IN ('user','char','assistant')
    AND (? IS NULL OR t.created_at<=?) AND NOT COALESCE(json_extract(t.payload,'$.revoked'),0)`;

  return {active,archive,dialogue,live,calls};
}

// Use the same chat boundary as regeneration. Calls, summaries and notices
// are never searchable. Only the selected message part can become a quote.
function historyHits(db:DatabaseSync,role:string,ordinal:number,{active,archive}:ReturnType<typeof dialogueSource>,query:HistoryQuery){
  const keyword=query.keyword.trim().toLowerCase();
  const hits:HistoryHit[]=[];
  if(!keyword)return hits;
  // Project only dialogue fields. A photo, file or voice attachment can be
  // much larger than its caption and must never enter the search result.
  const fields=`id,revision,json_extract(payload,'$.text') AS text,
    json_extract(payload,'$.author') AS sender,json_extract(payload,'$.createdAt') AS stamp,
    json_extract(payload,'$.bubbleParts','$.bubbleIds','$.kind','$.voiceCaption') AS parts,
    NOT (coalesce(json_extract(payload,'$.replyToId'),'')<>'' OR coalesce(json_extract(payload,'$.transferCents'),0)>0
      OR json_type(payload,'$.photo') IS 'text' OR json_type(payload,'$.recording.base64') IS 'text'
      OR json_type(payload,'$.generatedVoice.base64') IS 'text' OR coalesce(json_extract(payload,'$.imageExpired'),0)
      OR coalesce(json_extract(payload,'$.importOrigin.kind'),'') IN ('image','sticker','voice')) AS plain`;
  const eligible=`NOT coalesce(json_extract(payload,'$.revoked'),0)
    AND json_extract(payload,'$.shopOrderId') IS NULL
    AND json_extract(payload,'$.author') IN ('user','char','assistant')
    AND coalesce(json_extract(payload,'$.kind'),'text') IN ('text','voiceMessage','proactive')
    AND json_type(payload,'$.text')='text'
    AND instr(lower(json_extract(payload,'$.text')),?)>0`;
  // SQLite lower folds ASCII only. Leave other cased letters to JS.
  const rest=keyword.replace(/[a-z]/gu,'');
  const needle=rest.toUpperCase()===rest?keyword:'';
  const rows=db.prepare(`SELECT ${fields},attempt_id FROM messages
    WHERE ${active} AND ordinal<? AND ${eligible} ORDER BY ordinal DESC,bubble DESC,id DESC`);
  const older=archive&&db.prepare(`SELECT ${fields} FROM account_history_messages
    WHERE role_id=? AND ${eligible} ORDER BY ordinal DESC,bubble DESC,id DESC`);
  for(const old of [false,true]){
    if(old&&!older)break;
    for(const row of old&&older?older.iterate(role,needle):rows.iterate(role,ordinal,needle)){
      if(query.sender&&query.sender!==(row.sender==='user'?'user':'character'))continue;
      const stamp=typeof row.stamp==='string'?Date.parse(row.stamp):Number(row.stamp??NaN);
      const dated=Number.isSafeInteger(stamp)&&Math.abs(stamp)<=8640000000000000;
      if(query.from!==undefined&&(!dated||stamp<query.from)||query.until!==undefined&&(!dated||stamp>=query.until))continue;
      const [bubbleParts,bubbleIds,kind,voiceCaption]=JSON.parse(String(row.parts));
      const body=String(row.text);
      let parts=old?(row.plain?userBubbles(body,bubbleParts):[body]):messageParts({text:body,bubbleParts,kind,voiceCaption});
      if(old&&parts.length>1){
        // Imported IDs predate uniqueness checks. Never issue an ambiguous
        // part reference or invent one that the stored message cannot resolve.
        const ids=parts.map((_,i)=>bubbleIds?.[i]??'part-'+i);
        if(new Set(ids).size!==ids.length||ids.some(id=>!validId(id))||
          !parts.some(part=>part.toLowerCase().includes(keyword)))parts=[body];
      }
      for(const [i,text] of parts.entries()){
        const offset=text.toLowerCase().indexOf(keyword);
        if(offset<0)continue;
        // The transcript is a model-only continuation of the stored caption.
        // Only plain archive cards render individually addressable bubbles.
        const separate=parts.length>1&&i<bubbleParts.length;
        const bubbleId=separate?bubbleIds?.[i]??'part-'+i:undefined;
        if(bubbleId!==undefined&&!validId(bubbleId))continue;
        const ref:ChatRef={id:String(row.id),revision:Number(row.revision),author:String(row.sender),
          ...(old?{archived:true}:row.attempt_id?{attemptId:String(row.attempt_id)}:{}),
          withdrawable:false,preview:separate?text:body,...(bubbleId&&{bubbleId})};
        hits.push({ref,offset:separate?offset:body.toLowerCase().indexOf(keyword),time:dated?new Date(stamp).toISOString():null});
        if(hits.length===4)return hits;
        if(!separate)break;
      }
    }
  }
  return hits;
}

function dialogueWindow(db:DatabaseSync,role:string,ordinal:number,stamp:number|null,history:number|undefined,
    inputLimit:number,{archive,dialogue,live,calls}:ReturnType<typeof dialogueSource>,after?:SummaryBoundary){
  // Sort lightweight keys so large media payloads stay out of SQLite's sort buffer.
  // A regenerated reply can only see the conversation as of its own user message.
  function* previous(){
    const keys=db.prepare(`SELECT id,NULL AS call,
        (SELECT sent_at FROM chat_entries WHERE chat_id=? AND entry_id=messages.entry_id) AS stamp,
        0 AS by_call,ordinal,bubble,source_ordinal IS NOT NULL AS imported FROM conversation_parts messages
      WHERE ${dialogue} AND ordinal<? ${after?'AND source_ordinal IS NULL AND (ordinal,bubble,id)>(?,?,?)':''}
      UNION ALL SELECT t.id,c.id,COALESCE(t.created_at,0),1,c.ordinal,t.ordinal,0
        ${calls}
      ORDER BY imported,stamp DESC,by_call DESC,ordinal DESC,bubble DESC,id DESC`);
    const call=db.prepare('SELECT payload FROM call_turns WHERE call_id=? AND id=?');
    for(const key of keys.iterate(chatId(role),role,ordinal,...(after?[after.ordinal,after.bubble,after.id]:[]),role,stamp,stamp)){
      const row=(key.call===null?live.get(role,key.id,ordinal):call.get(key.call,key.id)) as Row;
      yield {row,old:false,isCall:key.call!==null};
    }
    if(archive&&!after){
      const older=db.prepare(`SELECT id,ordinal,revision,payload FROM account_history_messages
        WHERE role_id=? ORDER BY ordinal DESC,bubble DESC,id DESC`);
      for(const row of older.iterate(role))yield {row:row as Row,old:true,isCall:false};
    }
  }

  const rows:ChatEntry[]=[];
  let needed=history??12,bytes=0,complete=0,openReply=false,hasEarlierTurn=false;
  if(needed>0)for(const {row,old,isCall} of previous()){
    const item=JSON.parse(row.payload);
    if(!['user','assistant','char'].includes(item.author))continue;
    const author=item.author==='user'?'user':'assistant';
    const closesReply=author==='user'&&openReply;
    if(item.revoked){
      if(closesReply){needed--;openReply=false;}
      rows.push({role:author,text:'',withdrawn:true});
      bytes+=12;
    }else{
      const transfer=!isCall&&item.kind==='transfer'&&Number.isSafeInteger(item.transferCents)&&item.transferCents>0;
      if(!transfer&&item.kind&&!['text','voiceMessage','proactive'].includes(item.kind)||typeof item.text!=='string'||!item.text)continue;
      let content=item.text;
      if(transfer){
        const note=item.transferNote;
        if(typeof note==='string'&&note.trim()&&!content.endsWith('\n'+note))content+='\n'+note;
        content=(author==='user'?'User sent the character':'Character sent the user')+
          ' an in-app transfer ('+item.transferCents+' cents). Card text:\n'+content;
      }
      // Notices next to the first included message do not consume an extra turn.
      if(!needed){hasEarlierTurn=true;break;}
      openReply=author==='assistant';
      rows.push({role:author,text:content,...(!isCall&&item.kind==='proactive'&&item.deliveryId&&{deliveryId:item.deliveryId}),
        ...(author==='user'&&!isCall&&item.bubbleParts&&{bubbleParts:messageParts(item),...(item.bubbleIds&&{bubbleIds:item.bubbleIds})}),...(!isCall&&{ref:reference(row,item,old)})});
      if(author==='user')needed--;
      bytes+=Buffer.byteLength(content)+12;
    }
    // The browser's per-item transport limit does not determine turn boundaries.
    // A backwards scan can hit the byte ceiling mid-reply. Discard that whole
    // unfinished turn, keeping newer turns and any adjacent withdrawal notices.
    if(bytes>inputLimit){rows.length=complete;break;}
    if(item.revoked?closesReply||complete===rows.length-1:author==='user')complete=rows.length;
  }
  return {rows,hasEarlierTurn,bytes};
}

// Keep a send atomic while fitting the request. Only author and text go on the wire.
export function contactBubbles(author:string,parts:string[]){
  return parts.map((text,i)=>{
    const row={author,text};
    if(i)Object.defineProperty(row,'continuation',{value:true});
    return row;
  });
}

// Refusals, recall and worldbook depth still apply to the complete saved send.
export function contactSources(history:readonly {author:string;text:string}[]){
  const sources:{author:string;text:string}[]=[];
  for(const row of history){
    const last=sources.at(-1);
    if(last&&'continuation' in row)last.text+='\n'+row.text;
    else sources.push({author:row.author,text:row.text});
  }
  return sources;
}

// A wake has no new user message. Read completed turns without inventing a source or granting reply actions.
export function contactHistory(db:DatabaseSync,role:string,turns:number,before=Number.MAX_SAFE_INTEGER){
  if(!turns)return [];
  const {rows}=dialogueWindow(db,role,before,null,turns,32000,dialogueSource(db));
  let prior:string|undefined;
  return rows.reverse().filter(entry=>!entry.withdrawn).flatMap(entry=>{
    const bubbles=contactBubbles(entry.role==='user'?'user':'char',userBubbles(entry.text,entry.bubbleParts));
    if(entry.deliveryId&&prior===entry.deliveryId)Object.defineProperty(bubbles[0],'continuation',{value:true});
    prior=entry.deliveryId;
    return bubbles;
  });
}

export function chatContext(db:DatabaseSync,source:{role:string;id:string},turnId:string,text:string,
    history:number|undefined,inputLimit=Infinity,after?:SummaryBoundary):ChatContext{
  const {role,id}=source;
  const sourceRows=dialogueSource(db);
  const {active,archive,live,calls}=sourceRows;
  const currentSource=db.prepare(`SELECT id,ordinal,revision,payload,attempt_id,source_ordinal FROM messages
    WHERE ${active} AND id=? AND author='user' AND turn_id=? AND json_extract(payload,'$.text')=?
    AND NOT COALESCE(json_extract(payload,'$.revoked'),0)`);
  const current=currentSource.get(role,id,turnId,text) as Row|undefined;
  if(!current)return fail(409,'business_message_source_mismatch');
  const {ordinal}=current;
  const message=JSON.parse(current.payload);
  const archived=archive&&db.prepare('SELECT id,ordinal,revision,payload FROM account_history_messages WHERE role_id=? AND id=?');
  const quotes:(ChatRef|null)[]=[];
  for(const quote of Array.isArray(message.quotes)?message.quotes:[]){
    if(!record(quote)||!validId(quote.id))continue;
    const old=quote.archived===true;
    const row=(old?archived&&archived.get(role,quote.id):live.get(role,quote.id,current.ordinal)) as Row|undefined;
    const item=row&&JSON.parse(row.payload);
    if(row&&quote.bubbleId!==undefined){
      const part=Array.isArray(item.bubbleParts)&&typeof quote.bubbleId==='string'?
        item.bubbleParts.findIndex((_:unknown,i:number)=>(item.bubbleIds?.[i]??'part-'+i)===quote.bubbleId):-1;
      quotes.push(part>=0&&!item.revoked&&typeof quote.bubbleId==='string'&&(old||quote.attemptId===(row.attempt_id??undefined))?
        {...reference(row,item,old),bubbleId:quote.bubbleId,preview:item.bubbleParts[part]}:null);
      continue;
    }
    quotes.push(row&&!item.revoked&&['user','char','assistant'].includes(item.author)&&
      (old||quote.attemptId===(row.attempt_id??undefined))?reference(row,item,old):null);
  }

  const stamp=Number.isFinite(message.createdAt)?message.createdAt:null;
  const {rows,hasEarlierTurn,bytes}=dialogueWindow(db,role,ordinal,stamp,history,inputLimit,sourceRows,after);
  const result:ChatContext={current:reference(current,message),...(message.bubbleIds&&{currentIds:message.bubbleIds}),...(message.bubbleParts&&{currentParts:messageParts(message)}),history:rows.reverse(),quotes,...(hasEarlierTurn&&{hasEarlierTurn:true}),...(bytes>inputLimit&&{historyLimited:true})};
  const refs=[result.current,...rows.map(item=>item.ref),...quotes].filter((ref):ref is ChatRef=>!!ref);
  result.searchHistory=query=>{
    const hits=historyHits(db,role,ordinal,sourceRows,query);
    // Pin out-of-window sources through dispatch, delivery and receipt redemption.
    refs.push(...hits.map(hit=>hit.ref));
    return hits;
  };
  // Only the submitted subset is eligible, including on hosts without MemoryService.
  // Pin the backing record so a later edit, withdrawal or permission change invalidates the send.
  const memoryRefs=new Map<string,LocalMemoryRef>();
  result.localMemoryRefs=memoryRefs;
  function memorySources(values:readonly string[]){
    const matches=new Map<string,LocalMemoryRef>();
    if(!values.length)return matches;
    const local=db.prepare("SELECT 1 FROM sqlite_temp_schema WHERE name='account_memory_scope'").get()?
      db.prepare("SELECT json_extract(value,'$.recallRole') AS flag FROM memory_settings WHERE role_id=?").get(role)?.flag:undefined;
    if(!(local??db.prepare(`SELECT 1 FROM app_records WHERE domain='remaining-app' AND id='settings'
        AND deleted=0 AND json_type(payload,'$.behavior0')='true'`).get()))return matches;
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_settings'").get()&&
        !db.prepare(`SELECT 1 FROM memory_settings s JOIN memory_runtime_registry r ON r.role_id=s.role_id
          WHERE s.role_id=? AND ${db.prepare("SELECT 1 FROM sqlite_temp_schema WHERE name='account_memory_scope'").get()?'1':'r.archived=0'} AND json_type(s.value,'$.read')='true'`).get(role))return matches;
    const rows=db.prepare(`WITH requested AS (SELECT value FROM json_each(?))
      SELECT id,NULL AS call,revision,json_extract(payload,'$.text') AS text
        FROM messages WHERE ${active} AND ordinal<? AND NOT COALESCE(json_extract(payload,'$.revoked'),0)
        AND json_type(payload,'$.remembered')='true' AND json_extract(payload,'$.text') IN requested
      UNION ALL SELECT t.id,c.id,c.revision,json_extract(t.payload,'$.text') ${calls}
        AND json_type(t.payload,'$.remembered')='true' AND json_extract(t.payload,'$.text') IN requested`);
    for(const row of rows.iterate(JSON.stringify(values),role,ordinal,role,stamp,stamp)){
      if(typeof row.text==='string'&&!matches.has(row.text))
        matches.set(row.text,{call:row.call as string|null,id:String(row.id),revision:Number(row.revision)});
      if(matches.size===values.length)break;
    }
    return matches;
  }
  result.localMemories=submitted=>{
    const values=submitted.filter(value=>value&&value.length<=500).slice(-12);
    const matches=memorySources(values);
    for(const [value,key] of matches)memoryRefs.set(value,key);
    return values.filter(value=>matches.has(value));
  };

  const changeStamp=db.prepare('SELECT total_changes() AS writes,data_version FROM pragma_data_version');
  let seen=JSON.stringify(changeStamp.get());
  result.verify=()=>{
    const now=JSON.stringify(changeStamp.get());
    if(seen===now)return true;
    if(memoryRefs.size){
      const fresh=memorySources([...memoryRefs.keys()]);
      for(const [value,key] of memoryRefs){
        const row=fresh.get(value);
        if(!row||row.id!==key.id||row.call!==key.call||row.revision!==key.revision)return false;
      }
    }
    const same=db.prepare('SELECT 1 FROM messages WHERE role_id=? AND id=? AND revision=? AND deleted=0 AND replaced_by_attempt IS NULL');
    const sameArchive=archive&&db.prepare('SELECT 1 FROM account_history_messages WHERE role_id=? AND id=? AND revision=?');
    for(const ref of refs){
      const check=ref.archived?sameArchive:same;
      if(!check||!check.get(role,ref.id,ref.revision))return false;
    }
    seen=now;
    return true;
  };
  const verifyContext=result.verify;
  result.recentOrderPrice=(allowed,visible)=>{
    const input={current:{text},history:rows};
    if(!recentOrderPriceIntent(input))return;
    const start=rows.findLastIndex(m=>m.role==='user'),prior=rows[start]?.ref;
    if(!prior||prior.archived||rows.slice(start).some(m=>!m.ref||m.ref.archived||m.withdrawn))return;
    const included=visible&&new Set(Array.from(visible.values(),ref=>ref.id));
    if(included&&!included.has(prior.id))return;
    // Bind the only visible card to the preceding live user turn. Never search by title.
    const card=db.prepare(`SELECT c.id,c.revision,c.payload,u.turn_id FROM messages u
      JOIN messages c ON c.role_id=u.role_id AND c.ordinal>u.ordinal AND c.ordinal<?
      WHERE u.role_id=? AND u.id=? AND u.author='user' AND u.revision=? AND u.source_ordinal IS NULL
        AND u.deleted=0 AND u.replaced_by_attempt IS NULL AND NOT coalesce(json_extract(u.payload,'$.revoked'),0)
        AND (c.author='user' OR json_type(c.payload,'$.shopOrderId') IS NOT NULL
          OR json_type(c.payload,'$.deliveryOrderId') IS NOT NULL)
        AND coalesce(json_extract(c.payload,'$.kind'),'') NOT IN ('shopArrived','deliveryArrived')
        AND c.deleted=0 AND c.replaced_by_attempt IS NULL AND c.source_ordinal IS NULL
        AND NOT coalesce(json_extract(c.payload,'$.revoked'),0) LIMIT 2`);
    const lookup=()=>{
      if(!verifyContext()||currentSource.get(role,id,turnId,text)?.revision!==current.revision)return;
      const [row,other]=card.all(ordinal,role,prior.id,prior.revision);
      if(!row||other||!validId(row.turn_id))return;
      const ref=rows.slice(start+1).find(m=>m.ref?.id===row.id)?.ref;
      if(!ref||ref.author!=='char'||ref.revision!==row.revision||included&&!included.has(ref.id))return;
      if(quotes.some(quote=>quote?.id!==ref.id||quote.archived||quote.revision!==ref.revision))return;
      const item=JSON.parse(String(row.payload)),shop=!!item.shopOrderId;
      const orderId='gift-'+row.turn_id,domain=shop?'shopping':'takeout';
      if(shop===!!item.deliveryOrderId||(shop?item.shopOrderId:item.deliveryOrderId)!==orderId)return;
      const title=typeof item.text==='string'&&item.text.match(/^送给你的(?:礼物|模拟订单) · (.+)$/u)?.[1];
      if(!title)return;
      // A normal turn window may omit old dialogue. Never infer consent from
      // a single isolated turn or a partial history cut by the byte budget.
      const giftRequest=shop&&hasEarlierTurn&&bytes<=inputLimit&&rows.slice(0,start).some(m=>
        m.role==='user'&&m.ref&&!m.ref.archived&&(!included||included.has(m.ref.id)))?rows[start]!.text:undefined;
      if(!title.trim()||title.length>80||!recentOrderPriceIntent(input,{title,truncated:hasEarlierTurn||bytes>inputLimit,giftRequest}))return;
      const tool:OrderPriceTool=shop?'read_shopping_orders':'read_takeout_orders';
      if((shop&&/外卖|\bmeal\b/iu.test(text))||!allowed(tool))return;
      const orderRow=db.prepare('SELECT payload,revision FROM orders WHERE id=? AND role_id=? AND domain=? AND deleted=0').get(orderId,role,domain);
      if(!orderRow)return;
      const order=JSON.parse(String(orderRow.payload));
      if(order?.id!==orderId||order.roleId!==role||order.payment!=='character'||order.recipientId!=='user'||order.roleFunds?.role!==role)return;
      const lines=shop?order.lines:order.items;
      if(!Array.isArray(lines)||lines.length!==1||!lines[0])return;
      const line=lines[0];
      if((shop?line.title:line.name)!==title)return;
      if(shop?line.qty!==1||!Number.isSafeInteger(order.arrivesAt)||
        order.status!==undefined&&!['shipping','shipped','arrived'].includes(order.status):
        line.quantity!==1||!['delivering','completed'].includes(order.status)||!Number.isFinite(order.total)||
        ![line.price,order.fee,order.packing].every(x=>Number.isFinite(x)&&x>=0)||
        Math.round((line.price+order.fee+order.packing)*100)!==Math.round(order.total*100))return;
      const cents=shop?line.cents:Math.round(order.total*100);
      if(!Number.isSafeInteger(cents)||cents<=0||order.roleFunds.delta!==-cents)return;
      return {tool,title,cents,revision:orderRow.revision};
    };
    const price=lookup();
    if(!price)return;
    const {tool,title,cents,revision}=price;
    return {tool,title,cents,verify:()=>{
      const now=lookup();
      return now?.tool===tool&&now.title===title&&now.cents===cents&&now.revision===revision;
    }};
  };
  return result;
}
