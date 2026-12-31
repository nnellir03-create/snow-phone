function createChatClicks({phoneDialogs,showTemporaryDialog,route,speechPlayer,view,role,localDay,
    chatHistoryApi,draftQuotes,updateQuotes,locateChatQuote,archivedQuoteMenu,loadEarlierChat,
    historyDiagnostic,extendLiveChat,dailyFeedback,writeDailyManually,openCharacterDiary,
    dailyUnknown,refreshCharacterDaily,memoryPreview,chatResults,stopChatJob,retryChat,
    openChatBubble,messageForBubble,playMessageVoice,coreModelAction,voiceAddressText,voiceModelAction,
    imageModelAction,acceptListeningCard,playMusicCard,notesEntries,openNoteEditor,
    answerToysInvitation,trailClick,setChatExtras,closeMenus,heldVoiceButtons,openChatExtra}){
function clickThread(e){
  if(e.target.closest('#thread [data-older]')){
    if(chatHistoryApi.archivedChat)void loadEarlierChat(chatHistoryApi.archivedChat);
    else extendLiveChat();
    return;
  }
  const quote=e.target.closest('.chat-screen .chat-quote');
  if(quote){
    if(quote.hasAttribute('data-quote-id')&&!window.getSelection()?.toString())void locateChatQuote(quote);
    return;
  }
  const removeQuote=e.target.closest('[data-quote-remove]');
  if(removeQuote){updateQuotes(draftQuotes(route.roleId).filter((_,i)=>i!==Number(removeQuote.dataset.quoteRemove)));return;}
  if(e.target.closest('[data-quote-clear]')){updateQuotes([]);return;}
  const archived=e.target.closest('#thread [data-archived-id][tabindex]');
  if(archived&&!e.target.closest('audio')&&!window.getSelection()?.toString()){archivedQuoteMenu(archived);return;}
  const signed=e.target.closest('[data-open-signed-note]');
  if(signed&&route.page==='chat'){
    const id=signed.dataset.openSignedNote;
    if(notesEntries().some(n=>n.id===id&&n.authorRole===route.roleId)){closeMenus();openNoteEditor(id,true);}
    return;
  }
  const schedule=e.target.closest('[data-write-schedule]');
  if(schedule&&route.page==='chat'){
    const char=role();
    schedule.disabled=true;
    schedule.textContent=voiceAddressText('正在生成…','Generating…');
    void writeDailyManually(char,'schedule',localDay()).then(result=>{
      if(schedule.isConnected)schedule.textContent=dailyFeedback(result.status);
    }).finally(()=>{schedule.disabled=false;});
    return;
  }
  const retry=e.target.closest('[data-retry-daily]');
  if(retry)return (async()=>{
    const key=retry.dataset.retryDaily;
    if(dailyUnknown.has(key)&&await phoneDialogs.confirm(voiceAddressText('上次请求可能已消耗额度。确认再次请求？','The last request may have consumed quota. Retry?'))){
      closeMenus();void refreshCharacterDaily(new Date(),key);
    }
  })();
  const diary=e.target.closest('[data-open-character-diary]');
  if(diary){closeMenus();openCharacterDiary(diary.dataset.openCharacterDiary);return;}
  if(e.target.closest('.chat-screen .chat-thread')){
    const extras=view.querySelector('#extras:not([hidden])');
    const status=view.querySelector('#extraStatus:not(:empty)');
    if(extras||status){
      if(extras)setChatExtras(extras,false);
      status?.replaceChildren();
      return;
    }
  }
  const play=e.target.closest('[data-play-voice]');
  if(play){
    const source=messageForBubble(play.closest('[data-bubble]'),play.dataset.playVoice);
    if(source&&(e.detail===0||!heldVoiceButtons.delete(play)))playMessageVoice(play,source);
    return;
  }
  const bubble=e.target.closest('[data-bubble],[data-staged]');
  if(e.target.closest('[data-character-voice] summary'))return;
  if(bubble&&!e.target.closest('button')){
    if(Date.now()>=speechPlayer.suppressBubbleUntil&&!window.getSelection()?.toString())openChatBubble(bubble);
    return;
  }
  return false;
}
function clickCard(e,b){
  if(b?.dataset.toysCard!==undefined){if(e.isTrusted)void answerToysInvitation(b);return;}
  if(b?.dataset.musicCardPlay!==undefined){if(e.isTrusted)void playMusicCard(b);return;}
  if(b?.dataset.listenCard!==undefined&&e.isTrusted){void acceptListeningCard(b);return;}
  if(b?.closest('[data-trail-ui]')&&e.isTrusted){void trailClick(b);return;}
  if(b?.dataset.mem){memoryPreview.click(b);return;}
  if(b?.dataset.voiceModel){void voiceModelAction(b);return;}
  if(b?.dataset.imageModel){void imageModelAction(b);return;}
  if(b?.dataset.coreModel){void coreModelAction(b);return;}
  return false;
}
function clickExtra(b,action){
  if(action==='extras'){
    const menu=document.querySelector('#extras');
    document.querySelector('#chatTransfer')?.remove();
    setChatExtras(menu,menu.hidden);
    return;
  }
  if(b.dataset.extra){openChatExtra(b.dataset.extra);return;}
  return false;
}
function clickJob(action){
  if(action==='cancelChat'){stopChatJob(route.roleId);return;}
  if(action==='retryChat'){
    void retryChat(route.roleId);
    return;
  }
  if(action==='chatUsage'){
    void (async()=>{
    const id=chatResults.get(route.roleId)?.requestId;
    if(!id)return;
    try{
      const detail=chatResults.get(route.roleId)?.detail;
      const dialog=document.createElement('dialog');
      dialog.className='message-dialog';
      const output=document.createElement('pre');
      output.style.whiteSpace='pre-wrap';
      dialog.insertAdjacentHTML('beforeend',historyDiagnostic(detail?.selection));
      output.textContent=JSON.stringify(detail,null,2);
      const close=document.createElement('button');close.textContent='关闭';close.onclick=()=>dialog.close();
      dialog.append(output,close);
      showTemporaryDialog(dialog);
    }catch(error){phoneDialogs.alert(error.message);}
    })();
    return;
  }
  return false;
}

  return {clickThread,clickCard,clickExtra,clickJob};
}
