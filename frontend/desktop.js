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

  return {desktopRows, desktopPageStart, desktopPageFor, desktopLayout, habitRing};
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
