function createTogether({phoneDialogs,legacyStore,state,systemLocale,systemText,localizeUI,route,messageAudio,
    speechPlayer,view,esc,pic,name,avatar,heading,headingAction,messages,save,activePartner,
    relationshipDate,saveRelationshipDate,daysTogether,field,favoriteKey,messageSavedByUser,voiceBlob,
    stopSpeech,playMessageVoice,uiIcon,voiceAddressText,voiceUpload,gardenText,gardenScreen,
    dream,togetherInvitationHTML,finishTogetherInvitation,render,uuid,imageDataUrl}){
let coupleRoleId=state.coupleDesktopRoleId||'';
let openCouplePanel='';
let togetherTab='overview',togetherDrag;
const togetherStats=['date','heat','awards'];
const togetherTabs=[['overview','概览','shopHome'],['plant','种花','togetherPlant'],['invites','亲密邀请','messages'],['awards','成就','togetherTrophy']];
function coupleData(target=coupleRoleId){
  state.couples||={};
  return state.couples[target]||={plant:{xp:0,fruit:0},keepsakes:{},quiz:null};
}


const rarityLabels={common:'普通',rare:'稀有',epic:'史诗',legendary:'传说'};
function coupleAwards(space,interaction,elapsed){
  const sent=interaction.filter(m=>m.author==='user');
  const photos=sent.filter(m=>m.photo&&m.kind!=='sticker').length;
  const stickers=sent.filter(m=>m.kind==='sticker').length;
  const texts=sent.filter(m=>m.text&&!m.kind).length;
  const records=Object.values(space.keepsakes||{});
  const plant=space.plant||{};
  const cared=space.garden?.cared||{};
  const fruit=(plant.fruit||0)+Object.values(space.garden?.journal||{}).reduce((total,entry)=>total+entry.count,0);
  return [
    ['初次聊天','💬','common',texts,1],['第一次通话','☎️','common',sent.filter(m=>m.kind==='voiceCall'||m.kind==='demoCall').length,1,'完成一次语音通话'],
    ['第一张图片','📷','common',photos,1],['第一枚表情包','🎭','common',stickers,1],
    ['第一次收藏','🔖','common',records.length,1],['第一次浇水','💧','common',Number(Boolean(plant.water||cared.water)),1],
    ['擦亮叶片','🫧','common',Number(Boolean(plant.dust||cared.dust)),1],['扶正花枝','🎀','common',Number(Boolean(plant.tie||cared.pet||cared.prune)),1],
    ['第一颗果实','🍓','rare',fruit,1],['十次聊天互动','📝','rare',texts,10],
    ['图片小相册','🖼️','rare',photos,5],['表情接力','🎨','rare',stickers,5],
    ['双方收藏','💌','rare',records.filter(item=>item.by==='both').length,1],
    ['初次默契','🧩','rare',Number(Boolean(space.quiz?.correct||space.quizSolved)),1],
    ['相伴七天','🌙','rare',elapsed,7],['果实满篮','🧺','epic',fruit,5],
    ['相伴三十天','🗓️','epic',elapsed,30],['相伴一百天','🏆','legendary',elapsed,100]
  ];
}

function couplePanel(key,label,content,headerStart=''){
  return '<dialog class="message-dialog couple-modal'+(key.startsWith('saved-')?' saved-collection':'')+'" data-couple-dialog="'+key+'" aria-label="'+label+'"><div class="sheet-handle" aria-hidden="true"></div><div class="sheet-header">'+headerStart+'<h2>'+label+'</h2><button class="sheet-close" type="button" data-action="closeCouplePanel" aria-label="关闭">×</button></div><div class="couple-section">'+content+'</div></dialog>';
}
function showCouplePanel(preserveScroll=0){
  const dialog=view.querySelector('[data-couple-dialog="'+openCouplePanel+'"]');
  if(!dialog||dialog.open)return;
  const panel=openCouplePanel;
  dialog.addEventListener('close',()=>{
    if(speechPlayer.currentSpeech&&dialog.contains(speechPlayer.currentSpeech.button))stopSpeech();
    if(!dialog.isConnected)return;
    openCouplePanel='';
    view.querySelector('[data-couple-panel="'+panel+'"]')?.focus({preventScroll:true});
  },{once:true});
  phoneDialogs.show(dialog);
  dialog.scrollTop=preserveScroll;
  const carousel=dialog.querySelector('.saved-carousel');
  if(carousel)setupSavedCarousel(carousel);
}
function openTogetherPicker(){
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog together-picker';
  dialog.setAttribute('aria-label',systemText('选择 Char'));
  dialog.innerHTML='<div class="sheet-header"><h2>选择 Char</h2><form method="dialog"><button class="sheet-close" aria-label="关闭">×</button></form></div>'+
    (state.roles.map(char=>'<button type="button" class="soft event-row" data-together-char="'+esc(char.id)+'">'+avatar(char)+'<span data-keep-language>'+esc(name(char))+'</span></button>').join('')||
      '<p>先在通讯录创建一个角色。</p>')+'<p role="status"></p>';
  let timer;
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('[data-together-char]');
    if(!button||timer)return;
    const char=state.roles.find(role=>role.id===button.dataset.togetherChar);
    if(!char)return;
    for(const choice of dialog.querySelectorAll('[data-together-char]'))choice.disabled=true;
    const status=dialog.querySelector('[role=status]');
    status.textContent=systemText('等待 Char 回复…');
    timer=setTimeout(()=>{
      if(!dialog.open||route.page!=='app'||route.appName!=='情侣空间')return;
      coupleRoleId=char.id;
      const space=coupleData();
      space.acceptedAt??=Date.now();
      state.togetherRoleId=state.coupleDesktopRoleId=char.id;
      togetherTab='overview';
      save();
      status.textContent=name(char)+' · '+systemText('已同意邀请');
      timer=setTimeout(()=>{if(dialog.open){dialog.close();render();}},450);
    },650);
  });
  dialog.addEventListener('close',()=>{clearTimeout(timer);dialog.remove();},{once:true});
  document.body.append(dialog);
  localizeUI(dialog);
  phoneDialogs.show(dialog);
}
function togetherStatOrder(space){
  return [...new Set([...(space.statOrder||[]).filter(key=>togetherStats.includes(key)),...togetherStats])];
}
function moveTogetherStat(from,to){
  if(!from||!to||from===to)return;
  const space=coupleData(),order=togetherStatOrder(space);
  const index=order.indexOf(from),destination=order.indexOf(to);
  if(index<0||destination<0)return;
  const scroll=view.querySelector('.together-body')?.scrollTop||0;
  [order[index],order[destination]]=[order[destination],order[index]];
  space.statOrder=order;
  save();
  render();
  view.querySelector('.together-body').scrollTop=scroll;
  view.querySelector('[data-together-stat="'+from+'"] .together-stat-handle')?.focus({preventScroll:true});
}
view.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('.together-stat-handle');
  if(!handle||event.button!==0||!event.isPrimary)return;
  togetherDrag={id:event.pointerId,y:event.clientY,card:handle.closest('[data-together-stat]')};
  handle.setPointerCapture(event.pointerId);
});
view.addEventListener('pointermove',event=>{
  const drag=togetherDrag;
  if(drag?.id!==event.pointerId)return;
  const offset=event.clientY-drag.y;
  if(!drag.active&&Math.abs(offset)<6)return;
  drag.active=true;
  drag.card.classList.add('together-stat-dragging');
  drag.card.style.setProperty('--together-y',offset+'px');
  drag.target?.classList.remove('together-stat-drop');
  drag.target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-together-stat]');
  drag.target?.classList.add('together-stat-drop');
});
function finishTogetherDrag(event){
  const drag=togetherDrag;
  if(drag?.id!==event.pointerId)return;
  togetherDrag=null;
  drag.card.classList.remove('together-stat-dragging');
  drag.target?.classList.remove('together-stat-drop');
  if(event.type==='pointerup'&&drag.active)moveTogetherStat(drag.card.dataset.togetherStat,drag.target?.dataset.togetherStat);
}
view.addEventListener('pointerup',finishTogetherDrag);
view.addEventListener('pointercancel',finishTogetherDrag);
view.addEventListener('lostpointercapture',finishTogetherDrag);
view.addEventListener('keydown',event=>{
  const handle=event.target.closest('.together-stat-handle');
  if(!handle||!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();
  const id=handle.closest('[data-together-stat]').dataset.togetherStat;
  const order=togetherStatOrder(coupleData());
  moveTogetherStat(id,order[order.indexOf(id)+(event.key==='ArrowDown'?1:-1)]);
});
function togetherHeat(interaction){
  const conversation=interaction.filter(message=>(!message.kind||message.kind==='togetherInvite')&&(message.text||message.photo));
  const times=conversation.map(message=>message.createdAt).filter(Number.isFinite).sort((a,b)=>a-b);
  const milliseconds=times.slice(1).reduce((total,time,index)=>{
    const gap=time-times[index];
    return total+(gap<=300000?gap:0);
  },0);
  const minutes=Math.round(milliseconds/60000);
  return {count:conversation.length,minutes,score:conversation.length*2+minutes};
}
function savedTogetherCollections(space){
  const savedPreview=item=>pic(item?.photo)?'<img alt="'+(systemLocale()==='en'?'Favorite image':'收藏图片')+'" src="'+pic(item.photo)+'">':esc(item?.text||'');
  const collections=[['user','我的收藏'],['char','Char 的收藏']].map(([owner,label])=>{
    const entries=Object.values(space.keepsakes||{}).filter(item=>item.by===owner||item.by==='both').reverse();
    if(owner==='user')entries.sort((a,b)=>(b.savedByUserAt||0)-(a.savedByUserAt||0));
    const selector='<button type="button" class="saved-person" data-couple-panel="saved-'+owner+'" aria-haspopup="dialog" aria-label="'+esc(systemText(label))+'">'+
      '<span class="saved-person-preview" data-keep-language>'+savedPreview(entries[0])+'</span></button>';
    const cards=entries.map((item,index)=>{
      const slide=' data-saved-slide'+(index?' hidden':'');
      if(owner==='user')return '<article class="saved-entry"'+slide+'><div class="saved-face" data-keep-language>'+savedPreview(item)+
        (item.audio?.base64?'<button type="button" class="soft" aria-pressed="false" data-saved-voice="'+esc(item.id)+'">'+
          voiceAddressText('播放录音','Play audio')+'</button>':'')+'</div>'+
        '<details><summary>我的评价</summary><form data-keepsake-note="'+esc(item.id)+'">'+field('我的评价','note',item.userNote,'textarea')+
        '<button class="soft">保存评价</button></form></details></article>';
      return '<button type="button" class="saved-entry saved-flip"'+slide+' data-keepsake-flip="'+esc(item.id)+'" aria-pressed="false">'+
        '<span class="saved-flip-inner"><span class="saved-face saved-front"><span data-keep-language>'+esc(item.text)+'</span><small>点按翻面查看评语</small></span>'+
        '<span class="saved-face saved-back" aria-hidden="true"><strong>Char 的评语</strong><span data-comment-text data-keep-language>'+esc(item.charNote||'')+'</span>'+
        '<small>点按返回原消息</small></span></span></button>';
    }).join('');
    const navigation=entries.length>1?'<div class="saved-carousel-nav">'+
      '<button type="button" class="soft" data-saved-step="-1" aria-label="上一条收藏" disabled>‹</button>'+
      '<small data-saved-position aria-live="polite">1 / '+entries.length+'</small>'+
      '<button type="button" class="soft" data-saved-step="1" aria-label="下一条收藏">›</button></div>':'';
    const content=cards?'<div class="saved-carousel">'+cards+navigation+'</div>':'<p class="muted">还没有收藏。</p>';
    return {selector,panel:couplePanel('saved-'+owner,label,content)};
  });
  return '<section class="together-saved"><h2>聊天收藏</h2><div class="together-saved-grid">'+collections.map(item=>item.selector).join('')+
    '</div></section>'+collections.map(item=>item.panel).join('');
}
function setupSavedCarousel(carousel){
  if(carousel.dataset.bound)return;
  for(const button of carousel.querySelectorAll('[data-saved-voice]')){
    const item=coupleData().keepsakes[button.dataset.savedVoice];
    if(!item?.audio)continue;
    const clip={kind:'voiceMessage',recording:item.audio};
    button.addEventListener('click',()=>playMessageVoice(button,clip));
  }
  const slides=[...carousel.querySelectorAll('[data-saved-slide]')];
  if(slides.length<2)return;
  carousel.dataset.bound='true';
  const previous=carousel.querySelector('[data-saved-step="-1"]');
  const next=carousel.querySelector('[data-saved-step="1"]');
  let index=0,gesture;
  function move(direction){
    const destination=Math.max(0,Math.min(index+direction,slides.length-1));
    if(destination===index)return;
    const focused=slides[index].contains(document.activeElement);
    if(speechPlayer.currentSpeech&&slides[index].contains(speechPlayer.currentSpeech.button))stopSpeech();
    slides[index].hidden=true;
    index=destination;
    const slide=slides[index];
    slide.hidden=false;
    previous.disabled=index===0;
    next.disabled=index===slides.length-1;
    carousel.querySelector('[data-saved-position]').textContent=(index+1)+' / '+slides.length;
    if(state.settings.interfaceMotion!==false&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      slide.animate([{opacity:.45,transform:'translateX('+(direction*18)+'px)'},{opacity:1,transform:'none'}],{duration:180,easing:'ease-out'});
    }
    if(focused) (slide.matches('button')?slide:slide.querySelector('summary'))?.focus({preventScroll:true});
  }
  previous.addEventListener('click',()=>move(-1));
  next.addEventListener('click',()=>move(1));
  carousel.addEventListener('keydown',event=>{
    if(event.target.closest('input,textarea,select')||!['ArrowLeft','ArrowRight'].includes(event.key))return;
    event.preventDefault();
    move(event.key==='ArrowRight'?1:-1);
  });
  carousel.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0||!event.target.closest('[data-saved-slide]')||event.target.closest('input,textarea,select,summary'))return;
    gesture={id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  carousel.addEventListener('pointermove',event=>{
    if(gesture?.id!==event.pointerId||gesture.active)return;
    const x=Math.abs(event.clientX-gesture.x),y=Math.abs(event.clientY-gesture.y);
    if(y>12&&y>=x){gesture=null;return;}
    if(x>12&&x>y*1.4){gesture.active=true;carousel.setPointerCapture(event.pointerId);}
  });
  carousel.addEventListener('pointerup',event=>{
    if(gesture?.id!==event.pointerId)return;
    const {x,y,active}=gesture;
    gesture=null;
    const delta=event.clientX-x;
    if(active&&Math.abs(delta)>=42&&Math.abs(delta)>Math.abs(event.clientY-y)*1.4)move(delta<0?1:-1);
  });
  carousel.addEventListener('pointercancel',()=>{gesture=null;});
  carousel.addEventListener('lostpointercapture',()=>{gesture=null;});
}
function flipTogetherKeepsake(button){
  const item=coupleData().keepsakes[button.dataset.keepsakeFlip];
  if(!item||!['char','both'].includes(item.by))return;
  const show=button.getAttribute('aria-pressed')!=='true';
  if(show)button.querySelector('[data-comment-text]').textContent=item.charNote||
    '看到「'+Array.from((item.text||'').trim()).slice(0,28).join('')+'」这句，我想把当时的心情也留在这里。';
  button.setAttribute('aria-pressed',String(show));
  button.querySelector('.saved-front').setAttribute('aria-hidden',String(show));
  button.querySelector('.saved-back').setAttribute('aria-hidden',String(!show));
}
function coupleScreen(){
  const char=activePartner();
  if(!char)return heading('情侣空间')+
    '<div class="together-intro"><button type="button" class="together-start" data-action="startTogether">开启 Now</button></div>';
  coupleRoleId=char.id;
  const space=coupleData();
  if(togetherTab==='plant')return gardenScreen(space,char);

  const interaction=messages(coupleRoleId);
  const elapsed=daysTogether();
  const awards=coupleAwards(space,interaction,elapsed);
  const unlocked=awards.filter(([, , ,count,goal])=>count>=goal).length;
  const heat=togetherHeat(interaction);
  const stats={
    date:['纪念日',relationshipDate(state,char.id)||'—',systemText('相伴 '+elapsed+' 天 · 与日历同步')],
    heat:['热度',heat.score,systemLocale()==='en'?heat.count+' messages · ~'+heat.minutes+' min':heat.count+' 条消息 · 约 '+heat.minutes+' 分钟'],
    awards:['成就',unlocked+' / '+awards.length,systemText('已解锁成就')]
  };
  const statsHTML=togetherStatOrder(space).map(key=>{
    const [title,value,description]=stats[key];
    return '<article class="together-stat" data-together-stat="'+key+'"><div class="row"><h2>'+title+'</h2>'+
      '<button type="button" class="together-stat-handle" aria-label="'+esc(systemText('调整'+title+'位置，使用方向键'))+'">⋮⋮</button></div>'+
      '<strong class="together-number">'+esc(value)+'</strong><small>'+esc(description)+'</small>'+
      (key==='date'?'<button type="button" class="link" data-couple-panel="date">'+gardenText('编辑','Edit')+'</button>':'')+'</article>';
  }).join('');
  const overview='<div class="together-stats">'+statsHTML+savedTogetherCollections(space)+'</div>'+
    couplePanel('date','我们的纪念日','<form id="dateForm" data-partner="'+esc(char.id)+'">'+field('纪念日','date',relationshipDate(state,char.id),'date')+'<button class="soft">保存</button></form>');
  const achievements='<section class="together-section"><div class="together-block"><h2>已解锁成就</h2><strong class="together-number">'+unlocked+' / '+awards.length+'</strong><div class="together-badges" aria-hidden="true">'+
    awards.map(([, , ,count,goal])=>'<span class="'+(count>=goal?'unlocked':'')+'">'+(count>=goal?'✓':'·')+'</span>').join('')+'</div></div>'+
    '<div class="badge-grid together-award-list">'+awards.map(([label,art,rarity,count,goal,hint])=>'<article class="achievement-badge rarity-'+rarity+(count<goal?' locked':'')+'"><span class="badge-art" aria-hidden="true">'+art+'</span><b>'+label+'</b><small>'+systemText(rarityLabels[rarity])+' · '+(count>=goal?systemText('已解锁'):Math.min(count,goal)+' / '+goal)+'</small>'+(hint?'<small>'+hint+'</small>':'')+'</article>').join('')+'</div></section>';
  const content=togetherTab==='plant'?gardenScreen(space,char):togetherTab==='invites'?togetherInvitationHTML(space,char):togetherTab==='awards'?achievements:overview;
  const user=state.user||{name:'User'};
  return headingAction('情侣空间','<button type="button" class="soft icon-key heading-end" data-action="startTogether" aria-label="选择 Char">'+uiIcon('me')+'</button>')+
    (togetherTab==='overview'?'<section class="together-pair"><div class="together-names" data-keep-language><span>'+esc(name(char))+'</span><span>'+esc(user.name||user.nickname||'User')+'</span></div>'+
    '<div class="together-avatars">'+avatar(char)+avatar(user)+'</div></section>':'')+'<div class="together-body">'+content+'</div>'+
    '<nav class="together-nav" aria-label="情侣空间导航">'+togetherTabs.map(([id,label,icon])=>'<button type="button" data-together-tab="'+id+'"'+(togetherTab===id?' aria-current="page"':'')+'>'+
      (id==='plant'&&space.garden?.dream?.invite?dream.inviteIcon():uiIcon(icon))+'<span>'+label+'</span></button>').join('')+'</nav>';
}
async function voiceSnapshot(blob){
  const {mime,audio}=await voiceUpload(blob,new AbortController().signal);
  return {mime,base64:audio};
}
async function saveMessageVoice(message,blob){
  if(!message.savedVoice){
    const {text,attemptId}=message;
    const audio=message.recording||message.generatedVoice?null:await voiceSnapshot(blob);
    if(message.revoked||!state.messages.includes(message)||message.text!==text||message.attemptId!==attemptId)throw Error('request_cancelled');
    message.savedVoice=audio?{audio}:true;
    if(!await save()){
      delete message.savedVoice;
      throw Error(voiceAddressText('未能保存语音。','Could not save the audio.'));
    }
  }
  await legacyStore.rememberMedia?.(message,null,blob);
}
async function toggleCoupleMessage(message,part){
  const sourceId=message.id||(message.id=uuid());
  const id=favoriteKey(message,part);
  const selectedPhoto=()=>message.attachments?.[part]?.photo??message.photo;
  const sourcePhoto=selectedPhoto();
  const records=coupleData(message.role).keepsakes;
  const record=records[id];
  const previous=record&&{...record};
  const saved=!messageSavedByUser(message,part);
  let picture,voice;
  if(saved){
    const {role,text,attemptId,recording,generatedVoice,savedVoice}=message;
    const clip=recording||generatedVoice||savedVoice?.audio;
    const bytes=clip?.base64,mime=clip?.mime,cached=messageAudio.get(message);
    const current=()=>state.messages.includes(message)&&!message.revoked&&message.id===sourceId&&message.role===role&&
      message.text===text&&message.attemptId===attemptId&&selectedPhoto()===sourcePhoto&&favoriteKey(message,part)===id&&
      message.recording===recording&&message.generatedVoice===generatedVoice&&message.savedVoice===savedVoice&&
      (recording||generatedVoice||savedVoice?.audio)===clip&&clip?.base64===bytes&&clip?.mime===mime&&
      cached===messageAudio.get(message)&&records[id]===record&&coupleData(role).keepsakes===records;
    if(!current())return;
    let photo=sourcePhoto;
    if(/^(?:snow-phone|nellie)-media:[a-f0-9]{64}$/.test(photo)){
      // The gallery needs its own media reference when the chat picture changes.
      try{
        picture=await legacyStore.media.blob(photo);
        photo=await imageDataUrl(picture);
        if(!pic(photo)||!current())return;
      }catch{return;}
    }
    let snapshot;
    try{
      if(clip)voice=await voiceBlob(message);
      else if(cached)voice=await cached.audio;
      if(!current())return;
      if(voice)snapshot=await voiceSnapshot(voice);
      if(!current())return;
    }catch{return;}
    if(record){record.by='both';record.savedByUserAt=Date.now();}
    else records[id]={id,text:(message.attachments?.[part]?.photo?message.bubbleParts?.[part]:undefined)??message.text??'',by:'user',savedByUserAt:Date.now()};
    if(photo){
      records[id].photo=photo;
      if(id!==sourceId)records[id].photoSourceId=sourceId;
    }
    if(snapshot){
      records[id].audio=snapshot;
      if(message.attemptId)records[id].sourceAttempt=message.attemptId;
    }
  }else if(record.by==='both'){
    record.by='char';
    delete record.savedByUserAt;
  }else delete records[id];
  if(!await save()){
    if(previous)records[id]=previous;
    else delete records[id];
    return;
  }
  if(saved&&legacyStore.rememberMedia){
    if(!picture&&pic(sourcePhoto)&&sourcePhoto.startsWith('data:')){
      const [data,body]=sourcePhoto.split(',');
      picture=new Blob([Uint8Array.from(atob(body),c=>c.charCodeAt(0))],{type:data.slice(5,data.indexOf(';'))});
    }
    await legacyStore.rememberMedia({id,role:message.role},picture,voice,true);
  }
  return saved;
}
function clickTogether(b,action){
  if(b.dataset.dream){dream.click(b);return;}
  if(action==='startTogether'){openTogetherPicker();return;}
  if(b.dataset.togetherTab&&togetherTabs.some(([key])=>key===b.dataset.togetherTab)){
    togetherTab=b.dataset.togetherTab;render();
    // Use the tab gesture while the browser still permits audio playback.
    if(togetherTab==='plant')dream.enter();
    view.querySelector('[data-together-tab="'+togetherTab+'"]')?.focus({preventScroll:true});
    return;
  }
  if(b.dataset.togetherGuess!==undefined){
    const char=state.roles.find(role=>role.id===state.togetherRoleId);
    const invitation=char&&state.couples?.[char.id]?.invitation;
    const guess=Number(b.dataset.togetherGuess);
    if(invitation?.kind==='guess'&&Number.isInteger(guess)&&invitation.options[guess])finishTogetherInvitation(char,invitation,{guess});
    return;
  }
  if(b.dataset.couplePanel){openCouplePanel=b.dataset.couplePanel;showCouplePanel();return;}
  if(action==='closeCouplePanel'){b.closest('dialog').close();return;}
  if(b.dataset.keepsakeFlip){flipTogetherKeepsake(b);return;}
  return false;
}
async function submitKeepsake(f,data){
    if(f.dataset.keepsakeNote){
      const item=coupleData().keepsakes[f.dataset.keepsakeNote];
      if(item){item.userNote=data.get('note').trim();save();}
      f.querySelector('button').textContent='已保存';return;
    }
    if(f.id==='dateForm'){
      if(route.appName==='情侣空间'&&await saveRelationshipDate(f.dataset.partner,activePartner()?.id,data.get('date')))render();
      return;
    }
}

function closeCouplePanel(){openCouplePanel='';}

function readCoupleScroll(){
  return openCouplePanel?(view.querySelector('.couple-modal[open]')?.scrollTop||0):0;
}
function restoreCouplePanel(coupleScroll){
  if(route.page==='app'&&route.appName==='情侣空间'&&openCouplePanel)showCouplePanel(coupleScroll);
}

  return {readCoupleScroll,restoreCouplePanel,closeCouplePanel,coupleAwards,couplePanel,showCouplePanel,togetherHeat,coupleScreen,saveMessageVoice,
    toggleCoupleMessage,clickTogether,submitKeepsake,get coupleRoleId(){return coupleRoleId;},
    set coupleRoleId(value){coupleRoleId=value;},
    get openCouplePanel(){return openCouplePanel;},
    get togetherTab(){return togetherTab;}};
}
