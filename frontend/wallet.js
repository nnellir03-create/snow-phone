function createWalletHelpers(localDay,systemLocale,getWallet,{heading,esc,systemText,uiIcon}) {
  const walletOpening=1100000,walletSalary=600000;
  const walletMonth=date=>date.getFullYear()*12+date.getMonth();
  const salaryThrough=date=>walletMonth(date)-(date.getDate()<5?1:0);
  function settleWalletRecord(wallet,now){
    wallet??={nextSalaryMonth:walletMonth(now)+(now.getDate()>5?1:0),
      ledger:[{id:'opening',kind:'opening',cents:walletOpening,createdAt:now.getTime()}]};
    const due=salaryThrough(now);
    const paid=new Set(wallet.ledger.map(entry=>entry.id));
    while(wallet.nextSalaryMonth<=due){
      const month=wallet.nextSalaryMonth++;
      const date=new Date(Math.floor(month/12),month%12,5);
      const id='salary:'+localDay(date);
      if(!paid.has(id))wallet.ledger.push({id,kind:'salary',cents:walletSalary,createdAt:date.getTime()});
    }
    return wallet;
  }
  function projectedWallet(wallet=getWallet(),now=new Date()){
    if(wallet?.nextSalaryMonth>salaryThrough(now))return wallet;
    // Settlement only advances the cursor and appends entries. Leave saved rows untouched.
    return settleWalletRecord(wallet&&{...wallet,ledger:wallet.ledger.slice()},now);
  }
  function walletBalance(wallet=projectedWallet()){
    return wallet?wallet.ledger.reduce((total,entry)=>total+entry.cents,0):walletOpening;
  }
  let moneyFormat,moneyLocale;
  function walletMoney(cents){
    const locale=systemLocale();
    if(locale!==moneyLocale){
      moneyFormat=new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2});
      moneyLocale=locale;
    }
    return '¥'+moneyFormat.format(Math.abs(cents)/100);
  }
  function walletEntryTime(value){
    if(typeof value!=='number'&&(typeof value!=='string'||!value.trim()))return;
    const time=new Date(value).getTime();
    if(Number.isFinite(time))return time;
  }
  function walletTab(wallet){
    const latest=wallet?.ledger.at(-1);
    return latest?.kind==='transfer'&&latest.cents>0?'income':'expense';
  }
  function walletScreen(walletView){
    const wallet=projectedWallet(walletView.wallet);
    const total=walletMoney(walletBalance(wallet));
    const income=walletView.category==='income';
    return heading('钱包')+(walletView.warning?'<p class="error" role="status">'+esc(walletView.warning)+'</p>':'')+
      '<section class="wallet-summary"><span class="muted">总余额</span>'+
      '<strong class="wallet-balance">'+total+'</strong><div class="wallet-quick">'+
      '<button type="button" data-wallet-category="income" aria-pressed="'+income+'">收入</button>'+
      '<button type="button" data-wallet-category="expense" aria-pressed="'+!income+'">支出</button></div>'+
      '<div class="wallet-card"><span class="wallet-icon">'+uiIcon('walletCard')+'</span><span>User 卡</span><strong>'+total+'</strong></div></section>'+
      walletLedger(wallet,income);
  }
  function walletLedger(wallet,income){
    const dateFormat=new Intl.DateTimeFormat(systemLocale(),{dateStyle:'medium',timeStyle:'short'});
    const missingTime=systemLocale()==='en'?'Time not recorded':'时间未记录';
    const entries=wallet.ledger.filter(entry=>income?entry.cents>0:entry.cents<0)
      .map(entry=>({entry,time:walletEntryTime(entry.createdAt)}))
      .sort((a,b)=>a.time===b.time?0:a.time===undefined?1:b.time===undefined?-1:b.time-a.time);
    const icons={opening:'walletCard',salary:'walletCard',shopping:'shopCart',takeout:'storefront',transfer:'walletCard'};
    const titles={opening:'初始资金',salary:'工资入账',shopping:'购物',takeout:'外卖',transfer:'转账'};
    return '<section class="wallet-ledger" aria-label="'+(income?'收入':'支出')+'">'+
      (entries.map(({entry,time})=>{
        const amount=(income?'+':'−')+walletMoney(entry.cents);
        const date=time===undefined?missingTime:dateFormat.format(time);
        const kind=Object.hasOwn(titles,entry.kind)?entry.kind:income&&entry.id==='opening'?'opening':'';
        const category=systemText(titles[kind]||(income?'收入':'支出'));
        return '<div class="wallet-entry"><span class="wallet-icon">'+uiIcon(icons[kind]||'walletCard')+'</span><span><b'+(entry.title?' data-keep-language':'')+'>'+
          esc(entry.title||category)+'</b><small>'+esc((entry.title?category+' · ':'')+date)+'</small></span><strong>'+amount+'</strong></div>';
      }).join('')||'<p class="muted">'+(income?'暂无收入':'暂无支出')+'</p>')+'</section>';
  }
  function selectWalletTab(view,walletView,button){
    const income=button.dataset.walletCategory==='income';
    walletView.selected=true;
    if(walletView.category!==button.dataset.walletCategory){
      walletView.category=button.dataset.walletCategory;
      for(const tab of view.querySelectorAll('[data-wallet-category]'))tab.setAttribute('aria-pressed',String(tab===button));
      view.querySelector('.wallet-ledger').outerHTML=walletLedger(projectedWallet(walletView.wallet),income);
    }
    button.focus({preventScroll:true});
  }
  return {walletMonth,salaryThrough,walletTab,walletScreen,selectWalletTab,settleWalletRecord,walletBalance,walletMoney};
}
