// Local hints only. A match can narrow a live grant, never create one.
export const topics={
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
export type Topic=keyof typeof topics;
export const matches=(text:string)=>(Object.keys(topics) as Topic[]).filter(k=>topics[k].test(text));
export const proxyPayment=/代付/u;
export const expedite=/立即送达|加急送达|\b(?:deliver now|expedite)\b/iu;
export const sharedGarden=/(?:我们|我們|咱们|咱們)的(?:梦境|夢境)?花[园園]|[梦夢]境花[园園]|\b(?:our|shared|dream) (?:dream )?garden\b/iu;
export function routeTopics(text:string){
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
