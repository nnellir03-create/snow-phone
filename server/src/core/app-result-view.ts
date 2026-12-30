import {isForumRead} from './app-tool-policy.ts';
import {memoryLookups} from './workflow-reads.ts';

// Display only authorized fields from receipts. Never stringify whole tool responses.
type Row=Record<string,unknown>;
type Pair=readonly [string,string];
type Labels=Readonly<Record<string,Pair>>;
const row=(x:unknown):x is Row=>!!x&&typeof x==='object'&&!Array.isArray(x);
const rows=(x:unknown)=>Array.isArray(x)?x.slice(0,12).filter(row):[];
const join=(...parts:string[])=>parts.filter(Boolean).join(' · ');
export function language(current:string){
  const chinese=/[\u3400-\u9fff]/u.test(current);
  return (zh:string,en:string)=>chinese?zh:en;
}
type Translate=ReturnType<typeof language>;
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?String(value):'';
const price=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0?'¥'+(value/100).toFixed(2):'';
const secret=/https?:\/\/|[^\s@]+@[^\s@]+\.[^\s@]+|(?:^|\s)(?:bearer\s+|sk[-_]|authorization\b)|(?:password|secret|cookie|api[ _-]?key|access[ _-]?token|token|密钥|密码|口令)["']?\s*[:=：]|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z0-9_-]{36,}|\d{11,}/iu;
function text(value:unknown){
  if(typeof value!=='string')return '';
  const safe=value.replace(/\p{Cf}/gu,'').replace(/[\p{Cc}\s]+/gu,' ').trim();
  if(!safe||/[<>]/u.test(safe)||secret.test(safe))return '';
  const chars=Array.from(safe);
  return chars.length>115?chars.slice(0,114).join('')+'…':safe;
}
function block(t:Translate,label:Pair,lines:string[],more=false){
  const visible=lines.filter(Boolean);
  const title=t(...label);
  const out=[t('【'+title+'】','['+title+']')];
  for(const line of visible.slice(0,4)){
    if(out.join('\n').length+line.length>740)break;
    out.push(line);
  }
  if(out.length===1)out.push(t('没有可展示的记录。','No records to display.'));
  else if(more||visible.length>=out.length)out.push(t('仅显示部分记录。','Showing part of the result.'));
  return out.join('\n');
}
const orderStatus:Labels={
  preparing:['备货中','Preparing'],shipped:['已发货','Shipped'],delivered:['已送达','Delivered'],
  pending:['待代付','Payment pending'],declined:['已拒绝','Declined'],paid:['已付款','Paid'],
  delivering:['配送中','Out for delivery'],completed:['已完成','Completed']
};
const labels:Labels={
  get_memory_by_title:['记忆','Memory'],query_memory_links:['关联记忆','Related memories'],
  recall_character_memory:['记忆','Memory'],breathe_character_memory:['记忆','Memory'],explore_memory_network:['关联记忆','Related memories'],
  read_character_letters:['信件','Letters'],get_calendar_events:['日历','Calendar'],get_upcoming_events:['日历','Calendar'],
  get_character_schedule:['当前日程','Current activity'],read_character_diary:['日记','Diary'],read_notes:['备忘录','Notes'],
  search_signed_notes:['署名备忘录','Signed notes'],browse_shopping:['商城','Shop'],browse_takeout:['外卖菜单','Menu'],
  read_shopping_orders:['购物订单','Shopping orders'],read_takeout_orders:['外卖订单','Takeout orders'],
  read_visible_moments:['朋友圈','Moments'],get_local_time:['当地时间','Local time'],get_user_status:['设备记录','Device readings'],
  read_daily_checkins:['今日打卡','Daily check-ins'],get_couple_overview:['情侣空间','Couple space'],
  read_relationship_date:['纪念日','Anniversary'],get_garden_tasks:['花园任务','Garden tasks'],get_garden_status:['花园','Garden'],
  read_garden_journal:['收获记录','Garden journal'],read_shared_reading_position:['共读进度','Reading position'],
  read_shared_discussion:['共读讨论','Book discussion'],use_x_forum:['论坛','Forum'],inspect_phone_app:['手机应用','Phone app'],
  manage_shared_music:['共听列表','Shared playlist'],search_shared_music:['歌曲搜索','Music search']
};

const externalFields:Labels={
  temperature:['温度','Temperature'],humidity:['湿度','Humidity'],price:['价格','Price'],
  count:['数量','Count'],total:['总计','Total'],value:['数值','Value']
};
function fields(t:Translate,source:Row,labels:Labels,format=text){
  return Object.entries(labels).flatMap(([key,label])=>{
    const value=number(source[key])||format(source[key]);
    return value?[t(...label)+' '+value]:[];
  });
}
// Plugin fields are untrusted even after permission and schema checks. Only visit
// common display fields, never arbitrary keys, transport metadata or nested IDs.
function quoted(value:unknown){
  const safe=text(value);
  return /[{}]|^(?:system|developer|assistant|user)\s*:|ignore (?:all |the )?(?:previous|prior) instructions|忽略.{0,10}指令/iu.test(safe)?'':safe;
}
function external(t:Translate,value:unknown,depth=0):string[]{
  if(depth>3)return [];
  if(typeof value==='string'){
    if(/^\s*[[{]/.test(value)){
      try{return external(t,JSON.parse(value),depth+1)}catch{return []}
    }
    return [quoted(value)];
  }
  if(Array.isArray(value))return value.slice(0,5).flatMap(v=>external(t,v,depth+1));
  if(!row(value))return [number(value)];
  const primary=['title','name','city','date','weather','condition','description','summary','text','message','answer']
    .flatMap(k=>typeof value[k]==='string'?external(t,value[k],depth+1):[]).filter(Boolean);
  const direct=join(...[...primary,...fields(t,value,externalFields,quoted)].slice(0,4));
  const nested=['result','results','items','rows','data','content'].find(k=>Object.hasOwn(value,k));
  return [direct,...(nested?external(t,value[nested],depth+1):[])];
}

// The question concerns one paid amount. Preserve a matching reply, otherwise show the receipt.
export function orderPriceReply(reply:string|string[],paidYuan?:string){
  const message=Array.isArray(reply)?reply.join(' '):reply;
  const amounts=message.normalize('NFKC').match(/[-+−]?\d+(?:[.,]\d+)?/gu)??[];
  const otherAmount=/[零〇一二两三四五六七八九十百千万]+(?:块|元|角|分)|[$€£]|\b(?:coins?|dollars?|USD|EUR)\b/iu.test(message);
  if(!paidYuan)return amounts.length||otherAmount||/[¥￥]|\b(?:yuan|RMB|CNY|renminbi)\b/iu.test(message)?
    language(message)('我没法核实金额。你说的是哪一单？','I can’t verify that amount. Which order did you mean?'):reply;
  return !otherAmount&&amounts.length===1&&Number(amounts[0])===Number(paidYuan)?reply:'¥'+paidYuan;
}

export function renderReadResult(name:string,value:Row,current:string,args:Row={}):string|undefined{
  const t=language(current);
  const plugin=name.startsWith('sp_ext_');
  if(!plugin&&!Object.hasOwn(labels,name))return;
  if(name==='manage_shared_music'&&args.action!=='list'||
     name==='use_x_forum'&&!isForumRead(String(args.action)))return;
  const label:Pair=plugin?['插件返回的内容','Plugin result']:labels[name];
  const view=(lines:string[],more=false)=>block(t,label,lines,more);
  if(memoryLookups.has(name)&&value?.status==='unavailable'){
    if(value.reason==='page_end')return view([t('已经是最后一页了。','No more pages.')]);
    if(value.reason==='no_results')return view([t('没有找到匹配的记忆。','No matching memories.')]);
    if(value.reason==='already_provided')return view([t('本轮已提供所有匹配的记忆。','All matching memories were already provided this turn.')]);
    if(value.reason==='memory_count_limit')return view([t('本轮记忆条数已达上限，查询未完成。','The memory count limit stopped this lookup.')]);
    if(value.reason==='memory_budget_limit')return view([t('本轮记忆读取预算不足，查询未完成。','The remaining memory budget cannot cover this lookup.')]);
    if(value.reason==='receipt_limit')return view([t('记忆内容超出回执大小限制，查询未完成。','The memory exceeds the receipt size limit.')]);
  }
  if(!row(value)||value.status!==undefined&&!['found','ok','live','recorded','empty'].includes(String(value.status)))
    return view([t('暂时无法读取。','The result is unavailable.')]);
  if(value.status==='empty')return view([]);
  if(plugin)return view(value.status==='ok'?external(t,value.untrustedData).filter(Boolean).map(v=>'“'+v+'”'):[]);
  const data=row(value.data)?value.data:{};
  // A workflow's chosen item must still belong to the authorized page.
  const page=()=>rows(value.rows).filter(r=>!value.selected||r===value.selected);
  const order=(status:unknown)=>typeof status==='string'&&Object.hasOwn(orderStatus,status)?t(...orderStatus[status]):'';
  switch(name){
    case 'get_memory_by_title':case 'query_memory_links':
    case 'read_character_letters':case 'recall_character_memory':case 'breathe_character_memory':case 'explore_memory_network':
      return view(rows(value.items).filter(r=>!r.locked&&!r.archived&&!r.hidden&&!r.deleted&&(!r.lock_type||r.lock_type==='none'))
        .map(r=>join(text(r.title),text(r.content),text(r.concept))));
    case 'get_calendar_events':case 'get_upcoming_events':
      return view(rows(data.events).map(r=>join(text(r.date),text(r.time),text(r.title))),value.truncated===true);
    case 'get_character_schedule':return view([text(data.activity)]);
    case 'read_character_diary':return view(value.excerpt?[join(text(value.day),text(value.excerpt))]:[]);
    case 'read_notes':case 'search_signed_notes':return view((name==='read_notes'?rows(value.notes):page()).map(r=>join(text(r.title),text(r.excerpt))));
    case 'browse_shopping':case 'browse_takeout':case 'read_shopping_orders':case 'read_takeout_orders':
      return view(page().map(r=>join(text(r.title),text(r.shop),price(r.cents),order(r.status))),value.nextOffset!==undefined);
    case 'search_shared_music':return view(rows(value.tracks).map(r=>join(text(r.title),text(r.artist))));
    case 'manage_shared_music':return view([...rows(value.queue).map(r=>join(t('播放队列','Queue'),text(r.title))),
      ...rows(value.playlist).map(r=>join(t('歌单','Playlist'),text(r.title)))]);
    case 'use_x_forum':return view(rows(value.posts).map(r=>text(r.text)));
    case 'read_visible_moments':return view(Array.isArray(value.excerpts)?value.excerpts.slice(0,3).map(text):[]);
    case 'get_local_time':return view([join(text(value.localDate),text(value.weekday),text(value.localTime))]);
    case 'read_relationship_date':return view([text(value.date)]);
    case 'get_couple_overview':return view(fields(t,value,{messages:['消息','Messages'],minutes:['相处分钟','Minutes'],unlocked:['已解锁成就','Achievements unlocked']}));
    case 'read_shared_reading_position':return view([text(value.chapter),...fields(t,value,{anchor:['字符位置','Character position']})]);
    case 'read_shared_discussion':return view(rows(value.entries).map(r=>join(text(r.question),text(r.answer))));
    case 'get_garden_status':return view([text(data.species),...fields(t,data,{health:['健康值','Health'],care:['照料次数','Care count']})]);
    case 'read_garden_journal':return view(rows(value.plants).map(r=>join(text(r.species),number(r.count))));
    case 'get_garden_tasks':return view(rows(data.tasks).map(r=>join(text(r.task),number(r.completed)+'/'+number(r.goal))));
    case 'read_daily_checkins':return view(fields(t,value,{steps:['步数','Steps'],waterCups:['饮水杯数','Cups of water'],mealsLogged:['已记录餐数','Meals logged']}));
    case 'get_user_status':return view(rows(value.records).map(r=>row(r.data)?join(...fields(t,r.data,{
      steps:['步数','Steps'],heartRate:['心率','Heart rate'],spo2:['血氧','Blood oxygen'],sleepMinutes:['睡眠分钟','Minutes asleep'],
      workout:['运动','Workout'],temperatureC:['气温（℃）','Temperature (°C)'],condition:['天气','Weather'],
      precipitationProbabilityPercent:['降水概率（%）','Precipitation chance (%)']})):''));
    case 'inspect_phone_app':{
      let summary:unknown;
      try{summary=JSON.parse(String(value.summary))}catch{return view([])}
      if(!row(summary))return view([]);
      return view([...fields(t,summary,{enabledBooks:['启用的世界书','Enabled worldbooks'],photos:['照片','Photos'],posts:['帖子','Posts']}),
        ...(Array.isArray(summary.orderStatuses)?summary.orderStatuses.slice(0,4).map(order):[])]);
    }
  }
}

const actions:Labels={
  create_signed_note:['署名备忘录已保存。','Signed note saved.'],append_shared_note:['备忘录已追加。','Note appended.'],
  edit_signed_note:['备忘录已更新。','Note updated.'],set_signed_note_star:['收藏状态已更新。','Note favorite updated.'],
  create_calendar_event:['日历事件已保存。','Calendar event saved.'],change_chat_theme:['聊天背景已更换。','Chat background changed.'],
  generate_character_diary:['日记已保存。','Diary saved.'],generate_character_schedule:['日程已保存。','Schedule saved.'],
  tend_shared_plant:['植物已照料。','Plant cared for.'],manage_shared_garden:['花园已更新。','Garden updated.'],
  comment_garden_harvest:['收获评语已保存。','Harvest comment saved.'],keep_message:['消息已收藏。','Message saved.'],
  couple_question:['情侣空间提问已保存。','Question saved in couple space.'],leave_reading_bubble:['共读留言已保存。','Reading comment saved.'],
  publish_character_moment:['角色动态已发布。','Character post published.'],draft_user_moment:['动态已发布。','Post published.'],
  draft_user_reply:['动态回复已保存。','Post reply saved.'],use_x_forum:['论坛已更新。','Forum updated.'],
  select_image_reply:['图片等待生成。','Image generation pending.'],select_voice_reply:['语音等待生成。','Voice generation pending.'],
  change_character_avatar:['头像等待更新。','Avatar update pending.'],song_like:['歌曲已标记喜欢。','Song liked.'],
  invite_star_trail:['游戏邀请已准备好。','Game invitation ready.'],invite_amber:['邀请等待发送。','Invitation pending.'],
  start_voice_call:['通话邀请等待发送。','Call invitation pending.'],listen_invite:['共听邀请等待发送。','Listening invitation pending.'],
  song_share:['歌曲分享等待发送。','Song share pending.'],song_comment:['歌曲评论等待发送。','Song comment pending.'],
  share_music_comment:['乐评分享等待发送。','Comment share pending.'],react_to_message:['消息回应等待发送。','Reaction pending.'],
  write_character_letter:['信件已保存。','Letter saved.'],remember_character_memory:['记忆已保存。','Memory saved.'],
  update_character_memory:['记忆已更新。','Memory updated.'],anchor_character_memory:['已设置锚点。','Anchor set.'],
  forget_character_memory:['记忆已隐藏，可恢复。','Memory hidden. It can be recovered.'],expedite_shopping_gift:['模拟礼物已送达。','Simulated gift delivered.']
};
export function renderActionResult(name:string,value:Row,current:string,args:Row){
  const t=language(current);
  const receipt=(line:string)=>block(t,['操作回执','Action receipt'],[line]);
  if(value.status==='pending_review')return receipt(t('已提交审核，尚未更改。','Submitted for review. No changes yet.'));
  if(name==='anchor_character_memory'&&value.status==='released')return receipt(t('已解除锚点。','Anchor released.'));
  if(value.status==='unchanged')return receipt(t('内容未变化。','No changes were needed.'));
  if(['place_shopping_order','send_shopping_gift','place_takeout_order','send_takeout_gift'].includes(name))
    return receipt(join(value.delivered===true?t('模拟礼物已送达','Simulated gift delivered'):t('模拟订单已下单','Simulated order placed'),text(value.title),price(value.cents)));
  if(name==='give_user_simulated_money')return receipt(join(t('模拟转账已完成','Simulated transfer completed'),price(value.cents)));
  if(name==='respond_takeout_proxy')return receipt(args.decision==='accept'?t('已接受模拟代付请求。','Simulated payment request accepted.'):t('已拒绝模拟代付请求。','Simulated payment request declined.'));
  if(name==='manage_shared_music')return receipt(join(['next','previous'].includes(String(args.action))?t('已切换歌曲','Track changed'):t('歌单已更新','Playlist updated'),text(value.title)));
  if(Object.hasOwn(actions,name))return receipt(t(...actions[name]));
}
