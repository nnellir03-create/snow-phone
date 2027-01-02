import {isDeepStrictEqual} from 'node:util';
import {fail} from '../contracts.ts';
import {automaticWeights,spaceId,spaceLinks,spacePolicy} from './spaces.ts';
import {topical,type LocalIndex} from './hybrid.ts';
import {embeddingTimeoutMs} from './cloud.ts';
import {declinesLookup,memoryPrivacyBoundary,scopedObject} from '../core/tool-selection.ts';
import {catalog,materialRows,materials,tagged} from './catalog.ts';
import {detailsFor,retired,staleReceipts} from './facts.ts';
import {fallbackTopicKeys,recalledPhrase} from './midterm-match.ts';
import {parse} from './lexicon.ts';
import {automaticHits,rankSpace,spaceQuery,spaceSemantic,spaceThreshold,type SemanticHit} from './space-search.ts';
import {qualifierMatch} from './vault-index.ts';
import type {Bucket} from './ob.ts';
import type {MemoryWriter} from './jobs.ts';
import type {MemoryService} from './service.ts';

// An extraction can belong to another contributor in a shared space. Check
// the receipt under its actual author, including a revoked or replaced source.
export function currentMemories(w:MemoryWriter,role:string,rows:Bucket[]){
  if(!rows.length)return rows;
  return activeMemories(w,role,rows,detailsFor(w,role,rows));
}

function activeMemories(w:MemoryWriter,role:string,rows:Bucket[],info:ReadonlyMap<string,{state?:string}|undefined>){
  const past=retired(w,role);
  const extracted=rows.filter(r=>r.material?.extracted).map(r=>r.id);
  if(extracted.length){
    const ids=JSON.stringify(extracted),live=new Set<string>();
    const authors=new Set<string>();
    for(const row of w.db.prepare('SELECT role_id,bucket FROM memory_live_receipts WHERE bucket IN (SELECT value FROM json_each(?))').all(ids)){
      authors.add(String(row.role_id));
      live.add(String(row.bucket));
    }
    for(const author of authors)for(const row of staleReceipts(w,true).all(author,ids))past.add(String(row.bucket));
    for(const id of extracted)if(!live.has(id))past.add(id);
  }
  return rows.filter(row=>{
    const detail=info.get(row.id);
    return !past.has(row.id)&&!['cancelled','changed','completed'].includes(detail?.state??'')&&
      !memoryPrivacyBoundary(row.title+' '+row.content);
  });
}

// Keep adjacent nouns together when a shared head would otherwise confuse
// two different named subjects. A lone character is never enough evidence.
function hanEvidence(text:string){
  const tokens=parse(text);
  const nouns:string[]=[],names:string[]=[],roots=new Set<string>();
  let previous=false;
  for(const [i,{word,tag}] of tokens.entries()){
    if(tag==='nr'&&tokens[i-1]?.tag!=='q'){
      const prefix=tokens[i-1];
      // Jieba can split a short name into a modifier and a surname.
      const name=word.length===1&&prefix?.word.length===1&&/^(a|j|ng|ns|nr)$/u.test(prefix.tag)?prefix.word+word:word;
      if(name.length>=2)names.push(name);
    }
    const noun=tag.startsWith('n')&&/^\p{Script=Han}+$/u.test(word);
    if(noun){
      if(previous)nouns[nouns.length-1]+=word;
      else nouns.push(word);
    }
    if(tag==='v'&&/^\p{Script=Han}{2,}$/u.test(word))roots.add(word[0]);
    previous=noun;
  }
  const short=nouns.filter(word=>word.length===1);
  const compound=nouns.filter(word=>word.length>=4);
  return {names,compound,related:(body:string)=>{
    if(!short.some(word=>body.includes(word))||![...roots].some(root=>body.includes(root)))return false;
    const words=parse(body);
    return words.some(t=>t.tag.startsWith('n')&&short.includes(t.word))&&
      words.some(t=>/^[nv]/u.test(t.tag)&&t.word.length>1&&roots.has(t.word[0]));
  }};
}

// Bind a personal claim to its grammatical lead. Mentioning the recipient
// of a statement does not make that recipient the owner of the statement.
const relative=/^(?:我(?:的|家)?|我的家人)?(妈妈|母亲|爸爸|父亲|姐姐|妹妹|哥哥|弟弟|女儿|儿子|奶奶|爷爷|外公|外婆|姥爷|姥姥|叔叔|阿姨|舅舅|姑姑|老婆|老公|丈夫|妻子|爱人|对象|男朋友|女朋友|朋友|同事|室友|同学|爸|妈)/u;
const kin=/^(?:my\s+)?(mom|mum|mother|dad|father|sister|brother|daughter|son|grandmother|grandfather|grandma|grandpa|aunt|uncle|cousin|wife|husband|partner|boyfriend|girlfriend|friend|roommate|colleague)\b/iu;
const auxiliary=/^(?:(?:what|when|where|why|how|which)\s+)?(?:can|could|do|does|did|is|are|was|were|will|would|should|may|might|has|have)\s+/iu;
function subject(value:string){
  const text=value.normalize('NFKC').trim().slice(0,256).replace(auxiliary,'');
  const family=relative.exec(text)?.[1]??kin.exec(text)?.[1];
  if(family){
    if(/^(?:妈|妈妈|母亲|mom|mum|mother)$/iu.test(family))return 'mother';
    if(/^(?:爸|爸爸|父亲|dad|father)$/iu.test(family))return 'father';
    return family.toLowerCase();
  }
  if(/^(?:我(?!们)|本人|自己|(?:i|my|me|myself|the user|user)\b)/iu.test(text))return 'self';
  const english=/^([A-Za-z][A-Za-z-]{1,39})(?=['’]s\b|\s+(?:can(?:not)?|can['’]t|is|was|has|had|does|did|will|would|should|likes?|loves?|prefers?|hates?|avoids?|needs?|dislikes?|eats?|drinks?)\b)/iu.exec(text);
  if(english)return english[1].toLowerCase();
  const speaker=/^(?!The\b|Our\b|This\b|Their\b)([A-Z][a-z-]+)\s+(?:(?:always|usually|often|rarely|never|sometimes)\s+)?[a-z]{2,}s\b/u.exec(text);
  if(speaker)return speaker[1].toLowerCase();
  if(auxiliary.test(value.trim())){
    const lead=/^([A-Z][a-z-]+)\b/u.exec(text)?.[1];
    if(lead)return lead.toLowerCase();
  }
  if(!/^\p{Script=Han}/u.test(text))return;
  const [first,next]=parse(text.slice(0,32));
  if(first?.tag==='nr'&&first.word.length>=2)return first.word;
  if(first?.word.length===1&&/^(a|j|ng|ns|nr)$/u.test(first.tag)&&next?.tag==='nr')return first.word+next.word;
}

function subjectFilter(query:string){
  const owner=subject(query);
  if(!owner)return ()=>true;
  const recipients=query.matchAll(/(?:给|帮|替|为|告诉|问|\b(?:give|offer|tell|ask|buy|bring|lend|for|to)\s+)([^，。！？,.!?]{1,40})/gu);
  const indirect=owner==='self'&&[...recipients].some(([,target])=>{
    const person=subject(target);
    return person&&person!=='self'||/^(?:[A-Z][a-z]+|him|her|them)\b/u.test(target);
  });
  return (row:Bucket)=>{
    const claim=subject(row.content)??subject(row.title);
    return !claim||!indirect&&claim===owner;
  };
}

// Day names remain constraints even when the tokenizer discards them as
// routine speech. Do not choose between multiple slots by insertion order.
const dayNames=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
function weekday(text:string){
  const match=/(?:周|星期|礼拜)([一二三四五六日天])|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/iu.exec(text);
  if(match)return match[1]?Math.min(6,'一二三四五六日天'.indexOf(match[1])):dayNames.indexOf(match[2].toLowerCase());
}

// A shared topic is evidence for retrieval, not an answer to an unspecified
// factual question. Use the matched terms, not a list of conversational openings.
const reminiscing=/(?:怀念|想念|想起|记起|回想|回忆|追忆|难忘|还记得|记得那|忘不了)/u;
function contextualTie(text:string,topic:string[]){
  if(!topic.length)return false;
  const line=text.normalize('NFKC').trim().toLowerCase();
  // Retain the existing fact and follow-up safeguards even without a question mark.
  if(/哪|谁|何时|如何|怎么|什么|啥|几[年月日点号时]|多少|是否|是不是|到底|告诉|查找|确认|准确|确切/u.test(line)||
    /\b(?:who|whose|where|when|which|how|what|why|whether|tell|find|check|confirm|exact|look up)\b/u.test(line))return false;
  const question=line.includes('?')||auxiliary.test(line);
  const unsupported=(word:string)=>!topic.includes(word)&&
    !(word.endsWith('s')&&!fallbackTopicKeys(word.slice(0,-1)).length);
  if(/\p{Script=Han}/u.test(line)){
    // In recollections, a span of shared time can frame the topic. Keep
    // checking the other nouns and clauses for specific dates or facts.
    const frame=reminiscing.test(line)&&!/(?:具体|确切|准确|几号|哪天|日期)/u.test(line);
    const tokens=parse(line);
    if(tokens.some(({word,tag})=>(tag.startsWith('n')||tag==='t')&&
      !(frame&&/^(?:日子|时光|岁月|往事|往昔|回忆|记忆)$/u.test(word))&&
      !topic.some(key=>key.includes(word))&&fallbackTopicKeys(word).length))return false;
  }
  const clauses=line.split(/[,.!?;。！\n]/u).filter(s=>s.trim());
  for(const [i,part] of clauses.entries()){
    const keys=fallbackTopicKeys(part).filter(k=>/\p{Script=Latin}/u.test(k));
    if(question&&keys.some(unsupported))return false;
    // Check the whole noun group, independent of punctuation and trailing
    // politeness. Function words break a group and adverbs modify the verb.
    let inTopic=false;
    for(const word of part.trim().split(/\s+/u)){
      if(topic.includes(word)){inTopic=true;continue}
      if(!keys.includes(word)||!unsupported(word)||word.endsWith('ly')){inTopic=false;continue}
      if(inTopic)return false;
    }
    if(i&&keys.length&&!keys.some(k=>topic.includes(k))&&generic.has(keys[0]))return false;
    const of=part.indexOf(' of ');
    if(of>=0&&topic.some(k=>part.slice(of).includes(k))){
      const prefix=part.slice(0,of).trim(),fields=fallbackTopicKeys(prefix).filter(unsupported);
      if(fields.length>1||fields.length===1&&prefix===fields[0])return false;
    }
  }
  return true;
}

type Parts=Partial<Record<'lexical'|'tags'|'semantic'|'links',number>>;
export type SearchTrace={
  policy:'off'|'smart'|'always';
  semantic:'ready'|'partial'|'timeout'|'unavailable'|'disabled'|'skipped';
  reason:'off'|'disabled'|'privacy'|'no_topic'|'empty'|'strong'|'unconfigured'|'unindexed'|'timeout'|'failed'|'always'|'weak'|'ambiguous'|'unresolved'|'no_match'|'local_only';
  eligible:number;vectorReady:number;filtered:number;
  hits:Required<Parts>;contributions:Map<string,Parts>;
  verify?:()=>void;
};
export type SearchOptions={signal?:AbortSignal;trace?:(result:SearchTrace)=>void;localOnly?:boolean};
type IndexBinding={index:LocalIndex;verify:()=>void};

// A negative or corrective statement may need a literal match, but its
// opposite must not be inferred from cosine proximity or a graph neighbor.
const denied=/(?:不再|并非|不是|不要|别提|取消|更正|纠正|忘掉|\b(?:no longer|instead of|cancelled|canceled|forget|correction)\b)/iu;
const generic=new Set('我的 你的 他的 她的 我能 我想 我们 不能 能不能 但是 在哪 哪儿 可以 现在 怎么 觉得 喜欢 想要 想起 帮我 给我 需要 like likes love loves want wants need needs usually sometimes something favorite favourite prefer prefers find get bring doing make give know please looking often best use thing about'.split(' '));

// Scope restrictions apply to automatic recall and follow-up tool reads.
// Preserve the original statement for privacy checks and model context.
function topicLimits(statement:string){
  const exclude=/(?:排除|不包括|不包含|除去|不要查|别查|忽略|略过|跳过|不要包含|忽视|\b(?:exclud(?:e|ing)|except(?: for)?|omit|ignore|disregard|without(?!\s+[a-z]+ing\b)|leave out|skip|do not include|don['’]t include|not (?:the|that|this))\s+|(?:^|[,.?!;])\s*not\s+)([^。？！；，,.!?;\n]+)/giu;
  const only=/(?:[只仅](?:查|看|找|搜|限)(?!本地|离线|手机里|本机|设备端|这台手机)|(?<!not |local search |device search )\bonly\s+(?!(?:(?:use|search|check) )?(?:local(?:ly)?|offline)\b)(?:(?:search(?: for)?|look up|check|recall|show me|tell me about)\s+)?)/giu;
  const blocked:string[]=[];
  // Quoted or denied instructions are not scope grants or restrictions.
  // Keep quoted objects intact when the directive itself is outside.
  const speech=statement.normalize('NFKC')
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’|(?<!\w)'[^'\n]+'(?!\w)/gu,
      quote=>quote.search(exclude)>=0||quote.search(only)>=0?' ':quote)
    .replace(/(?:没(?:有)?说|并未说|不是说|没(?:有)?让|没(?:有)?叫|(?:never|didn['’]t|did not) (?:say|ask))[^。？！；，,.!?;\n]*/giu,' ');
  const positive=speech.replace(exclude,(_,clause:string)=>{
    const terms=fallbackTopicKeys(clause);
    if(terms.length)blocked.push(...terms);
    else if(clause.trim())blocked.push(clause.trim().toLowerCase());
    return ' ';
  });
  const focus=positive.replace(only,' ');
  const exclusive=focus!==positive;
  const limited=exclusive||positive!==speech;
  const wanted=exclusive?fallbackTopicKeys(focus).filter(k=>!generic.has(k)):[];
  const allow=(row:Bucket)=>{
    if(!limited)return true;
    const body=(row.title+' '+row.content).normalize('NFKC').toLowerCase();
    return !blocked.some(k=>body.includes(k))&&(!exclusive||wanted.some(k=>body.includes(k)));
  };
  return {focus,limited,allow};
}
export function exclusionFilter(text:string){return topicLimits(text).allow}

export async function automaticSearch(service:MemoryService,role:string,text:string,check:()=>unknown,
    bind:()=>IndexBinding,options?:SearchOptions){
  const guard=()=>{options?.signal?.throwIfAborted();check()};
  guard();
  const w=service.writer,permission=w.permissions(role),value=permission.value;
  const policy=('vectorPolicy' in value&&value.vectorPolicy)||'smart';
  const trace:SearchTrace={policy,semantic:'skipped',reason:'no_match',eligible:0,vectorReady:0,filtered:0,
    hits:{lexical:0,tags:0,semantic:0,links:0},contributions:new Map()};
  const empty=(reason:SearchTrace['reason'])=>{
    trace.reason=reason;
    options?.trace?.(trace);
    return [] as Bucket[];
  };
  if(!w.account||!permission.read||!value.retrieve||!('automaticRecall' in value&&value.automaticRecall))return empty('disabled');
  const object=scopedObject(text);
  if((!object&&memoryPrivacyBoundary(text))||declinesLookup({current:{text},history:[]},['memory']))return empty('privacy');
  const limits=topicLimits(text);
  if(limits.limited)text=limits.focus.trim();
  // Strip only the conversational frame for literal matching. Keep the
  // original query for privacy, qualifiers, negation and vector encoding.
  const recollection=reminiscing.test(text)?text.replace(/的(?:日子|时光|岁月|往事|往昔|回忆|记忆)(?=[啊呀呢了]?[。！!]*$)/u,''):text;
  const lookup=recollection.replace(/((?:想起|想到|记起|还记得)了?)那些([\p{Script=Han}]{4,32})的日子(?=[。！？!?]*$)/u,'$1$2');
  const phrase=recalledPhrase(lookup),keys=fallbackTopicKeys(text).filter(key=>!generic.has(key));
  if(phrase?.refused||!keys.length)return empty('no_topic');
  const weights=automaticWeights(w,role);
  const space=spaceId(w,role),revision=service.revision(role),schedule=spacePolicy(w,space).revision;
  // These rows come directly from the authorized account store. Use the
  // same snapshot for state and content. Revalidate after asynchronous
  // work and at dispatch, never reuse a snapshot across turns.
  const snapshot=materials(w,role,undefined,true);
  const rows=activeMemories(w,role,materialRows(snapshot,false,false).filter(row=>!w.filteredDomain(row)),
    new Map(snapshot.map(m=>[m.id,m.details])));
  // An isolated phrase is insufficient. Require one literal referent in
  // current evidence and physical placement in the original body, never
  // tags or a bare location that could describe an audience.
  let referent:Bucket|undefined;
  if(object){
    const exact=new RegExp('\\b'+object+'\\b','iu');
    const matches=rows.filter(row=>exact.test(row.content)||exact.test(row.title));
    const placement=new RegExp('\\b(?:tucked|placed|stored|packed|slipped|inserted|stowed) (?:inside|into|in) the '+object+
      '\\b|\\bthe '+object+' (?:hangs|(?:is|was) (?:hung|hanging|mounted|fastened|bolted)) (?:on|in|from|to|above|under)\\b','iu');
    if(matches.length!==1||!placement.test(matches[0].content))return empty('privacy');
    referent=matches[0];
  }
  const match=qualifierMatch(text),sameSubject=subjectFilter(text),day=weekday(text);
  const han=text.length<=256&&/\p{Script=Han}/u.test(text)?hanEvidence(text.normalize('NFKC')):undefined;
  const related:Bucket[]=[],scores=new Map<string,number>(),matched=new Map<string,number[]>();
  const topicTerms=keys.filter(k=>!(/^(?:work|home|time|place|people|stuff|things|feel|today|every|会让|让我|时候|怎么|什么|事情|地方)$/u.test(k)));
  const patterns=topicTerms.map(k=>/^\p{Script=Han}/u.test(k)?k:new RegExp('(?<![\\p{L}\\d])'+k+'(?![\\p{L}\\d])','u'));
  const original=new Map(rows.map(r=>[r.id,r]));
  const withLabels=(items:Bucket[])=>weights.enabled&&weights.tags?tagged(items,catalog(w,role)):items;
  const candidates=withLabels(rows);
  const pool=candidates.filter(row=>{
    if(referent&&row.id!==referent.id)return false;
    const body=(row.title+' '+row.content).normalize('NFKC').toLowerCase();
    if(!limits.allow(row)||match&&!match(row)||day!==undefined&&weekday(body)!==day||phrase?.strict&&!phrase.literal.test(body)||
      han?.names.some(name=>!body.includes(name))||!sameSubject(row))return false;
    const hay=(!weights.enabled||weights.lexical?body:'')+(weights.enabled&&weights.tags?' '+row.tags.join(' ').normalize('NFKC').toLowerCase():'');
    const terms=patterns.flatMap((key,i)=>(typeof key==='string'?hay.includes(key):key.test(hay))?[i]:[]);
    const score=terms.length;
    if(score)matched.set(row.id,terms);
    if(han?.compound.some(term=>!body.includes(term)&&!hay.includes(term)&&body.includes(term.slice(-2))))return false;
    if(!score&&(!weights.enabled||weights.lexical)&&han?.related(body))related.push(row);
    scores.set(row.id,score);
    return true;
  });
  guard();
  trace.eligible=pool.length;
  if(!pool.length)return empty('empty');
  let best=0,second=0;
  for(const score of scores.values()){
    if(score>=best){second=best;best=score}
    else if(score>second)second=score;
  }
  const margin=best-second;
  const local=best?pool.filter(row=>scores.get(row.id)===best):related.length===1?related:[];
  const literal=keys.join(' '),eligible=new Set(local.map(r=>r.id));
  const branches=[{text:literal,tokens:new Set(spaceQuery(literal).tokens),ids:eligible}];
  const threshold=spaceThreshold(weights);
  // Only branch members can earn a local score. Keep the full pool for
  // semantic comparison and relationship expansion later.
  const localRank=rankSpace(local,literal,weights,[],[],best?[]:local,threshold,branches);
  // Count candidates before disambiguation. Only the final ranking can
  // attribute a channel to a row delivered to the conversation.
  for(const {parts} of localRank.diagnostics){
    if(parts.lexical||parts.reverse)trace.hits.lexical++;
    if(parts.tags)trace.hits.tags++;
  }
  let episodes=false,needsQualifier=false;
  if(local.length>1){
    const people=new Set(local.map(r=>subject(r.content)??subject(r.title)).filter(Boolean));
    const days=new Set(local.map(r=>weekday(r.title+' '+r.content)).filter(d=>d!==undefined));
    const years=new Set(local.flatMap(r=>(r.title+' '+r.content).match(/(?<!\d)(?:19|20|21)\d{2}(?!\d)/gu)??[]));
    // Use the same enabled fields as local ranking. A tag can supply a
    // topic even when the note itself uses different wording.
    const shared=(matched.get(local[0].id)??[]).filter(i=>local.every(r=>matched.get(r.id)?.includes(i)))
      .map(i=>topicTerms[i]);
    const taggedTopic=weights.enabled&&weights.tags>0&&shared.length===1&&
      local.every(r=>r.tags.some(tag=>tag.normalize('NFKC').toLowerCase()===shared[0]));
    const sharedRecollection=shared.length===1&&/^\p{Script=Han}{2,}$/u.test(shared[0])&&reminiscing.test(lookup);
    const sameTopic=(best>=2||taggedTopic||sharedRecollection)&&shared.length===best&&new Set(local.map(r=>r.content)).size>1;
    // With no competing dates or people, separate search terms can be
    // ordinary local filters. Only a shared phrase or tag implies one object.
    const compound=sameTopic&&shared.some((key,i)=>{
      const next=shared[i+1];
      if(!next)return false;
      const phrase=key+(/\p{Script=Han}/u.test(key+next)?'':' ')+next;
      return local.every(r=>(weights.enabled&&weights.tags>0&&r.tags.some(t=>t.normalize('NFKC').toLowerCase().includes(phrase)))||
        ((!weights.enabled||weights.lexical>0)&&[r.title,r.content].some(t=>t.normalize('NFKC').toLowerCase().includes(phrase))));
    });
    if(people.size>1||days.size>1||years.size>1||compound||taggedTopic||sharedRecollection){
      // A conversational reminiscence can span dates. A request for a
      // specific fact still needs its qualifier, even with a perfect vector.
      episodes=true;
      needsQualifier=people.size>1||!sameTopic||!contextualTie(lookup,shared);
    }
  }
  const top=localRank.rows[0];
  const title=top?.title.normalize('NFKC').trim().toLowerCase();
  const exact=title&&title.length>=2&&(keys.length===1||title.includes(' ')||/\p{Script=Han}{3}/u.test(title))&&
    text.normalize('NFKC').toLowerCase().includes(title);
  const strong=top&&margin>0&&(exact||best>=2&&best/keys.length>=.5);
  const negative=limits.limited||denied.test(text);
  // Preserve independently supported topics through disambiguation. A lone
  // overlapping word, or a request for a specific fact, is not enough.
  const supported=new Set<string>();
  if(!negative&&!needsQualifier&&best&&!strong){
    const topics=new Map<string,boolean>();
    for(const {id,parts} of localRank.diagnostics){
      if(episodes){supported.add(id);continue}
      if(!(parts.lexical||parts.reverse)||!(parts.tags||best>=2||parts.reverse))continue;
      const terms=matched.get(id)??[],key=terms.join(',');
      if(!topics.has(key))topics.set(key,contextualTie(lookup,terms.map(i=>topicTerms[i])));
      if(topics.get(key))supported.add(id);
    }
  }
  // A graph neighbor that repeats a compound but omits its distinguishing
  // qualifier competes with the answer. Keep unrelated supporting edges.
  const expand=negative?[]:episodes?local:pool.filter(row=>{
    const score=scores.get(row.id)??0;
    return !margin||score<2||score===best;
  });
  // Scope limits disable expansion, never conflict checks on local evidence.
  const ids=new Set((episodes?local:expand).map(r=>r.id));
  const useLinks=value.structure!==false&&weights.enabled&&weights.links&&!negative;
  const relevantLinks=()=>spaceLinks(w,space).filter(e=>ids.has(e.source)||ids.has(e.target));
  const checkConflicts=episodes||supported.size>0;
  const relations=checkConflicts||useLinks?relevantLinks():[];
  const conflicts=new Set(checkConflicts?relations.filter(e=>e.type==='conflict'&&
    (episodes||supported.has(e.source)||supported.has(e.target))).flatMap(e=>[e.source,e.target]):[]);
  const edges=!useLinks?[]:relations.filter(e=>e.weight>0&&ids.has(e.source)&&ids.has(e.target)&&
      !conflicts.has(e.source)&&!conflicts.has(e.target)&&(!episodes||e.type==='related')&&
      !['conflict','duplicate','corrects'].includes(e.type));
  const verify=()=>{
    if(space!==spaceId(w,role)||schedule!==spacePolicy(w,space).revision||revision!==service.revision(role)||
      !isDeepStrictEqual(permission,w.permissions(role)))fail(403,'memory_stale');
  };
  let verifyVector:(()=>void)|undefined;
  let semantic:SemanticHit[]=[];
  let boosts:SemanticHit[]=[];
  if(options?.localOnly)trace.reason='local_only';
  else if(policy==='off'||!weights.enabled||!weights.semantic){
    trace.semantic='disabled';trace.reason=policy==='off'?'off':'disabled';
  }else if(!topical(text)||negative||text.length>2048||!expand.length)trace.reason='no_topic';
  else if(policy==='smart'&&strong)trace.reason='strong';
  else {
    trace.reason=policy==='always'?'always':!top?'no_match':!margin?'ambiguous':'weak';
    const bound=bind(),index=bound.index;
    trace.vectorReady=index.encoder?index.status(role,expand).ready:0;
    if(!index.encoder||!trace.vectorReady){
      trace.semantic='unavailable';trace.reason=index.encoder?'unindexed':'unconfigured';
    }else{
      const {version,dimensions}=index.encoder;
      const verifyIndex=()=>{
        verify();bound.verify();
        if(index.encoder?.version!==version||index.encoder.dimensions!==dimensions)fail(403,'memory_stale');
      };
      const stop=AbortSignal.timeout(embeddingTimeoutMs);
      const signal=options?.signal?AbortSignal.any([options.signal,stop]):stop;
      const stamp=w.db.prepare('SELECT total_changes() AS changes,data_version FROM pragma_data_version');
      let previous=stamp.get();
      const verifySnapshot=()=>{
        verifyIndex();
        const now=stamp.get();
        if(isDeepStrictEqual(previous,now))return;
        // Another application may commit during encoding. Validate source
        // rows without their ranking labels, then compare live labels too.
        const live=service.modelRows(role,expand.map(r=>original.get(r.id)!));
        if(live.length!==expand.length||!isDeepStrictEqual(withLabels(live),expand)||
          currentMemories(w,role,live).length!==expand.length||index.status(role,expand).ready!==trace.vectorReady)
          fail(403,'memory_stale');
        previous=now;
      };
      const current=()=>{guard();verifySnapshot()};
      const result=await spaceSemantic(index,role,expand,text,weights,signal,current,undefined,{ready:trace.vectorReady});
      guard();verify();
      if(stop.aborted||!result){
        trace.semantic=stop.aborted?'timeout':'unavailable';
        trace.reason=stop.aborted?'timeout':'failed';
      }else{
        trace.semantic=trace.vectorReady<expand.length?'partial':'ready';
        semantic=automaticHits(result,text,expand,episodes);
        // A close or low cosine score can rank existing evidence without
        // admitting unrelated neighbors from the full vector index.
        if(!semantic.length)boosts=result.filter(hit=>hit.score>0&&supported.has(hit.id)&&!conflicts.has(hit.id));
        if(semantic.length||boosts.length)verifyVector=verifySnapshot;
      }
    }
  }
  // Partial topic overlap is a routing hint. It must not create pages of
  // evidence just because several rows happen to share the same word.
  const owner=subject(text);
  const named=owner&&owner!=='self'&&top&&(subject(top.content)??subject(top.title))===owner;
  const tied=local.length>1;
  const weak=best===1&&!named&&!exact&&(keys.length>1||tied);
  const ambiguous=!episodes&&tied&&(local.length>3||best<keys.length||best<2);
  if(checkConflicts){
    // Each supported episode can contribute. Similarity cannot resolve an
    // explicit contradiction, missing owner or unspecified factual qualifier.
    semantic=semantic.filter(hit=>!conflicts.has(hit.id));
    for(const id of conflicts)eligible.delete(id);
  }
  const confirmed=new Set(semantic.map(hit=>hit.id));
  const narrow=episodes?semantic.length>0&&trace.semantic==='ready':
    ambiguous||weak&&!!(semantic.length||trace.semantic==='ready'||trace.semantic==='partial')||
    !strong&&semantic.length>0;
  if(narrow)for(const id of eligible)if(!confirmed.has(id)&&(episodes||!supported.has(id)))eligible.delete(id);
  const evidence=semantic.length?semantic:boosts;
  const ranked=conflicts.size||evidence.length||edges.length||narrow?
    rankSpace(pool,literal,weights,evidence,edges,best?[]:local.filter(r=>eligible.has(r.id)),threshold,branches):localRank;
  if(needsQualifier){
    trace.filtered=localRank.rows.length;
    trace.hits.semantic=semantic.length;
    return empty(trace.semantic==='ready'||trace.semantic==='partial'?'unresolved':trace.reason);
  }
  const selected=new Set(ranked.rows.map(row=>row.id));
  trace.filtered=localRank.rows.filter(row=>!selected.has(row.id)).length;
  for(const hit of ranked.diagnostics){
    const parts:Parts={};
    const {lexical=0,reverse=0,tags,semantic,links}=hit.parts;
    if(lexical+reverse>0)parts.lexical=lexical+reverse;
    if(tags>0)parts.tags=tags;
    if(semantic>0){parts.semantic=semantic;trace.hits.semantic++}
    if(links>0){parts.links=links;trace.hits.links++}
    trace.contributions.set(hit.id,parts);
  }
  trace.verify=()=>{
    verify();verifyVector?.();
    if(checkConflicts&&!isDeepStrictEqual(relations,relevantLinks()))fail(403,'memory_stale');
    if(!checkConflicts&&trace.hits.links){
      const live=spaceLinks(w,space);
      if(edges.some(edge=>!live.some(e=>isDeepStrictEqual(edge,e))))fail(403,'memory_stale');
    }
  };
  guard();trace.verify();
  options?.trace?.(trace);
  return ranked.rows.map(r=>original.get(r.id)!);
}
