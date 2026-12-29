/* global createDesktopLayout */
function createHome({phoneDialogs,state,apps,systemLocale,systemText,view,esc,role,name,avatar,button,heading,
    visibleInChat,save,localDay,peekClock,accountMode,habitButton,activePartner,daysTogether,
    desktopNotePreview,refreshPlannedDesktopNote,quoteText,uiIcon,voiceAddressText,gardenText,
    refreshDailyInvitation,hideDesktopIconEdit,shopDate,render,desktopCardHeight},linked){
// A desktop shortcut is not a grant to inspect another app.
const desktopApps=apps.filter(([label])=>label!=='钱包');
if(accountMode)desktopApps.push(['感知','<path d="M3 9a9.5 9.5 0 0 1 18 0M3 16a9.6 9.6 0 0 0 18 0M1.5 12.7h6l3-6 3 10.5 3-5.2h6"/>']);
const habitWidgets={
  'habit-water':{label:'喝水',goal:8,unit:'杯',icon:'M48 0C35 18 12 42 12 63a36 36 0 0 0 72 0C84 42 61 18 48 0Z'},
  'habit-meals':{label:'三餐',goal:3,unit:'餐',icon:'M14 3h7v25h6V3h7v25h6V3h7v26c0 10-5 17-13 20v43h-8V49c-8-3-12-10-12-20ZM70 3h9v89h-8V57H57V34c0-17 4-26 13-31Z'},
  'habit-steps':{label:'步数',goal:10000,unit:'步',icon:'M31 4c-10 0-15 9-17 19-2 11 0 23 7 29 6 5 15 3 20-4 7-11 6-29 1-38C39 6 35 4 31 4ZM25 61l15-4 4 12c2 7-2 14-8 15-7 2-13-2-14-9ZM69 17c10 0 15 9 17 19 2 11 0 23-7 29-6 5-15 3-20-4-7-11-6-29-1-38 3-4 7-6 11-6ZM75 74l-15-4-4 12c-2 7 2 14 8 15 7 2 13-2 14-9Z'}
};
const habitIds=Object.keys(habitWidgets);
const {desktopRows,desktopPageStart,desktopPageFor,desktopLayout,habitRing}=createDesktopLayout(desktopApps,habitIds);
let desktopPage=0;
let desktopSlide='';
let desktopBoardStatus='';
function changeDesktopPage(direction,allowNew=false){
  const {count}=desktopLayout(state),next=desktopPage+direction;
  if(next<0||(next>=count&&!allowNew))return;
  if(next>=count){state.desktopPageCount=next+1;save();}
  desktopPage=next;
  desktopSlide=direction>0?'next':'previous';
  render();
  view.scrollTop=0;
}
function saveDesktopOrder(order){
  state.appOrder=order;
  state.desktopLayoutVersion=5;
  save();
}
function desktopGraphic(label,style=state.appIconStyles?.[label]){
  const [,paths]=desktopApps.find(([name])=>name===label);
  const shape=['rounded','circle','square'].includes(style?.shape)?style.shape:'rounded';
  const tone=['light','dark','outline'].includes(style?.tone)?style.tone:label==='感知'?'dark':'light';
  return '<span class="desktop-app-icon" aria-hidden="true" data-shape="'+shape+'" data-tone="'+tone+'">'+
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+paths+'</svg></span>';
}
function editDesktopIcon(label){
  if(!desktopApps.some(([name])=>name===label)||document.querySelector('.desktop-icon-editor[open]'))return;
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog desktop-icon-editor';
  dialog.setAttribute('aria-label','编辑 '+label+' 图标');
  const preview=desktopGraphic(label);
  const {slots,count}=desktopLayout(state), firstPage=desktopPageFor(slots.indexOf(label));
  const pages=Array.from({length:count},(_,page)=>{
    const space=slots.slice(desktopPageStart(page),desktopPageStart(page+1)).includes(null);
    return '<option value="'+page+'" '+(page===firstPage?'selected':space?'':'disabled')+'>第 '+(page+1)+' 页</option>';
  }).join('');
  dialog.innerHTML='<form><h2>编辑图标</h2><div class="desktop-icon-preview"><div class="app">'+preview+esc(label)+'</div></div>'+
    '<label class="line">形状<select name="shape"><option value="rounded">圆角</option><option value="circle">圆形</option><option value="square">方形</option></select></label>'+
    '<label class="line">黑白样式<select name="tone"><option value="light">白底黑线</option><option value="dark">黑底白线</option><option value="outline">透明底黑线</option></select></label>'+
    '<label class="line">桌面页<select name="desktopPage">'+pages+'</select></label>'+
    '<div class="icon-editor-actions"><button type="button" class="soft" data-icon-reset>恢复默认</button><button type="button" class="soft" data-icon-cancel>取消</button><button class="primary">保存</button></div></form>';
  const form=dialog.querySelector('form');
  const icon=dialog.querySelector('.desktop-app-icon');
  form.elements.shape.value=icon.dataset.shape;
  form.elements.tone.value=icon.dataset.tone;
  const update=()=>{
    icon.dataset.shape=form.elements.shape.value;
    icon.dataset.tone=form.elements.tone.value;
  };
  form.addEventListener('change',update);
  form.querySelector('[data-icon-reset]').addEventListener('click',()=>{
    form.elements.shape.value='rounded';form.elements.tone.value=label==='感知'?'dark':'light';update();
  });
  form.querySelector('[data-icon-cancel]').addEventListener('click',()=>dialog.close());
  form.addEventListener('submit',event=>{
    event.preventDefault();
    (state.appIconStyles??={})[label]={shape:form.elements.shape.value,tone:form.elements.tone.value};
    const destination=Number(form.elements.desktopPage.value);
    if(destination!==firstPage){
      const start=desktopPageStart(destination);
      const empty=slots.slice(start,desktopPageStart(destination+1)).indexOf(null);
      if(empty>=0){slots[slots.indexOf(label)]=null;slots[start+empty]=label;desktopPage=destination;}
    }
    saveDesktopOrder(slots);
    dialog.close();
    render();
    view.querySelector('[data-desktop-app="'+CSS.escape(label)+'"]')?.focus({preventScroll:true});
  });
  dialog.addEventListener('close',()=>{
    dialog.remove();
    hideDesktopIconEdit();
    view.querySelector('[data-desktop-app="'+CSS.escape(label)+'"]')?.focus({preventScroll:true});
  });
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function desktopCardOrder(){
  const ids=['ourDays','recent','board'];
  if(!state.cards?.includes('ourDays'))return ids;
  return [...new Set([...state.cards.filter(id=>ids.includes(id)),...ids])];
}
function desktopChar(){
  return state.roles.find(char=>char.id===(linked.togetherSpace.coupleRoleId||state.coupleDesktopRoleId))||role()||state.roles[0];
}
function recentDialogue(text){
  const lines=text.trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const quoted=text.match(/「[^「」]+」|『[^『』]+』|“[^“”]+”|"[^"\n]+"/gu)?.at(-1);
  const line=quoted?quoted.slice(1,-1).trim():lines.at(-1);
  if(!line)return '';
  const sentence=Array.from(new Intl.Segmenter('zh',{granularity:'sentence'}).segment(line)).at(-1).segment.trim();
  return quoted?quoted[0]+sentence+quoted.at(-1):sentence;
}
function desktopCards(){
  const roles=new Map(state.roles.map(r=>[r.id,r]));
  let latest;
  for(const message of state.messages){
    if((message.author!=='char'&&message.author!=='assistant')||!roles.has(message.role)||message.revoked||!visibleInChat(message))continue;
    if(!(typeof message.text==='string'&&message.text.trim()||message.photo||message.recording||message.generatedVoice))continue;
    if(!latest||(message.createdAt||0)>=(latest.createdAt||0))latest=message;
  }
  const recent=roles.get(latest?.role), preview=latest?recentDialogue(quoteText(latest)):'';
  const char=activePartner(), user=state.user||{name:'User'};
  const userName=user.name||user.nickname||'User';
  const cards={
    ourDays:['Our Days','情侣空间',char?'<div class="our-days"><div class="our-days-person">'+avatar(char)+'<b>'+esc(name(char))+'</b></div>'+
      '<div class="our-days-count"><strong>'+esc(daysTogether())+'</strong><small>相伴天数</small></div>'+
      '<div class="our-days-person">'+avatar(user)+'<b>'+esc(userName)+'</b></div></div>':'<div class="our-days-count our-days-empty" data-keep-language>Not yet</div>'],
    recent:['最近消息',recent?'chat':'messages','<div class="row hero">'+(recent?'<span class="recent-name" data-keep-language>'+esc(recent.name||'Char')+'</span>'+voiceAddressText('：',': '):'')+'<p'+(latest?.text?' data-keep-language':'')+'>'+esc(preview||'打开通讯开始聊天')+'</p></div>',recent],
    board:['留言板','desktopBoard',desktopNotePreview()]
  };
  return '<div class="desktop-cards">'+desktopCardOrder().map(id=>{
    const [title,target,content,r]=cards[id];
    return '<article class="glass card" data-card="'+id+'" style="--card-height:'+(id==='recent'?0:desktopCardHeight(id))+'px"><div class="row card-heading" tabindex="0" role="group" aria-label="调整'+title+'位置，使用方向键">'+button(title,target,id==='board'?'link card-title':'link').replace('type="button"',r?'type="button" data-role="'+esc(r.id)+'"':'type="button"')+'</div><div class="desktop-card-content">'+content+'</div>'+(id==='recent'?'':'<button type="button" class="card-resize" aria-label="'+(systemLocale()==='en'?'Resize card':'调整卡片高度')+'" title="'+(systemLocale()==='en'?'Drag to resize':'拖动调整高度')+'"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 13 3M3 8v5h5M8 3h5v5"/></svg></button>')+'</article>';
  }).join('')+'</div>';
}
function home({slots,count}){
  linked.habitsApi.habitDisplayDay=localDay();
  desktopPage=Math.min(desktopPage,count-1);
  const pageStart=desktopPageStart(desktopPage);
  const visible=slots.slice(pageStart,desktopPageStart(desktopPage+1));
  const widgets=desktopPage===0?desktopCards():'';
  const clock=desktopPage===0?'<div class="clock"><strong id="clock"></strong><span id="today" class="pill"></span></div>':'';
  return clock+widgets+'<section class="desktop-application-space" style="--desktop-rows:'+desktopRows+'" tabindex="0" aria-label="滑动切换桌面页"><div class="apps" aria-label="桌面应用">'+visible.map((label,index)=>{
    if(habitIds.includes(label))return '<div class="desktop-slot" data-app-slot="'+(pageStart+index)+'">'+habitButton(label)+'</div>';
    const target=label==='感知'?'sense':label;
    const app=label?button(desktopGraphic(label)+'<span class="desktop-app-label">'+esc(label==='游戏大厅'?'游戏':label)+'</span>',target,'app').replace('data-go=','data-desktop-app="'+esc(label)+'" data-go='):'';
    const editLabel=systemLocale()==='en'?'Edit '+systemText(label)+' icon':'编辑 '+label+' 图标';
    const edit=label?'<button type="button" class="desktop-icon-edit" data-icon-edit="'+esc(label)+'" aria-label="'+esc(editLabel)+'" hidden>'+uiIcon('pencil')+'</button>':'';
    return '<div class="desktop-slot" data-app-slot="'+(pageStart+index)+'">'+app+edit+'</div>';
  }).join('')+'</div></section>';
}
function desktopBoard(){
  const char=desktopChar(), notes=state.desktopNotes||[],plan=state.desktopNotePlan;
  const now=new Date(),day=localDay(now);
  const count=notes.filter(note=>localDay(new Date(note.createdAt))===day).length;
  const published=count>0;
  const planned=!published&&plan?.day===day;
  const pending=planned&&plan.text&&plan.minute<=now.getHours()*60+now.getMinutes();
  const label=published?(accountMode?gardenText('今日留言 ','Notes today ')+count+' / 2':gardenText('今日已留言','Posted today')):pending?(accountMode?gardenText('留言待发布','Note pending'):gardenText('确认发布','Publish note')):
    planned&&!plan.text?gardenText('留言生成结果未确认','Note generation unconfirmed'):
    planned?gardenText('计划发布于 ','Scheduled for ')+peekClock(new Date(now.setHours(0,plan.minute))):gardenText('今日还没有留言','No notes today');
  return heading('留言板')+'<div class="desktop-board"><section class="glass card"><div class="row hero">'+avatar(char)+
    '<strong>'+esc(char?name(char):'暂无角色')+'</strong></div>'+
    (accountMode||!planned?'<span>'+esc(accountMode&&!published&&!planned?gardenText('今日留言 0 / 2','Notes today 0 / 2'):label)+'</span>':
      '<button type="button" class="primary" data-action="desktopNote" '+(!char||published||planned&&!pending?'disabled':'')+'>'+label+'</button>')+(pending?'<p data-keep-language>'+esc(plan.text)+'</p>':'')+'<p role="status">'+esc(desktopBoardStatus)+'</p></section>'+
    (notes.map(note=>'<article class="glass card"><small>'+esc(note.author)+' · '+esc(shopDate(note.createdAt))+'</small><p>'+esc(note.text)+'</p></article>').join('')||
      '<p class="muted">还没有留言。</p>')+'</div>';
}
function clickHome(b,action){
  if(b.dataset.iconEdit){editDesktopIcon(b.dataset.iconEdit);return;}
  if(b.dataset.desktopPage){
    const next=Number(b.dataset.desktopPage);
    if(Number.isInteger(next))changeDesktopPage(next-desktopPage);
    return;
  }
  if(action==='desktopNote'){
    if(!accountMode&&state.desktopNotePlan?.day===localDay()&&state.desktopNotePlan.text)void refreshPlannedDesktopNote(Date.now());
    return;
  }
  if(action==='requestInvitation'){void refreshDailyInvitation();return;}
  return false;
}

function desktopSnapshot(){return desktopLayout(state);}
function mountPagination(desktop){
  view.classList.toggle('desktop-app-page',Boolean(desktop)&&desktopPage>0);
  if(desktop&&desktopSlide)view.classList.add('desktop-slide-'+desktopSlide);
  const pagination=document.querySelector('#desktopPagination');
  pagination.hidden=!desktop;
  pagination.innerHTML=desktop?Array.from({length:desktop.count},(_,index)=>{
    const label=systemLocale()==='en'?'Page '+(index+1):'第 '+(index+1)+' 页';
    return '<button type="button" data-desktop-page="'+index+'" aria-label="'+label+'"'+(index===desktopPage?' aria-current="page"':'')+'></button>';
  }).join(''):'';
  if(desktop)desktopSlide='';
}

  return {desktopSnapshot,mountPagination,habitWidgets,habitIds,desktopPageStart,desktopPageFor,desktopLayout,habitRing,
    changeDesktopPage,saveDesktopOrder,editDesktopIcon,desktopCardOrder,desktopChar,home,
    desktopBoard,clickHome,get desktopPage(){return desktopPage;},
    set desktopPage(value){desktopPage=value;},get desktopSlide(){return desktopSlide;},
    set desktopSlide(value){desktopSlide=value;},
    get desktopBoardStatus(){return desktopBoardStatus;},
    set desktopBoardStatus(value){desktopBoardStatus=value;}};
}
