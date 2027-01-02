import {routeTopics,sharedGarden} from './topics.ts';

type History=readonly {text:string;role:string;withdrawn?:boolean}[];
export type LookupContext={dialogue?:History;current:{text:string};history:History};

// Shared with idle wake-ups. A past description of a note is never new permission.
const privateStatement=/保密|秘密|祕密|私密|隐私|隱私|别告诉|不要告诉|不外传|不要外傳|只能.{0,6}知道|仅限|只限|(?:你我|我们|我們|咱俩).{0,3}之[间間]|off the record|keep (?:this|it) private|confidential|\bsecrets?\b|between (?:us|you and me)|no notes?|not for (?:the )?record|密码|密钥|验证码|口令|password|passcode|api[ _-]?key|verification code/iu;
export const privateNote=new RegExp(privateStatement.source+'|\\bprivate\\b','iu');
// A concern about forgetting something is not a refusal. A separate objection
// in this turn or an earlier message still takes precedence over initiative.
export const refused=/[别別](?![忘人]|[又再]忘)|不(?:[要想](?![又再]?忘)|用|許|许|准|写|记|存|必|希望|记录|保存|允许|留)|勿|禁止|无需|取消|停止|算了|do not|don['’]t|never|\bstop\b|no more/iu;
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
export const speech=(text:string)=>text.replace(/特[别別](?![写寫记記录錄存留抄])/gu,' ');
export const restrictDisclosure=/(?:不希望|不想|不要|不能|不可|[别別]|不许|不准).{0,16}(?:知道|告[诉訴]|外[传傳]|透露|分享|泄露|洩露)|\b(?:do not|never|don['’]t)\s+(?:share|disclose|tell|reveal)\b/iu;
export const stopReading=/(?:[别別勿]|不要|不许|不用|无需|禁止)(?:再|继续)?(?:查|看|[读讀])|^(?:算了|不用了|取消|不要|[别別]|stop|no thanks?)[。.!！\s]*$|\b(?:do not|don['’]t|stop)\s+(?:check\w*|read\w*|look\w*)\b/iu;
// A read verb allows planning, never execution. A question or a reference by
// itself is insufficient to disclose earlier app data.
export const clauses=(text:string)=>text.split(/[，。！？；,.!?;\n]/u);
export const readVerb=/查|看|读|找|\b(?:check|read|show|list|find)\b/iu;
export function deniesRead(value:string){
  const text=speech(value);
  return clauses(text).some(part=>stopReading.test(part.trim())||refused.test(part)&&(readVerb.test(part)||sharedGarden.test(part)&&/访问|訪問|逛逛|\b(?:visit|look)\b/iu.test(part)));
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
export function memorySpeech(value:string){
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
export function declinesMemory(input:LookupContext){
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


export const indirectRefusal=/(?:[别別]|不要|不用|无需|不必|不想|不希望|禁止|不许|不准)(?:你|再|继续){0,3}(?:这么|这样|那样|做|干|弄|帮我|麻烦|给我|管|把|将|往|了|啦|哦|哈|吧|啊|呀|[，。！？,.!?；;\s]|$)|算了|停止|取消|\b(?:stop|no more|never again|(?:never|don['’]t|do not)(?:\s+(?:do|that|it|this|again|continue|repeat|bother)\b|[.!?,\s]*$))/iu;
