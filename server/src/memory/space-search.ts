import type {Bucket} from './ob.ts';
import {type Weights,type LocalIndex,topical,vectors} from './hybrid.ts';
import {memoryPrivacyBoundary} from '../core/tool-selection.ts';

type Edge={source:string;target:string;weight:number};
type Hit={id:string;score:number;parts:Record<string,number>;matched:number};
export type SearchBranch={text:string;tokens:Set<string>;ids:Set<string>};
export type SemanticHit={id:string;score:number;term?:number};
export const spaceDefaults:Weights={enabled:true,mode:'balanced',lexical:10,tags:0,semantic:0,links:0.4};
// A saved low-scale configuration can produce a perfect keyword score below 0.025.
export function spaceThreshold(w:Weights){
  const scale=Math.max(w.lexical,w.tags,w.semantic);
  return w.enabled&&!w.scale&&scale<=3?0.025*scale/10:0.025;
}
const clean=(s:string)=>s.normalize('NFKC').toLowerCase();
const words=new Intl.Segmenter('zh',{granularity:'word'});
export function spaceQuery(text:string,phrases=text.includes('|')){
  const distinct=new Map<string,string>(),parts=new Set<string>();
  const keep=(s:string)=>{
    const body=s.replaceAll('*','').trim();
    if(body.length>=2&&body.length<=24&&/[\p{L}\p{N}]/u.test(body))parts.add(s);
  };
  for(const raw of text.split(phrases?'|':/\s+/u)){
    const value=raw.trim(),key=clean(value);
    if(!key||distinct.has(key))continue;
    distinct.set(key,value);
    keep(key);
    if(!key.includes('*'))for(const word of words.segment(key))if(word.isWordLike)keep(word.segment);
  }
  return {keywords:[...distinct.values()].slice(0,8),tokens:[...parts].sort((a,b)=>b.length-a.length).slice(0,32)};
}
// Ordered literal spans avoid regular expression backtracking on user input.
function matches(value:string,token:string){
  let offset=0;
  for(const part of token.split('*')){
    const span=part.trim();
    if(!span)continue;
    const pos=value.indexOf(span,offset);
    if(pos<0)return false;
    offset=pos+span.length;
  }
  return offset>0;
}
// A tool may intentionally browse a complete ranking. An unsolicited
// suggestion needs an independently credible winner. Keep lower English
// cosine scores only when they separate from both runner-up and background.
function automaticHits(hits:SemanticHit[],text:string,rows:Bucket[],episodes=false){
  const first=hits[0];
  if(!first)return [];
  const latin=/\p{Script=Latin}/u.test(text)&&!/[\p{Script=Han}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text);
  const target=rows.find(r=>r.id===first.id)?.content??'';
  const cross=latin?/\p{Script=Han}/u.test(target):/\p{Script=Han}/u.test(text)&&/\p{Script=Latin}/u.test(target)&&!/\p{Script=Han}/u.test(target);
  const lead=first.score-(hits[1]?.score??first.score);
  const minimum=cross&&lead>.035 ? .78 : latin ? .79 : .86;
  if(first.score<minimum)return [];
  if(!episodes&&hits.length>1&&first.score-hits[1].score<.012)return [];
  if(hits.length>=6&&first.score-hits[Math.floor(hits.length/2)].score<(latin ? .035 : .022))return [];
  if(!episodes)return [first];
  // A common subject is already corroborated locally. Equally strong
  // episodes may be complementary, including the last row in a short list.
  const band=latin ? .035 : .022;
  const selected=[first];
  for(let i=1;i<hits.length;i++){
    const hit=hits[i];
    if(hit.score<(latin ? .79 : .86)||first.score-hit.score>band)break;
    if(hits.length>=6&&hit.score-hits[Math.floor(hits.length/2)].score<band)break;
    selected.push(hit);
  }
  return selected;
}

export async function spaceSemantic(index:LocalIndex|undefined,role:string,rows:Bucket[],text:string,
    weights:Weights,signal:AbortSignal,verify:()=>void,branches?:SearchBranch[],wholeTurn?:{ready:number;episodes?:boolean}){
  if(!weights.enabled||!weights.semantic)return [];
  // A conversation is one query. Preserve its word order, negation and
  // qualifiers instead of treating whitespace or pipes as alternatives.
  const keywords=wholeTurn?[text]:spaceQuery(text).keywords;
  if(!keywords.length||!topical(text)||keywords.some(memoryPrivacyBoundary))return [];
  verify();
  if(!index?.encoder||!(wholeTurn?.ready??index.status(role,rows).ready))return;
  const targets=keywords.map((keyword,term)=>{
    const branch=branches?.find(b=>clean(b.text)===clean(keyword));
    return {keyword,term,scope:branch?rows.filter(row=>branch.ids.has(row.id)):rows};
  }).filter(t=>t.scope===rows||index.status(role,t.scope).ready);
  if(!targets.length)return;
  const scopes=[...new Set(targets.map(t=>t.scope))];
  const encoder=index.encoder,{version,dimensions}=encoder;
  const guard=()=>{
    verify();
    if(version!==encoder.version||dimensions!==encoder.dimensions||!wholeTurn&&scopes.some(scope=>!index.status(role,scope).ready))
      throw Error('Incompatible memory index');
  };
  try{
    guard();
    const queries=await vectors(encoder,targets.map(t=>'query: '+t.keyword),signal,undefined,guard);
    guard();
    return queries.flatMap((q,i)=>{
      const {scope,term}=targets[i];
      const hits=index.readySearch(role,scope,q,verify,true);
      return (wholeTurn?automaticHits(hits,text,scope,wholeTurn.episodes):hits).map(hit=>({...hit,term}));
    });
  }catch{verify()}
}
export function byEntity(rows:Bucket[]){
  const groups=new Map<string,Bucket[]>();
  for(const row of rows){
    const id=row.material?.id??row.id,group=groups.get(id);
    if(group)group.push(row);
    else groups.set(id,[row]);
  }
  return groups;
}
export function rankSpace(rows:Bucket[],text:string,weights:Weights,semantic:SemanticHit[],edges:Edge[],exact:Bucket[]=[],threshold=0,branches?:SearchBranch[]){
  const {tokens,keywords}=spaceQuery(text),query=clean(text.trim());
  const [k,v,e]=weights.mode==='keyword'?[1.3,0.8,0.9]:weights.mode==='semantic'?[0.8,1.3,1.1]:[1,1,1];
  const effective=weights.enabled?{lexical:weights.lexical*k,tags:weights.tags*k,semantic:weights.semantic*v,links:weights.links*e}:
    {lexical:10,tags:0,semantic:0,links:0};
  const norm=1/Math.sqrt(Math.max(1,keywords.length));
  const byId=new Map(rows.map(r=>[r.id,r])),segments=byEntity(rows),scores=new Map<string,Hit>();
  const importance=(r:Bucket)=>r.material?.origin==='document'?1:r.importance/10;
  const counts={lexical:0,tags:0,reverse:0,semantic:0,edges:0};
  function add(id:string,channel:string,value:number,matched=0){
    if(!byId.has(id)||!Number.isFinite(value)||value===0)return;
    const hit:Hit=scores.get(id)??{id,score:0,parts:{},matched:0};
    hit.parts[channel]=(hit.parts[channel]??0)+value;
    hit.matched=Math.max(hit.matched,matched);
    hit.score+=value;
    scores.set(id,hit);
  }
  const literal=new Set(exact.map(r=>r.id));
  for(const channel of ['lexical','tags'] as const){
    const weight=effective[channel];
    if(!weight)continue;
    const candidates=rows.map(row=>{
      const values=(channel==='tags'?row.tags:[row.title,row.content]).map(clean);
      const count=tokens.filter(t=>(!branches||branches.some(b=>b.ids.has(row.id)&&b.tokens.has(t)))&&
        values.some(value=>matches(value,t))).length;
      return {row,count};
    }).filter(x=>x.count||channel==='lexical'&&literal.has(x.row.id))
      .sort((a,b)=>b.count-a.count||importance(b.row)-importance(a.row)||
        (b.row.material?.updated??Date.parse(b.row.created))-(a.row.material?.updated??Date.parse(a.row.created))||
        (a.row.material?.chunkIndex??0)-(b.row.material?.chunkIndex??0)||a.row.id.localeCompare(b.row.id));
    counts[channel]=candidates.length;
    candidates.forEach(({row,count},i)=>add(row.id,channel,
      weight*importance(row)*(1+0.6*count/Math.max(1,tokens.length))/(61+i),count));
  }
  for(const row of rows){
    const title=clean(row.title.trim());
    if(effective.lexical&&title.length>=2&&row.material?.origin!=='document'&&
      (branches?branches.some(b=>b.ids.has(row.id)&&clean(b.text).includes(title)):query.includes(title)))
      add(row.id,'reverse',effective.lexical*importance(row)/(61+counts.reverse++));
  }
  const ranks=new Map<number,number>(),matchedIds=new Set<string>();
  if(effective.semantic)for(const {id,score,term=0} of semantic){
    const row=byId.get(id);
    if(!row)continue;
    const rank=(ranks.get(term)??0)+1;
    ranks.set(term,rank);
    matchedIds.add(id);
    add(id,'semantic',(Math.sqrt(importance(row))/(60+rank)+score*effective.semantic)*norm);
  }
  counts.semantic=matchedIds.size;
  const sorted=()=>[...scores.values()].sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
  if(effective.links)for(const seed of sorted().filter(h=>h.score>0).slice(0,10)){
    const score=seed.score,source=byId.get(seed.id)?.material?.id??seed.id;
    for(const edge of edges){
      const id=edge.source===source?edge.target:edge.target===source?edge.source:undefined;
      const targets=id&&segments.get(id);
      if(!targets)continue;
      counts.edges++;
      for(const row of targets)add(row.id,'links',(score*edge.weight+0.03)*effective.links/targets.length);
    }
  }
  const seen=new Set<string>();
  const diagnostics=sorted().map(hit=>{
    const content=byId.get(hit.id)!.content,duplicate=seen.has(content),passed=hit.score>=threshold;
    if(passed)seen.add(content);
    return {...hit,duplicate,passed};
  });
  const selected=diagnostics.filter(d=>d.passed&&!d.duplicate);
  const debug={tokens,keywords,threshold,effective,norm,counts,scope:rows.length,scored:diagnostics.length,
    passed:diagnostics.filter(d=>d.passed).length,ids:selected.map(d=>d.id)};
  return {debug,diagnostics,rows:selected.map(d=>byId.get(d.id)!)};
}
