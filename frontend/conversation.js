function createConversation({accountMode,view,legacyStore,state,extras,systemLocale,systemText,route,pending,esc,role,name,avatar,
    backIcon,menuKey,draftQuotesHTML,chatInsights,chatTimeline,chatThreadContent,uiIcon,
    sttMicIcon,isSelfShopOrder}){
const hearts=new Map(),natural=new Set(),expanded=new Set();
function heartContent(id){
  const h=hearts.get(id),en=systemLocale()==='en';
  const date=new Date(h.at);
  const time=date.toLocaleTimeString(en?'en-GB':'zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  return '<span>'+esc(h.first)+'</span><time datetime="'+date.toISOString()+'">'+
    (en?'Updated ':'更新于 ')+esc(time)+'</time>';
}
function heartEnabled(r){
  return accountMode&&r?.permissions?.[0]===true&&hearts.has(r.id)&&(state.settings.toggle0||natural.has(r.id));
}
function heartBubble(r){
  if(!heartEnabled(r))return '';
  const label=systemLocale()==='en'?'Inner voice':'心声';
  return '<details class="wake-heart" data-heart-role="'+esc(r.id)+'"'+(expanded.has(r.id)?' open':'')+'>'+
    '<summary aria-label="'+label+'"><span class="heart-dots" aria-hidden="true"><i></i><i></i><i></i></span>'+
    '<span class="wake-heart-card" data-keep-language aria-live="polite">'+heartContent(r.id)+'</span></summary></details>';
}
view?.addEventListener('toggle',event=>{
  const id=event.target.dataset?.heartRole;
  if(id)expanded[event.target.open?'add':'delete'](id);
},true);
function userSent(m,id,at){
  return m.role===id&&m.author==='user'&&m.kind!=='voiceCall'&&!m.imageSourceId&&m.createdAt>=at;
}
function retireHearts(){
  if(!hearts.size)return;
  let saved;
  for(const [id,heart] of hearts){
    if(!state.messages.some(m=>userSent(m,id,heart.at)))continue;
    saved??=legacyStore.readState().messages;
    if(saved.some(m=>userSent(m,id,heart.at)))retireHeart(id,heart.at);
  }
}
const retired=new Map();
function retireHeart(id,at){
  retired.set(id,Math.max(retired.get(id)??0,at));
  if(!hearts.has(id)||hearts.get(id).at>at)return;
  hearts.delete(id);
  expanded.delete(id);
  if(route.roleId===id)paintHeart();
}
function collapseHeart(id){
  expanded.delete(id);
  const bubble=view.querySelector('.wake-heart[open]');
  if(bubble&&bubble.dataset.heartRole===id)bubble.open=false;
}
view?.addEventListener('click',event=>{
  if(route.page==='chat'&&!event.target.closest('.wake-heart,.bubble,button,input,textarea,select,a,details,[role="button"],[contenteditable]'))collapseHeart(route.roleId);
},true);
function paintHeart(){
  const header=view.querySelector('.chat-header');
  if(!header)return;
  const bubble=header.querySelector('.wake-heart'),r=role();
  if(!heartEnabled(r)){bubble?.remove();return;}
  if(!bubble)header.insertAdjacentHTML('beforeend',heartBubble(r));
  else if(bubble.dataset.heartRole===r.id){
    const at=hearts.get(r.id)?.at;
    if(at!==undefined&&bubble.querySelector('time')?.dateTime!==new Date(at).toISOString())
      bubble.querySelector('.wake-heart-card').innerHTML=heartContent(r.id);
  }
}
function storeHeart(id,heart){
  if(!Number.isSafeInteger(heart?.at)||heart.at>8640000000000000||heart.at<=(hearts.get(id)?.at??0))return false;
  if(typeof heart.first!=='string'||!heart.first.trim()||
    heart.third!==undefined&&(typeof heart.third!=='string'||!heart.third.trim()))return false;
  // An optimistic message in the composer is not proof of a successful send.
  if(heart.at<=(retired.get(id)??0))return false;
  if(state.messages.some(m=>userSent(m,id,heart.at))&&legacyStore.readState().messages.some(m=>userSent(m,id,heart.at))){
    retireHeart(id,heart.at);
    return false;
  }
  hearts.set(id,heart);
  return true;
}
function acceptHeart(id,heart,autonomous){
  if(!storeHeart(id,heart))return;
  if(autonomous)natural.add(id);
  if(route.roleId===id)paintHeart();
}
function syncHearts(rows){
  if(!Array.isArray(rows))return;
  natural.clear();
  const active=new Set(rows.map(row=>row.role));
  for(const id of hearts.keys())if(!active.has(id)){hearts.delete(id);expanded.delete(id);}
  for(const row of rows){
    if(Number.isSafeInteger(row.retiredAt))retireHeart(row.role,row.retiredAt);
    if(row.natural)natural.add(row.role);
    storeHeart(row.role,row.heart);
  }
  paintHeart();
}
function heartSettings(id,data){
  if(!data.settings.enabled)natural.clear();
  else if(id)natural[data.grants.enabled?'add':'delete'](id);
}
function syncJump(thread){
  const jump=view.querySelector('#chatForm .chat-jump');
  if(jump&&thread)jump.hidden=thread.scrollHeight-thread.scrollTop-thread.clientHeight<=2;
}
view?.addEventListener('scroll',event=>{
  if(event.target.id==='thread')syncJump(event.target);
},true);
view?.addEventListener('click',event=>{
  if(!event.target.closest('.chat-jump'))return;
  const thread=view.querySelector('#thread');
  if(!thread)return;
  thread.scrollTop=thread.scrollHeight;
  syncJump(thread);
});
function chatExtras(){
  return '<div id="extras" class="glass extras" hidden>'+extras.map(([action,zh,en,icon])=>
    '<button type="button" class="extra-tile" data-extra="'+action+'" aria-label="'+esc(systemText(action))+'"><span class="extra-icon" data-icon="'+icon+'" aria-hidden="true">'+
    (icon.length>1?uiIcon(icon):icon)+'</span><span class="extra-label">'+(systemLocale()==='en'?en:zh)+'</span></button>').join('')+'</div>';
}
const visibleInChat=m=>!m.shopOrderId||!isSelfShopOrder(state.shopping?.orders?.find(order=>order.id===m.shopOrderId));
const messages=id=>state.messages.filter(m=>m.role===id&&visibleInChat(m));
function eligibleChatContext(item){
  return item.author!=='system'&&!item.revoked&&!(globalThis.SnowPhoneModelClient?.memoryEnabled&&legacyStore.isHistoryOnly?.(item.role??route.roleId,item.id));
}
function modelConversation(id){
  return [...messages(id),...(state.callHistory||[]).filter(call=>call.role===id).flatMap(call=>call.turns)].filter(eligibleChatContext)
    .sort((first,second)=>(first.createdAt||0)-(second.createdAt||0));
}
function chat(){
  const r=role();
  const generating=pending.has(route.roleId);
  const sendButton=generating
    ?'<button type="button" class="primary round-button chat-send" data-action="cancelChat" aria-label="'+(systemLocale()==='en'?'Stop generating':'停止生成')+'"><svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor"><rect x="4" y="4" width="12" height="12" rx="1.5"/></svg></button>'
    :'<button type="submit" class="primary round-button chat-send" aria-label="发送"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17V3m-6 6 6-6 6 6"/></svg></button>';
  return '<div class="chat-header"><button class="soft back-key" data-action="back" aria-label="返回">'+backIcon+'</button><button class="chat-identity" data-go="profileFromChat" aria-label="'+esc(name(r))+' 的资料">'+avatar(r)+'</button>'+
  '<button type="button" data-chat-spark="'+esc(r.id)+'" data-keep-language hidden></button>'+menuKey('chatInsights','角色动态')+chatInsights()+heartBubble(r)+'</div>'+
  '<div class="chat-thread"><div class="thread" id="thread">'+chatThreadContent(chatTimeline(route.roleId))+'</div></div>'+
  chatExtras()+'<section data-quote-drafts aria-live="polite">'+draftQuotesHTML(route.roleId)+'</section><form id="chatForm" class="row glass composer">'+
  '<button type="button" class="chat-jump" hidden aria-label="'+(systemLocale()==='en'?'Jump to latest message':'回到底部')+'">'+
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 5 7 7 7-7M5 12l7 7 7-7"/></svg></button>'+
  '<button type="button" class="soft round-button" data-action="extras" translate="no" aria-label="更多聊天功能" aria-controls="extras" aria-expanded="false">'+uiIcon('plus')+'</button>'+
  '<button type="button" class="soft stt-record" data-stt-record aria-label="按住录音" aria-pressed="false">'+sttMicIcon()+'</button>'+
  '<textarea name="message" rows="1" enterkeyhint="enter" aria-label="消息" autocomplete="off" placeholder="输入消息"></textarea>'+sendButton+
  '<section class="chat-dictation" hidden><div class="chat-dictation-head"><p data-voice-status role="status"></p>'+
  '<button type="button" class="soft" data-dismiss-dictation aria-label="关闭语音输入">×</button></div>'+
  '<textarea name="dictation" rows="2" aria-label="识别结果" hidden></textarea></section></form>'+
  '<div id="extraStatus" class="extra-status" role="status"></div>';
}

  return {acceptHeart,retireHearts,syncHearts,heartSettings,visibleInChat,messages,eligibleChatContext,modelConversation,chat};
}
