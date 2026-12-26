import {cut_all,tag} from 'jieba-wasm';
const words=new Intl.Segmenter('zh',{granularity:'word'});
const noise=new Set([
  '我 你 他 她 它 的 是 了 啊 吗 呀 吧 呢 和 在 就 也 都 要 去 有 又 还 过 想 很 把 没 不 哦 嗯 嘛',
  '你在 好久 不见 问题 知道 不知道 明白 吃饭 之前 之后 几天 说话 说说 聊天 时候 记忆 一下 一起去',
  '你好 早安 晚安 哈哈 嗯嗯 好的 好啊 谢谢 早上 晚上 下午 我们 你们 他们 怎么 怎样 什么 哪里 为什么',
  '可以 不用 没有 不是 这个 那个 事情 那件事 记得 说的 说过 还是 关于 现在 最近 以前 上次 那天',
  '今天 明天 昨天 昨晚 前天 前几天 周末 周一 周二 周三 周四 周五 周六 周日 已经 一起 又要 还有',
  '还好 过得 睡了 哈喽 宝贝 回事 怎样了 怎么样 在吗 好吗 不错 真的 当然 much things alright hi going',
  'hello there hey good morning night thanks thank please yes okay sure how what when why where who',
  'doing fine evening afternoon soon see lot our here some few now then before after else anything know',
  'the and but for this that these those you your our his her they them does did are was were have has',
  'had can could would should with just not about from tell said remember again last time today tomorrow yesterday days ago'
].join(' ').split(' '));
const normalize=(text:string)=>text.normalize('NFKC').toLowerCase();
const han=/^\p{Script=Han}+$/u;
const day=86400000;

// Segment only the query. Keep adjacent phrases as ranking evidence, not extra independent hits.
const shortFunctionWords=new Set('am an as at be by do go he if in is it me my no of on or so to up us we'.split(' '));
function terms(text:string,keepShort=false){
  const keys=new Set<string>(),phrases=new Set<string>();
  let previous='',end=0;
  for(const {segment,index,isWordLike} of words.segment(normalize(text.slice(-2048)))){
    if(keys.size>=24)break;
    if(segment===' ')continue;
    const chinese=han.test(segment);
    const short=keepShort&&/^\p{Script=Latin}{2}$/u.test(segment)&&!shortFunctionWords.has(segment);
    if(!isWordLike||noise.has(segment)||(!chinese&&!short&&!/^[\p{Script=Latin}][\p{Script=Latin}\d]{2,39}$/u.test(segment))){
      previous='';
      continue;
    }
    if(chinese&&segment.length===1){
      if(previous.length===1&&index===end)keys.add(previous+segment);
    }else{
      keys.add(segment);
      if(previous&&han.test(previous)===chinese&&index===end+(chinese?0:1))
        phrases.add(previous+(chinese?'':' ')+segment);
    }
    previous=segment;end=index+segment.length;
  }
  return {keys:[...keys],phrases:[...phrases]};
}

export function topicKeys(text:string){return terms(text).keys}
export function fallbackTopicKeys(text:string){
  // Strip only the possessive suffix in the lookup copy, before segmentation.
  return terms(text.slice(-2048).replace(/(\p{Script=Latin})['’]s(?![\p{L}\p{N}])/giu,'$1'),true).keys;
}
export function hasTopic(text:string){return topicKeys(text).length>0}

// Use noun phrases as lexical evidence. Retain identity, explicit dates and
// quantities as constraints even for a semantic paraphrase. No domain aliases.
const dated=/(?:周|星期|礼拜)[一二三四五六日天]|[零一二三四五六七八九十百两\d]{1,8}[年月日号点时分]|[前昨今明后]天/gu;
export function questionEvidence(text:string){
  if(!/\p{Script=Han}/u.test(text)||!/[?？]|[吗呢]\s*[。！!]?$/u.test(text)||text.length>256)return;
  const query=normalize(text);
  const names:string[]=[],terms:string[]=[];
  const tokens=parse(query);
  for(let i=0;i<tokens.length;i++){
    const token=tokens[i];
    if(token.tag==='eng'){
      names.push(token.word);
      continue;
    }
    if(!/^(?:n|j|l|a)/u.test(token.tag)||noise.has(token.word))continue;
    let phrase=token.word,person=token.tag==='nr';
    while(tokens[i+1]&&/^(?:n|j|l|a)/u.test(tokens[i+1].tag)&&!noise.has(tokens[i+1].word)){
      i++;
      person||=tokens[i].tag==='nr';
      phrase+=tokens[i].word;
    }
    if(tokens[i+1]?.tag==='p'&&!person){
      // Do not drop a qualifier attached to the following possessive.
      if(tokens[i+3]?.tag==='uj')phrase+=tokens[i+1].word+tokens[i+2].word;
      else if(tokens[i+2]?.tag==='j'||tokens[i+2]?.tag==='nr')continue;
    }
    if(person)names.push(phrase);
    else if(tokens[i-1]?.word!=='什么')terms.push(phrase);
  }
  const units=Array.from(query.matchAll(dated),m=>new RegExp('(?<![零一二三四五六七八九十百两\\d])'+m[0],'u'));
  if(names.length+terms.length<2&&!units.length)return;
  const negative=/[没勿非未否]|不(?:是|爱|喜欢)|别提|保密/u.test(query);
  return (value:string,semantic=false)=>{
    const record=normalize(value);
    if(negative||/不喜欢|不爱|讨厌|并非|不是/u.test(record))return false;
    if(!units.every(p=>p.test(record))||!names.every(name=>record.includes(name)))return false;
    return semantic||terms.every(term=>record.includes(term));
  };
}

function dayHint(query:string){
  if(/前天|\bday before yesterday\b/u.test(query))return 2;
  if(/昨天|昨晚|\byesterday\b/u.test(query))return 1;
  if(/今天|\btoday\b/u.test(query))return 0;
  if(/前几天|\bfew days ago\b/u.test(query))return -1;
}

export const decisive=(s:string)=>/(?:改成|改到|改为|改期|更正|纠正|说错|不是.+是|不再|取消了|实际是|\b(?:correction|actually|instead|rescheduled|changed to|no longer|moved to)\b)/iu.test(s);

// Keep alphanumeric identifiers adjacent to Han text even when they are
// too short to be useful independent ranking terms.
const identifiers=(s:string):string[]=>normalize(s).match(/(?<=\p{Script=Han})[a-z\d]+|[a-z\d]+(?=\p{Script=Han})/gu)??[];
const owner=(s:string)=>s.includes('的')?parse(s.split('的',1)[0]).findLast(t=>t.tag==='nr'||t.tag==='r')?.word:undefined;

// Follow explicit changes in source order, including an edit whose object
// names the old value instead of repeating the original predicate.
export function corrected<T extends Original>(rows:readonly T[],source:T,query:string){
  const chain=[source];
  if(source.author!=='user')return chain;
  const keys=topicKeys(query).filter(k=>normalize(source.text).includes(k)&&
    parse(k).some(t=>t.tag.startsWith('n')||t.tag==='eng'));
  const labels=identifiers(source.text);
  let current=source;
  for(let i=rows.indexOf(source)-1;i>=0;i--){
    const next=rows[i];
    if(next.author!=='user'||!decisive(next.text))continue;
    const value=normalize(next.text);
    if(!keys.every(k=>value.includes(k))||!labels.every(k=>identifiers(value).includes(k)))continue;
    if(!topicKeys(current.text).some(key=>!decisive(key)&&value.includes(key)))continue;
    const person=owner(next.text);
    if(person&&person!==(owner(source.text)??'我'))continue;
    current=next;
    chain.push(current);
  }
  return chain;
}

// Extract open predicates from grammar, keeping the original surface form.
// The local dictionary runs without HMM inference. It never supplies facts.
const clauses=/[，。！？,!?；;、\n]/u;
const interrogative=/什么|啥|哪/u;
const parse=(text:string)=>tag(text,false).filter(t=>t.word.trim());
function actionQuestion(query:string){
  if(!interrogative.test(query)||!query.includes('我'))return;
  const parts=query.split(clauses);
  const predicates=new Set<string>();
  let index=-1;
  for(const [i,part] of parts.entries()){
    const at=part.search(interrogative);
    if(at<1)continue;
    const tokens=parse(part.slice(0,at));
    const subject=tokens.findLastIndex(t=>t.tag==='r');
    if(subject<0&&!predicates.size||subject>=0&&tokens[subject].word!=='我')continue;
    const frame=tokens.slice(subject+1);
    const aspect=frame.findIndex(t=>t.tag==='ul'||t.tag==='uj'||t.tag==='ug');
    const verb=frame[aspect<0?frame.length-1:aspect-1];
    if(!verb||aspect<0&&!verb.tag.startsWith('v'))continue;
    const prefix=frame.slice(0,frame.indexOf(verb));
    if(prefix.some(t=>t.tag==='nr'||t.tag==='r'||t.tag==='n')&&!prefix.some(t=>t.tag==='p'))continue;
    if(/[没未不]/u.test(prefix.at(-1)?.word??''))return false;
    if(index<0)index=i;
    predicates.add(verb.word);
  }
  if(predicates.size)return {predicates,parts,index};
}
export const hasActionQuestion=(query:string)=>!!actionQuestion(query);

const tentative=/[没未不猜]|打算|准备|计划|考虑|想要|想买|想选|我要|明天|也许|可能/u;
const otherDate=/昨天|昨晚|前天|明天|上周|上次|(?:周|星期)[一二三四五六日天]|[零一二三四五六七八九十两\d][年月日号]/u;
type Original={author:string;text:string;createdAt:number};
const compound=(verb:string,word:string)=>words.segment(verb+word).containing(0)?.segment===verb+word;

// A different predicate is never a lexical hit by itself. A classifier can
// connect it to the question only when ICU recognizes the joined word AND
// the object carries its own description. Keep this as a related quote only.
function actionMatch(text:string,predicates:Set<string>){
  const tokens=parse(text);
  const direct=tokens.findIndex(t=>predicates.has(t.word));
  const aspect=tokens.findIndex(t=>t.tag==='ul'||t.tag==='ug');
  const at=direct>=0?direct:aspect-1;
  if(at<0)return;
  const lead=tokens.slice(tokens.slice(0,at).findLastIndex(t=>clauses.test(t.word))+1,at);
  const speaker=lead.findLastIndex(t=>t.tag==='r');
  if(speaker>=0&&lead[speaker].word!=='我'||lead.some(t=>t.tag==='c'))return 'exclude';
  if(speaker>=0&&lead.slice(0,speaker).some(t=>t.tag==='v'||t.tag==='nr'))return 'exclude';
  if(speaker<0&&lead.some(t=>t.tag==='nr'||t.tag==='a'||direct>=0&&t.tag==='n'))return 'exclude';
  const rest=tokens.slice(at+1);
  const end=rest.findIndex(t=>clauses.test(t.word));
  const object=rest.slice(0,end<0?undefined:end).filter(t=>t.tag!=='x'&&!t.tag.startsWith('u'));
  const terms=object.filter(t=>t.tag!=='q'&&t.tag!=='m'&&t.tag!=='r');
  if(tentative.test(text)){
    if(direct<0||!/[没未不]/u.test(text))return 'exclude';
    // An objectless retraction can refer to the previous claim. A named
    // denial can only contradict the same object.
    return {denied:terms.map(t=>t.word)};
  }
  if(lead.slice(speaker+1).some(t=>t.tag==='v')&&direct>=0)return 'exclude';
  if(!terms.length)return;
  if(rest.some(t=>predicates.has(t.word)||t.tag==='c'))return 'conflict';
  if(direct<0){
    const unit=object.find(t=>t.tag==='q');
    if(!unit||!Array.from(predicates).some(p=>compound(p,unit.word)))return;
    // An isolated category plus a measure is weak evidence. Look for a
    // distinct modifier of the noun, never a minimum name length.
    const phrase=terms.map(t=>t.word).join('');
    const keys=topicKeys(phrase);
    return keys.some(k=>keys.some(other=>other!==k&&phrase.indexOf(other)>=phrase.indexOf(k)+k.length))?'related':'exclude';
  }
  // A quantified generic activity can be a dictionary verb in its own
  // right. Require an independent description or name in that case.
  const verb=tokens[at].word;
  const routine=(word:string)=>cut_all(word).some(part=>{
    const [entry]=parse(verb+part);
    return entry?.word===verb+part&&entry.tag==='v';
  });
  if(object.some(t=>t.tag==='m')&&terms.every(t=>t.tag==='n'&&routine(t.word)))return 'exclude';
  return 'direct';
}

// Rows are newest first. A veto and an empty lexical ranking are different
// outcomes. Even a lexical miss can leave eligible originals for local ranking.
export function dialogueScope(query:string,rows:readonly Original[],now:number,offset:number|undefined,
  visibleTopic:(index:number)=>boolean){
  const question=actionQuestion(query);
  if(!question)return question;
  const {predicates,parts,index}=question;
  const hint=dayHint(query);
  if(/(?:周|星期|礼拜)[一二三四五六日天]|\d+[年月日号]/u.test(query)||hint===-1)return false;
  let anchor:number|undefined;
  if(hint!==undefined&&offset===undefined){
    // Only an independent, visible later topic can ground a conversation
    // recap. It never establishes a calendar date for the earlier event.
    if(hint!==0||!index||dayHint(parts.slice(index).join(' '))!==undefined)return false;
    const later=parts.slice(index+1).find(p=>interrogative.test(p));
    if(!later)return false;
    const keys=topicKeys(later.split(interrogative).at(-1)!);
    if(!keys.length)return false;
    anchor=rows.findIndex((r,i)=>r.author==='user'&&now-r.createdAt<day&&!tentative.test(r.text)&&
      keys.every(k=>normalize(r.text).includes(k))&&visibleTopic(i));
    if(anchor<0)return false;
    // The secondary topic is already in view, not a competing answer.
    for(const verb of predicates)if(later.includes(verb))predicates.delete(verb);
  }
  const date=(at:number)=>Math.floor((at+(offset??0)*60000)/day);
  const allowed:number[]=[],sources:number[]=[],denied:string[][]=[];
  for(const [i,row] of rows.entries()){
    if(row.author!=='user'||anchor!==undefined&&(now-row.createdAt>=day||anchor===i))continue;
    if(hint!==undefined&&anchor===undefined&&date(now)-date(row.createdAt)!==hint)continue;
    const value=row.text.trim();
    if(/[？?给帮替送]/u.test(value)||otherDate.test(value))continue;
    const kind=actionMatch(value,predicates);
    if(kind==='conflict')return false;
    if(typeof kind==='object'){
      if(!kind.denied.length)return false;
      denied.push(kind.denied);
      continue;
    }
    if(kind==='exclude'||tentative.test(value)||denied.some(keys=>keys.every(k=>value.includes(k))))continue;
    if(kind)sources.push(i);
    allowed.push(i);
  }
  if(new Set(sources.map(i=>rows[i].text)).size>1)return false;
  if(anchor!==undefined&&sources.some(i=>i<=anchor))return false;
  return {allowed:anchor===undefined?allowed:allowed.filter(i=>i>anchor!),sources,anchor};
}

export function rankMidterm(current:string,recent:readonly string[],rows:readonly {text:string;createdAt:number}[],
  now:number,utcOffsetMinutes?:number):number[]{
  const {keys:topics,phrases}=terms(current);
  const keys=topics.filter(key=>key!=='的是');
  if(!keys.length||!rows.length)return [];
  const context=terms(recent.join('\n')).keys.filter(key=>!keys.includes(key));
  const hint=utcOffsetMinutes===undefined?undefined:dayHint(normalize(current));
  const date=(at:number)=>Math.floor((at+(utcOffsetMinutes??0)*60000)/day);
  const today=date(now);
  const labels=identifiers(current);
  const frequency=keys.map(()=>0);
  const matches=rows.flatMap(({text,createdAt},index)=>{
    const value=normalize(text);
    if(labels.length&&!labels.every(k=>identifiers(value).includes(k)))return [];
    let latin:string|undefined;
    const contains=(key:string)=>han.test(key)?value.includes(key):
      (latin??=' '+value.replace(/[^\p{Script=Latin}\d]+/gu,' ')+' ').includes(' '+key+' ');
    const hits:number[]=[];
    for(const [i,key] of keys.entries()){
      if(!contains(key))continue;
      hits.push(i);
      frequency[i]++;
    }
    if(!hits.length)return [];
    const age=today-date(createdAt);
    const time=hint===-1?age>=2:age===hint;
    const bonus=Number(phrases.some(contains))+0.5*Number(context.some(contains))+Number(time);
    return [{index,hits,bonus,createdAt}];
  });
  // One distinctive anchor or two separate topic terms. Repetition in a message counts once.
  const weights=frequency.map(n=>1+Math.log2((rows.length+1)/(n+1)));
  return matches.filter(({hits})=>hits.length>=2||rows.length<8||frequency[hits[0]]<=rows.length/2)
    .map(({index,hits,bonus,createdAt})=>({index,createdAt,score:hits.reduce((s,i)=>s+weights[i],bonus)}))
    .sort((a,b)=>b.score-a.score||b.createdAt-a.createdAt).map(m=>m.index);
}
