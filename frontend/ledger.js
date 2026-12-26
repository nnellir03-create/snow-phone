/* global createWalletHelpers */
function createLedger({phoneDialogs,legacyStore,initWallet,state,pageWrites,reportSaveFailure,systemLocale,
    systemText,route,view,esc,heading,save,localDay,walletRollback,uiIcon,voiceAddressText,
    render}){
const {walletMonth,salaryThrough,walletTab,walletScreen,selectWalletTab,settleWalletRecord,walletBalance,walletMoney}=createWalletHelpers(localDay,systemLocale,()=>state.wallet,{heading,esc,systemText,uiIcon});
// Catch up old balances on a wallet transaction. Only a new payday should write from the clock.
const openedAt=Date.now(),openingDate=new Date(openedAt),openingPayday=salaryThrough(openingDate);
initWallet(settleWalletRecord,openingDate);
let walletSalaryPending=false,walletSalaryRetry=0,walletView={category:'expense'};
function settleWallet(now){
  const {wallet}=state;
  state.wallet=settleWalletRecord({...wallet,ledger:wallet.ledger.slice()},now);
  return state.wallet;
}
function runWalletTask(task){
  const run=async()=>{
    if(pageWrites.pendingStateSave||pageWrites.outstandingSaves){
      phoneDialogs.alert(systemLocale()==='en'
        ?'Save the pending changes before using the wallet.'
        :'请先保存尚未落盘的更改，再使用钱包。');
      return;
    }
    try{legacyStore.requireVersion(pageWrites.saveVersion);}
    catch(error){reportSaveFailure(error);return;}
    return task();
  };
  try{
    return (navigator.locks?navigator.locks.request('snow-phone-wallet',run):Promise.resolve(run()))
      .catch(error=>{console.error('Wallet operation failed',error);phoneDialogs.alert(systemText('钱包暂时无法更新。'));});
  }catch(error){
    console.error('Wallet operation failed',error);phoneDialogs.alert(systemText('钱包暂时无法更新。'));
    return Promise.resolve();
  }
}
function syncWalletSalary(now){
  const due=salaryThrough(now);
  if(due<=openingPayday)return;
  if(pageWrites.lastSaveFailure==='corrupt'||pageWrites.pendingStateSave||walletSalaryPending||now.getTime()<walletSalaryRetry||
     state.wallet?.nextSalaryMonth>due)return;
  walletSalaryPending=true;
  runWalletTask(async()=>{
    if(state.wallet?.nextSalaryMonth>due)return;
    const rollback=walletRollback();
    settleWallet(now);
    if(!await save()){rollback();walletSalaryRetry=now.getTime()+60000;return;}
    if(route.page==='app'&&route.appName==='钱包')render();
  }).finally(()=>{walletSalaryPending=false;});
}
function walletDebit(orderId,kind,title,cents,createdAt){
  const wallet=settleWallet(new Date(createdAt));
  const id=kind+':'+orderId;
  if(!Number.isSafeInteger(cents)||cents<0||wallet.ledger.some(entry=>entry.id===id)||walletBalance(wallet)<cents)return false;
  wallet.ledger.push({id,kind,title,cents:-cents,createdAt});
  return true;
}
function walletPaymentInfo(){
  return '<p class="muted">'+systemText('User 卡')+' · <span data-wallet-balance>'+walletMoney(walletBalance())+
    '</span></p><p class="wallet-payment-status error" data-wallet-payment-status role="status"></p>';
}
function walletPaymentError(){
  const status=view.querySelector('[data-wallet-payment-status]');
  if(status)status.textContent=systemText('钱包余额不足，请检查订单金额。');
  const balance=view.querySelector('[data-wallet-balance]');
  if(balance)balance.textContent=walletMoney(walletBalance());
}
async function openWallet(){
  const current=walletView={category:walletTab(state.wallet)};
  if(!legacyStore.walletSnapshot)return;
  const expected=pageWrites.saveVersion;
  try{
    const wallet=await legacyStore.walletSnapshot();
    if(!wallet||expected!==pageWrites.saveVersion)return;
    // Another page may have saved a transfer. Never merge its balance into this page's edit state.
    current.wallet=wallet;
    if(!current.selected)current.category=walletTab(wallet);
  }catch{
    current.warning=voiceAddressText('无法核对最新余额，请刷新页面。','Refresh the page to verify the latest balance.');
  }
  if(current===walletView&&route.page==='app'&&route.appName==='钱包')render();
}

  return {walletMonth,walletScreen,selectWalletTab,settleWalletRecord,walletBalance,walletMoney,
    openedAt,openingDate,runWalletTask,syncWalletSalary,walletDebit,walletPaymentInfo,
    walletPaymentError,openWallet,get walletView(){return walletView;}};
}
