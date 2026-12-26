/* global createPhoneDock */
function createRender({state,colors,systemLocale,systemFontSize,syncLanguage,route,voiceSettingsApi,view,dock,
    esc,cachedPictures,button,heading,headingAction,tick,walletScreen,accountLedger,
    calendarScreen,eventScreen,accountMode,amber,desktopLayout,desktopUi,home,desktopBoard,
    roleList,characterForm,roleVoice,chatHistoryApi,emptyArchive,memoryPreview,profile,
    userProfile,identityCards,chatJobs,chatPlaybackApi,chat,uiIcon,composeMoment,feed,
    applySystemFont,fontFamilySettings,ownerBudgetPage,settingsHub,settings,applyTheme,
    appearance,personalPreference,stickerManagement,general,senseDashboard,senseSetting,
    mountSense,behavior,textPanel,voicePanel,imagePanel,modelPage,voiceAddressText,
    recordingApi,cancelSttRecording,togetherSpace,showCouplePanel,coupleScreen,delivery,
    deliveryScreen,filterDelivery,inspected,phoneActive,inspectPhoneScreen,renderMusicFloat,
    musicApp,player,syncMusicCards,cancelMusicCard,shopActive,shopData,shopScreen,notesScreen,
    toysApi,toysActive,toysScreen,forumActive,forumScreen,worldbookScreen,bookActive,
    bookReader,bookScreen,mountBookReader,trailScreen,syncTrail,applyAccent,applyTransparency,
    updateRangeProgress,fitChatViewport,memoryStyles,go,chatBackdrop}){
function appScreen(){
  if(forumActive()){
    return forumScreen();
  }
  if(route.appName==='玩具')return toysScreen();
  if(route.appName==='世界书')return worldbookScreen();
  if(route.appName==='阅读')return bookScreen();
  if(route.appName==='听歌')return musicApp.screen();
  if(route.appName==='游戏大厅'&&amber)return amber.screenHTML();
  if(route.appName==='游戏大厅'&&globalThis.SnowPhoneModelClient?.ownerBudget)return trailScreen();
  if(route.appName==='外卖')return deliveryScreen();
  if(route.appName==='购物')return shopScreen();
  if(route.appName==='钱包')return walletScreen(accountLedger.walletView);
  if(route.appName==='备忘录')return notesScreen();
  if(route.appName==='日历')return calendarScreen();
  if(route.appName==='情侣空间')return coupleScreen();
  if(route.appName==='查手机')return inspectPhoneScreen();
  return heading(esc(route.appName==='游戏大厅'?'游戏':route.appName))+'<div class="glass">应用入口已预留，当前为桌面布局演示。</div>';
}
const {communication,renderDock}=createPhoneDock(dock,go,button,uiIcon);
function render(){
  if(chatPlaybackApi.chatPlayback&&(route.page!=='chat'||route.roleId!==chatPlaybackApi.chatPlayback.id||chatJobs.has(route.roleId)&&chatJobs.get(route.roleId)!==chatPlaybackApi.chatPlayback.job))
    chatPlaybackApi.chatPlayback.controller.abort();
  if(!memoryStyles.href&&['messages','contacts','chat','profile','settings','memory','textModel'].includes(route.page)){
    memoryStyles.href=memoryStyles.dataset.href;
  }
  if(chatHistoryApi.archivedChat&&!chatHistoryApi.archivedChat.current())chatHistoryApi.archivedChat.close();
  if(route.page!=='chat'||chatHistoryApi.liveChatWindow?.id!==route.roleId)chatHistoryApi.liveChatWindow=undefined;
  if(view.querySelector('.snow-music'))musicApp.beforeRender();
  if(recordingApi.sttRecording)cancelSttRecording(view.querySelector('#chatForm'),new DOMException('page_detached','AbortError'));
  const coupleScroll=togetherSpace.openCouplePanel?(view.querySelector('.couple-modal[open]')?.scrollTop||0):0;
  const previousDelivery=view.querySelector('.takeout-body');
  const deliveryScroll=previousDelivery?.dataset.deliveryPage===delivery.view?previousDelivery.scrollTop:0;
  const desktop=route.page==='home'?desktopLayout(state):null;
  const screens={
    ...(accountMode?{sense:senseDashboard,senseSettings:senseSetting,data:settingsHub.data,plugins:settingsHub.plugins,notifications:settingsHub.notifications,keys:settingsHub.keys,tokenBill:settingsHub.bill}:{}),
    ...(globalThis.SnowPhoneModelClient?.accountTools?{starTrail:trailScreen}:{}),
    home:()=>home(desktop), messages:()=>heading('消息')+roleList('chat'), stickerManagement,
    chatBackground:()=>personalPreference('background'),language:()=>personalPreference('language'),accent:()=>appearance('accent'), font:()=>appearance('font'), fontFamily:fontFamilySettings, general, replies:()=>behavior('replies'), behavior:()=>behavior('behavior'), textModel:()=>modelPage(textPanel), voiceModel:()=>modelPage(voicePanel), imageModel:()=>modelPage(imagePanel), ownerBudget:ownerBudgetPage,
    contacts:()=>headingAction('通讯录','<button class="soft icon-key heading-end" data-menu="contactMenu" aria-label="添加角色" aria-controls="contactMenu" aria-expanded="false">＋</button>')+
      '<div id="contactMenu" class="glass overflow-menu" hidden>'+button('创建自定义角色','newRole')+'<button class="soft" data-action="importRole">导入角色</button><input type="file" id="import" accept=".json,application/json" hidden></div>'+roleList('profile'),
    memory:memoryPreview.pageHTML, form:characterForm, profile, roleVoice, chat, desktopBoard, calendarEvent:eventScreen, feed, charFeed:feed, composeMoment, me:userProfile, identityCards, settings, app:appScreen
  };
  if(voiceSettingsApi.audioUrl){URL.revokeObjectURL(voiceSettingsApi.audioUrl);voiceSettingsApi.audioUrl='';}
  const phone=document.querySelector('.phone');
  document.documentElement.lang=systemLocale();
  applySystemFont();
  applyTheme();
  document.title='Snow Phone';
  document.body.dataset.snowPhoneMotion=state.settings.interfaceMotion===false?'off':'on';
  applyAccent(state.settings.accent||colors[0][1]);
  phone.style.setProperty('--font-size',systemFontSize()+'px');
  applyTransparency(state.settings.transparency??28);
  fitChatViewport();
  phone.classList.toggle('sp-detail',accountMode&&['data','plugins','keys','notifications','tokenBill'].includes(route.page));
  phone.classList.toggle('settings-device',['settings','accent','font','fontFamily','chatBackground','stickerManagement','language','general','replies','behavior','textModel','voiceModel','imageModel','ownerBudget'].includes(route.page));
  phone.classList.toggle('home-device',route.page==='home');
  phone.classList.toggle('sense-device',route.page==='sense'||route.page==='senseSettings');
  phone.classList.toggle('chat-device',route.page==='chat');
  const {picture,background}=route.page==='chat'?chatBackdrop():{};
  phone.classList.toggle('chat-wallpaper',Boolean(background));
  phone.classList.toggle('chat-photo',Boolean(picture));
  if(background)phone.style.setProperty('--chat-wallpaper',background);
  else phone.style.removeProperty('--chat-wallpaper');
  const currentCall=document.querySelector('.voice-call');
  if(currentCall)currentCall.style.background=chatBackdrop().background;
  phone.classList.toggle('comm-phone',[...communication,'chat','profile','charFeed','form','roleVoice','composeMoment','identityCards'].includes(route.page));
  phone.classList.toggle('moments-device',route.page==='feed'||route.page==='charFeed');
  phone.classList.toggle('delivery-phone',route.page==='app'&&route.appName==='外卖');
  phone.classList.toggle('shop-device',shopActive());
  phone.classList.toggle('inspect-phone',phoneActive());
  phone.classList.toggle('music-device',route.page==='app'&&route.appName==='听歌');
  phone.classList.toggle('inspect-chat-device',phoneActive()&&inspected.section==='chat'&&inspected.thread!=null);
  view.className=route.page==='home'?'desktop-view':route.page==='chat'?'screen chat-screen':'screen';
  if(phoneActive()&&inspected.section==='pick')view.classList.add('peek-launch-screen');
  if(route.page==='app'&&route.appName==='备忘录')view.classList.add('notes-screen');
  if(route.page==='app'&&route.appName==='情侣空间')view.classList.add('together-screen');

  view.classList.toggle('toys-chat-screen',toysActive()&&toysApi.toys.chat);
  view.classList.toggle('forum-screen',forumActive());
  view.classList.toggle('book-reading',bookActive()&&Boolean(bookReader.bookCurrent));
  if(amber&&route.page==='app'&&route.appName==='游戏大厅')view.classList.add('amber-screen');
  view.innerHTML=cachedPictures(screens[route.page]());
  if(amber)amber.mount();
  if(accountMode)mountSense();
  memoryPreview.mountNetwork();
  mountBookReader();
  const toysThread=view.querySelector('.toys-thread');
  if(toysThread)toysThread.scrollTop=toysThread.scrollHeight;
  for(const slider of view.querySelectorAll('input[type=range]'))updateRangeProgress(slider);
  view.classList.toggle('desktop-app-page',route.page==='home'&&desktopUi.desktopPage>0);
  if(route.page==='home'&&desktopUi.desktopSlide)view.classList.add('desktop-slide-'+desktopUi.desktopSlide);
  const pagination=document.querySelector('#desktopPagination');
  pagination.hidden=route.page!=='home';
  pagination.innerHTML=route.page==='home'?Array.from({length:desktop.count},(_,index)=>{
    const label=systemLocale()==='en'?'Page '+(index+1):'第 '+(index+1)+' 页';
    return '<button type="button" data-desktop-page="'+index+'" aria-label="'+label+'"'+(index===desktopUi.desktopPage?' aria-current="page"':'')+'></button>';
  }).join(''):'';
  if(route.page==='home')desktopUi.desktopSlide='';
  if(route.page==='app'&&route.appName==='外卖'){
    if(delivery.view==='list')filterDelivery(delivery.query);
    view.querySelector('.takeout-body').scrollTop=deliveryScroll;
  }
  const selectAll=view.querySelector('[data-shop-select-all]');
  if(selectAll)selectAll.indeterminate=!selectAll.checked&&shopData().cart.some(item=>item.selected);
  // Replies rebuild the chat DOM. Follow the original message, never a stale array index.
  if(player.pendingMusicCard){
    const request=player.pendingMusicCard;
    const next=request.valid()&&view.querySelector('[data-music-card-play="'+state.messages.indexOf(request.row)+'"]');
    if(!next)cancelMusicCard();
    else{
      request.button=next;
      next.disabled=true;
      request.message(voiceAddressText('正在加载…','Loading…'));
    }
  }
  if(route.page==='chat')syncMusicCards(true);
  if(route.page==='app'&&route.appName==='听歌')musicApp.draw();
  if(view.querySelector('[data-trail-live]'))void syncTrail();
  renderMusicFloat();
  const inspectedScroll=view.querySelector('#inspectChatScroll');
  if(inspectedScroll)inspectedScroll.scrollTop=inspectedScroll.scrollHeight;
  if(route.page==='app'&&route.appName==='情侣空间'&&togetherSpace.openCouplePanel)showCouplePanel(coupleScroll);
  renderDock(route.page);
  tick();
  syncLanguage();
  const thread=document.querySelector('#thread');
  if(thread&&!emptyArchive(thread))thread.scrollTop=thread.scrollHeight;
}

  return {render};
}
