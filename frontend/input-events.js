function createInputEvents({route,view,esc,messages,changeRolePermission,changeAppBatch,changeAppToolPermission,
    editCoreParameter,filterDelivery,importMusic,inputForum,previewAppearance,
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
  if(t.dataset.adaptive!==undefined){if(e.isTrusted)await changePreference(t);return;}
  if(t.matches('#togetherReply input[name="photo"]'))return changeInvitationPhoto(t);
  if(t.matches('.calendar-picker input[type=radio]:checked'))return changePicker(t);
  if(['musicImport','musicFiles'].includes(t.id)&&t.files.length){await importMusic(t);return;}
  if(t.id==='chatWallpaper')return changeWallpaper(t);
  if(t.name==='visibility'||t.id==='momentPhoto'||t.id==='momentsCover')return changeMoment(t);
  if(t.name==='reversePeekMode'||t.id==='reversePeekApp')return changePeek(t);
  if(t.dataset.setting!==undefined||['interfaceColor','transparency','fontSize'].includes(t.name)||t.id==='stickers'||t.dataset.stickerName!==undefined)return changePreference(t);
  if(t.dataset.appBatch!==undefined){if(e.isTrusted)await changeAppBatch(t);return;}
  if(t.dataset.appPermission!==undefined){if(e.isTrusted)await changeAppToolPermission(t);return;}
  if(t.dataset.permission!==undefined){await changeRolePermission(t);return;}
  if(t.id==='import')return importCharacter(t);
});
view.addEventListener('input',e=>{
  inputForum(e.target);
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
  previewAppearance(e.target);
  if(e.target.name!=='search')return;
  const q=e.target.value.trim().toLowerCase();
  document.querySelector('#results').innerHTML=q?(messages(route.roleId).filter(m=>m.text.toLowerCase().includes(q)).map(m=>'<p>'+esc(m.text)+'</p>').join('')||'<small>没有匹配的聊天记录</small>'):'';
});
}
