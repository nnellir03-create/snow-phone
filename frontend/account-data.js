// The transfer lock must survive leaving and reopening the data page.
function createAccountData({tr,esc,icon,heading,title,sheet,view,roleOptions,hasRole,hasRoles,isActive,hasPendingWrites,
    accountName,transferArchive}){
  const dataLabels=()=>({
    export:tr('导出完整存档','Export full archive'),import:tr('导入完整存档','Import full archive'),
    clear:tr('清空角色交互历史','Clear character history'),reset:tr('重置账号数据','Reset account data')
  });
  let transferring=false;
  const cacheKinds=['image','audio','assets'];
  function cacheSection(){
    const labels=[tr('图片与头像','Images and avatars'),tr('语音与录音','Voice and recordings'),tr('内置图片与音效','Built-in images and sounds')];
    return '<section><h2>'+tr('本机缓存','Device cache')+'</h2><div class="sp-cache">'+
      '<button type="button" data-cache-enable>'+tr('启用本机缓存','Enable device cache')+'</button>'+
      cacheKinds.map((kind,i)=>'<label>'+labels[i]+'<input type="checkbox" data-cache-kind="'+kind+'"></label>').join('')+
      '<button type="button" data-cache-clear>'+tr('清除所选缓存','Clear selected cache')+'</button></div>'+
      '<p>'+tr('只删除本机副本，再次使用时会重新下载。聊天、收藏和存档不受影响。内置素材由本机各账号共用。',
        'Only cached copies are removed. They download again when needed. Chats, favorites and archives stay intact. Built-in assets are shared on this device.')+
      '</p><output role="status" data-cache-status></output></section>';
  }
  async function enableCache(button){
    if(button.disabled||transferring||!isActive())return;
    const status=view.querySelector('[data-cache-status]');
    button.disabled=true;
    try{
      const account=document.querySelector('meta[name="snow-account"]')?.content;
      if(!account||!navigator.serviceWorker||!globalThis.caches)throw Error('unavailable');
      await navigator.serviceWorker.register('/snow-phone-push.js',{scope:'/'});
      for(const kind of cacheKinds)await caches.open('snow.cache.v1.'+(kind==='assets'?kind:account+'.'+kind));
      status.textContent=tr('已启用，使用时自动缓存。','Enabled. Media will be cached as you use it.');
    }catch{status.textContent=tr('无法启用，请检查浏览器存储权限。','Could not enable cache. Check browser storage permissions.');}
    finally{button.disabled=false;}
  }
  async function clearCache(button){
    if(button.disabled||transferring||!isActive())return;
    const status=view.querySelector('[data-cache-status]');
    const selected=[...view.querySelectorAll('[data-cache-kind]:checked')].filter(el=>cacheKinds.includes(el.dataset.cacheKind));
    if(!selected.length){status.textContent=tr('请先选择缓存种类。','Select a category first.');return;}
    button.disabled=true;
    try{
      const account=document.querySelector('meta[name="snow-account"]')?.content;
      if(!account||!globalThis.caches)throw Error('unavailable');
      for(const el of selected){
        const kind=el.dataset.cacheKind;
        const name='snow.cache.v1.'+(kind==='assets'?kind:account+'.'+kind);
        if(await caches.delete(name))await caches.open(name);
        globalThis.SnowPhoneModelClient?.discardMediaCache?.(kind);
        el.checked=false;
      }
      status.textContent=tr('已清除所选缓存。','Selected cache cleared.');
    }catch{status.textContent=tr('未能完成清理，请检查浏览器存储权限。','Could not finish clearing. Check browser storage permissions.');}
    finally{button.disabled=false;}
  }
  function data(){
    const actions=dataLabels(),roles=roleOptions();
    const button=(key,iconId)=>'<button type="button" data-transfer="'+key+'"'+
      (transferring||key==='clear'&&!roles.length?' disabled':'')+'>'+icon(iconId)+
      '<span>'+actions[key]+'</span>'+icon('next')+'</button>';
    return heading(title()).replace('row page-heading','row page-heading sp-top')+
      '<div class="sp-data" data-keep-language>'+
      cacheSection()+
      '<section><h2>'+tr('完整存档','Full archive')+'</h2><div>'+button('export','memVault')+button('import','reload')+
      '</div><p>'+tr('包含角色、对话、记忆、媒体和应用设置。可在同一服务的其他账号导入。存档不包含登录凭据、本机 Key 和工具授权，请妥善保管。','Includes characters, conversations, memories, media and app settings. You can restore it to another account on this service. Keep it private. Login credentials, device keys and tool grants are excluded.')+
      '</p><input hidden type="file" accept=".snow" data-archive-file></section>'+
      '<section><h2>'+tr('角色历史','Character history')+'</h2><div>'+
      (roles.length?'<select aria-label="'+tr('选择角色','Choose a character')+'" data-clear-role><option value="">'+
        tr('选择角色','Choose a character')+'</option>'+roles.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.label)+'</option>').join('')+'</select>':'')+
      button('clear','person')+'</div><p>'+(roles.length?tr('保留角色资料和授权。共享内容只移除该角色留下的记录。','Keeps the profile and permissions. Only this character’s contributions are removed from shared content.'):tr('暂无角色。','No characters yet.'))+
      '</p></section><section><h2>'+tr('恢复初始状态','Start over')+'</h2><div>'+button('reset','reload')+
      '</div><p>'+tr('清除整个账号的业务数据和本机 Key，保留账号、邮箱和密码。','Deletes all account data and keys on this device. Your login, email and password stay the same.')+
      '</p></section><output role="status" data-transfer-status></output></div>';
  }
  function status(text){
    const node=view.querySelector('[data-transfer-status]');
    if(node){node.textContent=text;node.scrollIntoView({block:'nearest'});}
  }
  async function transfer(action,file){
    if(transferring||!isActive())return;
    const roleId=action==='clear'?view.querySelector('[data-clear-role]')?.value:undefined;
    if(action==='clear'&&!hasRole(roleId)){view.querySelector('[data-clear-role]')?.focus();return status(tr('请先选择角色。','Choose a character first.'));}
    if(action==='import'&&(!file?.size||file.size>2147483648))return status(tr('请选择有效的完整存档，最大 2 GB。','Choose a full archive up to 2 GB.'));
    const execute=async dialog=>{
      if(transferring||!isActive())return;
      transferring=true;
      const progress=tr('正在处理，请保持页面打开…','Working… Keep this page open.');
      view.querySelectorAll('[data-transfer]').forEach(b=>b.disabled=true);
      if(dialog)dialog.close();
      status(progress);
      try{
        if(hasPendingWrites())throw Error('busy');
        const blob=await transferArchive(action,roleId,file);
        if(action==='export'){
          const link=document.createElement('a');
          link.href=URL.createObjectURL(blob);
          link.download='Snow-Phone-'+new Date().toISOString().replace(/[:.]/g,'-')+'.snow';
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),60000);
          status(tr('已生成存档，请在下载列表中确认保存成功。','Archive created. Check your downloads to confirm it was saved.'));
        }
      }catch(error){
        status(error.message==='busy'?tr('还有操作未完成，请稍后再试。','Wait for pending changes to finish and try again.'):
          tr('操作未完成。请刷新确认账号数据，并检查存档是否完整且来自同一服务。','Could not complete the operation. Refresh to check your data and verify that the archive came from this service.'));
      }finally{
        transferring=false;
        view.querySelectorAll('[data-transfer]').forEach(b=>b.disabled=b.dataset.transfer==='clear'&&!hasRoles());
      }
    };
    if(action==='export')return execute();
    const selected=action==='clear'&&view.querySelector('[data-clear-role]').selectedOptions[0].textContent;
    const username=await accountName().catch(()=>'');
    if(!username||!isActive())return status(tr('无法确认当前账号，请刷新。','Refresh to verify your account.'));
    const label=dataLabels()[action];
    const warning=action==='clear'?tr('将清除该角色的聊天、通话、记忆、日记、日程及其他交互历史。保留角色资料和其他人的内容。','Deletes this character’s chats, calls, memories, diaries, schedules and other interactions. Keeps the profile and other people’s content.'):
      action==='import'?tr('存档会覆盖此账号现有的全部业务数据。账号身份不变，需重新配置本机 Key 和工具授权。','This archive replaces all current data in this account. Login stays the same. Reconfigure device keys and tool grants afterward.'):
      tr('所有角色、聊天、记忆和应用数据将被清空，恢复新账号初始状态。保留登录身份。','Deletes all characters, chats, memories and app data. Only your account identity remains.');
    const dialog=sheet(label,'<p>'+tr('当前账号','Account')+' · <strong dir="auto">'+esc(username)+'</strong></p>'+
      (action==='clear'?'<p>'+tr('选中角色','Character')+' · <strong dir="auto">'+esc(selected)+'</strong></p>':'')+
      (file?'<p dir="auto">'+esc(file.name)+'</p>':'')+'<p>'+warning+'</p><p>'+tr('此操作无法撤销，建议先导出存档。','This cannot be undone. Export an archive first.')+
      '</p><form><button type="button" data-hub-close autofocus>'+tr('取消','Cancel')+'</button>'+
      '<button type="submit" data-confirm-transfer>'+tr('确认','Confirm · ')+label+'</button></form>');
    dialog.querySelector('form').addEventListener('submit',event=>{event.preventDefault();void execute(dialog);},{once:true});
  }
  function click(b){
    if(b.hasAttribute('data-cache-enable'))return void enableCache(b);
    if(b.hasAttribute('data-cache-clear'))return void clearCache(b);
    if(b.dataset.transfer==='import')view.querySelector('[data-archive-file]').click();
    else if(b.dataset.transfer)void transfer(b.dataset.transfer);
  }
  function change(input){
    if(!input.matches('[data-archive-file]'))return;
    const file=input.files[0];
    input.value='';
    if(file)void transfer('import',file);
  }
  return {data,click,change};
}
