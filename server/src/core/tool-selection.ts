import {parse} from '../memory/lexicon.ts';
import {fallbackTopicKeys} from '../memory/midterm-match.ts';
import {roleEvents,type AppChange} from './agent-runtime.ts';

// Local hints only. A match can narrow a live grant, never create one.
const topics={
  game:/摘星径|摘星徑|star trail/i,
  meals:/饿|点餐|点.{0,3}外卖|想吃|想喝|外卖下单|hungry|order (?:food|takeout)/i,
  presents:/礼物|惊喜|想买|送我|购物下单|买个|买一|帮我买|给我买|买给我|present|gift|buy me/i,
  habits:/喝水|喝了|饮水|吃饭|吃了|用餐|打卡|步数|走了|步行|steps|meals|water intake|hydration/i,
  theme:/聊天主题|通讯主题|聊天背景|chat (?:theme|background)/i,
  calendar:/日历|日曆|行事曆|行事历|行程|约会|安排|日程|空闲|calendar|events?\b|appointment|schedule|availability|plans?\b/i,
  activity:/日程|在做什么|在干嘛|安排|schedule|doing now|activity/i,
  garden:/花园|盆栽|植物|浇水|种花|园艺|garden|plant|water(?:ing)?\b|sunlight/i,
  music:/共听|一起听|歌|音乐|曲目|播放|听听|切一首|[上下]一?首|(?:再来|换)一首|\b(?:play (?:the )?(?:next|previous)|skip (?:to )?(?:the )?next(?: one)?)\b|music|playlist|queue|track|song|listening/i,
  forum:/收件箱|inbox|论坛|帖子|发帖|投票|回帖|社交|forum|thread|\bposts?\b|poll|social|\bx forum\b/i,
  moments:/朋友圈|动态|社交|moments|social|\bposts?\b/i,
  reading:/阅读|共读|书签|章节|读到|看书|\bbook\b|\bread(?:ing)?\b|chapter/i,
  notes:/笔记|筆記|便签|便箋|备忘录?|備忘錄?|memo\b|notes?\b/i,
  diary:/日记|diary|journal/i,
  relationship:/纪念日|情侣|anniversary|couple/i,
  wallet:/钱包|转账|红包|赠礼|wallet|gift|money/i,
  phone:/快照|snapshot|peek|手机|购物|外卖|商城|世界书|玩具|游戏|phone|shopping|takeout|worldbook|toys|games/i,
  memory:/记得|约定|以前|上次|回忆|偏好|remember|memor(?:y|ies)|promis|prefer|last time/i
};
type Topic=keyof typeof topics;
export const domains={
  invite_star_trail:'game',
  place_shopping_order:'presents',place_takeout_order:'meals',read_daily_checkins:'habits',
  publish_character_moment:'moments',draft_user_moment:'moments',draft_user_reply:'moments',change_chat_theme:'theme',
  get_calendar_events:'calendar',get_upcoming_events:'calendar',create_calendar_event:'calendar',
  get_character_schedule:'activity',get_garden_status:'garden',get_garden_tasks:'garden',tend_shared_plant:'garden',manage_shared_garden:'garden',
  read_character_diary:'diary',read_relationship_date:'relationship',read_visible_moments:'moments',
  read_notes:'notes',create_signed_note:'notes',append_shared_note:'notes',read_shared_reading_position:'reading',leave_reading_bubble:'reading',
  search_shared_music:'music',manage_shared_music:'music',use_x_forum:'forum',give_user_simulated_money:'wallet',inspect_phone_app:'phone',
  recall_character_memory:'memory'
} satisfies Record<string,Topic>;
export function domain(name:string):Topic|undefined{
  return Object.hasOwn(domains,name)?domains[name as keyof typeof domains]:undefined;
}

// Preserve first-seen package order and the original order within each package.
export function groupTools<T extends {name:string}>(tools:readonly T[],route:(name:string)=>string){
  const groups=new Map<string,T[]>();
  for(const tool of tools){
    const key=route(tool.name);
    const group=groups.get(key);
    if(group)group.push(tool);
    else groups.set(key,[tool]);
  }
  return groups;
}
type History=readonly {text:string;role:string;withdrawn?:boolean}[];
export type Context={dialogue?:History;current:{text:string};history:History;app?:{sharedPlayback?:string;musicComments?:unknown;readingPosition?:unknown;phonePreview?:unknown}};

const wordSegments=new Intl.Segmenter('zh',{granularity:'word'});
function newObject(text:string,includeTime=true){
  if(!/\p{Script=Han}/u.test(text))return false;
  return parse(text).some(t=>t.tag.startsWith('n')||t.tag==='eng'||includeTime&&t.tag==='t');
}
function priorUser(input:Context){
  const rows=(input.dialogue??input.history).slice(-4);
  const previous=rows.findLast(row=>row.withdrawn||row.role==='user');
  return previous?.withdrawn?undefined:previous;
}

const spending=['place_takeout_order','place_shopping_order','give_user_simulated_money','send_takeout_gift','send_shopping_gift','respond_takeout_proxy'];
export const spendsFunds=(name:string)=>spending.includes(name);
// Keep these checks in sync with the browser before either side offers spending tools.
// A request to look up an order or recommend products only narrows that turn.
// Carry forward explicit objections to spending in this conversation.
function spendingObjection(text:string){
  return /(?:不(?:用|要|需要?|[许許]|准|可|能|想|希望|必|允[许許]|接受|收|同意|授[权權]|[愿願]意?|[赞贊]成|答[应應]|批准)|拒[绝絕收]|[谢謝][绝絕]|反[对對]|禁止|[无無]需|(?<![特分区區识識])[别別]|勿)(?:再|替我|帮我|幫我|你|给我|給我|为我|為我|擅自|随便|继续|任何|你的|收|接受|主动|主動|去|花钱|再来|再來){0,6}(?:[买買]|(?:给我|給我|替我|帮我|幫我)[点點](?![开開击擊头頭名讚赞评評])|[点點](?:餐|外[卖賣]|[单單]|一份)|送(?:我|给我|給我|餐|[礼禮]|吃的|外[卖賣]|[东東]西)|下[单單]|[转轉](?:[账帐賬帳钱錢]|给我|給我)|(?:代|支)?付[款钱錢]?|[发發](?:[红紅]包|[钱錢])|[订訂](?:餐|外[卖賣])|[花给給扣汇匯][钱錢]|破[费費]|消[费費]|[礼禮]物|[礼禮]品|[红紅]包|外[卖賣]|[赠贈][礼禮款]|[钱錢])/u.test(text)||
    /(?:[转轉][账帐賬帳钱錢]|[礼禮][物品]|[红紅]包|外[卖賣]|[订訂][单單]|付款|下[单單])(?:我|都|一律|也){0,3}(?:不同意|不接受|不要|不收|拒[收绝絕]|[谢謝][绝絕]|免了)/u.test(text)||
    /\b(?:refuse|decline|won['’]t|will not|rather not|refrain from|never|stop|do not|don['’]t|no)(?: (?:ever|any|more|again|need|to|you|your|me|my|for|accept|receive|send|sending|make|making|place|placing|another|a|an|the)){0,7} (?:buy(?:ing)?|spend(?:ing)?|pay(?:ing)?|payments?|transfers?|money|gifts?|orders?|ordering|takeout|purchases?)\b/iu.test(text);
}
const information=/看|查|问|聊|说|了解|推荐|读/u;
const informationOnly=new RegExp('(?:只|仅|先)(?:是|想|要|需|用|帮我|给我|请|稍微){0,4}(?:'+information.source+')','u');
export function declinesSpending(text:string,history:Context['history']=[]){
  return !text.trim()||history.some(m=>m.role==='user'&&spendingObjection(m.text))||
    /(?:不(?:用|要|需要?|[许許]|准|可|能|想|希望|必|允[许許]|接受|收|同意|授[权權]|[愿願]意?|[赞贊]成|答[应應]|批准)|拒[绝絕收]|[谢謝][绝絕]|反[对對]|禁止|取消|[无無]需|(?<![特分区區识識])[别別]|勿)[^，。！？；,.!?;\n]{0,16}(?:[买買]|(?<![观觀])[点點]|送|下[单單]|[转轉]|付|[发發]|[订訂]|[花给給扣汇匯][钱錢]|破[费費]|消[费費]|[礼禮]物|[礼禮]品|[红紅]包|外[卖賣]|[赠贈][礼禮款]|[钱錢])/iu.test(text)||
    /(?:[转轉][账帐賬帳钱錢]|[礼禮][物品]|[红紅]包|外[卖賣]|[订訂][单單]|付款|下[单單])[^，。！？；,.!?;\n]{0,8}(?:不同意|不接受|不要|不收|拒[收绝絕]|[谢謝][绝絕]|免了)|不[转轉][账帐賬帳钱錢]/u.test(text)||
    /\b(?:refuse|decline|won['’]t|will not|rather not|refrain from)\b[^,;.!?\n]{0,36}\b(?:transfers?|money|payments?|gifts?|orders?|ordering|takeout|purchases?)\b/iu.test(text)||
    informationOnly.test(text)||/(?:查询|查看|看看)(?:.{0,8})(?:订单|余额|流水|钱包|商品|菜单)|(?:不饿|不餓|不吃|不要了|算了|没胃口)|\b(?:no|never|stop|do not|don['’]t|cancel|read.only|only (?:look|read|check)|just (?:look|check|show))\b/iu.test(text);
}
export function privateGiftTools<T extends {name:string}>(tools:readonly T[],selected:readonly T[],text:string,access:readonly string[]){
  const other=selected.filter(tool=>!spendsFunds(tool.name));
  if(declinesSpending(text))return other;
  return [...other,...tools.filter(t=>spendsFunds(t.name)&&access.includes(t.name))];
}
const matches=(text:string)=>(Object.keys(topics) as Topic[]).filter(k=>topics[k].test(text));
// Shared with idle wake-ups. A past description of a note is never new permission.
const privateStatement=/保密|秘密|祕密|私密|隐私|隱私|别告诉|不要告诉|不外传|不要外傳|只能.{0,6}知道|仅限|只限|(?:你我|我们|我們|咱俩).{0,3}之[间間]|off the record|keep (?:this|it) private|confidential|\bsecrets?\b|between (?:us|you and me)|no notes?|not for (?:the )?record|密码|密钥|验证码|口令|password|passcode|api[ _-]?key|verification code/iu;
const privateNote=new RegExp(privateStatement.source+'|\\bprivate\\b','iu');
// A concern about forgetting something is not a refusal. A separate objection
// in this turn or an earlier message still takes precedence over initiative.
const refused=/[别別](?![忘人]|[又再]忘)|不(?:[要想](?![又再]?忘)|用|許|许|准|写|记|存|必|希望|记录|保存|允许|留)|勿|禁止|无需|取消|停止|算了|do not|don['’]t|never|\bstop\b|no more/iu;
// Match the object and action in the same clause. A negative about a different
// activity, or an inability to recall a name, is not a veto on saving the turn.
const recordingBanZh=/(?<![特分区區识識])[别別]|勿|不(?:要|许|許|准|能|可(?:以)?|[应應][该該]?|得|愿意|希望|允[许許]|想|必|需要?|用)|禁止|[无無]需|拒[绝絕]|不(?=保存|保留|[存记記])/gu;
const recordingActionZh=/保存|保留|存[储儲档檔下入]|留[存档檔]|[记記][住录錄下忆憶]|[写寫][入进進下]|(?<![日笔筆忘标標])[存记記](?=$|[了着啊呀哦吧哈下进進入到在起这這那它我刚剛前上为為作成])/u;
function refusesRecordingZh(text:string){
  for(const match of text.matchAll(recordingBanZh)){
    const start=match.index+match[0].length;
    // Keep the actor and modifiers intact, e.g. a request not to let a system
    // make a record. Do not attach a separate positive instruction to the ban.
    const clause=text.slice(start,start+80).split(/[，。！？；,.!?;\n]/u,1)[0].replace(/\s/gu,'');
    if(/^(?:你|我|让你|讓你|让我|讓我)?[再又]?忘/u.test(clause))continue;
    if(recordingActionZh.test(clause))return true;
  }
  return false;
}
const recordingActionEn=/^(?:(?:ever|again|please|try to|automatically|actually|permanently) ){0,4}(?:sav(?:e|ing)|keep(?:ing)?|remember(?:ing)?|record(?:ing)?|stor(?:e|ing)|retain(?:ing)?|log(?:ging)?|memori[sz](?:e|ing)|write|writing|(?:put|add|commit|send) [^,.!?;]{0,60}\bmemor(?:y|ies))\b/iu;
const recordingBanEn=/\b(?:(?:do not|don't|never|stop|no(?: more)?)(?: (?:want|need|allow|wish)(?: you| this| that| it)?(?: to)?)?|(?:rather|prefer|ask) (?:you )?(?:did not|didn't|not)(?: to)?|you (?:must not|should not|shouldn't|cannot|can't|may not|mustn't)) /giu;
// Bound the gap by words within one clause. Modifiers may occur on either
// side of the auxiliary. Only a passive verb can follow a general inability.
const passiveBanEn=/\b(?:(?:must|should|shall|may|can|could|would|do|will|is|are) not|cannot|never|(?:mustn|shouldn|shan|can|couldn|wouldn|don|won|isn|aren)'t)(?: [\w'-]+){0,10} (?:saved|kept|remembered|recorded|stored|retained|logged|memori[sz]ed|written down|(?:added to|put in|in) (?:your |my |long[ -]term ){0,2}memor(?:y|ies))\b/iu;
const directedBanEn=/\b(?:(?:must|should|shall|may|will) not|(?:mustn|shouldn|shan|won)'t|(?:do not|don't) (?:want|need|let|allow)|(?:you|system|app|assistant) (?:cannot|can't|can not|could not|couldn't))(?: [\w'-]+){0,8} (?:save|store|record|retain|keep|remember|log|memori[sz]e|write down)\b/iu;
export function declinesMemoryRecording(text:string){
  if(refusesRecordingZh(text))return true;
  const words=text.replace(/’/gu,"'").replace(/\s+/gu,' ');
  if(passiveBanEn.test(words)||directedBanEn.test(words))return true;
  for(const match of words.matchAll(recordingBanEn)){
    const start=match.index+match[0].length;
    if(recordingActionEn.test(words.slice(start,start+128)))return true;
  }
  return false;
}
// Keep the prohibition, recipient and disclosure in the same clause. Avoid
// mistaking "特别", "别忘" or an ordinary description of talking for a veto.
const disclosureBan=/(?<![特分区區识識])[别別](?![又再]?忘)|勿|不(?:要|能|可(?:以)?|得|准|[许許]|[应應][该該]?|希望|想)|禁止/gu;
const disclosureTarget=/(?:跟|[对對]|向|和|往|[给給]).{1,12}(?:[说說讲講](?![话話])|提(?:起)?|[谈談]起)|[讲講说說传傳](?:[出開开]|[给給])|[声聲][张張]|[转轉]告|[张張][扬揚]|[转轉]述|告[诉訴]|[透泄洩]露|外[传傳]/u;
function noRetelling(text:string){
  if(/守口如瓶|只(?:能|想)?(?:告[诉訴]|[对對]|跟|[让讓])你(?:一[个個]人)?(?:知道|[说說讲講]|一[个個]人)/u.test(text))return true;
  for(const match of text.matchAll(disclosureBan)){
    const start=match.index+match[0].length;
    const clause=text.slice(start,start+48).split(/[，。！？；,.!?;\n]/u,1)[0].replace(/\s/gu,'');
    if(disclosureTarget.test(clause))return true;
  }
  return false;
}
// "Private" as a predicate may have a multi-word object or a time qualifier.
// An attributive adjective in "my private lessons" is not a confidentiality request.
const privatePredicate=/\b(?:is|was|be|are|were|remains?|stays?|strictly|keep \w+) private\b|\bprivate(?:\s*(?:[.!?:,;。！？，]|$)| (?:for|until|till|between|from|even|please|today|now|forever|and|with|to|at|as|while|just|though)\b)/iu;
const keepPrivate=/\b(?:keep|kept|keeping|treat|leave|make|consider)\b[^.!?,;。！？；，]{0,160}(?:(?<!\b(?:my|your|a|an|the|our|their|her|his) )\bprivate| to (?:yourself|yourselves|ourselves))\b/iu;
const noDisclosure=/\b(?:between (?:just )?(?:the (?:two|both) of us|us two|you (?:and|&) me)|(?:never|(?:do|did|must|should|may|can) not|cannot|(?:do|did|must|should|ca)n't)(?: (?:ever|even|please|want|allow|you|anyone|to|publicly|directly|go and)){0,6} (?:share|disclose|tell|reveal|repeat|publish|mention|pass on|let (?:anyone|anybody|others|people|them)(?: else)? know))\b/iu;
export function automaticMemoryBoundary(text:string){
  const words=text.normalize('NFKC').replace(/’/gu,"'").replace(/\s+/gu,' ');
  return privateStatement.test(words)||privatePredicate.test(words)||keepPrivate.test(words)||noDisclosure.test(words)||
    noRetelling(text)||declinesMemoryRecording(text)||restrictDisclosure.test(words)||
    /(?<![特分区區识識])(?:[别別勿]|不要|不许|不准)(?:再|帮我|替我)?[记記](?!得)/u.test(text);
}
// A local search is still permitted. Evaluate this on the saved user turn,
// not just a provider's abbreviated or translated tool arguments.
export function localMemoryOnly(text:string){
  const words=text.normalize('NFKC').toLowerCase().replace(/[’‘]/gu,"'").replace(/[\t _‐‑–—-]+/gu,' ');
  return words.split(/[。！？；,.!?;\n]/u).some(clause=>{
    // Scope and action must belong to the same instruction. A phone or a
    // provider mentioned as a topic is not a restriction by itself.
    const keepHere=/\b(?:keep|leave|store|retain) (?:this|it|everything|all data|my data)\b/u.test(clause);
    const search=/查|搜|[检檢]索|[记記][忆憶]|[读讀]取|[处處]理|\b(?:search\w*|look ?ups?|look up|quer(?:y|ies)|retriev\w*|memor(?:y|ies)|embeddings?|processing)\b/u.test(clause);
    const limit=/只|[仅僅]|限定|限于|限於|[纯純]|留在|保持|\b(?:only|just|strictly|solely|exclusively|restrict|limit)\b/u.test(clause);
    const local=/本地|本[机機端]|[离離][线線]|\b(?:local|locally|on device)\b/u.test(clause);
    const device=/手机|手機|[设設][备備]|本[机機]|平板|[电電][脑腦]|\b(?:on|in|from) (?:this |my |the |our )?(?:phone|device|handset|tablet|computer|laptop)\b/u.test(clause);
    if(/\b(?:off ?line|off (?:of )?(?:the )?(?:cloud|internet|network))\b/u.test(clause))return true;
    if(local&&(limit||search||/留在|保存在|[离離][线線]|\b(?:keep|stay|remain|process|store|save|run)\b/u.test(clause)))return true;
    if(device&&(limit||keepHere||search&&/(?:在|[从從]|留|用)|\b(?:keep|stay|run|perform|process|search|check|use|read)\b/u.test(clause)))return true;
    const ban=/[别別勿]|不|禁止|[无無]需|避免|\b(?:no|never|not|without|avoid|skip|cannot|\w+n't)\b/u.test(clause);
    if(!ban)return false;
    const remote=/[云雲]|[联聯上][网網]|外部|第三方|[远遠]程|在[线線]|向量|嵌入|\b(?:cloud|online|internet|network|external|remote|outside|third part(?:y|ies)|embedding\w*|vectors?)\b/u.test(clause);
    const transfer=/上[传傳]|[发發]送|外[发發]|[传傳][输輸]|交[给給]|[发發][给給到]|分享|提交|\b(?:send|upload|share|forward|transmit|submit|pass|disclose)\w*\b/u.test(clause);
    const payload=search||/问题|問題|内容|[资資]料|[数數][据據]|消息|文本|原文|\b(?:this|it|anything|data|questions?|text|prompt|messages?|requests?)\b/u.test(clause);
    return remote&&(transfer||search||/联网|聯網|上[网網]|用|走|[访訪][问問]|\b(?:use|access|call|go|no|without)\b/u.test(clause))||
      transfer&&payload||/上[传傳]|外[发發]|\bupload\b/u.test(clause);
  });
}
export function memoryPrivacyBoundary(text:string){
  return /\bprivate\b/iu.test(text)||automaticMemoryBoundary(text);
}
// A bare scope normally restricts the audience. Only an unambiguous object
// phrase may narrow an already authorized automatic read, never a tool or write.
export function scopedObject(text:string){
  const phrase=/^(?:仅限|只限) +([A-Za-z]{2,24}(?: [a-z]{2,24}){1,2})[.。]?$/u.exec(text.trim())?.[1];
  if(!phrase||memoryPrivacyBoundary(phrase)||/\b(?:my|your|his|her|our|their|me|you|us|them|local|offline|internal|personal|family|teams?|groups?|staff|members?|friends?|admin|people|users?|employees?|readers?|audience|recipients?|colleagues?|guests?|managers?|partners?|parents?|children|adults?|public|company|department|community|office|school|everyone|no|not|never|only)\b/iu.test(phrase))return;
  return phrase;
}
export function notePrivacyBoundary(text:string){
  // Short refusals can refer back to an earlier turn without naming Notes again.
  return privateNote.test(text)||refused.test(text)||declinesMemoryRecording(text);
}
// Keep explicit privacy and writing refusals. An unrelated negative in another
// clause, or the second character in 特别, is not a refusal to leave a note.
export function boardPrivacyBoundary(text:string){
  if(memoryPrivacyBoundary(text)||/只读|只讀|仅查看|只看|只查|\bread[ -]only\b/iu.test(text))return true;
  return text.normalize('NFKC').split(/[，。！？；,.!?;\n]/u).some(part=>{
    const clause=part.trim();
    if(/^(?:请|請|please\s+)?(?:别|別|不要|不用|不必|不行|算了|停止|取消|拒绝|no(?: more)?|stop|never|don't|don’t|do not)(?:了|吧|啦|\s+please)?$/iu.test(clause))return true;
    return /留言|便[签箋]|桌面|\b(?:notes?|board|desktop)\b/iu.test(clause)&&
      (refused.test(clause.replace(/[特分区區识識][别別]/gu,''))||/禁止|拒绝|不可以|不允许|\b(?:no|cannot|can't|must not)\b/iu.test(clause));
  });
}
// Foreground creation only. Preserve the original text for the model.
const speech=(text:string)=>text.replace(/特[别別](?![写寫记記录錄存留抄])/gu,' ');
const recordingSubject=/备忘|備忘|[笔筆][记記]|便签|便箋|[记記][录錄下]|[写寫]下|保存|存档|存檔|留痕|留底|留档|留存|本子|清单|清單|\b(?:notes?|memos?|record\w*|sav(?:e|ing)|write|writing (?:it|this|that|down)|keep|log|jot|remember|store)\b/iu;
const rejectRecording=/(?:[别別勿]|不[想能許许准用必]|不可以|不希望|不允许|不要|禁止|无需)(?:再|去|帮我|幫我|给我|給我|替我|你|让你|为我|特意|继续|随便|直接|擅自){0,5}(?:[写寫存留抄]|[记記](?!得))|不(?:[写寫存留]|[记記](?!得))/u;
const indirectRefusal=/(?:[别別]|不要|不用|无需|不必|不想|不希望|禁止|不许|不准)(?:你|再|继续){0,3}(?:这么|这样|那样|做|干|弄|帮我|麻烦|给我|管|把|将|往|了|啦|哦|哈|吧|啊|呀|[，。！？,.!?；;\s]|$)|算了|停止|取消|\b(?:stop|no more|never again|(?:never|don['’]t|do not)(?:\s+(?:do|that|it|this|again|continue|repeat|bother)\b|[.!?,\s]*$))/iu;
const restrictDisclosure=/(?:不希望|不想|不要|不能|不可|[别別]|不许|不准).{0,16}(?:知道|告[诉訴]|外[传傳]|透露|分享|泄露|洩露)|\b(?:do not|never|don['’]t)\s+(?:share|disclose|tell|reveal)\b/iu;
// An empty read's stock "records" line is not a proposal. Keep its subject
// (including Notes), user wording and any free-form assistant text in scope.
const emptyRead=/^(?:(【[^】\r\n]+】)\n没有可展示的记录。|(\[[^\]\r\n]+\])\nNo records to display\.)$/u;
function blocksNewNote(text:string,history:Context['history']){
  return [...history,{role:'user',text}].some((message,i)=>{
    if(message.role!=='user')return false;
    const prior=speech(message.text);
    if(privateNote.test(message.text)||restrictDisclosure.test(message.text)||rejectRecording.test(prior))return true;
    if(!refused.test(prior))return false;
    // A refusal may answer an earlier note proposal or omit the object entirely.
    // An unrelated negative in a past conversation is not a standing veto.
    return recordingSubject.test(prior)||indirectRefusal.test(prior)||
      history.slice(Math.max(0,i-3),i).some(m=>recordingSubject.test(
        m.role==='assistant'?m.text.replace(emptyRead,'$1$2'):m.text));
  });
}
const appendRequest=/追加|续写|接着写|append|existing note/iu;
const replaceNote=/修改|编辑|删除|覆盖|replace|overwrite|delete|edit/i;
export const libraryReadOnly=(text:string)=>informationOnly.test(text)||/只讀|read.only/iu.test(text);
const readRequest=/只看|只查|仅查看|只读|查看|查找|翻看|打开|删除|修改|编辑|看看|读一下|念一下|看一下|看下|读一读|有没有|写了什么|写过什么|有哪些|read.only|\b(?:read|check|delete|edit|show|find|open)\b/i;

// The note tool comes from the live grant, independently of topic hints.
// A topic can narrow the other tools, never enable a new permission.
export function privateChatTools<T extends {name:string}>(tools:readonly T[],input:Context,last?:string,changes:readonly string[]=[]){
  const note=tools.find(t=>t.name==='create_signed_note');
  if(!note)return chooseTools(tools,input,last,changes);
  if(!canSignNote(input))return chooseTools(tools,input,last,changes).filter(t=>t.name!=='create_signed_note');
  const otherApps=tools.filter(t=>domain(t.name)!=='notes');
  return [note,...chooseTools(otherApps,input,last,changes)];
}
// Broad topic hints can occur inside unrelated words. Require a whole
// dictionary token before preparing any disclosure, including signed notes.
// If segmentation is uncertain, the granted tools remain available on demand.
export function noteLookup(text:string){
  const named=clauses(text).filter(part=>topics.notes.test(part)&&
    parse(part).some(({word})=>topics.notes.exec(word)?.[0]===word));
  return {named:named.length>0,read:named.some(part=>readVerb.test(part))};
}
function canSignNote(input:Context){
  const text=input.current.text.trim();
  // Signing creates a separate record immediately. It cannot stand in for
  // access to a particular existing note or a confirmed append.
  return !!text&&!libraryReadOnly(text)&&!appendRequest.test(text)&&
    !noteLookup(text).read&&!(topics.notes.test(text)&&replaceNote.test(text))&&
    !blocksNewNote(text,input.history);
}

// A private role can propose calendar changes only through the live, confirmed
// calendar grant. A follow-up need not name the app or repeat the agreement.
export function privateCalendarTools<T extends {name:string}>(tools:readonly T[],selected:readonly T[],enabled:boolean){
  if(!enabled||!tools.some(t=>t.name==='create_calendar_event'))return selected;
  return [...selected,...tools.filter(t=>domain(t.name)==='calendar'&&!selected.some(s=>s.name===t.name))];
}

export function privateMusicTools<T extends {name:string}>(tools:readonly T[],selected:readonly T[],allowed?:readonly string[]){
  if(!allowed||!tools.some(t=>t.name==='search_shared_music'))return selected;
  return [...selected.filter(t=>domain(t.name)!=='music'),...tools.filter(t=>
    t.name==='search_shared_music'&&allowed.includes('search')||t.name==='manage_shared_music'&&allowed.includes('manage'))];
}

// The page exposes only user-entered totals. A live grant makes the read
// available to the model without sending any totals before a tool request.
const declineCheckins=/(?:不要|不想|不准|不許|不许|[别別勿]|禁止|不用|无需|不需要)[^,，。;；!?！？.\n]{0,14}(?:打卡|步[数數]|喝水|[饮飲]水|吃[饭飯]|三餐|[记記][录錄]|首页|首頁)|\b(?:do not|don['’]t|never|no|stop)\b[^.!?,;]{0,36}\b(?:check-ins?|steps|meals?|water|habits?|logs?)\b/iu;
const declineMeal=/(?:不要|不想|不准|不許|不许|[别別勿]|禁止|不用|无需|不需要|取消)[^,，。;；!?！？.\n]{0,14}(?:[点點](?![头頭])|下[单單]|[买買]|送餐|外[卖賣]|花[钱錢])|不[点點]|不[买買]|\b(?:do not|don['’]t|never|no|stop|cancel)\b[^.!?,;]{0,30}\b(?:order\w*|buy\w*|delivery|takeout|food|spend\w*)\b/iu;
const stopReading=/(?:[别別勿]|不要|不许|不用|无需|禁止)(?:再|继续)?(?:查|看|[读讀])|^(?:算了|不用了|取消|不要|[别別]|stop|no thanks?)[。.!！\s]*$|\b(?:do not|don['’]t|stop)\s+(?:check\w*|read\w*|look\w*)\b/iu;
export function canOfferTakeout(input:Context){
  const text=speech(input.current.text.trim());
  if(!text||privateNote.test(text)||indirectRefusal.test(text)||stopReading.test(text)||declineMeal.test(text)||
    input.history.some(m=>m.role==='user'&&spendingObjection(speech(m.text))))return false;
  if(/只(?:是|想|需|要)?(?:看|查|问|读|推荐|了解)|仅(?:看|查|推荐)|订[单單]|不[饿餓]|吃[过過]了|吃饱了|\b(?:only|just (?:check|show|read|suggest)|history|not hungry|already ate)\b/iu.test(text))return false;
  const lookup=readRequest.test(text)||/查询|查查|告[诉訴]我|[记記][录錄]|多少|几[杯步餐]|\b(?:list|how many|tell me)\b/iu.test(text);
  return !lookup||/[点點][份个餐外]|下[单單]|[选選挑买買送].{0,6}(?:一份|[餐饭飯]|吃的|外[卖賣])|\b(?:order|send|choose|buy)\b/iu.test(text);
}
export function privateHomeTools<T extends {name:string}>(tools:readonly T[],selected:readonly T[],input:Context){
  const read=tools.find(t=>t.name==='read_daily_checkins');
  if(!read)return selected;
  const rest=selected.filter(t=>t.name!==read.name&&t.name!=='place_takeout_order');
  const text=speech(input.current.text.trim());
  if(!text||privateNote.test(text)||stopReading.test(text))return rest;
  if(!declineCheckins.test(text)&&!input.history.some(m=>m.role==='user'&&declineCheckins.test(speech(m.text))))rest.push(read);
  const meal=tools.find(t=>t.name==='place_takeout_order');
  if(meal&&canOfferTakeout(input))rest.push(meal);
  return rest;
}

const noSocialWrite=/(?:[别別勿]|不要|不用|不想|不准|不許|不许|不允[许許]|禁止|取消|不需要|无需|先不|不能|不必).{0,16}(?:[发發]|回[复覆]|[评評][论論]|分享|公开|[点點][赞讚]|投票|朋友圈|论坛|論壇)|不(?:[发發]|回[复覆]|分享|公开)|\b(?:never|don['’]t|not|no|stop|cancel)\b.{0,30}\b(?:post\w*|publish\w*|reply\w*|share\w*|send\w*|comment\w*|vote|like|forum|moments?)\b/iu;
const socialLookup=/只(?:是|想|要|需|给我)?(?:看|查|读|问|写|草稿)|仅(?:看|查|草稿)|看看|查看|看一?下|浏览|[发發]了什么|[发發]过|有什么|有哪些|写了什么|\b(?:read|look at|show|browse|check|only|draft only)\b/iu;
const asSelf=/以我|用我的(?:身份|名义|账号)|冒充我|\b(?:as me|in my name|on my behalf)\b/iu;
const forumSubject=/论坛|論壇|发帖|回帖|收件箱|\b(?:x|forum|inbox)\b/iu;
const momentSubject=/朋友圈|动态|動態|\bmoments?\b/iu;
const delegation=/帮我|幫我|代我|替我|代[发發回]|\b(?:for me|help me)\b/iu;
const userVoice=(text:string)=>asSelf.test(text)||delegation.test(text);
export function requestedUserDraft(input:Context){
  const text=speech(input.current.text.trim());
  if(!userVoice(text)||!momentSubject.test(text)||socialLookup.test(text))return;
  if(/评论|回复|留言|回覆|\b(?:reply|comment)\b/iu.test(text))return 'draft_user_reply';
  if(/[发發](?!现|現|生|过|過|了什么)|发布|\b(?:post|publish)\b/iu.test(text))return 'draft_user_moment';
}
export function phoneRefused(input:Context){
  const deny=/(?:别|別|勿|不要|不用|不准|不许|不想|禁止|停止).{0,12}(?:手机|手機|反查|快照)|\b(?:never|don['’]t|do not|stop)\b.{0,30}\b(?:phone|snapshot|peek)\b/iu;
  return deny.test(speech(input.current.text))||input.history.some(m=>m.role==='user'&&deny.test(speech(m.text)));
}

// Forum refresh generates a new fictional feed. A follow-up lookup may accompany
// an explicit refresh request, but is never grounds to grant a publishing action.
const explicitFeedRefresh=/^(?:[请請]?你?(?:刷新|重新整理)(?:一下|下)?\s*(?:x\s*)?(?:论坛|論壇)(?=$|[，。!！,;；\s]|吧|然后|然後|再看|看|查|浏览|瀏覽)|(?:please\s+)?refresh\s+(?:(?:the|this)\s+)?(?:x\s+)?forum\b)/iu;
const onlyReadFeed=/只(?:是|想|要|需|用|给我)?(?:看|查|读|讀|浏览|瀏覽|使用已有)|[仅僅](?:看|查|查看|浏览|瀏覽)|\b(?:read[ -]?only|only (?:show|read|browse|look|check)|existing posts only)\b/iu;
const refusesFeedRefresh=/(?:[别別勿]|不(?:要|用|想|准|必|许|許|允许|需要|希望|(?=刷新|生成))|禁止|取消|停止|无需|無需)[^，。！？,.\n]{0,12}(?:刷新|重新整理|生成(?:新|的|论坛|論壇|帖子|貼文))|\b(?:don['’]t|do not|never|stop|no|not|cancel)\b[^.!?,;\n]{0,32}(?:refresh|regenerate|generate)/iu;

// A requested user draft must not turn into a character post, even if its
// dedicated grant is missing. The page still confirms each exact draft.
export function privateSocialTools<T extends {name:string}>(tools:readonly T[],selected:readonly T[],input:Context,
  forumSubset:(tool:T,readOnly:boolean,refresh?:boolean)=>T){
  const text=speech(input.current.text.trim());
  const draft=requestedUserDraft(input);
  const priorRefusal=input.history.some(m=>m.role==='user'&&noSocialWrite.test(speech(m.text)));
  if(draft)return privateNote.test(text)||indirectRefusal.test(text)||noSocialWrite.test(text)||priorRefusal?
    []:tools.filter(t=>t.name===draft);
  const rest=selected.filter(t=>!['moments','forum'].includes(domain(t.name)??'')&&
    !(t.name==='inspect_phone_app'&&phoneRefused(input))&&
    !(t.name==='change_chat_theme'&&(refused.test(text)||socialLookup.test(text))));
  const blocked=noSocialWrite.test(text);
  const separateLookup=/[，。,;.；]\s*(?:只看|只查|看看|查询|查看|浏览|(?:just |only )?(?:read|browse|show))/.test(text);
  if(!text||privateNote.test(text)||indirectRefusal.test(text)||blocked&&!separateLookup)return rest;
  const readOnly=blocked||socialLookup.test(text)||priorRefusal;
  const x=forumSubject.test(text),moments=momentSubject.test(text),user=userVoice(text);
  const pick=(name:string)=>tools.filter(t=>t.name===name);
  if(asSelf.test(text)&&!moments)return rest;
  if(!x||moments){
    rest.push(...pick('read_visible_moments'));
    if(!user&&!readOnly)rest.push(...pick('publish_character_moment'));
  }
  const forum=tools.find(t=>t.name==='use_x_forum');
  if(forum&&(!moments||x)){
    const veto=refusesFeedRefresh.test(text)||onlyReadFeed.test(text)||
      input.history.some(m=>m.role==='user'&&refusesFeedRefresh.test(speech(m.text)));
    const refresh=readOnly&&!veto&&!user&&!blocked&&!priorRefusal&&!refused.test(text)&&explicitFeedRefresh.test(text);
    const explicit=x&&!readOnly&&!veto&&selected.find(t=>t.name===forum.name);
    rest.push(explicit||forumSubset(forum,readOnly||veto||user,refresh));
  }
  return rest;
}

// Local relevance hints for apps which still use topic routing.
export function chooseTools<T extends {name:string}>(tools:readonly T[],input:Context,last?:string,changes:readonly string[]=[],inheritTopic=true){
  const text=input.current.text.trim();
  if(tools.every(t=>t.name.startsWith('test_')))return tools;
  const listening=input.app?.sharedPlayback&&JSON.parse(input.app.sharedPlayback).canSwitch===true;
  const wanted=new Set(matches(text));
  // Compatibility hints for older callers only. A clause without an app
  // or a new object can inherit a unique subject, never a permission.
  const clauses=text.split(/[,，。;；!?！？]|\band\b/i).filter(part=>part.trim());
  const linked=inheritTopic&&clauses.some(part=>{
    if(matches(part).length)return false;
    // A time qualifier on a read does not supply a different subject.
    // Leave the stricter, independent prefetch checks in priorLookup intact.
    if(/\p{Script=Han}/u.test(part))return !newObject(part,!readVerb.test(part));
    if(!readVerb.test(part)&&(wanted.size||!input.history.length&&last))return true;
    return !fallbackTopicKeys(part.replace(readVerb,' ')).length;
  });
  let ambiguous=false;
  if(linked){
    // Never fall back to an older grant when the latest subject is unavailable.
    const message=priorUser(input);
    const recent=message&&matches(message.text);
    const prior=last&&domain(last);
    if(!recent?.length){
      if(!message&&!input.history.length&&prior)wanted.add(prior);
    }else if(recent.length===1)wanted.add(recent[0]);
    else if(recent.length===2&&recent.includes('calendar')&&recent.includes('activity')){
      const live=recent.filter(key=>tools.some(tool=>domain(tool.name)===key));
      if(live.length===1)wanted.add(live[0]);
      else if(prior&&live.includes(prior))wanted.add(prior);
      else ambiguous=true;
    }else ambiguous=true;
  }
  if(!ambiguous&&!wanted.size&&linked){
    if(input.app?.readingPosition)wanted.add('reading');
    if(input.app?.phonePreview)wanted.add('phone');
  }
  if(listening)wanted.add('music');
  // A role may volunteer a new signed note. This never grants access to existing notes.
  const selected=tools.filter(t=>t.name==='create_signed_note'||wanted.has(domain(t.name)!)||
    changes.includes('garden')&&t.name==='get_garden_status'||
    changes.includes('calendar')&&t.name==='get_upcoming_events');
  // A follow-up about a post must not turn a read into a proposal to publish as the user.
  const negative=/不要|别发|别回|不用|禁止|取消|do not|don't|never/i.test(text);
  const asUser=/帮我|替我|代我|以我|用我的|代发|代回|as me|on my behalf|for me/i.test(text);
  const reply=/评论|回复|留言|reply|comment/i.test(text);
  const publish=/发|发布|post|publish/i.test(text);
  const hasNoteTool=tools.some(t=>t.name==='create_signed_note');
  const append=hasNoteTool&&appendRequest.test(text)&&!libraryReadOnly(text)&&!readRequest.test(text)&&
    !notePrivacyBoundary(text)&&!input.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text));
  // Passive app changes may suggest reads, but do not change the user's subject.
  const conversation=hasNoteTool&&!listening&&!ambiguous&&[...wanted].every(t=>t==='memory'||t==='notes')&&
    (newObject(text)||!last&&fallbackTopicKeys(text).length>0)&&
    Array.from(wordSegments.segment(text)).filter(t=>t.isWordLike).length>1;
  const create=conversation&&!readRequest.test(text)&&canSignNote(input);
  return selected.filter(({name})=>{
    if(name==='invite_star_trail')return false;
    if(name==='search_shared_music')return false;
    if(name==='create_signed_note')return create;
    if(name==='append_shared_note'&&hasNoteTool)return append;
    if(name==='read_notes'&&create)return false;
    if(name==='manage_shared_garden')return false; // Requires a live target from the couple space.
    if(name==='tend_shared_plant'&&/不要|不用|别|禁止|取消|不许|无需|do not|don't|never|stop/i.test(text))return false;
    if(name.startsWith('place_'))return !negative&&!/别|不想|不饿|不用|不买|不点|不要|只看|查看|查询|记录|订单|history|check|show|list|not hungry/i.test(text)&&topics[name==='place_takeout_order'?'meals':'presents'].test(text);
    if(name==='draft_user_moment')return !negative&&asUser&&publish&&!reply;
    if(name==='draft_user_reply')return !negative&&asUser&&reply;
    if(name==='publish_character_moment')return !negative&&!asUser&&publish&&!reply;
    return true;
  });
}

// These checks only narrow granted tools. The owner page binds a single saved position
// and asks separately for each disclosure or change to an existing note.
export function allowsSharedReading(input:Context){
  const text=input.current.text.trim();
  return !!text&&!notePrivacyBoundary(text)&&!blocksNewNote(text,input.history)&&
    !input.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text)&&
      /共读|共讀|阅读|閱讀|书[里中签]|氣泡|气泡|批注|段落|book|chapter|reading|annotat/i.test(m.text));
}
const outsideLibrary=({name}:{name:string})=>domain(name)!=='notes'&&domain(name)!=='reading';
export function privateLibraryTools<T extends {name:string}>(available:readonly T[],selected:readonly T[],input:Context,hasNotes:boolean){
  const text=input.current.text.trim();
  const result=selected.filter(outsideLibrary);
  if(!text)return result;
  const readOnly=libraryReadOnly(text);
  const reading=!!input.app?.readingPosition&&allowsSharedReading(input);
  // Visibility does not disclose content. The owner selects the note and
  // confirms each read or append. Never offer replacement through append.
  const saved=hasNotes&&!notePrivacyBoundary(text)&&!blocksNewNote(text,input.history)&&
    !input.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text)&&topics.notes.test(m.text));
  const append=saved&&!readOnly&&!replaceNote.test(text)&&
    !input.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text));
  for(const tool of available){
    if(tool.name==='create_signed_note'&&canSignNote(input)||
       tool.name==='read_notes'&&saved||
       tool.name==='append_shared_note'&&append||
       tool.name==='read_shared_reading_position'&&reading||
       tool.name==='leave_reading_bubble'&&reading&&!readOnly)result.push(tool);
  }
  return result;
}

// The MCP directory should not depend on a matching topic. Keep grants,
// existing targets, explicit refusals and per-action confirmations intact.
export function discoveryReads<T extends {name:string}>(tools:readonly T[],selected:readonly T[],input:Context){
  const text=speech(input.current.text.trim());
  if(!text||stopReading.test(text)||privateNote.test(text)||indirectRefusal.test(text))return selected;
  const ordinary=new Set(['get_calendar_events','get_upcoming_events','get_character_schedule',
    'get_garden_status','get_garden_tasks','read_relationship_date','read_character_diary']);
  if(!phoneRefused(input))ordinary.add('inspect_phone_app');
  if(!refused.test(text)&&!socialLookup.test(text))ordinary.add('change_chat_theme');
  return [...selected,...tools.filter(t=>ordinary.has(t.name)&&!selected.some(s=>s.name===t.name))];
}

// App changes can guide selection only when the corresponding tool is already granted.
export function selectPrivateTools<T extends {name:string}>(granted:readonly T[],input:Context,options:{
  last?:string;changedApps?:readonly AppChange[];changeGrants?:readonly T[];
  calendar?:boolean;listening?:readonly string[];directory?:readonly string[];discovery:boolean;library:boolean;savedNotes?:boolean;
}){
  const changes=roleEvents.apps(options.changeGrants??granted,options.changedApps,!!input.app?.readingPosition)
    .filter(key=>{
      if(key==='notes'&&(!options.savedNotes||input.history.some(m=>m.role==='user'&&notePrivacyBoundary(m.text))))return false;
      if(key==='music'&&!options.listening?.includes('manage'))return false;
      if(key==='reading'&&!allowsSharedReading(input))return false;
      return canReadAppSnapshot(input,[key==='shopping'?'presents':key==='takeout'?'meals':key]);
    });
  // In ordinary account chat queries come from the live directory. Start
  // only with individually scoped actions. A topic never selects an entire
  // app's writes. Older multi-round callers retain their compatibility hints.
  const other=options.library?granted.filter(outsideLibrary):granted;
  let tools:readonly T[]=options.directory?other.filter(t=>
    t.name==='create_signed_note'&&canSignNote(input)||
    t.name==='manage_shared_music'&&(input.app?.sharedPlayback||options.directory!.includes('music'))||
    t.name==='use_x_forum'&&options.directory!.includes('forum')):
    privateChatTools(other,input,options.last,changes);
  tools=privateCalendarTools(granted,tools,options.calendar===true);
  tools=privateMusicTools(granted,tools,options.listening);
  tools=privateHomeTools(granted,tools,input);
  if(options.discovery)tools=discoveryReads(granted,tools,input);
  if(options.library)tools=privateLibraryTools(granted,tools,input,options.savedNotes===true);
  return {changes,tools};
}

export const gardenDestination=/(?:花[园園]|植物|盆栽)(?:里|裡|中|上|旁边|给我|給我|帮我|幫我|再){0,4}[留写寫]|(?:留|写|寫).{0,8}(?:到|在)(?:我们的|共享)?花[园園]|\b(?:in|for|on) (?:the |our )?(?:shared )?(?:garden|plant)\b/iu;

// A refusal about a specific memo stays in Notes when the user explicitly
// requests a new garden note. General privacy and garden refusals still apply.
export function gardenNoteBlocked({current,history}:Context){
  if(notePrivacyBoundary(current.text))return true;
  const explicit=gardenDestination.test(current.text)&&
    /纸条|紙條|便条|便條|便签|便箋|留言|\b(?:leave|write|post)\b.{0,32}\bnotes?\b/iu.test(current.text);
  return history.some((m,i)=>{
    if(m.role!=='user'||!notePrivacyBoundary(m.text))return false;
    if(!explicit||memoryPrivacyBoundary(m.text))return true;
    // Match the entire refusal. Extra clauses can prohibit writing elsewhere.
    const memoOnly=/^(?:[刚剛]才)?(?:那|这|這|上一)[张張](?:先)?(?:[别別]|不要)[动動改删刪](?:啊|了|吧)?(?:[，,]也(?:[别別]|不要)再[写寫]一[张張]了?)?[。.!！]?$/u;
    if(!memoOnly.test(m.text.trim()))return true;
    const prior=history.slice(0,i).findLast(row=>row.role==='user');
    return !prior||!/[写寫留建].{0,12}[备備]忘[录錄]/u.test(prior.text)||
      topics.garden.test(prior.text)||/花園|桌面|紙條|纸条/u.test(prior.text);
  });
}

// Keep a follow-up about a memo in Notes even when its grant has disappeared.
// A plant mentioned in the memo's contents is not a new destination.
export function privateNoteIntent(text:string,history:Context['history']){
  const question=text.trim().replace(/[？?！!。.]+$/u,'').trim();
  if(!/纸条|紙條|便条|便條|备忘|備忘|便签|便箋|[笔筆][记記](?!本)|\b(?:notes?|memos?)\b/iu.test(question))return;
  if(gardenDestination.test(question))return;
  const follow=/刚才|剛才|之前|上次|那[样樣]|再[给給帮幫留写寫]|\b(?:again|another|as before|like last time)\b/iu.test(question);
  if(!/写|寫|留|存|记下|記下|新建|创建|新增|追加|\b(?:write|leave|save|create|add|make|jot)\b/iu.test(question))return;
  const blocked=blocksNewNote(question,history);
  if(!topics.notes.test(question)){
    if(!follow)return;
    const previous=history.findLast(m=>m.role==='user'&&(topics.notes.test(m.text)||topics.garden.test(m.text)));
    if(previous?!topics.notes.test(previous.text):!blocked)return;
  }
  const capability=/^你?(?:[现現]在)?[还還](?:能|可以|能不能)(?:像(?:[刚剛]才|之前|上次)那[样樣])?(?:再|[帮幫给給]我){0,3}[留写寫](?:一?[张張条條个個份])?小?(?:[纸紙][条條]|[备備]忘[录錄]|便签|便箋|[笔筆][记記])[吗嗎呢]$/u.test(question)||
    /^can you still (?:write|leave|create) (?:me )?(?:a |another )?(?:note|memo)(?: like last time| as before)?$/iu.test(question);
  return {capability,blocked};
}

// Limit the read-only path to standalone capability questions. Mixed action requests use normal selection.
export function asksForCapabilities(text:string){
  const question=text.trim().replace(/[？?！!。.]+$/u,'').trim();
  return /^(?:请|麻烦)?(?:你)?(?:帮我|给我)?(?:看看|看一下|查一下|列出|列一下|说说|告诉我|介绍一下)?(?:你)?(?:目前|现在|当前)?(?:你)?(?:能(?:够)?|可以|可)?(?:调用|使用|用|访问)?(?:的)?(?:有)?(?:哪些|什么|所有|全部)(?:可用的?|能用的?)?(?:工具|功能|能力)(?:列表|清单)?(?:有哪些|是什么|吗|呢)?$/u.test(question)||
    /^(?:你)?(?:目前|现在|当前)?(?:可用的?|能用的?|能调用的|可以调用的)?(?:工具|功能|能力)(?:列表|清单)?(?:有哪些|有什么|是什么)$/u.test(question)||
    /^(?:(?:what|which) (?:tools|capabilities) (?:can you (?:use|call)|do you have|are available)|(?:please )?list (?:your |the )?(?:available )?(?:tools|capabilities))(?: right now)?$/i.test(question);
}
export function declinesCall(text:string){
  return /(?:不要|不用|不想|别|禁止|不接|请勿|不许|拒接|勿扰|不方便|拒绝).{0,12}(?:电话|打来|打给|通话|来电|语音|打扰)|^(?:勿扰|别打了|别打来|不要打|不方便)|\b(?:no|never|stop|do not|don['\u2019]t)\s+(?:voice |phone )?(?:call|ring|disturb)/iu.test(text);
}

// A standalone spending veto can accompany an explicit catalog request. It
// never grants access to past orders, other apps or the purchase action.
const purchaseVeto=/^(?:(?:请|也)?(?:不要|不用|别|勿|不许|禁止)(?:再)?(?:下单|付款|买|花钱|点餐)|(?:please )?(?:do not|don['’]t|never) (?:order|place an order|buy(?: anything)?|purchase|pay|spend(?: money)?))$/iu;
export function catalogOnly(text:string){
  if(!refused.test(text)||stopReading.test(text)||privateNote.test(text)||restrictDisclosure.test(text))return;
  const clauses=text.split(/[，。！？,.!?；;\n]/u).map(s=>s.trim()).filter(Boolean);
  if(!clauses.some(part=>purchaseVeto.test(part)))return;
  const request=clauses.filter(part=>!purchaseVeto.test(part)).join(' ');
  if(!readRequest.test(request)||refused.test(request)||indirectRefusal.test(request)||
    !/菜单|餐品|商品|商城|\b(?:menu|products?|shopping)\b/iu.test(request))return;
  const routes=[...routeTopics(request)];
  if(routes.length&&routes.every(route=>route==='meals'||route==='presents'))return routes;
}

// Without a receipt, classify the current request only. Past refusals must not
// send a price-only question back to a workflow that could offer writes.
export function recentOrderPriceIntent(input:Context,receipt?:{title:string;truncated:boolean;giftRequest?:string}){
  const text=input.current.text.trim();
  if(!text||text.length>160||stopReading.test(text)||privateNote.test(text)||restrictDisclosure.test(text))return false;
  const clauses=text.split(/[，,。！？!?；;.\n]/u).map(s=>s.trim()).filter(Boolean);
  const request=clauses.filter(s=>!/^(?:只?告诉我(?:就好|就行|即可)?|(?:请)?(?:不要|别|不用|勿)(?:再|重复)?(?:买|下单|购买|催单|加急)(?:一次|一遍|了)?|just tell me|(?:please )?(?:do not|don['’]t) (?:buy it|order it|buy|order)(?: again)?)$/iu.test(s));
  if(request.length!==1||refused.test(request[0]!)||indirectRefusal.test(request[0]!))return false;
  const question=request[0]!;
  const explicit=/^(?:请|麻烦你)?(?:帮我)?(?:查一下|查查|查看|核对一下|查)(?=刚才|刚刚)/u;
  const match=/^(?:请问)?(?:刚才|刚刚|刚才你送的|刚刚你买的)(?:的)?(?:这|那)?(?:一)?(?:单|笔订单|个订单|份外卖|件礼物|(盏|把|杯|份|件|个|本|条|盒|支|台|双|款|包|只|束|块)([\p{L}\d]{1,24}))(?:(?:的)?(?:成交价|价格|实付金额)是?多少|(?:花了|付了|是|要)?多少钱)(?:呢|啊|呀|来着)?$/u.exec(question.replace(explicit,''));
  if(!match&&!/^how much (?:did (?:that|the) (?:last )?(?:order|gift|meal) cost|was (?:that|the) last (?:order|gift|meal)|did you (?:pay|spend) (?:for|on) (?:that|the last) (?:order|gift|meal))$/iu.test(question))return false;
  if(!receipt)return true;
  const unit=match?.[1],item=match?.[2];
  if(item&&!receipt.title.includes(item))return false;
  // A new, direct lookup request applies to this receipt only. Never recover
  // excluded history or infer renewed consent from a quoted instruction.
  const requested=explicit.test(question);
  if(receipt.truncated&&!requested){
    // A visible, affirmative request for the complete product and a follow-up
    // naming that same item can identify one gift. This never overrides a veto.
    const source=receipt.giftRequest?.trim();
    if(!source||!unit||!item||!receipt.title.endsWith(item)||receipt.title.length<2)return false;
    const parts=source.split(unit+receipt.title);
    if(parts.length!==2||refused.test(source)||indirectRefusal.test(source))return false;
    const named=parts.join('#');
    if(!/^(?:这|那)一?#(?:看起来|感觉)?(?:很|挺|正)?(?:合适|适合我|不错|好看)[，,](?:你)?(?:愿意|可以|能)(?:把它)?(?:当作?小?礼物)?送给?我吗[？?]?$/u.test(named)&&
       !/^(?:请|麻烦你)?(?:把)?(?:这|那)一?#送给?我[吧。！!]?$/u.test(named))return false;
  }
  const musicOnly=/^(?:刚才|刚刚)?(?:这|那)?(?:首歌|歌名|歌单|音乐|歌曲|播放列表)(?:的名字)?(?:先)?(?:是秘密|要保密|别告诉别人|不要告诉别人)$|^(?:请|先)?(?:别|不要|不用)(?:再)?(?:翻|看|查|读|查看|听|放)(?:我的)?(?:歌单|音乐|歌曲|播放列表|歌)$/u;
  const decline=/(?:不要|别|別|勿|不许|不用|禁止|不准|不要再|无需)(?:再|继续|去|帮我|给我){0,3}(?:翻|查|看|读|讀|调取|访问|搜索|打开)/u;
  return !input.history.some(m=>m.role==='user'&&m.text.split(/[，,。！？!?；;.\n]/u).some(part=>{
    const clause=part.trim();
    if(musicOnly.test(clause))return false;
    if(privateNote.test(clause)||restrictDisclosure.test(clause))return true;
    return !requested&&(stopReading.test(clause)||decline.test(clause));
  }));
}

const cancelPlan=/取消(?:了|约定|日程|预约)|\bcancel (?:our|the|that) (?:event|appointment|plan)\b/iu;
const clockSlot=/(?:[01]?\d|2[0-3])[:：][0-5]\d|[零〇一二三四五六七八九十两兩几幾\d]{1,3}[点點时時]/u;
// The previous user turn can supply a time slot, never authority to change it.
// A cancellation without a new time must still identify the same event.
export function calendarContinuation(input:Context){
  const prior=priorUser(input);
  if(!prior||!clockSlot.test(prior.text)||privateNote.test(prior.text)||deniesRead(prior.text))return false;
  const topics=routeTopics(prior.text);
  if(topics.size&&!topics.has('calendar'))return false;
  const {text}=input.current;
  if(clockSlot.test(text))return true;
  if(!cancelPlan.test(text))return false;
  const event=new Set(fallbackTopicKeys(prior.text));
  return fallbackTopicKeys(text).some(key=>event.has(key));
}
function readObjection(text:string,routes:readonly string[]){
  if(routes.length!==1||routes[0]!=='calendar')return text;
  // The user may be cancelling a lookup itself. Never drop a cancellation
  // that governs a subsequent read, or any other objection in the message.
  return text.replace(cancelPlan,(match,index)=>readVerb.test(text.slice(index+match.length))?match:'');
}
// Interpret only the user's own instructions. Preserve the original messages
// for the model and keep other apps' consent checks separate.
const memoryObject=/[记記][忆憶]|回[忆憶]|\bmemor(?:y|ies)\b|recall_character_memory/iu;
// The recording detector also treats 记忆 as a recording verb. Exclude
// only a quoted lookup instruction, never a quoted privacy/recording request.
function lookupWording(text:string){
  return text.replace(/我(?:没|沒有|没有|从未)(?:说|說|让|要求)(?:你)?(?:别|不要|禁止)(?:查|查询|搜索|检索)(?:我的)?记忆/gu,' … ')
    .replace(/\bI (?:don['’]t|do not) remember\b|我不[记記]得/giu,' … ');
}
export function profilePrivacyBoundary(text:string){
  return memoryPrivacyBoundary(lookupWording(text)
    .replace(/[“「『"‘'](?:请|請)?(?:别|別|不要|禁止|勿)(?:查|查询|搜索|检索|查看|读取|使用|调用)(?:我的|你的)?(?:长期)?记忆(?:查询|搜索|检索)?(?:工具)?[。！]?[”」』"’']/gu,' … '));
}
function memorySpeech(value:string){
  // Mask only the denied lookup verb. Keep its attribution and any later
  // objection, so this can neither lift a veto nor become a fresh grant.
  const own=lookupWording(speech(value.normalize('NFKC')))
    .replace(/(我(?:没|沒有|没有|从未)(?:[说說]|让|要求)(?:你)?)(?:别|別|不要|禁止|勿)(?:查询|搜索|检索|查看|读取|查)/gu,'$1 … ');
  return own.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’|(?<!\w)'[^'\n]+'(?!\w)/gu,
    (quote,offset:number)=>{
      // Preserve the subject when an outer prohibition governs a quoted tool.
      if(memoryObject.test(quote)&&lookupAction.test(quote))return ' [memory lookup] ';
      if(/(?:翻[译譯]|[他她][说說]|[转轉]述)\s*:?\s*$/u.test(own.slice(Math.max(0,offset-32),offset)))
        return quote.replace(/^(.\s*(?:请|請)?)(?:别|別|不要|禁止|勿)(?:查询|搜索|检索|查看|读取|查)/u,'$1 … ');
      return quote;
    })
    .replace(/’/gu,"'").replace(/\s+/gu,' ')
    .replace(/\bI(?: have|'ve) never (?=used|searched|accessed|consulted|queried|looked up|checked|retrieved)/giu,'I ')
    .replace(/\bI (?:never|did not|didn't) (?:say|said|ask|tell|told|mean) (?:that )?(?:you )?(?:must not |should not |do not |don't |not to )(?:search|read|check) (?:my |your )?memor(?:y|ies)\b/giu,' … ');
}
// Match the object, operation and prohibition independently within a clause.
// This covers passive bans and intervening words such as "perform a lookup".
const lookupAction=/查|搜|[检檢]索|[调調]取|用|翻|[读讀]|看|提取|回想|回[忆憶]|[访訪][问問]|[获獲]取|[调調][阅閱]|\b(?:search(?:es|ing|ed)?|look(?:ing)?(?:[ -]?ups?)?|check(?:ing|ed)?|read(?:ing)?|find|retriev(?:e[ds]?|ing|al)|recall(?:ing|ed)?|access(?:ing|ed)?|quer(?:y|ies|ying|ied)|us(?:e[ds]?|ing)|consult(?:ing|ed)?|fetch(?:ing|ed)?|pull(?:ing|ed)?|brows(?:e|ing)|refer(?:ring)? to|draw(?:ing)? on|rely(?:ing)? on|tools?)\b/iu;
const lookupBan=/[别別勿]|禁止|避免|停止|拒[绝絕]|[无無]需|不(?:得|准|许|許|能|用|必|要|可|允|希望|想|需要|同意|授权|授權|[再去]?查|搜|[检檢]索|[读讀]|翻|看|[调調]|[访訪]|借助|依[靠赖賴]|使用|回[忆憶])|\b(?:no|not|cannot|never|without|avoid|stop|skip|refrain from|forbid(?:den)?|prohibit(?:ed)?|disallow(?:ed)?|off[ -]limits|(?:don|mustn|shouldn|can|couldn|wouldn|won|isn|aren)'t)\b/iu;
function forbidsMemory(words:string){
  // The subject can precede or follow the operation, even across an aside.
  // A trailing exclusion ("not the bus") cannot negate an earlier search.
  for(const sentence of words.split(/[。！？；.!?;]/u)){
    if(!memoryObject.test(sentence))continue;
    if(/\boff[ -]limits\b/iu.test(sentence))return true;
    let pending=false;
    for(const part of sentence.split(/[,，]/u)){
      if(lookupBan.test(part))pending=true;
      if(pending&&(lookupAction.test(part)||/recall_character_memory/iu.test(part)))return true;
    }
  }
  return false;
}
// Deliberately narrow. A question, a reported request or an unrelated grant
// cannot lift a prior veto. Never take a grant from client-ordered history.
const grantMemory=/^(?:(?:now |please |you (?:may|can) |I (?:allow|authorize) you to ){0,3}(?:search|check|read|look up|query|access|consult) (?:my |your |the |our |long[ -]term )*memor(?:y|ies)(?: (?:again|now|please))?|(?:现在|現在|请|請|你|可以|允许你|重新|继续|再|帮我){0,6}(?:查(?:询|看|一下)?|搜(?:索)?|检索|读取)(?:一下)?(?:我的|你的|我们的|长期|長期)*[记記][忆憶](?:了|吧)?)$/iu;
function declinesMemory(input:Context){
  const decision=(text:string,current:boolean)=>{
    const words=memorySpeech(text);
    if(forbidsMemory(words))return false;
    const parts=clauses(words).map(part=>part.trim());
    for(const part of parts){
      if(deniesRead(part)){
        const routes=routeTopics(part);
        if(current||!routes.size||routes.has('memory')||memoryObject.test(part))return false;
      }
    }
    // A later sentence can attribute, retract or qualify an apparent grant.
    if(grantMemory.test(words.trim().replace(/[.!。！]+$/u,'').trim()))return true;
  };
  const current=decision(input.current.text,true);
  if(current!==undefined)return !current;
  for(let i=input.history.length-1;i>=0;i--){
    const message=input.history[i]!;
    if(message.role!=='user'||message.withdrawn)continue;
    const answer=decision(message.text,false);
    if(answer===false)return true;
    if(answer&&input.dialogue?.includes(message))return false;
  }
  return false;
}

// An ordinary negative preference is not an instruction to stop searching.
// Keep the original text for every privacy check and for the search itself.
export function canRecallTurn(input:Context){
  if(declinesMemory(input))return false;
  const text=input.current.text;
  const consentText=scopedObject(text)??text.replace(/不要包含/gu,'排除')
    .replace(/不(?:想|要)(?=吃|喝|穿|睡|去上班|出门|出門|旅行|运动|運動)/gu,'…')
    .replace(/\bI (?:don['’]t|do not) (?=like\b|enjoy\b|eat\b|drink\b|want to (?:eat|drink|wear|sleep)\b)/giu,'… ');
  return canReadAppSnapshot({...input,current:{...input.current,text:consentText}},['memory']);
}

export function canReadAppSnapshot(input:Context,routes:readonly string[]){
  const original=speech(input.current.text.trim());
  const text=routes.length===1&&routes[0]==='memory'?memorySpeech(original):original;
  const objection=readObjection(text,routes);
  if(!text||privateNote.test(original)||restrictDisclosure.test(original))return false;
  if(refused.test(objection)||indirectRefusal.test(objection)){
    const catalog=catalogOnly(text);
    if(!catalog||!routes.length||!routes.every(route=>catalog.some(key=>key===route)))return false;
  }
  return !declinesLookup(input,routes);
}

// A refusal covers every source of a lookup, including automatic recall
// and any local bookmarks submitted alongside the current message.
export function declinesLookup(input:Context,routes:readonly string[]){
  if(routes.length===1&&routes[0]==='memory')return declinesMemory(input);
  const current=input.current.text;
  // Keep explicit access objections in force even when cancelling an event.
  const objection=routes[0]==='calendar'&&cancelPlan.test(current)&&calendarContinuation(input)?
    readObjection(current,routes):current;
  return deniesRead(objection)||input.history.some(message=>
    message.role==='user'&&clauses(message.text).some(part=>{
      if(!deniesRead(part))return false;
      const excluded=routeTopics(part);
      return !excluded.size||[...excluded].some(key=>routes.includes(key));
    }));
}

const observations=[['weather',/天气|气温|weather/iu],['sleep',/睡眠|睡了多久|sleep/iu],
  ['body',/心率|心跳|heart rate/iu],['activity',/运动记录|走了多少步|走了几步|步数|exercise|steps/iu],['location',/我的位置|我在哪|my location/iu]] as const;
// A step count can also be read through the phone. A refusal applies to the
// information, regardless of whether it came from check-ins or a device.
export function observationCategories(input:Context){
  if(!canReadAppSnapshot(input,['memory']))return [];
  return observations.filter(([category,pattern])=>{
    if(category==='activity'&&(!canReadAppSnapshot(input,['habits'])||declineCheckins.test(speech(input.current.text))))return false;
    return !input.history.some(m=>m.role==='user'&&(deniesRead(m.text)&&pattern.test(m.text)||
      category==='activity'&&declineCheckins.test(speech(m.text))));
  });
}

// A read verb allows planning, never execution. A question or a reference by
// itself is insufficient to disclose earlier app data.
const clauses=(text:string)=>text.split(/[，。！？；,.!?;\n]/u);
const readVerb=/查|看|读|找|\b(?:check|read|show|list|find)\b/iu;
function deniesRead(value:string){
  const text=speech(value);
  return clauses(text).some(part=>stopReading.test(part.trim())||refused.test(part)&&(readVerb.test(part)||sharedGarden.test(part)&&/访问|訪問|逛逛|\b(?:visit|look)\b/iu.test(part)));
}
// Risk-3 order changes need a current instruction for the affected
// operation. Neither past speech nor an order read can authorize them.
const proxyPayment=/代付/u;
export function paymentTarget(delegated:readonly string[],title:string){
  return delegated.some(part=>title&&part.includes(title)||parse(part).some(t=>t.tag==='r'));
}
const expedite=/立即送达|加急送达|\b(?:deliver now|expedite)\b/iu;
export function orderMandate(text:string){
  const current=/\p{Quotation_Mark}/u.test(text)?[]:
    clauses(speech(text)).filter(part=>!readVerb.test(part)&&!refused.test(part));
  return {
    // A general request for help does not identify a payment. A reference
    // is useful only with a delegation and one verified incoming request.
    proxy:current.filter(part=>delegation.test(part)&&proxyPayment.test(part)&&!information.test(part))
      .map(part=>part.replace(delegation,'')),
    delivery:current.some(part=>expedite.test(part))
  };
}
export const requestsRead=(text:string)=>readVerb.test(text)||/多少|吗|呢|[?？]|\b(?:where|when|what|how|status)\b/iu.test(text);
// Only a server-verified offline read can use this fallback after a
// purchase-specific refusal. No external or writable tool qualifies.
export function offlineInquiry(text:string){
  return requestsRead(text)&&(/\p{Script=Han}/u.test(text)?parse(text).some(t=>t.tag.startsWith('n')):fallbackTopicKeys(text).length>0);
}
// A short invitation can name our garden in the preceding message. Do not
// use a general "look" as permission to fetch a different app or make changes.
const sharedGarden=/(?:我们|我們|咱们|咱們)的(?:梦境|夢境)?花[园園]|[梦夢]境花[园園]|\b(?:our|shared|dream) (?:dream )?garden\b/iu;
const justLook=/^(?:(?:please\s+)?(?:go\s+|come\s+)?(?:take a look|have a look|look|check it out)(?:\s+(?:there|please))?|(?:你|快|请|請|来|來|去|也|再|帮我|幫我)*(?:看一?看|看一眼|瞧瞧|逛逛)(?:吧|呀|嘛|啦|哦|啊)?)[\s\p{Punctuation}\p{Extended_Pictographic}\uFE0F]*$/iu;
export function gardenLook(input:Context){
  const text=input.current.text.trim();
  if(!text||!canReadAppSnapshot(input,['garden']))return false;
  if(justLook.test(text)){
    const prior=priorUser(input);
    if(!prior||!sharedGarden.test(prior.text)||!canReadAppSnapshot({...input,current:prior},['garden']))return false;
    const topics=routeTopics(prior.text);
    return topics.size===1&&topics.has('garden');
  }
  if(!topics.garden.test(text)||/日志|图鉴|收获|任务|进度|记录|浇水|照料|留言|便签|\b(?:journal|tasks?|progress|water|tend|note|history|harvest)\b/iu.test(text))return false;
  const invitation=/(?:看一?看|看一眼|瞧瞧|逛逛|访问|訪問)(?:(?:我们|我們|咱们|咱們)的)?(?:梦境|夢境)?花[园園]|(?:去|来|來)花[园園](?:看一?看|逛逛)|\b(?:take a look at|have a look at|look at|check out|visit|see) (?:our |the |my )?(?:dream |shared )?garden\b/iu;
  if(invitation.test(text))return true;
  // A single send may contain both the destination and a separate invitation.
  const parts=text.split(/[\n.!?。！？]+/u).map(part=>part.trim()).filter(Boolean);
  return parts.length>=2&&sharedGarden.test(parts.at(-2)!)&&justLook.test(parts.at(-1)!);
}
export function priorLookup(input:Context){
  const current=input.current.text.trim();
  if(!readVerb.test(current)||routeTopics(current).size||newObject(current)||!canReadAppSnapshot(input,[]))return;
  if(!/\p{Script=Han}/u.test(current)&&(current.search(readVerb)!==0||fallbackTopicKeys(current.replace(readVerb,' ')).length))return;
  const prior=priorUser(input);
  if(!prior)return;
  const text=prior.text.trim();
  if(!requestsRead(text)||/实时|重新测|live reading/iu.test(text))return;
  const routes=routeTopics(text);
  if(routes.size!==1||!canReadAppSnapshot({...input,current:{text}},[...routes]))return;
  return text;
}

// Route relevant packages from this turn's words without using a model call
// to discover them. The MCP directory still intersects the current live grant.
export function directAppPackages(input:Context){
  const text=input.current.text.trim();
  if(!text||privateNote.test(text)||stopReading.test(text))return [];
  const catalog=catalogOnly(text);
  if(catalog)return catalog;
  const wanted=routeTopics(priorLookup(input)??text);
  if(!wanted.size&&gardenLook(input))wanted.add('garden');
  if(!wanted.size&&calendarContinuation(input))wanted.add('calendar');
  if(indirectRefusal.test(text)&&!(wanted.size===1&&wanted.has('calendar')&&canReadAppSnapshot(input,['calendar'])))return [];
  // A new purchase is a current action. The last turn can at most identify
  // one catalog; no item, approval, price or receipt crosses the boundary.
  if(!wanted.size&&!declinesSpending(text,input.history)&&/买|下单|点一份|\bbuy\b/iu.test(text)){
    const previous=priorUser(input);
    if(previous&&canReadAppSnapshot({...input,current:previous},[])){
      const recent=routeTopics(previous.text);
      if(recent.size===1)for(const key of recent)if(key==='meals'||key==='presents')wanted.add(key);
    }
  }
  return [...wanted];
}

function routeTopics(text:string){
  const wanted=new Set<string>(matches(text));
  if(/酒局|酒吧|琥珀|星轨|星軌|\bamber\b/iu.test(text))wanted.add('game');
  if(/打电话|打個電話|打个电话|语音通话|通个话|给我来电|\b(?:call me|voice call)\b/iu.test(text))wanted.add('calls');
  if(/头像|頭像|贴表情|消息回应|\b(?:avatar|react to)\b/iu.test(text))wanted.add('communication');
  if(/收藏这条|情侣空间|今天的问题|每日一问|\bkeep this message\b/iu.test(text))wanted.add('relationship');
  if(expedite.test(text)||/购物|商城|商品|包裹|快递|\b(?:shopping|shop|products?)\b/iu.test(text))wanted.add('presents');
  if(/外卖|餐品|\btakeout\b/iu.test(text))wanted.add('meals');
  if(/订单|訂單|orders?\b/iu.test(text)&&!wanted.has('meals')&&!wanted.has('presents')){
    wanted.add('presents');
    wanted.add('meals');
  }
  if(proxyPayment.test(text)||/餐馆|餐厅|菜单|menu\b/iu.test(text))wanted.add('meals');
  if(/挑.{0,8}(?:礼|东西)|买东西|逛逛(?!(?:我们|我們|咱们|咱們)?的?(?:梦境|夢境)?花[园園])|商店|买点|购买/iu.test(text)&&!wanted.has('meals'))wanted.add('presents');
  // Avoid unrelated groups introduced by shared topic words.
  if((wanted.has('presents')||wanted.has('meals'))&&!topics.phone.test(text.replace(/购物|外卖|商城|shopping|takeout/giu,'')))
    wanted.delete('phone');
  if(wanted.has('presents')&&!/钱包|转账|红包|money|wallet|transfer/iu.test(text))wanted.delete('wallet');
  return wanted;
}

// This list only shortens discovery. The live definition, schema, permission,
// confirmation and execution policy still belong to the regular tool path.
const quickReads=new Set(['get_calendar_events','get_upcoming_events','get_character_schedule',
  'get_garden_status','get_garden_tasks','read_notes','read_shared_reading_position',
  'read_daily_checkins','read_relationship_date','read_character_diary','read_visible_moments',
  'search_shared_music','recall_character_memory']);
export const quickRead=(name:string)=>quickReads.has(name);
export function firstReads(tools:readonly {name:string}[],input:Context,last?:string,changes:readonly string[]=[]){
  const text=speech(input.current.text.trim());
  if(!text||stopReading.test(text)||refused.test(text)||privateNote.test(text)||indirectRefusal.test(text))return [];
  const granted=tools.filter(t=>quickRead(t.name));
  // Early disclosure needs its own cue before using a previous target.
  const relevant=[...chooseTools(granted,{...input,current:{text}},last,changes,readVerb.test(text))];
  if(topics.music.test(text))relevant.push(...granted.filter(t=>t.name==='search_shared_music'));
  if(changes.includes('reading'))relevant.push(...granted.filter(t=>t.name==='read_shared_reading_position'));
  return [...new Set(relevant.map(t=>t.name))].slice(0,6);
}
