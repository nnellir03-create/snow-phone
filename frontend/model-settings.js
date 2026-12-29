function createModelSettings({phoneDialogs,systemLocale,systemText,route,view,esc,heading,headingAction,field,
    modelClient,textRequestFailure,submitBudget,voiceModelFields,voiceAddressText,
    voiceModelBody,imageModelFields,imageModelBody,render},linked){
const coreGenerationKeys=['temperature','topP','frequency','presence','tokens'];
const coreModelRequest=(path,options)=>modelClient().modelSettings(path,options);
const voiceAPI=(path,options)=>coreModelRequest('/voice'+path,options);
const imageAPI=(path,options)=>coreModelRequest('/image'+path,options);
const textPanel={page:'textModel',title:'文字模型设定',kind:'core',api:coreModelRequest,fields:textModelFields,body:textModelBody,editor:null,error:''};
const voicePanel={page:'voiceModel',title:'语音模型设定',kind:'voice',api:voiceAPI,fields:voiceModelFields,body:voiceModelBody,editor:null,error:''};
const imagePanel={page:'imageModel',title:'生图模型设定',kind:'image',api:imageAPI,fields:imageModelFields,body:imageModelBody,editor:null,error:''};
const modelPanels=[textPanel,voicePanel,imagePanel];
async function loadModels(panel){
  if(panel.loading)return;
  panel.loading=true;
  try{
    panel.data=await panel.api('/settings');
    panel.error='';
  }catch(error){
    panel.data=undefined;
    panel.error=panel===textPanel&&error.message==='session_required'?
      '请用配置目录 session-links.txt 的完整链接在此浏览器建立会话。':textRequestFailure(error);
  }finally{
    panel.loading=false;
    if(route.page===panel.page||panel===textPanel&&route.page==='general')render();
  }
}
function memoryModelChoices(data){
  if(!globalThis.SnowPhoneModelClient?.memoryEnabled||!data.configs.length&&!data.memoryModels)return '';
  const tr=voiceAddressText;
  const options=data.configs.filter(m=>data.approved?.includes(m.base));
  const field=(key,text)=>{
    const selected=data.memoryModels?.[key];
    const invalid=selected!==undefined&&!options.some(m=>m.id===selected);
    return '<label class="line">'+text+'<select data-memory-model="'+key+'" required>'+
      (invalid?'<option value="" selected disabled>'+tr('已停用，请重新选择','Unavailable. Choose again.')+'</option>':'')+
      '<option value="default" '+(selected===undefined?'selected':'')+'>'+tr('跟随使用中的模型','Follow active model')+'</option>'+
      options.map(m=>'<option data-keep-language value="'+esc(m.id)+'" '+(selected===m.id?'selected':'')+'>'+esc(m.label+' · '+m.model)+'</option>').join('')+
      '</select></label>';
  };
  return '<section class="glass mem-model-select"><b>'+tr('记忆使用的文字模型','Memory models')+'</b>'+
    '<p>'+tr('对所有角色生效。聊天仍用上方使用中的模型。选择其他服务会将相应的记忆输入发往该服务。','Applies to all characters. Chat keeps the active model. Memory inputs go to the service selected for each task.')+'</p>'+
    field('organize',tr('事实提取','Fact extraction'))+field('summary',tr('阶段摘要','Phase summary'))+
    '<p>'+tr('本地向量模型独立运行。托管任务仍须匹配原授权。用量可在账单中按功能查看。','Local embeddings are separate. Managed tasks still require a matching grant. Filter the bill by feature to see usage.')+'</p>'+
    '<button type="button" class="primary" data-core-model="memoryRoutes">'+tr('保存记忆模型','Save memory models')+'</button></section>';
}
function modelPage(panel){
  const {title,kind,data,editor,error}=panel;
  const action='data-'+kind+'-model';
  if(!data){
    if(!panel.loading&&!error)queueMicrotask(()=>loadModels(panel));
    const message=heading(title)+'<p role="status">'+esc(error||'正在加载…')+'</p>';
    if(!error)return message;
    if(panel!==textPanel)return message+'<button type="button" class="soft" '+action+'="reload">重新读取</button>';
    return message+
      '<form id="coreModelConnect" class="glass" autocomplete="off"><label class="line">启动链接<input name="link" type="password" required autocomplete="off" placeholder="粘贴 session-links.txt 中的完整链接"></label>'+
      '<button class="primary">连接设置</button><p role="status"></p></form><button class="soft" data-core-model="reload">重新读取</button>';
  }
  const status=panel===textPanel?' data-core-model-status':' data-'+kind+'-status';
  if(editor===null){
    const currentLabel=panel===textPanel?voiceAddressText('使用中','Active'):'使用中';
    const activateLabel=panel===textPanel?voiceAddressText('激活','Activate'):'激活';
    const cards=data.configs.map(item=>{
      const id=esc(item.id);
      const active=panel===voicePanel?data.active[item.capability]:data.activeId;
      let prefix='';
      if(panel===voicePanel)prefix=item.capability==='tts'?'TTS · ':'STT · ';
      return '<div class="model-profile-row" data-model-row>'+
        '<button type="button" class="model-delete" data-model-delete '+action+'="delete" data-id="'+id+'" hidden>'+systemText('删除')+'</button>'+
        '<div class="glass model-profile-card"><button class="model-profile-edit" '+action+'="edit" data-id="'+id+'">'+
        '<span data-keep-language><strong>'+esc(item.label)+'</strong><small>'+prefix+esc(item.model)+'</small></span></button>'+
        (item.id===active?'<span class="model-current">'+currentLabel+'</span>':
          '<button class="soft" '+action+'="activate" data-id="'+id+'">'+activateLabel+'</button>')+'</div></div>';
    }).join('');
    return headingAction(title,'<button type="button" class="heading-end model-add" '+action+'="new" aria-label="新增模型">＋</button>')+
      '<section class="model-profiles">'+cards+'</section>'+(panel===textPanel?memoryModelChoices(data):'')+
      '<p'+(panel===imagePanel?'':status)+' role="status">'+esc(error)+'</p>';
  }
  const item=data.configs.find(profile=>profile.id===editor)||{};
  const prompt=linked.accountSettingsApi.settingsHub.keyPrompt(panel===textPanel?'text':kind,item,panel===voicePanel?'按服务要求填写':'输入密钥');
  return heading(item.id?'编辑模型':'新增模型')+'<form id="'+kind+'ModelForm" class="glass" autocomplete="off">'+
    field('配置名称','label',item.label||'')+field('API 地址','base',item.base||'','url')+
    '<label class="line">API Key<input type="password" name="key" autocomplete="new-password" placeholder="'+prompt+'"></label>'+
    panel.fields(item)+'<p'+status+' role="status">'+(panel===textPanel?esc(error):'')+'</p>'+
    '<div class="model-save"><button type="submit" class="primary">保存</button></div></form>';
}
function textModelFields(item){
  return '<label class="line">协议<select name="protocol"><option value="openai-compatible" '+(item.protocol==='openai-compatible'?'selected':'')+'>OpenAI Compatible</option><option value="gemini-native" '+(item.protocol==='gemini-native'?'selected':'')+'>Gemini Native</option><option value="anthropic-native" '+(item.protocol==='anthropic-native'?'selected':'')+'>Anthropic Native</option></select></label>'+
    '<label class="line">模型 ID<input name="model" value="'+esc(item.model||'')+'" required></label>'+
    '<button type="button" class="soft" data-core-model="list">拉取模型</button>';
}
function setCoreModelPicker(form,models){
  const field=form.elements.model;
  const current=field.value.trim();
  const input=document.createElement('input');
  input.name='model';
  input.required=true;
  input.value=field.value;
  if(!models.length){
    if(field.tagName==='SELECT')field.replaceWith(input);
    return;
  }
  const picker=document.createElement('select');
  picker.name='model';
  picker.required=true;
  const ids=new Set(models);
  if(current&&!ids.has(current))picker.add(new Option(current,current));
  for(const id of ids)picker.add(new Option(id,id));
  picker.add(new Option(systemLocale()==='en'?'Enter model ID manually':'手动输入模型 ID',''));
  picker.value=current||models[0];
  input.value=picker.value;
  picker.addEventListener('change',()=>{
    if(picker.value){input.value=picker.value;return;}
    picker.replaceWith(input);
    input.focus();
    input.select();
  });
  field.replaceWith(picker);
}
view.addEventListener('input',event=>{
  const field=event.target;
  if(field.form?.id==='coreModelForm'&&['base','key','protocol'].includes(field.name)){
    setCoreModelPicker(field.form,[]);
  }
});
async function coreModelAction(button){
  const action=button.dataset.coreModel,id=button.dataset.id,revision=textPanel.data?.revision;
  if(action==='reload'){await loadModels(textPanel);return;}
  if(['new','edit'].includes(action)){
    textPanel.editor=id??'';textPanel.error='';render();return;
  }
  const status=view.querySelector('[data-core-model-status]');
  button.disabled=true;
  try{
    if(action==='memoryRoutes'){
      const body={revision};
      for(const input of view.querySelectorAll('[data-memory-model]')){
        if(!input.reportValidity())return;
        body[input.dataset.memoryModel]=input.value==='default'?null:input.value;
      }
      textPanel.data=await coreModelRequest('/settings-memory',{method:'PATCH',body});
      textPanel.error=voiceAddressText('已保存记忆模型设置。','Memory models saved.');
      if(route.page==='textModel')render();
      return;
    }
    if(action==='activate'||action==='delete'){
      if(action==='delete'&&!await phoneDialogs.confirm(voiceAddressText('删除此模型配置？','Delete this model configuration?')))return;
      textPanel.data=await coreModelRequest('/settings/'+id+(action==='activate'?'/activate':''),
        {method:action==='activate'?'POST':'DELETE',body:{revision}});
      textPanel.editor=null;textPanel.error='';if(route.page==='textModel')render();return;
    }
    if(action==='list'){
      const form=button.form,base=form.elements.base.value.trim(),key=form.elements.key.value.trim();
      const model=form.elements.model.value,protocol=form.elements.protocol.value;
      const result=await coreModelRequest('/draft-models',{method:'POST',signal:AbortSignal.timeout(20000),
        body:{revision,base,protocol,approveUpstream:true,key:key||undefined,id:textPanel.editor||undefined}});
      if(!form.isConnected||form.elements.protocol.value!==protocol||form.elements.base.value.trim()!==base||form.elements.key.value.trim()!==key)return;
      if(form.elements.model.value!==model)return;
      const coreModelChoices=result.models.filter(id=>id.trim());
      setCoreModelPicker(form,coreModelChoices);
      status.textContent=coreModelChoices.length?'已拉取 '+coreModelChoices.length+' 个模型。':'未找到可用模型，可以手动填写。';
    }
  }catch(error){status.textContent=textRequestFailure(error);}
  finally{button.disabled=false;}
}
function textModelBody(form){
  const fields=new FormData(form);
  const parameters=textPanel.data.configs.find(item=>item.id===textPanel.editor)?.parameters??{};
  const body={revision:textPanel.data.revision,approveUpstream:true,label:fields.get('label').trim(),base:fields.get('base').trim(),
    key:fields.get('key').trim()||undefined,protocol:fields.get('protocol'),model:fields.get('model').trim(),parameters};
  form.elements.key.value='';
  return body;
}
async function saveModel(panel,form){
  const submit=form.querySelector('[type=submit]');
  if(submit.disabled)return;
  submit.disabled=true;
  try{
    const body=panel.body(form),id=panel.editor;
    panel.data=await panel.api('/settings'+(id?'/'+id:''),{method:id?'PATCH':'POST',body});
    if(panel===voicePanel)form.elements.key.value='';
    panel.editor=null;
    panel.error=panel===textPanel?'配置已保存。':'';
    if(route.page===panel.page)render();
  }catch(error){
    const selector=panel===textPanel?'[data-core-model-status]':'[data-'+panel.kind+'-status]';
    form.querySelector(selector).textContent=textRequestFailure(error);
  }finally{submit.disabled=false;}
}
// Keep only edits made by the user. Never materialize defaults on page load.
let parameterDraft,parameterSave,parameterTimer,parameterLeaving=false;
function editCoreParameter(input,commit){
  const id=input.form.dataset.modelId;
  if(!id||id!==textPanel.data?.activeId||input.disabled||!input.checkValidity())return;
  const key=input.dataset.coreParameter??'contextWindow';
  const value=input.value===''?null:input.valueAsNumber;
  if(!parameterDraft){
    const active=textPanel.data.configs.find(item=>item.id===id);
    if((active?.parameters[key]??null)===value)return;
    parameterDraft={id,values:{}};
  }
  if(parameterDraft.id!==id)return;
  parameterDraft.values[key]=value;
  parameterDraft.error='';
  clearTimeout(parameterTimer);
  if(commit)void flushCoreParameters();
  else parameterTimer=setTimeout(flushCoreParameters,250);
}
function parameterStatus(text){
  const status=view.querySelector('#coreGeneralParameters [role=status]');
  if(status)status.textContent=text;
}
function flushCoreParameters(){
  clearTimeout(parameterTimer);
  if(parameterSave)return parameterSave;
  if(!parameterDraft)return Promise.resolve(true);
  parameterSave=writeCoreParameters().finally(()=>{parameterSave=null;});
  return parameterSave;
}
async function writeCoreParameters(){
  const draft=parameterDraft;
  parameterStatus(voiceAddressText('正在保存…','Saving…'));
  try{
    // Each PATCH advances the configuration revision. Coalesce edits while it is in flight.
    while(Object.keys(draft.values).length){
      const {revision,activeId}=textPanel.data;
      if(activeId!==draft.id)throw Error('config_changed');
      const parameters={...draft.values};
      const saved=await coreModelRequest('/active-parameters',{method:'PATCH',body:{revision,parameters},
        signal:AbortSignal.timeout(15000)});
      if(saved.activeId!==draft.id||textPanel.data.revision!==revision)throw Error('config_changed');
      textPanel.data=saved;
      for(const [key,value] of Object.entries(parameters)){
        if(draft.values[key]===value)delete draft.values[key];
      }
    }
    parameterDraft=null;
    parameterStatus('生成参数已保存。');
    return true;
  }catch(error){
    draft.error=voiceAddressText('未保存 · ','Not saved · ')+textRequestFailure(error);
    parameterStatus(draft.error);
    return false;
  }
}
async function submitConfiguration(e){
  if(e.target.id==='coreGeneralParameters'){e.preventDefault();void flushCoreParameters();return;}
  if(e.target.id==='coreModelConnect'){
    e.preventDefault();const form=e.target,input=form.elements.link,button=form.querySelector('button');
    if(button.disabled)return;
    button.disabled=true;
    try{
      const link=new URL(input.value.trim());input.value='';
      if(link.origin!==location.origin||link.pathname!=='/model-settings/'||!/^#[A-Za-z0-9_-]{32,128}$/.test(link.hash)){
        throw Error('请粘贴本次启动的完整模型设置链接。');
      }
      await modelClient().connectCore(link.hash.slice(1));await loadModels(textPanel);
    }catch(error){form.querySelector('[role=status]').textContent=error.message;}
    finally{button.disabled=false;}
    return;
  }
  if(e.target.id==='ownerBudgetForm'){e.preventDefault();if(e.isTrusted)submitBudget(e.target);return;}
  const modelPanel=modelPanels.find(panel=>e.target.id===panel.kind+'ModelForm');
  if(modelPanel){e.preventDefault();void saveModel(modelPanel,e.target);return;}
}
let modelSwipe,suppressModelClick=false;
view.addEventListener('pointerdown',event=>{
  const row=event.target.closest('[data-model-row]');
  if(row&&event.isPrimary&&event.button===0)modelSwipe={row,id:event.pointerId,x:event.clientX,y:event.clientY};
});
view.addEventListener('pointercancel',event=>{
  if(modelSwipe?.id===event.pointerId)modelSwipe=null;
});
view.addEventListener('pointerup',event=>{
  if(modelSwipe?.id!==event.pointerId)return;
  const {row,x,y}=modelSwipe;
  modelSwipe=null;
  const dx=event.clientX-x,dy=event.clientY-y;
  if(Math.abs(dx)<40||Math.abs(dx)<Math.abs(dy)*1.3)return;
  for(const candidate of view.querySelectorAll('[data-model-row]')){
    const open=candidate===row&&dx<0;
    candidate.classList.toggle('is-open',open);
    candidate.querySelector('[data-model-delete]').hidden=!open;
  }
  suppressModelClick=true;
  setTimeout(()=>{suppressModelClick=false;},0);
});
view.addEventListener('click',event=>{
  if(suppressModelClick&&event.target.closest('[data-model-row]')){
    event.preventDefault();
    event.stopImmediatePropagation();
  }
},true);

function enterModelPage(target){
  if(target==='imageModel'||target==='voiceModel'||target==='textModel'){
    const panel=modelPanels.find(item=>item.page===target);
    panel.editor=null;panel.error='';void loadModels(panel);
  }
}
function hasParameterDraft(){return route.page==='general'&&Boolean(parameterDraft);}
async function leaveParameters(){
  if(parameterLeaving)return false;
  parameterLeaving=true;
  try{
    if(!await flushCoreParameters()){
      if(!await phoneDialogs.confirm(voiceAddressText('模型参数未保存。放弃本次修改并返回？','Changes were not saved. Discard them and go back?')))return false;
      parameterDraft=null;
      textPanel.data=undefined;
    }
    return route.page==='general';
  }finally{parameterLeaving=false;}
}
function backModelPanel(leaveImagePreview){
  const panel=modelPanels.find(item=>item.page===route.page);
  if(panel&&panel.editor!==null){
    if(panel===imagePanel)leaveImagePreview();
    panel.editor=null;panel.error='';render();view.scrollTop=0;return true;
  }
  return false;
}

  return {enterModelPage,hasParameterDraft,leaveParameters,backModelPanel,coreGenerationKeys,coreModelRequest,voiceAPI,imageAPI,textPanel,voicePanel,imagePanel,
    modelPanels,loadModels,modelPage,coreModelAction,editCoreParameter,flushCoreParameters,
    submitConfiguration,get parameterDraft(){return parameterDraft;}};
}
