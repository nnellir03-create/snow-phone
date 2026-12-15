const prefix='/api/v1/b2';
const form=document.querySelector('#config');
const status=document.querySelector('#status');
const output=document.querySelector('#diagnostic');
const cancel=document.querySelector('#cancel');
const paramKeys=['temperature','topP','frequency','presence','tokens'];
let state, editing, csrf, pending;
const bootstrap=location.hash.slice(1);
if(bootstrap)history.replaceState(null,'',location.pathname);
form.reset();
window.addEventListener('pagehide',()=>{form.elements.key.value='';});

async function request(path,{method='GET',body,token,signal}={}){
  const response=await fetch(prefix+path,{method,signal,redirect:'error',headers:{
    ...(csrf&&{'X-Snow-CSRF':csrf}),...(body&&{'Content-Type':'application/json'}),
    ...(token&&{Authorization:'Bearer '+token})
  },body:body?JSON.stringify(body):undefined});
  if(!response.ok){
    const data=await response.json().catch(()=>({}));
    throw Object.assign(Error(data.error||'HTTP '+response.status),{data});
  }
  return response;
}
const json=async(path,options)=>(await request(path,options)).json();
async function settingsSession(){
  if(bootstrap)return json('/session',{method:'POST',token:bootstrap});
  try{return await json('/session');}
  catch(error){
    if(error.message!=='session_required'||location.pathname!=='/model-settings/')throw error;
    const response=await fetch(prefix+'/settings-session',{
      method:'POST',mode:'same-origin',redirect:'error',headers:{'X-Snow-Phone-Settings':'1'}
    });
    if(!response.ok)throw error;
    return response.json();
  }
}
function active(){return state?.configs.find(item=>item.id===state.activeId);}
function button(label,onclick){
  const element=document.createElement('button');
  element.type='button';element.textContent=label;element.onclick=onclick;
  return element;
}
function render(){
  const selected=active();
  document.querySelector('#active').textContent=selected?'当前激活 · '+selected.label+' · '+selected.model:'未配置全局模型';
  const list=document.querySelector('#profiles');list.replaceChildren();
  for(const profile of state.configs){
    const card=document.createElement('div');card.className='model-profile-card';
    const label=document.createElement('span');
    label.textContent=profile.label+' · '+profile.model;
    if(profile.id===state.activeId)label.className='model-current';
    const actions=document.createElement('div');actions.className='actions';
    actions.append(button('编辑',()=>select(profile)),
      button('激活',()=>run(async()=>{state=await json('/settings/'+profile.id+'/activate',{method:'POST',body:{revision:state.revision}});render();})),
      button('删除',()=>{if(confirm('删除配置「'+profile.label+'」？'))void run(async()=>{
        state=await json('/settings/'+profile.id,{method:'DELETE',body:{revision:state.revision}});
        if(editing===profile.id)select();render();
      });}));
    actions.querySelectorAll('button')[1].disabled=profile.id===state.activeId;
    card.append(label,actions);list.append(card);
  }
  for(const control of document.querySelectorAll('[data-mode]')){
    control.disabled=!selected||!!pending;
  }
}
function select(profile){
  editing=profile?.id; form.reset();form.elements.key.value='';
  document.querySelector('#editor').textContent=profile?'编辑配置':'新增配置';
  if(!profile)return;
  for(const field of ['label','base','model','protocol'])form.elements[field].value=profile[field];
  for(const field of [...paramKeys,'topK'])form.elements[field].value=profile.parameters[field]??'';
  form.elements.stop.value=(profile.parameters.stop??[]).join('\n');
}
async function run(work){
  status.textContent='';
  try{await work();}
  catch(error){
    status.textContent=error.message;
    if(error.message==='config_changed'){state=await json('/settings');render();}
  }
}
document.querySelector('#new').onclick=()=>select();
document.querySelector('#approve').onclick=()=>{
  const base=form.elements.base.value.trim();
  if(!base)return;
  void run(async()=>{
    const protocol=form.elements.protocol.value;
    const preview=await json('/upstreams/preview',{method:'POST',body:{base,protocol}});
    if(form.elements.protocol.value!==protocol||form.elements.base.value.trim()!==base||!confirm('批准此 HTTPS 上游地址？'+String.fromCharCode(10)+preview.target))return;
    state=await json('/upstreams',{method:'POST',body:{revision:state.revision,base:preview.base,protocol,confirmed:true}});
    status.textContent='上游已批准。';render();});
};
document.querySelector('#revoke').onclick=()=>{
  const base=form.elements.base.value.trim();
  if(!base||!confirm('撤销此上游的批准？此地址上的当前全局配置会停用。'))return;
  void run(async()=>{state=await json('/upstreams',{method:'DELETE',body:{revision:state.revision,base,confirmed:true}});
    status.textContent='上游批准已撤销。';render();});
};
form.addEventListener('submit',event=>{
  event.preventDefault();
  const fields=new FormData(form),parameters={};
  const native=fields.get('protocol')!=='openai-compatible';
  for(const field of native?['temperature','topP','tokens','topK']:paramKeys){const raw=fields.get(field);if(raw!=='')parameters[field]=Number(raw);}
  if(native&&fields.get('stop').trim())parameters.stop=fields.get('stop').split(/\r?\n/).filter(value=>value.length);
  const label=fields.get('label').trim(), model=fields.get('model').trim(), key=fields.get('key').trim();
  if(!label){status.textContent='请填写配置名称。';form.elements.label.focus();return;}
  if(!model){status.textContent='请手动填写 Model ID。';form.elements.model.focus();return;}
  if((!editing&&!key)||(key&&!/^[\x21-\x7e]+$/.test(key))){
    status.textContent='请填写 API Key。只填密钥本身，去掉 Bearer 前缀和内部空格。';
    form.elements.key.focus();return;
  }
  const body={revision:state.revision,label,base:fields.get('base').trim(),model,
    protocol:fields.get('protocol'),key:key||undefined,parameters};
  form.elements.key.value='';
  void run(async()=>{
    const id=editing;
    state=await json('/settings'+(id?'/'+id:''),{method:id?'PATCH':'POST',body});
    select(state.configs.find(item=>item.id===(id??state.id)));render();status.textContent='配置已保存。';
  });
});
async function terminal(response){
  if(!response.headers.get('content-type')?.startsWith('text/event-stream'))return response.json();
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered='';
  try{
    while(true){
      const chunk=await reader.read();
      if(chunk.done)throw Error('upstream_stream_incomplete');
      buffered+=chunk.value;
      let boundary;
      while((boundary=buffered.indexOf('\n\n'))!==-1){
        const [event,data]=buffered.slice(0,boundary).split('\n');
        buffered=buffered.slice(boundary+2);
        if(event==='event: done'||event==='event: error')return JSON.parse(data.slice(6));
        status.textContent='正在接收 SSE…';
      }
    }
  }finally{await reader.cancel().catch(()=>{});}
}
for(const control of document.querySelectorAll('[data-mode]')){
  control.onclick=async()=>{
    const selected=active(), mode=control.dataset.mode;
    if(pending||!selected)return;
    const revision=state.revision;
    pending=new AbortController();cancel.disabled=false;
    render();status.textContent='正在请求…';output.hidden=true;
    try{
      const result=await terminal(await request('/probe',{method:'POST',body:{revision,mode,attemptId:crypto.randomUUID()},signal:pending.signal}));
      output.textContent=JSON.stringify(result,null,2);output.hidden=false;
      if(result.error){status.textContent=result.error;return;}
      if(result.models){
        const options=result.models.map(model=>{const option=document.createElement('option');option.value=model;return option;});
        document.querySelector('#models').replaceChildren(...options);
      }
      status.textContent=mode==='list'?'模型列表已更新。':'已收到模型回复。';
    }catch(error){
      if(error.data){output.textContent=JSON.stringify(error.data,null,2);output.hidden=false;}
      status.textContent=pending.signal.aborted?'测试已取消。':error.message;
    }finally{pending=undefined;cancel.disabled=true;render();}
  };
}
cancel.onclick=()=>pending?.abort();
void run(async()=>{
  const session=await settingsSession();
  csrf=session.csrf;state=await json('/settings');render();document.querySelector('#settings').hidden=false;
});
