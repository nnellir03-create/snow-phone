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

function dayHint(query:string){
  if(/前天|\bday before yesterday\b/u.test(query))return 2;
  if(/昨天|昨晚|\byesterday\b/u.test(query))return 1;
  if(/今天|\btoday\b/u.test(query))return 0;
  if(/前几天|\bfew days ago\b/u.test(query))return -1;
}

export function rankMidterm(current:string,recent:readonly string[],rows:readonly {text:string;createdAt:number}[],
  now:number,utcOffsetMinutes?:number):number[]{
  const {keys,phrases}=terms(current);
  if(!keys.length||!rows.length)return [];
  const context=terms(recent.join('\n')).keys.filter(key=>!keys.includes(key));
  const hint=utcOffsetMinutes===undefined?undefined:dayHint(normalize(current));
  const date=(at:number)=>Math.floor((at+(utcOffsetMinutes??0)*60000)/day);
  const frequency=keys.map(()=>0);
  const matches=rows.flatMap(({text,createdAt},index)=>{
    const value=normalize(text);
    let latin:string|undefined;
    const contains=(key:string)=>han.test(key)?value.includes(key):
      (latin??=' '+value.replace(/[^\p{Script=Latin}\d]+/gu,' ')+' ').includes(' '+key+' ');
    const hits=keys.flatMap((key,i)=>contains(key)?[i]:[]);
    if(!hits.length)return [];
    for(const i of hits)frequency[i]++;
    const age=date(now)-date(createdAt);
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
