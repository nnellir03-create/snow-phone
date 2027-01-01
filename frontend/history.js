function createHistory({phoneDialogs,route,view,navigateBack,controlsApi,closeFloatingSelect,closeMenus}){
// Use one same-document history entry. The app owns the actual screen stack.
function armPhoneBack(){
  if(history.state?.snowPhoneBack)return;
  history.pushState({...history.state,snowPhoneBack:true},'');
}
function phoneBack(){
  if(controlsApi.floatingSelect){closeFloatingSelect(true);return;}
  const help=document.querySelector('.ui-help[open]');
  if(help){help.open=false;return;}
  const dialog=phoneDialogs.top();
  if(dialog){phoneDialogs.dismiss(dialog);return;}
  if(document.querySelector('.overflow-menu:not([hidden]),#extras:not([hidden])')){closeMenus();return;}
  if(route.page==='home'||document.querySelector('.voice-call'))return;
  const button=view.querySelector('button[data-action="back"], .shop-head .row>button:first-child, button[data-phone="back"]');
  if(button)button.click();
  else void navigateBack();
}
window.addEventListener('popstate',event=>{
  if(event.state?.snowPhoneBack)return;
  armPhoneBack();
  phoneBack();
});
armPhoneBack();
document.addEventListener('click',event=>{
  const current=event.target.closest('.ui-help');
  for(const tip of document.querySelectorAll('.ui-help[open]')){
    if(tip!==current)tip.open=false;
  }
},true);
// Android can deliver system Back as a close request instead of a history traversal.
if(!window.CloseWatcher||!/Android/i.test(navigator.userAgent)||!matchMedia('(display-mode: standalone)').matches)return ()=>{};
let watcher;
function disarm(){
  watcher?.destroy();
  watcher=null;
}
function sync(){
  if(route.page==='home'){disarm();return;}
  if(watcher)return;
  watcher=new window.CloseWatcher();
  watcher.onclose=()=>{
    watcher=null;
    phoneBack();
    sync();
  };
}
// A modal can share a close-request group with the underlying screen.
// Replace the screen watcher outside that group immediately. A dialog may be
// removed before its asynchronous close event can reach the document.
document.addEventListener('cancel',event=>{
  if(!event.isTrusted||!event.target.matches('dialog'))return;
  disarm();
  sync();
},true);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!phoneDialogs.top()&&document.querySelector('.overflow-menu:not([hidden]),#extras:not([hidden])')){
    event.preventDefault();
  }
},true);
return sync;
}
