function createToolBinding({phoneDialogs,state,permissionNames,systemLocale,route,view,esc,role,button,accountMode,
    chatJobs,modelClient,settingToggle,voiceAddressText,uuid},linked){
const ownerRoleTools=new Set(['theme.change','moments.publish','moments.user.publish','moments.user.reply']);
function hasForegroundTools(){
  const client=globalThis.SnowPhoneModelClient;
  return Boolean(client?.ownerBudget||client?.accountTools);
}
function roleAppScopes(){
  const account=globalThis.SnowPhoneModelClient?.accountTools;
  return hasForegroundTools()?
    [account?['shopping.order','查看商品和角色订单、模拟送礼及加急送达','Browse products and character orders, send and expedite simulated gifts']:['shopping.order','查看购物并自主送礼（模拟）','View shopping and send simulated gifts'],
     ['game.play','邀请并一起玩摘星径（加入后才开局）','Invite me to Star Trail and play after I join'],
     account?['takeout.order','查看菜单和角色订单、模拟赠餐及回应代付请求','Browse menus and character orders, send simulated meals and respond to payment requests']:['takeout.order','查看外卖并自主点餐（模拟）','View takeout and send simulated meals'],
     ...(account?[['habits.read','查看今日饮食、喝水、步数','Read today’s meals, water and steps']]:[]),
     ...appToolPermissions.map(row=>account&&row[0]==='notes.read'?[row[0],'新建署名备忘录，查看、追加、修改或收藏前确认','Create signed notes. Confirm before reading, appending, editing or starring.']:!account&&row[0]==='character.schedule.read'?[row[0],'查看当前日程和今日饮食、喝水、步数','Read activity and today’s meals, water and steps']:row),...permissionNames.filter(([id])=>ownerRoleTools.has(id)).map(([id,,zh])=>[id,
      ({'moments.user.publish':'代拟我的朋友圈，发布前确认','moments.user.reply':'代拟我的朋友圈回复，发送前确认'})[id]||zh,
      ({'theme.change':'Change chat theme','moments.publish':'Post to Moments as Char','moments.user.publish':'Draft my Moments posts','moments.user.reply':'Draft my Moments replies'})[id]])]:appToolPermissions;
}
const appToolPermissions=[
  ['calendar.read','查看关联日历，逐次确认新增、改期或取消','Read linked calendar and confirm each addition, move or cancellation'],
  ['character.schedule.read','查看自己的日程和日记，生成还需开启对应的后台权限','Read your schedule and diary. Writing also requires the matching generation permission.'],
  accountMode?['garden.read','照料共同花园、写图鉴评语和情侣提问；概览需确认，收藏另需角色权限','Garden care, harvest comments and couple questions. Confirm summaries. Keepsakes require separate permission.']:['garden.read','查看并自主照料共同花园','Read and care for the shared garden'],
  ['music.control','搜歌、共听、切歌、共创歌单及网易云账号喜欢','Search, listen together, change tracks, manage shared playlists and like songs on the linked NetEase account'],
  ['wallet.gift','允许 Char 发送模拟赠款','Allow simulated wallet gifts'],
  ['phone.inspect','允许 Char 按现有授权申请反查','Allow phone inspection requests within the existing scope'],
  ['notes.read','查看、确认追加及新建署名备忘录（后台仅新建）','Read notes, confirm appends and create signed notes (offline creation only)'],
  accountMode?['book.annotate','在共读书籍留言，逐次确认查看进度或近期讨论','Comment in a shared book. Confirm each request for progress or recent discussion.']:['book.annotate','在共读时留下气泡','Leave reading bubbles'],
  ['forum.use','以 Char 身份使用 X 论坛','Use X Forum as Char']
];
let appToolBinding, appToolClientId, appToolRestore, appToolPending=false, appToolEpoch=0;
// A second bridge registration for the same client closes its previous turn.
const managedTasks=accountMode&&window.snowTaskSupport===true;
let departedEpoch=-1;
const appToolPageKey='snow-phone-app-tool-page-v1';
if(!managedTasks)try{appToolClientId=sessionStorage.getItem(appToolPageKey)||sessionStorage.getItem('nellie-app-tool-page-v1')||undefined;}catch{}
function ensureAppToolClientId(){
  if(!appToolClientId){
    appToolClientId=uuid();
    if(!managedTasks)try{sessionStorage.setItem(appToolPageKey,appToolClientId);}catch{}
  }
  return appToolClientId;
}
const appToolGranted=new Map();
async function readAppFeatureCapabilities(interactive=false){
  const read=()=>modelClient().modelSettings('/app-tools/capabilities',{
    signal:AbortSignal.timeout(interactive?5000:2000),autoConnect:false
  }).then(value=>{
    if(value?.localWrite!==undefined&&(!value.localWrite||value.localWrite.role!=='synthetic-f3-write'||
      !['bubble','create','add','replace','like','follow','configure_feed','next','previous','gift',...linked.appToolsApi.sensitiveForum].includes(value.localWrite.action)||
      value.localWrite.tool!==(value.localWrite.action==='bubble'?'leave_reading_bubble':
        value.localWrite.action==='gift'?'give_user_simulated_money':
        ['like','follow','configure_feed',...linked.appToolsApi.sensitiveForum].includes(value.localWrite.action)?'use_x_forum':'manage_shared_music')||
      value.serverCalendar||value.noteRole||value.phonePilot||value.forumPilot||value.musicListRole))throw Error('invalid_app_capabilities');
    if(value?.noteRole!==undefined&&(value.noteRole!=='synthetic-f3-notes'||value.phonePilot!==undefined||
      value.forumPilot!==undefined||value.musicListRole!==undefined))throw Error('invalid_app_capabilities');
    if(value?.phonePilot!==undefined&&(!value.phonePilot||value.musicListRole!==undefined||value.forumPilot!==undefined||
      value.phonePilot.role!=='synthetic-f3-phone'||typeof value.phonePilot.app!=='string'||!Object.hasOwn(linked.phoneAccessApi.passivePhoneApps,value.phonePilot.app)))
      throw Error('invalid_app_capabilities');
    if(value?.forumPilot!==undefined&&(!value.forumPilot||value.musicListRole!==undefined||
      typeof value.forumPilot.role!=='string'||!value.forumPilot.role.trim()||
      !['browse','thread','inbox','view_profile'].includes(value.forumPilot.action)))throw Error('invalid_app_capabilities');
    if(!['localActions','chatContext','readingForum'].every(key=>typeof value?.[key]==='boolean')||
      (value.musicListRole!==undefined&&(typeof value.musicListRole!=='string'||!value.musicListRole.trim())))
      throw Error('invalid_app_capabilities');
    return value;
  });
  try{return await read()}catch{
    if(interactive)return read().catch(()=>({}));
    return {};
  }
}
function appToolRequest(path,method,body){
  return modelClient().modelSettings('/app-tools'+path,{method,body});
}
function closeAppToolBinding(reference,epoch){
  if(epoch<=departedEpoch)return modelClient().modelSettings('/app-tools/bindings/depart',{
    method:'POST',body:reference,autoConnect:false,keepalive:true
  }).catch(()=>{});
  return appToolRequest('/bindings/release','POST',reference).catch(()=>{});
}
function restoreAppToolBinding(id,refresh=false){
  const recheck=refresh&&hasForegroundTools()&&!appToolPending;
  if(!id||state.settings.behavior4!==true||(!recheck&&appToolBinding?.roleRef===id))return;
  if(!appToolClientId&&!hasForegroundTools())return;
  ensureAppToolClientId();
  if(appToolRestore?.id===id)return appToolRestore.promise;
  const epoch=appToolEpoch;
  const promise=modelClient().modelSettings('/app-tools/bindings/resume',{
    method:'POST',body:{clientInstanceId:appToolClientId,roleRef:id},autoConnect:hasForegroundTools(),signal:AbortSignal.timeout(8000)
  }).then(({reference,permissions})=>{
    if(!reference){
      if(recheck&&epoch===appToolEpoch&&route.roleId===id){
        appToolBinding=undefined;appToolGranted.clear();
        for(const control of view.querySelectorAll('[data-app-permission]'))control.checked=false;
      }
      return;
    }
    if(epoch!==appToolEpoch||route.roleId!==id||state.settings.behavior4!==true){
      void closeAppToolBinding(reference,epoch);
      return;
    }
    if(reference.bindingId!==appToolBinding?.bindingId||reference.revision!==appToolBinding?.revision)appToolBinding=reference;
    appToolGranted.clear();
    for(const [scope] of roleAppScopes())if(permissions[scope]>Date.now())appToolGranted.set(scope,permissions[scope]);
    for(const control of view.querySelectorAll('[data-app-permission]'))
      control.checked=appToolGranted.get(control.dataset.appPermission)>Date.now();
  }).catch(()=>{
    const status=view.querySelector('[data-app-permission-status]');
    if(status&&route.roleId===id&&epoch===appToolEpoch)status.textContent=voiceAddressText('权限暂未同步，请重新进入核对。','Could not sync access. Reopen to verify.');
  }).finally(()=>{
    if(appToolRestore?.promise===promise)appToolRestore=undefined;
  });
  appToolRestore={id,promise};
  return promise;
}
function leaveAppToolRole(){
  const job=managedTasks&&appToolBinding&&chatJobs.get(appToolBinding.roleRef);
  if(job&&!job.detachedBinding){
    job.detachedBinding=appToolBinding;
    appToolBinding=appToolClientId=undefined;
  }
  invalidateAppToolBinding();
}
function invalidateAppToolBinding(suspend=false){
  appToolEpoch++;
  appToolRestore=undefined;
  const previous=appToolBinding;
  appToolBinding=undefined;
  appToolGranted.clear();
  if(suspend)for(const control of view.querySelectorAll('[data-app-permission]'))control.checked=false;
  if(suspend&&managedTasks){
    departedEpoch=appToolEpoch-1;
    appToolClientId=undefined;
    if(previous)void closeAppToolBinding(previous,departedEpoch);
    for(const job of chatJobs.values())if(job.detachedBinding)void closeAppToolBinding(job.detachedBinding,departedEpoch);
    return;
  }
  if(previous&&suspend)void modelClient().modelSettings('/app-tools/bindings/suspend',{
    method:'POST',body:previous,autoConnect:false,keepalive:true
  }).catch(()=>{});
  else if(previous)void appToolRequest('/bindings/release','POST',previous).catch(()=>{});
}
function appToolPermissionRows(r){
  const t=voiceAddressText;
  const master=settingToggle(t('允许发起 App 功能（全局）','Allow app tools globally'),'behavior4',state.settings.behavior4===true);
  const help='<small data-app-master-help>'+(hasForegroundTools()?
    t('以下权限按角色长期保存，同一账号跨设备生效。关闭全局开关会撤销所有角色的 App 权限。','These permissions persist per character across your account. Turning off the global switch revokes app access for every character.'):t('先开启全局开关，再逐项授权当前角色。关闭会撤销当前会话的 App 权限，其他设备请分别核对。','Turn on the global switch, then grant tools to this character. Turning it off revokes this session’s tools. Check other devices separately.'))+'</small>';
  const budget=globalThis.SnowPhoneModelClient?.ownerBudget?'<p>'+t('关页后运行还需单独授权。','Offline tasks require separate authorization.')+' '+button(t('后台权限','Background permissions'),'ownerBudget')+'</p>':'';
  const batch=hasForegroundTools()?'<select data-app-batch aria-label="'+t('批量设置','Quick settings')+'">'+
    '<option value="">'+t('批量设置','Quick settings')+'</option>'+
    (globalThis.SnowPhoneModelClient?.accountTools?'<option value="everyday">'+t('开启日常工具（日程、花园、共读、摘星径）','Enable schedule, shared garden, shared reading and Star Trail')+'</option>':'')+
    '<option value="common">'+t('开启自己的日程和共同花园','Enable own schedule and shared garden')+'</option>'+
    '<option value="clear">'+t('关闭当前角色全部 App 权限','Revoke all app access for this character')+'</option>'+
    '<option value="default">'+t('将当前日程、花园选择用于新角色','Use current schedule and garden choices for new characters')+'</option></select>':'';
  const scopes=roleAppScopes();
  function control([permission,zh,en]){
    const checked=appToolBinding?.roleRef===r.id&&appToolGranted.get(permission)>Date.now();
    return '<label class="check"><input type="checkbox" data-app-permission="'+permission+'" '+
      (checked?'checked ':'')+(state.settings.behavior4===true?'':'disabled')+'><span class="check-label">'+esc(systemLocale()==='en'?en:zh)+'</span></label>';
  }
  const group=(label,items)=>items.length?'<h4 class="permission-group">'+label+'</h4>'+items.map(control).join(''):'';
  const daily=new Set(['character.schedule.read','calendar.read','habits.read','garden.read']);
  const gifts=new Set(['shopping.order','takeout.order','wallet.gift']);
  const list=accountMode?
    group(t('日程、日记与日常记录','Schedule, diary and daily records'),scopes.filter(([id])=>daily.has(id)))+
    group(t('购物与模拟赠送','Shopping and simulated gifts'),scopes.filter(([id])=>gifts.has(id)))+
    group(t('互动与其他应用','Interactions and other apps'),scopes.filter(([id])=>!daily.has(id)&&!gifts.has(id))):
    scopes.map(control).join('');
  return budget+master+help+batch+list+'<small data-app-permission-status role="status"></small>';
}
async function changeAppBatch(select){
  const action=select.value,id=route.roleId,epoch=appToolEpoch;
  select.value='';
  if(!action||appToolPending||!hasForegroundTools())return;
  const status=view.querySelector('[data-app-permission-status]');
  const t=voiceAddressText;
  if(!state.settings.behavior4){status.textContent=t('请先开启全局开关。','Enable the global switch first.');return;}
  select.disabled=true;
  try{
    await restoreAppToolBinding(id,true);
    if(epoch!==appToolEpoch||id!==route.roleId||!select.isConnected)return;
    const common=['character.schedule.read','garden.read'];
    const everyday=action==='everyday'&&globalThis.SnowPhoneModelClient?.accountTools;
    if(action==='common'||everyday){
      for(const scope of everyday?[...common,'book.annotate','game.play']:common){
        if(epoch!==appToolEpoch||id!==route.roleId||!select.isConnected)return;
        if(appToolGranted.get(scope)>Date.now())continue;
        const control=view.querySelector('[data-app-permission="'+scope+'"]');
        control.checked=true;
        await changeAppToolPermission(control);
        if(!control.checked)return;
      }
    }else if(action==='clear'){
      if(!appToolBinding||!await phoneDialogs.confirm(t('撤销当前角色全部 App 权限？','Revoke all app access for this character?')))return;
      const next=await appToolRequest('/permissions/revoke','POST',{reference:appToolBinding});
      if(epoch!==appToolEpoch||id!==route.roleId)return;
      appToolBinding=next;appToolGranted.clear();
      for(const control of view.querySelectorAll('[data-app-permission]'))control.checked=false;
    }else if(action==='default'){
      const scopes=common.filter(scope=>appToolGranted.get(scope)>Date.now());
      const chosen=roleAppScopes().filter(([id])=>scopes.includes(id)).map(row=>row[systemLocale()==='en'?2:1]);
      if(!await phoneDialogs.confirm(t('新角色默认开启以下权限，已有角色不变。','Defaults for new characters only.')+'\n'+(chosen.join(' / ')||t('全部关闭','All off'))))return;
      await appToolRequest('/permissions/defaults','PUT',{scopes});
    }
    status.textContent=t('已保存。','Saved.');
  }catch{status.textContent=t('保存未确认，请重新进入核对。','Save not confirmed. Reopen to verify.');}
  finally{select.disabled=false;}
}
async function changeAppToolPermission(input){
  const scope=input.dataset.appPermission, selectedRole=role()?.id;
  const enabled=input.checked;
  input.checked=appToolGranted.get(scope)>Date.now();
  if(appToolPending||!selectedRole||state.settings.behavior4!==true)return;
  appToolPending=true;
  const notice=view.querySelector('[data-app-permission-status]');
  if(notice)notice.textContent='';
  const switches=view.querySelectorAll('[data-app-permission]');
  for(const control of switches)control.disabled=true;
  const epoch=appToolEpoch;
  const stillCurrent=()=>epoch===appToolEpoch&&role()?.id===selectedRole&&state.settings.behavior4===true;
  try{
    if(enabled&&['music.control','wallet.gift','phone.inspect','notes.read','book.annotate','forum.use'].includes(scope)){
      const capabilities=await readAppFeatureCapabilities(true);
      const feature=['notes.read','book.annotate','forum.use'].includes(scope)?'readingForum':'localActions';
      if(!capabilities[feature])throw Error('app_feature_unavailable');
      if(!stillCurrent())return;
    }
    await restoreAppToolBinding(selectedRole);
    if(!stillCurrent())return;
    if(enabled&&!appToolBinding){
      await appToolRequest('/enabled','PUT',{enabled:true});
      if(!stillCurrent())return;
      const binding=await appToolRequest('/bindings','POST',{clientInstanceId:ensureAppToolClientId(),roleRef:selectedRole});
      if(!stillCurrent()){
        await closeAppToolBinding(binding,epoch);
        return;
      }
      appToolBinding=binding;
    }
    if(!appToolBinding)return;
    if(enabled){
      const {challengeId}=await appToolRequest('/permissions/challenges','POST',{reference:appToolBinding,permission:scope});
      if(!stillCurrent())return;
      const grant=await appToolRequest('/permissions','PUT',{challengeId});
      if(!stillCurrent()){
        await closeAppToolBinding(grant.reference,epoch);
        return;
      }
      appToolBinding=grant.reference;
      appToolGranted.set(scope,grant.expiresAt);
    }else{
      appToolGranted.delete(scope);
      input.checked=false;
      const next=await appToolRequest('/permissions/revoke','POST',{reference:appToolBinding,permission:scope});
      if(!stillCurrent()){
        if(epoch<=departedEpoch&&next)await closeAppToolBinding(next,epoch);
        return;
      }
      appToolBinding=next;
    }
    input.checked=appToolGranted.get(scope)>Date.now();
  }catch(error){
    if(!stillCurrent())return;
    if(error.message!=='app_feature_unavailable'){
      invalidateAppToolBinding();
      for(const control of view.querySelectorAll('[data-app-permission]'))control.checked=false;
    }
    const status=view.querySelector('[data-app-permission-status]');
    if(status){
      const hint=error.message==='app_feature_unavailable'?['暂时无法确认服务支持，请重试。','Could not confirm feature support. Try again.']:
        ['授权失效，请重新选择。','Authorization expired. Select again to grant access.'];
      status.textContent=hint[systemLocale()==='en'?1:0];
    }
  }finally{
    appToolPending=false;
    for(const control of switches)control.disabled=state.settings.behavior4!==true;
  }
}
window.addEventListener('pagehide',()=>invalidateAppToolBinding(true));
window.addEventListener('pageshow',event=>{if(event.persisted&&(route.page==='chat'||route.page==='profile'))void restoreAppToolBinding(route.roleId);});
window.addEventListener('storage',event=>{
  if(event.key==='xiaoshouji-demo-v1'||event.key==='xiaoshouji-demo-v1:restore-generation'){
    invalidateAppToolBinding();
    for(const control of view.querySelectorAll('[data-app-permission]'))control.checked=false;
  }
});

  return {ownerRoleTools,hasForegroundTools,managedTasks,appToolGranted,readAppFeatureCapabilities,
    appToolRequest,restoreAppToolBinding,leaveAppToolRole,invalidateAppToolBinding,
    appToolPermissionRows,changeAppBatch,changeAppToolPermission,
    get appToolBinding(){return appToolBinding;},get appToolPending(){return appToolPending;},
    get appToolEpoch(){return appToolEpoch;}};
}
