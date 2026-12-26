function createAppearance({route,view}){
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

  return {applyAccent,applyTransparency,updateRangeProgress,fitChatViewport,memoryStyles};
}
