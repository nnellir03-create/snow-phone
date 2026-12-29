import {associations,parse} from './lexicon.ts';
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

// Only a complete phrase can supplement a missed ordinary lookup. Retain
// even one-character names and weekdays the segmenter treats as noise.
export function recalledPhrase(text:string){
  if(text.length>256)return;
  const match=normalize(text).trim().match(/^(?:我|你)?(?:刚刚|刚才)?(?:突然|忽然)?又?(?:想起|想到|记起|还记得)(?:来)?了?(?:咱们|我们)?(?:那次|那回|当时)?在?([\p{Script=Han}]{4,64}?)(?:的事|的事情)?[了吗呢呀啊]?[。!?]*$/u);
  const phrase=match?.[1];
  if(phrase&&/别提|保密|不要提|别说|不要说|别再说/u.test(phrase))return {refused:true} as const;
  // Open questions use the existing subject and date resolver. The answer
  // cannot be expected to contain the interrogative in the question.
  if(!phrase||interrogative.test(phrase)||/谁|几[号点日月年次种个]|怎么|多久/u.test(phrase))return;
  // A version marker and field describe the request, not the stored wording.
  // Leave simple historical questions to the subject-aware version resolver.
  if(/^[^的]+(?:之前|原来|原先|原本|当初)的(?:地址|地点|时间|日期|位置|名字|名称)$/u.test(phrase)
    &&phrase.search(dated)<0&&!/不|没|勿|并非|忘掉|记错|取消|更正/u.test(phrase))return;
  const strict=phrase.includes('的')||phrase.search(dated)>=0||/不|没|勿|并非|忘掉|记错|取消|更正/u.test(phrase);
  if(!strict&&topicKeys(phrase).length<2)return;
  // The capture contains Han characters only. A platform number, date or
  // quantity cannot start or end partway through another numeral.
  const numeral='[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟\\p{Nd}]';
  const digit=new RegExp(numeral,'u');
  const left=digit.test(phrase[0])?'(?<!'+numeral+')':'';
  const right=digit.test(phrase.at(-1)!)?'(?!'+numeral+')':'';
  const literal=new RegExp(left+phrase+right,'u');
  return {literal,strict:strict||digit.test(phrase[0])};
}
export function hasTopic(text:string){return topicKeys(text).length>0}

// Use noun phrases as lexical evidence. Retain identity, explicit dates and
// quantities as constraints even for a semantic paraphrase. No domain aliases.
const dated=/(?:周|星期|礼拜)[一二三四五六日天]|[零一二三四五六七八九十百两\d]{1,8}[年月日号点时分]|[前昨今明后]天/gu;
export function questionEvidence(text:string){
  if(!/\p{Script=Han}/u.test(text)||!/[?？]|[吗呢]\s*[。！!]?$/u.test(text)||text.length>256)return;
  const query=normalize(text);
  const names:string[]=[],terms:string[]=[];
  const dates=query.match(dated)??[];
  const parts=query.split(clauses).filter(Boolean);
  // Only a single relative day in a separate clause can describe the
  // occasion for asking. Keep identifying modifiers across all clauses.
  const scene=dates.length===1&&dayHint(dates[0])!==undefined&&parts.length>1?
    parts.find(part=>part.includes(dates[0])&&parse(part).some(t=>t.tag==='v'||t.tag==='p')):undefined;
  const questions=query.split(/(?<=[。?!\n])/u).filter(s=>s.includes('?')).join(' ');
  const focus=scene&&parse(questions).some(t=>t.tag.startsWith('n')&&!scene.includes(t.word))?
    parts.filter(part=>part===scene||questions.includes(part)||
      parse(part).some(t=>t.tag==='nr'||t.tag==='eng'||t.tag==='uj'||t.tag==='m')).join(','):query;
  const tokens=parse(focus);
  for(let i=0;i<tokens.length;i++){
    const token=tokens[i];
    // A quantified pronoun distinguishes one item from another even
    // when their head nouns and every other word coincide.
    if(token.tag==='r'&&tokens[i+1]?.tag==='m'&&!noise.has(token.word)&&!interrogative.test(token.word))
      names.push(token.word+tokens[i+1].word);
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
  const units=dates.map(date=>new RegExp('(?<![零一二三四五六七八九十百两\\d])'+date,'u'));
  if(names.length+terms.length<2&&!units.length)return;
  const anchors=[...names,...terms];
  const independent=scene&&anchors.some(k=>scene.includes(k))&&anchors.some(k=>!scene.includes(k));
  const negative=/[勿非未否]|不(?:是|爱|喜欢)|别提|保密/u.test(query)||focus.includes('没');
  return (value:string,semantic=false)=>{
    const record=normalize(value);
    if(negative||/不喜欢|不爱|讨厌|并非|不是/u.test(record))return false;
    if(!names.every(name=>record.includes(name)))return false;
    if(!units.every(p=>p.test(record)))
      return !!independent&&record.search(dated)<0&&terms.every(term=>record.includes(term));
    return semantic||terms.every(term=>record.includes(term));
  };
}

function dayHint(query:string){
  if(/前天|\bday before yesterday\b/u.test(query))return 2;
  if(/昨天|昨晚|\byesterday\b/u.test(query))return 1;
  if(/今天|\btoday\b/u.test(query))return 0;
  if(/前几天|\bfew days ago\b/u.test(query))return -1;
}

const change=/(?:改成|改到|改为|改期|更正|纠正|说错|不是.+是|不再|取消了|实际是|\b(?:correction|actually|instead|rescheduled|changed to|no longer|moved to)\b)/iu;
export const decisive=(s:string)=>change.test(s);

// Keep alphanumeric identifiers adjacent to Han text even when they are
// too short to be useful independent ranking terms.
const identifiers=(s:string):string[]=>normalize(s).match(/(?<=\p{Script=Han})[a-z\d]+|[a-z\d]+(?=\p{Script=Han})/gu)??[];
const titles=(s:string)=>Array.from(s.matchAll(/《([^》]+)》/gu),m=>m[1]);
function owner(text:string){
  const at=text.indexOf('的');
  if(at<0)return;
  const token=parse(text.slice(0,at)).at(-1);
  if(token?.tag==='nr'||token?.tag==='r')return token.word;
}

// Resolve changes only within the already scoped original messages. A
// follow-up may depend on the preceding user's words for its subject. Keep
// both messages in that case instead of treating the edit as a standalone fact.
export function corrected<T extends Original>(rows:readonly T[],source:T,query:string){
  const chain=[source];
  let companion:T|undefined;
  if(source.author!=='user')return {chain,companion};
  const keys=topicKeys(query).filter(k=>normalize(source.text).includes(k)&&
    parse(k).some(t=>t.tag.startsWith('n')||t.tag==='eng'));
  const labels=identifiers(source.text);
  const names=titles(source.text);
  let current=source,adjacent=true;
  for(let i=rows.indexOf(source)-1;i>=0;i--){
    const next=rows[i];
    if(next.author!=='user')continue;
    const follows=adjacent;
    adjacent=false;
    if(!decisive(next.text))continue;
    const value=normalize(next.text);
    const person=owner(next.text);
    if(person&&person!==(owner(source.text)??'我'))continue;
    const ids=identifiers(value);
    if(ids.length&&labels.some(k=>!ids.includes(k)))continue;
    if(names.length&&titles(value).length&&!names.some(name=>value.includes(name)))continue;
    const words=new Set(topicKeys(value));
    const contains=(key:string)=>han.test(key)?value.includes(key):words.has(key);
    const shared=topicKeys(current.text).some(key=>!decisive(key)&&contains(key));
    // Keep the identifying start of a multi-word subject and at least
    // one independent link. A later message can omit an interior modifier.
    const sameSubject=keys.every(contains)||contains(keys[0])&&keys.slice(1).some(contains);
    const anchored=shared&&sameSubject&&labels.every(k=>ids.includes(k));
    if(!anchored){
      // Never link on a shared generic noun if the distinguishing name is
      // absent. An adjacent edit with an implicit subject needs its context.
      if(!follows||keys.some(contains)||topicKeys(value.slice(0,value.search(change))).length)continue;
      companion=current;
    }else companion=undefined;
    current=next;
    chain.push(current);
    adjacent=true;
  }
  return {chain,companion};
}

// Extract open predicates from grammar, keeping the original surface form.
// The local dictionary runs without HMM inference. It never supplies facts.
const clauses=/[，。！？,!?；;、\n]/u;
const interrogative=/什么|啥|哪/u;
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

// Direct quotations need no particular object name, length or measure.
// A lexical association with another action is weaker and must be grounded
// by descriptive terms. In either case retain the speaker's complete words.
function actionMatch(text:string,predicates:Set<string>,related:Set<string>){
  const tokens=parse(text);
  const direct=tokens.findIndex(t=>predicates.has(t.word));
  const aspect=tokens.findIndex(t=>t.tag==='ul'||t.tag==='ug');
  const at=direct>=0?direct:aspect-1;
  if(at<0)return;
  const lead=tokens.slice(tokens.slice(0,at).findLastIndex(t=>clauses.test(t.word))+1,at);
  const speaker=lead.findLastIndex(t=>t.tag==='r');
  if(speaker>=0&&lead[speaker].word!=='我'||lead.some(t=>t.tag==='c'))return 'exclude';
  if(speaker>=0&&lead.slice(speaker+1).some(t=>t.tag.startsWith('n'))&&!lead.some(t=>t.tag==='p'))return 'exclude';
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
  if(direct<0&&!object.some(t=>related.has(t.word)))return;
  if(rest.some(t=>predicates.has(t.word)||t.tag==='c'))return 'conflict';
  if(direct>=0)return 'direct';
  const phrase=terms.map(t=>t.word).join('');
  const keys=topicKeys(phrase);
  if(keys.some(k=>related.has(k)||keys.some(other=>other!==k&&phrase.indexOf(other)>=phrase.indexOf(k)+k.length)))return 'related';
}

// Rows are newest first. A veto and an empty lexical ranking are different
// outcomes. Even a lexical miss can leave eligible originals for local ranking.
export function dialogueScope(query:string,rows:readonly Original[],now:number,offset:number|undefined,
  visibleTopic:(index:number)=>boolean,recent:readonly string[]){
  const question=actionQuestion(query);
  if(!question)return question;
  const {predicates,parts,index}=question;
  const hint=dayHint(query);
  if(/(?:周|星期|礼拜)[一二三四五六日天]|\d+[年月日号]/u.test(query)||hint===-1)return false;
  const date=(at:number)=>Math.floor((at+(offset??0)*60000)/day);
  const unknownDay=hint!==undefined&&offset===undefined;
  if(unknownDay&&(hint!==0||!index||dayHint(parts.slice(index).join(' '))!==undefined))return false;
  const timely=(row:Original)=>unknownDay?now-row.createdAt<day:hint===undefined||date(now)-date(row.createdAt)===hint;
  let anchor:number|undefined;
  const later=parts.slice(index+1).find(p=>interrogative.test(p));
  const keys=later?topicKeys(later.split(interrogative).at(-1)!):[];
  const mentioned=(text:string)=>keys.length>0&&keys.every(k=>normalize(text).includes(k));
  // A visible second subject establishes sequence only when the saved
  // user message supports it. Neither client hints nor a character's reply
  // may resolve competing events or substitute for a calendar date.
  if(unknownDay||recent.some(mentioned)){
    if(!later||!keys.length)return false;
    anchor=rows.findIndex((r,i)=>r.author==='user'&&timely(r)&&!tentative.test(r.text)&&
      mentioned(r.text)&&visibleTopic(i));
    if(anchor<0)return false;
    // The secondary topic is already in view, not a competing answer.
    for(const verb of predicates)if(later.includes(verb))predicates.delete(verb);
  }
  const related=associations(predicates);
  const focus=parse(parts[index].split(interrogative)[0]).filter(t=>t.tag.startsWith('n')||t.tag==='eng')
    .map(t=>normalize(t.word));
  const allowed:number[]=[],sources:number[]=[],denied:string[][]=[],timeline:number[]=[];
  for(const [i,row] of rows.entries()){
    if(row.author!=='user'||!timely(row)||anchor===i)continue;
    const value=row.text.trim();
    if(/[？?给帮替送]/u.test(value)||otherDate.test(value))continue;
    if(anchor===undefined||i>anchor)timeline.push(i);
    const kind=actionMatch(value,predicates,related);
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
  return {allowed:anchor===undefined?allowed:allowed.filter(i=>i>anchor!),sources,anchor,timeline,focus};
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
