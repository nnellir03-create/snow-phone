function createVoiceSettings({phoneDialogs,voiceAddressText,route,view,esc,archiveModelOutput,textRequestFailure,
    activeVoice,voiceAPI,voicePanel,loadModels,sttMicIcon,render}){
let audioUrl='';
function voiceModelFields(item){
  return '<label class="line">协议<select name="protocol"><option value="elevenlabs-native">ElevenLabs Native</option><option value="openai-compatible-stt" '+(item.protocol==='openai-compatible-stt'?'selected':'')+'>OpenAI Compatible STT</option></select></label>'+
    '<label class="line">能力<select name="capability"><option value="tts">语音合成 · TTS</option><option value="stt" '+(item.capability==='stt'?'selected':'')+'>语音识别 · STT</option></select></label>'+
    '<label class="line">模型 ID<input name="model" list="voiceModels" required value="'+esc(item.model||'')+'"></label>'+
    '<datalist id="voiceModels"></datalist><button type="button" class="soft" data-voice-model="models">拉取模型</button>'+
    '<div data-local-stt '+(item.protocol==='openai-compatible-stt'?'':'hidden')+'>'+
    (globalThis.SnowPhoneModelClient?.qwenLink?'<small>'+voiceAddressText('使用电脑上的 Qwen 时，填写 http://127.0.0.1:8000/v1 ，API Key 留空，密钥仅在电脑端使用。电脑与 Tailscale 需在线。','For desktop Qwen, use http://127.0.0.1:8000/v1. Leave the API key blank. Authentication stays on your computer. Keep the computer and Tailscale online.')+'</small>':'')+
    (globalThis.SnowPhoneModelClient?.remoteVoiceOnly?'<small>'+voiceAddressText('云端请填写公网 HTTPS 识别地址，例如 https://api.openai.com/v1。127.0.0.1 只在原电脑本机版可用。','Use a public HTTPS transcription endpoint such as https://api.openai.com/v1. Loopback works only in the local edition.')+'</small>':'')+
    '<label class="line">识别语言<select name="sttLanguage"><option value="">自动</option><option value="zh">中文</option><option value="en">English</option><option value="ja">日本語</option><option value="ko">한국어</option></select></label>'+
    '<button type="button" class="soft stt-record" data-stt-record aria-pressed="false">'+
    sttMicIcon()+'按住录音</button></div>'+
    '<div data-tts-fields '+(item.capability==='stt'?'hidden':'')+'>'+
    '<label class="line">默认 Voice ID<input name="voiceId" list="voiceChoices" value="'+esc(item.voiceId||'')+'"></label>'+
    '<datalist id="voiceChoices"></datalist><div class="row"><button type="button" class="soft" data-voice-model="voices">拉取音色</button>'+
    '<button type="button" class="soft" data-voice-model="sample">试听</button></div>'+
    '<details><summary>语音参数</summary>'+[['稳定性','stability',0.5],['相似度','similarity_boost',0.75]].map(([label,key,fallback])=>{
      const saved=item.parameters?.[key], value=saved??fallback;
      const id='voice-parameter-'+key;
      return '<label class="line"><span class="parameter-label"><span>'+label+'</span><output for="'+id+'">'+esc(value)+'</output></span>'+
        '<input id="'+id+'" type="range" name="'+key+'" data-parameter-range '+(saved===undefined?'':'data-voice-parameter-set ')+
        'step="0.01" min="0" max="1" value="'+esc(value)+'" aria-label="'+label+'"></label>';
    }).join('')+
    '</details><div id="audioResult"></div></div>';
}
function voiceDraft(form){
  const read=key=>form.elements[key].value.trim();
  if(globalThis.SnowPhoneModelClient?.remoteVoiceOnly&&read('protocol')==='openai-compatible-stt'&&
    /^http:\/\//i.test(read('base')))throw Error(voiceAddressText('正式云端无法访问本机服务，请填写公网 HTTPS 识别地址。','This cloud app needs a public HTTPS transcription endpoint.'));
  const paired=globalThis.SnowPhoneModelClient?.qwenLink&&read('protocol')==='openai-compatible-stt'&&/^http:\/\//i.test(read('base'));
  return {base:read('base'),key:paired?undefined:read('key')||undefined,protocol:read('protocol'),capability:read('capability'),revision:voicePanel.data.revision};
}
async function voiceModelAction(button){
  const {voiceModel:action,id}=button.dataset;
  if(action==='reload'){voicePanel.error='';await loadModels(voicePanel);return;}
  if(action==='new'||action==='edit'){voicePanel.editor=id??'';voicePanel.error='';render();view.scrollTop=0;return;}
  const status=view.querySelector('[data-voice-status]');
  button.disabled=true;
  try{
    if(action==='delete'||action==='activate'){
      if(action==='delete'&&!await phoneDialogs.confirm(voiceAddressText('删除此语音配置？','Delete this voice configuration?')))return;
      voicePanel.data=await voiceAPI('/settings/'+id+(action==='activate'?'/activate':''),{
        method:action==='activate'?'POST':'DELETE',body:{revision:voicePanel.data.revision}});
      render();return;
    }
    const form=button.form,payload=voiceDraft(form);
    if(action==='sample'){
      const config=activeVoice(voicePanel.data);
      if(config.id!==voicePanel.editor||config.base!==payload.base||config.model!==form.elements.model.value.trim()||payload.key){
        throw Error('请先保存并激活此 TTS 配置，再试听。');
      }
      const id=form.elements.voiceId.value.trim();
      const sound=await requestVoice({voiceId:id||undefined,voiceBase:config.base,expectedRevision:voicePanel.data.revision});
      await showVoiceResult(form,status,sound);
      return;
    }
    const items=(await voiceAPI('/catalog',{method:'POST',signal:AbortSignal.timeout(20000),
      body:{...payload,id:voicePanel.editor||undefined,mode:action}})).items;
    if(!form.isConnected||['base','key','protocol','capability'].some(key=>(voiceDraft(form)[key]??'')!==(payload[key]??'')))return;
    const list=form.querySelector(action==='models'?'#voiceModels':'#voiceChoices');
    list.replaceChildren(...items.map(item=>new Option(item.label,item.id)));
    if(!items.length){status.textContent='目录没有可用条目，可手动填写。';return;}
    const field=form.elements[action==='models'?'model':'voiceId'];
    if(!field.value.trim())field.value=items[0].id;
    status.textContent='已拉取 '+items.length+' 项。';
  }catch(error){if(status)status.textContent=textRequestFailure(error);}
  finally{button.disabled=false;}
}
function voiceModelBody(form){
  const read=key=>form.elements[key].value.trim();
  const body={...voiceDraft(form),label:read('label'),model:read('model'),parameters:{}};
  if(body.capability==='tts'){
    body.voiceId=read('voiceId')||undefined;
    body.parameters={...voicePanel.data.configs.find(item=>item.id===voicePanel.editor)?.parameters};
    for(const slider of form.querySelectorAll('[data-parameter-range]')){
      if(slider.hasAttribute('data-voice-parameter-set')||slider.value!==slider.defaultValue){
        body.parameters[slider.name]=slider.valueAsNumber;
      }
    }
  }
  return body;
}

async function testRoleVoice(){
  const billRole=route.roleId;
  const form=document.querySelector('#roleVoiceForm');
  const status=form.querySelector('#modelStatus'),voiceId=form.elements.voiceId.value.trim();
  if(!voiceId){status.textContent='请输入 Voice ID。';return;}
  const test=form.querySelector('[data-action="testRoleVoice"]');
  test.disabled=true;
  try{
    status.textContent='正在生成试听…';
    const settings=await voiceAPI('/settings'),profile=activeVoice(settings);
    const text=form.elements.sampleLanguage.value==='en'?'Hello, it is good to see you today.':undefined;
    const sound=await requestVoice({voiceId,billRole,text,voiceBase:profile.base,expectedRevision:settings.revision});
    await showVoiceResult(form,status,sound);
  }catch(error){status.textContent=textRequestFailure(error);}
  finally{test.disabled=false;}
}
async function requestVoice({voiceId,voiceBase,billRole,text='你好，很高兴和你见面。',signal,expectedRevision,feature='voice-preview',attemptId=crypto.randomUUID()}){
  const {audio,mime,detail}=await voiceAPI('/tts',{method:'POST',signal,
    bill:{role:billRole,purpose:feature,source:feature==='voice-preview'?'test':'chat'},body:{attemptId,voiceId,voiceBase,text,expectedRevision}});
  signal?.throwIfAborted();
  await archiveModelOutput(feature,'audio',{mime,base64:audio},detail?.requestId,billRole,feature==='private-chat-auto-voice'?undefined:attemptId);
  return new Blob([Uint8Array.from(atob(audio),char=>char.charCodeAt(0))],{type:mime});
}
async function voiceUpload(blob,signal,expectedRevision,language){
  if(blob.size>10*1024*1024)throw Error('录音超过 10 MB。');
  const bytes=new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  let binary='';
  for(let offset=0;offset<bytes.length;offset+=16384)binary+=String.fromCharCode(...bytes.subarray(offset,offset+16384));
  return {attemptId:crypto.randomUUID(),mime:blob.type.split(';')[0],audio:btoa(binary),expectedRevision,language};
}
async function transcribeVoice(blob,signal,expectedRevision,language,role){
  const body=await voiceUpload(blob,signal,expectedRevision,language);
  const result=await voiceAPI('/stt',{method:'POST',signal,bill:{role,source:'chat',purpose:'voice-call-stt'},body});
  await archiveModelOutput('voice-call-stt','text',result.text,result.detail?.requestId,role,body.attemptId);
  return result;
}
async function showVoiceResult(form,status,sound){
  if(!form.isConnected)return;
  if(audioUrl)URL.revokeObjectURL(audioUrl);
  audioUrl=URL.createObjectURL(sound);
  const player=document.createElement('audio');
  player.controls=true;
  player.src=audioUrl;
  form.querySelector('#audioResult').replaceChildren(player);
  status.textContent='试听已生成，点击播放。';
}
function changeProtocol(e){
  if(e.target.form?.id==='voiceModelForm'&&['capability','protocol'].includes(e.target.name)){
    const form=e.target.form,local=form.elements.protocol.value==='openai-compatible-stt';
    if(local)form.elements.capability.value='stt';
    form.querySelector('[data-tts-fields]').hidden=form.elements.capability.value!=='tts';
    form.querySelector('[data-local-stt]').hidden=!local;
    return;
  }
}

function releaseVoicePreview(){
  if(audioUrl){URL.revokeObjectURL(audioUrl);audioUrl='';}
}

  return {releaseVoicePreview,voiceModelFields,voiceDraft,voiceModelAction,voiceModelBody,
    testRoleVoice,requestVoice,voiceUpload,transcribeVoice,changeProtocol};
}
