import {fail} from '../contracts.ts';
import {currentMemories} from './automatic.ts';
import {z} from 'zod';
import {materialRows,saveMaterial,setLabel,storeSharedExtraction,type Material} from './catalog.ts';
import type {Prior,Proposed} from './facts.ts';
import type {MemoryWriter} from './jobs.ts';
import {hash} from './ob.ts';
import {rankSpace,spaceDefaults,spaceSemantic,spaceThreshold,type SemanticHit} from './space-search.ts';
import {memoryPrivacyBoundary} from '../core/tool-selection.ts';
import type {BoundEdge,Extras} from './analysis.ts';
import {spaceId,spaceOwner,spaceLinks} from './spaces.ts';

type Evidence={id:string;author:string;text:string};
type Node=Material&{tags:string[];folder:string};
type Ref={id:string;digest:string};
export type GraphItem=Proposed&{title:string;domain:string;importance:number;credibility?:number;tags?:string[];folder?:string;aliasFor?:string;
  update?:string;weight?:number;graph?:{refs:Ref[];review:boolean}};
const normal=(s:string)=>s.normalize('NFKC').toLowerCase().trim();
const protectedTarget=(n:Node)=>n.locked;
const digest=({anchor,pinned,...n}:Node)=>hash(JSON.stringify(n));
const invalid=():never=>fail(409,'memory_stale');
const names=(n:Node)=>[n.title,n.identity?.entity,...n.identity?.aliases??[]].filter((s):s is string=>!!s);

const correctionPrefix=/^(?:(?:correction|actually)\b|更正(?:一下)?|纠正(?:一下)?)\s*[:,]?\s*/iu;
function validTime(value:string){
  if(/^(?:[01]?\d|2[0-3])(?::[0-5]\d)?$/u.test(value))return true;
  if(/^(?:0?[1-9]|1[0-2])(?::[0-5]\d)? ?[ap]m$/u.test(value))return true;
  if(/^(?:noon|midnight|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/u.test(value))return true;
  const zh=value.match(/^(上午|下午|晚上|早上)?(.+)点(?:半)?$/u);
  if(!zh)return false;
  if(/^(?:0?[1-9]|1[0-2]|[一二两三四五六七八九]|十[一二]?)$/u.test(zh[2]))return true;
  return !zh[1]&&/^(?:00?|1[3-9]|2[0-3]|零|十[三四五六七八九]|二十[一二三]?)$/u.test(zh[2]);
}
const disputedZh=/[?]|收回|撤回|撤销|作废|玩笑|逗你|说错|不确定|不对|不是|不实|也许|可能|好像|听说|据说|据悉|据.{1,20}说|表示|认为|其实|但是|或许|大概|听闻|而且|还是|并非|不叫|有误|错误|假的|未必|并不|否认|更正|别当真|算了|不算|忘掉|不作数/u;
const disputedEn=/\b(?:no|not|never|false|incorrect|untrue|wrong|mistake|actually|instead|correction|but|maybe|might|perhaps|supposedly|allegedly|unsure|uncertain|rumou?r|probably|isn['’]t|retract|withdraw|jok(?:e|ing)|kidding|take (?:it|that) back|according to|apparently|scratch that|disregard|ignore that|forget that|just kidding)\b/iu;
const disputed=(s:string)=>disputedZh.test(s)||disputedEn.test(s);

// A deliberately limited, local vocabulary for the unattended path. Capitalization
// and honorifics alone also match pronouns and relationship nouns. Unknown names
// are valid user input, but cannot justify ignoring a later statement.
const givenNames=new Set((
  'Aaron Adam Aiden Alex Alexa Alice Alicia Amelia Amy Andrew Angela Anna Anthony Aria Arthur Ava Benjamin '+
  'Bella Ben Bob Brian Caleb Camila Caroline Catherine Cedar Charlie Charlotte Chloe Chris Clara Claire Daniel '+
  'David Diana Dylan Edward Eleanor Elena Elizabeth Ella Emily Emma Ethan Eva Evelyn Felix Fiona George Grace '+
  'Hannah Harry Hazel Henry Iris Isaac Isabella Jack Jacob James Jane Jasmine Jason Jennifer John Joseph Julia '+
  'Julian Kate Kevin Leo Liam Lily Lucas Lucy Luna Maple Maria Mark Mary Matthew Maya Mia Michael Mila Nina '+
  'Noah Nora Oliver Olivia Oscar Owen Paul Peter Rachel Robert Ryan Sam Samuel Sarah Sophia Stella Thomas '+
  'Victoria Violet William Willow Zoe'
).split(' '));
const familiarName=/^(?:[小老阿][赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦许何吕张曹严金魏陶姜谢邹苏潘范彭鲁韦马方俞袁唐罗薛雷贺倪汤殷郝安于傅齐顾孟黄萧尹姚邵汪毛戴宋董梁杜阮蓝季贾江郭林钟徐邱高夏蔡田胡刘邓肖程叶余曾廖卢丁谭石侯熊白崔段赖龙孔史龚邢]|阿[明杰强伟华敏静欣峰浩宇婷芳玲娜琪辉俊琳文凯丽梅勇洋燕楠翔鹏磊晨鑫])$/u;

// Uncited messages cannot establish a claim, but a later user message can
// withdraw or contradict it even if the model omitted it from the citations.
function challenged(messages:Evidence[],item:GraphItem,subjects:string[]){
  const first=messages.findIndex(m=>m.author==='user'&&item.sources.includes(m.id));
  return first<0||messages.slice(first+1).some(m=>{
    if(m.author!=='user'||item.sources.includes(m.id))return false;
    const text=normal(m.text);
    if(disputed(text)||subjects.some(n=>text.includes(normal(n))))return true;
    // The model cannot decide which later statements are safe to ignore.
    // Only a complete, independent fact about another named subject is safe.
    const statement=text.replace(/[。.!！]+$/u,'').trim();
    if(/^(?:we are|i am|they are|he is|she is) (?:meeting|leaving|arriving|travelling|traveling|working|studying|dining|visiting) (?:today|tomorrow|tonight|next week|this (?:morning|afternoon|evening))$/u.test(statement)||
       /^(?:我们|我|他们|她们)(?:今天|明天|后天|今晚|下周)(?:见面|出发|开会|工作|上课|聚餐|旅行)$/u.test(statement))return false;
    // Keep case for the name test. An arbitrary prefix before a verb is not
    // evidence of a different person (for example, "他现在" or "She").
    const original=m.text.normalize('NFKC').trim();
    const other=original.match(/^(\p{Lu}[\p{Ll}'’-]+|[小老阿]\p{Script=Han})(?= |住在|喜欢|偏好|工作于|出发时间是|开始时间是)/u);
    if(!other||!(givenNames.has(other[1])||familiarName.test(other[1])))return true;
    return !factSlot(statement,normal(other[1]));
  });
}

// Only automate a direct value change for the same named subject and predicate.
// Open-ended prose, reporting verbs and compound subjects stay reviewable.
function factSlot(claim:string,subject:string){
  if(!claim.startsWith(subject))return;
  const rest=claim.slice(subject.length);
  const match=rest.match(/^( (?:departs at|leaves at|arrives at|starts at|ends at|opens at|closes at|lives in|works at|likes|prefers) |住在|喜欢|偏好|工作于|出发时间是|开始时间是)(.+)$/u);
  if(!match||disputed(match[2]))return;
  const value=match[2];
  if(/时间是|^ (?:departs|leaves|arrives|starts|ends|opens|closes) /u.test(match[1])){
    if(!validTime(value))return;
  }else if(!/^(?:[\p{Script=Latin}][\p{Script=Latin}'’-]{0,39}|\p{Script=Han}{1,5})$/u.test(value)||
    /说|据|或|猜|听|改|貌似|应该|可能|好像|大概|也许|吧|吗|呢|不|假|才怪|开玩笑|骗/u.test(value))return;
  return match[1];
}
function correctedClaim(text:string,content:string,subjects:string[],previous:string){
  const quote=normal(content);
  const before=normal(previous).replace(correctionPrefix,'').replace(/[。.!！]+$/u,'');
  const statement=text.replace(/[。.!！]+$/u,'').trim();
  const claim=statement.replace(correctionPrefix,'');
  if(statement===claim||!claim||/[。.!！;；\n,?]/u.test(claim))return false;
  if(![statement,claim].includes(quote.replace(/[。.!！]+$/u,'')))return false;
  return subjects.some(n=>{
    const slot=n.length>=2&&factSlot(before,n);
    return !!slot&&slot===factSlot(claim,n);
  });
}

function aliasEvidence(evidence:string[],canonical:string[],alias:string){
  // Check the complete cited evidence, including retractions after punctuation.
  if(!alias||evidence.some(disputed))return false;
  const subjects=canonical.map(normal);
  let matched=false;
  const complete=evidence.every(text=>text.split(/[。.!！;；\n]+/u).every(part=>{
    const s=part.trim();
    if(!s)return true;
    const direct=subjects.some(name=>{
      if(!name||name===alias||!s.startsWith(name))return false;
      const tail=s.slice(name.length);
      const cue=tail.match(/^(?:\s*,?\s*(?:也叫|又叫|别名|昵称|外号|又名|也称)(?:是|为)?|(?:\s+|,\s*)(?:is\s+)?(?:aka|also known as|nicknamed)\s+)\s*/iu);
      if(!cue)return false;
      const [value,...extra]=tail.slice(cue[0].length).split(',');
      return value.trim()===alias&&extra.every(v=>!!factSlot(name+(/^[a-z]/u.test(v.trim())?' ':'')+v.trim(),name));
    });
    if(direct){matched=true;return true}
    // A second clause must itself be a direct fact or a separate named pair.
    // Never discard an unparsed qualifier simply because a prior clause matched.
    if(subjects.some(n=>!!factSlot(s,n)))return true;
    const other=s.match(/^([\p{L}'’-]+)(?: is also known as | aka |又名|也叫)([\p{L}'’-]+)$/u);
    return !!other&&!subjects.includes(other[1])&&other[2]!==alias;
  }));
  return complete&&matched;
}

function nodes(w:MemoryWriter,role:string,space:string,uncommitted:readonly string[]=[]){
  const {read,value}=w.permissions(role);
  if(!read||!value.retrieve||value.structure===false||!w.account||spaceId(w,role)!==space)return invalid();
  const rows=w.db.prepare(`SELECT id,json_remove(value,'$.anchor','$.pinned') AS value,tags,folder FROM memory_entities WHERE space=? AND kind='written'
    AND json_extract(value,'$.extracted')=1 AND json_extract(value,'$.authorized')=1
    AND json_extract(value,'$.archived')=0 AND NOT coalesce(json_extract(value,'$.hidden'),0)`).all(space);
  const records=rows.map((r):Node=>({...JSON.parse(String(r.value)),id:String(r.id),kind:'written',space,
    tags:JSON.parse(String(r.tags)),folder:String(r.folder)})).filter(m=>!memoryPrivacyBoundary(m.content)&&!w.filteredDomain({domain:[m.domain]}));
  // The same proof is required for an excerpt, a follow-up lookup and
  // a reviewed edit. Only earlier creations in this very write transaction
  // can be referenced by an alias before their receipts have been inserted.
  const current=new Set(currentMemories(w,role,materialRows(records)).map(r=>r.id));
  return records.filter(n=>current.has(n.id)||uncommitted.includes(n.id));
}

// Resolve both endpoints against one authorized snapshot. A batch position may
// represent a replacement or alias whose content derives from several old nodes.
export function reviewGraph(w:MemoryWriter,role:string){
  let versions:Map<string,string>|undefined;
  const protectedIds=new Set<string>();
  return (space:unknown,items:GraphItem[],links:BoundEdge[],profile:number[]=[])=>{
    const {read,value}=w.permissions(role);
    const allowed=w.account&&read&&value.retrieve&&value.structure!==false&&space===spaceId(w,role);
    if(allowed)versions??=new Map(nodes(w,role,String(space)).filter(n=>n.title.trim()&&n.content.trim())
      .map(n=>{
        if(protectedTarget(n))protectedIds.add(n.id);
        return [n.id,digest(n)] as const;
      }));
    const current=(ref:Ref)=>!!ref.digest&&versions?.get(ref.id)===ref.digest;
    const bound=(id:string,refs:Ref[])=>refs.some(r=>r.id===id&&current(r));
    const position=(id:string)=>/^new[1-6]$/.test(id)?Number(id.slice(3))-1:-1;
    const replacing=new Map<string,number>();
    for(const [i,item] of items.entries())
      for(const id of item.merge??(item.update?[item.update]:[]))replacing.set(id,i);

    function validItem(i:number,path=new Set<number>()):boolean{
      const item=items[i];
      if(!allowed||!item?.title?.trim()||!item.content?.trim()||path.has(i))return false;
      const refs=item.graph?.refs??[];
      if(!refs.every(current))return false;
      const originals=item.merge??(item.update?[item.update]:[]);
      if(originals.some(id=>protectedIds.has(id))||item.aliasFor&&protectedIds.has(item.aliasFor))return false;
      if(item.merge&&new Set(originals).size<2||!originals.every(id=>bound(id,refs)))return false;
      const next=new Set(path).add(i);
      for(const id of [item.aliasFor,item.link?.target]){
        if(id===undefined)continue;
        const j=position(id);
        if(j<0?!bound(id,refs):!validItem(j,next))return false;
      }
      return true;
    }
    const visible=items.map((_,i)=>validItem(i));
    const review=items.map((item,i)=>visible[i]?item:{unavailable:true});
    const reviewLinks=links.map(({source,target,refs,type,description,weight})=>{
      const valid=(id:string)=>{
        const i=position(id);
        if(i>=0)return visible[i]===true;
        const replacement=replacing.get(id);
        return bound(id,refs)&&(replacement===undefined||visible[replacement]);
      };
      if(!allowed||!Array.isArray(refs)||!refs.every(current)||!valid(source)||!valid(target))return {unavailable:true};
      return {source,target,type,description,weight};
    });
    return {review,reviewLinks,profileEntries:profile.filter(i=>visible[i])};
  };
}

// Only temporary references leave the process. Recheck the exact records at dispatch
// and again after the response, including edits by a different bound character.
function explicitFolders(w:MemoryWriter,role:string,space:string){
  return w.db.prepare('SELECT path FROM memory_folders WHERE space=? AND (role_id IS NULL OR role_id=?) ORDER BY path')
    .all(space,role).map(row=>String(row.path)).filter(path=>path&&!memoryPrivacyBoundary(path));
}

export function graphContext(w:MemoryWriter,role:string,space:string,messages:Evidence[],budget:number,selected=false,batch:Evidence[]=[]){
  const policy=w.permissions(role).value;
  const configured=policy.hybrid??spaceDefaults;
  const question=messages.findLast(m=>m.author==='user')?.text??'';
  const reply=messages.findLast(m=>m.author==='char'||m.author==='assistant')?.text??'';
  const searchText=[question.slice(0,800),reply.slice(0,180),
    messages.slice(-12).map(m=>m.text).join('\n').slice(-1200)].filter(Boolean).join('|');
  // Account batches can span more than the recent chat window. Check older
  // candidate names locally without widening the query sent to an encoder.
  const query=normal([searchText,...batch.filter(m=>m.author==='user').map(m=>m.text)].join('|'));
  const pool=nodes(w,role,space);
  const counts=new Map<string,number>();
  for(const n of pool)counts.set(normal(n.title),(counts.get(normal(n.title))??0)+1);
  const related:Prior[]=[],refs=new Map<string,Node>();
  const byId=new Map(pool.map(node=>[node.id,node]));
  const candidates=materialRows(pool).map(r=>({...r,tags:byId.get(r.id)!.tags}));
  function rank(semantic:SemanticHit[]=[],phrase?:string,limit=budget){
    if(!phrase){
      related.length=0;
      refs.clear();
    }
    const terms=phrase?normal(phrase):query;
    const ranked=rankSpace(candidates,phrase??searchText,configured,semantic,spaceLinks(w,space),
      candidates.filter(r=>names(byId.get(r.id)!).some(n=>terms.includes(normal(n)))),spaceThreshold(configured));
    // Distinct entity references are required for merge review, even for equal text.
    // A graph neighbor alone is insufficient evidence for editing a prior entity.
    for(const hit of ranked.diagnostics){
      if(!hit.passed||!Object.keys(hit.parts).some(k=>k!=='links'))continue;
      const node=byId.get(hit.id)!;
      if(related.length>=15||[...refs.values()].includes(node))continue;
      const reference='prior'+(related.length+1);
      const entry={reference,title:node.title,content:selected?'':Array.from(node.content).slice(0,150).join(''),domain:[node.domain],
        importance:node.importance,credibility:node.credibility,duplicateCount:counts.get(normal(node.title)),
        details:!selected&&'organizerAgent' in policy&&policy.organizerAgent?node.details??node.identity:node.identity,folder:node.folder,tags:node.tags};
      if(Buffer.byteLength(JSON.stringify([...related,entry]))>limit)continue;
      related.push(entry);refs.set(reference,node);
      if(related.length===15)break;
    }
  }
  rank();
  // Only query a ready index. Never upload a passage or rebuild the library on this path.
  const semantic=async(check:()=>unknown,signal?:AbortSignal)=>{
    if(!configured.enabled||!configured.semantic||!pool.length||budget<100)return;
    const index=w.analysisIndex?.(role);
    const rows=materialRows(pool);
    const before=new Map(pool.map(n=>[n.id,digest(n)]));
    const guard=()=>{
      check();
      if(JSON.stringify(policy)!==JSON.stringify(w.permissions(role).value))invalid();
      const current=nodes(w,role,space);
      if(current.length!==before.size||current.some(n=>before.get(n.id)!==digest(n)))invalid();
    };
    const deadline=AbortSignal.timeout(1800);
    const local=signal?AbortSignal.any([signal,deadline]):deadline;
    const hits=await spaceSemantic(index,role,rows,searchText,configured,local,guard);
    guard();
    if(hits?.length)rank(hits);
    return !!hits;
  };
  let paths:string[]|undefined;
  const folders=(limit:number)=>{
    paths=explicitFolders(w,role,space);
    const names=[...new Set([...refs.values()].map(n=>n.folder).filter(Boolean).concat(paths))];
    const result:string[]=[];
    for(const path of names){
      if(result.length===32)break;
      if(Buffer.byteLength(JSON.stringify({folders:[...result,path]}))-1<=limit)result.push(path);
    }
    if(result.length)budget-=Buffer.byteLength(JSON.stringify({folders:result}))-1;
    return result;
  };
  const verify=()=>{
    if(paths&&JSON.stringify(paths)!==JSON.stringify(explicitFolders(w,role,space)))invalid();
    if(JSON.stringify(policy)!==JSON.stringify(w.permissions(role).value))invalid();
    if(!refs.size)return;
    const fresh=new Map(nodes(w,role,space).map(n=>[n.id,digest(n)]));
    for(const n of refs.values())if(fresh.get(n.id)!==digest(n))invalid();
  };
  function lookup(phrase:string,limit=budget){
    verify();
    const before=related.length;
    rank([],phrase,Math.min(budget,limit));
    verify();
    return related.length-before;
  }
  // Audit one bounded page with each eligible space cycle. A page can surface
  // an older duplicate or a changed plan, never authorize an unrelated rewrite.
  function maintain(){
    const last=w.db.prepare(`SELECT json_extract(candidates,'$.extras.cursor') AS cursor FROM memory_current_jobs
      WHERE role_id=? AND destination=? AND state IN ('done','review','rejected')
      AND json_extract(candidates,'$.extras.cursor') IS NOT NULL ORDER BY created DESC,id DESC LIMIT 1`).get(role,space);
    const ordered=pool.filter(n=>!n.locked).sort((a,b)=>a.id.localeCompare(b.id));
    const index=ordered.findIndex(n=>n.id.localeCompare(String(last?.cursor??''))>0);
    const start=index<0?0:index;
    const page=ordered.slice(start,start+6);
    const titles=new Set([...refs.values()].flatMap(n=>names(n).map(normal)));
    const terms=new Set<string>();
    for(const node of page){
      const phrase=names(node).find(n=>n.trim().length>=2&&(titles.has(normal(n))||query.includes(normal(n))));
      if(phrase&&!memoryPrivacyBoundary(phrase)&&!/[|*]/.test(phrase))terms.add(phrase);
    }
    if(terms.size)lookup([...terms].join('|'));
    return {examined:page.length,cursor:page.at(-1)?.id};
  }
  return {related,refs,verify,semantic,lookup,maintain,folders};
}

export function folderPath(raw:string){
  const parts=raw.split(/[\\/]/).map(s=>s.trim()).filter(Boolean);
  if(!parts.length||parts.length>8||parts.some(p=>p==='.'||p==='..'||/[\x00-\x1f]/.test(p)))return invalid();
  return parts.join('/');
}
const folders:Record<string,string>={fact:'事实',preference:'偏好',event:'事件',relationship:'关系',
  character_self:'角色经历',ongoing:'进行中',fiction:'虚构',inference:'推测'};
export function defaultFolder(domain:string){return folders[domain]??'其他'}

export const categoryResult=z.array(z.strictObject({reference:z.string().regex(/^entry([1-9]|10)$/),
  folder:z.string().min(1).max(256)})).max(10);
export type CategoryInput={folders:string[];entries:{reference:string;title:string;excerpt:string}[]};
export function categoryBatch(w:MemoryWriter,role:string,space:string){
  const all=nodes(w,role,space);
  const folders=[...new Set([...all.map(n=>n.folder).filter(Boolean),...explicitFolders(w,role,space)])].sort();
  const batch=all.filter(n=>!n.folder).sort((a,b)=>a.created-b.created||a.id.localeCompare(b.id)).slice(0,10);
  const input:CategoryInput={folders:[],entries:[]};
  const budget=w.permissions(role).value.budget;
  for(const n of batch){
    const entry={reference:'entry'+(input.entries.length+1),title:n.title,excerpt:Array.from(n.content).slice(0,100).join('')};
    if(Buffer.byteLength(JSON.stringify({...input,entries:[...input.entries,entry]}))>budget)break;
    input.entries.push(entry);
  }
  if(batch.length&&!input.entries.length)return fail(422,'memory_input_too_large');
  for(const folder of folders){
    if(Buffer.byteLength(JSON.stringify({...input,folders:[...input.folders,folder]}))<=budget)input.folders.push(folder);
  }
  const key=hash(JSON.stringify([input,batch.slice(0,input.entries.length).map(digest)]));
  return {input,key,apply(result:z.infer<typeof categoryResult>){
    const choices=new Map(categoryResult.parse(result).map(x=>[x.reference,folderPath(x.folder)]));
    if(choices.size!==result.length||choices.size!==input.entries.length)invalid();
    for(const [i,entry] of input.entries.entries()){
      const folder=choices.get(entry.reference);
      if(!folder)return invalid();
      setLabel(w,role,batch[i].id,{folder});
    }
  }};
}

export function bindGraph(w:MemoryWriter,role:string,space:string,items:GraphItem[],messages:Evidence[],refs:Map<string,Node>){
  const all=nodes(w,role,space);
  const touched=new Set<string>();
  for(const [i,item] of items.entries()){
    if(item.folder)item.folder=folderPath(item.folder);
    const sources=messages.filter(m=>item.sources.includes(m.id)&&m.author==='user');
    const evidence=sources.map(m=>normal(m.text));
    const link=item.link;
    if([item.merge,item.update,item.aliasFor,link].filter(Boolean).length>1||item.weight!==undefined&&!link)invalid();
    const graph:NonNullable<GraphItem['graph']>={refs:[],review:false};
    const resolve=(ref:string,write:boolean)=>{
      const node=refs.get(ref);
      if(!node)return invalid();
      if(write){
        if(touched.has(node.id)||node.domain!==item.domain||!sources.length)invalid();
        touched.add(node.id);
      }
      graph.refs.push({id:node.id,digest:digest(node)});
      return node;
    };
    if(item.merge){
      const targets=item.merge.map(r=>resolve(r,true));
      item.merge=targets.map(n=>n.id);
      graph.review=true;
    }else if(item.update||link&&['corrects','conflict','duplicate'].includes(link.type)){
      const prior=resolve(item.update??link!.target,true);
      const subjects=names(prior).map(normal);
      const explicit=evidence.length===1&&!challenged(messages,item,subjects)&&
        correctedClaim(evidence[0],item.content,subjects,prior.content)?evidence[0]:undefined;
      const ambiguous=all.some(n=>n.id!==prior.id&&names(n).some(v=>subjects.includes(normal(v))||explicit?.includes(normal(v))));
      graph.review=!!protectedTarget(prior)||!explicit||ambiguous||!['fact','preference'].includes(item.domain)||
        ![undefined,'corrects'].includes(link?.type)||!subjects.includes(normal(item.title))||
        !!item.details?.entity&&!subjects.includes(normal(item.details.entity));
      item.update=prior.id;
      delete item.link;
    }else if(item.aliasFor){
      if(!item.aliasFor.startsWith('new'))item.aliasFor=resolve(item.aliasFor,true).id;
      graph.review=true;
    }else if(link){
      if(/^new[1-6]$/.test(link.target)){
        const j=Number(link.target.slice(3))-1;
        if(!items[j]||i===j)invalid();
      }else link.target=resolve(link.target,false).id;
      graph.review=link.type==='samePerson';
    }
    if(graph.refs.length||link||graph.review)item.graph=graph;
  }
}

// Run on fresh and persisted proposals. Previously confirmed aliases are inherited
// from stored identities by writeGraph, independently of model-supplied additions.
export function checkAliases(w:MemoryWriter,role:string,space:string,items:GraphItem[],messages:Evidence[]){
  if(!items.length)return;
  const {read,value}=w.permissions(role);
  if((!read||!value.retrieve||value.structure===false)&&!items.some(i=>i.aliasFor||i.details?.aliases?.length))return;
  const all=nodes(w,role,space);
  for(const [i,item] of items.entries()){
    const details=item.details;
    // A later title or canonical identity cannot silently take an already confirmed alias.
    if(!item.aliasFor){
      const claimed=[normal(item.title),...details?.entity?[normal(details.entity)]:[]];
      if(all.some(n=>n.id!==item.update&&!item.merge?.includes(n.id)&&
        n.identity?.aliases.some(a=>claimed.includes(normal(a)))))invalid();
    }
    if(!item.aliasFor&&!details?.aliases?.length)continue;
    const collides=(alias:string)=>items.some(other=>other!==item&&
      [other.title,other.details?.entity,...other.details?.aliases??[]].some(v=>v&&normal(v)===alias));
    const evidence=messages.filter(m=>m.author==='user'&&item.sources.includes(m.id)).map(m=>normal(m.text));
    const target=(id:string)=>{
      const node=all.find(n=>n.id===id);
      if(!node||node.domain!==item.domain||!item.graph?.refs.some(r=>r.id===id&&r.digest===digest(node)))return invalid();
      if(node.identity&&normal(node.identity.entity)!==normal(node.title))return invalid();
      return node;
    };
    if(item.aliasFor){
      if(item.update||item.merge||item.link||details?.aliases?.length)return invalid();
      const alias=normal(item.title);
      let canonical:string[];
      if(/^new[1-6]$/.test(item.aliasFor)){
        const j=Number(item.aliasFor.slice(3))-1,base=items[j];
        if(!base||j>=i||base.aliasFor||base.merge||base.update||base.domain!==item.domain)return invalid();
        if(base.details?.entity&&normal(base.details.entity)!==normal(base.title))return invalid();
        canonical=[base.title];
      }else{
        const prior=target(item.aliasFor);
        canonical=prior.identity?[prior.identity.entity,...prior.identity.aliases]:[prior.title];
      }
      if(collides(alias)||challenged(messages,item,[...canonical,alias])||!aliasEvidence(evidence,canonical,alias)||
        all.some(n=>n.id!==item.aliasFor&&names(n).some(s=>normal(s)===alias)))return invalid();
      item.graph={refs:item.graph?.refs??[],review:true};
      continue;
    }
    if(!details?.entity||!details.aliases?.length)return invalid();
    const entity=normal(details.entity);
    if(normal(item.title)!==entity)return invalid();
    for(const id of item.merge??(item.update?[item.update]:[])){
      const prior=target(id);
      if(normal(prior.identity?.entity??prior.title)!==entity)return invalid();
    }
    for(const raw of details.aliases){
      const alias=normal(raw);
      if(challenged(messages,item,[entity,alias])||!aliasEvidence(evidence,[details.entity],alias)||
        all.some(n=>n.id!==item.update&&!item.merge?.includes(n.id)&&names(n).some(v=>normal(v)===alias))||
        collides(alias))invalid();
    }
    item.graph={refs:item.graph?.refs??[],review:true};
  }
}

export function bindEdges(extras:Extras,items:GraphItem[],messages:Evidence[],refs:Map<string,Node>){
  for(const edge of extras.links){
    if(edge.sources.some(id=>!messages.some(m=>m.id===id&&m.author==='user')))invalid();
    for(const key of ['source','target'] as const){
      const ref=edge[key];
      if(ref.startsWith('new')){
        if(!items[Number(ref.slice(3))-1])invalid();
      }else{
        const n=refs.get(ref);
        if(!n)return invalid();
        edge.refs.push({id:n.id,digest:digest(n)});
        edge[key]=n.id;
      }
    }
    if(edge.source===edge.target)invalid();
  }
}

function connect(w:MemoryWriter,owner:string|null,source:string,target:string,type:string,weight:number,description:string){
  if(source===target)return;
  // One row per directed pair. A redirected edge may only coalesce with an exact match.
  const existing=w.db.prepare(`SELECT coalesce(e.type,'related') AS type,coalesce(e.weight,1) AS weight,
    coalesce(e.description,'') AS description FROM memory_relations r LEFT JOIN memory_space_edges e USING(source,target)
    WHERE r.source=? AND r.target=?`).get(source,target);
  if(existing){
    if(existing.type!==type||existing.weight!==weight||existing.description!==description)invalid();
    return;
  }
  w.db.prepare('INSERT INTO memory_relations VALUES(?,?,?)').run(source,target,owner);
  w.db.prepare('INSERT INTO memory_space_edges VALUES(?,?,?,?,?,?)').run(source,target,owner,type,weight,description);
}

// Caller owns the transaction covering entities, links, receipts and profile.
export function writeGraph(w:MemoryWriter,role:string,space:string,items:GraphItem[],extras?:Extras){
  const owner=spaceOwner(space,role);
  const pool=items.some(i=>i.graph)||extras?.links.length?nodes(w,role,space):[];
  const byId=new Map(pool.map(n=>[n.id,n]));
  for(const edge of extras?.links??[])for(const ref of edge.refs){
    const node=byId.get(ref.id);
    if(!node||digest(node)!==ref.digest)invalid();
  }
  const redirect=new Map<string,string>();
  const result:string[]=[],created:string[]=[];
  for(const item of items){
    const prior=(item.graph?.refs??[]).map(ref=>{
      const n=byId.get(ref.id);
      if(!n||digest(n)!==ref.digest)return invalid();
      return n;
    });
    if(item.aliasFor){
      const id=item.aliasFor.startsWith('new')?result[Number(item.aliasFor.slice(3))-1]:item.aliasFor;
      const live=nodes(w,role,space,created);
      const target=live.find(n=>n.id===id);
      if(!target||protectedTarget(target)||live.some(n=>n.id!==id&&names(n).some(name=>normal(name)===normal(item.title))))return invalid();
      const {tags,folder,...old}=target;
      const entity=old.identity?.entity??old.title;
      const aliases=[...new Set([...old.identity?.aliases??[],item.title])];
      const merged=[...new Set([...tags,entity,...aliases])];
      if(aliases.length>12||merged.length>32)invalid();
      saveMaterial(w,role,{...old,identity:{entity,aliases},updated:Date.now(),version:old.version+1});
      setLabel(w,role,old.id,{tags:merged});
      result.push(old.id);
      continue;
    }
    const replaced=item.merge||item.update?prior:[];
    if(replaced.some(protectedTarget))invalid();
    const entity=item.details?.entity??replaced[0]?.identity?.entity;
    const inherited=replaced.flatMap(n=>n.identity&&entity&&normal(n.identity.entity)===normal(entity)?n.identity.aliases:[]);
    const aliases=[...new Set([...inherited,...item.details?.aliases??[]])];
    if(aliases.length>12)invalid();
    const identity=entity?{entity,aliases}:undefined;
    const tags=[...new Set([...item.tags??[],...replaced.flatMap(n=>n.tags),...identity?[identity.entity,...identity.aliases]:[]])];
    if(tags.length>32)invalid();
    const {id,status}=storeSharedExtraction(w,role,space,{...item,details:extras?.batch?item.details:undefined,credibility:item.credibility??replaced[0]?.credibility},tags,identity,!!replaced.length);
    if(status==='unchanged'&&extras?.batch)extras.batch.reused++;
    if(status==='saved')created.push(id);
    if(status==='saved')setLabel(w,role,id,{folder:replaced.find(n=>n.folder)?.folder||item.folder||defaultFolder(item.domain)});
    for(const {tags,folder,...old} of replaced){
      redirect.set(old.id,id);
      saveMaterial(w,role,{...old,archived:true,version:old.version+1,updated:Date.now()});
    }
    result.push(id);
  }
  const current=(id:string)=>redirect.get(id)??id;
  if(redirect.size)for(const edge of spaceLinks(w,space)){
    if(!redirect.has(edge.source)&&!redirect.has(edge.target))continue;
    w.db.prepare('DELETE FROM memory_relations WHERE source=? AND target=?').run(edge.source,edge.target);
    connect(w,owner,current(edge.source),current(edge.target),edge.type,edge.weight,edge.description);
  }
  for(const [i,item] of items.entries())if(item.link){
    const {target,type,description}=item.link;
    const id=target.startsWith('new')?result[Number(target.slice(3))-1]:current(target);
    if(!id||id===result[i])invalid();
    connect(w,owner,current(result[i]),id,type,item.weight??1,description??'');
  }
  const endpoint=(ref:string)=>ref.startsWith('new')?result[Number(ref.slice(3))-1]:current(ref);
  const seen=new Set<string>();
  for(const e of extras?.links??[]){
    const a=endpoint(e.source),b=endpoint(e.target);
    const pair=JSON.stringify([a,b]);
    if(!a||!b||a===b||seen.has(pair))invalid();
    seen.add(pair);
    connect(w,owner,a,b,e.type,e.weight,e.description);
  }
  return result;
}
