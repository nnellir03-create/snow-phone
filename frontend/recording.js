function createRecording({route,view,textRequestFailure,voiceAPI,voicePanel,voiceDraft,voiceUpload}){
let sttRecording;
const chatRecordingDrafts=new WeakMap();
function sttMicIcon(){
  return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">'+
    '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/></svg>';
}
async function startSttRecording(button,source){
  if(sttRecording)return;
  const form=button.form,status=form.querySelector('[data-voice-status]');
  const chat=form.id==='chatForm',panel=form.querySelector('.chat-dictation'),transcript=form.elements.dictation;
  const model=chat?undefined:form.elements.model.value.trim(),bill=chat?{role:route.roleId,source:'chat',purpose:'dictation'}:{source:'test',purpose:'stt-preview'};
  let payload;
  try{if(!chat)payload=voiceDraft(form);}catch(error){status.textContent=error.message;return;}
  if(chat)panel.hidden=false;
  if(!chat&&(!model||!payload.base)){status.textContent='请先填写 API 地址及模型 ID。';return;}
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){status.textContent='此浏览器无法录音。';return;}
  const record={button,source,released:false,cancelled:false,controller:new AbortController()};
  sttRecording=record;
  const id=voicePanel.editor||undefined,language=form.elements.sttLanguage?.value||undefined;
  let stream,timer;
  try{
    status.textContent=chat?'按住麦克风说话，松开识别。':'';
    stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(record.released||!form.isConnected)return;
    const mime=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));
    const recorder=mime?new MediaRecorder(stream,{mimeType:mime}):new MediaRecorder(stream);
    const chunks=[];
    const clipReady=new Promise((resolve,reject)=>{
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||chunks[0]?.type}));
      recorder.onerror=()=>reject(Error('录音失败。'));
    });
    record.stop=()=>{
      if(recorder.state==='inactive')return;
      record.seconds=(performance.now()-started)/1000;
      recorder.stop();
    };
    recorder.start();
    const started=performance.now();
    button.setAttribute('aria-pressed','true');
    status.textContent=chat?'录音中，松开识别':'录音中，松开发送';
    timer=setTimeout(()=>{
      record.cancelled=true;
      record.stop();
    },15000);
    const clip=await clipReady;
    stream.getTracks().forEach(track=>track.stop());
    button.setAttribute('aria-pressed','false');
    if(!form.isConnected)return;
    if(record.cancelled){
      if(!chat||!panel.hidden)status.textContent=record.released?'':'录音超过 15 秒，请松开后重试。';
      return;
    }
    if(chat&&performance.now()-started<250){status.textContent='按住麦克风说话，松开识别。';return;}
    if(!clip.size)throw Error('没有录到声音，请按住麦克风再说话。');
    const signal=AbortSignal.any([AbortSignal.timeout(50000),record.controller.signal]),start=performance.now();
    status.textContent='正在识别…';
    const audio=await voiceUpload(clip,signal,undefined,language);
    const result=await voiceAPI(chat?'/stt':'/stt/test',{method:'POST',signal,bill,body:chat?audio:{...payload,model,id,audio}});
    if(!form.isConnected||record.cancelled)return;
    if(chat){
      chatRecordingDrafts.set(form,{mime:audio.mime,base64:audio.audio,seconds:record.seconds});
      transcript.value=result.text;
      transcript.hidden=false;
      status.textContent='识别结果';
    }else status.textContent=result.text+' · '+Math.round(performance.now()-start)+' ms';
  }catch(error){
    if(form.isConnected&&!record.cancelled)status.textContent=error.name==='NotAllowedError'?'请允许浏览器使用麦克风。':textRequestFailure(error);
  }finally{
    clearTimeout(timer);
    stream?.getTracks().forEach(track=>track.stop());
    button.setAttribute('aria-pressed','false');
    sttRecording=undefined;
  }
}
function releaseSttRecording(button,source,cancelled=false){
  const record=sttRecording;
  if(!record||record.button!==button||record.source!==source||record.released)return;
  record.released=true;
  record.cancelled=cancelled;
  record.stop?.();
}
view.addEventListener('pointerdown',event=>{
  const button=event.target.closest('[data-stt-record]');
  if(!button||event.button!==0||sttRecording)return;
  button.setPointerCapture(event.pointerId);
  void startSttRecording(button,event.pointerId);
});
for(const type of ['pointerup','pointercancel','lostpointercapture']){
  view.addEventListener(type,event=>releaseSttRecording(event.target.closest('[data-stt-record]'),event.pointerId,type!=='pointerup'));
}
view.addEventListener('keydown',event=>{
  const button=event.target.closest('[data-stt-record]');
  if(!button||![' ','Enter'].includes(event.key))return;
  event.preventDefault();
  if(!event.repeat)void startSttRecording(button,event.key);
});
view.addEventListener('keyup',event=>releaseSttRecording(event.target.closest('[data-stt-record]'),event.key));
view.addEventListener('contextmenu',event=>{if(event.target.closest('[data-stt-record]'))event.preventDefault();});
function cancelSttRecording(form,reason){
  if(!form||sttRecording?.button.form!==form)return;
  const record=sttRecording;
  record.cancelled=true;record.released=true;record.stop?.();record.controller.abort(reason);
}
view.addEventListener('click',event=>{
  const button=event.target.closest('[data-dismiss-dictation]');
  if(!button)return;
  const form=button.form;
  cancelSttRecording(form);
  chatRecordingDrafts.delete(form);
  form.elements.dictation.value='';
  form.elements.dictation.hidden=true;
  form.querySelector('.chat-dictation').hidden=true;
});

function detachRecorder(){
  if(sttRecording)cancelSttRecording(view.querySelector('#chatForm'),new DOMException('page_detached','AbortError'));
}

  return {detachRecorder,chatRecordingDrafts,sttMicIcon,cancelSttRecording,
    get sttRecording(){return sttRecording;}};
}
