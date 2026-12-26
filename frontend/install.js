function createInstall({takeInstallPrompt,systemLocale,view}){
function clickInstall(action){
  if(action==='installSnowPhone'){
    const help=view.querySelector('#snowPhoneInstallHelp');
    const showHelp=()=>{
      if(!help?.isConnected)return;
      const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||
        (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
      const en=systemLocale()==='en';
      help.hidden=false;
      requestAnimationFrame(()=>{
        if(help.isConnected&&!help.hidden)help.scrollIntoView({block:'nearest',behavior:'instant'});
      });
      if(!apple&&/EdgA\//.test(navigator.userAgent)){
        help.textContent=en?'In Edge, open the menu and choose Add to phone or Add to Home screen. Confirm the shortcut or installation. If no icon appears, check the system shortcut permission for Edge.':'在 Edge 中打开菜单，选「添加到手机」或「添加到主屏幕」，再确认创建快捷方式或安装。如果桌面没有图标，请检查系统是否允许 Edge 创建桌面快捷方式。';
        return;
      }
      help.textContent=apple
        ?(en?'Open this page in Safari, tap Share, then Add to Home Screen and Add.':'用 Safari 打开本页，点「分享」→「添加到主屏幕」→「添加」。')
        :(en?'In your browser menu, choose Install app or Add to Home screen. If missing, open this page in Chrome and check your home screen shortcut permission.':'在浏览器菜单中选「安装应用」或「添加到主屏幕」。如没有此项，请用 Chrome 打开本页，并检查浏览器创建桌面快捷方式的权限。');
    };
    const prompt=takeInstallPrompt();
    if(prompt){
      if(help)help.hidden=true;
      try{
        Promise.resolve(prompt.prompt()).then(choice=>choice??prompt.userChoice)
          .then(choice=>{if(choice?.outcome==='dismissed')showHelp()}).catch(showHelp);
      }catch{showHelp()}
    }else showHelp();
    return;
  }
  return false;
}

  return {clickInstall};
}
