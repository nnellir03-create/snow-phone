function createNavigation({phoneDialogs,apps,route,historyStack,roleEditor,view,role,openWallet,accountMode,amber,
    memoryPreview,toolBindingApi,restoreAppToolBinding,leaveAppToolRole,stopSpeech,
    budgetRequest,dismissIncoming,settingsHub,textPanel,imagePanel,modelPanels,loadModels,
    modelSettingsApi,flushCoreParameters,voiceAddressText,imageSettingsApi,togetherSpace,
    delivery,inspected,inspector,updatePeekVisit,player,musicApp,stopMusic,toysText,toysApi,
    toysActive,closeToys,forumActive,forumView,forumBack,worldbookApi,activeWorldbook,
    bookActive,bookReader,renderBookView,render,uuid}){
function go(target,id,source){
  if(target==='chat')dismissIncoming();
  const launching=apps.some(([label])=>label===target);
  const sourceRect=launching&&source?.getBoundingClientRect();
  if(target!==route.page) historyStack.push({page:route.page,roleId:route.roleId,back:route.back,appName:route.appName,editing:route.editing,memoryScreen:memoryPreview.leave()});
  if(id&&id!==route.roleId)leaveAppToolRole();
  if(id) route.roleId=id;
  if(role())memoryPreview.select(route.roleId);
  if(target==='profile') route.back='contacts';
  if(target==='profileFromChat'){route.back='chat';target='profile';return openPage(target);}
  if(target==='newRole'||target==='editRole'){
    if(route.page==='form'&&target==='editRole')return;
    route.editing=target==='editRole';
    roleEditor.roleStep=0;
    roleEditor.roleDraft=route.editing?{...role()}:{id:uuid(),permissions:{}};
    target='form';
  }
  if(target==='通讯') target='messages';
  if(apps.some(([label])=>label===target)){
    route.appName=target;
    if(amber&&target==='游戏大厅'&&route.page==='home')amber.reset();
    if(target==='外卖')delivery.view='list';
    if(target==='钱包')void openWallet();
    target='app';
  }
  openPage(target);
  if(launching){
    const box=view.getBoundingClientRect();
    if(sourceRect){
      view.style.setProperty('--app-origin-x',(sourceRect.left+sourceRect.width/2-box.left)+'px');
      view.style.setProperty('--app-origin-y',(sourceRect.top+sourceRect.height/2-box.top)+'px');
    }else{
      view.style.removeProperty('--app-origin-x');
      view.style.removeProperty('--app-origin-y');
    }
    view.classList.add('app-opening');
  }
}
function openPage(target){
  if(accountMode)settingsHub.enter(target);
  if(target==='ownerBudget')void budgetRequest();
  if(role())memoryPreview.select(route.roleId);
  if(toolBindingApi.appToolBinding&&toolBindingApi.appToolBinding.roleRef!==route.roleId)leaveAppToolRole();
  leaveImagePreview();
  if(target==='imageModel'||target==='voiceModel'||target==='textModel'){
    const panel=modelPanels.find(item=>item.page===target);
    panel.editor=null;panel.error='';void loadModels(panel);
  }
  if(target!=='app'||route.appName!=='X 论坛')Object.assign(forumView,{screen:'feed',id:'',history:[],draft:'',replyTo:'',replyMedia:null,stickersOpen:false});
  if(inspector.peekSession){updatePeekVisit();inspector.peekSession=null;inspected.section='pick';}
  if(player.musicAudio){
    if(!(target==='app'&&route.appName==='听歌'))player.musicMinimized=true;
  }else if(!player.musicMinimized)stopMusic();
  togetherSpace.openCouplePanel='';stopSpeech();route.page=target;render();
  if(target==='chat'||target==='profile')void restoreAppToolBinding(route.roleId,true);
  view.scrollTop=0;
}
function leaveImagePreview(){imageSettingsApi.imagePreview?.abort(new DOMException('page_detached','AbortError'));}
async function navigateBack(){
  if(route.page==='general'&&modelSettingsApi.parameterDraft){
    if(modelSettingsApi.parameterLeaving)return;
    modelSettingsApi.parameterLeaving=true;
    try{
      if(!await flushCoreParameters()){
        if(!await phoneDialogs.confirm(voiceAddressText('模型参数未保存。放弃本次修改并返回？','Changes were not saved. Discard them and go back?')))return;
        modelSettingsApi.parameterDraft=null;
        textPanel.data=undefined;
      }
      if(route.page!=='general')return;
    }finally{modelSettingsApi.parameterLeaving=false;}
  }
  if(amber&&amber.back())return;
  const panel=modelPanels.find(item=>item.page===route.page);
  if(panel&&panel.editor!==null){
    if(panel===imagePanel)leaveImagePreview();
    panel.editor=null;panel.error='';render();view.scrollTop=0;return;
  }
  if(forumActive()&&forumBack())return;
  if(activeWorldbook()&&worldbookApi.worldbookId){worldbookApi.worldbookId='';render();return;}
  if(bookActive()&&bookReader.bookCurrent){bookReader.bookCurrent=null;renderBookView();return;}
  if(toysActive()){
    if(toysApi.toys.chat&&!await phoneDialogs.confirm(toysText('结束本次聊天并断开设备？','End this chat and disconnect the device?')))return;
    closeToys();
  }
  if(route.page==='app'&&route.appName==='听歌'&&musicApp.back())return;
  if(['contacts','settings'].includes(route.page)){historyStack.length=0;openPage('home');return;}
  const last=historyStack.pop();
  if(last){
    // Returning to a role-neutral screen must not release the current character's grants.
    if(['home','contacts','messages'].includes(last.page))last.roleId=route.roleId;
    ({page:route.page,roleId:route.roleId,back:route.back,appName:route.appName,editing:route.editing}=last);
    memoryPreview.select(route.roleId);
    memoryPreview.restore(last);
    openPage(route.page);
    if(route.page==='memory')view.scrollTop=memoryPreview.scroll();
  }
  else if(route.page!=='home')openPage('home');
}
function returnToMusicChat(){
  const last=historyStack.at(-1);
  if(last?.page!=='chat'||last.roleId!==player.musicInviteRole)return false;
  historyStack.pop();
  player.musicMinimized=true;
  ({page:route.page,roleId:route.roleId,back:route.back,appName:route.appName,editing:route.editing}=last);
  openPage(route.page);
  return true;
}

  return {go,openPage,navigateBack,returnToMusicChat};
}
