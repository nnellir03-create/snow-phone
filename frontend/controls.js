function createControls({systemText,view,changeAppBatch,uiIcon}){
function setChatExtras(menu,open){
  const thread=view.querySelector('#thread');
  const follows=thread&&thread.scrollHeight-thread.scrollTop-thread.clientHeight<24;
  menu.hidden=!open;
  view.querySelector('[aria-controls="extras"]')?.setAttribute('aria-expanded',String(open));
  if(follows)thread.scrollTop=thread.scrollHeight;
}
let floatingSelect;
function closeFloatingSelect(restoreFocus=false){
  if(!floatingSelect)return;
  const {select,menu}=floatingSelect;
  floatingSelect=null;
  menu.remove();
  select.removeAttribute('aria-expanded');
  select.removeAttribute('aria-controls');
  if(restoreFocus&&select.isConnected)select.focus({preventScroll:true});
}
function positionFloatingSelect(){
  if(!floatingSelect)return;
  const {select,menu}=floatingSelect;
  if(!select.isConnected||!menu.isConnected||!select.getClientRects().length){closeFloatingSelect();return;}
  const trigger=select.getBoundingClientRect();
  const phone=select.closest('.phone')?.getBoundingClientRect();
  const viewport=window.visualViewport;
  const clipLeft=Math.max(viewport?.offsetLeft||0,phone?.left||0)+8;
  const clipRight=Math.min((viewport?.offsetLeft||0)+(viewport?.width||window.innerWidth),phone?.right||window.innerWidth)-8;
  const top=(viewport?.offsetTop||0)+8,bottom=top+(viewport?.height||window.innerHeight)-16;
  const above=trigger.top-top-6,below=bottom-trigger.bottom-6;
  const desired=Math.min(340,menu.scrollHeight);
  const opensUp=below<desired&&above>below;
  const height=Math.min(desired,Math.max(0,opensUp?above:below));
  const width=Math.min(clipRight-clipLeft,Math.max(180,trigger.width));
  if(height<24||width<=0){closeFloatingSelect(true);return;}
  Object.assign(menu.style,{width:width+'px',maxHeight:height+'px',
    top:(opensUp?trigger.top-6-height:trigger.bottom+6)+'px',
    left:Math.min(Math.max(clipLeft,trigger.left),clipRight-width)+'px'});
}
function openFloatingSelect(select){
  if(floatingSelect?.select===select){closeFloatingSelect(true);return;}
  closeFloatingSelect();
  const menu=document.createElement('div');
  menu.id='snow-select-options';
  menu.className='select-float';
  if(select.closest('[data-keep-language]'))menu.setAttribute('data-keep-language','');
  menu.setAttribute('popover','manual');
  menu.setAttribute('role','listbox');
  const label=select.labels?.[0]?.cloneNode(true);
  label?.querySelector('select')?.remove();
  menu.setAttribute('aria-label',select.getAttribute('aria-label')||label?.textContent.trim()||systemText('选项'));
  menu.style.fontSize=getComputedStyle(select).fontSize;
  const choices=[];
  for(const option of select.options){
    if(option.hidden||option.closest('optgroup')?.hidden)continue;
    const choice=document.createElement('button');
    choice.type='button';
    choice.className='select-float-option';
    choice.setAttribute('role','option');
    choice.setAttribute('aria-selected',String(option.selected));
    choice.disabled=option.disabled||Boolean(option.closest('optgroup')?.disabled);
    choice.textContent=option.label;
    if(option.selected)choice.insertAdjacentHTML('beforeend',uiIcon('forumCheck'));
    choice.addEventListener('click',event=>{
      event.stopPropagation();
      const changed=select.selectedIndex!==option.index;
      closeFloatingSelect(true);
      if(!changed||!select.isConnected)return;
      select.selectedIndex=option.index;
      // Permission changes need the original trusted click, not the synthetic change below.
      if(select.dataset.appBatch!==undefined){
        if(event.isTrusted&&!select.disabled)void changeAppBatch(select);
        else select.value='';
        return;
      }
      select.dispatchEvent(new Event('input',{bubbles:true}));
      select.dispatchEvent(new Event('change',{bubbles:true}));
    });
    choices.push(choice);
    menu.append(choice);
  }
  if(!choices.length)return;
  const enabled=choices.filter(choice=>!choice.disabled);
  menu.addEventListener('keydown',event=>{
    if(event.key==='Escape'||event.key==='Tab'){
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();}
      closeFloatingSelect(true);return;
    }
    const index=enabled.indexOf(document.activeElement);
    const next={ArrowDown:Math.min(index+1,enabled.length-1),ArrowUp:Math.max(index-1,0),Home:0,End:enabled.length-1}[event.key];
    if(next!==undefined){
      event.preventDefault();enabled[next]?.focus();return;
    }
    if(event.key.length===1&&event.key!==' '&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
      const key=event.key.toLocaleLowerCase();
      [...enabled.slice(index+1),...enabled.slice(0,index+1)]
        .find(choice=>choice.textContent.trim().toLocaleLowerCase().startsWith(key))?.focus();
    }
  });
  (select.closest('dialog,.voice-call')||view).append(menu);
  floatingSelect={select,menu};
  select.setAttribute('aria-controls',menu.id);
  select.setAttribute('aria-expanded','true');
  menu.showPopover();
  positionFloatingSelect();
  if(!floatingSelect)return;
  const focus=enabled.find(choice=>choice.getAttribute('aria-selected')==='true')||enabled[0];
  if(focus){
    focus.focus({preventScroll:true});
    menu.scrollTop=Math.max(0,focus.offsetTop-(menu.clientHeight-focus.offsetHeight)/2);
  }
  else{menu.tabIndex=-1;menu.focus({preventScroll:true});}
}
function floatingSelectTarget(target){
  if(typeof HTMLElement.prototype.showPopover!=='function')return null;
  return target.closest('.phone select:not([multiple]):not(:disabled), dialog select:not([multiple]):not(:disabled), .voice-call select:not([multiple]):not(:disabled)');
}
document.addEventListener('mousedown',event=>{
  if(event.button===0&&floatingSelectTarget(event.target))event.preventDefault();
},true);
document.addEventListener('click',event=>{
  const select=floatingSelectTarget(event.target);
  if(select){
    event.preventDefault();event.stopPropagation();openFloatingSelect(select);
  }else if(floatingSelect&&!floatingSelect.menu.contains(event.target))closeFloatingSelect();
},true);
document.addEventListener('keydown',event=>{
  const select=floatingSelectTarget(event.target);
  if(select&&['Enter',' ','ArrowDown','ArrowUp'].includes(event.key)){
    event.preventDefault();event.stopPropagation();openFloatingSelect(select);
  }
},true);
document.addEventListener('scroll',event=>{
  if(floatingSelect&&event.target!==floatingSelect.menu)positionFloatingSelect();
},true);
window.addEventListener('resize',positionFloatingSelect);
window.visualViewport?.addEventListener('resize',positionFloatingSelect);
window.visualViewport?.addEventListener('scroll',positionFloatingSelect);
function closeMenus(except){
  for(const panel of document.querySelectorAll('.overflow-menu:not([hidden]),#extras:not([hidden])')){
    if(panel.id===except)continue;
    if(panel.id==='extras'){setChatExtras(panel,false);continue;}
    panel.hidden=true;
    document.querySelector('[aria-controls="'+panel.id+'"]')?.setAttribute('aria-expanded','false');
  }
}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    const panel=document.querySelector('.overflow-menu:not([hidden]),#extras:not([hidden])');
    if(panel)document.querySelector('[aria-controls="'+panel.id+'"]')?.focus();
    closeMenus();
  }
});

  return {setChatExtras,closeFloatingSelect,closeMenus,get floatingSelect(){return floatingSelect;}};
}
