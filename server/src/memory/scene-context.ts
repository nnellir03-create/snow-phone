import type {MemoryWriter} from './jobs.ts';
import {messageParts} from '../business/chat-context.ts';
import {sourceWindow} from './source-window.ts';
import {fallbackTopicKeys,rankMidterm} from './midterm-match.ts';
import {declinesLookup,memoryPrivacyBoundary} from '../core/tool-selection.ts';
import {sceneContextV1} from '../prompts.ts';

export type Scope='moments'|'garden'|'game'|'shopping'|'book'|'invitation';
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase();
const week=7*86400000;

// Only explicitly enabled scene entries. No implicit inheritance from chat.
export function sceneBooks(w:MemoryWriter,role:string,scope:Scope,query:string){
  const books:string[]=[],layout:number[][]=[];
  const eligible=[];
  let bytes=0,limited=false;
  const text=normalize(query);
  for(const row of w.db.prepare('SELECT payload FROM worldbooks WHERE deleted=0 ORDER BY ordinal,id').iterate()){
    const b=JSON.parse(String(row.payload));
    if(b?.enabled!==true||!Array.isArray(b.scenes)||!b.scenes.includes(scope)||!Array.isArray(b.roles)||
      b.roles.length&&!b.roles.includes(role)||!Array.isArray(b.entries)||typeof b.name!=='string'||
      !Number.isFinite(b.budget)||b.budget<=0)continue;
    eligible.push({book:b,title:'【'+b.name+'】',used:0});
  }
  // Preserve priority even when the model window later trims the result.
  let last:typeof eligible[number]|undefined;
  for(const mode of ['always','keyword'])for(const item of eligible){
    const {book:b,title}=item;
    for(const e of b.entries){
      if(e?.enabled!==true||e.mode!==mode||typeof e.content!=='string'||!e.content.trim()||typeof e.name!=='string')continue;
      if(scope==='moments'&&memoryPrivacyBoundary(e.content))continue;
      if(mode==='keyword'&&(!Array.isArray(e.keywords)||!e.keywords.some((k:unknown)=>
        typeof k==='string'&&k.trim()&&text.includes(normalize(k)))))continue;
      const entry='\n'+e.name+'\n'+e.content,cost=Buffer.byteLength(entry);
      const heading=last===item?0:Buffer.byteLength(title);
      const extra=cost+heading+(heading&&books.length?2:0);
      const charge=Math.ceil(heading/3)+Math.ceil(cost/3);
      if(item.used+charge>b.budget||bytes+extra>768){limited=true;continue}
      if(last!==item){
        books.push(title);
        layout.push([title.length]);
        last=item;
      }
      bytes+=extra;
      item.used+=charge;
      books[books.length-1]+=entry;
      layout[layout.length-1].push(entry.length);
    }
  }
  return {worldbook:books.join('\n\n')||undefined,worldbookLayout:layout,worldbookLimited:limited};
}

// Normalize a retrieval copy only. Neither the game input nor the evidence is edited.
export function barText(text:string){
  return text.normalize('NFKC').replace(/[’‘]/gu,"'").replace(/\s+/gu,' ')
    .replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu,'').trim();
}

// Match the entire assertion. Punctuation alone is never evidence that the
// rest of a private record is about this person. Unknown continuations fail closed.
function directEventEnd(raw:string,language:'zh'|'en',source:'chat'|'memory'){
  // Only a terminal channel label matching the actual source can follow
  // the assertion. Capitalization or a hyphen alone never proves a label.
  const label=source==='chat'?/ (?:[A-Z]+-)?CHAT$/u:/ (?:[A-Z]+-)?MEM(?:ORY)?$/u;
  if(/\b(?:no|not|never|false|cancelled|retracted|incorrect)\b/iu.test(raw))return false;
  const tail=raw.replace(label,'');
  if(!tail||/^[.。!]$/u.test(tail))return true;
  const statement=tail.replace(/[.。!]$/u,'');
  if(language==='zh'){
    const date=statement.replace(/^(?:是|在|为|于|定在|安排在|:)\s*/u,'').trim();
    return /^(?:今天|明天|昨天|后天|前天|(?:本|下|上)?周[一二三四五六日天]|(?:\d{4}年)?[\d一二三四五六七八九十]{1,2}月(?:[\d一二三四五六七八九十廿]{1,3}[日号])?|\d{4}-\d{2}-\d{2})$/u.test(date);
  }
  if(!/^[ :]/u.test(statement))return false;
  const date=statement.toLowerCase().replace(/^: */u,'').trim()
    .replace(/^(?:is|was|will be|falls|starts|begins|happens|takes place) /u,'')
    .replace(/^(?:on|in|at) /u,'');
  if(/^(?:yesterday|today|tomorrow|\d{4}-\d{2}-\d{2}|(?:(?:this|next|last) )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))$/u.test(date))return true;
  const months='january february march april may june july august september october november december'.split(' ');
  const parts=date.replace(/,? \d{4}$/u,'').split(' ');
  const day=(s:string)=>/^\d{1,2}(?:st|nd|rd|th)?$/u.test(s);
  return parts.length===1?months.includes(parts[0]):parts.length===2&&(
    months.includes(parts[0])&&day(parts[1])||day(parts[0])&&months.includes(parts[1]));
}

// Accept direct statements of ownership. Unknown questions must not fall back
// to a bag of words: the complete private record would be sent to the model.
function barSubjects(query:string,terms:string[]):(text:string,source:'chat'|'memory')=>boolean{
  const fold=(s:string)=>barText(s).toLowerCase();
  const original=fold(query).replace(/[\s?。!.]+$/u,'');
  const han=original.match(/^(\p{Script=Han}+?)的(\p{Script=Han}+)$/u);
  const compact=/^\p{Script=Han}+$/u.test(original);
  const last=terms.at(-1);
  if(han||compact&&last&&original.endsWith(last)&&original!==last){
    const owner=han?han[1]:original.slice(0,-last!.length);
    const topic=han?han[2].replace(/(?:是)?(?:什么时候|哪天|几号|多少|是什么|在哪儿|在哪里)$/u,''):last!;
    return (text,source)=>{
      const value=fold(text);
      const prefix=value.startsWith(owner+'的')?owner+'的':owner;
      if(!topic||!value.startsWith(prefix+topic)||value.indexOf(topic)!==value.lastIndexOf(topic))return false;
      return directEventEnd(barText(text).slice(prefix.length+topic.length),'zh',source);
    };
  }

  const possessive=original.match(/([\p{Script=Latin}]+(?:'\p{Script=Latin}+)*)'s\s+(.+)$/u);
  const of=original.match(/(.+)\s+of\s+(\p{Script=Latin}+(?:'\p{Script=Latin}+)*)$/u);
  const short=original.match(/^([\p{Script=Latin}']+) (\p{Script=Latin}+)$/u);
  // Bind the actor, action and possessive together; other actors cannot intervene.
  const action=original.match(/(?:^| )([\p{Script=Latin}']+) (\p{Script=Latin}+) (his|her|their) (\p{Script=Latin}+)$/u);
  const owner=action?.[1]??possessive?.[1]??of?.[2]??short?.[1];
  if(!owner){
    // A standalone topic can still ground a game, but not an unparsed person/event question.
    const literal=terms.length===1&&terms[0]===original&&!/[?？]/u.test(query);
    return ()=>literal;
  }
  const topic=action?.[4]??fallbackTopicKeys(possessive?.[2]??of?.[1]??short?.[2]??'').join(' ');
  if(!topic)return ()=>false;
  const prefixes=action?
    ['','will ','can ','did ','does '].map(aux=>owner+' '+aux+action[2]+' '+action[3]+' '):
    ["'s ",' has a ',' has an ',' has ',' had a ',' had an '].map(link=>owner+link);
  return (text,source)=>{
    const value=fold(text);
    const at=value.indexOf(topic);
    if(at<0||at!==value.lastIndexOf(topic)||!prefixes.includes(value.slice(0,at)))return false;
    return directEventEnd(barText(text).slice(at+topic.length),'en',source);
  };
}

// Raw text needs stronger evidence than a single shared word in a short list.
export function sceneMatch(scope:Scope,query:string,alias:string){
  if(scope==='moments')return ()=>true;
  const words=(s:string)=>' '+s.replace(/[^\p{Script=Latin}\d]+/gu,' ').trim()+' ';
  const terms=(scope==='garden'?[query,alias]:fallbackTopicKeys(query)).map(normalize).filter(s=>s.trim());
  const subject=scope==='game'?barSubjects(query,terms):()=>true;
  return (text:string,source:'chat'|'memory')=>{
    const value=normalize(text),tokens=words(value);
    const matches=(term:string)=>/\p{Script=Han}/u.test(term)?value.includes(term):
      words(term).length>2&&tokens.includes(words(term));
    return scope==='garden'?terms.some(matches):terms.length>0&&terms.every(matches)&&subject(text,source);
  };
}

export function recentForScene(w:MemoryWriter,role:string,query:string,limit:number,match:ReturnType<typeof sceneMatch>,scope:Scope){
  if(!limit||memoryPrivacyBoundary(query))return;
  const now=Date.now();
  // Never reintroduce an already managed source through the recent-text path.
  const managed=w.db.prepare('SELECT 1 FROM memory_write_records r,json_each(r.sources) s WHERE r.role_id=? AND s.value=? LIMIT 1');
  const eligible=sourceWindow(w,role,{limit:Math.min(24,limit*3)}).filter(row=>row.author==='user')
    .slice(-limit).filter(row=>!row.reason&&row.createdAt>=now-week&&row.createdAt<=now&&Buffer.byteLength(row.text)<=420&&!managed.get(role,row.id));
  if(scope!=='moments')return eligible.findLast(row=>match(row.text,'chat'));
  return eligible[rankMidterm(query,[],eligible,now)[0]];
}

// A finite style vocabulary is the only projection of private data for Moments.
export function projectedContext(scope:Scope,recent?:string,memory?:string){
  if(!recent&&!memory)return '';
  if(scope==='moments'){
    const compact=[recent,memory].some(s=>s&&Array.from(s).length<60);
    return compact?sceneContextV1.brief:sceneContextV1.relaxed;
  }
  return sceneContextV1.reference+'\n'+JSON.stringify({recentUserMessage:recent,characterMemory:memory});
}

export function declinesActivityLookup(rows:readonly {author:string;text:string}[],query=''){
  const dialogue=rows.map(row=>({role:row.author==='user'?'user' as const:'assistant' as const,text:row.text}));
  return declinesLookup({current:{text:query},history:dialogue,dialogue},['memory']);
}

// These are private activities, not public posts. Keep complete sends in chronological
// order and project only the visible text, never row identifiers or action references.
export function activityHistory(w:MemoryWriter,role:string,limit:number,query=''){
  const rows=sourceWindow(w,role,{limit:Math.min(96,limit*4+4)});
  const parts=w.db.prepare('SELECT payload FROM messages WHERE role_id=? AND id=? AND revision=?');
  const result=[];
  const now=Date.now();
  // Source filtering erases confidential text. Check consent locally before
  // projecting the allowed conversation, without restoring text to a source row.
  const consent=rows.filter(row=>row.author==='user'&&(!row.reason||row.reason==='private')&&
    row.createdAt>=now-week&&row.createdAt<=now).map(row=>row.reason==='private'?
      {author:row.author,text:JSON.parse(String(parts.get(role,row.id,row.revision)?.payload)).text}:row);
  if(declinesActivityLookup(consent,query))return;
  if(!limit)return [];
  let remaining=limit;
  for(const row of rows.reverse()){
    if(row.reason||row.createdAt<now-week||row.createdAt>now)continue;
    const user=row.author==='user';
    if(user)remaining--;
    const texts=user?messageParts(JSON.parse(String(parts.get(role,row.id,row.revision)?.payload))):[row.text];
    result.push({row,messages:texts.map(text=>({author:user?'user':'character',text}))});
    if(!remaining)break;
  }
  return result.reverse();
}

export function activityProjection(recent:NonNullable<ReturnType<typeof activityHistory>>,memories:string[],budget:number){
  const format=(start:number,items:string[])=>sceneContextV1.reference+'\n'+JSON.stringify({
    recentConversation:recent.slice(start).flatMap(r=>r.messages),characterMemories:items
  });
  const fits=(start:number,items:string[])=>Buffer.byteLength(format(start,items))+12<=budget;
  const selected:string[]=[];
  let start=recent.length;
  // Keep the latest exchange ahead of recall and earlier turns.
  const prior=(end:number)=>{
    const index=recent.slice(0,end).findLastIndex(item=>item.row.author==='user');
    return Math.max(0,index);
  };
  if(start&&fits(prior(start),selected))start=prior(start);
  for(const text of memories)if(fits(start,[...selected,text]))selected.push(text);
  while(start&&fits(prior(start),selected))start=prior(start);
  const visible=recent.slice(start);
  return {content:visible.length||selected.length?format(start,selected):'',visible,selected};
}
