function createNavigation({apps,route,historyStack,beginRole,view,role,openWallet,accountMode,amber,
    memoryPreview,toolBindingApi,restoreAppToolBinding,leaveAppToolRole,stopSpeech,
    budgetRequest,dismissIncoming,settingsHub,enterModelPage,leaveImagePreview,hasParameterDraft,
    leaveParameters,backModelPanel,closeCouplePanel,openDelivery,leaveInspection,switchMusicPage,
    musicApp,minimizeMusic,isMusicPartner,backToys,toysActive,resetForum,forumActive,forumBack,backWorldbook,
    backBook,render}){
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
    beginRole(route.editing);
    target='form';
  }
  if(target==='通讯') target='messages';
  if(apps.some(([label])=>label===target)){
    route.appName=target;
    if(amber&&target==='游戏大厅'&&route.page==='home')amber.reset();
    if(target==='外卖')openDelivery();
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
  enterModelPage(target);
  if(target!=='app'||route.appName!=='X 论坛')resetForum();
  leaveInspection();
  switchMusicPage(target==='app'&&route.appName==='听歌');
  closeCouplePanel();
  stopSpeech();route.page=target;render();
  if(target==='chat'||target==='profile')void restoreAppToolBinding(route.roleId,true);
  view.scrollTop=0;
}
async function navigateBack(){
  if(hasParameterDraft()&&!await leaveParameters())return;
  if(amber&&amber.back())return;
  if(backModelPanel(leaveImagePreview))return;
  if(forumActive()&&forumBack())return;
  if(backWorldbook()||backBook())return;
  if(toysActive()&&!await backToys())return;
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
  if(last?.page!=='chat'||!isMusicPartner(last.roleId))return false;
  historyStack.pop();
  minimizeMusic();
  ({page:route.page,roleId:route.roleId,back:route.back,appName:route.appName,editing:route.editing}=last);
  openPage(route.page);
  return true;
}

  return {go,openPage,navigateBack,returnToMusicChat};
}
