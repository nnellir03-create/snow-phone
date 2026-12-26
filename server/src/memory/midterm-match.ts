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

// Unlike ranking terms, question constraints must retain dates, numbers and
// even one-character names. Only split at grammatical boundaries, never inside
// an unknown word. Adjacent words form a single literal phrase.
const framing=new Set([
  '我 我们 我又 你 你们 她 它 他 咱们 咱 俩 那个 这个 那件 之前 当时 平时 上回 已经 刚 还 又 最',
  '的 是 了 吗 呀 呢 来着 给 在 到 去 能 要 一下 一遍 麻烦 提醒 记得 忘了 确认 我想 再说 聊到',
  '多少 什么 什么东西 啥 哪个 哪儿 哪里 几号 路过 经过 回到 来到 走进 放在 放了',
  '拿 报 挑 买 好了'
].join(' ').split(' '));
const dated=/(?:周|星期|礼拜)[一二三四五六日天]|[零一二三四五六七八九十百两\d]{1,8}[年月日号点时分]|[前昨今明后]天/u;
export function questionEvidence(text:string){
  if(!/\p{Script=Han}/u.test(text)||!/[?？]|[吗呢]\s*[。！!]?$/u.test(text))return;
  const query=normalize(text);
  if(query.length>256)return;
  // A visit can prompt a question about an undated fact. It cannot establish
  // the date of a saved appointment or disambiguate two dated events.
  const visit=query.match(/^(今天|昨天|前天)(?=路过|经过|来到|走进|回到)/u)?.[1];
  const parts=query.slice(visit?.length??0).split(/[,。!?;，；\n]/u);
  const required:string[]=[];
  for(let part of parts){
    part=part.trim();
    if(/^(?:请)?用(?:中文|英文|汉语|英语)(?:回我|回答|回复我?)$/u.test(part))continue;
    part=part.replace(/^(?:等会儿?|待会儿?)(?=给)/u,'').replace(/^(?:绕|转|走)了一圈(?=回到|来到|经过)/u,'')
      .replace(/(?:还记得不|是哪一种|是几号|是多少)(?:吗)?$/u,'')
      .replace(/(?:门口|附近)了$/u,'').replace(/哪(?:种|一个)/gu,' ')
      .replace(/约的是/gu,' ').replace(/过(?=生日)/gu,' ')
      .replace(/第(?=\d)/gu,' ')
      .replace(/(?:买|带)(?:点|杯|份)(?:吃|喝)的$/u,'')
      .replace(/(?:给|才)?想起来?还?有(?:东西|事情)没(?:拿|取|办|做)$/u,'');
    if(/[不没勿非未否]|别提|保密/u.test(part))return ()=>false;
    let phrase='';
    const flush=()=>{if(phrase)required.push(phrase);phrase=''};
    for(const {segment,isWordLike} of words.segment(part)){
      if(!isWordLike||framing.has(segment)){flush();continue}
      if(/^[\p{Script=Latin}\d]+$/u.test(segment)){flush();required.push(segment)}
      else phrase+=segment;
    }
    flush();
  }
  if(!required.some(p=>p.length>=2)||required.length<2&&!dated.test(query))return;
  // A number elsewhere in the record (e.g. a floor) cannot satisfy a window number.
  const units=Array.from(query.matchAll(/[零一二三四五六七八九十百两\d]+[年月日号点时分楼层室]/gu),
    m=>new RegExp('(?<![零一二三四五六七八九十百两\\d])'+m[0],'u'));
  const constraints=required.map(p=>{
    if(/^[\p{Script=Latin}\d]+$/u.test(p))return new RegExp('(?<![\\p{Script=Latin}\\d])'+p+'(?![\\p{Script=Latin}\\d])','u');
    if(p==='爱'||p==='喜欢')return /爱|喜欢|偏好/u;
    if(p==='碰头'||p==='见面')return /碰头|见面/u;
    return p;
  });
  return (value:string)=>{
    const record=normalize(value);
    if(visit&&dated.test(record)&&!record.includes(visit))return false;
    if(/不喜欢|不爱|讨厌|并非|不是/u.test(record))return false;
    if(!units.every(p=>p.test(record)))return false;
    const compact=record.replaceAll('的','');
    return constraints.every(p=>typeof p==='string'?record.includes(p)||compact.includes(p):p.test(record));
  };
}

function dayHint(query:string){
  if(/前天|\bday before yesterday\b/u.test(query))return 2;
  if(/昨天|昨晚|\byesterday\b/u.test(query))return 1;
  if(/今天|\btoday\b/u.test(query))return 0;
  if(/前几天|\bfew days ago\b/u.test(query))return -1;
}

// A first-person question about a drink often shares no nouns with the answer.
// Use a completed action and its object, never an assistant's guess or an
// incidental overlap such as “的是”. Undefined leaves ordinary ranking intact.
export function drinkEvidence(query:string,rows:readonly {author:string;text:string;createdAt:number}[],
  now:number,offset:number|undefined,visibleTopic:(index:number)=>boolean):number[]|undefined{
  const question=query.match(/喝(?:了|过|的)?(?:饮品|饮料)?是?(?:什么|啥|哪)/u);
  if(!question)return;
  const before=query.slice(0,question.index);
  const clause=before.split(/[，。！？,!?；;]/u).at(-1)!;
  const subject=clause.slice(-64).replace(/(?:今天|昨天|前天|早上|中午|下午|晚上|刚才|之前|后来|当时|又|还)+$/u,'');
  if(!(subject.endsWith('我')||!subject&&before.includes('我'))||/我们|问我|告诉我|跟我/u.test(subject)||
     /(?:周|星期|礼拜)[一二三四五六日天]|\d+[年月日号]/u.test(query))return [];
  const hint=dayHint(query);
  // A date on a conversation preamble does not date the drink. Require
  // another requested topic in a later, visible user statement instead.
  const recap=offset===undefined&&hint!==undefined;
  let topics:string[]=[];
  if(recap){
    const opening=query.match(/^[^，。！？,!?；;]*今天(?:我们|咱们)?(?:聊|说)[^，。！？,!?；;]*[，。！？,!?；;]/u);
    if(hint!==0||!opening||opening[0].length>before.length||dayHint(query.slice(opening[0].length))!==undefined)return [];
    const followup=query.slice(before.length+question[0].length).match(/[，,、；;][^，。！？,!?；;]*?(?:什么|啥|哪种|哪个|哪本)([^，。！？,!?；;]+)/u);
    if(!followup)return [];
    topics=topicKeys(followup[1]);
    if(!topics.length)return [];
  }
  const date=(at:number)=>Math.floor((at+(offset??0)*60000)/day);
  let hit:number|undefined,anchor:number|undefined;
  for(const [i,row] of rows.entries()){
    if(row.author!=='user')continue;
    // Keep the original age cap without treating it as a calendar day.
    if(recap&&now-row.createdAt>=day)continue;
    // The authorized window is ordered newest first.
    if(recap&&anchor===undefined&&!/[没未不猜]|打算|准备|计划|考虑|想要|想买|想选|我要|明天|也许|可能/u.test(row.text)&&
       topics.every(key=>normalize(row.text).includes(key))&&visibleTopic(i))anchor=i;
    if(hint!==undefined&&!recap&&(hint<0||date(now)-date(row.createdAt)!==hint))continue;
    const text=row.text.trim();
    if(/[？?给帮替送]|打算|准备|想喝|昨天|昨晚|前天|明天|上周|上次|(?:周|星期)[一二三四五六日天]|[零一二三四五六七八九十两\d][年月日号]/u.test(text))continue;
    const action=text.replace(/^(?:我|其实|真的|刚才|今天|顺路|顺便|路上|散步时|午休时|早上|中午|下午|晚上|刚|又|还|后来)+/u,'');
    if(/^(?:没|不是|并非|不曾).{0,5}喝|喝错|改喝|换成|我(?:又|还|也)?(?:没|不是|并非|不曾).{0,5}喝/u.test(action))return [];
    const match=action.match(/^(喝(?:了|的是)(?:一?[杯瓶罐])?|(?:买|点|要)了一?[杯瓶罐])([^，。！？,!?；;]+)/u);
    if(!match){
      if(/我(?:又|还|也)?喝(?:了|的是)/u.test(action))return [];
      continue;
    }
    const value=match[2].trim();
    // Purchasing a container alone does not identify a beverage.
    if(!match[1].startsWith('喝')&&!/(?:茶|乌龙|拿铁|咖啡|冷萃|美式|汁|牛奶|酸奶|豆奶|椰奶|燕麦奶|汽水|苏打|气泡水|可乐|饮|酒|汤|奶昔|冰沙)$/u.test(value))continue;
    if(value.length<2||/^(?:[一二三几两多\d]*(?:口|点|些)?(?:白开|开|热|温|凉|清|冰|矿泉|纯净)?水|东西|饮料|饮品)$|^[子套盖垫]|[杯瓶罐]|或者|还是|和|、/u.test(value)||
       /喝|[一两另\d][杯瓶罐]/u.test(action.slice(match[0].length)))return [];
    if(hit!==undefined&&rows[hit].text!==row.text)return [];
    hit=i;
  }
  if(hit===undefined)return [];
  if(recap&&(anchor===undefined||anchor>=hit))return [];
  return [hit];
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
  const frequency=keys.map(()=>0);
  const matches=rows.flatMap(({text,createdAt},index)=>{
    const value=normalize(text);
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
