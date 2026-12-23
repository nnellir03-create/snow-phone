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
  return {walletMonth,settleWalletRecord,walletBalance,walletMoney};
}
