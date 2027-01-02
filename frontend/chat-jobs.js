function createChatJobs({pic,state,systemLocale,systemText,route,view,esc,messages,eligibleChatContext,accountMode,
    messageQuotes,draftQuotes,updateQuotes,chatPresentation,chatPlaybackApi,
    replyToPrivateMessage,uiIcon,voiceAddressText,uuid}){
let pending=new Set();
const chatJobs=new Map(), chatResults=new Map();
const avatarAttempts=new WeakSet();
function avatarChangeEnabled(){return state.settings.behavior4===true&&state.settings.behavior6===true;}
function cancelAvatarChanges(){for(const job of chatJobs.values())job.avatarController?.abort();}
window.addEventListener('pagehide',cancelAvatarChanges);
const chatStaged=new Map();
function chatDeliveryStatus(read){
  const labels=read?['已读','Read']:['已发送','Sent'];
  return '<small class="chat-delivery-status">'+labels[systemLocale()==='en'?1:0]+'</small>';
}
function stagedBubble(id,{key,text,drafts,stickers=[],attachment}){
  const images=stickers.map(i=>'<img class="chat-sticker" alt="'+esc(state.settings.stickerNames?.[i]||systemText('表情包'))+
    '" src="'+pic(state.settings.stickers[i])+'">').join('');
  const photo=attachment?.photo;
  return '<div class="chat-status-item"><div class="bubble mine'+(photo?' chat-photo':'')+'" data-staged="'+key+'" tabindex="0" role="button" aria-haspopup="dialog">'+
    messageQuotes({role:id,quotes:drafts.map(d=>d.ref),quotePreviews:drafts.map(d=>d.preview)})+
    (photo?'<img class="photo" alt="'+voiceAddressText('待发图片','Queued photo')+'" src="'+pic(photo)+'">':
      '<span class="bubble-text" data-keep-language>'+esc(text)+'</span>')+
    '</div>'+(attachment?'<small class="chat-delivery-status">'+voiceAddressText('待发送','Queued')+'</small>':chatDeliveryStatus(false))+images+'</div>';
}
function chatStagedBubbles(id){
  return (chatStaged.get(id)||[]).map(item=>stagedBubble(id,item)).join('');
}
function stageChatText(input,attachment){
  if(input.form?.dataset.reading)return;
  const text=attachment?.photo?'[Image]':attachment?'📄 '+attachment.name:input.value.trim();
  if(!text)return;
  const drafts=draftQuotes(route.roleId);
  const item={key:uuid(),text,drafts,...attachment&&{attachment}};
  const staged=chatStaged.get(route.roleId);
  if(staged)staged.push(item);
  else chatStaged.set(route.roleId,[item]);
  if(drafts.length)updateQuotes([]);
  if(!attachment)input.value='';
  view.querySelector('.chat-staged').insertAdjacentHTML('beforeend',stagedBubble(route.roleId,item));
  const thread=view.querySelector('#thread');
  thread.scrollTop=thread.scrollHeight;
}
const chatReplyLanguages=new Map([['简体中文','zh-Hans'],['繁體中文','zh-Hant'],['English','en'],['日本語','ja'],['한국어','ko']]);
const appChangeHistory=new WeakMap();
async function changedChatApps(reference,handlers,readingPosition,signal){
  const values=new Map(),prior=appChangeHistory.get(reference);
  for(const [key,name] of [['calendar','get_upcoming_events'],['garden','get_garden_status'],['reading','leave_reading_bubble']]){
    if(!handlers.has(name))continue;
    try{
      if(key==='reading'){
        if(readingPosition)values.set(key,readingPosition);
      }else{
        // Isolated repositories require an actual tool operation.
        if(key==='calendar'&&globalThis.SnowPhoneModelClient?.isolatedCharacterLife)continue;
        if(key==='garden'&&globalThis.SnowPhoneModelClient?.isolatedSocial)continue;
        const result=await handlers.get(name)({},signal);
        values.set(key,JSON.stringify(result));
      }
    }catch(error){
      signal.throwIfAborted();
      if(error?.message==='tool_state_conflict'&&prior?.has(key))values.set(key,prior.get(key));
    }
  }
  const changes=[...values].filter(([key,value])=>prior?.has(key)&&prior.get(key)!==value).map(([key])=>key);
  return {changes,commit:()=>appChangeHistory.set(reference,values)};
}
function stopChatJob(id){chatJobs.get(id)?.controller.abort();}
const chatFailureKey=id=>'snow-phone:failed-reply:v1:'+JSON.stringify([document.querySelector('meta[name="snow-account"]')?.content||'local',id]);
function rememberChatFailure(id,result){
  try{
    if(!result?.error)return localStorage.removeItem(chatFailureKey(id));
    const {message,replaced,error}=result;
    if(!message.turnId||(replaced&&!replaced.attemptId))return;
    // Keep only the retry reference and display status, never the conversation or request payload.
    localStorage.setItem(chatFailureKey(id),JSON.stringify({
      turnId:message.turnId,attemptId:replaced?.attemptId,error:accountMode?(error==='已取消回复。'?error:voiceAddressText('回复失败，请重试。','Reply failed. Try again.')):error.slice(0,512)
    }));
  }catch{} // In-memory retry remains available when browser storage is unavailable.
}
function chatResult(id){
  const current=chatResults.get(id);
  if(chatJobs.has(id)||current&&!current.error)return current;
  let saved;
  if(!current){
    try{saved=JSON.parse(localStorage.getItem(chatFailureKey(id)));}catch{return;}
    if(!saved?.turnId||typeof saved.error!=='string')return;
  }
  const turnId=current?.message.turnId??saved?.turnId;
  const attemptId=current?.replaced?.attemptId??saved?.attemptId;
  const thread=messages(id);
  const message=thread.findLast(item=>item.author==='user'&&
    (turnId?item.turnId===turnId:item===current?.message));
  if(!message||!eligibleChatContext(message))return;
  const replaced=attemptId?thread.find(item=>item.author==='char'&&item.turnId===turnId&&
    item.attemptId===attemptId&&!item.revoked):current?.replaced;
  if(attemptId||current?.replaced){
    if(!replaced||!thread.includes(replaced))return;
  }else if(thread.findLast(item=>item.author==='user')!==message||
    thread.some(item=>item.author==='char'&&item.turnId===turnId))return;
  return {...(current||saved),message,replaced};
}
function retryChat(id){
  const result=chatResult(id);
  if(result?.error&&!pending.has(id))return replyToPrivateMessage(result.message,result.replaced,true);
}
function chatJobStatus(id){
  const job=chatJobs.get(id), result=chatResult(id);
  const waiting=job&&!job.delivered;
  if(waiting||chatPlaybackApi.chatPlayback?.id===id&&chatPlaybackApi.chatPlayback.replies.some(r=>chatPresentation.get(r)===null)){
    const label=voiceAddressText('正在输入…','Typing…');
    return '<div role="status" data-chat-typing'+(waiting?' data-chat-pending':'')+' aria-label="'+esc(label)+'">'+
      '<i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i>'+
      '<span data-chat-progress aria-live="off"></span></div>';
  }
  if(job?.media)return '<small role="status">'+(job.media==='voice'?'正在生成语音…':'正在生成配图…')+'</small>';
  if(!result)return '';
  const receipt=result.notice?'<small role="status" data-keep-language>'+esc(result.notice)+'</small> ':'';
  if(result.detail?.blockedTool==='with_text'&&!result.error)return receipt+'<small role="status">'+voiceAddressText('已保留文字回复，未执行工具操作。','Text reply kept. No tool action was performed.')+'</small>';
  if(result.mediaError)return receipt+'<small role="status">'+esc(result.mediaError)+'</small>';
  return receipt+'<small class="chat-reply-status" role="status">'+esc(result.error||'')+
    (result.error&&state.messages.includes(result.message)?
      '<button type="button" class="chat-retry" data-action="retryChat" aria-label="'+esc(systemText('重试'))+'" title="'+
      esc(systemText('重试'))+'">'+uiIcon('refresh')+'</button>':'')+'</small> '+
    (result.requestId&&result.error&&result.detail?'<button class="soft" data-action="chatUsage">请求详情</button>':'');
}

  return {pending,chatJobs,chatResults,avatarAttempts,avatarChangeEnabled,cancelAvatarChanges,
    chatStaged,chatDeliveryStatus,chatStagedBubbles,stageChatText,chatReplyLanguages,
    changedChatApps,stopChatJob,rememberChatFailure,chatResult,retryChat,chatJobStatus};
}
