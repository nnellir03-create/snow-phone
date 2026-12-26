function createCalls({state,systemLocale,route,view,esc,pic,name,avatar,modelConversation,save,accountMode,
    dailyChange,requestGlobalText,textRequestFailure,characterPersona,stopSpeech,uiIcon,
    voiceAPI,recordingApi,requestVoice,transcribeVoice,render,uuid,controlsApi,
    closeFloatingSelect}){
function chatBackdrop(){
  const picture=pic(state.settings.chatWallpaper);
  const shade={'暖杏色':'#FFF6ED','浅紫色':'#F8F5FF'}[state.settings.background]||'';
  return {picture,background:picture?"center top / cover no-repeat url('"+picture+"')":shade};
}
function formatCallDuration(seconds){
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
function canReceiveAgentCall(id){
  return document.visibilityState==='visible'&&!recordingApi.sttRecording&&!document.querySelector('.voice-call,dialog[open]')&&
    state.roles.some(char=>char.id===id);
}
function mayOfferAgentCall(id){
  if(!canReceiveAgentCall(id))return false;
  const last=state.messages.findLast(m=>m.role===id&&!m.revoked&&(m.author==='user'||m.kind==='voiceCall'));
  // Do not ring again after a declined or missed call until the user returns to this chat.
  return last?.kind!=='voiceCall'||last.author!=='char'||last.callStatus==='answered';
}
function showAgentVoiceCall(id,eventId){
  if(!canReceiveAgentCall(id)||typeof eventId!=='string'||!eventId.trim()||
    state.messages.some(m=>m.role===id&&m.kind==='voiceCall'&&m.callEventId===eventId))return;
  stopSpeech();
  openVoiceCall(state.roles.find(char=>char.id===id),eventId);
}
function ringVoiceCall(){
  // The incoming screen still works if the browser blocks sound before a gesture.
  let context,timer;
  const stop=()=>{
    clearInterval(timer);
    if(context)void context.close().catch(()=>{});
    context=undefined;
  };
  try{
    context=new AudioContext();
    const chime=()=>{
      if(context.state!=='running')return;
      const now=context.currentTime;
      for(const [pitch,delay] of [[523,0],[659,.17],[784,.34]]){
        const tone=context.createOscillator(),volume=context.createGain(),start=now+delay;
        tone.frequency.value=pitch;
        volume.gain.setValueAtTime(0,start);
        volume.gain.linearRampToValueAtTime(.05,start+.02);
        volume.gain.exponentialRampToValueAtTime(.0001,start+.43);
        tone.connect(volume).connect(context.destination);
        tone.start(start);tone.stop(start+.44);
      }
    };
    chime();
    timer=setInterval(chime,2600);
  }catch{stop();}
  return stop;
}
function openVoiceCall(char,eventId){
  if(!char||document.querySelector('.voice-call'))return;
  const phone=view.closest('.phone');
  const en=systemLocale()==='en';
  const t=(zh,english)=>en?english:zh;
  const prior=state.settings.voiceCall||{};
  const languages=[['','',t('自动','Automatic')],['zh-Hans','zh','简体中文'],['zh-Hant','zh','繁體中文'],
    ['en','en','English'],['ja','ja','日本語'],['ko','ko','한국어']];
  const preferences={language:languages.some(([id])=>id===prior.language)?prior.language:'',
    pause:Math.min(40,Math.max(10,Math.round(Number(prior.pause)||10))),history:prior.history!==false,
    archive:prior.archive===true,memory:prior.memory===true};
  const {picture:wallpaper,background}=chatBackdrop();
  const icons={
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    gear:'<path d="m10 3-.6 2.3-1.8 1-2.3-.6-2 3.4L5 10.8v2.4l-1.7 1.7 2 3.4 2.3-.6 1.8 1 .6 2.3h4l.6-2.3 1.8-1 2.3.6 2-3.4-1.7-1.7v-2.4l1.7-1.7-2-3.4-2.3.6-1.8-1L14 3z"/><circle cx="12" cy="12" r="3"/>',
    mic:'<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/>',
    muted:'<path d="m3 3 18 18M9 9v3a3 3 0 0 0 5.1 2.1M9 5a3 3 0 0 1 6 0v5m2.9 5A7 7 0 0 0 19 11M5 11a7 7 0 0 0 10.5 6.1M12 18v3m-3 0h6"/>'
  };
  const glyph=id=>icons[id]?'<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[id]+'</svg>':uiIcon(id);
  const action=(attr,label,icon,style='')=>'<button type="button" class="call-icon '+style+'" '+attr+' aria-label="'+esc(label)+'">'+glyph(icon)+'</button>';
  const dialog=document.createElement('section');
  const decline=t('拒接','Decline'),answer=t('接听','Answer');
  const lobby=eventId?'<span>'+t('邀请你语音通话','Incoming voice call')+'</span><div class="call-answer-options"><div>'+
    action('data-call-decline',decline,'extraPhone','call-end')+decline+'</div><div>'+
    action('data-call-start',answer,'extraPhone','call-start')+answer+'</div></div>':
    action('data-call-start',t('开始通话','Start call'),'extraPhone','call-start');
  dialog.className=eventId?'voice-call ringing':'voice-call';
  dialog.setAttribute('role','dialog');
  dialog.setAttribute('aria-modal','true');
  if(background)dialog.style.background=background;
  dialog.setAttribute('aria-label',name(char)+' · '+(eventId?t('语音来电','Incoming voice call'):t('语音通话','Voice call')));
  dialog.innerHTML='<div class="call-screen"><header class="call-top">'+action('data-call-exit',t('退出通话','Exit call'),'close')+
    '<time data-call-time hidden>0:00</time>'+action('data-call-settings aria-expanded="false"',t('通话设置','Call settings'),'gear')+'</header>'+
    '<section class="call-lobby" data-call-lobby>'+(eventId||!wallpaper?avatar(char):'')+'<h2>'+esc(name(char))+'</h2>'+lobby+'</section>'+
    '<section class="call-active" data-call-active hidden><div data-transcript aria-live="polite"></div><p role="status"></p><audio hidden></audio>'+
    '<div class="call-dock"><form class="call-composer"><input name="message" maxlength="4000" placeholder="'+t('输入通话消息','Type a message')+
    '" aria-label="'+t('通话消息','Call message')+'" autocomplete="off" required><button class="call-icon" type="submit" aria-label="'+t('发送','Send')+'">'+glyph('searchSubmit')+'</button></form>'+
    '<div class="call-controls">'+action('data-talk aria-pressed="false"',t('开麦','Unmute microphone'),'muted','call-mic')+
    action('data-end',t('挂断','End call'),'extraPhone','call-end')+'</div></div></section></div>'+
    '<div class="call-settings-shade" hidden><section class="call-settings-panel" aria-label="'+t('通话设置','Call settings')+'"><header><h3>'+t('通话设置','Call settings')+
    '</h3><button type="button" class="soft" data-call-done>'+t('完成','Done')+'</button></header><div class="call-settings-group">'+
    '<label class="call-setting-row">'+t('语音识别语言','Speech recognition language')+'<select name="language">'+languages.map(([id,,label])=>
      '<option value="'+id+'" '+(id===preferences.language?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
    '<label class="call-setting-row">'+t('停顿阈值','Pause threshold')+'<input name="pause" type="range" min="10" max="40" value="'+preferences.pause+'"><output></output></label></div>'+
    '<div class="call-settings-group"><label class="call-setting-row check">'+t('共享历史聊天','Share chat history')+
    '<input name="history" type="checkbox" '+(preferences.history?'checked':'')+'></label><label class="call-setting-row check">'+
    t('写入后台聊天历史','Save to chat history')+'<input name="archive" type="checkbox" '+(preferences.archive?'checked':'')+'></label>'+
    '<label class="call-setting-row check">'+t('写入记忆','Save to memory')+'<input name="memory" type="checkbox" '+(preferences.memory?'checked':'')+'></label></div></section></div>';
  document.body.append(dialog);
  phone.inert=true;
  const find=selector=>dialog.querySelector(selector);
  const status=find('[role=status]'),transcript=find('[data-transcript]'),audio=find('audio'),mic=find('[data-talk]');
  const composer=find('.call-composer'),send=composer.querySelector('button'),sheet=find('.call-settings-shade'),gear=find('[data-call-settings]');
  const lifetime=new AbortController(),sessionTurns=[];
  const maxAudioBytes=10*1024*1024;
  let voiceSettings,voiceReady,live=false,muted=true,micRevision=0,micCapture,micRelease,recognition,recognitionQueue=Promise.resolve(),recognized=[],lastSpeech=0,
    silenceTimer,callClock,callStarted,audioUrl,busy=false,playing=false;
  const updateMic=()=>{
    mic.setAttribute('aria-pressed',String(!muted));
    mic.setAttribute('aria-label',muted?t('开麦','Unmute microphone'):t('闭麦','Mute microphone'));
    mic.innerHTML=glyph(muted?'muted':'mic');
  };
  const showSheet=visible=>{
    if(!visible&&sheet.contains(controlsApi.floatingSelect?.select))closeFloatingSelect();
    sheet.hidden=!visible;
    find('.call-screen').inert=visible;
    gear.setAttribute('aria-expanded',String(visible));
    if(visible)find('[name=language]').focus();
    else gear.focus();
  };
  const showPause=()=>{find('.call-setting-row output').textContent=preferences.pause+t(' 分钟',' min');};
  showPause();
  gear.onclick=()=>showSheet(sheet.hidden);
  find('[data-call-done]').onclick=()=>showSheet(false);
  sheet.onclick=event=>{if(event.target===sheet)showSheet(false);};
  const settingsChanged=(event,persist=true)=>{
    if(event.target.name==='pause'){
      preferences.pause=event.target.valueAsNumber;showPause();scheduleSpeech();
    }else if(event.target.name==='language')preferences.language=event.target.value;
    else if(['history','archive','memory'].includes(event.target.name))preferences[event.target.name]=event.target.checked;
    if(persist){
      state.settings.voiceCall={...preferences};
      void save();
    }
  };
  sheet.addEventListener('input',event=>{if(event.target.name==='pause')settingsChanged(event,false);});
  sheet.addEventListener('change',settingsChanged);
  const clearAudio=()=>{
    audio.onended=null;audio.onerror=null;
    audio.pause();audio.removeAttribute('src');
    if(audioUrl)URL.revokeObjectURL(audioUrl);
    audioUrl=undefined;playing=false;
  };
  function stopRecorder(capture){
    if(!capture||capture.recorder.state==='inactive')return Promise.resolve();
    const done=new Promise(resolve=>{capture.onStop=resolve;});
    capture.recorder.stop();
    return done;
  }
  function queueRecognition(capture,blob){
    const session=recognition;
    if(muted||!session||session.signal.aborted||!capture.detected||!blob.size||blob.size>maxAudioBytes)return;
    const language=languages.find(([id])=>id===preferences.language)?.[1]||undefined;
    recognitionQueue=recognitionQueue.then(async()=>{
      const signal=AbortSignal.any([session.signal,AbortSignal.timeout(90000)]);
      signal.throwIfAborted();
      const speech=(await transcribeVoice(blob,signal,voiceSettings.revision,language,char.id)).text.trim();
      signal.throwIfAborted();
      if(speech){recognized.push(speech);scheduleSpeech();}
    }).catch(error=>{
      if(!session.signal.aborted&&!lifetime.signal.aborted)status.textContent=textRequestFailure(error);
    });
  }
  function stopRecognition(){
    recognition?.abort();
    recognition=undefined;
    recognitionQueue=Promise.resolve();
    recognized=[];
    lastSpeech=0;
    clearTimeout(silenceTimer);
  }
  async function releaseMic(){
    const capture=micCapture;
    micCapture=undefined;
    if(!capture)return;
    clearInterval(capture.sample);
    capture.keep=false;
    const stopped=stopRecorder(capture);
    capture.stream.getTracks().forEach(track=>track.stop());
    void capture.context.close().catch(()=>{});
    await stopped;
  }
  function scheduleSpeech(){
    clearTimeout(silenceTimer);
    if(!live||muted||!lastSpeech)return;
    // This timer measures time since actual input audio crossed the local speech gate.
    const delay=Math.max(0,lastSpeech+preferences.pause*60000-Date.now());
    silenceTimer=setTimeout(()=>void deliverSpeech(),delay);
  }
  async function deliverSpeech(){
    if(!live||muted||lifetime.signal.aborted||!lastSpeech)return;
    if(busy||playing){silenceTimer=setTimeout(()=>void deliverSpeech(),1000);return;}
    const session=recognition;
    busy=true;
    send.disabled=true;
    try{
      await stopRecorder(micCapture);
      await recognitionQueue;
      if(muted||!session||session!==recognition||session.signal.aborted)return;
      clearTimeout(silenceTimer);
      lastSpeech=0;
      const text=recognized.join('\n');
      recognized=[];
      if(text)await respond(text,AbortSignal.any([lifetime.signal,AbortSignal.timeout(90000)]));
    }catch(error){if(!lifetime.signal.aborted)status.textContent=textRequestFailure(error);}
    finally{busy=false;send.disabled=false;}
  }
  async function respond(text,signal){
    signal.throwIfAborted();
    clearAudio();
    if(micCapture?.recorder.state==='recording')micCapture.recorder.pause();
    const bubble=(value,mine)=>{
      const line=document.createElement('p');
      line.className='call-message'+(mine?' mine':'');
      line.textContent=value;
      transcript.append(line);
      transcript.scrollTop=transcript.scrollHeight;
    };
    bubble(text,true);
    status.textContent='';
    const history=[...(preferences.history?modelConversation(char.id).filter(item=>!item.kind&&typeof item.text==='string'&&item.text.length<=16000)
      .slice(-16).map(item=>({role:item.author==='user'?'user':'assistant',text:item.text})):[]),...sessionTurns]
      .slice(-16).map(({role,text})=>({role,text}));
    const textReply=(await requestGlobalText('voice-call-text',{current:{text},history,
      persona:characterPersona(char),
      app:{responseLanguage:'en'}},signal,undefined,{role:char.id})).trim();
    if(!textReply)throw Error(t('Char 没有返回回复。','Char returned an empty reply.'));
    signal.throwIfAborted();
    bubble(textReply,false);
    const now=Date.now();
    sessionTurns.push({role:'user',text,createdAt:now},{role:'assistant',text:textReply,createdAt:now+1});
    status.textContent='';
    await voiceReady;
    signal.throwIfAborted();
    const model=voiceSettings?.configs.find(item=>item.id===voiceSettings.active.tts);
    const compatible=char.voiceId&&(char.voiceBase??'https://api.elevenlabs.io/v1/')===model?.base;
    if(!model||!compatible&&!model.voiceId)return;
    const {splitSpeech}=await import(new URL('voice-runtime/speech-segmenter.mjs',location.href).href);
    const {segments}=splitSpeech(textReply,true,{profile:'intimate'}), parts=[];
    for(const segment of segments){
      signal.throwIfAborted();
      try{
        parts.push(await requestVoice({billRole:char.id,voiceId:compatible?char.voiceId:undefined,voiceBase:compatible?char.voiceBase:undefined,
          text:segment,signal,expectedRevision:voiceSettings.revision,feature:'voice-call-tts'}));
      }catch(error){
        signal.throwIfAborted();
        status.textContent=t('语音播报失败，文字回复已保留。','Voice playback failed. The text reply is still available.')+' · '+textRequestFailure(error);
        return;
      }
    }
    signal.throwIfAborted();
    let index=0;
    const playNext=async()=>{
      clearAudio();
      if(lifetime.signal.aborted||index>=parts.length)return;
      playing=true;
      audioUrl=URL.createObjectURL(parts[index++]);audio.src=audioUrl;
      audio.onended=()=>void playNext();
      audio.onerror=()=>{clearAudio();};
      await audio.play().catch(()=>{});
    };
    await playNext();
  }
  function sample(capture){
    if(busy||playing||muted||capture!==micCapture)return;
    capture.analyser.getFloatTimeDomainData(capture.samples);
    const rms=Math.sqrt(capture.samples.reduce((sum,value)=>sum+value*value,0)/capture.samples.length);
    const now=Date.now();
    if(rms>=0.025){
      capture.detected=true;lastSpeech=now;scheduleSpeech();
      if(capture.recorder.state==='inactive'&&!capture.onStop)capture.recorder.start(500);
      else if(capture.recorder.state==='paused')capture.recorder.resume();
    }else if(capture.recorder.state==='recording'&&now-lastSpeech>=650&&!capture.onStop){
      void stopRecorder(capture).catch(()=>{});
    }
  }
  mic.onclick=async()=>{
    if(!live)return;
    const revision=++micRevision;
    muted=!muted;updateMic();
    if(muted){stopRecognition();micRelease=releaseMic().catch(()=>{});return;}
    await micRelease;
    await voiceReady;
    if(muted||revision!==micRevision||lifetime.signal.aborted)return;
    if(!voiceSettings?.active.stt||!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder||!window.AudioContext)return;
    let stream,context;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
      if(revision!==micRevision||lifetime.signal.aborted){stream.getTracks().forEach(track=>track.stop());return;}
      context=new AudioContext();
      const analyser=context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      await context.resume();
      if(revision!==micRevision||lifetime.signal.aborted){stream.getTracks().forEach(track=>track.stop());await context.close();return;}
      const recorder=new MediaRecorder(stream,{audioBitsPerSecond:24000});
      recognition=new AbortController();
      const capture={stream,context,analyser,recorder,samples:new Float32Array(analyser.fftSize),chunks:[],bytes:0,detected:false,keep:true};
      recorder.ondataavailable=event=>{
        if(!event.data.size)return;
        capture.bytes+=event.data.size;
        if(capture.bytes<=maxAudioBytes)capture.chunks.push(event.data);
        else if(micCapture===capture)void releaseMic().catch(()=>{});
      };
      recorder.onstop=()=>{
        const blob=new Blob(capture.chunks,{type:recorder.mimeType||capture.chunks[0]?.type});
        if(capture.keep&&capture.bytes<=maxAudioBytes)queueRecognition(capture,blob);
        capture.chunks=[];capture.bytes=0;capture.detected=false;
        capture.onStop?.();capture.onStop=undefined;
      };
      micCapture=capture;capture.sample=setInterval(()=>sample(capture),150);
    }catch{
      stream?.getTracks().forEach(track=>track.stop());
      if(context)void context.close().catch(()=>{});
      if(revision===micRevision){muted=true;updateMic();}
    }
  };
  composer.onsubmit=async event=>{
    event.preventDefault();
    const input=composer.elements.message,text=input.value.trim();
    if(!text||busy||!live)return;
    busy=true;send.disabled=true;input.value='';
    try{await respond(text,AbortSignal.any([lifetime.signal,AbortSignal.timeout(90000)]));}
    catch(error){if(!lifetime.signal.aborted)status.textContent=textRequestFailure(error);}
    finally{busy=false;send.disabled=false;}
  };
  let stopRinging,ringTimeout;
  const finishRinging=()=>{
    clearTimeout(ringTimeout);stopRinging?.();stopRinging=undefined;
    dialog.classList.remove('ringing');
  };
  find('[data-call-start]').onclick=()=>{
    if(live||lifetime.signal.aborted)return;
    finishRinging();
    live=true;
    find('[data-call-lobby]').hidden=true;find('[data-call-active]').hidden=false;
    find('[data-call-exit]').hidden=true;gear.hidden=true;
    mic.focus({preventScroll:true});
    const clock=find('[data-call-time]');callStarted=Date.now();clock.hidden=false;
    callClock=setInterval(()=>{
      clock.textContent=formatCallDuration(Math.floor((Date.now()-callStarted)/1000));
    },1000);
    voiceReady=voiceAPI('/settings',{signal:lifetime.signal}).then(value=>{voiceSettings=value;}).catch(()=>{});
  };
  const close=(unanswered='declined')=>{
    if(lifetime.signal.aborted)return;
    finishRinging();
    if(sheet.contains(controlsApi.floatingSelect?.select))closeFloatingSelect();
    live=false;lifetime.abort();clearTimeout(silenceTimer);clearInterval(callClock);
    stopRecognition();void releaseMic().catch(()=>{});clearAudio();dialog.remove();phone.inert=false;
    if(callStarted||eventId){
      const now=Date.now(),id=uuid(),durationSeconds=callStarted?Math.max(0,Math.floor((now-callStarted)/1000)):0;
      const text=callStarted?t('语音通话','Voice call'):unanswered==='missed'?t('未接语音通话','Missed voice call'):t('已拒接语音通话','Declined voice call');
      state.messages.push({id,role:char.id,author:eventId?'char':'user',kind:'voiceCall',text,durationSeconds,createdAt:now,
        ...(eventId?{callEventId:eventId,callStatus:callStarted?'answered':unanswered}:{})});
      const turns=preferences.archive&&sessionTurns.map(turn=>({text:turn.text,author:turn.role==='user'?'user':'char',
        createdAt:turn.createdAt,remembered:preferences.memory||undefined}));
      if(turns?.length)(state.callHistory??=[]).push({id,role:char.id,startedAt:callStarted,endedAt:now,durationSeconds,turns});
      void save().then(saved=>{
        if(saved&&accountMode&&turns?.length)for(const turn of turns)dailyChange(char).sources.add(turn);
      });
      if(route.page==='chat'&&route.roleId===char.id)render();
    }
    phone.querySelector('[data-action=extras]')?.focus({preventScroll:true});
  };
  find('[data-end]').onclick=()=>close();find('[data-call-exit]').onclick=()=>close();
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    event.preventDefault();
    if(!sheet.hidden)showSheet(false);else close();
  },{signal:lifetime.signal});
  if(eventId){
    find('[data-call-exit]').hidden=true;
    find('[data-call-decline]').onclick=()=>close();
    dialog.tabIndex=-1;
    dialog.focus({preventScroll:true});
    stopRinging=ringVoiceCall();
    ringTimeout=setTimeout(()=>close('missed'),30000);
    document.addEventListener('visibilitychange',()=>{
      if(!live&&document.hidden)close('missed');
    },{signal:lifetime.signal});
  }else find('[data-call-exit]').focus({preventScroll:true});
}

  return {chatBackdrop,formatCallDuration,mayOfferAgentCall,showAgentVoiceCall,openVoiceCall};
}
