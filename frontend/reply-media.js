function createReplyMedia({coreModelRequest,legacyStore,state,pageWrites,route,pic,save,managedTasks,chatJobs,avatarAttempts,
    avatarChangeEnabled,modelClient,textRequestFailure,activeVoiceReceipts,taskTextHash,saveRecoveredTask,
    refreshRecoveredChat,generateAppImage,voiceAPI,requestVoice,voiceUpload,uuid}){
async function completeCharAvatar(action,char,job,avatarSession){
  if(action.type!=='change_avatar'||avatarAttempts.has(job.message))return;
  const signal=AbortSignal.any([job.controller.signal,job.avatarController.signal]);
  const version=pageWrites.saveVersion, previous=char.avatar;
  const role=char.id,source=job.message,turn=source.turnId;
  const checkSaved=legacyStore.avatarGuard?.(role,source);
  const guard=()=>{
    signal.throwIfAborted();
    if(!avatarChangeEnabled()||route.page!=='chat'||route.roleId!==char.id||chatJobs.get(char.id)!==job||
      char.id!==role||!state.roles.includes(char)||!state.messages.includes(source)||source.revoked||
      job.message!==source||source.turnId!==turn||char.avatar!==previous||!checkSaved&&pageWrites.saveVersion!==version)
      throw Error('request_cancelled');
    if(checkSaved)checkSaved();
    else legacyStore.requireVersion(version);
  };
  const verifySession=async()=>{
    const session=await modelClient().modelSettings('/session',{signal:AbortSignal.any([signal,AbortSignal.timeout(2000)]),autoConnect:false});
    if(session.sessionBinding!==avatarSession)throw Error('avatar_session_changed');
  };
  try{
    guard();
    if(pageWrites.outstandingSaves||pageWrites.pendingStateSave)return;
    avatarAttempts.add(job.message);
    await verifySession();
    guard();
    const image=await generateAppImage(action.imagePrompt,signal,'character-avatar',uuid(),{autoConnect:false,role:char.id,source:'mcp',maxEdge:512});
    if(checkSaved)await pageWrites.waitForSaves(signal);
    guard();
    if(!pic(image))return;
    await verifySession();
    guard();
    await save({char,image,guard,verifySession,avatarCheck:checkSaved&&guard});
  }catch{}
}
function charMediaEnabled(kind){
  return kind==='voice'?state.settings.charAutoVoice===true:kind==='image'&&state.settings.charAutoImage===true;
}
async function saveChatPhoto(source,photo,id=uuid()){
  const image={id,role:source.role,author:source.author,kind:'photo',text:'',photo,createdAt:Date.now()};
  if(source.text)image.imageSourceId=source.id||(source.id=uuid());
  state.messages.push(image);
  try{
    if(!await save())throw Error('配图未保存。');
  }catch(error){
    state.messages=state.messages.filter(item=>item!==image);
    throw error;
  }
}
function wakeAllowed(data,message){
  if(message.kind!=='proactive')return !message.charMedia?.wake;
  const origin=message.charMedia?.wake;
  if(typeof origin?.autonomous!=='boolean'||typeof origin.sense!=='boolean')return false;
  const char=data.roles.find(r=>r.id===message.role);
  return char?.permissions?.[0]===true&&(!origin.sense||char.permissions?.[14]===true)&&
    (origin.autonomous||data.settings.toggle0===true);
}
async function verifyWake(message,signal){
  if(!wakeAllowed(state,message))return false;
  const origin=message.charMedia?.wake;
  if(!origin||!origin.autonomous&&!origin.sense)return true;
  const current=await coreModelRequest('/wake-v2',{method:'POST',body:{role:message.role},signal});
  return (!origin.autonomous||current.settings?.enabled===true&&current.grants?.enabled===true)&&
    (!origin.sense||current.available?.sense===true)&&wakeAllowed(state,message);
}
async function recoverCharMedia(kind,context,result,body,signal){
  if(context.purpose!=='private-chat-auto-'+kind)return false;
  const {role,attemptId}=context;
  const candidates=data=>data.messages.filter(m=>m.role===role&&m.charMedia?.id===attemptId);
  const [source,another]=candidates(state);
  if(!source||another||!source.id||!source.text||source.author!=='char'||source.revoked||
     source.charMedia.kind!==kind||legacyStore.isHistoryOnly?.(role,source.id))return false;
  const {id,text,turnId,attemptId:replyAttempt}=source;
  const digest=await taskTextHash(body);
  const check=async(data,done=false)=>{
    const [row,extra]=candidates(data);
    const char=data.roles.find(item=>item.id===role);
    if(!char||!row||extra||!wakeAllowed(data,row)||row.kind!==source.kind||
       row.charMedia.wake?.sense!==source.charMedia.wake?.sense||row.charMedia.wake?.autonomous!==source.charMedia.wake?.autonomous||row.id!==id||row.author!=='char'||row.revoked||row.text!==text||
       row.turnId!==turnId||row.attemptId!==replyAttempt||row.charMedia.kind!==kind||
       row.charMedia.status!==(done?'done':'pending')||data.settings?.[kind==='image'?'charAutoImage':'charAutoVoice']!==true)return false;
    if(done&&(!row.charMedia.generated||row.charMedia.resultHash!==digest))return false;
    if(kind==='image'){
      const image=data.messages.find(m=>m.id===attemptId);
      return done?Boolean(image&&!image.revoked&&image.author==='char'&&image.role===role&&image.kind==='photo'&&
        image.imageSourceId===id&&image.photo):!image;
    }
    return Boolean(row.generatedVoice?.base64)===done&&context.textHash===await taskTextHash(text)&&
      context.voiceIdHash===await taskTextHash(char.voiceId||'')&&context.voiceBaseHash===await taskTextHash(char.voiceBase||'');
  };
  if(source.charMedia.status==='done'){
    await legacyStore.requireCurrent?.();
    return check(state,true);
  }
  if(!await check(state)||signal?.aborted||!await verifyWake(source,signal))return false;
  const {image,mime,audio}=result;
  if(kind==='image'){
    if(typeof image!=='string'||!image.startsWith('data:image/')||!pic(image))return false;
    const decoded=new Image();
    decoded.src=image;
    await decoded.decode();
  }else if(mime!=='audio/mpeg'||typeof audio!=='string'||!audio||audio.length>Math.ceil(10*1024*1024/3)*4||
           atob(audio).length>10*1024*1024)return false;
  const createdAt=Date.now();
  const saved=await saveRecoveredTask(signal,data=>check(data),data=>{
    const messages=data.messages.map(m=>m.id===id&&m.role===role?
      {...m,charMedia:{...m.charMedia,status:'done',generated:true,resultHash:digest},
        ...(kind==='voice'&&{generatedVoice:{mime,base64:audio}})}:m);
    if(kind==='image')messages.push({id:attemptId,role,author:'char',kind:'photo',text:'',photo:image,imageSourceId:id,createdAt});
    return {messages};
  },undefined,()=>verifyWake(source,signal));
  if(saved)refreshRecoveredChat(role);
  return saved;
}
async function completeCharMedia(message,char,signal,permitted=()=>true){
  const session=globalThis.snowAccount?.signal;
  const media=message.charMedia;
  if(media.kind==='voice')activeVoiceReceipts.add(media);
  const speaker={id:char.id,voiceId:char.voiceId,voiceBase:char.voiceBase,text:message.text};
  const current=()=>state.messages.includes(message)&&message.charMedia===media;
  const check=()=>{
    signal.throwIfAborted();
    if(!current()||!permitted()||!wakeAllowed(state,message)||!charMediaEnabled(media.kind)||message.role!==speaker.id||message.text!==speaker.text||
      media.kind==='voice'&&(!state.roles.includes(char)||message.author!=='char'||
        char.voiceId!==speaker.voiceId||char.voiceBase!==speaker.voiceBase))throw Error('request_cancelled');
  };
  try{
    check();
    if(media.wake&&!await verifyWake(message,signal))throw Error('request_cancelled');
    check();
    if(media.kind==='voice'){
      const settings=await voiceAPI('/settings',{signal});
      check();
      if(!message.text.trim()||message.text.trim().length>5000)throw Error('voice_text_length');
      const sound=await requestVoice({text:message.text,billRole:char.id,voiceId:char.voiceId||undefined,voiceBase:char.voiceBase||undefined,
        signal,expectedRevision:settings.revision,feature:'private-chat-auto-voice',attemptId:media.id});
      check();
      const audio=await voiceUpload(sound,signal);
      check();
      if(media.wake&&!await verifyWake(message,signal))throw Error('request_cancelled');
      check();
      message.generatedVoice={mime:audio.mime,base64:audio.audio};
    }else{
      const photo=await generateAppImage('Generate an original scene for this fictional conversation. Do not include captions or private information. Description: '+
        media.description,signal,'private-chat-auto-image',media.id,{check,role:char.id});
      check();
      if(media.wake&&!await verifyWake(message,signal))throw Error('request_cancelled');
      check();
      media.generated=true;
      media.status='done';
      await saveChatPhoto(message,photo,media.id);
      globalThis.snowAccount?.confirmTurn?.(media.id);
      return;
    }
    media.generated=true;
    media.status='done';
    if(!await save())throw Error('媒体未保存。');
    globalThis.snowAccount?.confirmTurn?.(media.id);
  }catch(error){
    if(!current()||session?.aborted&&managedTasks)return;
    if(media.status==='done'&&media.kind==='voice')delete message.generatedVoice;
    media.status=signal.aborted||error.message==='request_cancelled'?'cancelled':'failed';
    await save();
    if(media.status==='failed')return (media.kind==='voice'?'语音生成失败 · ':'配图失败 · ')+textRequestFailure(error);
  }finally{
    if(media.kind==='voice')activeVoiceReceipts.delete(media);
  }
}

  return {completeCharAvatar,charMediaEnabled,saveChatPhoto,recoverCharMedia,completeCharMedia};
}
