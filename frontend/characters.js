/* global memoryBindingOptions */
function createCharacters({phoneDialogs,state,permissionNames,systemText,route,view,esc,pic,role,name,avatar,button,
    heading,headingAction,menuKey,roleMenu,visibleInChat,save,saveState,field,quoteText,
    ownerRoleTools,hasForegroundTools,appToolPermissionRows,accountMode,adaptiveSetting,cardMemory,budgetText,activeVoice,uiIcon,voiceAPI,
    testRoleVoice,musicChatPreview,forumText,go,uuid,readImage,closeMenus}){
let roleDraft=null, roleStep=0;
function roleList(target){
  const placeholder=target==='chat'?'搜索消息':'搜索角色';
  const latest=new Map(),roles=state.roles.slice();
  const time=id=>latest.has(id)?latest.get(id).createdAt||0:-1;
  if(target==='chat'){
    for(const message of state.messages){
      if(!['user','char','assistant'].includes(message.author)||!visibleInChat(message))continue;
      if((message.createdAt||0)>=time(message.role))latest.set(message.role,message);
    }
    roles.sort((a,b)=>time(b.id)-time(a.id));
  }
  const lastChatPreview=id=>{
    const last=latest.get(id);
    return last?musicChatPreview(last)||quoteText(last):systemText('开始聊天');
  };
  const rows=roles.map(r=>'<button class="grouped-row" data-role="'+esc(r.id)+'" data-go="'+target+'" data-role-name="'+esc(name(r).toLowerCase())+'">'+avatar(r)+
    '<span style="flex:1;min-width:0"><b>'+esc(name(r))+'</b>'+(target==='chat'?'<span data-chat-spark="'+esc(r.id)+'" data-keep-language hidden></span><br><small>'+esc(lastChatPreview(r.id))+'</small>':'')+
    '</span><span class="row-chevron" aria-hidden="true">›</span></button>').join('');
  return '<div class="search-capsule">'+uiIcon('search')+'<input type="search" data-role-filter aria-label="'+placeholder+'" placeholder="'+placeholder+'"></div>'+
    (rows?'<div class="grouped-card">'+rows+'</div>':'<p class="muted" style="text-align:center;padding:24px 0">暂无角色</p>');
}
function profileImagePicker(key,label,multiple=false){
  return '<div class="role-file-control"><input type="file" name="'+key+'" hidden '+(multiple?'multiple ':'')+
    'accept="image/png,image/jpeg,image/webp,image/gif"><button type="button" class="primary" data-role-file="'+key+'">'+label+'</button><output data-keep-language></output></div>';
}
function spaceSelector(r){
  if(!accountMode||!cardMemory)return '';
  const id=r.id;
  queueMicrotask(async()=>{
    const select=view.querySelector('#roleForm [data-card-space]');
    if(!select||roleDraft?.id!==id)return;
    const owner=state.roles.find(c=>c.id===id)||state.roles[0];
    const caption=select.parentElement.querySelector('small');
    try{
      const options=owner?await cardMemory(owner.id,{action:'spaceOptions'}):{choices:[],bindings:[{target:'private'}],target:'private'};
      if(!select.isConnected||roleDraft?.id!==id)return;
      const active=options.choices.find(c=>c.active);
      select.replaceChildren();
      for(const [target,label] of Object.entries(memoryBindingOptions(options,forumText)))select.add(new Option(label,target));
      if(active)select.dataset.active=active.id;
      select.value=select.dataset.original=owner?.id===id?options.target:'private';
      select.disabled=!active;
      caption.textContent=active?forumText('同空间角色共享记忆和用户档案，私聊原文保持独立。','Characters share memories and the profile. Chats stay private.'):
        forumText('可在记忆中心的管理记忆中创建共享空间。','Create a shared space under Manage memories.');
    }catch{
      caption.textContent=forumText('空间加载失败，保存角色不会更改绑定。','Spaces unavailable. Saving keeps the current binding.');
    }
  });
  return '<label class="line">'+forumText('记忆空间','Memory space')+'<select data-card-space disabled><option value="private">'+
    forumText('角色私有','Private')+'</option></select><small></small></label>';
}
function characterForm(){
  const r=roleDraft||{};
  const genderOptions=['男','女'];
  const sections=[
    field('名字','name',r.name)+'<fieldset class="line role-gender"><legend>'+forumText('性别','Gender')+'</legend><div class="role-gender-options">'+
      genderOptions.map(g=>'<label><input type="radio" name="gender" value="'+g+'" '+(r.gender===g?'checked':'')+'>'+forumText(g,g==='男'?'Male':'Female')+'</label>').join('')+'</div></fieldset>'+
      '<details class="profile-avatar-picker"><summary>'+forumText('头像（选填）','Avatar (optional)')+'</summary>'+avatar(r)+profileImagePicker('avatar',forumText('添加头像','Add one'))+'</details>',
    field('完整人物背景（BS）','bs',r.bs,'textarea')+field('与 User 的关系设定','relation',r.relation,'textarea')+field('性格介绍','personality',r.personality,'textarea')+
      field(forumText('身份设定','Character identity'),'identity',r.identity,'textarea')+
      field(forumText('行为习惯','Behavior'),'behavior',r.behavior,'textarea')+
      field(forumText('对话提示词','Conversation prompt'),'chatPrompt',r.chatPrompt,'textarea')+spaceSelector(r),
    field('提示词','prompt',r.prompt,'textarea')+(r.references||[]).map(src=>'<img class="ref" alt="参考图" src="'+pic(src)+'">').join('')+
      '<div class="line">参考图'+profileImagePicker('references',forumText('选择文件','Choose files'),true)+'</div>'
  ];
  const actions='<span class="wizard-actions"><button class="primary" type="submit" form="roleForm">保存</button>'+(route.editing?menuKey('roleMenu','角色菜单'):'')+'</span>';
  return headingAction(route.editing?'角色设定':'创建角色',actions)+(route.editing?roleMenu():'')+
    '<nav class="wizard-steps segmented" aria-label="创建步骤" style="--role-step:'+roleStep+'">'+['基础信息','角色设定','生图设定'].map((label,i)=>'<button type="button" data-role-step="'+i+'" class="wizard-step" '+(i===roleStep?'aria-current="step"':'')+'>'+(i+1)+' · '+label+'</button>').join('')+'</nav>'+
    '<form id="roleForm" class="glass profile-fields">'+sections.map((section,i)=>'<section data-role-panel="'+i+'" '+(i===roleStep?'':'hidden')+'>'+section+'</section>').join('')+
    '<p class="error" id="error" role="status"></p></form>';
}
function selectRoleStep(step){
  if(step<0||step>2||step===roleStep)return;
  roleStep=step;
  const nav=view.querySelector('.wizard-steps');
  nav.style.setProperty('--role-step',step);
  nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
  nav.querySelector('[data-role-step="'+step+'"]').setAttribute('aria-current','step');
  for(const panel of view.querySelectorAll('[data-role-panel]'))panel.hidden=Number(panel.dataset.rolePanel)!==step;
}
let roleStepSwipe=null;
view.addEventListener('pointerdown',event=>{
  if(event.isPrimary&&event.button===0&&event.target.closest('.wizard-steps'))
    roleStepSwipe={id:event.pointerId,x:event.clientX,y:event.clientY};
});
view.addEventListener('pointerup',event=>{
  if(roleStepSwipe?.id!==event.pointerId)return;
  const dx=event.clientX-roleStepSwipe.x,dy=event.clientY-roleStepSwipe.y;
  roleStepSwipe=null;
  if(Math.abs(dx)<30||Math.abs(dx)<=Math.abs(dy))return;
  selectRoleStep(roleStep+(dx<0?1:-1));
  const suppressClick=click=>{click.preventDefault();click.stopImmediatePropagation();};
  view.addEventListener('click',suppressClick,{capture:true,once:true});
  setTimeout(()=>view.removeEventListener('click',suppressClick,true),0);
});
view.addEventListener('pointercancel',()=>{roleStepSwipe=null;});
// Mobile pickers can revoke the source file before the last wizard step.
// Hold only the current selection for each input, never the form or an old role.
const roleImageReads=new WeakMap();
function stageRoleImages(input){
  const files=Array.from(input.files),picker=input.closest('.role-file-control');
  const output=picker.querySelector('output'),status=input.form.querySelector('#error');
  const avatar=input.name==='avatar';
  const label=avatar?forumText('头像','Avatar'):forumText('参考图','Reference image');
  picker.querySelector('[data-clear-selection]')?.remove();
  status.textContent='';
  const pending=Promise.all(files.map(async(file,i)=>{
    try{return await readImage(file,{roleImage:true});}
    catch(error){throw Error(label+(avatar?'':' '+(i+1))+' · '+error.message);}
  })).then(images=>({images}),error=>({error}));
  roleImageReads.set(input,pending);
  pending.then(({error})=>{
    if(!input.isConnected||roleImageReads.get(input)!==pending)return;
    if(error){
      input.value='';
      output.value=error.message;
      status.textContent=error.message;
    }
    if(!files.length)return;
    const clear=document.createElement('button');
    clear.type='button';clear.className='soft';clear.dataset.clearSelection='';
    clear.textContent=forumText('取消选择','Clear selection');
    clear.onclick=()=>{
      if(input.form.dataset.busy)return;
      roleImageReads.delete(input);input.value='';output.value='';status.textContent='';clear.remove();
    };
    picker.append(clear);
  });
}
view.addEventListener('input',event=>{
  const input=event.target;
  if(input.form?.id==='roleForm'&&input.name==='name'&&input.value.trim()&&input.form.dataset.missingName){
    delete input.form.dataset.missingName;
    input.form.querySelector('#error').textContent='';
  }
});
view.addEventListener('change',event=>{
  const input=event.target;
  const picker=input.closest('.role-file-control');
  if(!picker||input.type!=='file')return;
  picker.querySelector('output').value=Array.from(input.files,file=>file.name).join(', ');
  if(input.form?.id==='roleForm')stageRoleImages(input);
});
function roleVoice(){
  return heading('角色语音配置')+'<form id="roleVoiceForm" class="glass">'+field('ElevenLabs Voice ID','voiceId',role().voiceId)+
    '<label class="line">'+forumText('试听语言','Preview language')+'<select name="sampleLanguage"><option value="zh">中文</option><option value="en">English</option></select></label>'+
    '<div class="row"><button type="button" class="soft" data-action="testRoleVoice">测试语音</button><button class="primary">保存</button></div>'+
    '<p id="modelStatus" role="status"></p><div id="audioResult"></div></form>';
}
function rolePermissions(r){
  const rows=permissionNames.filter(([feature,i])=>i!==3&&i!==7&&
    !(hasForegroundTools()&&([2,8,9].includes(i)||ownerRoleTools.has(feature))));
  const controls=items=>items.map(([feature,i,label])=>
    '<label class="check"><input type="checkbox" data-feature-id="'+feature+'" data-permission="'+i+'" '+
    (r.permissions?.[i]===true?'checked':'')+'><span class="check-label">'+esc(label)+'</span></label>').join('');
  if(!accountMode)return controls(rows)+appToolPermissionRows(r);
  const title=(zh,en)=>'<h3 class="permission-heading">'+budgetText(zh,en)+'</h3>';
  return adaptiveSetting()+
    title('现实感知 · 当前角色','Observations · this character')+
    controls(rows.filter(([id])=>id==='sense.read'))+
    title('App 工具','App tools')+appToolPermissionRows(r)+
    title('主动联系与后台任务 · 当前角色','Contact and background tasks · this character')+
    controls(rows.filter(([id])=>id!=='sense.read'))+
    button(budgetText('自主唤醒与记录 ›','Autonomous wake & history ›'),'wakeRole','settings-item');
}
function profile(){
  const r=role();
  const images=[];
  for(let i=state.posts.length-1;i>=0&&images.length<3;i--){
    const post=state.posts[i];
    if(post.author!==r.id)continue;
    const src=pic(post.photo);
    if(src)images.push('<img alt="动态预览" src="'+src+'">');
  }
  return headingAction('角色主页',menuKey('roleMenu','角色菜单'))+roleMenu()+
  '<section class="profile-hero">'+avatar(r)+'<h1 data-keep-language>'+esc(r.name||'Char')+'</h1></section>'+
  '<section class="profile-rows"><div class="profile-row"><button class="link" data-go="charFeed">朋友圈 ›</button>'+
    (images.length?'<div class="post-preview">'+images.join('')+'</div>':'')+'</div>'+
  '<div class="profile-row">'+button('发消息','chat','profile-action')+'</div>'+
  '<button class="profile-row row" data-mem="memory"><strong>'+systemText('记忆')+'</strong><span>›</span></button>'+
  '<details class="profile-row"><summary>查找聊天内容</summary>'+field('关键词','search')+'<div id="results"></div></details>'+
  '<details class="profile-row"><summary>角色权限</summary>'+rolePermissions(r)+'</details></section>';
}
function clickRole(b){
  if(b.dataset.roleStep!=null){selectRoleStep(Number(b.dataset.roleStep));return;}
  if(b.dataset.roleFile){b.form?.elements.namedItem(b.dataset.roleFile)?.click();return;}
  return false;
}
function clickCharacter(b,action){
  if(action==='importRole'){document.querySelector('#import').click();return;}
  if(b.dataset.menu){
    const panel=document.getElementById(b.dataset.menu);
    closeMenus(panel.id);
    panel.hidden=!panel.hidden;
    b.setAttribute('aria-expanded',String(!panel.hidden));
    return;
  }
  if(action==='exportRole'){
    const {id,permissions,...data}=role();
    const download=document.createElement('a');
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    download.href=url;
    download.download=role().name.replace(/[<>:"/\\|?*]/g,'_')+'.json';
    download.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    return;
  }
  if(action==='testRoleVoice'){testRoleVoice();return;}
  return false;
}
async function submitRole(f,data){
    if(f.id==='roleVoiceForm'){
      const char=role(),voiceId=data.get('voiceId').trim();
      const voiceBase=voiceId?activeVoice(await voiceAPI('/settings')).base:undefined;
      char.voiceId=voiceId;char.voiceBase=voiceBase;
      if(roleDraft?.id===char.id){roleDraft.voiceId=voiceId;roleDraft.voiceBase=voiceBase;}
      f.querySelector('#modelStatus').textContent=await save()?'Voice ID 已保存。':'Voice ID 已暂存。';
      return;
    }
    if(f.id==='roleForm'){
      if(f.dataset.busy)return;
      f.dataset.busy='true';
      try{
        // Only the fields owned by this form may override the latest role.
        const draft={id:roleDraft.id};
        for(const k of ['name','gender','bs','relation','personality','identity','behavior','chatPrompt','prompt']){
          if(data.has(k)&&(k!=='gender'||data.get(k)))draft[k]=data.get(k).trim();
        }
        if(!draft.name){f.dataset.missingName='true';selectRoleStep(0);throw Error('请先输入角色名字。');}
        delete f.dataset.missingName;
        f.querySelector('#error').textContent='';
        const inputs=[f.elements.avatar,f.elements.references];
        const reads=inputs.map(input=>roleImageReads.get(input));
        const [avatar,refs]=await Promise.all(reads);
        if(!f.isConnected||inputs.some((input,i)=>roleImageReads.get(input)!==reads[i]))return;
        if(avatar?.error||refs?.error){
          selectRoleStep(avatar?.error?0:2);
          if(avatar?.error)f.querySelector('.profile-avatar-picker').open=true;
          throw avatar?.error||refs.error;
        }
        if(avatar?.images.length)draft.avatar=avatar.images[0];
        if(refs?.images.length)draft.references=refs.images;
        const select=f.querySelector('[data-card-space]');
        const target=select&&!select.disabled&&select.value!==select.dataset.original?select.value:undefined;
        if(target&&target!=='private'&&!await phoneDialogs.confirm(forumText('将新提取的记忆和用户档案与同空间角色共享？','Share newly extracted memories and the profile with characters in this space?')))return;
        if(!f.isConnected||draft.id!==roleDraft.id)return;
        const roleEdit={draft,editing:route.editing};
        const persisted=await saveState({roleEdit});
        let bindingError=false;
        if(persisted&&target){
          try{
            await cardMemory(draft.id,{action:'spaceBind',target,expected:select.dataset.original,expectedActive:select.dataset.active,card:true});
            select.dataset.original=target;
          }catch{bindingError=true;}
        }
        if(!f.isConnected)return;
        if(persisted){roleDraft={...roleEdit.saved};route.roleId=draft.id;}
        if(persisted)inputs.forEach((input,i)=>{
          if(roleImageReads.get(input)!==reads[i])return;
          input.value='';
          roleImageReads.delete(input);
          input.closest('.role-file-control').querySelector('[data-clear-selection]')?.remove();
        });
        f.querySelector('#error').textContent=bindingError?forumText('角色已保存，空间绑定未确认。请重新打开角色卡核对。','Character saved. Reopen the card to check the space binding.'):persisted?'已保存角色。':roleEdit.error||'未确认保存，请先保留本页内容。';
      }finally{delete f.dataset.busy;}
      return;
    }
}
async function importCharacter(t){
  if(t.id==='import'&&t.files[0]){
    try{
      const source=JSON.parse(await t.files[0].text());
      if(typeof source?.name!=='string'||!source.name.trim())throw new Error('当前支持包含 name 字段的单角色 JSON。');
      const r={id:uuid(),permissions:{}};
      for(const k of ['name','nickname','gender','bs','relation','personality','identity','behavior','chatPrompt','prompt','voiceId','foodLikes','foodDislikes','foodReview'])if(typeof source[k]==='string')r[k]=source[k];
      if(pic(source.avatar))r.avatar=source.avatar;
      if(Array.isArray(source.references))r.references=source.references.filter(pic);
      state.roles.push(r);route.roleId=r.id;save();go('profile');
    }catch(error){phoneDialogs.alert(error.message);t.value='';}
  }
}

function beginRole(editing){
  roleStep=0;
  roleDraft=editing?{...role()}:{id:uuid(),permissions:{}};
}

  return {beginRole,roleList,profileImagePicker,characterForm,roleVoice,profile,clickRole,clickCharacter,
    submitRole,importCharacter};
}
