function createImageSettings({phoneDialogs,route,view,esc,textRequestFailure,requestAppImage,imageAPI,imagePanel,
    loadModels,voiceAddressText,render}){
let imagePreview;
function imageModelFields(item){
  return '<label class="line">协议<select name="protocol"><option value="openai-compatible">OpenAI Compatible</option></select></label>'+
    '<label class="line">模型 ID<input name="model" list="imageModels" value="'+esc(item.model||'')+'" required></label>'+
    '<datalist id="imageModels"></datalist><button type="button" class="soft" data-image-model="list">拉取模型</button>'+
    '<label class="line">图片尺寸<input name="size" placeholder="留空使用供应商默认尺寸" value="'+esc(item.parameters?.size||'')+'" pattern="auto|[1-9][0-9]{1,3}x[1-9][0-9]{1,3}"></label>'+
    (item.id&&item.id===imagePanel.data.activeId?'<button type="button" class="soft" data-image-model="preview">测试已保存配置</button> '+
      '<button type="button" class="soft" data-image-model="cancel" hidden>取消生成</button><div data-image-preview></div>'+
      '<details data-image-diagnostics hidden><summary>请求详情</summary><pre></pre></details>':'');
}
function imageDraft(form){
  const read=key=>form.elements[key].value.trim();
  return {revision:imagePanel.data.revision,base:read('base'),key:read('key')||undefined};
}
async function imageModelAction(button){
  const {imageModel:action,id}=button.dataset;
  if(action==='cancel'){imagePreview?.abort();return;}
  if(action==='reload'){await loadModels(imagePanel);return;}
  if(action==='edit'||action==='new'){imagePanel.editor=id||'';imagePanel.error='';render();view.scrollTop=0;return;}
  const form=view.querySelector('#imageModelForm');
  const status=form?.querySelector('[data-image-status]');
  button.disabled=true;
  try{
    if(action==='activate'||action==='delete'){
      if(action==='delete'&&!await phoneDialogs.confirm(voiceAddressText('删除此模型配置？','Delete this model configuration?')))return;
      imagePanel.data=await imageAPI('/settings/'+id+(action==='activate'?'/activate':''),{
        method:action==='activate'?'POST':'DELETE',body:{revision:imagePanel.data.revision}});
      imagePanel.error='';if(route.page==='imageModel')render();
    }else if(action==='list'){
      const {items}=await imageAPI('/catalog',{method:'POST',body:{...imageDraft(form),id:imagePanel.editor||undefined}});
      form.querySelector('#imageModels').replaceChildren(...items.map(model=>new Option(model,model)));
      if(!form.elements.model.value&&items.length)form.elements.model.value=items[0];
      status.textContent='已拉取 '+items.length+' 个模型。';
    }else if(action==='preview'){
      const controller=new AbortController();
      imagePreview=controller;
      const cancel=form.querySelector('[data-image-model=cancel]');
      const diagnostics=form.querySelector('[data-image-diagnostics]');
      cancel.hidden=false;
      diagnostics.hidden=true;
      try{
        status.textContent='正在测试生图…';
        const output=form.querySelector('[data-image-preview]');
        output.replaceChildren();
        const {image,detail,usage}=await requestAppImage('A green ceramic cup on a plain white table in soft sunlight. Do not add text.',controller.signal);
        const preview=new Image();
        preview.className='photo';preview.alt='测试生图';preview.src=image;
        controller.signal.throwIfAborted();
        output.replaceChildren(preview);
        diagnostics.querySelector('pre').textContent=JSON.stringify({...detail,usage},null,2);
        diagnostics.hidden=false;
        status.textContent='测试图片已生成。';
      }finally{cancel.hidden=true;imagePreview=undefined;}
    }
  }catch(error){
    if(status){
      status.textContent=error.name==='AbortError'?'已取消生成。':textRequestFailure(error);
      const diagnostics=form.querySelector('[data-image-diagnostics]');
      if(action==='preview'&&error.detail&&diagnostics){
        diagnostics.querySelector('pre').textContent=JSON.stringify(error.detail,null,2);
        diagnostics.hidden=false;
      }
    }
    else{imagePanel.error=textRequestFailure(error);if(route.page==='imageModel')render();}
  }finally{button.disabled=false;}
}
function imageModelBody(form){
  const read=key=>form.elements[key].value.trim();
  const size=read('size');
  return {...imageDraft(form),label:read('label'),model:read('model'),protocol:read('protocol'),parameters:size?{size}:{}};
}

function leaveImagePreview(){imagePreview?.abort(new DOMException('page_detached','AbortError'));}

  return {leaveImagePreview,imageModelFields,imageModelAction,imageModelBody};
}
