import {indirectRefusal,privateNote,refused,restrictDisclosure,stopReading,type LookupContext} from './privacy.ts';

// Without a receipt, classify the current request only. Past refusals must not
// send a price-only question back to a workflow that could offer writes.
export function recentOrderPriceIntent(input:LookupContext,receipt?:{title:string;truncated:boolean;giftRequest?:string}){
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
