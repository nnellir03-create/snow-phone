function createConversation({legacyStore,state,extras,systemLocale,systemText,route,pending,esc,role,name,avatar,
    backIcon,menuKey,draftQuotesHTML,chatInsights,chatTimeline,chatThreadContent,uiIcon,
    sttMicIcon,isSelfShopOrder}){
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
  return '<div class="chat-header"><button class="soft back-key" data-action="back" aria-label="返回">'+backIcon+'</button><button class="chat-identity" data-go="profileFromChat" aria-label="'+esc(name(r))+' 的资料">'+avatar(r)+'</button>'+menuKey('chatInsights','角色动态')+chatInsights()+'</div>'+
  '<div class="chat-thread"><div class="thread" id="thread">'+chatThreadContent(chatTimeline(route.roleId))+'</div></div>'+
  chatExtras()+'<section data-quote-drafts aria-live="polite">'+draftQuotesHTML(route.roleId)+'</section><form id="chatForm" class="row glass composer"><button type="button" class="soft round-button" data-action="extras" translate="no" aria-label="更多聊天功能" aria-controls="extras" aria-expanded="false">'+uiIcon('plus')+'</button>'+
  '<button type="button" class="soft stt-record" data-stt-record aria-label="按住录音" aria-pressed="false">'+sttMicIcon()+'</button>'+
  '<textarea name="message" rows="1" enterkeyhint="enter" aria-label="消息" autocomplete="off" placeholder="输入消息"></textarea>'+sendButton+
  '<section class="chat-dictation" hidden><div class="chat-dictation-head"><p data-voice-status role="status"></p>'+
  '<button type="button" class="soft" data-dismiss-dictation aria-label="关闭语音输入">×</button></div>'+
  '<textarea name="dictation" rows="2" aria-label="识别结果" hidden></textarea></section></form>'+
  '<div id="extraStatus" class="extra-status" role="status"></div>';
}

  return {visibleInChat,messages,eligibleChatContext,modelConversation,chat};
}
