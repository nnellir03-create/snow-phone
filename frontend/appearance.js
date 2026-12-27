function createAppearance({route,view}){
function previewAppearance(target){
  if(target.name==='interfaceColor'){applyAccent(target.value);return;}
  if(target.name==='transparency'){
    applyTransparency(Number(target.value));
    document.querySelector('#transparencyValue').textContent=target.value+'%';
    return;
  }
  if(target.name==='fontSize'){
    document.querySelector('.phone').style.setProperty('--font-size',target.value+'px');
    document.querySelector('#fontValue').textContent=target.value+' px';
    for(const btn of view.querySelectorAll('[data-font-preset]'))btn.setAttribute('aria-pressed',String(btn.dataset.fontPreset===target.value));
    return;
  }
}
function applyAccent(color){
  if(!/^#[0-9a-f]{6}$/i.test(color))return;
  const channels=color.slice(1).match(/../g).map(hex=>parseInt(hex,16)/255)
    .map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4);
  const [r,g,b]=channels;
  const root=document.documentElement.style;
  root.setProperty('--accent',color);
  // Keep button labels white. Darken only the fill when a light accent would obscure them.
  const luminance=.2126*r+.7152*g+.0722*b;
  const scale=luminance > 0.179 ? 0.179/luminance : 1;
  const encode=v=>Math.floor(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055));
  const fill=scale===1?color.slice(1).match(/../g).map(hex=>parseInt(hex,16)):channels.map(v=>encode(v*scale));
  root.setProperty('--action-fill',scale===1?color:'rgb('+fill.join(',')+')');
  root.setProperty('--chat-accent',fill.join(' '));
  document.querySelector('#accentPreview')?.setAttribute('aria-label',color.toUpperCase());
  for(const sw of view.querySelectorAll('[data-accent-preset]'))sw.setAttribute('aria-pressed',String(sw.dataset.accentPreset.toUpperCase()===color.toUpperCase()));
}
function applyTransparency(value){
  document.documentElement.style.setProperty('--glass-alpha',1-Math.max(0,Math.min(85,value))/100);
}
function updateRangeProgress(input){
  const min=Number(input.min||0),max=Number(input.max||100);
  const percent=max>min?100*(input.valueAsNumber-min)/(max-min):0;
  input.style.setProperty('--range-progress',percent+'%');
}
function fitChatViewport(){
  const viewport=route.page==='chat'?window.visualViewport:null;
  const height=viewport?.scale===1&&viewport.height<window.innerHeight-80?viewport.height:null;
  const style=document.documentElement.style;
  if(height)style.setProperty('--chat-viewport',height+'px');
  else style.removeProperty('--chat-viewport');
}
window.visualViewport?.addEventListener('resize',fitChatViewport);
// Start the stylesheet on the way to memory or model settings. Keep its cascade position.
const memoryStyles=document.getElementById('memoryStyles');
memoryStyles.onerror=()=>memoryStyles.removeAttribute('href');

  return {previewAppearance,applyAccent,applyTransparency,updateRangeProgress,fitChatViewport,memoryStyles};
}

function createDeviceStyle({state,colors,systemLocale,systemFontSize,route,view,accountMode,amber,
    applySystemFont,applyTheme,applyAccent,applyTransparency,fitChatViewport,chatBackdrop,
    communication,shopActive,phoneActive,inspected,toysActive,toysApi,forumActive,bookActive,bookReader}){
  return function prepareDevice(){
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
    phone.classList.toggle('settings-device',['settings','accent','font','fontFamily','chatBackground','stickerManagement','language','general','replies','behavior','textModel','voiceModel','imageModel','ownerBudget','wakeSettings','wakeRole'].includes(route.page));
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
  };
}
