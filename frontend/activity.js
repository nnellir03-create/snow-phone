function createActivity({legacyStore,systemLocale,esc,localDay,chatResults,budgetText}){
const activityNames={
 react_to_message:['回应消息','Reaction'],change_character_avatar:['申请更换头像','Avatar request'],invite_amber:['酒局邀请','Bar invite'],start_voice_call:['发起来电邀请','Voice invitation'],
 read_shared_discussion:['近期共读讨论','Reading discussion'],get_couple_overview:['情侣空间概览','Couple overview'],
 read_garden_journal:['花园图鉴','Garden journal'],comment_garden_harvest:['收获评语','Harvest comment'],
 browse_takeout:['搜索菜单','Browse meals'],read_takeout_orders:['查询外卖订单','Meal orders'],send_takeout_gift:['赠餐','Meal gift'],respond_takeout_proxy:['回应代付请求','Payment response'],
 browse_shopping:['搜索商品','Browse products'],read_shopping_orders:['查询购物订单','Gift orders'],send_shopping_gift:['赠送商品','Send gift'],expedite_shopping_gift:['加急送达','Expedite gift'],
 search_signed_notes:['查询署名笔记','Find signed notes'],edit_signed_note:['修改署名笔记','Edit signed note'],set_signed_note_star:['收藏状态','Starred note'],
 invite_star_trail:['摘星径邀请','Game invitation'],toys_invite:['玩具邀请','Toys invitation'],
 create_signed_note:['新建备忘录','New note'],append_shared_note:['追加笔记','Append to note'],read_notes:['查看笔记','Read notes'],
 get_calendar_events:['查询日历','Calendar'],get_upcoming_events:['近期安排','Upcoming events'],create_calendar_event:['新建日历约定','New event'],
 change_agreement:['变更日历约定','Edit agreement'],get_character_schedule:['查看日程','Schedule lookup'],read_character_diary:['查看日记','Read diary'],
 generate_character_schedule:['生成日程','Generate schedule'],generate_character_diary:['生成日记','Generate diary'],
 read_daily_checkins:['查看打卡','Check-ins'],read_relationship_date:['纪念日','Anniversary'],get_garden_status:['花园状态','Garden status'],get_garden_tasks:['花园任务','Garden tasks'],
 tend_shared_plant:['照料植物','Garden care'],manage_shared_garden:['管理花园','Garden action'],couple_question:['亲密邀请','Couple question'],keep_message:['收藏消息','Keepsake'],
 use_x_forum:['X 论坛','X forum'],read_visible_moments:['查看朋友圈','Read moments'],publish_character_moment:['角色朋友圈','Character moment'],
 draft_user_moment:['代发朋友圈','User moment'],draft_user_reply:['代回复','User reply'],change_chat_theme:['更换主题','Theme'],inspect_phone_app:['查看应用','Inspect app'],
 search_shared_music:['搜索歌曲','Find music'],manage_shared_music:['共听控制','Playback'],listen_invite:['共听邀请','Listening invite'],song_like:['喜欢歌曲','Like song'],
 song_share:['分享歌曲','Song share'],song_comment:['署名乐评','Song comment'],leave_reading_bubble:['共读气泡','Reading bubble'],read_shared_reading_position:['共读位置','Reading position'],
 share_music_comment:['引用乐评','Quote song comment'],
 give_user_simulated_money:['模拟转账','Simulated transfer'],place_shopping_order:['模拟礼物','Simulated gift'],place_takeout_order:['模拟点餐','Simulated meal'],
 select_voice_reply:['主动语音','Auto voice'],select_image_reply:['主动配图','Auto image'],
 note:['后台备忘录','Offline note'],schedule:['每日日程','Schedule'],diary:['日记','Diary'],memory:['记忆整理','Memory'],idle:['闲置联系','Idle wake'],habit:['习惯提醒','Habit'],event:['事件联系','Event wake']
};
const outcomeNames={selected:['角色已选择','Selected by character'],shown:['已显示来电','Invitation shown'],saved:['已保存','Saved'],read:['已查询','Read'],done:['已执行','Completed'],skip:['未选择','Not chosen'],blocked:['已拦截','Blocked'],
 declined:['已拒绝','Declined'],cancelled:['已取消','Cancelled'],unknown:['结果待核对','Unconfirmed'],empty:['无可用结果','Unavailable'],pending:['等待回执','Awaiting receipt'],review:['待确认','Awaiting review'],
 duplicate:['已有记录','Already recorded'],failed:['失败','Failed'],filtered:['未提供','Not offered']};
function logAction(job,tool,outcome){
  if(!Object.hasOwn(activityNames,tool))return;
  (job.actions??=[]).push({tool,outcome:Object.hasOwn(outcomeNames,outcome)?outcome:'unknown'});
}
// A request to look up an order or recommend products only narrows that turn.
// Carry forward explicit objections to spending in this conversation.
function spendingObjection(text){
  return /(?:不(?:用|要|需要?|[许許]|准|可|能|想|希望|必|允[许許]|接受|收|同意|授[权權]|[愿願]意?|[赞贊]成|答[应應]|批准)|拒[绝絕收]|[谢謝][绝絕]|反[对對]|禁止|[无無]需|(?<![特分区區识識])[别別]|勿)(?:再|替我|帮我|幫我|你|给我|給我|为我|為我|擅自|随便|继续|任何|你的|收|接受|主动|主動|去|花钱|再来|再來){0,6}(?:[买買]|(?:给我|給我|替我|帮我|幫我)[点點](?![开開击擊头頭名讚赞评評])|[点點](?:餐|外[卖賣]|[单單]|一份)|送(?:我|给我|給我|餐|[礼禮]|吃的|外[卖賣]|[东東]西)|下[单單]|[转轉](?:[账帐賬帳钱錢]|给我|給我)|(?:代|支)?付[款钱錢]?|[发發](?:[红紅]包|[钱錢])|[订訂](?:餐|外[卖賣])|[花给給扣汇匯][钱錢]|破[费費]|消[费費]|[礼禮]物|[礼禮]品|[红紅]包|外[卖賣]|[赠贈][礼禮款]|[钱錢])/u.test(text)||
    /(?:[转轉][账帐賬帳钱錢]|[礼禮][物品]|[红紅]包|外[卖賣]|[订訂][单單]|付款|下[单單])(?:我|都|一律|也){0,3}(?:不同意|不接受|不要|不收|拒[收绝絕]|[谢謝][绝絕]|免了)/u.test(text)||
    /\b(?:refuse|decline|won['’]t|will not|rather not|refrain from|never|stop|do not|don['’]t|no)(?: (?:ever|any|more|again|need|to|you|your|me|my|for|accept|receive|send|sending|make|making|place|placing|another|a|an|the)){0,7} (?:buy(?:ing)?|spend(?:ing)?|pay(?:ing)?|payments?|transfers?|money|gifts?|orders?|ordering|takeout|purchases?)\b/iu.test(text);
}
function declinesSpending(text,history=[]){
  return !text.trim()||history.some(m=>m.role==='user'&&spendingObjection(m.text))||
    /(?:不(?:用|要|需要?|[许許]|准|可|能|想|希望|必|允[许許]|接受|收|同意|授[权權]|[愿願]意?|[赞贊]成|答[应應]|批准)|拒[绝絕收]|[谢謝][绝絕]|反[对對]|禁止|取消|[无無]需|(?<![特分区區识識])[别別]|勿)[^，。！？；,.!?;\n]{0,16}(?:[买買]|(?<![观觀])[点點]|送|下[单單]|[转轉]|付|[发發]|[订訂]|[花给給扣汇匯][钱錢]|破[费費]|消[费費]|[礼禮]物|[礼禮]品|[红紅]包|外[卖賣]|[赠贈][礼禮款]|[钱錢])/iu.test(text)||
    /(?:[转轉][账帐賬帳钱錢]|[礼禮][物品]|[红紅]包|外[卖賣]|[订訂][单單]|付款|下[单單])[^，。！？；,.!?;\n]{0,8}(?:不同意|不接受|不要|不收|拒[收绝絕]|[谢謝][绝絕]|免了)|不[转轉][账帐賬帳钱錢]/u.test(text)||
    /\b(?:refuse|decline|won['’]t|will not|rather not|refrain from)\b[^,;.!?\n]{0,36}\b(?:transfers?|money|payments?|gifts?|orders?|ordering|takeout|purchases?)\b/iu.test(text)||
    /(?:只|仅|先)(?:是|想|要|需|用|帮我|给我|请|稍微){0,4}(?:看|查|问|聊|说|了解|推荐|读)|(?:查询|查看|看看)(?:.{0,8})(?:订单|余额|流水|钱包|商品|菜单)|(?:不饿|不餓|不吃|不要了|算了|没胃口)|\b(?:no|never|stop|do not|don['’]t|cancel|read.only|only (?:look|read|check)|just (?:look|check|show))\b/iu.test(text);
}
function removeDeclinedSpending(handlers,text='',history=[]){
  if(!handlers||!declinesSpending(text,history))return;
  for(const name of ['place_takeout_order','place_shopping_order','give_user_simulated_money','send_takeout_gift','send_shopping_gift','respond_takeout_proxy'])handlers.delete(name);
}
function watchActions(handlers,job){
  // Drop the actual handlers before characterCatalog derives its tools and prices.
  removeDeclinedSpending(handlers,job.message?.text);
  for(const [name,handler] of handlers||[]){
    if(!Object.hasOwn(activityNames,name))continue;
    handlers.set(name,async(args,signal,event)=>{
      if(!event)return handler(args,signal,event);
      const read=/^(get_|read_|inspect_|search_|browse_)/.test(name)||name==='manage_shared_music'&&args.action==='list'||
        name==='use_x_forum'&&['browse','thread','view_profile','inbox'].includes(args.action);
      try{
        const result=await handler(args,signal,event);
        const status=result?.status;
        if(name==='invite_star_trail'&&status==='ready')return result;
        if(status==='pending_delivery'&&job.musicClaimed===name){logAction(job,name,'pending');return result;}
        if(name==='song_like'&&status==='declined'){logAction(job,name,'declined');return result;}
        logAction(job,name,status==='saved'?'saved':status==='unavailable'||status==='empty'?'empty':status==='already_recorded'?'duplicate':
          read&&result?'read':status!=='ok'?'unknown':name==='manage_shared_music'||name==='use_x_forum'?'done':'saved');
        return result;
      }catch(error){
        logAction(job,name,error?.message==='tool_cancelled'?'declined':error?.message==='already_recorded'?'duplicate':
          /permission|denied|not_registered|invalid_tool/.test(error?.message)?'blocked':read?'failed':'unknown');
        throw error;
      }
    });
  }
}
function activityReceipt(job,result){
  const note=['receipt','selected','offered','filtered'].includes(result?.noteTool)?result.noteTool:undefined;
  const actions=(job.actions||[]).slice(0,32);
  const offered=[...new Set((Array.isArray(result?.offeredActions)?result.offeredActions:[]).filter(k=>typeof k==='string'&&Object.hasOwn(activityNames,k)))];
  return {time:Date.now(),calls:Number.isSafeInteger(result?.calls)&&result.calls>=0?result.calls:undefined,
    note,offered,actions,blocked:Boolean(result?.blockedTool),requestedNote:job.noteRequested===true};
}
function activitySummary(roles,offline){
  const t=budgetText,names=new Map(roles.map(r=>[r.id,r.name])),rows=[],seen=new Set();
  const label=k=>Object.hasOwn(activityNames,k)?t(...activityNames[k]):'';
  const status=k=>Object.hasOwn(outcomeNames,k)?t(...outcomeNames[k]):t(...outcomeNames.unknown);
  const title=(role,time)=>esc(names.get(role)||t('原角色','Former character'))+' · '+esc(new Date(time).toLocaleTimeString(systemLocale(),{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));
  let saved;
  try{saved=legacyStore.readState().messages;}catch{return '<p>'+t('操作记录暂不可用','Activity unavailable')+'</p>';}
  // The action receipt belongs to the first bubble. Its attachment may be on a later one.
  const media=new Map(),shownCalls=new Set(),today=localDay();
  const attempt=m=>JSON.stringify([m.role,m.turnId,m.attemptId]);
  for(const m of saved||[]){
    if(m?.kind==='voiceCall'&&m.author==='char'&&m.callEventId)
      shownCalls.add(JSON.stringify([m.role,m.callEventId]));
    if(!m?.turnId||!m.attemptId||!m.charMedia)continue;
    const entry=autoMediaEntry(m,today);
    if(entry)media.set(attempt(m),entry);
  }
  for(const m of saved||[]){
    if(!m)continue;
    const r=m.agentActivity,key=attempt(m);
    if(!r||m.revoked||m.author!=='char'||!m.turnId||!m.attemptId||seen.has(key)||!names.has(m.role)||
      !Number.isSafeInteger(r.time)||localDay(new Date(r.time))!==localDay()||!Array.isArray(r.actions)||!Array.isArray(r.offered))continue;
    seen.add(key);
    const list=r.actions.filter(a=>a&&typeof a.tool==='string'&&Object.hasOwn(activityNames,a.tool)).slice(0,32);
    const entries=list.map(a=>{
      // A saved reply proves selection only. A matching incoming call record confirms display.
      const outcome=a.tool==='start_voice_call'&&['selected','done'].includes(a.outcome)
        ?(shownCalls.has(JSON.stringify([m.role,m.attemptId]))?'shown':'selected'):a.outcome;
      return label(a.tool)+' · '+status(outcome);
    });
    const attachment=media.get(key);
    if(attachment){
      const tool=attachment.kind==='voice'?'select_voice_reply':'select_image_reply';
      entries.push(label(tool)+' · '+status(attachment.status==='done'?'saved':attachment.status));
    }
    if(r.note&&!list.some(a=>a.tool==='create_signed_note'))entries.push(label('create_signed_note')+' · '+
      status(r.note==='offered'?'skip':r.note==='filtered'?'filtered':'unknown'));
    const menu=r.offered.filter(k=>typeof k==='string'&&Object.hasOwn(activityNames,k)).map(label);
    const noteSource=r.note&&list.some(a=>a.tool==='create_signed_note')?
      (r.requestedNote?t('明确要求记录','Requested note'):t('角色自主记录','Character-initiated note')):'';
    if(!entries.length&&!menu.length&&!r.blocked)continue;
    rows.push({time:r.time,html:'<details><summary>'+title(m.role,r.time)+' · '+t('私聊','Chat')+' · '+
      (entries.join(' / ')||status(r.blocked?'blocked':'skip'))+'</summary><small>'+
      [noteSource,Number.isSafeInteger(r.calls)?t('文字模型调用 ','Language calls ')+r.calls:'',
        menu.length?t('已提供工具 · ','Offered · ')+menu.join(' / '):''].filter(Boolean).join(' · ')+'</small></details>'});
  }
  if(typeof chatResults!=='undefined')for(const [role,result] of chatResults){
    const r=result?.unsavedActivity;
    if(!names.has(role)||!r||localDay(new Date(r.time))!==localDay())continue;
    const detail=r.actions.map(a=>label(a.tool)+' · '+status(a.outcome));
    rows.push({time:r.time,html:'<p>'+title(role,r.time)+' · '+t('本页最近一次未完成的回复','Latest incomplete reply on this page')+
      ' · '+(detail.join(' / ')||status(r.blocked?'blocked':'unknown'))+'</p>'});
  }
  for(const r of offline||[]){
    if(!r||!names.has(r.role)||!Number.isSafeInteger(r.time)||!label(r.task))continue;
    rows.push({time:r.time,html:'<p>'+title(r.role,r.time)+' · '+t('后台','Background')+' · '+label(r.task)+' · '+status(r.outcome)+'</p>'});
  }
  rows.sort((a,b)=>b.time-a.time);
  return '<details data-agent-activity><summary>'+t('今日角色操作记录','Character activity today')+' · '+rows.length+'</summary>'+
    '<small>'+t('私聊按保留的回复和工具回执统计，后台按任务记录统计。早期未记录的操作、未唤醒的时段不推算。','Based on retained chat replies, receipts and background task records. Missing history and inactive periods are not inferred.')+'</small>'+
    rows.map(r=>r.html).join('')+'</details>';
}

function autoMediaEntry(m,day){
  const item=m?.charMedia;
  if(!item?.id||m.author!=='char'||m.revoked||!['voice','image'].includes(item.kind))return;
  const time=item.selectedAt??m.createdAt;
  if(!Number.isFinite(time)||localDay(new Date(time))!==day)return;
  const attached=item.kind==='voice'?Boolean(m.generatedVoice?.base64):Boolean(m.photo);
  const status=item.status==='done'&&attached?'done':
    ['failed','cancelled','pending'].includes(item.status)?item.status:'unknown';
  return {role:m.role,time,kind:item.kind,status,generated:item.generated===true||status==='done'};
}
function collectAutoMedia(messages,day=localDay()){
  const entries=new Map();
  for(const m of messages||[]){
    const entry=autoMediaEntry(m,day);
    if(entry)entries.set(JSON.stringify([m.role,m.charMedia.id]),entry);
  }
  return [...entries.values()].sort((a,b)=>b.time-a.time);
}
function autoMediaSummary(roles){
  const t=budgetText,allowed=new Map(roles.map(r=>[r.id,r.name]));
  let rows;
  try{rows=collectAutoMedia(legacyStore.readState().messages).filter(r=>allowed.has(r.role));}
  catch{return '<p>'+t('媒体记录暂不可用','Media history unavailable')+'</p>';}
  const labels={voice:t('主动语音','Auto voice'),image:t('主动配图','Auto image')};
  const statuses={done:t('已保存到聊天','Saved in chat'),pending:t('结果待核对','Unconfirmed'),unknown:t('附件待核对','Check attachment'),
    cancelled:t('已取消','Cancelled'),failed:t('失败','Failed')};
  return '<details><summary>'+t('今日私聊自动媒体','Auto media in chat today')+' · '+rows.length+'</summary>'+
    '<small>'+t('按保留的聊天记录统计，不计入后台调用次数。','Based on retained chat history. Separate from background calls.')+'</small>'+
    Object.keys(labels).map(k=>{
      const group=rows.filter(r=>r.kind===k);
      return '<p data-auto-media="'+k+'">'+labels[k]+' · '+t('选择 ','Selected ')+group.length+' · '+t('生成 ','Generated ')+group.filter(r=>r.generated).length+
        ' · '+t('保存 ','Saved ')+group.filter(r=>r.status==='done').length+'</p>';
    }).join('')+rows.map(r=>'<p>'+esc(new Date(r.time).toLocaleTimeString(systemLocale(),{hour:'2-digit',minute:'2-digit'}))+' · '+esc(allowed.get(r.role))+
        ' · '+labels[r.kind]+' · '+(r.generated&&r.status==='failed'?t('生成后保存失败','Save failed after generation'):statuses[r.status])+'</p>').join('')+'</details>';
}
function offlineNoteSummary(rows,roles){
  if(!Array.isArray(rows))return '';
  const t=budgetText,names=new Map(roles.map(r=>[r.id,r.name]));
  return '<details data-offline-notes><summary>'+t('今日后台已写入备忘录','Notes saved offline today')+' · '+
    rows.reduce((n,row)=>n+row.saved,0)+'</summary>'+
    rows.map(r=>'<p>'+esc(names.get(r.role)||t('原角色','Former character'))+' · '+r.saved+' · '+
      t('最近一次唤醒 ','Last wake ')+esc(new Date(r.last).toLocaleTimeString(systemLocale(),{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}))+'</p>').join('')+
    '<small>'+t('只统计后台已保存的署名笔记。可在备忘录中查看。','Counts signed notes committed by an offline wake. Open Notes to read them.')+'</small></details>';
}

  return {logAction,declinesSpending,removeDeclinedSpending,watchActions,activityReceipt,
    activitySummary,autoMediaSummary,offlineNoteSummary};
}
