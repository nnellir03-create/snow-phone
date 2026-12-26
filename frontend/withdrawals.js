function createWithdrawals({legacyStore,state,pageWrites,route,view,chatQuoteDrafts,draftQuotes,updateQuotes,chatJobs,
    chatResults,modelRequestsApi,stopChatJob,rememberChatFailure,refreshChatThread,
    clearMessageAudio,imagesApi,sceneRowIds,render}){
function clearWithdrawnMedia(message){
  const preview=document.querySelector('dialog.chat-photo-preview[open]');
  if(preview&&preview.dataset.messageRole===message.role&&preview.dataset.messageId===message.id)preview.close();
  const dialog=document.querySelector('dialog.message-dialog[open][data-message-role]');
  if(dialog?.dataset.messageRole===message.role&&(dialog.dataset.messageId===message.id||
      message.author==='user'&&dialog.querySelector('[data-withdraw-item]')))dialog.close();
  for(const value of [message.photo,message.recording?.base64,message.generatedVoice?.base64,message.savedVoice?.audio?.base64])
    legacyStore.media?.discard(value);
  imagesApi.messageImageScenes.delete(message);
  sceneRowIds.delete(message);
  clearMessageAudio(message);
}
async function syncChatWithdrawals(checkRemote){
  const result=await legacyStore.chatWithdrawals?.(pageWrites.saveVersion,checkRemote,state.user?.identityVersion);
  if(!result)return;
  pageWrites.saveVersion=result.version;
  if(result.identity){
    state.user=result.identity;
    modelRequestsApi.avatarModelCache=undefined;
    if(route.page==='me'||route.page==='identityCards')render();
  }
  if(!result.withdrawals.length)return;
  const removed=new Map(result.withdrawals.map(m=>[m.id,m])),roles=new Set();
  state.messages=state.messages.map(m=>{
    const notice=removed.get(m.id);
    if(!notice||m.revoked||notice.role!==m.role||notice.author!==m.author)return m;
    const job=chatJobs.get(m.role);
    if(job?.message===m||job?.siblings?.includes(m))stopChatJob(m.role);
    if(chatResults.get(m.role)?.message===m){
      chatResults.delete(m.role);
      rememberChatFailure(m.role,null);
    }
    clearWithdrawnMedia(m);
    roles.add(m.role);
    return notice;
  });
  for(const id of roles)chatQuoteDrafts.set(id,draftQuotes(id));
  if(route.page!=='chat'||!roles.has(route.roleId))return;
  const thread=view.querySelector('#thread');
  if(!thread)return;
  refreshChatThread(thread);
  updateQuotes(draftQuotes(route.roleId));
}
legacyStore.onWithdrawal?.(()=>{
  void legacyStore.withSaveLock(()=>syncChatWithdrawals(true)).catch(()=>{});
});

  return {clearWithdrawnMedia,syncChatWithdrawals};
}
