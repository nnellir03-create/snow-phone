function createDiary({phoneDialogs,systemText,esc,role,name,modelConversation,localDay,accountMode,
    orderedDiaries,dailyUnknown,dailyPending,dailyDates,dailyMaterial,dailyHistory,
    requestCharacterDaily,uiIcon,voiceAddressText}){
function dailyFeedback(status){
  const labels={
    offline:['请联网后重试。','Reconnect to try again.'],
    disabled:['当前角色没有生成权限。','Generation is disabled for this character.'],
    invalid_schedule:['日程格式不完整，未保存。','The schedule was incomplete and was not saved.'],
    no_history:['没有可用的对话。','No eligible conversation.'],
    missing_key:['请先在本设备配置文字模型。','Set up a text model on this device first.'],
    too_long:['对话超过模型可用的上下文长度，已停止生成。','No complete conversation turn fits in the available context. Generation stopped.'],
    running:['正在生成，请稍后查看。','Generation is already in progress.'],
    unknown:['上次请求可能已消耗额度，请确认后再重试。','The last request may have used quota. Confirm before retrying.'],
    unsaved:['生成成功，尚未保存。请重试保存。','Generated but not saved. Retry saving.'],
    unconfirmed:['保存回执未确认，请刷新查看。','Save unconfirmed. Refresh to check.'],
    changed:['资料或权限已变化，请刷新后查看。','The data or permissions changed. Refresh to check.'],
    saved:['已在其他页面保存，请刷新查看。','Saved elsewhere. Refresh to view.']
  };
  return voiceAddressText(...(labels[status]||['生成未完成，请稍后重试。','Generation did not finish. Try again later.']));
}
async function writeDailyManually(char,kind,day){
  const key=JSON.stringify([char.id,kind,day]);
  const retry=dailyUnknown.has(key);
  if(retry&&!await phoneDialogs.confirm(voiceAddressText('上次请求可能已消耗额度。确认再次请求？','The last request may have consumed quota. Retry?')))
    return {status:'unknown'};
  return requestCharacterDaily(char,kind,day,'manual',undefined,undefined,retry);
}
function openCharacterDiary(day){
  const char=role(),t=voiceAddressText,dialog=document.createElement('dialog');
  const canPick=accountMode&&!globalThis.SnowPhoneModelClient?.dailyManaged?.includes('diary');
  const navigate=canPick||orderedDiaries(char).length>1;
  let selected=day||orderedDiaries(char).at(-1)?.day||dailyDates(new Date()).diary;
  let writing=false,gesture;
  dialog.className='character-diary';
  dialog.setAttribute('aria-label',systemText('日记'));
  dialog.innerHTML='<header class="diary-head">'+uiIcon('diaryBook')+'<strong>'+esc(systemText('日记'))+'</strong>'+
    '<small data-keep-language>'+esc(name(char))+'</small><button type="button" data-diary-close aria-label="'+t('关闭','Close')+'" autofocus>×</button></header>'+
    '<div class="diary-tools"><label class="diary-date"><time data-keep-language></time>'+
    (canPick?uiIcon('diaryDate')+'<input type="date" data-diary-date aria-label="'+t('选择日记日期','Choose diary date')+'">':'')+'</label>'+
    (canPick?'<button type="button" data-diary-missing>'+uiIcon('pencil')+t('补写往日','Fill a gap')+'</button>':'')+'</div>'+
    '<section class="diary-page" data-diary-page aria-live="polite" tabindex="0"></section>'+
    (navigate?'<nav class="diary-nav" aria-label="'+t('翻阅日记','Browse entries')+'">'+
      '<button type="button" data-diary-previous><span aria-hidden="true">‹</span>'+t('上一篇','Previous')+'</button>'+
      '<output></output><button type="button" data-diary-next>'+t('下一篇','Next')+'<span aria-hidden="true">›</span></button></nav>':'');
  const find=selector=>dialog.querySelector(selector);
  const sheet=find('[data-diary-page]'),picker=find('[data-diary-date]'),missing=find('[data-diary-missing]');
  const previous=find('[data-diary-previous]'),next=find('[data-diary-next]');
  const adjacent=step=>{
    const list=orderedDiaries(char);
    return step<0?list.findLast(entry=>entry.day<selected):list.find(entry=>entry.day>selected);
  };
  function show(date,feedback=''){
    if(writing||!date)return;
    selected=date;
    const list=orderedDiaries(char),entry=list.find(item=>item.day===date);
    const key=JSON.stringify([char.id,'diary',date]);
    find('time').textContent=date;
    find('time').dateTime=date;
    if(picker){
      picker.max=localDay();
      picker.value=date;
      missing.hidden=!entry||!char.permissions?.[12];
    }
    if(navigate){
      previous.disabled=!adjacent(-1);
      next.disabled=!adjacent(1);
      find('output').textContent=entry?(list.indexOf(entry)+1)+' / '+list.length:t('未写','No entry');
    }
    sheet.classList.toggle('empty',!entry);
    sheet.scrollTop=0;
    if(entry){
      sheet.innerHTML='<p data-keep-language>'+esc(entry.text)+'</p>';
      return;
    }
    const enabled=canPick&&char.permissions?.[12]===true&&date<=localDay();
    const material=enabled&&dailyHistory(char,'diary',date,new Date()).length>0;
    const info=!canPick?t('暂无角色日记。','No entries yet.'):
      !enabled?t('请先在角色权限中开启「后台写日记」。','Enable diary generation in character permissions first.'):
      !material?t('这一天没有可用于补写的对话。点击日期可选择其他日子。','No eligible conversation on this date. Choose another date above.'):
      dailyUnknown.has(key)?dailyFeedback('unknown'):dailyPending.has(key)?dailyFeedback('unsaved'):
      t('这一天还没有日记。补写会使用当天的对话，消耗模型额度。','No entry yet. Writing uses this day’s conversation and model quota.');
    sheet.innerHTML='<p role="status">'+esc(feedback||info)+'</p>'+
      (material?'<button type="button" class="primary" data-diary-write>'+uiIcon('pencil')+
        (dailyPending.has(key)?t('重试保存','Retry saving'):dailyUnknown.has(key)?t('手动重试','Retry manually'):t('补写这天的日记','Write this entry'))+'</button>':'');
  }
  function turn(step){
    const target=adjacent(step);
    if(target&&!writing)show(target.day);
  }
  if(picker){
    picker.onchange=()=>picker.value&&picker.validity.valid?show(picker.value):picker.value=selected;
    missing.onclick=()=>{
      const saved=new Set(orderedDiaries(char).map(entry=>entry.day));
      const now=new Date(),today=localDay(now);
      const turn=modelConversation(char.id).findLast(item=>{
        if(!dailyMaterial(char,item,now))return false;
        const date=localDay(new Date(item.createdAt));
        return date<today&&!saved.has(date);
      });
      const target=turn&&localDay(new Date(turn.createdAt));
      if(target)show(target);
      else if(!saved.has(today))show(today);
      else if(picker.showPicker)picker.showPicker();
      else picker.focus();
    };
  }
  if(navigate){
    previous.onclick=()=>turn(-1);
    next.onclick=()=>turn(1);
    dialog.addEventListener('keydown',event=>{
      if(event.target===picker||!['ArrowLeft','ArrowRight'].includes(event.key))return;
      event.preventDefault();
      turn(event.key==='ArrowLeft'?-1:1);
    });
    sheet.addEventListener('pointerdown',event=>{
      if(!event.isPrimary||event.target.closest('button')||event.button!==0){gesture=null;return;}
      gesture={id:event.pointerId,x:event.clientX,y:event.clientY};
      sheet.setPointerCapture(event.pointerId);
    });
    sheet.addEventListener('pointercancel',()=>{gesture=null;});
    sheet.addEventListener('pointerup',event=>{
      const start=gesture;gesture=null;
      if(!start||event.pointerId!==start.id||!getSelection()?.isCollapsed)return;
      const x=event.clientX-start.x,y=event.clientY-start.y;
      if(Math.abs(x)>=44&&Math.abs(x)>1.5*Math.abs(y))turn(x>0?-1:1);
    });
  }
  dialog.addEventListener('diary-saved',()=>{if(!writing&&role()===char)show(selected);});
  find('[data-diary-close]').onclick=()=>dialog.close();
  dialog.addEventListener('click',async event=>{
    if(event.target===dialog){dialog.close();return;}
    const button=event.target.closest('[data-diary-write]');
    if(!button||writing||!canPick||role()!==char)return;
    writing=true;
    picker.disabled=button.disabled=true;
    previous.disabled=next.disabled=true;
    find('[role=status]').textContent=t('正在补写…','Writing…');
    try{
      const result=await writeDailyManually(char,'diary',selected);
      writing=false;
      if(dialog.open)show(selected,dailyFeedback(result.status));
    }finally{
      writing=false;
      picker.disabled=button.disabled=false;
    }
  });
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  show(selected);
  phoneDialogs.show(dialog);
}

  return {dailyFeedback,writeDailyManually,openCharacterDiary};
}
