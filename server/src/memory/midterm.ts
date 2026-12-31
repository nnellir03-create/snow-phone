import {isDeepStrictEqual} from 'node:util';
import {ContextBuilder} from '../context.ts';
import {memoryPromptsV1} from '../prompts.ts';
import {fail,type Message} from '../contracts.ts';
import {memoryPrivacyBoundary} from '../core/tool-selection.ts';
import type {MemoryWriter} from './jobs.ts';
import {corrected,dialogueScope,rankMidterm,recalledPhrase} from './midterm-match.ts';
import {detachedReply,validOriginals} from './source-window.ts';

const week=168*3600000;
type Row={id:string;revision:number;turn:string|null;author:string;text:string;createdAt:number;blocked:number;shopOrderId:string|null};
export type MidtermInput={recent:readonly string[];utcOffsetMinutes?:number;timeAllowed?:()=>boolean};
export type DialogueRef=Pick<Row,'id'|'revision'>;
export type MidtermRead={sources?:DialogueRef[];texts:readonly string[];tokens:number;verify:()=>void};

// Match a topic only in the dialogue already selected for this request.
// A simulated order label corroborates the subject of a gift request, never
// payment, delivery or permission. Browser-created cards can lack a turn ID.
function visibleTopic(dialogue:readonly Message[],items:Row[],window:Row[],index:number):Row[]|undefined{
  const user=items[index];
  const at=dialogue.findIndex(m=>m.role==='user'&&m.content===user.text);
  if(at<0)return;
  if(!/[？?吗呢啥哪]|什么|怎么|是否/u.test(user.text))return [user];
  if(!/(?:愿意|能|可以|请).{0,32}送(?:给)?我/u.test(user.text))return;
  for(let j=at+1;dialogue[j]?.role==='assistant';j++){
    const content=dialogue[j].content;
    const title=content.match(/^送给你的(?:礼物|模拟订单) · (.{2,})$/u)?.[1];
    if(!title||!user.text.includes(title))continue;
    for(let k=index-1;k>=0&&items[k].author!=='user';k--){
      const card=items[k];
      if(card.text!==content)continue;
      if(!user.turn)continue;
      if(card.turn===user.turn||(!card.turn&&card.shopOrderId==='gift-'+user.turn&&window[window.indexOf(user)-1]===card))
        return [user,card];
    }
  }
}

// Work only from live, server-owned messages. Receipted sources stay under OB's
// visibility policy, including after a memory is hidden, archived or corrected.
export async function readMidterm(writer:MemoryWriter,role:string,message:string,text:string,input:MidtermInput,
  context:Parameters<ContextBuilder['addMidterm']>[0],budget:number,count:number,
  candidates:Parameters<ContextBuilder['addCharacterMemories']>[1],
  rerank?:(texts:string[],lexical:number[],check:()=>void)=>Promise<number[]>):Promise<MidtermRead|undefined>{
  if(memoryPrivacyBoundary(text))return;
  const phrase=recalledPhrase(text);
  if(phrase?.refused)return;
  const weights=writer.permissions(role).value.hybrid;
  const lexical=!weights?.enabled||weights.lexical>0;
  if(!lexical&&!rerank)return;
  const longTerm=new Set(candidates.map(row=>row.content));
  const excerpts=[...longTerm].filter(content=>content.trim());
  const db=writer.db,now=Date.now();
  const source=db.prepare('SELECT ordinal,created_at FROM messages WHERE role_id=? AND id=?').get(role,message);
  if(!source||typeof source.created_at!=='number')return;
  const end=Math.min(now,source.created_at);
  // Retain excluded turn IDs without their text. A same-turn paraphrase cannot
  // turn an archived or promoted message into a native midterm memory.
  const promoted=writer.promotedSourceSql();
  const sql=dialogueSql(writer,promoted);
  const params=[role,role,source.ordinal];
  // Eligibility uses the full source turn. Only the excerpt has a seven-day cutoff.
  const windowRows=db.prepare(sql+` AND (created_at BETWEEN ? AND ? OR turn_id IN (
    SELECT turn_id FROM messages WHERE role_id=? AND ordinal<? AND source_ordinal IS NULL
    AND created_at BETWEEN ? AND ? AND turn_id IS NOT NULL)) ORDER BY ordinal DESC,bubble DESC,id DESC`);
  const readWindow=()=>windowRows.all(...params,now-week,end,role,source.ordinal,now-week,end) as Row[];
  const filterWindow=(rows:Row[])=>{
    const blocked=new Set<string>();
    return rows.filter(row=>{
      if(!row.text.trim()){
        if(row.author==='user'&&row.turn)blocked.add(row.turn);
        return false;
      }
      // A reply in the same exchange can consume the only slot for a verbatim
      // long-term hit even if it paraphrases the original instead of quoting it.
      if(row.blocked||memoryPrivacyBoundary(row.text)||longTerm.has(row.text)){
        if(row.turn)blocked.add(row.turn);
        return false;
      }
      return typeof row.createdAt==='number'&&row.createdAt>=now-week&&row.createdAt<=end&&
        Buffer.byteLength(row.text)<=budget*0.4&&!excerpts.some(content=>row.text.includes(content));
    }).filter(row=>!row.turn||!blocked.has(row.turn));
  };
  const rows=readWindow(),eligible=filterWindow(rows);
  const check=db.prepare(sql+' AND (turn_id=? OR id=?) ORDER BY ordinal DESC,bubble DESC,id DESC');
  const stamp=db.prepare('SELECT total_changes() AS writes,data_version FROM pragma_data_version');
  let seen=stamp.get();
  const visible=context.messages.slice(context.dialogueStart??0,-(context.currentCount??1));
  const sources=context.dialogueSources;
  const dialogue=sources?visible.flatMap(m=>sources.get(m)??[]):visible;
  const select=(items:Row[],window:Row[])=>{
    let topic:Row[]|undefined;
    const scope=dialogueScope(text,items,Date.now(),input.utcOffsetMinutes,index=>{
      topic=visibleTopic(dialogue,items,window,index);
      return !!topic;
    },input.recent);
    if(scope===false)return;
    const pool=scope?scope.allowed.map(i=>items[i]):items;
    // A missing predicate can still have a concrete lexical anchor.
    // Generic question words alone must not identify another event.
    const candidates=scope?.sources.length?scope.sources.map(i=>items[i]):
      rankMidterm(text,input.recent,pool,now,input.utcOffsetMinutes).map(i=>pool[i])
        .filter(row=>!scope||scope.focus.some(word=>row.text.normalize('NFKC').toLowerCase().includes(word)));
    const timeline=scope?scope.timeline.map(i=>items[i]):items;
    return {pool,candidates,topic,scoped:!!scope,timeline};
  };
  const initial=select(eligible,rows);
  if(!initial)return;
  const {pool,candidates:matches,scoped}=initial;
  const positionsInPool=new Map(pool.map((row,i)=>[row,i]));
  let order=lexical?matches.map(row=>positionsInPool.get(row)!):[];
  if(rerank&&pool.length){
    const existing=context.messages.map(m=>m.content).join('\n');
    const absent=pool.flatMap((r,i)=>existing.includes(r.text)||existing.includes(JSON.stringify(r.text).slice(1,-1))?[]:[i]);
    const positions=new Map(absent.map((id,i)=>[id,i]));
    if(absent.length)try{
      const reranked=await rerank(absent.map(i=>pool[i].text),order.filter(i=>positions.has(i)).map(i=>positions.get(i)!),()=>{
        if(!isDeepStrictEqual(seen,stamp.get()))throw Error('Source revision changed');
      });
      order=reranked.map(i=>absent[i]);
    }catch{/* Keep the original order if the optional encoder is unavailable. */}
    // Never select from a turn which changed while local inference was in flight.
    if(!isDeepStrictEqual(seen,stamp.get()))return;
  }
  // Follow updates before context deduplication. A correction already in
  // view must not cause the older original to be selected in its place.
  if(!order.length)return;
  const {timeline}=initial;
  let selected:ReturnType<typeof corrected<Row>>|undefined;
  function* ranked(){
    for(const index of order){
      selected=corrected(timeline,pool[index],text);
      const latest=selected.chain.at(-1)!;
      if(!phrase?.strict||phrase.literal.test(latest.text.normalize('NFKC')))yield latest;
    }
  }
  // Price the existing OB order on a scratch context, including correction refs.
  // Protect the prefix ending at the last verbatim hit even across unrelated turns.
  const builder=new ContextBuilder();
  const copies=new Set(rows.filter(row=>row.createdAt>=now-week&&row.createdAt<=end&&longTerm.has(row.text)).map(row=>row.text));
  let slots=count,available=budget;
  if(copies.size||candidates.some(row=>row.requested)){
    const preview=()=>({...context,messages:[...context.messages],tokens:{...context.tokens}});
    const {selected}=builder.addCharacterMemories(preview(),candidates,budget,count,memoryPromptsV1.recall);
    const keep=selected.findLastIndex(row=>row.requested||copies.has(row.content))+1;
    if(keep===count)return;
    slots-=keep;
    available-=builder.addCharacterMemories(preview(),selected.slice(0,keep),budget,keep,memoryPromptsV1.recall).tokens;
  }
  const result=builder.addMidterm(context,ranked(),hit=>phrase?.strict?undefined:selected?.companion??(!scoped&&hit.turn?
    eligible.find(other=>other.turn===hit.turn&&(other.author==='user')!==(hit.author==='user')):undefined),budget,slots,available);
  if(!result||!selected)return;
  const hit=result.selected[0];
  const {chain}=selected;
  const evidence=rows.filter(row=>row.id===hit.id||hit.turn&&row.turn===hit.turn);
  let checkedMinute=Math.floor(now/60000);
  const verify=()=>{
    const policy=writer.permissions(role);
    if(!policy.read||policy.value.budget!==budget||policy.value.count!==count||
       input.utcOffsetMinutes!==undefined&&input.timeAllowed&&!input.timeAllowed()||
       result.selected.some(row=>row.createdAt<Date.now()-week))
      return fail(403,'memory_stale');
    const next=stamp.get();
    const changed=!isDeepStrictEqual(next,seen);
    if(changed&&(writer.promotedSourceSql()!==promoted||!isDeepStrictEqual(check.all(...params,hit.turn||null,hit.id),evidence)))
      return fail(403,'memory_stale');
    // Recheck uniqueness on edits and the question's date across midnight.
    const minute=Math.floor(Date.now()/60000);
    if(changed||scoped&&minute!==checkedMinute){
      const window=readWindow(),fresh=filterWindow(window);
      const current=select(fresh,window);
      const source=current?.pool.find(row=>row.id===chain[0].id);
      if(!source||!current||!isDeepStrictEqual(current.topic,initial.topic)||
        scoped&&!isDeepStrictEqual(current.candidates,initial.candidates)||
        !isDeepStrictEqual(corrected(current.timeline,source,text),selected))
        return fail(403,'memory_stale');
    }
    checkedMinute=minute;
    seen=next;
  };
  const ordered=[...result.selected].sort((a,b)=>a.createdAt-b.createdAt||Number(b.author==='user')-Number(a.author==='user'));
  return {sources:ordered.map(({id,revision})=>({id,revision})),texts:result.selected.map(row=>row.text),tokens:result.tokens,verify};
}

function dialogueSql(writer:MemoryWriter,promoted:string){
  return `SELECT id,revision,turn_id AS turn,author,created_at AS createdAt,
    CASE WHEN author IN ('char','assistant') AND source_ordinal IS NULL AND turn_id IS NULL
      AND json_extract(payload,'$.deliveryOrderId') IS NULL THEN json_extract(payload,'$.shopOrderId') END AS shopOrderId,
    CASE WHEN source_ordinal IS NULL AND NOT ${promoted} AND NOT ${detachedReply('messages')}
      AND deleted=0 AND replaced_by_attempt IS NULL AND NOT ${writer.eventSourceSql()}
      AND NOT COALESCE(json_extract(payload,'$.revoked'),0)
      AND COALESCE(json_extract(payload,'$.kind'),'') IN ('','text','voiceMessage')
      AND json_type(payload,'$.text')='text' THEN json_extract(payload,'$.text') ELSE '' END AS text,
    id IN (SELECT origin.value FROM memory_write_records r JOIN json_each(r.sources) origin WHERE r.role_id=?)
      OR EXISTS (SELECT 1 FROM memory_source_map s JOIN memory_jobs j ON j.role_id=s.role_id AND j.id=s.job
        WHERE s.role_id=messages.role_id AND s.message=messages.id AND j.state IN ('review','rejected','failed','dispatched')) AS blocked
    FROM messages WHERE role_id=? AND ordinal<?
      AND author IN ('user','assistant','char')`;
}

export function inspectDialogue(writer:MemoryWriter,role:string,message:string,sources:DialogueRef[]){
  const source=writer.db.prepare('SELECT ordinal FROM messages WHERE role_id=? AND id=? AND deleted=0 AND replaced_by_attempt IS NULL').get(role,message);
  if(!source||!writer.permissions(role).read||!validOriginals(writer,role,sources,{}))return [];
  const read=writer.db.prepare(dialogueSql(writer,writer.promotedSourceSql())+' AND id=?');
  const items=[];
  for(const {id,revision} of sources){
    const row=read.get(role,role,source.ordinal,id) as Row|undefined;
    if(!row||row.revision!==revision||row.blocked||!row.text||row.createdAt<Date.now()-week||memoryPrivacyBoundary(row.text))return [];
    items.push({title:row.author==='user'?'User':'Character',text:row.text});
  }
  return items;
}
