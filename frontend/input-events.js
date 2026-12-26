function createInputEvents({route,view,esc,messages,changeRolePermission,changeAppBatch,changeAppToolPermission,
    editCoreParameter,filterDelivery,importMusic,forumView,applyAccent,applyTransparency,
    updateRangeProgress,filterNotes,updateWeather,changeProtocol,changePayment,
    changeInvitationPhoto,changePicker,changeWallpaper,changeMoment,changePeek,
    changePreference,importCharacter}){
view.addEventListener('change',async e=>{
  const control=e.target;
  if(control.matches('[data-core-parameter],[data-core-window]')){editCoreParameter(control,true);return;}
  if(control.matches('[data-weather-role],[data-weather-enabled],[data-weather-city]'))return updateWeather(control);
  if(e.target.form?.id==='voiceModelForm')return changeProtocol(e);
  if(['deliveryRecipient','deliveryPayment'].includes(e.target.name))return changePayment(e);
  const t=e.target;
  if(t.matches('#togetherReply input[name="photo"]'))return changeInvitationPhoto(t);
  if(t.matches('.calendar-picker input[type=radio]:checked'))return changePicker(t);
  if(['musicImport','musicFiles'].includes(t.id)&&t.files.length){await importMusic(t);return;}
  if(t.id==='chatWallpaper')return changeWallpaper(t);
  if(t.name==='visibility'||t.id==='momentPhoto'||t.id==='momentsCover')return changeMoment(t);
  if(t.name==='reversePeekMode'||t.id==='reversePeekApp')return changePeek(t);
  if(t.dataset.setting!==undefined||['interfaceColor','transparency','fontSize'].includes(t.name)||t.id==='stickers')return changePreference(t);
  if(t.dataset.appBatch!==undefined){if(e.isTrusted)await changeAppBatch(t);return;}
  if(t.dataset.appPermission!==undefined){if(e.isTrusted)await changeAppToolPermission(t);return;}
  if(t.dataset.permission!==undefined){await changeRolePermission(t);return;}
  if(t.id==='import')return importCharacter(t);
});
view.addEventListener('input',e=>{
  if(e.target.form?.id==='forumCompose'&&e.target.name==='text')forumView.draft=e.target.value;
  if(e.target.form?.classList.contains('forum-new-post')&&e.target.dataset.pollIndex!=null)
    forumView.compose.poll[Number(e.target.dataset.pollIndex)]=e.target.value;
  if(e.target.name==='model'&&e.target.form?.id==='modelForm'){
    const choices=e.target.form.querySelector('#modelChoices');
    const model=e.target.value.trim();
    choices.value=[...choices.options].some(option=>option.value===model)?model:'';
  }
  if(e.target.closest('#notesSearch')){filterNotes(e.target.value);return;}
  if(e.target.matches('input[type=range]'))updateRangeProgress(e.target);
  if(e.target.matches('[data-parameter-range]')){
    e.target.closest('label').querySelector('output').value=e.target.value;
    if(e.target.matches('[data-core-parameter]'))editCoreParameter(e.target,false);
    return;
  }
  if(e.target.hasAttribute('data-role-filter')){
    const q=e.target.value.trim().toLowerCase();
    for(const row of view.querySelectorAll('[data-role-name]'))row.hidden=!row.dataset.roleName.includes(q);
    return;
  }
  if(e.target.form?.id==='deliverySearch'){filterDelivery(e.target.value);return;}
  if(e.target.name==='interfaceColor'){applyAccent(e.target.value);return;}
  if(e.target.name==='transparency'){
    applyTransparency(Number(e.target.value));
    document.querySelector('#transparencyValue').textContent=e.target.value+'%';
    return;
  }
  if(e.target.name==='fontSize'){
    document.querySelector('.phone').style.setProperty('--font-size',e.target.value+'px');
    document.querySelector('#fontValue').textContent=e.target.value+' px';
    for(const btn of view.querySelectorAll('[data-font-preset]'))btn.setAttribute('aria-pressed',String(btn.dataset.fontPreset===e.target.value));
    return;
  }
  if(e.target.name!=='search')return;
  const q=e.target.value.trim().toLowerCase();
  document.querySelector('#results').innerHTML=q?(messages(route.roleId).filter(m=>m.text.toLowerCase().includes(q)).map(m=>'<p>'+esc(m.text)+'</p>').join('')||'<small>没有匹配的聊天记录</small>'):'';
});
}
