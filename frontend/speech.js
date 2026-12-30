function createSpeech({legacyStore,phoneDialogs,state,syncChatWithdrawals,downloadBlob,voiceAPI,voiceAddressText,
    requestVoice,saveMessageVoice,textRequestFailure}){
const messageAudio=new WeakMap();
let currentSpeech=null, press=null, suppressBubbleUntil=0;
function activeVoice(settings){
  const profile=settings.configs.find(item=>item.id===settings.active.tts);
  if(!profile)throw Error('请先激活语音合成配置。');
  return profile;
}
function clearMessageAudio(message){
  messageAudio.get(message)?.controller.abort();
  messageAudio.delete(message);
  if(currentSpeech?.message===message)stopSpeech();
}
async function voiceBlob(message){
  const {id,role,text,attemptId}=message;
  const verify=()=>{
    if(message.revoked||message.id!==id||message.role!==role||message.attemptId!==attemptId||
       message.text!==text||(id||message.author)&&!state.messages.includes(message))throw Error('request_cancelled');
  };
  verify();
  const saved=state.couples?.[role]?.keepsakes?.[id];
  const favorite=saved&&['user','both'].includes(saved.by)&&saved.text===text&&saved.sourceAttempt===attemptId?saved.audio:null;
  if(message.kind==='voiceMessage'||message.generatedVoice||message.savedVoice?.audio||favorite){
    const {mime,base64}=(message.kind==='voiceMessage'?message.recording:message.generatedVoice||message.savedVoice?.audio||favorite)||{};
    if(!['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/mpeg'].includes(mime)||typeof base64!=='string'){
      throw Error('这条消息的录音无法读取。');
    }
    if(legacyStore.audio&&/^(?:snow-phone|nellie)-media:/.test(base64)){
      const file=await legacyStore.audio(base64);
      verify();
      return file;
    }
    return new Blob([Uint8Array.from(atob(base64),char=>char.charCodeAt(0))],{type:mime});
  }
  if(!message.text)throw Error('这条消息没有可朗读的文字。');
  const character=state.roles.find(r=>r.id===message.role);
  const settings=await voiceAPI('/settings');
  if(id&&legacyStore.chatWithdrawals)await legacyStore.withSaveLock(()=>syncChatWithdrawals(true));
  verify();
  const config=activeVoice(settings);
  const voiceId=character?.voiceId||config.voiceId;
  if(!voiceId)throw Error('请先为角色或语音配置填写 Voice ID。');
  const signature=JSON.stringify([text,voiceId,character?.voiceBase,settings.revision,config.id]);
  const reusable=messageAudio.get(message);
  if(reusable?.signature===signature)return reusable.audio;
  if(reusable)clearMessageAudio(message);
  const controller=new AbortController();
  const audio=requestVoice({text,billRole:message.role,voiceId:character?.voiceId,voiceBase:character?.voiceBase,
    expectedRevision:settings.revision,feature:'private-chat-tts',signal:controller.signal});
  const entry={signature,audio,controller};
  messageAudio.set(message,entry);
  try{return await audio;}
  catch(error){if(messageAudio.get(message)===entry)messageAudio.delete(message);throw error;}
}
function stopSpeech(){
  if(!currentSpeech)return;
  const {audio,url,button}=currentSpeech;
  audio.pause();
  if(url)URL.revokeObjectURL(url);
  if(button.hasAttribute('aria-pressed')){
    button.setAttribute('aria-pressed','false');
    button.setAttribute('aria-label','播放录音');
    if(button.hasAttribute('data-saved-voice'))button.textContent=voiceAddressText('播放录音','Play audio');
  }else{
    button.textContent='▶';button.setAttribute('aria-label','播放语音');
  }
  currentSpeech=null;
}
function showSavedVoiceFallback(button,message){
  const bubble=button.closest('[data-character-voice]');
  if(!bubble?.isConnected||!message.generatedVoice||message.revoked)return false;
  const status=document.createElement('small'),save=document.createElement('button');
  status.dataset.voiceFallback='';
  status.setAttribute('role','status');
  status.textContent=voiceAddressText('当前浏览器无法播放，可查看文字或保存语音。','This browser cannot play this clip. View the transcript or save the audio.');
  save.type='button';
  save.textContent=voiceAddressText('保存语音','Save audio');
  save.addEventListener('click',async event=>{
    event.stopPropagation();
    save.disabled=true;
    try{
      const file=await voiceBlob(message);
      if(save.isConnected&&message.generatedVoice&&!message.revoked){
        await saveMessageVoice(message,file);
        downloadBlob(file,'voice.mp3');
      }
    }catch{
      status.textContent=voiceAddressText('暂时读不到这条语音，请刷新后再试。','The audio is unavailable. Reload and try again.');
    }finally{save.disabled=false;}
  });
  status.appendChild(save);
  bubble.appendChild(status);
  return true;
}
async function playMessageVoice(button,message,automatic=false){
  if(currentSpeech?.message===message){stopSpeech();return;}
  button.disabled=true;
  const time=button.parentElement.querySelector('[data-voice-time]');
  let retry=false;
  try{
    if(time)time.textContent='生成中';
    button.closest('[data-character-voice]')?.querySelector('[data-voice-fallback]')?.remove();
    const saved=legacyStore.savedVoiceUrl?.(message);
    const blob=saved&&!legacyStore.media?undefined:await voiceBlob(message);
    if(!button.isConnected||automatic&&(state.settings.toggle1!==true||document.visibilityState!=='visible'||currentSpeech))return;
    stopSpeech();
    const url=blob?URL.createObjectURL(blob):undefined;
    const audio=new Audio(url||saved);
    currentSpeech={audio,url,button,message};
    const update=()=>{const seconds=Math.floor(audio.currentTime);time.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
    if(time)audio.addEventListener('timeupdate',update);
    audio.addEventListener('ended',()=>{if(currentSpeech?.audio===audio)stopSpeech();});
    if(button.hasAttribute('aria-pressed'))button.setAttribute('aria-pressed','true');
    else button.textContent='■';
    button.setAttribute('aria-label','停止语音');
    if(button.hasAttribute('data-saved-voice'))button.textContent=voiceAddressText('停止语音','Stop audio');
    try{await audio.play();}
    catch(error){
      if(currentSpeech?.audio!==audio)return;
      if(!button.isConnected){stopSpeech();return;}
      if(!saved||error.name!=='NotSupportedError')throw error;
      // Some native players need an authenticated URL, others require the original bytes.
      if(url)audio.src=saved;
      else{
        const file=await voiceBlob(message);
        if(currentSpeech?.audio!==audio)return;
        if(!button.isConnected||message.revoked||automatic&&document.visibilityState!=='visible'){stopSpeech();return;}
        currentSpeech.url=URL.createObjectURL(file);
        audio.src=currentSpeech.url;
      }
      await audio.play();
    }
  }catch(error){
    if(currentSpeech?.button===button)stopSpeech();
    if(time)time.textContent='未播放';
    if(automatic||!button.isConnected||error.name==='NotSupportedError'&&showSavedVoiceFallback(button,message))return;
    if(error.message==='voice_permission_denied'){
      retry=await phoneDialogs.confirm(textRequestFailure(error),voiceAddressText('重试','Retry'));
    }else phoneDialogs.alert(error.detail?.operation==='tts'?textRequestFailure(error):error.message);
  }
  finally{button.disabled=false;}
  if(retry&&button.isConnected&&!message.revoked&&state.messages.includes(message))return playMessageVoice(button,message);
}

  return {messageAudio,activeVoice,clearMessageAudio,voiceBlob,stopSpeech,playMessageVoice,
    get currentSpeech(){return currentSpeech;},get press(){return press;},
    set press(value){press=value;},get suppressBubbleUntil(){return suppressBubbleUntil;},
    set suppressBubbleUntil(value){suppressBubbleUntil=value;}};
}
