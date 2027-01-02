function createModelRequests({legacyStore,state,reportSaveFailure,systemLocale,esc,pic,localDay,accountMode,dailyZone,
    chatReplyLanguages,voiceAddressText,useBookStore,uuid},linked){
async function archiveModelOutput(feature,kind,output,requestId,owner,attemptId){
  const now=new Date(),day=localDay(now);
  const record={id:'model-output:'+feature+':'+day+':'+uuid(),recordType:'model-output',
    feature,day,createdAt:now.toISOString(),kind,output,...(requestId?{requestId}:{}),...(accountMode&&owner?{roleId:owner}:{})};
  try{
    await useBookStore('readwrite',store=>store.put(record));
    if(attemptId)globalThis.snowAccount?.confirmTurn?.(attemptId);
  }
  catch(error){reportSaveFailure(error);}
}
function modelClient(){
  if(!globalThis.SnowPhoneModelClient)throw Error('model_client_missing');
  return globalThis.SnowPhoneModelClient;
}
// Keep diagnostics in this page only. No source strings, provider text or account writes.
const sceneDiagnostics=new Map();
async function sceneBinding(role,scope){
  if(!role||!linked.memoryPage.memoryPreview.live)return;
  try{return {...await linked.memoryPage.memoryPreview.binding(role,true,scope),role};}catch{return undefined;}
}
function recordSceneUsage(role,result){
  const info=result?.selection?.sceneContext;
  if(!role||!info||!['game','garden','moments','invitation','shopping','book'].includes(info.scope))return;
  if(!sceneDiagnostics.has(role))sceneDiagnostics.set(role,new Map());
  sceneDiagnostics.get(role).set(info.scope,{recent:info.recent,memories:info.memories,mode:info.mode,
    reason:info.reason,book:result.selection.worldbook,turns:result.selection.includedTurns,
    tokens:(result.estimatedTokens?.memory||0)+(result.estimatedTokens?.worldbook||0)});
}
function sceneUsage(role){
  const data=sceneDiagnostics.get(role);
  if(!data?.size)return '';
  const t=voiceAddressText;
  const labels={moments:t('朋友圈','Moments'),game:t('酒吧','Bar'),garden:t('花园','Garden'),
    invitation:t('亲密邀请','Invitation'),shopping:t('购物','Shopping'),book:t('阅读','Reading')};
  const reasons={disabled:t('读取关闭','Reading off'),unbound:t('未绑定','Unbound'),no_match:t('无匹配','No match'),
    timeout:t('超时','Timed out'),unavailable:t('检索不可用','Unavailable'),budget:t('预算不足','Over budget')};
  return [...data].map(([scope,item])=>{
    const fields=[labels[scope],item.mode==='style_only'?t('仅语气','Style only'):'',
      scope==='game'?t('局内轮数 ','Game turns ')+item.turns:'',
      t('近期消息 ','Recent ')+item.recent,t('记忆 ','Memories ')+item.memories,
      t('世界书 ','Worldbook ')+({included:t('已带入','Included'),partial:t('部分','Partial'),budget:t('超限','Over budget')}[item.book]||t('无','None')),
      reasons[item.reason],t('补充约 ','Extra ~')+item.tokens+' tokens'];
    return '<p data-keep-language>'+esc(fields.filter(Boolean).join(' · '))+'</p>';
  }).join('');
}
async function requestGlobalText(scene,input,signal,deferArchive,bill,daily,images){
  signal.throwIfAborted();
  const social=['moment-reply','moment-update-with-image','moment-update'].includes(scene);
  const invitation=scene==='together-invite'||scene==='together-invite-generate';
  const shopping=scene==='shopping-recommendation';
  const contextual=social||scene==='garden-note'||invitation||shopping||scene==='book-discussion';
  const sceneRef=contextual?await sceneBinding(bill?.role,scene):undefined;
  // Bound requests read private history from the role repository. Keep the book's own discussion.
  if((invitation||shopping)&&(sceneRef||linked.memoryPage.memoryPreview.live)){
    input={...input,history:[],...(shopping&&{app:{...input.app,conversation:'[]'}})};
  }
  const context=scene==='voice-call-text'?{callHistory:state.settings.callHistory}:
    contextual?{history:typeof state.settings.history==='number'?state.settings.history:undefined}:{};
  const autoConnect=!['desktop-note-plan','together-invite-generate'].includes(scene);
  let timed;
  if(accountMode&&scene==='habit-wake-up'){
    timed={role:bill.role,day:input.app.today,zone:dailyZone(),habitAt:bill.habitAt,openedAt:window.snowAccount.openedAt};
  }else if(accountMode&&!autoConnect){
    const day=scene==='desktop-note-plan'?state.desktopNotePlan?.day:state.couples?.[bill.role]?.invitation?.day;
    timed={role:bill.role,zone:dailyZone(),day};
  }
  const characterScene=['desktop-note','desktop-note-plan','moment-reply','moment-update-with-image','phone-sync','voice-call-text',
    'book-discussion','toys-chat','together-invite','together-invite-generate','garden-note'].includes(scene)||
    scene==='forum-reply'&&input.app?.actorKind==='character';
  if(shopping)input={...input,persona:{...input.persona,...userPersona()}};
  if(characterScene){
    input={...input,persona:{...input.persona,...userPersona()},userAvatar:autoConnect&&!images?.length?await userAvatarForModel():undefined};
  }
  const attemptId=bill?.attemptId??uuid();
  const result=await modelClient().language('/language/'+encodeURIComponent(scene),
    {turnId:uuid(),attemptId,input,context,stream:false,sceneRef,timed,...(daily&&{daily}),...(scene==='together-invite'&&images?.length&&{chatImages:images})},signal,undefined,autoConnect,
    bill);
  if(contextual)recordSceneUsage(bill?.role,result);
  if(deferArchive)deferArchive({...result,attemptId});
  else await archiveModelOutput(scene,'text',result.text,result.requestId,bill?.role,autoConnect?attemptId:undefined);
  return result.text;
}
function textPersona(fields){
  return Object.fromEntries(Object.entries(fields).filter(([,value])=>typeof value==='string'&&value.length<=4000));
}
function userPersona(){
  return textPersona({userName:state.user?.name,userNickname:state.user?.nickname,userPersona:state.user?.persona});
}
let avatarModelCache;
async function chatImages(message){
  const inputs=[];
  if(message.visual&&message.photo)inputs.push([message.photo,message.kind==='sticker'?'sticker':'photo']);
  for(let i=0;i<Math.max(message.attachments?.length||0,message.stickerParts?.length||0);i++){
    const photo=message.attachments?.[i]?.photo;
    if(photo)inputs.push([photo,'photo']);
    for(const index of message.stickerParts?.[i]||[])inputs.push([state.settings.stickers?.[index],'sticker']);
  }
  if(!inputs.length)return;
  if(inputs.length>6)throw Error('too_many_chat_images');
  const images=[];
  for(const [source,kind] of inputs){
    const local=/^(?:snow-phone|nellie)-media:[a-f0-9]{64}$/.test(source);
    const url=local?URL.createObjectURL(await legacyStore.media.blob(source)):pic(source);
    if(!url||!/^data:image\/(?:jpeg|png|webp|gif);base64,|^blob:/i.test(url))throw Error('invalid_chat_image');
    const img=new Image();
    try{img.src=url;await img.decode();}
    finally{if(local)URL.revokeObjectURL(url);}
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    let scale=Math.min(1,(kind==='photo'?1280:512)/Math.max(img.naturalWidth,img.naturalHeight));
    for(;;){
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const base64=canvas.toDataURL('image/jpeg',.84).split(',')[1];
      if(!base64)throw Error('invalid_chat_image');
      if(base64.length<=240000){images.push({kind,base64});break;}
      scale*=.75;
    }
  }
  return images;
}
async function userAvatarForModel(){
  const source=state.user?.avatar;
  if(state.user?.shareAvatar===false||!pic(source))return;
  if(avatarModelCache?.source===source)return avatarModelCache.data;
  const data=(async()=>{
    const img=new Image();
    img.src=pic(source);
    await img.decode();
    const scale=Math.min(1,192/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const context=canvas.getContext('2d');
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(img,0,0,canvas.width,canvas.height);
    const payload=canvas.toDataURL('image/jpeg',0.72).split(',')[1];
    return payload?.length<=65536?payload:undefined;
  })().catch(()=>undefined);
  avatarModelCache={source,data};
  return data;
}
function textResponseLanguage(){
  const responseLanguage=chatReplyLanguages.get(state.settings.language);
  return responseLanguage?{responseLanguage}:{};
}
function textRequestFailure(error){
  const upstream=error.upstream;
  const truncated=['回复达到输出上限，未自动重试。','Reply reached the output limit. No automatic retry.'];
  const help={
    too_many_chat_images:['一次最多发送六张图片或表情包。','Send up to six images or stickers per turn.'],
    invalid_chat_image:['图片读取失败，请重新选择。','Could not read this image. Choose it again.'],
    provider_output_truncated:truncated,
    upstream_output_truncated:truncated,
    provider_stream_incomplete:['没有收到完整回复。','The reply stream ended early.'],
    tool_cancelled:['工具操作已中止，请先核对操作结果。','The tool stopped. Check the outcome before trying again.'],
    tool_timed_out:['工具等待超时，请先核对操作结果。','The tool timed out. Check the outcome before trying again.'],
    tool_result_invalid:['工具回执已失效，请先核对操作结果。','The tool receipt is no longer valid. Check the outcome before trying again.'],
    tool_connection_expired:['工具连接已过期。','The tool connection expired.'],
    memory_forbidden:['角色记忆授权已失效或不可用，请重新进入对话并核对角色权限。','Memory access is unavailable. Reopen the chat and check character permissions.'],
    chat_source_unavailable:['暂时无法核实本轮消息和引用，已保留消息，请稍后重试。','Unable to verify this message and its quotes. Your message is saved. Please retry later.'],
    context_budget_exceeded:['当前输入超出可用空间，请检查上下文窗口和最大输出 Token。','The input does not fit. Check the context window and maximum output tokens.'],
    chat_quotes_over_budget:['引用内容超出本轮容量，请减少引用后重新发送。','The quotes exceed the available context. Send a new message with fewer quotes.'],
    invalid_provider_stream:['模型回复传输中断或格式异常。请先查看操作结果，再决定是否重试。','The reply stream failed. Check saved actions before retrying.'],
    upstream_connection_failed:['暂时无法连接模型服务，请稍后重试。','Could not connect to the model service. Try again later.'],
    invalid_structured_output:['模型返回的内容格式不完整或无法识别，未自动重试。','The model response was incomplete or unrecognized. No automatic retry was made.'],
    gift_reply_missing:['没有收到角色的回复，这次没有执行送礼操作。','No character reply was received. The gift action did not run.'],
    unexpected_tool_call:['模型在未提供工具时请求了工具，未执行。请检查角色授权或切换文字模型。','The model requested an unavailable tool. Nothing ran. Check character access or switch text models.'],
    image_not_configured:['请先激活生图模型。','Activate an image model first.'],
    image_authentication_failed:['生图供应商认证失败，请检查 API Key。','Image provider authentication failed. Check the API key.'],
    image_model_not_found:['生图模型不存在，请检查模型 ID。','The image model was not found. Check the model ID.'],
    image_upstream_not_found:['生图供应商接口不存在，请检查 API 地址。','The provider image endpoint was not found. Check the API address.'],
    image_size_unsupported:['生图模型不支持所填尺寸。','The image model does not support the configured size.'],
    image_content_rejected:['生图供应商拒绝了此次内容。','The image provider rejected this content.'],
    image_download_failed:['生图已响应，但图片无法安全下载。','The provider responded, but its image could not be downloaded safely.'],
    image_invalid_format:['生图供应商返回了无效图片。','The image provider returned an invalid image.'],
    image_invalid_base64:['生图供应商返回了无效的图片编码。','The image provider returned invalid image encoding.'],
    image_too_large:['生成图片超过 8 MB 限制。','The generated image exceeds the 8 MB limit.'],
    image_upstream_timeout:['生图供应商请求超时。','The image provider timed out.'],
    image_rate_limited:['生图供应商限流，请稍后手动重试。','The image provider rate limit was reached. Try again later.'],
    tts_not_configured:['请先激活语音合成配置。','Activate a TTS configuration first.'],
    stt_not_configured:['请先激活语音识别配置。','Activate an STT configuration first.'],
    voice_id_required:['请填写角色或模型的 Voice ID。','Set a character or default Voice ID.'],
    voice_id_binding_required:['语音地址已变更，请在角色语音配置中重新保存 Voice ID。','Save the character Voice ID again to bind it to the current TTS address.'],
    voice_config_changed:['语音配置已变更，请重试。','Voice configuration changed. Try again.'],
    voice_token_group_denied:['语音供应商拒绝了当前令牌的分组。请在供应商后台核对令牌分组和语音模型权限。','The speech provider rejected the token group. Check its group and speech model permissions with the provider.'],
    voice_cloud_endpoint_required:['云端不能连接你电脑的 127.0.0.1，请填写公网 HTTPS 识别地址。','The cloud app cannot reach your computer at 127.0.0.1. Enter a public HTTPS transcription endpoint.'],
    voice_permission_denied:({
      voice_not_allowed:['语音供应商不允许使用当前音色。','The speech provider denied access to this voice.'],
      missing_permissions:['当前密钥缺少供应商要求的权限。','The current key lacks a required provider permission.']
    })[error.detail?.upstreamCode]||['语音供应商拒绝了这次请求，未说明具体权限。','The speech provider denied this request without identifying a specific permission.'],
    voice_authentication_failed:['语音供应商认证失败，请检查 Key。','Speech provider authentication failed. Check the key.'],
    voice_quota_exceeded:['语音供应商提示额度不足，请检查余额和令牌额度。','Check the speech provider balance and token quota.'],
    voice_channel_unavailable:['语音供应商没有可用渠道，请核对模型和分组。','No speech provider channel is available. Check the model and group.'],
    voice_request_rejected:['语音供应商拒绝了请求，请核对参数。','The speech provider rejected the request. Check the parameters.'],
    voice_text_too_long:['语音供应商提示文字过长。','The speech provider reported that the text is too long.'],
    voice_upstream_failed:['语音供应商返回错误，未识别具体原因。','The speech provider returned an unrecognized error.'],
    voice_model_invalid:['语音模型 ID 无效。','Invalid speech model ID.'],
    voice_id_invalid:['音色 ID 无效或不兼容。','The Voice ID is invalid or incompatible.'],
    voice_invalid_audio:['语音格式无效。','Invalid audio format.'],
    voice_audio_too_large:['音频超出大小限制。','Audio exceeds the size limit.'],
    voice_upstream_not_found:['供应商语音接口不存在，请检查地址。','The speech endpoint was not found. Check the API address.'],
    voice_upstream_timeout:['等待语音供应商响应超时。','Timed out waiting for the speech provider to respond.'],
    voice_local_service_unavailable:['无法连接本机 Qwen3-ASR，请检查 API 服务是否启动。','Unable to reach local Qwen3-ASR. Check that its API service is running.'],
    voice_local_endpoint_forbidden:['本地 STT 地址须为 http://127.0.0.1:8000/v1。','Use http://127.0.0.1:8000/v1 for local STT.'],
    voice_empty_transcript:['没有识别到有效语音。','No speech was transcribed.'],
    voice_upstream_body_timeout:['供应商已响应，但未能在时限内传完语音数据。','The speech provider responded, but its response did not finish in time.'],
    voice_rate_limited:['语音供应商请求过多，请稍后再试。','The speech provider rate limit was reached. Try again later.'],
    model_local_page_required:['请从本机或已配置的 Tailscale 小手机地址打开页面。','Open Snow Phone at its local or configured Tailnet address.'],
    model_client_missing:['模型客户端未加载。请检查本机服务并刷新。','The model client did not load. Check the local service and refresh.'],
    model_connection_failed:['无法连接本机服务，请检查服务后重试。','Could not reach Snow Phone. Check the service and try again.'],
    session_required:['请用配置目录 session-links.txt 的完整链接建立会话。','Open the full link in session-links.txt to establish a session.'],
    csrf_invalid:['本机会话已变更，请重试。','The local session changed. Try again.'],
    endpoint_forbidden:['此 API 地址不符合出站规则。','The API address is blocked by the outbound policy.'],
    llm_not_configured:['请在本机模型设置中保存并激活配置。','Save and activate a configuration in the local model settings.'],
    config_changed:['全局文字模型已切换，请重试。','The global model changed. Try again.'],
  }[error.message];
  const upstreamStatus=upstream?.status||error.detail?.upstreamStatus;
  return [help?.[systemLocale()==='en'?1:0]||error.message,upstreamStatus>=400&&'HTTP '+upstreamStatus,
    upstreamStatus===400&&!error.detail?.operation&&error.detail?.upstreamCode&&
      [error.detail.upstreamCode,error.detail.upstreamParam].filter(Boolean).join(' / '),
    error.detail?.operation&&['tts','stt','models','voices'].includes(error.detail.operation)&&
      [error.detail.operation,error.detail.upstreamCode,error.detail.upstreamParam].filter(Boolean).join(' / '),
    upstream?.reportedStatus&&'status_code='+upstream.reportedStatus,
    upstream?.errorType,upstream?.cfRay&&'CF-Ray '+upstream.cfRay,error.requestId].filter(Boolean).join(' · ');
}

  return {chatImages,archiveModelOutput,modelClient,sceneDiagnostics,sceneBinding,recordSceneUsage,sceneUsage,
    requestGlobalText,textPersona,userPersona,userAvatarForModel,textResponseLanguage,
    textRequestFailure,get avatarModelCache(){return avatarModelCache;},
    set avatarModelCache(value){avatarModelCache=value;}};
}
