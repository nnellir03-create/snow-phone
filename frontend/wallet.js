function createWalletHelpers(localDay,systemLocale,getWallet) {
  const walletOpening=1100000,walletSalary=600000;
  const walletMonth=date=>date.getFullYear()*12+date.getMonth();
  function settleWalletRecord(wallet,now){
    wallet??={nextSalaryMonth:walletMonth(now)+(now.getDate()>5?1:0),
      ledger:[{id:'opening',kind:'opening',cents:walletOpening,createdAt:now.getTime()}]};
    const due=walletMonth(now)-(now.getDate()<5?1:0);
    const paid=new Set(wallet.ledger.map(entry=>entry.id));
    while(wallet.nextSalaryMonth<=due){
      const month=wallet.nextSalaryMonth++;
      const date=new Date(Math.floor(month/12),month%12,5);
      const id='salary:'+localDay(date);
      if(!paid.has(id))wallet.ledger.push({id,kind:'salary',cents:walletSalary,createdAt:date.getTime()});
    }
    return wallet;
  }
  function walletBalance(wallet=getWallet()){
    return wallet?wallet.ledger.reduce((total,entry)=>total+entry.cents,0):walletOpening;
  }
  function walletMoney(cents){
    return '¥'+new Intl.NumberFormat(systemLocale(),{minimumFractionDigits:2,maximumFractionDigits:2}).format(Math.abs(cents)/100);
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
  function walletScreen(walletView,{heading,esc,uiIcon,voiceAddressText,systemText}){
    const wallet=walletView.wallet??getWallet();
    const total=walletMoney(walletBalance(wallet));
    const income=walletView.category==='income';
    const entries=(wallet?.ledger||[]).filter(entry=>income?entry.cents>0:entry.cents<0)
      .map(entry=>({entry,time:walletEntryTime(entry.createdAt)}))
      .sort((a,b)=>a.time===b.time?0:(b.time??-Infinity)-(a.time??-Infinity));
    const icons={opening:'walletCard',salary:'walletCard',shopping:'shopCart',takeout:'storefront',transfer:'walletCard'};
    const titles={opening:'初始资金',salary:'工资入账',shopping:'购物',takeout:'外卖',transfer:'转账'};
    return heading('钱包')+(walletView.warning?'<p class="error" role="status">'+esc(walletView.warning)+'</p>':'')+
      '<section class="wallet-summary"><span class="muted">总余额</span>'+
      '<strong class="wallet-balance">'+total+'</strong><div class="wallet-quick">'+
      '<button type="button" data-wallet-category="income" aria-pressed="'+income+'">收入</button>'+
      '<button type="button" data-wallet-category="expense" aria-pressed="'+!income+'">支出</button></div>'+
      '<div class="wallet-card"><span class="wallet-icon">'+uiIcon('walletCard')+'</span><span>User 卡</span><strong>'+total+'</strong></div></section>'+
      '<section class="wallet-ledger" aria-label="'+(income?'收入':'支出')+'">'+
      (entries.map(({entry,time})=>{
        const amount=(income?'+':'−')+walletMoney(entry.cents);
        const date=time===undefined?voiceAddressText('时间未记录','Time not recorded'):
          new Date(time).toLocaleString(systemLocale(),{dateStyle:'medium',timeStyle:'short'});
        const fallback=income&&entry.id==='opening'?'opening':'';
      const kind=Object.hasOwn(titles,entry.kind)?entry.kind:fallback;
        const category=systemText(titles[kind]||(income?'收入':'支出'));
        return '<div class="wallet-entry"><span class="wallet-icon">'+uiIcon(icons[kind]||'walletCard')+'</span><span><b'+(entry.title?' data-keep-language':'')+'>'+
          esc(entry.title||category)+'</b><small>'+esc((entry.title?category+' · ':'')+date)+'</small></span><strong>'+amount+'</strong></div>';
      }).join('')||'<p class="muted">'+(income?'暂无收入':'暂无支出')+'</p>')+'</section>';
  }
  return {walletMonth,settleWalletRecord,walletBalance,walletMoney,walletTab,walletScreen};
}
