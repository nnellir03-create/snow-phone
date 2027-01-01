function createLayoutGestures({state,route,view,save,desktopPageStart,desktopPageFor,desktopLayout,desktopUi,
    changeDesktopPage,saveDesktopOrder,editDesktopIcon,showHabitUndo,player,musicIcon,render}){
let layoutDrag=null, suppressLayoutClick=false;
const locked=()=>state.settings.desktopLayoutLocked===true;
const boundUnit=value=>Math.min(1,Math.max(0,value));
function placeMusicFloatLayer(){
  const layer=document.querySelector('#musicFloatLayer');
  const frame=document.querySelector('.phone');
  if(!layer.firstElementChild||!frame?.getBoundingClientRect)return;
  const rect=frame.getBoundingClientRect();
  const viewport=document.documentElement;
  const left=Math.max(0,rect.left),top=Math.max(0,rect.top);
  const right=Math.min(viewport.clientWidth,rect.right),bottom=Math.min(viewport.clientHeight,rect.bottom);
  Object.assign(layer.style,{position:'fixed',inset:'auto',left:left+'px',top:top+'px',width:Math.max(0,right-left)+'px',height:Math.max(0,bottom-top)+'px',visibility:right-left<57||bottom-top<57?'hidden':'visible'});
}
function renderMusicFloat(){
  const floatLayer=document.querySelector('#musicFloatLayer');
  const visible=player.musicMinimized&&!(route.page==='app'&&route.appName==='听歌')&&!view.querySelector('.desktop-music');
  floatLayer.innerHTML=visible?'<button type="button" class="music-float" title="恢复听歌" aria-label="恢复听歌" data-action="restoreMusic" style="--float-x:'+floatPosition('x')+';--float-y:'+floatPosition('y')+'">'+musicIcon('record')+'</button>':'';
  placeMusicFloatLayer();
}
window.addEventListener?.('resize',placeMusicFloatLayer);
window.addEventListener?.('scroll',placeMusicFloatLayer,{passive:true,capture:true});
function floatPosition(axis){
  const value=state.musicFloatPosition?.[axis];
  return Number.isFinite(value)?boundUnit(value):axis==='x'?.97:.85;
}
function hideDesktopIconEdit(){
  const edit=view.querySelector('.desktop-icon-edit:not([hidden])');
  if(edit)edit.hidden=true;
}
document.addEventListener('pointerdown',event=>{
  if(event.button!==0||layoutDrag)return;
  if(!event.target.closest('.sense-undo'))view.querySelector('.sense-undo')?.remove();
  if(!event.target.closest('[data-icon-edit],.desktop-icon-editor'))hideDesktopIconEdit();
  const float=event.target.closest('.music-float');
  const app=event.target.closest('[data-desktop-app]');
  const ring=event.target.closest('.sense-rings button[data-habit]')||(locked()&&app?.dataset.habit?app:null);
  const target=float||app||ring;
  if(!target)return;
  suppressLayoutClick=false;
  const drag={target,float:Boolean(float),ring:Boolean(ring),locked:Boolean(app)&&locked(),id:event.pointerId,x:event.clientX,y:event.clientY,active:false};
  layoutDrag=drag;
  if(float){
    const rect=target.getBoundingClientRect();
    drag.offsetX=event.clientX-rect.left;drag.offsetY=event.clientY-rect.top;
    target.setPointerCapture(event.pointerId);
    return;
  }
  drag.timer=setTimeout(()=>{
    if(layoutDrag!==drag||!target.isConnected)return;
    drag.armed=true;target.setPointerCapture(drag.id);
    if(drag.ring||drag.locked)return;
    target.closest('.apps').classList.add('reordering');
    const edit=target.closest('.desktop-slot').querySelector('[data-icon-edit]');
    if(edit)edit.hidden=false;
  },470);
});
document.addEventListener('pointermove',event=>{
  const drag=layoutDrag;
  if(!drag||event.pointerId!==drag.id)return;
  const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
  if(!drag.active&&Math.hypot(dx,dy)>7){
    clearTimeout(drag.timer);
    if(drag.ring||drag.locked||!drag.float&&!drag.armed){
      drag.moved=true;
      return;
    }
    drag.active=true;
    if(drag.float)drag.target.classList.add('is-dragging');
    else{
      drag.target.setPointerCapture(drag.id);
      drag.target.classList.add('app-dragging');
      hideDesktopIconEdit();
    }
  }
  if(!drag.active)return;
  if(drag.float){
    const rect=drag.target.parentElement.getBoundingClientRect();
    const x=boundUnit((event.clientX-drag.offsetX-rect.left-4)/Math.max(rect.width-57,1));
    const y=boundUnit((event.clientY-drag.offsetY-rect.top-4)/Math.max(rect.height-57,1));
    drag.position={x,y};
    drag.target.style.setProperty('--float-x',x);drag.target.style.setProperty('--float-y',y);
  }else{
    drag.target.style.setProperty('--drag-x',dx+'px');drag.target.style.setProperty('--drag-y',dy+'px');
    drag.drop?.classList.remove('app-drop');
    const hit=document.elementFromPoint(event.clientX,event.clientY);
    drag.drop=hit?.closest('[data-app-slot], [data-desktop-page]:not([aria-current])');
    drag.drop?.classList.add('app-drop');
  }
});
function finishLayoutDrag(event){
  const drag=layoutDrag;
  if(!drag||event.pointerId!==drag.id)return;
  layoutDrag=null;clearTimeout(drag.timer);
  if(drag.armed)drag.target.closest('.apps')?.classList.remove('reordering');
  if(event.type==='pointercancel'&&drag.armed)hideDesktopIconEdit();
  if(drag.armed||drag.moved)suppressLayoutClick=true;
  if(!drag.active){
    if(drag.armed&&!drag.moved&&event.type==='pointerup')showHabitUndo(drag.target);
    return;
  }
  suppressLayoutClick=true;
  drag.target.classList.remove('is-dragging','app-dragging');
  if(drag.float){
    if(drag.position&&event.type==='pointerup'){state.musicFloatPosition=drag.position;save();}
    else{drag.target.style.setProperty('--float-x',floatPosition('x'));drag.target.style.setProperty('--float-y',floatPosition('y'));}
    return;
  }
  drag.drop?.classList.remove('app-drop');
  if(event.type!=='pointerup'||!drag.drop||locked())return;
  const {slots:order}=desktopLayout(state);
  const from=order.indexOf(drag.target.dataset.desktopApp);
  const destination=Number(drag.drop.dataset.desktopPage);
  let to=Number(drag.drop.dataset.appSlot);
  if(Number.isInteger(destination)){
    const indices=desktopUi.pageSlots(destination);
    to=indices.find(i=>order[i]===null)??indices.at(-1);
  }
  if(from<0||!Number.isInteger(to)||to<0||to>=order.length||from===to)return;
  [order[from],order[to]]=[order[to],order[from]];
  const nextPage=desktopPageFor(to);
  if(nextPage!==desktopUi.desktopPage)desktopUi.desktopSlide=nextPage>desktopUi.desktopPage?'next':'previous';
  desktopUi.desktopPage=nextPage;
  saveDesktopOrder(order);
  render();
  if(Number.isInteger(destination))view.scrollTop=0;
}
document.addEventListener('pointerup',finishLayoutDrag);
document.addEventListener('pointercancel',finishLayoutDrag);
document.addEventListener('contextmenu',event=>{
  const app=event.target.closest('[data-desktop-app],.sense-rings button[data-habit]');
  if(app||event.target.closest('.music-float'))event.preventDefault();
});
view.addEventListener('keydown',event=>{
  if(event.target.matches('.desktop-application-space')&&['ArrowLeft','ArrowRight'].includes(event.key)){
    event.preventDefault();
    const direction=event.key==='ArrowRight'?1:-1;
    changeDesktopPage(direction,direction>0&&!locked()&&!view.hasAttribute('data-swap-card'));
    view.querySelector('.desktop-application-space')?.focus();
    return;
  }
  const app=event.target.closest('[data-desktop-app],.sense-rings button[data-habit]');
  if(!app||!(event.key==='F10'&&event.shiftKey))return;
  event.preventDefault();
  if(app.dataset.habit)return showHabitUndo(app);
  if(!locked()&&!view.hasAttribute('data-swap-card'))editDesktopIcon(app.dataset.desktopApp);
});


function clickAfterDrag(b){
  if(suppressLayoutClick&&(b.dataset.desktopApp||b.dataset.habit||b.classList.contains('music-float'))){
    suppressLayoutClick=false;return;
  }
  return false;
}

  return {renderMusicFloat,hideDesktopIconEdit,clickAfterDrag};
}
