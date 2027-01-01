/* global setDesktopCardPage */
function createDesktopGestures({state,route,view,save,changeDesktopPage,desktopCardOrder,openHabitSteps,linkedSteps,
    desktopUi,swapDesktopItem,phoneDialogs,systemLocale,render}){
const locked=()=>state.settings.desktopLayoutLocked===true;
const tr=(zh,en)=>systemLocale()==='en'?en:zh;
const cardNames={ourDays:['Our Days','Our Days'],recent:['最近消息','Recent messages'],board:['留言板','Message board'],
  music:['音乐卡片','Music'],video:['视频卡片','Video']};
let placement,press,consumePress=false,desktopSwipe;
function showStackPanel(stack,index){
  if(!stack.isConnected||!['0','1'].includes(index)||stack.dataset.slide===index)return;
  stack.dataset.slide=index;
  for(const panel of stack.querySelectorAll('[data-panel]'))panel.inert=panel.dataset.panel!==index;
  for(const dot of stack.querySelectorAll('[data-slide-to]'))dot.setAttribute('aria-pressed',String(dot.dataset.slideTo===index));
  view.dispatchEvent(new Event('desktop-stack-change'));
}
function stopPress(){
  clearTimeout(press?.timer);
  press=null;
}
function cancelPlacement(){
  if(!placement)return;
  placement.observer.disconnect();
  placement.notice.remove();
  view.removeAttribute('data-swap-card');
  placement=null;
}
function selectTarget(id){
  cancelPlacement();
  const notice=document.createElement('div');
  notice.className='desktop-swap-notice';
  notice.setAttribute('data-keep-language','');
  notice.innerHTML='<span role="status">'+tr('选择要互换的卡片或应用，可翻页','Choose a card or app on any page')+
    '</span><button type="button">'+tr('取消','Cancel')+'</button>';
  notice.querySelector('button').onclick=cancelPlacement;
  view.after(notice);
  view.dataset.swapCard=id;
  const observer=new MutationObserver(()=>{
    if(route.page!=='home'||locked())cancelPlacement();
  });
  observer.observe(view,{attributes:true,attributeFilter:['class']});
  placement={id,notice,observer};
}
function openPlacement(card){
  const id=card.dataset.card;
  if(route.page!=='home'||!card.isConnected||!Object.hasOwn(cardNames,id)||locked()||placement||phoneDialogs.top())return;
  const name=tr(...cardNames[id]),dialog=document.createElement('dialog');
  dialog.className='message-dialog desktop-placement';
  dialog.setAttribute('data-keep-language','');
  dialog.setAttribute('aria-label',name);
  const pageButton=(index,label)=>'<button type="button" data-place-page="'+index+'" aria-pressed="'+
    (desktopUi.desktopPage===index)+'">'+label+'</button>';
  dialog.innerHTML='<div class="row"><strong>'+name+'</strong><button type="button" data-place-close aria-label="'+
    tr('关闭','Close')+'">×</button></div><div class="desktop-place-pages">'+
    pageButton(0,tr('第一页','Page 1'))+pageButton(1,tr('第二页','Page 2'))+'</div>'+
    '<button type="button" data-place-swap><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7h17l-4-4m5 14H4l4 4"/></svg>'+tr('交换位置','Swap positions')+'</button>'+
    '<button type="button" data-place-page="-1"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m3 3 18 18M9 5a10 10 0 0 1 3 0c6 0 10 7 10 7s-1 2-3 4M6 7a18 18 0 0 0-4 5s4 7 10 7a11 11 0 0 0 5-1.4M10 10a3 3 0 0 0 4 4"/></svg>'+tr('隐藏卡片','Hide card')+'</button>';
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    dialog.close();
    if(locked()||route.page!=='home')return;
    if(button.hasAttribute('data-place-swap'))return selectTarget(id);
    if(!button.hasAttribute('data-place-page'))return;
    const page=Number(button.dataset.placePage);
    if(page===desktopUi.desktopPage)return;
    setDesktopCardPage(state.settings,id,page);
    save();
    if(page>=0)changeDesktopPage(page-desktopUi.desktopPage);
    else render();
  });
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function holdCard(card){
  stopPress();
  desktopSwipe=undefined;
  if(route.dragged?.active)return;
  route.dragged=null;
  consumePress=true;
  openPlacement(card);
}
// The pointer that opens the menu must never activate the underlying player or dismiss the dialog.
window.addEventListener('pointerdown',()=>{consumePress=false;},true);
window.addEventListener('click',event=>{
  if(consumePress&&event.detail){
    consumePress=false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
},true);
view.addEventListener('pointerdown',event=>{
  if(route.page!=='home'||event.button!==0||!event.isPrimary)return;
  stopPress();
  if(placement){
    if(event.target.closest('[data-card],[data-app-slot]')){
      event.stopPropagation();
      desktopSwipe={id:event.pointerId,x:event.clientX,y:event.clientY};
    }
    return;
  }
  const card=event.target.closest('[data-card]');
  if(!card||event.target.closest('input,select,textarea,.card-resize'))return;
  press={id:event.pointerId,x:event.clientX,y:event.clientY,timer:setTimeout(()=>holdCard(card),480)};
},true);
document.addEventListener('pointermove',event=>{
  if(press?.id===event.pointerId&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>7)stopPress();
  if(desktopSwipe?.id!==event.pointerId)return;
  const dx=event.clientX-desktopSwipe.x,dy=event.clientY-desktopSwipe.y;
  if(desktopSwipe.app?.closest('.reordering')){desktopSwipe=undefined;return;}
  if(Math.hypot(dx,dy)>9)consumePress=true;
  if(Math.abs(dx)>7&&Math.abs(dx)>Math.abs(dy)*1.1){
    view.style.setProperty('--swipe-offset',Math.max(-80,Math.min(80,dx*.6))+'px');
  }
},true);
for(const type of ['pointerup','pointercancel'])document.addEventListener(type,event=>{
  if(press?.id===event.pointerId)stopPress();
},true);
window.addEventListener('blur',stopPress);
view.addEventListener('contextmenu',event=>{
  const card=event.target.closest('[data-card]');
  if(route.page!=='home'||!card||event.target.closest('input,select,textarea,.card-resize'))return;
  event.preventDefault();
  if(press)holdCard(card);
  else openPlacement(card);
});
view.addEventListener('click',event=>{
  const dot=event.target.closest('.desktop-stack [data-slide-to]');
  if(dot){
    event.preventDefault();
    event.stopImmediatePropagation();
    showStackPanel(dot.closest('.desktop-stack'),dot.dataset.slideTo);
    return;
  }
  if(!placement)return;
  const card=event.target.closest('[data-card]'),slot=event.target.closest('[data-app-slot]');
  if(!card&&!slot)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const id=placement.id;
  if(!card&&!slot.querySelector('[data-desktop-app]'))return;
  cancelPlacement();
  if(locked()||route.page!=='home'||id===card?.dataset.card)return;
  if(swapDesktopItem(id,card?{card:card.dataset.card}:{slot:Number(slot.dataset.appSlot)})){
    save();
    render();
    view.querySelector('[data-card="'+id+'"]')?.scrollIntoView({block:'nearest'});
  }
},true);
document.addEventListener('keydown',event=>{
  if(placement&&event.key==='Escape'){event.preventDefault();cancelPlacement();return;}
  if(route.page!=='home'||!(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'))return;
  const card=event.target.closest('[data-card]');
  if(!card||!view.contains(card))return;
  event.preventDefault();
  openPlacement(card);
},true);
function desktopCardHeight(id){
  return Math.min(560,Math.max(0,Number(state.settings.desktopCardHeights?.[id])||0));
}
function resizeDesktopCard(card,height){
  const id=card.dataset.card;
  (state.settings.desktopCardHeights??={})[id]=Math.min(560,Math.max(0,Math.round(height)));
  card.style.setProperty('--card-height',desktopCardHeight(id)+'px');
}
view.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('.card-resize');
  if(!handle||handle.closest('.desktop-stack')||event.button!==0||!event.isPrimary||locked()||placement)return;
  const card=handle.closest('[data-card]'),startY=event.clientY,height=card.offsetHeight;
  handle.setPointerCapture(event.pointerId);
  handle.onpointermove=move=>{
    if(move.pointerId===event.pointerId)resizeDesktopCard(card,height+move.clientY-startY);
  };
  handle.onlostpointercapture=()=>{
    handle.onpointermove=null;
    handle.onlostpointercapture=null;
    save();
  };
});
view.addEventListener('keydown',event=>{
  const handle=event.target.closest('.card-resize');
  if(!handle||!['ArrowUp','ArrowDown','Home'].includes(event.key)||locked()||placement)return;
  event.preventDefault();
  const card=handle.closest('[data-card]');
  resizeDesktopCard(card,event.key==='Home'?0:card.offsetHeight+(event.key==='ArrowUp'?-16:16));
  save();
});
function desktopCardRects(){
  return new Map([...view.querySelectorAll('[data-card]')].map(card=>[card.dataset.card,card.getBoundingClientRect()]));
}
function moveCard(id,target,previous=desktopCardRects()){
  if(!target||id===target||locked()||placement||!swapDesktopItem(id,{card:target}))return;
  save();render();
  if(state.settings.interfaceMotion===false)return;
  for(const card of view.querySelectorAll('[data-card]')){
    const before=previous.get(card.dataset.card), after=card.getBoundingClientRect();
    if(!before)continue;
    const x=before.left-after.left,y=before.top-after.top;
    if(x||y)card.animate([{transform:'translate('+x+'px,'+y+'px)'},{transform:'none'}],{duration:240,easing:'cubic-bezier(.2,.7,.25,1)'});
  }
}
document.querySelector('#desktopPagination')?.addEventListener('pointerdown',e=>{
  if(route.page!=='home'||e.button!==0||!e.isPrimary||e.currentTarget.scrollWidth>e.currentTarget.clientWidth)return;
  desktopSwipe={id:e.pointerId,x:e.clientX,y:e.clientY,bar:true};
  e.target.setPointerCapture(e.pointerId);
});
view.addEventListener('pointerdown',e=>{
  if(route.page!=='home'||e.button!==0||!e.isPrimary)return;
  if(e.target.closest('input,select,textarea,.card-resize,[data-icon-edit],.music-float'))return;
  const stack=e.target.closest('.desktop-stack');
  if(stack){
    desktopSwipe={id:e.pointerId,x:e.clientX,y:e.clientY,stack};
    // Keep capture on the actual tap target so an unmoved tap still opens the card.
    e.target.setPointerCapture(e.pointerId);
    return;
  }
  const handle=!locked()&&!placement&&!e.target.closest('button')&&e.target.closest('.card-heading');
  if(!handle){
    desktopSwipe={id:e.pointerId,x:e.clientX,y:e.clientY,app:e.target.closest('[data-desktop-app]')};
    return;
  }
  const card=handle.closest('[data-card]');
  if(!card)return;
  route.dragged={id:card.dataset.card,pointer:e.pointerId,card,x:e.clientX,y:e.clientY};
  handle.setPointerCapture(e.pointerId);
});
view.addEventListener('pointermove',e=>{
  if(!route.dragged||route.dragged.pointer!==e.pointerId)return;
  const x=e.clientX-route.dragged.x,y=e.clientY-route.dragged.y;
  if(!route.dragged.active&&Math.hypot(x,y)<5)return;
  if(!route.dragged.active&&Math.abs(x)>Math.abs(y)*1.1){
    desktopSwipe={id:e.pointerId,x:route.dragged.x,y:route.dragged.y};
    route.dragged=null;
    return;
  }
  stopPress();
  route.dragged.active=true;
  route.dragged.card.classList.add('card-dragging');
  route.dragged.card.style.setProperty('--card-x',x+'px');
  route.dragged.card.style.setProperty('--card-y',y+'px');
  route.dragged.target?.classList.remove('card-drop');
  route.dragged.target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-card]');
  if(route.dragged.target!==route.dragged.card)route.dragged.target?.classList.add('card-drop');
});
document.addEventListener('pointerup',e=>{
  if(desktopSwipe?.id===e.pointerId){
    view.style.removeProperty('--swipe-offset');
    const x=e.clientX-desktopSwipe.x,y=e.clientY-desktopSwipe.y;
    const {stack,bar,app}=desktopSwipe;
    desktopSwipe=undefined;
    if(app?.closest('.reordering'))return;
    if(stack&&route.page==='home'&&Math.abs(y)>=16&&Math.abs(y)>Math.abs(x)*1.1){
      consumePress=true;
      showStackPanel(stack,y<0?'1':'0');
      return;
    }
    if(route.page==='home'&&Math.abs(x)>=(bar?12:24)&&Math.abs(x)>Math.abs(y)*1.1){
      consumePress=true;
      changeDesktopPage(x<0?1:-1);return;
    }
  }
  if(!route.dragged||route.dragged.pointer!==e.pointerId)return;
  const {id,card,target,active}=route.dragged;route.dragged=null;
  const previous=active&&target?desktopCardRects():null;
  card.classList.remove('card-dragging');
  target?.classList.remove('card-drop');
  if(previous)moveCard(id,target.dataset.card,previous);
});
document.addEventListener('pointercancel',e=>{
  if(desktopSwipe?.id===e.pointerId){
    view.style.removeProperty('--swipe-offset');
    desktopSwipe=undefined;
  }
  if(route.dragged?.pointer!==e.pointerId)return;
  route.dragged.card.classList.remove('card-dragging');
  route.dragged.target?.classList.remove('card-drop');
  route.dragged=null;
});
view.addEventListener('keydown',e=>{
  const stack=e.target.closest('.desktop-stack');
  if(stack&&['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();
    const index=e.key==='ArrowDown'?'1':'0';
    showStackPanel(stack,index);
    stack.querySelector('[data-slide-to="'+index+'"]')?.focus({preventScroll:true});
    return;
  }
  if(locked()||placement||!e.target.matches('.card-heading')||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
  e.preventDefault();
  const id=e.target.closest('[data-card]').dataset.card;
  const order=desktopCardOrder();
  moveCard(id,order[order.indexOf(id)+(['ArrowUp','ArrowLeft'].includes(e.key)?-1:1)]);
  document.querySelector('[data-card="'+id+'"] .card-heading')?.focus();
});
window.addEventListener('hashchange',()=>{if(linkedSteps()!==undefined)openHabitSteps();});

  return {desktopCardHeight};
}
