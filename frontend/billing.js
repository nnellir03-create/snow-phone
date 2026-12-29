function createBilling({phoneDialogs,state,pageWrites,systemLocale,route,esc,name,heading,settingToggle,
    activitySummary,autoMediaSummary,offlineNoteSummary,coreModelRequest,render}){
let budgetState,budgetBusy=false,budgetNote='';
const budgetText=(zh,en)=>systemLocale()==='en'?en:zh;
async function budgetRequest(body){
  if(budgetBusy)return;
  budgetBusy=true;budgetNote='';
  if(route.page==='ownerBudget')render();
  try{
    budgetState=await coreModelRequest('/background-budget',body?{method:'POST',body}:{});
    if(body)budgetNote=body.recover?budgetText('已核对失联页面。','Disconnected pages reconciled.'):body.disable?budgetText('已撤销后台授权。','Background access revoked.'):
      budgetText('设置已保存。关闭所有页面后，符合条件的任务才会执行。','Saved. Eligible tasks can run after all pages close.');
  }catch{
    budgetState=undefined;
    budgetNote=budgetText('无法确认后台状态，请刷新核对。原授权可能仍有效。','Status unconfirmed. Reload to check. Previous access may still be active.');
  }finally{budgetBusy=false;if(route.page==='ownerBudget')render();}
}
function ownerBudgetPage(){
  const b=budgetState,t=budgetText;
  const visible=(state.roles||[]).map(char=>({id:char.id,name:name(char)}));
  const title=heading(t('后台权限','Background permissions'));
  const status='<p role="status">'+esc(budgetBusy?t('处理中…','Working…'):budgetNote)+'</p>';
  const stop='<button type="button" class="soft" data-budget-stop>'+t('撤销全部后台授权','Revoke all background access')+'</button>';
  if(!b||budgetBusy)return title+'<section class="glass panel">'+status+(budgetBusy?'':'<button class="soft" data-budget-refresh>'+t('刷新','Refresh')+'</button>'+stop)+'</section>';
  const label=b.changed?t('文字模型已变更，请重新授权','Model changed. Authorize again.'):
    b.blocked?t('已暂停，请检查供应商状态','Paused. Check your provider.'):
    b.enabled?(b.unlimited?t('已开启','On'):t('原限额授权仍生效','Previous limits remain active')):t('未开启','Off');
  const selected=b.enabled&&b.unlimited?b.roles.filter(r=>b.selected.includes(r.id)).map(r=>r.name):[];
  const choose='<button type="button" class="soft" data-budget-choose aria-haspopup="dialog" style="display:block;width:100%;text-align:start;white-space:normal;overflow-wrap:anywhere">'+esc(budgetRoleLabel(selected))+'</button>';
  const names={memory:t('自动整理记忆','Organize memories'),idle:t('主动发消息','Proactive messages'),schedule:t('每日日程','Daily schedule'),diary:t('每日日记','Daily diary')};
  const rows=b.roles.map(r=>'<fieldset style="border:0;padding:6px;min-width:0"><legend style="overflow-wrap:anywhere"><b>'+esc(r.name)+'</b></legend>'+
    Object.entries(names).filter(([k])=>r.tasks.includes(k)).map(([k,name])=>
      '<label class="check"><input type="checkbox" data-role-key="'+esc(r.id)+'" data-task="'+k+'" '+
      (b.enabled&&b.unlimited&&b.access?.[r.id]?.includes(k)&&(k!=='memory'||r.organize!==false)?'checked':'')+'><span>'+name+'</span></label>') .join('')+
    (r.tasks.includes('idle')?'<label>'+t('主动联系前可读取','Before proactive messages')+
      '<select data-wake-read="'+esc(r.id)+'"><option value="">'+t('不额外读取','No extra context')+'</option>'+
      ['calendar.read',...(r.tasks.includes('memory')?['memory.read']:[])].map(k=>'<option value="'+k+'" '+
        (b.enabled&&b.unlimited&&b.reads?.[r.id]===k?'selected':'')+'>'+(k==='calendar.read'?t('本人日历','Own calendar'):t('本人记忆','Own memories'))+'</option>').join('')+
      '</select></label>':'')+'</fieldset>').join('');
  return title+'<form id="ownerBudgetForm" class="glass panel">'+status+'<strong>'+label+'</strong><p>'+esc(b.host+' · '+b.model)+'</p>'+
    '<p>'+t('今日后台调用 ','Background calls today ')+b.used+'</p>'+activitySummary(visible,b.offlineActions)+autoMediaSummary(visible)+offlineNoteSummary(b.offlineNotes,b.roles)+stop+
    '<h3>'+t('角色与任务','Characters and tasks')+'</h3>'+choose+
    '<dialog class="message-dialog" data-budget-picker aria-labelledby="budgetPickerTitle"><h3 id="budgetPickerTitle">'+t('选择角色和任务','Choose characters and tasks')+'</h3>'+
    (rows||'<p>'+t('请先在角色主页 → 角色权限开启所需任务。','Enable tasks in the character profile first.')+'</p>')+
    '<p>'+t('只显示已开放的角色权限。勾选自动整理会同步开启该角色记忆中心的自动整理，保留原有写入审核设置。','Only permitted tasks appear. Selecting memory organization enables it in that character’s memory center without changing review settings.')+'</p>'+
    '<button class="soft" type="button" data-budget-cancel>'+t('取消','Cancel')+'</button> <button class="primary" type="button" data-budget-apply>'+t('完成','Done')+'</button></dialog>'+
    '<p>'+t('先在角色主页开启任务权限，再选择角色。以下全局开关立即保存，适用于所有角色。','Enable tasks on the character profile first. These global preferences save immediately for all characters.')+'</p>'+
    settingToggle(t('固定间隔唤醒','Fixed-interval wake'),'toggle0')+
    settingToggle(t('主动写入回忆','Write memories'),'behavior1')+
    '<p>'+t('自然节律在通用设置中单独开启，自动整理需开启主动写入回忆。触发间隔沿用原设置。','Enable natural rhythm separately in General settings. Organization needs memory writing. Existing intervals apply.')+'</p>'+
    '<p>'+t('已登记页面数 ','Registered pages ')+Number(b.pages||0)+' <button type="button" class="soft" data-budget-refresh>'+t('刷新','Refresh')+'</button></p>'+
    (b.lost?'<p>'+t('后台暂停。全部页面连续失联 5 分钟后自动恢复已授权任务。','Paused. Authorized tasks resume after all pages lose contact for five minutes.')+'</p><button type="button" class="soft" data-budget-recover>'+t('核对失联页面','Review disconnected pages')+'</button>':'')+
    (b.blocked?'<label class="check"><input type="checkbox" name="resume" required><span>'+t('已检查供应商，恢复任务','Provider checked. Resume tasks.')+'</span></label>':'')+
    '<p>'+t('关闭所有页面后，所选任务可持续调用当前模型并产生费用。不设金额、每日次数或到期限制，可随时撤销。','After all pages close, selected tasks may incur ongoing charges with no spending cap, daily call limit or expiry. Revoke at any time.')+'</p>'+
    choose+'<p role="alert"></p><button class="primary" type="submit" '+(!b.model||!b.roles.length?'disabled':'')+'>'+t('保存并授权','Save and authorize')+'</button></form>';
}
document.addEventListener('click',async e=>{
  if(route.page!=='ownerBudget'||!e.isTrusted)return;
  if(e.target.closest('[data-budget-choose]'))return openBudgetPicker(e.target.closest('form'));
  if(e.target.closest('[data-budget-recover]')&&await phoneDialogs.confirm(budgetText('仅在确认失联的页面都已关闭后继续。当前页面关闭后，已授权任务可产生费用。','Confirm that all disconnected pages have closed. Authorized calls may incur charges after this page closes.')))void budgetRequest({recover:true,recovery:budgetState.recovery});
  if(e.target.closest('[data-budget-stop]'))void budgetRequest({disable:true});
  if(e.target.closest('[data-budget-refresh]'))void budgetRequest();
});
function budgetRoleLabel(names){
  return budgetText('选择角色','Select characters')+' · '+(names.join('、')||budgetText('未选择','None selected'))+' ›';
}
function openBudgetPicker(form){
  const dialog=form.querySelector('[data-budget-picker]');
  if(dialog.open)return;
  const inputs=[...dialog.querySelectorAll('[data-task]')];
  const selects=[...dialog.querySelectorAll('[data-wake-read]')];
  const sync=()=>selects.forEach(el=>{
    const has=k=>inputs.some(i=>i.dataset.roleKey===el.dataset.wakeRead&&i.dataset.task===k&&i.checked);
    el.disabled=!has('idle');
    const memory=el.querySelector('[value="memory.read"]');
    if(memory)memory.disabled=!has('memory');
    if(el.disabled||(el.value==='memory.read'&&!has('memory')))el.value='';
  });
  inputs.forEach(el=>el.onchange=sync);
  sync();
  const prior=selects.map(el=>el.value);
  const previous=inputs.map(el=>el.checked);
  const cancel=()=>{inputs.forEach((el,i)=>{el.checked=previous[i]});selects.forEach((el,i)=>{el.value=prior[i]});sync();dialog.close()};
  dialog.oncancel=e=>{e.preventDefault();cancel()};
  dialog.querySelector('[data-budget-cancel]').onclick=cancel;
  dialog.querySelector('[data-budget-apply]').onclick=()=>{
    const names=budgetState.roles.filter(r=>inputs.some(el=>el.checked&&el.dataset.roleKey===r.id)).map(r=>r.name);
    for(const btn of form.querySelectorAll('[data-budget-choose]'))btn.textContent=budgetRoleLabel(names);
    form.querySelector('[role=alert]').textContent='';
    dialog.close();
  };
  phoneDialogs.show(dialog);
}
function submitBudget(form){
  if(form.querySelector('[data-budget-picker]').open)return;
  const b=budgetState;
  const access=b.roles.flatMap(r=>{
    const picked=[...form.querySelectorAll('[data-task]:checked')].filter(el=>el.dataset.roleKey===r.id).map(el=>el.dataset.task);
    const tasks=r.tasks.filter(k=>picked.includes(k)||(['habit','event'].includes(k)&&picked.includes('idle')));
    return tasks.length?[{role:r.id,tasks}]:[];
  });
  if(!access.length){
    form.querySelector('[role=alert]').textContent=budgetText('请为角色开启任务，或点撤销全部后台授权。','Select tasks or revoke all background access.');
    openBudgetPicker(form);return;
  }
  if(pageWrites.outstandingSaves||pageWrites.pendingStateSave){
    form.querySelector('[role=alert]').textContent=budgetText('请等待全局设置保存成功后再授权。','Wait for global settings to save before authorizing.');return;
  }
  const reads=Object.fromEntries([...form.querySelectorAll("[data-wake-read]")].filter(el=>el.value&&!el.disabled).map(el=>[el.dataset.wakeRead,el.value]));
  void budgetRequest({version:b.version,config:b.config,scope:b.scope,access,reads,unlimited:true,confirmed:true,resume:new FormData(form).has('resume')});
}

  return {budgetText,budgetRequest,ownerBudgetPage,submitBudget};
}
