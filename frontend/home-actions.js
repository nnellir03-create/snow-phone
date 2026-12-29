function createHomeActions({reportSaveFailure,view,selectWalletTab,accountLedger,undoHabit,updateReversePeek,
    saveWeatherLocation,locateForWeather,refreshSense,manageSense,decideDeliveryOrder,
    deliveryAction,openPeekPicker,inspectPhoneAction,shopAction,toysAction,activeWorldbook,
    worldbookAction,bookActive,bookAction,render,navigateBack}){
function clickWidget(e,b){
  if(b.dataset.action==='undoHabit'){undoHabit();render();return;}
  if(b.dataset.action==='senseRetry'){refreshSense(true);return;}
  if(b.closest('[data-sense-panel]')&&b.dataset.action!=='back'){if(e.isTrusted)void manageSense(b);return;}
  if(b.dataset.action==='weatherLocate'){void locateForWeather(b);return;}
  if(b.dataset.action==='weatherClear'){void saveWeatherLocation();return;}
  if(b.dataset.action==='weatherRevoke'){void saveWeatherLocation(undefined,'/device');return;}
  return false;
}
function clickShortcut(b,action){
  if(b.dataset.walletCategory){selectWalletTab(view,accountLedger.walletView,b);return;}
  if(action==='clearReversePeek'){updateReversePeek({mode:'',app:''});return;}
  return false;
}
function clickApp(b){
  if(b.dataset.phone){inspectPhoneAction(b);return;}
  if(b.dataset.deliveryDecision){decideDeliveryOrder(b.dataset.orderId,b.dataset.deliveryDecision);return;}
  if(b.dataset.delivery){deliveryAction(b);return;}
  if(b.dataset.shop){shopAction(b);return;}

  return false;
}
function clickBackOrOpen(b,action){
  if(action==='back'){navigateBack();return;}
  if(b.dataset.toys){toysAction(b.dataset.toys);return;}
  if(b.dataset.worldbook&&activeWorldbook()){worldbookAction(b);return;}
  if(b.dataset.book&&bookActive()){void bookAction(b).catch(reportSaveFailure);return;}
  if(action==='peekPicker'){openPeekPicker();return;}
  return false;
}

  return {clickWidget,clickShortcut,clickApp,clickBackOrOpen};
}
