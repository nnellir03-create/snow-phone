// Read-only page selection. The destination owns its data, requests and cleanup.
function createAppScreen({route,forumActive,forumScreen,toysScreen,worldbookScreen,bookScreen,musicApp,
    amber,trailScreen,deliveryScreen,shopScreen,walletScreen,accountLedger,notesScreen,
    calendarScreen,coupleScreen,inspectPhoneScreen,heading,esc}){
  return function appScreen(){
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
  };
}

function createSettingsPages({accountMode,wakePage,senseDashboard,senseSetting,settingsHub,stickerManagement,
    personalPreference,appearance,fontFamilySettings,general,behavior,modelPage,textPanel,
    voicePanel,imagePanel,ownerBudgetPage}){
  return {
    ...(accountMode?{
      wakeSettings:wakePage,wakeRole:wakePage,
      sense:senseDashboard,senseSettings:senseSetting,data:settingsHub.data,
      plugins:settingsHub.plugins,notifications:settingsHub.notifications,
      keys:settingsHub.keys,tokenBill:settingsHub.bill
    }:{}),
    stickerManagement,
    chatBackground:()=>personalPreference('background'),
    language:()=>personalPreference('language'),accent:()=>appearance('accent'), font:()=>appearance('font'),
    fontFamily:fontFamilySettings, general, replies:()=>behavior('replies'), behavior:()=>behavior('behavior'),
    textModel:()=>modelPage(textPanel), voiceModel:()=>modelPage(voicePanel),
    imageModel:()=>modelPage(imagePanel), ownerBudget:ownerBudgetPage,
  };
}

function createPageHTML({settingsPages,trailScreen,home,heading,roleList,headingAction,button,memoryPageHTML,
    characterForm,profile,roleVoice,chat,desktopBoard,eventScreen,feed,composeMoment,userProfile,
    identityCards,settings,appScreen}){
  const screens={
    ...settingsPages,
    ...(globalThis.SnowPhoneModelClient?.accountTools?{starTrail:trailScreen}:{}),
    messages:()=>heading('消息')+roleList('chat'),
    contacts:()=>headingAction('通讯录','<button class="soft icon-key heading-end" data-menu="contactMenu" aria-label="添加角色" aria-controls="contactMenu" aria-expanded="false">＋</button>')+
      '<div id="contactMenu" class="glass overflow-menu" hidden>'+button('创建自定义角色','newRole')+'<button class="soft" data-action="importRole">导入角色</button><input type="file" id="import" accept=".json,application/json" hidden></div>'+roleList('profile'),
    memory:memoryPageHTML, form:characterForm, profile, roleVoice, chat, desktopBoard,
    calendarEvent:eventScreen, feed, charFeed:feed, composeMoment, me:userProfile, identityCards,
    settings, app:appScreen
  };
  return (page,desktop)=>page==='home'?home(desktop):screens[page]();
}
