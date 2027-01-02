function createMessageActions({phoneDialogs,legacyStore,state,systemLocale,systemText,showTemporaryDialog,route,view,esc,
    pic,messages,save,walletMoney,newCalendarEvent,chatQuoteDrafts,quoteUnavailable,quoteText,
    draftQuotes,addChatQuote,readOnlyQuoteMenu,memoryPreview,savingFavorites,favoriteKey,messageSavedByUser,savedHeart,
    savedReactions,reactionButtons,chatJobs,chatResults,chatStaged,modelClient,
    textRequestFailure,stopChatJob,rememberChatFailure,clearWithdrawnMedia,withdrawalNotice,
    replyToPrivateMessage,saveChatPhoto,clearMessageAudio,voiceBlob,downloadBlob,imagesApi,
    sceneRowIds,generateMessageImage,generateChatScene,generateAppImage,uiIcon,
    voiceAddressText,saveMessageVoice,toggleCoupleMessage,musicShareText,render,uuid}){
async function changeFavorite(message,part){
  savingFavorites.set(message,{id:favoriteKey(message,part),saved:messageSavedByUser(message,part)});
  try{return await toggleCoupleMessage(message,part);}
  catch{return undefined;}
  finally{savingFavorites.delete(message);}
}
function showFavorite(message,saved,part){
  const bubbles=view.querySelectorAll('[data-bubble="'+state.messages.indexOf(message)+'"]');
  const target=message.attachments?.[part]?.photo?bubbles[part]:message.attachments?
    Array.from(bubbles).findLast(b=>!b.classList.contains('chat-photo')):message.bubbleParts?.length>1?bubbles[bubbles.length-1]:bubbles[0];
  target?.querySelector('.message-saved-heart')?.remove();
  if(saved&&target)target.insertAdjacentHTML('beforeend',savedHeart(true));
}
async function dismissFavoriteSheet(dialog){
  if(dialog.animate&&document.body.dataset.snowPhoneMotion!=='off'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    dialog.inert=true;
    const exit=dialog.animate([{transform:'translateY(0)',opacity:1},{transform:'translateY(70%)',opacity:0}],
      {duration:175,easing:'cubic-bezier(.4,0,.8,.3)',fill:'forwards'});
    await exit.finished.catch(()=>{});
  }
  if(dialog.open)dialog.close();
}
function readReactions(value){
  const split=new Intl.Segmenter(undefined,{granularity:'grapheme'});
  return [...new Set([...split.segment(value)].map(item=>item.segment).filter(item=>/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(item)))];
}
function messageActionButton(key,icon,label,saved){
  return '<button type="button" data-message="'+key+'"'+(key==='couple'?' aria-pressed="'+saved+'"':'')+'><span class="message-action-icon" aria-hidden="true">'+
    uiIcon(icon)+'</span><span class="message-action-label">'+label+'</span></button>';
}
function showAttachment(dialog,item){
  if(!item)return;
  const preview=document.createElement('div');
  preview.className='chat-attachment-preview';
  preview.dataset.keepLanguage='';
  if(item.content){
    const title=document.createElement('strong'),body=document.createElement('div');
    title.textContent=item.name;
    body.textContent=item.content;
    preview.append(title,body);
  }else if(item.photo){
    const image=new Image();
    image.alt=voiceAddressText('待发图片','Queued photo');
    image.src=pic(item.photo);
    preview.append(image);
  }else return;
  dialog.querySelector('.message-actions').before(preview);
}
function stagedMessageMenu(bubble){
  const id=route.roleId,parts=chatStaged.get(id),item=parts?.find(part=>part.key===bubble.dataset.staged);
  const current=()=>route.page==='chat'&&route.roleId===id&&view.contains(bubble)&&chatStaged.get(id)===parts&&
    parts.includes(item)&&!view.querySelector('#chatForm[data-saving]');
  if(!item||!current())return;
  const dialog=document.createElement('dialog'),t=voiceAddressText;
  dialog.className='message-dialog';
  dialog.dataset.messageRole=id;
  dialog.setAttribute('aria-label',systemText('消息操作'));
  dialog.innerHTML='<div class="sheet-handle"></div><div class="sheet-header"><span></span><b>'+systemText('消息操作')+
    '</b><button class="sheet-close" data-message="close" aria-label="'+systemText('关闭')+'">×</button></div><div class="message-actions">'+
    (item.attachment?'':messageActionButton('copy','copy',t('复制','Copy'))+messageActionButton('edit','pencil',systemText('编辑')))+
    messageActionButton('delete','extraDelete',systemText('删除'))+'</div><div data-message-edit></div><p class="message-status" role="status"></p>';
  showAttachment(dialog,item.attachment);
  const status=dialog.querySelector('.message-status');
  dialog.onclick=async e=>{
    e.stopPropagation();
    const action=e.target.closest('button')?.dataset.message;
    if(!action&&e.target!==dialog)return;
    if(!current()||action==='close'||e.target===dialog)return dialog.close();
    if(action==='copy'){
      try{await navigator.clipboard.writeText(item.text);dialog.close();}
      catch{status.textContent=t('无法复制，请检查剪贴板权限。','Could not copy. Check clipboard access.');}
    }else if(action==='edit'){
      dialog.querySelector('[data-message-edit]').innerHTML='<label class="line">'+systemText('编辑文字')+
        '<textarea></textarea></label><button class="primary" data-message="commit">'+systemText('保存')+'</button>';
      const editor=dialog.querySelector('textarea');
      editor.value=item.text;
      editor.focus();
    }else if(action==='commit'){
      const text=dialog.querySelector('textarea').value.trim();
      if(!text){status.textContent=t('请输入消息文字。','Enter message text.');return;}
      item.text=text;
      bubble.querySelector('span.bubble-text').textContent=text;
      dialog.close();
    }else if(action==='delete'){
      if(!await phoneDialogs.confirm(item.attachment?t('移除这个附件？','Remove this attachment?'):t('删除这段文字？','Delete this part?'))||!dialog.open||!current())return;
      parts.splice(parts.indexOf(item),1);
      if(!parts.length)chatStaged.delete(id);
      bubble.closest('.chat-status-item').remove();
      dialog.close();
    }
  };
  showTemporaryDialog(dialog);
}
function messageForBubble(bubble,index){
  const current=state.messages[Number(index??bubble?.dataset.bubble)],id=bubble?.dataset.messageId;
  if(!id||current?.id===id&&current.role===route.roleId)return current;
  return state.messages.find(row=>row.role===route.roleId&&row.id===id);
}
function openChatBubble(bubble){
  if(bubble.hasAttribute('data-staged'))return stagedMessageMenu(bubble);
  const message=messageForBubble(bubble);
  if(!message||route.page!=='chat'||message.role!==route.roleId)return;
  const thumbnail=bubble.querySelector(':scope > img.photo');
  if(!thumbnail||!bubble.classList.contains('chat-photo'))return messageMenu(message,Number(bubble.dataset.part));
  const part=Number(bubble.dataset.part);
  const sourcePhoto=()=>message.attachments?.[part]?.photo??message.photo;
  if(thumbnail.getAttribute('src')!==pic(sourcePhoto()))return;
  const dialog=document.createElement('dialog');
  const en=systemLocale()==='en';
  dialog.className='chat-photo-preview';
  dialog.dataset.messageRole=message.role;
  dialog.dataset.messageId=message.id||'';
  dialog.setAttribute('aria-label',en?'Image preview':'图片预览');
  dialog.innerHTML='<header><button type="button" data-preview-actions aria-label="'+systemText('消息操作')+'">'+uiIcon('photoMore')+
    '</button><button type="button" data-preview-close autofocus aria-label="'+systemText('关闭')+'">'+
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>'+
    '</header><img alt="'+(en?'Chat image':'聊天图片')+'"><footer><button type="button" data-preview-favorite></button>'+
    '<a download aria-label="'+(en?'Save image':'保存图片')+'">'+uiIcon('extraDownload')+'</a>'+
    '<button type="button" data-preview-regenerate aria-label="'+systemText('重生')+'">'+uiIcon('refresh')+'</button></footer><div role="status"></div>';
  const image=dialog.querySelector('img'),link=dialog.querySelector('a');
  const status=dialog.querySelector('[role=status]'),favorite=dialog.querySelector('[data-preview-favorite]');
  const regenerate=dialog.querySelector('[data-preview-regenerate]'),actions=dialog.querySelector('[data-preview-actions]');
  const controller=new AbortController();
  function updateFavorite(){
    const saved=messageSavedByUser(message,part);
    favorite.setAttribute('aria-pressed',String(saved));
    favorite.setAttribute('aria-label',saved?systemText('取消收藏'):(en?'Favorite':'收藏'));
    favorite.innerHTML=uiIcon(saved?'extraHeart':'extraHeartOutline');
  }
  updateFavorite();
  favorite.onclick=async()=>{
    if(!state.messages.includes(message)||savingFavorites.has(message))return;
    favorite.disabled=regenerate.disabled=actions.disabled=true;
    const saved=await changeFavorite(message,part);
    if(saved===undefined)status.textContent=en?'Could not save changes.':'收藏变更未保存。';
    else{
      status.textContent='';
      showFavorite(message,saved,part);
    }
    updateFavorite();
    favorite.disabled=regenerate.disabled=actions.disabled=false;
  };
  dialog.addEventListener('click',event=>{
    if(event.target===dialog){dialog.close();return;}
    if(event.target!==image||!image.naturalWidth||!image.naturalHeight)return;
    // The image element covers the full grid cell. Only the contained pixels count as the picture.
    const rect=image.getBoundingClientRect();
    const scale=Math.min(rect.width/image.naturalWidth,rect.height/image.naturalHeight);
    if(Math.abs(event.clientX-rect.left-rect.width/2)>image.naturalWidth*scale/2||
       Math.abs(event.clientY-rect.top-rect.height/2)>image.naturalHeight*scale/2)dialog.close();
  });
  image.onerror=()=>{
    status.textContent=en?'Unable to load the image.':'图片加载失败。';
    link.removeAttribute('href');
  };
  // The thumbnail can be evicted while the preview stays open. Own its URL until close.
  const original=sourcePhoto();
  if(message.attachments)regenerate.hidden=true;
  let previewUrl;
  if(legacyStore.media&&/^(?:snow-phone|nellie)-media:/.test(original)){
    void legacyStore.media.blob(original).then(blob=>{
      if(!dialog.open||sourcePhoto()!==original||!state.messages.includes(message))return;
      previewUrl=URL.createObjectURL(blob);
      image.src=link.href=previewUrl;
    }).catch(()=>{if(dialog.open&&sourcePhoto()===original)image.onerror();});
  }else image.src=link.href=thumbnail.src;
  link.download='SnowPhone-'+Date.now();
  regenerate.onclick=async()=>{
    if(!state.messages.includes(message)||regenerate.disabled)return;
    const previous=message.photo;
    const source=message.text&&message.author==='char'?message:messages(message.role).find(row=>
      (message.imageSourceId&&row.id===message.imageSourceId)||(message.id&&row.charMedia?.id===message.id));
    const media=source?.charMedia;
    const description=media?.kind==='image'&&(source===message||media.id===message.id)?media.description:'';
    const custom=!description&&!source?.text;
    const prompt=custom?(await phoneDialogs.prompt(en?'Describe a new image. The original will be kept.':'请描述要生成的新图片，原图会保留。'))?.trim():'';
    if(custom&&(!prompt||!dialog.open||message.revoked||!state.messages.includes(message)))return;
    favorite.disabled=regenerate.disabled=actions.disabled=true;
    status.textContent=en?'Generating image…':'正在生成图片…';
    try{
      const {signal}=controller;
      const attempt=description&&uuid();
      const photo=description?await generateChatScene(description,signal,attempt,message.role):
        custom?await generateAppImage(prompt,signal,'private-chat-image',undefined,{role:message.role}):await generateMessageImage(source,signal);
      if(!dialog.open||!state.messages.includes(message)||message.photo!==previous)return;
      if(custom){
        await saveChatPhoto({role:message.role,author:message.author},photo);
        dialog.close();render();return;
      }
      message.photo=photo;
      if(!await save()){
        message.photo=previous;
        throw Error(en?'Could not save image.':'图片未保存。');
      }
      if(attempt)window.snowAccount?.confirmTurn?.(attempt);
      thumbnail.removeAttribute('srcset');
      thumbnail.src=image.src=link.href=pic(photo);
      link.download='SnowPhone-'+Date.now();
      status.textContent='';
    }catch(error){
      if(dialog.open)status.textContent=textRequestFailure(error);
    }finally{favorite.disabled=regenerate.disabled=actions.disabled=false;}
  };
  dialog.querySelector('[data-preview-close]').onclick=()=>dialog.close();
  dialog.querySelector('[data-preview-actions]').onclick=()=>{
    dialog.close();
    if(state.messages.includes(message))messageMenu(message,Number(bubble.dataset.part));
  };
  dialog.addEventListener('close',()=>{
    controller.abort(new DOMException('page_detached','AbortError'));
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    dialog.remove();
  },{once:true});
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function canWithdrawMessage(m){
  return m.role===route.roleId&&m.author==='user'&&!m.revoked&&!legacyStore.isHistoryOnly?.(m.role,m.id)&&
    (!m.kind||['text','voiceMessage','photo','image','sticker'].includes(m.kind))&&
    !['transferId','transferCents','shopOrderId','deliveryOrderId','gift','amberCard','gameInvite','toysInvite',
      'voiceCall','listenInvite','musicShare','songComment','musicQuote','forumPostId'].some(key=>m[key]!=null);
}
function withdrawSelection(dialog,m){
  const id=m.role,items=messages(id).filter(canWithdrawMessage);
  if(!items.includes(m))return;
  const t=voiceAddressText;
  dialog.innerHTML='<div class="sheet-handle"></div><div class="sheet-header"><span></span><b>'+
    t('撤回消息','Withdraw messages')+'</b><button type="button" data-message="close" class="sheet-close" aria-label="'+systemText('关闭')+'">×</button></div>'+
    '<div class="withdraw-list">'+items.map((item,i)=>'<label><input type="checkbox" data-withdraw-item="'+i+'"'+(item===m?' checked':'')+'>'+
      '<span data-keep-language>'+esc(quoteText(item)||t('消息','Message'))+'</span></label>').join('')+'</div>'+
    '<p class="message-status" role="status"></p><button type="button" class="primary" data-withdraw-confirm></button>';
  const inputs=Array.from(dialog.querySelectorAll('[data-withdraw-item]'));
  const selected=()=>inputs.filter(input=>input.checked).map(input=>items[Number(input.dataset.withdrawItem)]);
  const submit=dialog.querySelector('[data-withdraw-confirm]');
  const status=dialog.querySelector('.message-status');
  dialog.onchange=()=>{
    const count=selected().length;
    submit.textContent=t('确认撤回','Withdraw')+' · '+count;
    submit.disabled=!count;
  };
  dialog.onchange();
  dialog.querySelector(':checked').scrollIntoView({block:'nearest'});
  submit.onclick=async e=>{
    e.stopPropagation();
    const targets=new Set(selected());
    if(route.page!=='chat'||id!==route.roleId||!targets.size||[...targets].some(row=>!state.messages.includes(row)||!canWithdrawMessage(row))){
      status.textContent=t('消息已变更，请重新选择。','Messages changed. Select them again.');return;
    }
    submit.disabled=true;
    for(const input of inputs)input.disabled=true;
    const job=chatJobs.get(id);
    if(job&&targets.has(job.message))stopChatJob(id);
    const replaced=new Map();
    state.messages=state.messages.map(item=>{
      if(!targets.has(item))return item;
      const withdrawn=withdrawalNotice(item);
      replaced.set(withdrawn,item);
      return withdrawn;
    });
    if(!await save()){
      state.messages=state.messages.map(item=>replaced.get(item)||item);
      status.textContent=t('未能保存，请重试。','Could not save. Please retry.');
      for(const input of inputs)input.disabled=false;
      submit.disabled=false;
      if(route.page==='chat'&&route.roleId===id)render();
      return;
    }
    for(const target of targets)clearWithdrawnMedia(target);
    chatQuoteDrafts.set(id,draftQuotes(id));
    if(targets.has(chatResults.get(id)?.message)){
      chatResults.delete(id);
      rememberChatFailure(id,null);
    }
    dialog.close();
    if(route.page==='chat'&&route.roleId===id)render();
  };
}
function recallChannels(t){
  return {lexical:t('关键词','Keywords'),semantic:t('语义','Semantic'),tags:t('标签','Tags'),links:t('关联','Links')};
}
function recallDetails(data){
  const t=voiceAddressText;
  const lookup={
    ok:t('完成','Complete'),timeout:t('超时','Timed out'),warming:t('未就绪','Warming up'),
    disabled:t('未执行','Not run'),skipped:t('已跳过','Skipped'),privacy:t('按隐私要求跳过','Skipped for privacy'),
    unavailable:t('不可用','Unavailable')
  }[data.lookup];
  const semantic={
    ready:t('完成','Complete'),partial:t('部分就绪','Partially ready'),timeout:t('超时','Timed out'),
    unavailable:t('不可用','Unavailable'),disabled:t('未开启','Off'),skipped:t('已跳过','Skipped')
  }[data.semantic];
  const details=document.createElement('details'),summary=document.createElement('summary');
  details.className='turn-recall-details';
  details.dataset.keepLanguage='';
  const note=data.lookup!=='ok'&&lookup?t('普通检索'+lookup,lookup):
    data.semantic==='timeout'?t('语义检索超时','Semantic search timed out'):'';
  summary.textContent=[t('召回详情','Recall details'),note].filter(Boolean).join(' · ');
  details.append(summary);
  function group(title,rows){
    const heading=document.createElement('strong'),list=document.createElement('dl');
    heading.textContent=title;
    for(const [label,value] of rows){
      const term=document.createElement('dt'),result=document.createElement('dd');
      term.textContent=label;
      result.textContent=value??'—';
      list.append(term,result);
    }
    details.append(heading,list);
  }
  if(data.policy&&data.hits&&data.adopted){
    const channels=recallChannels(t);
    const mode={off:t('关闭','Off'),smart:t('智能','Smart'),always:t('每轮','Every turn')}[data.policy];
    const reason={
      local_only:t('按本轮要求仅限本地','Local only by request'),
      budget:t('剩余容量不足','Insufficient space'),count:t('本轮条数已满','Item limit reached'),
      off:t('已关闭向量检索','Vector retrieval off'),disabled:t(data.lookup==='disabled'?'本轮未执行检索':'向量检索未启用',data.lookup==='disabled'?'Retrieval did not run':'Vector retrieval disabled'),
      skipped:t('本轮未满足自动检索条件','Turn not eligible for automatic retrieval'),
      privacy:t('按隐私要求跳过','Skipped for privacy'),no_topic:t('缺少适合的检索主题','No suitable topic'),
      empty:t('无可检索记忆','No eligible memories'),strong:t('本地匹配充分，跳过向量','Strong local match'),
      unconfigured:t('未配置可用向量服务','Provider unavailable'),unindexed:t('暂无就绪向量','No ready vectors'),
      timeout:t('超时，已回退到本地','Timed out, local fallback'),failed:t('服务失败，已回退到本地','Failed, local fallback'),
      always:t('按每轮策略查询','Every-turn policy'),weak:t('本地匹配较弱，追加向量','Weak local match'),
      unresolved:t('语义检索后仍缺少区分事实的条件','More detail needed after semantic search'),
      ambiguous:data.semantic==='skipped'?t('候选存在歧义，跳过向量','Conflicting candidates'):t('匹配相近，追加向量','Ambiguous local match'),no_match:t('本地无匹配，追加向量','No local match')
    }[data.vectorReason];
    summary.textContent=[t('召回详情','Recall details'),data.lookup==='ok'?t('语义','Semantic ')+semantic:lookup,data.elapsedMs+' ms'].join(' · ');
    group(t('本轮检索','Retrieval'),[
      [t('向量策略','Vector policy'),mode],[t('语义检索','Semantic search'),semantic],
      [t('执行原因','Reason'),reason],
      ...(['ready','partial','timeout','unavailable'].includes(data.semantic)&&data.vectorReason!=='unconfigured'?
        [[t('就绪向量','Ready vectors'),data.vectorReady]]:[]),
      [t('主动追加','Tool additions'),data.tools],
      ...(data.toolCalls?[[t('主动查询','Tool lookups'),data.toolCalls+t(' 次 · ',' × · ')+data.toolElapsedMs+' ms']]:[]),
      ...(data.toolLimited?[[t('额度不足跳过','Skipped for limits'),data.toolLimited]]:[])
    ]);
    group(t('自动召回 · 命中 / 采用','Automatic · hits / included'),
      Object.entries(channels).map(([key,label])=>[label,data.hits[key]+' / '+data.adopted[key]]));
    const excluded=[[t('相关性筛除','Relevance filter'),data.filtered],[t('重复内容','Duplicates'),data.duplicate],[t('已在对话中','Already present'),data.present],
      [t('超出容量','Over budget'),data.budget],[t('条数已满','Item limit'),data.count]].filter(([,n])=>n>0);
    if(excluded.length)group(t('未选入','Not included'),excluded);
    return details;
  }
  group(t('本轮使用','Used this turn'),[
    [t('普通长期记忆','Long-term memories'),data.regular],
    [t('参考资料','Reference materials'),data.materials],
    [t('七天内对话','7-day dialogue'),data.dialogue],
    [t('主动读取','Tool reads'),data.tools]
  ]);
  group(t('检索过程','Retrieval'),[
    [t('普通检索','Standard search'),lookup],
    ...(Number.isInteger(data.eligible)&&Number.isInteger(data.vectorReady)?
      [[t('向量就绪 / 可检索普通记忆','Vectors ready / eligible memories'),data.vectorReady+' / '+data.eligible]]:[]),
    [t('普通记忆初次命中','Initial memory matches'),data.raw],
    [t('关键词命中','Keyword matches'),data.lexical],
    [t('语义检索','Semantic search'),semantic],
    [t('语义命中','Semantic matches'),data.semanticHits],
    [t('召回耗时','Recall time'),Number.isFinite(data.elapsedMs)?Math.round(data.elapsedMs)+' ms':'—']
  ]);
  group(t('未选入','Not included'),[
    [t('来源或类别不符','Source or category checks'),data.filtered],
    [t('重复内容','Duplicates'),data.duplicate],
    [t('已在对话中','Already in the conversation'),data.present],
    [t('超出容量','Over budget'),data.budget],
    [t('条数已满','Item limit'),data.count]
  ]);
  return details;
}
async function showTurnMemory(m){
  const en=systemLocale()==='en',label=en?'Turn memories':'本轮记忆';
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog turn-memory-dialog';
  dialog.dataset.messageRole=m.role;
  dialog.dataset.messageId=m.id||'';
  dialog.dataset.keepLanguage='';
  dialog.setAttribute('aria-label',label);
  dialog.setAttribute('aria-busy','true');
  dialog.innerHTML='<div class="sheet-header"><h2>'+label+'</h2>'+
    '<button type="button" data-message="close" class="sheet-close" aria-label="'+(en?'Close':'关闭')+'">×</button></div>'+
    '<section class="turn-memory-panel" aria-label="'+label+'"><p class="message-status" role="status"></p></section>';
  const status=dialog.querySelector('.message-status'),memories=dialog.querySelector('.turn-memory-panel');
  dialog.addEventListener('click',e=>{
    e.stopPropagation();
    if(e.target.closest('[data-message=close]'))dialog.close();
    else if(e.target===dialog){
      const box=dialog.getBoundingClientRect();
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)dialog.close();
    }
  });
  showTemporaryDialog(dialog);
  const current=()=>dialog.open&&route.page==='chat'&&route.roleId===m.role&&!m.revoked&&state.messages.includes(m);
  try{
    if(!m.id||legacyStore.isHistoryOnly?.(m.role,m.id)){
      status.textContent=en?'No recall log for this message.':'这条消息没有本轮召回记录。';
      return;
    }
    status.textContent=en?'Loading…':'正在读取…';
    const ref=await memoryPreview.binding(m.role);
    if(!current())return dialog.close();
    const data=await modelClient().memoryRequest('action',{ref,operation:{action:'turn',message:m.id}});
    if(!current())return dialog.close();
    const lookup=data.diagnostics?.lookup;
    const cause=lookup&&lookup!=='ok'&&['no_match','unavailable'].includes(data.reason)?lookup:data.reason;
    const reason={
      disabled:['本轮未执行记忆检索。','Memory retrieval did not run on this turn.'],
      skipped:['本轮未满足自动检索条件。','This turn was not eligible for automatic retrieval.'],
      no_match:['本轮没有匹配的记忆。','No memories matched this turn.'],
      present:['匹配内容已在对话中，本轮未重复调用。','The match was already in the conversation.'],
      budget:['匹配内容超出本轮剩余空间。','The match did not fit in this turn.'],
      filtered:['匹配内容未通过来源或类别检查。','Source or category checks excluded the match.'],
      count:['本轮记忆条数已满。','This turn reached the memory item limit.'],
      warming:['普通记忆检索尚未就绪。','Memory search was still warming up.'],
      privacy:['已按隐私要求跳过记忆检索。','Memory search was skipped for privacy.'],
      changed:['本轮记忆的原始版本已不可查看。','The original version is no longer available.'],
      timeout:['本轮记忆检索超时。','Memory retrieval timed out.'],
      unavailable:['本轮记忆检索服务不可用。','Memory retrieval was unavailable.']
    }[cause];
    status.textContent=data.items.length?'':!data.recorded?(en?'No recall log.':'没有本轮召回记录。'):
      reason?reason[en?1:0]:(en?'The original sources cannot be verified.':'已无法核实本轮记忆的原始来源。');
    for(const [index,item] of data.items.entries()){
      const block=document.createElement('article');
      block.dataset.turnMemory='';
      block.dataset.keepLanguage='';
      block.className='mem-card';
      block.innerHTML='<strong>'+esc(item.title)+'</strong><p>'+esc(item.text)+'</p>';
      const source=data.sources?.[index];
      if(source){
        const label=source.extracted?['自动整理','Organized from chat']:
          source.origin==='document'?['参考资料','Reference']:source.origin==='imported'?['导入记录','Import']:['记忆库','Memory library'];
        const detail=document.createElement('small');
        detail.textContent=label[en?1:0]+' · v'+source.version;
        block.append(detail);
      }
      const parts=data.contributions?.[index];
      if(parts){
        const line=document.createElement('div');
        line.className='turn-contribution';
        const scores=Object.entries(recallChannels(voiceAddressText)).filter(([key])=>parts[key]>0)
          .map(([key,label])=>label+' '+Number(parts[key].toPrecision(3)));
        line.textContent=parts.tool?voiceAddressText('主动追加','Added by tool'):
          voiceAddressText('排序贡献','Ranking contributions')+' · '+scores.join(' · ');
        if(parts.tool||scores.length)block.append(line);
      }
      memories.append(block);
    }
    if(data.recorded&&data.diagnostics)memories.append(recallDetails(data.diagnostics));
  }catch{
    if(!current())return dialog.close();
    status.textContent=en?'Recall log unavailable.':'暂时无法读取本轮记忆。';
  }finally{dialog.setAttribute('aria-busy','false');}
}
function messageMenu(m,part){
  if(!m||m.revoked)return;
  const selected=Number.isInteger(part)&&typeof m.bubbleParts?.[part]==='string';
  const ids=selected?m.bubbleParts.map((_,i)=>m.bubbleIds?.[i]??'part-'+i):[];
  const selectedText=selected?m.bubbleParts[part]:m.text;
  const attachment=m.attachments?.[selected?part:0];
  if(legacyStore.isHistoryOnly?.(m.role,m.id))return readOnlyQuoteMenu(m,undefined,()=>showTurnMemory(m));
  const isChar=m.author==='char';
  const canClearRemembered=()=>isChar&&m.remembered===true&&m.role===route.roleId&&state.messages.includes(m)&&
    !legacyStore.isHistoryOnly?.(m.role,m.id);
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog';
  dialog.dataset.messageRole=m.role;
  dialog.dataset.messageId=m.id||'';
  dialog.setAttribute('aria-label','消息操作');
  dialog.innerHTML='<div class="sheet-handle" aria-hidden="true"></div><div class="sheet-header"><div class="sheet-header-left"><button class="sheet-close" data-message="reactions" aria-controls="reactionPanel" aria-expanded="false" aria-label="表情回应">☺</button></div><b>消息操作</b><button class="sheet-close" data-message="close" aria-label="关闭">×</button></div>'+
    '<div class="reaction-picker" id="reactionPanel" hidden><div class="reaction-input"><div class="reaction-picker" data-reaction-buttons>'+reactionButtons(m)+'</div><details class="emoji-preference"><summary>自选 12 个常用表情</summary><label class="line">用设备表情键盘输入 12 个不同的表情<input data-emoji-input value="'+esc(savedReactions().join(' '))+'"></label><button class="soft" data-message="saveReactions">保存常用表情</button></details></div></div>'+
    '<div class="message-actions">'+[
      ...(selectedText?[['copy','copy',voiceAddressText('复制','Copy')]]:[]),
      ...(quoteText(m)?[['quote','chatQuote',voiceAddressText('引用','Quote')]]:[]),
      ...(canWithdrawMessage(m)?[['withdraw','chatWithdraw',voiceAddressText('撤回','Withdraw')]]:[]),
      ['regen','refresh','重生'],['delete','extraDelete','删除'],['turnMemory','notesFile',systemLocale()==='en'?'Turn memories':'本轮记忆'],
      ['edit','pencil','编辑'],['image','image','生图'],['mp3','extraDownload','保存语音'],['calendar','extraCalendar','加入日历'],['couple','extraHeart','收藏'],
      ...(canClearRemembered()?[['clearRemembered','notesFile',systemLocale()==='en'?'Remove memory flag':'取消记忆标记']]:[]),
      ['longTerm','layers',systemLocale()==='en'?'Save to long-term memory':'保存为长期记忆']
    ].filter(([key])=>!(attachment&&['edit','image'].includes(key))).filter(([key])=>key==='copy'||key==='quote'||key==='withdraw'||(m.photo&&!m.text?['delete','couple'].includes(key):
      isChar||key==='mp3'&&m.recording||['edit','delete','image','couple','longTerm'].includes(key))).map(([key,icon,label])=>{
      const saved=key==='couple'&&messageSavedByUser(m,part);
      const text=saved?'取消收藏':label;
      return messageActionButton(key,key==='couple'&&!saved?'extraHeartOutline':icon,text,saved);
    }).join('')+'</div><div data-message-edit></div><p class="message-status" role="status"></p>';
  if(attachment?.content)showAttachment(dialog,attachment);
  dialog.addEventListener('close',()=>dialog.remove());
  dialog.addEventListener('click',async e=>{
    e.stopPropagation();
    if(e.target===dialog){const box=dialog.getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)dialog.close();return;}
    const target=e.target.closest('button');
    if(!target)return;
    if(!dialog.open||m.revoked||!state.messages.includes(m)){dialog.close();return;}
    const status=dialog.querySelector('.message-status');
    if(target.dataset.reaction!==undefined){
      const emoji=savedReactions()[Number(target.dataset.reaction)];
      m.reaction=m.reaction===emoji?'':emoji;
      save();dialog.close();render();return;
    }
    const action=target.dataset.message;
    if(action==='copy'){
      try{await navigator.clipboard.writeText(selectedText);dialog.close();}
      catch{status.textContent=voiceAddressText('无法复制','Copy failed');}
      return;
    }
    if(action==='quote'){dialog.close();addChatQuote(m,undefined,ids[part]);return;}
    if(selected&&(action==='commit'||m.bubbleParts.length>1&&(action==='delete'||action==='withdraw'))){
      if(action==='withdraw'&&!canWithdrawMessage(m))return;
      const text=action==='commit'?dialog.querySelector('textarea').value.trim():undefined;
      if(text===''){status.textContent=systemText('请输入消息文字。');return;}
      if(text===undefined&&!await phoneDialogs.confirm(action==='delete'?systemText('删除这条消息？'):systemText('撤回这条消息？')))return;
      if(!dialog.open||m.revoked||!state.messages.includes(m)||m.bubbleParts[part]!==selectedText)return;
      const next={...m,bubbleParts:[...m.bubbleParts],bubbleIds:[...ids]};
      if(text!==undefined)next.bubbleParts[part]=text;
      else{
        next.bubbleParts.splice(part,1);
        next.bubbleIds.splice(part,1);
        if(m.stickerParts)next.stickerParts=m.stickerParts.filter((_,i)=>i!==part);
        if(m.attachments){
          next.attachments=m.attachments.filter((_,i)=>i!==part);
          next.visual=next.attachments.some(item=>item?.photo);
        }
        if(m.quotes){
          const positions=m.quotes.map((_,i)=>m.quoteParts?.[i]??0);
          const keep=(_,i)=>positions[i]!==part;
          next.quotes=m.quotes.filter(keep);
          next.quoteParts=positions.filter(keep).map(i=>i>part?i-1:i);
          if(m.quotePreviews)next.quotePreviews=m.quotePreviews.filter(keep);
        }
      }
      next.text=next.bubbleParts.join('\n');
      if(m.voiceCaption){
        const suffix=m.text.slice(m.voiceCaption.length);
        next.voiceCaption=next.text;next.text+=suffix;
      }
      const index=state.messages.indexOf(m);
      state.messages[index]=next;target.disabled=true;
      if(!await save()){
        if(state.messages[index]===next)state.messages[index]=m;
        target.disabled=false;status.textContent=voiceAddressText('未能保存','Could not save');return;
      }
      if(chatJobs.get(m.role)?.message===m)stopChatJob(m.role);
      clearMessageAudio(m);
      dialog.close();render();return;
    }
    if(action==='withdraw'){withdrawSelection(dialog,m);return;}
    if(action==='clearRemembered'){
      if(!canClearRemembered())return;
      target.disabled=true;
      m.remembered=false;
      if(await save()){dialog.close();return;}
      m.remembered=true;
      target.disabled=false;
      status.textContent=systemLocale()==='en'?'Could not save. Please retry.':'未能保存，请重试。';
      return;
    }
    if(action==='turnMemory'){
      dialog.close();
      dialog.remove();
      return showTurnMemory(m);
    }
    if(action==='longTerm'){memoryPreview.fromMessage(m,status);return;}
    if(action==='couple'){
      if(target.disabled)return;
      target.disabled=true;
      const closing=dismissFavoriteSheet(dialog);
      if(savingFavorites.has(m))return;
      const saved=await changeFavorite(m,part);
      await closing;
      if(route.roleId!==m.role||!state.messages.includes(m)||m.revoked)return;
      if(saved===undefined){
        if(phoneDialogs.top()?.dataset.phoneQuestion==='alert')return;
        void phoneDialogs.alert(voiceAddressText('收藏变更未保存，请重试。','Favorite change was not saved. Please try again.'));
        return;
      }
      showFavorite(m,saved,part);
      return;
    }
    if(action==='calendar'){dialog.close();newCalendarEvent(m);return;}
    if(action==='close'){dialog.close();return;}
    if(action==='reactions'){
      const panel=dialog.querySelector('#reactionPanel');
      panel.hidden=!panel.hidden;
      target.setAttribute('aria-expanded',String(!panel.hidden));
      return;
    }
    if(action==='saveReactions'){
      const chosen=readReactions(dialog.querySelector('[data-emoji-input]').value);
      if(chosen.length!==12){status.textContent='请选择 12 个不同的表情。当前 '+chosen.length+' 个。';return;}
      state.settings.reactions=chosen;
      const persisted=await save();
      dialog.querySelector('[data-reaction-buttons]').innerHTML=reactionButtons(m);
      status.textContent=persisted?'常用表情已保存。':'常用表情已暂存。';
      return;
    }
    if(action==='edit'){
      const editable=selected?selectedText:!isChar&&m.musicShare?m.musicShare.note:m.kind==='virtualLocation'?m.locationName:m.kind==='transfer'?m.transferNote:m.text;
      dialog.querySelector('[data-message-edit]').innerHTML='<label class="line">编辑文字<textarea'+
        (!isChar&&m.musicShare?' maxlength="2000"':m.kind==='virtualLocation'?' maxlength="40"':m.kind==='transfer'?' maxlength="120"':'')+'>'+esc(editable||'')+
        '</textarea></label><button class="primary" data-message="commit">保存</button>';
      dialog.querySelector('textarea').focus();return;
    }
    if(action==='mp3'||action==='image'){
      target.disabled=true;
      try{
        if(action==='mp3'){
          status.textContent='正在准备语音…';
          const audio=await voiceBlob(m);
          if(!dialog.open||!state.messages.includes(m)||m.revoked)return;
          await saveMessageVoice(m,audio);
          const extension={'audio/webm':'webm','audio/mp4':'m4a','audio/ogg':'ogg','audio/wav':'wav','audio/mpeg':'mp3'}[audio.type]||'mp3';
          if(dialog.open){downloadBlob(audio,'语音-'+Date.now()+'.'+extension);status.textContent='已交给浏览器下载。';}
        }else{
          status.textContent='正在生成图片…';
          const controller=new AbortController();
          const close=()=>controller.abort(new DOMException('page_detached','AbortError'));
          dialog.addEventListener('close',close,{once:true});
          try{
            const photo=await generateMessageImage(m,controller.signal);
            if(!state.messages.includes(m)||!dialog.open)return;
            await saveChatPhoto(m,photo);
            dialog.close();if(route.page==='chat'&&route.roleId===m.role)render();
          }finally{dialog.removeEventListener('close',close);}
        }
      }catch(error){status.textContent=textRequestFailure(error);}
      finally{target.disabled=false;}
      return;
    }
    let deletedPhotoIndex=-1;
    if(action==='delete'){
      if(!await phoneDialogs.confirm(voiceAddressText('删除这条消息？','Delete this message?'))||!dialog.open||m.revoked||!state.messages.includes(m))return;
      const index=state.messages.indexOf(m);
      if(m.photo)deletedPhotoIndex=index;
      if(index>=0)state.messages.splice(index,1);
    }

    if(action==='commit'){
      const text=dialog.querySelector('textarea').value.trim();
      if(!text&&m.kind!=='transfer'&&(isChar||!m.musicShare)){status.textContent='请输入消息文字。';return;}
      if(m.savedVoice?.audio)m.savedVoice=null;
      if(!isChar&&m.musicShare){
        m.musicShare.note=text;
        m.text=musicShareText(m.musicShare);
      }else if(m.kind==='virtualLocation'){
        m.locationName=text;
        m.text=systemText('位置')+' · '+text;
      }else if(m.kind==='transfer'){
        m.transferNote=text;
        m.text=systemText('转账')+' · '+walletMoney(m.transferCents)+(text?'\n'+text:'');
      }else if(m.kind==='shopGift'&&m.gift){
        m.gift.title=text;
        m.text=systemText('送礼')+' · '+text;
      }else{
        m.text=text;
        if(Array.isArray(m.bubbleParts)){
          m.bubbleParts=text.split(/\r?\n/).map(part=>part.trim()).filter(Boolean);
          // When combining bubbles, keep their stickers in order after the last remaining line.
          const count=m.bubbleParts.length;
          if(count&&Array.isArray(m.stickerParts)&&m.stickerParts.length>count){
            const tail=m.stickerParts.splice(count-1).flat();
            m.stickerParts.push(tail);
          }
        }
      }
    }
    if(action==='regen'){
      if(m.attemptId&&state.messages.some(item=>item.role===m.role&&item.attemptId===m.attemptId&&item.revoked)){
        status.textContent=voiceAddressText('本轮含已撤回的消息，无法重生。','This reply contains a withdrawn message and cannot be regenerated.');return;
      }
      const index=state.messages.indexOf(m);
      const prior=state.messages.slice(0,index);
      const user=m.turnId?prior.find(item=>item.role===m.role&&item.author==='user'&&item.turnId===m.turnId):
        prior.findLast(item=>item.role===m.role&&item.author==='user'&&(item.text||item.revoked));
      if(!user||user.revoked){status.textContent=quoteUnavailable();return;}
      dialog.close();
      void replyToPrivateMessage(user,m);
      return;
    }
    if(['delete','commit'].includes(action)){
      clearMessageAudio(m);
      imagesApi.messageImageScenes.delete(m);
      sceneRowIds.delete(m);
      const job=chatJobs.get(m.role);
      if(job&&(job.message===m||job.siblings.includes(m)))stopChatJob(m.role);
    }
    if(deletedPhotoIndex>=0){
      target.disabled=true;
      if(!await save()){
        state.messages.splice(deletedPhotoIndex,0,m);
        status.textContent=systemLocale()==='en'?'Could not delete the image.':'图片删除未保存。';
        target.disabled=false;
        return;
      }
    }else void save();
    dialog.close();render();
  });
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}

  return {openChatBubble,messageMenu,messageForBubble};
}
