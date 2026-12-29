function createIdentity({legacyStore,phoneDialogs,state,route,view,esc,avatar,heading,saveState,field,
    profileImagePicker,uiIcon,forumText,render,uuid,imageDataUrl,readImage}){
function userProfile(){
  const user=state.user||{};
  const rows=[['钱包','walletCard','钱包'],['stickerManagement','stickerSheet','表情包'],
    ['chatBackground','image','聊天背景'],['identityCards','identity',forumText('角色卡','Persona cards')]];
  return heading('我的')+'<button type="button" class="profile-hero" data-action="editIdentity" aria-haspopup="dialog">'+
    avatar(user)+'<strong data-keep-language>'+esc(user.name||'User')+'</strong></button>'+
    '<div class="me-menu">'+rows.map(([target,icon,label])=>'<button type="button" data-go="'+target+'">'+
      uiIcon(icon)+'<span>'+label+'</span></button>').join('')+'</div>';
}

// The active card stays in the original profile fields. Only inactive cards live in the map.
function activeIdentity(user){
  return {name:user?.name||'User',avatar:user?.avatar||'',persona:user?.persona||'',nickname:user?.nickname||''};
}
function identityCards(){
  const user=state.user,active=user?.activeCardId||'original',t=forumText;
  const row=([id,card])=>'<div class="identity-row"><button type="button" data-edit-card="'+esc(id)+'" aria-haspopup="dialog">'+
    avatar(card)+'<strong data-keep-language>'+esc(card.name)+'</strong></button>'+
    (id===active?'<span class="identity-current">'+t('使用中','Active')+'</span>':
      '<button type="button" class="soft" data-enable-card="'+esc(id)+'">'+t('启用','Use')+'</button>')+'</div>';
  return heading(t('角色卡','Persona cards'))+'<div class="identity-list">'+
    [[active,activeIdentity(user)],...Object.entries(user?.identityCards||{})].map(row).join('')+'</div>'+
    '<button type="button" class="new-identity" data-new-card aria-haspopup="dialog">'+uiIcon('plus')+t('新建角色卡','New persona card')+'</button>'+
    '<small class="identity-note">'+t('切换后，所有聊天和朋友圈使用新身份。聊天记录和记忆保持不变。',
      'Switching updates your identity in all chats and Moments. History and memories are shared.')+'</small>'+
    '<p class="identity-error" role="status"></p>';
}

async function commitIdentity(before,changes){
  const user={...before,...activeIdentity(before),activeCardId:before?.activeCardId||'original',...changes,identityVersion:uuid()};
  const identityEdit={before,user};
  if(!await saveState({identityEdit})){
    if(identityEdit.error==='business_revision_conflict')throw Error(forumText(
      '资料已在其他页面更新，请复制改动后刷新。','Profile changed in another tab. Copy your edits and reload.'));
    throw Error(forumText('未能确认保存，请保留当前页面并重试。','Save not confirmed. Keep this page open and retry.'));
  }
}
// SQLite media references belong to a specific field. Reattach the bytes at the new path.
async function moveIdentity(card){
  const photo=card.avatar;
  if(!legacyStore.media||!/^(?:snow-phone|nellie)-media:[a-f0-9]{64}$/.test(photo))return card;
  const blob=await legacyStore.media.blob(photo);
  return {...card,avatar:await imageDataUrl(blob)};
}
async function enableIdentity(button){
  const before=state.user,id=button.dataset.enableCard,list=button.closest('.identity-list');
  if(!list||list.inert||!before?.identityCards?.[id])return;
  const status=view.querySelector('.identity-error'),create=view.querySelector('[data-new-card]');
  list.inert=true;create.disabled=true;
  status.textContent=forumText('正在切换…','Switching…');
  try{
    const cards={...before.identityCards};
    const [next,previous]=await Promise.all([moveIdentity(cards[id]),moveIdentity(activeIdentity(before))]);
    delete cards[id];
    cards[before.activeCardId]=previous;
    await commitIdentity(before,{...activeIdentity(next),activeCardId:id,identityCards:cards});
    if(route.page==='identityCards')render();
  }catch(error){
    status.textContent=error.message||forumText('切换失败，请重试。','Unable to switch. Try again.');
  }finally{list.inert=false;create.disabled=false;}
}
function editIdentity(quick,id){
  const before=state.user,active=quick||id===(before?.activeCardId||'original');
  const card=active?activeIdentity(before):id?before?.identityCards?.[id]:{name:'',avatar:'',persona:'',nickname:''};
  if(!card)return;
  const t=forumText,dialog=document.createElement('dialog');
  const title=quick?t('编辑资料','Edit profile'):id?t('编辑角色卡','Edit persona card'):t('新建角色卡','New persona card');
  dialog.className='message-dialog identity-editor';
  dialog.setAttribute('aria-labelledby','identityTitle');
  dialog.innerHTML='<form><h2 id="identityTitle">'+title+'</h2>'+
    '<div class="identity-photo"><div data-preview>'+avatar(card)+'</div>'+
    profileImagePicker('avatar',t('更换头像','Change avatar'))+'</div>'+
    field(t('名字','Name'),'name',card.name)+
    (quick?'':field(t('我的人设','My persona'),'persona','','textarea')+'<small data-count></small>')+
    (active?'<label class="check"><span class="check-label">'+t('让 Char 读取头像','Let Char see your avatar')+
      '<small>'+t('需使用支持图片输入的文字模型','Requires an image-capable language model')+'</small>'+
      '</span><input type="checkbox" name="shareAvatar" '+(before?.shareAvatar!==false?'checked':'')+'></label>':'')+
    '<p class="identity-error" role="status"></p><div class="identity-actions"><button type="button" class="soft" data-cancel>'+
    t('取消','Cancel')+'</button><button type="submit" class="primary">'+t('保存','Save')+'</button></div></form>';
  const form=dialog.querySelector('form'),photo=form.elements.avatar,persona=form.elements.persona;
  const status=form.querySelector('[role=status]'),preview=form.querySelector('[data-preview]');
  const submit=form.querySelector('[type=submit]');
  let selectedPhoto='';
  if(persona){
    persona.value=card.persona;
    const count=form.querySelector('[data-count]');
    const measure=()=>{
      const length=persona.value.length;
      count.textContent=length+' / 4000'+(length>4000?t(' · 超长人设会保存，但聊天时不会发送给模型。',
        ' · Saved in full, but omitted from chat requests over this limit.'):'');
      count.classList.toggle('over-limit',length>4000);
    };
    persona.oninput=measure;
    measure();
  }
  photo.onchange=async()=>{
    const file=photo.files[0];
    selectedPhoto='';
    status.textContent='';
    preview.innerHTML=avatar(card);
    submit.disabled=Boolean(file);
    if(!file)return;
    try{
      const src=await readImage(file);
      const image=new Image();
      image.className='avatar';image.alt='';image.src=src;
      await image.decode();
      if(photo.files[0]!==file)return;
      selectedPhoto=src;
      preview.replaceChildren(image);
      submit.disabled=false;
    }catch{
      if(photo.files[0]!==file)return;
      photo.value='';
      submit.disabled=false;
      status.textContent=t('请选择不超过 1.5 MB 的 PNG、JPEG、WebP 或 GIF 图片。',
        'Choose a valid PNG, JPEG, WebP or GIF up to 1.5 MB.');
    }
  };
  form.querySelector('[data-cancel]').onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(form.inert)event.preventDefault();};
  dialog.onclose=()=>dialog.remove();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(form.inert||submit.disabled)return;
    const name=form.elements.name.value;
    if(!name.trim()){status.textContent=t('请输入名字。','Enter a name.');form.elements.name.focus();return;}
    const updated={...card,name,avatar:selectedPhoto||card.avatar};
    if(persona&&persona.value!==card.persona.replace(/\r\n?/g,'\n'))updated.persona=persona.value;
    form.inert=true;
    try{
      const changes=active?{...updated,shareAvatar:form.elements.shareAvatar.checked}:
        {identityCards:{...before?.identityCards,[id||uuid()]:updated}};
      await commitIdentity(before,changes);
      dialog.close();
      if(route.page==='me'||route.page==='identityCards')render();
    }catch(error){status.textContent=error.message;}
    finally{form.inert=false;}
  };
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}

function clickIdentity(b,action){
  if(action==='editIdentity'){editIdentity(true);return;}
  if(b.hasAttribute('data-new-card')||b.dataset.editCard){editIdentity(false,b.dataset.editCard);return;}
  if(b.dataset.enableCard){void enableIdentity(b);return;}
  return false;
}

  return {userProfile,identityCards,clickIdentity};
}
