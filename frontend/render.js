function createRender({route,view,stopStalePlayback,memoryStyles,leaveStaleThread,musicApp,detachRecorder,
    readCoupleScroll,readDeliveryScroll,desktopSnapshot,releaseVoicePreview,prepareDevice,
    cachedPictures,pageHTML,amber,accountMode,mountWakePage,mountSense,mountMemory,mountBookReader,
    updateRangeProgress,mountPagination,mountDelivery,mountCartSelection,rebindMusicCards,
    syncTrail,renderMusicFloat,restoreCouplePanel,renderDock,tick,syncLanguage,emptyArchive,dream}){
function render(){
  stopStalePlayback();
  if(!memoryStyles.href&&['messages','contacts','chat','profile','settings','memory','textModel'].includes(route.page)){
    memoryStyles.href=memoryStyles.dataset.href;
  }
  leaveStaleThread();
  if(view.querySelector('.snow-music'))musicApp.beforeRender();
  detachRecorder();
  const coupleScroll=readCoupleScroll();
  const deliveryScroll=readDeliveryScroll();
  const desktop=route.page==='home'?desktopSnapshot():null;
  releaseVoicePreview();
  prepareDevice();
  view.innerHTML=cachedPictures(pageHTML(route.page,desktop));
  dream.mount();
  if(amber)amber.mount();
  if(accountMode){
    mountSense();
    mountWakePage();
  }
  mountMemory();
  mountBookReader();
  const toysThread=view.querySelector('.toys-thread');
  if(toysThread)toysThread.scrollTop=toysThread.scrollHeight;
  for(const slider of view.querySelectorAll('input[type=range]'))updateRangeProgress(slider);
  mountPagination(desktop);
  mountDelivery(deliveryScroll);
  mountCartSelection();
  rebindMusicCards();
  if(route.page==='app'&&route.appName==='听歌')musicApp.draw();
  if(view.querySelector('[data-trail-live]'))void syncTrail();
  renderMusicFloat();
  const inspectedScroll=view.querySelector('#inspectChatScroll');
  if(inspectedScroll)inspectedScroll.scrollTop=inspectedScroll.scrollHeight;
  restoreCouplePanel(coupleScroll);
  renderDock(route.page);
  tick();
  syncLanguage();
  const thread=document.querySelector('#thread');
  if(thread&&!emptyArchive(thread))thread.scrollTop=thread.scrollHeight;
}

  return {render};
}
