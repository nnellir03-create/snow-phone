function createDesktopGestures({state,route,view,save,changeDesktopPage,desktopCardOrder,openHabitSteps,linkedSteps,
    render}){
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
  if(!handle||event.button!==0||!event.isPrimary)return;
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
  if(!handle||!['ArrowUp','ArrowDown','Home'].includes(event.key))return;
  event.preventDefault();
  const card=handle.closest('[data-card]');
  resizeDesktopCard(card,event.key==='Home'?0:card.offsetHeight+(event.key==='ArrowUp'?-16:16));
  save();
});
function desktopCardRects(){
  return new Map([...view.querySelectorAll('[data-card]')].map(card=>[card.dataset.card,card.getBoundingClientRect()]));
}
function moveCard(id,target,previous=desktopCardRects()){
  const order=desktopCardOrder();
  const index=order.indexOf(id), destination=order.indexOf(target);
  if(index<0||destination<0||index===destination)return;
  order.splice(index,1);order.splice(destination,0,id);state.cards=order;save();render();
  if(state.settings.interfaceMotion===false)return;
  for(const card of view.querySelectorAll('[data-card]')){
    const before=previous.get(card.dataset.card), after=card.getBoundingClientRect();
    if(!before)continue;
    const x=before.left-after.left,y=before.top-after.top;
    if(x||y)card.animate([{transform:'translate('+x+'px,'+y+'px)'},{transform:'none'}],{duration:240,easing:'cubic-bezier(.2,.7,.25,1)'});
  }
}
let desktopSwipe;
view.addEventListener('pointerdown',e=>{
  if(route.page!=='home'||e.button!==0)return;
  const handle=!e.target.closest('button')&&e.target.closest('.card-heading');
  if(!handle){
    if(!e.target.closest('button,input,select,textarea'))desktopSwipe={id:e.pointerId,x:e.clientX,y:e.clientY};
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
  route.dragged.active=true;
  route.dragged.card.classList.add('card-dragging');
  route.dragged.card.style.setProperty('--card-x',x+'px');
  route.dragged.card.style.setProperty('--card-y',y+'px');
  route.dragged.target?.classList.remove('card-drop');
  route.dragged.target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-card]');
  if(route.dragged.target!==route.dragged.card)route.dragged.target?.classList.add('card-drop');
});
view.addEventListener('pointerup',e=>{
  if(desktopSwipe?.id===e.pointerId){
    const x=e.clientX-desktopSwipe.x,y=e.clientY-desktopSwipe.y;
    desktopSwipe=undefined;
    if(route.page==='home'&&Math.abs(x)>52&&Math.abs(x)>Math.abs(y)*1.35){changeDesktopPage(x<0?1:-1);return;}
  }
  if(!route.dragged||route.dragged.pointer!==e.pointerId)return;
  const {id,card,target,active}=route.dragged;route.dragged=null;
  const previous=active&&target?desktopCardRects():null;
  card.classList.remove('card-dragging');
  target?.classList.remove('card-drop');
  if(previous)moveCard(id,target.dataset.card,previous);
});
view.addEventListener('pointercancel',e=>{
  if(desktopSwipe?.id===e.pointerId)desktopSwipe=undefined;
  if(route.dragged?.pointer!==e.pointerId)return;
  route.dragged.card.classList.remove('card-dragging');
  route.dragged.target?.classList.remove('card-drop');
  route.dragged=null;
});
view.addEventListener('keydown',e=>{
  if(!e.target.matches('.card-heading')||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
  e.preventDefault();
  const id=e.target.closest('[data-card]').dataset.card;
  const order=desktopCardOrder();
  moveCard(id,order[order.indexOf(id)+(['ArrowUp','ArrowLeft'].includes(e.key)?-1:1)]);
  document.querySelector('[data-card="'+id+'"] .card-heading')?.focus();
});
window.addEventListener('hashchange',()=>{if(linkedSteps()!==undefined)openHabitSteps();});

  return {desktopCardHeight};
}
