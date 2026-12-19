// Local hints only. A match can narrow a live grant, never create one.
const topics={
  calendar:/日历|行事历|行程|约会|安排|日程|空闲|calendar|events?\b|appointment|schedule|availability|plans?\b/i,
  activity:/日程|在做什么|在干嘛|安排|schedule|doing now|activity/i,
  garden:/花园|盆栽|植物|浇水|种花|园艺|garden|plant|water(?:ing)?\b|sunlight/i,
  music:/共听|一起听|歌|音乐|曲目|播放|听听|切一首|[上下]一?首|(?:再来|换)一首|\b(?:play (?:the )?(?:next|previous)|skip (?:to )?(?:the )?next(?: one)?)\b|music|playlist|queue|track|song|listening/i,
  forum:/收件箱|inbox|论坛|帖子|发帖|投票|回帖|社交|forum|thread|\bposts?\b|poll|social|\bx forum\b/i,
  moments:/朋友圈|动态|社交|moments|social|\bposts?\b/i,
  reading:/阅读|共读|书签|章节|读到|看书|\bbook\b|\bread(?:ing)?\b|chapter/i,
  notes:/笔记|便签|备忘|memo\b|notes?\b/i,
  diary:/日记|diary|journal/i,
  relationship:/纪念日|情侣|anniversary|couple/i,
  wallet:/钱包|转账|红包|赠礼|wallet|gift|money/i,
  phone:/快照|snapshot|peek|手机|购物|外卖|商城|世界书|玩具|游戏|phone|shopping|takeout|worldbook|toys|games/i,
  memory:/记得|约定|以前|上次|回忆|偏好|remember|memor(?:y|ies)|promis|prefer|last time|\bob\b/i
};
type Topic=keyof typeof topics;
export const domains={
  get_calendar_events:'calendar',get_upcoming_events:'calendar',create_calendar_event:'calendar',
  get_character_schedule:'activity',get_garden_status:'garden',get_garden_tasks:'garden',tend_shared_plant:'garden',
  read_character_diary:'diary',read_relationship_date:'relationship',read_visible_moments:'moments',
  read_notes:'notes',append_shared_note:'notes',read_shared_reading_position:'reading',leave_reading_bubble:'reading',
  manage_shared_music:'music',use_x_forum:'forum',give_user_simulated_money:'wallet',inspect_phone_app:'phone',
  recall_character_memory:'memory'
} satisfies Record<string,Topic>;
export function domain(name:string):Topic|undefined{
  return Object.hasOwn(domains,name)?domains[name as keyof typeof domains]:undefined;
}
type Context={current:{text:string};history:readonly {text:string;role:string}[];app?:{sharedPlayback?:string;musicComments?:unknown;readingPosition?:unknown;phonePreview?:unknown}};
const matches=(text:string)=>(Object.keys(topics) as Topic[]).filter(k=>topics[k].test(text));
export function chooseTools<T extends {name:string}>(tools:readonly T[],input:Context,last?:string,changes:readonly string[]=[]){
  const text=input.current.text.trim();
  if(tools.every(t=>t.name.startsWith('test_')))return tools;
  const listening=input.app?.sharedPlayback&&JSON.parse(input.app.sharedPlayback).canSwitch===true;
  if(!changes.length&&!listening&&/^(?:hi|hello|hey|how are you|how was your day|你好吗|想你了|good (?:morning|night)|thanks?|thank you|你好呀?|嗨|晚安|早安|谢谢你?|哈哈+)[\s!！。,，.～~]*$/i.test(text))return [];
  const wanted=new Set(matches(text));
  // A topic switch wins over stale history. "Previous song" is not a reference to the prior app.
  const reference=/之前|刚才|上次|那个|这个|那边|那件事|它呢|还有呢|继续|再看看|再查|再说|\b(?:that|it|again|same|those|there|previous one)\b/i;
  // A separate request can refer back even when another clause names a new app.
  const clauses=text.split(/[,，。;；!?！？]|然后|并且|顺便|以及|同时|还有(?!呢)|\b(?:and|then|plus|also)\b/i);
  const linked=(!wanted.size&&reference.test(text))||clauses.some(clause=>reference.test(clause)&&!matches(clause).length);
  let ambiguous=false;
  if(linked){
    // Never fall back to an older grant when the latest subject is unavailable.
    const recent=input.history.slice(-4).reverse()
      .filter(m=>m.role==='user').map(m=>matches(m.text)).find(keys=>keys.length);
    const prior=last&&domain(last);
    if(!recent){
      if(prior)wanted.add(prior);
    }else if(recent.length===1)wanted.add(recent[0]);
    else if(recent.length===2&&recent.includes('calendar')&&recent.includes('activity')){
      const live=recent.filter(key=>tools.some(tool=>domain(tool.name)===key));
      if(live.length===1)wanted.add(live[0]);
      else if(prior&&live.includes(prior))wanted.add(prior);
      else ambiguous=true;
    }else ambiguous=true;
  }
  if(!ambiguous&&!wanted.size&&reference.test(text)){
    if(input.app?.readingPosition)wanted.add('reading');
    if(input.app?.phonePreview)wanted.add('phone');
  }
  if(listening)wanted.add('music');
  const selected=tools.filter(t=>wanted.has(domain(t.name)!)||
    changes.includes('garden')&&t.name==='get_garden_status'||
    changes.includes('calendar')&&t.name==='get_upcoming_events');
  return selected;
}
