function createInvitations({legacyStore,state,systemLocale,systemEnglish,systemText,route,view,esc,pic,name,avatar,
    save,localDay,accountMode,managedTasks,requestGlobalText,textPersona,textResponseLanguage,
    textRequestFailure,characterPersona,recentCharText,coreModelRequest,togetherSpace,
    gardenText,render,uuid,readImage}){
function togetherInvitation(space,char,day=localDay()){
  if(space.invitation?.day===day)return space.invitation;
  const elapsed=Math.max(0,Math.floor((Date.parse(day)-Date.parse(localDay(new Date(space.acceptedAt))))/86400000));
  const kind=['guess','photo','answer'][elapsed%3];
  const options=['安静地散步','一起听歌','随便聊聊最近的小事'];
  const correctIndex=(elapsed+String(char.id).length)%options.length;
  return {day,kind,options,correctIndex};
}
let dailyInvitationPending=false,dailyInvitationRetryAt=0,retryInvitation;
async function refreshDailyInvitation(now=Date.now()){
  const when=new Date(now);
  if(when.getHours()<17||dailyInvitationPending||now<dailyInvitationRetryAt)return;
  const char=state.roles.find(item=>item.id===state.togetherRoleId),space=char&&state.couples?.[char.id];
  if(!space?.acceptedAt)return;
  const day=localDay(when),previous=space.invitation;
  const invitation=togetherInvitation(space,char,day);
  const retry=invitation===retryInvitation;
  if(invitation.done||invitation.generationAttempted&&!retry)return;
  const owner=accountMode&&globalThis.snowAccount?.signal;
  dailyInvitationPending=true;
  try{
    await coreModelRequest('/session');
    const generate=async()=>{
      const disk=legacyStore.readState()?.couples?.[char.id]?.invitation;
      if(disk?.day===day&&(disk.done||disk.question||disk.generationError||disk.generationAttempted&&!retry)){
        if(space.invitation===previous)space.invitation=disk;
        return;
      }
      const config=await coreModelRequest('/settings');
      if(!config.activeId)throw Error('llm_not_configured');
      if(space.invitation!==previous||state.togetherRoleId!==char.id||state.couples?.[char.id]!==space)return;
      if(!retry){
        const attempted=invitation.generationAttempted,priorId=invitation.generationAttemptId;
        space.invitation=invitation;
        invitation.generationAttempted=true;
        if(accountMode&&managedTasks)invitation.generationAttemptId=uuid();
        if(!await save()){
          if(priorId===undefined)delete invitation.generationAttemptId;
          else invitation.generationAttemptId=priorId;
          if(attempted===undefined)delete invitation.generationAttempted;
          else invitation.generationAttempted=attempted;
          if(space.invitation===invitation){
            if(previous===undefined)delete space.invitation;else space.invitation=previous;
          }
          throw Error('邀请状态未保存。');
        }
        if(space.invitation!==invitation||state.togetherRoleId!==char.id||state.couples?.[char.id]!==space)return;
      }
      retryInvitation=undefined;
      const choices=invitation.options.map(option=>systemEnglish.get(option)||option);
      const text=await requestGlobalText('together-invite-generate',{current:{text:'Write today’s daily invitation.'},
        history:recentCharText(char.id,24),persona:characterPersona(char),
        app:{invitationKind:invitation.kind,choices:JSON.stringify(choices),correctChoice:choices[invitation.correctIndex],
          ...textResponseLanguage()}},AbortSignal.timeout(35000),undefined,{role:char.id,attemptId:invitation.generationAttemptId});
      if(space.invitation!==invitation)return;
      invitation.question=text.trim().slice(0,500);
      if(await save()&&invitation.generationAttemptId)window.snowAccount?.confirmTurn?.(invitation.generationAttemptId);
    };
    if(navigator.locks)await navigator.locks.request('snow-phone-invite:'+char.id+':'+day,generate);
    else await generate();
  }catch(error){
    if(owner?.aborted&&managedTasks)return;
    dailyInvitationRetryAt=now+60000;
    if(error.message==='timed_event_busy')retryInvitation=invitation;
    else if(space.invitation===invitation&&invitation.generationAttempted){invitation.generationError=textRequestFailure(error);save();}
  }finally{
    dailyInvitationPending=false;
    if(route.page==='app'&&route.appName==='情侣空间'&&togetherSpace.togetherTab==='invites'&&state.togetherRoleId===char.id)render();
  }
}
function togetherInvitationHTML(space,char){
  const invitation=togetherInvitation(space,char);
  const request=invitation.question||{guess:'猜猜我今天最想和你做什么？',photo:'可以发一张今天想和我分享的照片吗？',answer:'今天有什么小事让你开心？'}[invitation.kind];
  const replies=state.messages.filter(message=>message.role===char.id&&message.kind==='togetherInvite'&&
    message.author==='char'&&message.text&&Number.isFinite(message.createdAt)).slice(-12).reverse();
  const history='<section class="garden-task garden-log together-invite-history"><b>'+gardenText('邀请回复记录','Invitation replies')+'</b>'+
    (replies.length?'<ul>'+replies.map(message=>{
      const date=new Date(message.createdAt),time=date.toLocaleString(systemLocale(),
        {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
      return '<li><span data-keep-language>'+esc(message.text)+'</span><time datetime="'+date.toISOString()+'">'+esc(time)+'</time>'+
        '<small class="garden-log-name" data-keep-language>'+esc(name(char))+'</small></li>';
    }).join('')+'</ul>':'<small>'+gardenText('暂无回复','No replies yet')+'</small>')+'</section>';
  if(!invitation.done&&!invitation.question&&!invitation.generationError){
    const request=new Date().getHours()>=17&&!dailyInvitationPending?
      '<button type="button" class="soft" data-action="requestInvitation">'+gardenText('更新邀请','Get invitation')+'</button>':'';
    return '<section class="together-block together-invite"><p role="status">每日 17:00 更新今日邀请。</p>'+request+'</section>'+history;
  }
  let response;
  if(invitation.done){
    const photo=state.messages.find(message=>message.id===invitation.replyId)?.photo;
    response=invitation.kind==='guess'?'<p>'+systemText('谜底')+' · '+esc(systemText(invitation.options[invitation.correctIndex]))+'</p>':
      (photo?'<img class="photo" src="'+pic(photo)+'" alt="邀请回复照片">':'<p data-keep-language>'+esc(invitation.answer||'')+'</p>');
  }else if(invitation.kind==='guess'){
    response=invitation.options.map((option,index)=>'<button type="button" class="soft event-row" data-together-guess="'+index+'">'+option+'</button>').join('');
  }else{
    response='<form id="togetherReply">'+(invitation.kind==='photo'?'<div class="together-photo-pick"><label><span>'+
      (systemLocale()==='en'?'Choose photo':'选择照片')+'</span><input type="file" name="photo" accept="image/png,image/jpeg,image/webp,image/gif" required></label></div>':
      '<label class="line">你的回答<textarea name="answer" maxlength="500" required></textarea></label>')+
      '<button class="primary">回复 Char</button><p role="status"></p></form>';
  }
  return '<section class="together-block together-invite"><div class="row">'+avatar(char)+'<h2 data-keep-language>'+esc(name(char))+'</h2></div><p'+(invitation.question?' data-keep-language':'')+'>'+esc(request)+'</p>'+(invitation.generationError&&!invitation.done?'<small>'+gardenText('今日邀请生成失败，已使用默认问题。','Using a default question because generation failed.')+'</small>':'')+response+'<small role="status" data-invite-status></small></section>'+history;
}
const invitationJobs=new WeakSet();
async function finishTogetherInvitation(char,invitation,{text='',photo,guess}){
  const space=state.couples?.[char.id];
  const current=space?.invitation;
  if(!current||current.done||current.day!==localDay()||current.day!==invitation.day||current.kind!==invitation.kind||state.togetherRoleId!==char.id)return;
  if(invitationJobs.has(current))return;
  const sentText=invitation.kind==='guess'?systemText(invitation.options[guess]):text;
  const choice=invitation.options[invitation.correctIndex];
  let reply;
  {
    invitationJobs.add(current);
    const status=view.querySelector('[data-invite-status]');
    if(status)status.textContent='Char 正在回复…';
    try{
      reply=await requestGlobalText('together-invite',{current:{text:sentText||(photo?'The user shared a photo.':'Reply to the invitation answer.')},
        history:[],persona:characterPersona(char),
        app:textPersona({invitationKind:invitation.kind,question:invitation.question,correctChoice:invitation.kind==='guess'?(systemEnglish.get(choice)||choice):undefined,
          ...textResponseLanguage()})},AbortSignal.timeout(35000),undefined,{role:char.id});
    }catch(error){if(status)status.textContent=textRequestFailure(error);return;}
    finally{invitationJobs.delete(current);}
    if(state.couples?.[char.id]?.invitation!==current||current.done)return;
  }
  const id=uuid();
  state.messages.push({id,role:char.id,author:'user',kind:'togetherInvite',text:sentText,photo,createdAt:Date.now()});
  state.messages.push({role:char.id,author:'char',kind:'togetherInvite',text:reply,createdAt:Date.now()});
  current.replyId=id;
  current.answer=text;
  current.done=true;
  if(invitation.kind==='guess'&&guess===invitation.correctIndex)space.quizSolved=true;
  save();
  if(route.page==='app'&&route.appName==='情侣空间')render();
}
async function sendTogetherReply(form){
  const char=state.roles.find(role=>role.id===state.togetherRoleId);
  const invitation=char&&state.couples?.[char.id]?.invitation;
  if(!invitation||invitation.done||invitation.kind==='guess')return;
  const submit=form.querySelector('button');
  submit.disabled=true;
  try{
    const photo=invitation.kind==='photo'?await readImage(form.elements.photo.files[0]):undefined;
    const text=invitation.kind==='answer'?form.elements.answer.value.trim():'';
    if(text||photo)await finishTogetherInvitation(char,invitation,{text,photo});
  }catch(error){form.querySelector('[role=status]').textContent=error.message;}
  finally{submit.disabled=false;}
}
function changeInvitationPhoto(t){
  if(t.matches('#togetherReply input[name="photo"]')){
    t.closest('label').querySelector('span').textContent=t.files[0]?.name||
      (systemLocale()==='en'?'Choose photo':'选择照片');
    return;
  }
}

  return {refreshDailyInvitation,togetherInvitationHTML,finishTogetherInvitation,sendTogetherReply,
    changeInvitationPhoto,get dailyInvitationPending(){return dailyInvitationPending;},
    get retryInvitation(){return retryInvitation;}};
}
