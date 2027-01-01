// Read preferences without materializing them in old saves.
const desktopCardIds=['video','music','ourDays','recent','board'];
function desktopCardPage(settings,id){
  const page=settings.desktopCardPages?.[id];
  return Number.isInteger(page)&&page>=-1&&page<64?page:id==='music'?1:0;
}
function desktopCompact(settings){
  return settings.desktopCompact??Boolean(settings.desktopHideLabels||settings.desktopCardPages);
}
function setDesktopCardPage(settings,id,page){
  if(settings.desktopLayoutLocked||!desktopCardIds.includes(id)||!Number.isInteger(page)||page< -1||page>=64)return;
  settings.desktopCardPages={...settings.desktopCardPages,[id]:page};
  // Retain the positions of unrelated cards and app slots.
  if(Array.isArray(settings.desktopTileOrder)){
    settings.desktopTileOrder=settings.desktopTileOrder.map(row=>row.filter(item=>item!==id));
  }
}
function createDesktopLayout(desktopApps, habitIds) {
  const homeAppCount = 3;
  const desktopRows = 7;
  const pageSize = desktopRows * 4;
  const labels = new Set([...habitIds, ...desktopApps.map(([label]) => label)]);

  function desktopPageStart(page) {
    return page === 0 ? 0 : homeAppCount + (page - 1) * pageSize;
  }

  function desktopPageFor(slot) {
    return slot < homeAppCount ? 0 : 1 + Math.floor((slot - homeAppCount) / pageSize);
  }

  function savedOrder(version, previous) {
    if (version === 5) return previous;
    if (version !== 4) {
      const apps = previous.filter(label => labels.has(label) && !habitIds.includes(label));
      return [...new Set([...habitIds, ...apps, ...labels])];
    }
    // Keep each old 16-slot page on its own page in the larger grid.
    const oldSize = 16;
    return previous.flatMap((label, index) => {
      const offset = index - homeAppCount;
      if (offset >= 0 && (offset + 1) % oldSize === 0) {
        return [label, ...Array(pageSize - oldSize).fill(null)];
      }
      return [label];
    });
  }

  function desktopLayout({appOrder, desktopLayoutVersion, desktopPageCount}) {
    const requested = Number(desktopPageCount);
    const minimum = Number.isSafeInteger(requested) && requested > 2 ? requested : 2;
    const saved = savedOrder(desktopLayoutVersion, Array.isArray(appOrder) ? appOrder : []);
    const capacity = desktopPageStart(Math.max(desktopPageFor(saved.length - 1) + 1, minimum));
    const remaining = new Set(labels);
    const slots = Array.from({length: capacity}, (_, index) =>
      remaining.delete(saved[index]) ? saved[index] : null);
    for (const label of remaining) {
      const start = label === '感知' ? desktopPageStart(1) : 0;
      let slot = slots.indexOf(null, start);
      if (slot < 0) {
        slot = slots.length;
        slots.push(...Array(pageSize).fill(null));
      }
      slots[slot] = label;
    }
    const count = Math.max(desktopPageFor(slots.findLastIndex(Boolean)) + 1, minimum);
    return {slots, count};
  }

  const rings = new WeakMap();
  function habitRing(widget, value) {
    const progress = Math.min(1, value / widget.goal);
    const cached = rings.get(widget);
    if (cached?.progress === progress) return cached.svg;
    const circle = '<circle cx="96" cy="96" r="84" fill="none" stroke-width="10"';
    const arc = progress > 0 ? circle + ' stroke="#18181b" stroke-linecap="round" transform="rotate(-90 96 96)"' +
      ' pathLength="1" stroke-dasharray="' + progress + ' 1"/>' : '';
    const svg = '<svg viewBox="0 0 192 192" aria-hidden="true">' +
      circle + ' stroke="#18181b22"/>' + arc +
      '<path fill="#18181b" transform="translate(77 47) scale(.4)" d="' + widget.icon + '"/></svg>';
    rings.set(widget, {progress, svg});
    return svg;
  }

  // Slot numbers stay stable, including empty drag targets. A card can trade
  // places with a slot even when the original three home slots are all occupied.
  function tilePages(state,count){
    const settings=state.settings, order=settings.desktopTileOrder;
    const cards=Array.isArray(state.cards)&&state.cards.includes('ourDays')?state.cards.filter(id=>['ourDays','recent','board'].includes(id)):[];
    const sequence=[...new Set(['video','music',...cards,...desktopCardIds])];
    const custom=Array.isArray(order)&&order.length<=count&&order.every(Array.isArray);
    const seen=new Set();
    const rows=Array.from({length:count},(_,page)=>{
      const row=[];
      for(const id of custom?order[page]||[]:[]){
        if(seen.has(id))continue;
        if(Number.isInteger(id)?id<0||id>=desktopPageStart(count):!desktopCardIds.includes(id)||desktopCardPage(settings,id)!==page)continue;
        seen.add(id);row.push(id);
      }
      const missing=sequence.filter(id=>desktopCardPage(settings,id)===page&&!seen.has(id));
      return [...missing,...row];
    });
    for(let slot=0;slot<desktopPageStart(count);slot++){
      if(!seen.has(slot))rows[desktopPageFor(slot)].push(slot);
    }
    return rows;
  }
  function swapTiles(state,count,id,target,hasVideo=false){
    const settings=state.settings;
    if(settings.desktopLayoutLocked||!desktopCardIds.includes(id)||id===target)return false;
    const rows=tilePages(state,count);
    // Exchange the entire visible stack, retaining separate placement preferences when unstacked.
    const pair=hasVideo&&settings.desktopCardStack!==false&&rows.find(row=>row.includes('video')&&row.includes('ourDays'));
    const panel=item=>item==='video'||item==='ourDays';
    let companion;
    if(pair&&(panel(id)||panel(target))){
      if(panel(id)&&panel(target))return false;
      const anchor=pair.find(panel);
      companion=anchor==='video'?'ourDays':'video';
      pair.splice(pair.indexOf(companion),1);
      if(panel(id))id=anchor;
      if(panel(target))target=anchor;
    }
    const from=rows.findIndex(row=>row.includes(id)),to=rows.findIndex(row=>row.includes(target));
    if(from<0||to<0)return false;
    const a=rows[from].indexOf(id),b=rows[to].indexOf(target);
    rows[from][a]=target;rows[to][b]=id;
    if(from!==to){
      setDesktopCardPage(settings,id,to);
      if(typeof target==='string')setDesktopCardPage(settings,target,from);
    }
    if(companion){
      const page=panel(id)?to:from,row=rows[page];
      row.splice(row.findIndex(panel),1,'video','ourDays');
      if(from!==to)setDesktopCardPage(settings,companion,page);
    }
    settings.desktopTileOrder=rows;
    return true;
  }
  return {desktopRows, desktopPageStart, desktopPageFor, desktopLayout, habitRing,tilePages,swapTiles};
}

function createPhoneDock(dock,go,button,uiIcon){
  const communicationTabs=[['消息','messages'],['通讯录','contacts'],['朋友圈','feed'],['我的','me']];
  const communication=communicationTabs.map(([,target])=>target);
  let page,dockGesture,suppressDockClick=false;
  dock.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0)return;
    suppressDockClick=false;
    const index=communication.indexOf(page);
    if(index>=0)dockGesture={id:event.pointerId,x:event.clientX,y:event.clientY,index,position:index};
  });
  dock.addEventListener('pointermove',event=>{
    if(dockGesture?.id!==event.pointerId)return;
    const delta=event.clientX-dockGesture.x;
    if(!dockGesture.active){
      if(Math.abs(event.clientY-dockGesture.y)>Math.max(8,Math.abs(delta))){dockGesture=null;return;}
      if(Math.abs(delta)<8)return;
      dockGesture.active=true;
      dock.classList.add('is-sliding');
      dock.setPointerCapture(event.pointerId);
    }
    const buttons=[...dock.querySelectorAll('button')];
    const width=buttons[0]?.getBoundingClientRect().width;
    if(!width)return;
    const position=Math.max(0,Math.min(buttons.length-1,dockGesture.index+delta/width));
    dockGesture.position=position;
    dock.style.setProperty('--dock-position',position);
    buttons.forEach((button,index)=>button.toggleAttribute('data-dock-preview',index===Math.round(position)));
  });
  function finishDockGesture(event){
    if(dockGesture?.id!==event.pointerId)return;
    const {active,index,position}=dockGesture;
    dockGesture=null;
    if(!active)return;
    suppressDockClick=event.type==='pointerup';
    dock.classList.remove('is-sliding');
    dock.querySelector('[data-dock-preview]')?.removeAttribute('data-dock-preview');
    const next=suppressDockClick?Math.round(position):index;
    dock.style.setProperty('--dock-position',next);
    if(next!==index)go(communicationTabs[next][1]);
  }
  dock.addEventListener('pointerup',finishDockGesture);
  dock.addEventListener('pointercancel',finishDockGesture);
  dock.addEventListener('lostpointercapture',finishDockGesture);
  dock.addEventListener('click',event=>{
    if(suppressDockClick&&event.detail){suppressDockClick=false;event.stopImmediatePropagation();}
  },true);
  function renderDock(next){
    if(page===next)return;
    page=next;
    dock.hidden=page!=='home'&&!communication.includes(page);
    dock.style.setProperty('--dock-position',Math.max(0,communication.indexOf(page)));
    dock.innerHTML=page==='home'?button('桌面','home','selected')+button('通讯','messages')+button('设置','settings'):
      communication.includes(page)?communicationTabs.map(([label,target])=>'<button type="button" data-go="'+target+'"'+(page===target?' class="selected" aria-current="page"':'')+'>'+uiIcon(target)+'<span>'+label+'</span></button>').join(''):'';
  }
  return {communication,renderDock};
}
