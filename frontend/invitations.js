function createInvitations({legacyStore,state,systemLocale,systemEnglish,systemText,route,view,esc,pic,name,avatar,
    save,localDay,accountMode,managedTasks,requestGlobalText,textPersona,textResponseLanguage,
    textRequestFailure,characterPersona,recentCharText,coreModelRequest,togetherSpace,
    gardenText,render,uuid,readImage,chatImages,commitAppToolFields}){
function togetherInvitation(space,day=localDay()){
  return space.invitation?.day===day?space.invitation:{day};
}
// A garden visit replaces the space but keeps the relationship and invitation.
function invitationSpace(char,acceptedAt,invitation){
  const current=state.couples?.[char.id];
  if(acceptedAt&&current?.acceptedAt===acceptedAt&&current.invitation===invitation&&
    state.togetherRoleId===char.id&&state.roles.includes(char))return current;
}
function parseInvitation(raw,prior){
  const text=raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
  if(!text)return;
  if(!/^[\[{]/.test(text))return {kind:prior.kind||'answer',question:text.slice(0,500)};
  try{
    const value=JSON.parse(text);
    if(['answer','photo'].includes(value?.kind)&&typeof value.question==='string'&&value.question.trim()&&value.question.length<=500)
      return {kind:value.kind,question:value.question.trim()};
  }catch{/* A partial model response is not an invitation. */}
}
let dailyInvitationPending=false,dailyInvitationRetryAt=0,retryInvitation,retryAutomatic=false;
async function refreshDailyInvitation(now=Date.now(),{automatic=false}={}){
  const when=new Date(now);
  if(when.getHours()<17||dailyInvitationPending||now<dailyInvitationRetryAt)return;
  const char=state.roles.find(item=>item.id===state.togetherRoleId),space=char&&state.couples?.[char.id];
  if(!space?.acceptedAt)return;
  const day=localDay(when),previous=space.invitation,acceptedAt=space.acceptedAt;
  const invitation=togetherInvitation(space,day);
  const retry=invitation===retryInvitation;
  // A busy retry retains the origin of the request, including a manual invitation.
  const proactive=retry?retryAutomatic:automatic;
  const allowed=()=>!proactive||char.permissions?.[0]===true;
  if(!allowed())return;
  if(invitation.done||invitation.question||invitation.generationAttempted&&!retry)return;
  const owner=accountMode&&globalThis.snowAccount?.signal;
  const current=expected=>allowed()&&!owner?.aborted&&day===localDay()&&invitationSpace(char,acceptedAt,expected);
  dailyInvitationPending=true;
  try{
    await coreModelRequest('/session');
    const generate=async()=>{
      const disk=legacyStore.readState()?.couples?.[char.id]?.invitation;
      if(disk?.day===day&&(disk.done||disk.question||disk.generationError||disk.generationAttempted&&!retry)){
        const target=current(previous);
        if(target)target.invitation=disk;
        return;
      }
      const config=await coreModelRequest('/settings');
      if(!config.activeId)throw Error('llm_not_configured');
      const target=current(previous);
      if(!target)return;
      if(!retry){
        const attempted=invitation.generationAttempted,priorId=invitation.generationAttemptId,priorAutomatic=invitation.generationAutomatic;
        const original=previous===invitation?{...previous}:previous;
        target.invitation=invitation;
        invitation.generationAttempted=true;
        if(accountMode&&proactive)invitation.generationAutomatic=true;
        if(accountMode&&managedTasks)invitation.generationAttemptId=uuid();
        const reservationId=invitation.generationAttemptId;
        if(!await save()){
          if(priorAutomatic===undefined)delete invitation.generationAutomatic;
          else invitation.generationAutomatic=priorAutomatic;
          if(priorId===undefined)delete invitation.generationAttemptId;
          else invitation.generationAttemptId=priorId;
          if(attempted===undefined)delete invitation.generationAttempted;
          else invitation.generationAttempted=attempted;
          const reserved=current(invitation);
          if(reserved){
            if(previous===undefined)delete reserved.invitation;else reserved.invitation=previous;
          }
          throw Error('邀请状态未保存。');
        }
        if(!current(invitation)){
          // No request has left this page. Undo only this reservation, never a submitted attempt.
          const reserved=()=>accountMode&&proactive&&!allowed()&&!owner?.aborted&&day===localDay()&&
            invitation.day===day&&invitation.generationAttempted&&invitation.generationAutomatic&&
            invitation.generationAttemptId===reservationId&&!invitation.done&&!invitation.question&&!invitation.generationError&&
            invitationSpace(char,acceptedAt,invitation);
          const latest=reserved();
          if(latest){
            // SQLite merges couple fields. Omitting an absent prior invitation would keep the reservation.
            const restored={...latest,invitation:original??{day}};
            await commitAppToolFields({couples:{...state.couples,[char.id]:restored}},()=>{
              if(reserved()!==latest)throw Error('request_cancelled');
            });
          }
          return;
        }
      }
      retryInvitation=undefined;
      const text=await requestGlobalText('together-invite-generate',{current:{text:'Write today’s daily invitation.'},
        history:recentCharText(char.id,24),persona:characterPersona(char),
        app:{invitationKind:'open',...textResponseLanguage()}},AbortSignal.timeout(35000),undefined,
        {role:char.id,attemptId:invitation.generationAttemptId});
      if(!current(invitation)||invitation.done||invitation.question)return;
      const draft=parseInvitation(text,invitation);
      if(!draft)throw Error('invalid_model_output');
      Object.assign(invitation,draft);
      if(await save()&&invitation.generationAttemptId)window.snowAccount?.confirmTurn?.(invitation.generationAttemptId);
    };
    if(navigator.locks)await navigator.locks.request('snow-phone-invite:'+char.id+':'+day,generate);
    else await generate();
  }catch(error){
    if(owner?.aborted&&managedTasks)return;
    dailyInvitationRetryAt=now+60000;
    if(error.message==='timed_event_busy'){retryInvitation=invitation;retryAutomatic=proactive;}
    else if(current(invitation)&&invitation.generationAttempted){invitation.generationError=textRequestFailure(error);save();}
  }finally{
    dailyInvitationPending=false;
    if(route.page==='app'&&route.appName==='情侣空间'&&togetherSpace.togetherTab==='invites'&&state.togetherRoleId===char.id)render();
  }
}
const exchanges=new Map();
function invitationHistory(char,space){
  const live=state.messages.filter(m=>m.role===char.id&&m.kind==='togetherInvite');
  const version=accountMode?legacyStore.readVersion?.():undefined;
  let entry=exchanges.get(char.id);
  if(accountMode&&legacyStore.invitationMessages&&legacyStore.hasEarlierMessages?.(char.id)&&entry?.version!==version){
    entry={version,rows:[],pending:true};
    exchanges.set(char.id,entry);
    legacyStore.invitationMessages(char.id).then(rows=>{entry.rows=rows;}).catch(()=>{entry.failed=true;}).finally(()=>{
      entry.pending=false;
      if(exchanges.get(char.id)===entry&&route.page==='app'&&route.appName==='情侣空间'&&
        togetherSpace.togetherTab==='invites'&&state.togetherRoleId===char.id&&legacyStore.readVersion()===version){
        const history=view.querySelector('.together-invite-history');
        if(history)history.outerHTML=invitationHistory(char,state.couples[char.id]);
      }
    });
  }
  const rows=[...new Map([...(entry?.version===version?entry?.rows??[]:[]),...live].map(m=>[m.id??m,m])).values()];
  const byId=new Map(rows.filter(m=>m.id).map(m=>[m.id,m]));
  const entries=[];
  for(const [index,reply] of rows.entries()){
    if(reply.author!=='char'||reply.revoked||!reply.text||!Number.isFinite(reply.createdAt))continue;
    const date=new Date(reply.createdAt);
    if(!Number.isFinite(date.getTime()))continue;
    const original=reply.invitationAnswerId?byId.get(reply.invitationAnswerId):rows[index-1];
    const answer=original?.author==='user'&&!original.revoked?original:undefined;
    const prior=answer?.id&&space.invitation?.replyId===answer.id?space.invitation:undefined;
    const question=reply.invitationQuestion||prior?.question;
    const photo=answer?.photo&&pic(answer.photo);
    const time=date.toLocaleDateString(systemLocale(),{year:'numeric',month:'short',day:'numeric'});
    const label=question||reply.text;
    const line=(title,body)=>'<div><small>'+title+'</small><p data-keep-language>'+body+'</p></div>';
    entries.push('<details><summary><time datetime="'+date.toISOString()+'">'+esc(time)+'</time>'+
      '<span data-keep-language>'+esc(label)+'</span></summary><div class="invite-exchange">'+
      (question?line(gardenText('邀请','Invitation'),esc(question)):'')+
      (answer?line(gardenText('我','Me'),(photo?'<img class="photo" loading="lazy" src="'+photo+'" alt="'+
        gardenText('邀请回复照片','Shared photo')+'">':'')+esc(answer.text||'')):'')+
      line(esc(name(char)),esc(reply.text))+'</div></details>');
  }
  return '<section class="together-invite-history"><h2>'+gardenText('邀请记录','Invitation history')+'</h2>'+
    (entries.length?entries.reverse().join(''):'<small>'+(entry?.pending?gardenText('加载中','Loading'):entry?.failed?gardenText('邀请记录加载失败','Invitation history unavailable'):gardenText('暂无回复','No replies yet'))+'</small>')+'</section>';
}
function togetherInvitationHTML(space,char){
  const invitation=togetherInvitation(space),history=invitationHistory(char,space);
  const legacyGuess=invitation.kind==='guess'&&Array.isArray(invitation.options);
  if(invitation.done)return '<section class="together-block together-invite"><p role="status">'+
    gardenText('今天的互动已收录在下方。','Today’s exchange is saved below.')+'</p></section>'+history;
  if(!invitation.question&&!legacyGuess){
    const waiting=dailyInvitationPending||invitation.generationAttempted;
    if(accountMode&&!waiting&&!invitation.generationError)return history;
    const action=!accountMode&&new Date().getHours()>=17&&!waiting?
      '<button type="button" class="soft" data-action="requestInvitation">'+gardenText('更新邀请','Get invitation')+'</button>':'';
    // A local reservation without a running request must not imply a live generation.
    const inactive=!accountMode&&invitation.generationAttempted&&!dailyInvitationPending;
    const status=(inactive||invitation.generationAutomatic)&&char.permissions?.[0]!==true&&!invitation.generationError&&
      (invitation!==retryInvitation||retryAutomatic)?gardenText('主动联系已关闭，今天的自动邀请已暂停。','Proactive contact is off. Today’s automatic invitation is paused.'):
      invitation.generationError||inactive&&invitation!==retryInvitation?gardenText('今天的邀请暂时未能生成。','Today’s invitation is unavailable.'):
      waiting?gardenText('正在准备今天的邀请…','Preparing today’s invitation…'):
      gardenText('每日 17:00 更新今日邀请。','A new invitation arrives at 17:00.');
    return '<section class="together-block together-invite"><p role="status">'+status+'</p>'+action+'</section>'+history;
  }
  const response=legacyGuess?invitation.options.map((option,index)=>
    '<button type="button" class="soft event-row" data-together-guess="'+index+'">'+esc(option)+'</button>').join(''):
    '<form id="togetherReply">'+(invitation.kind==='photo'?'<div class="together-photo-pick"><label><span>'+
      gardenText('选择照片','Choose photo')+'</span><input type="file" name="photo" accept="image/png,image/jpeg,image/webp,image/gif" required></label></div>':'')+
      '<label class="line">'+(invitation.kind==='photo'?gardenText('配文（可选）','Caption (optional)'):gardenText('你的回答','Your answer'))+
      '<textarea name="answer" maxlength="500"'+(invitation.kind==='photo'?'':' required')+'></textarea></label>'+
      '<button class="primary">'+gardenText('回复','Reply')+'</button><p role="status"></p></form>';
  return '<section class="together-block together-invite"><div class="row">'+avatar(char)+'<h2 data-keep-language>'+esc(name(char))+
    '</h2></div><p data-keep-language>'+esc(invitation.question||gardenText('猜猜我的选择？','Can you guess my choice?'))+
    '</p>'+response+'<small role="status" data-invite-status></small></section>'+history;
}
const invitationJobs=new WeakSet();
async function finishTogetherInvitation(char,invitation,{text='',photo,guess}){
  const acceptedAt=state.couples?.[char.id]?.acceptedAt,owner=accountMode&&globalThis.snowAccount?.signal;
  const valid=()=>!owner?.aborted&&!invitation.done&&invitation.day===localDay()&&invitationSpace(char,acceptedAt,invitation);
  if(!valid()||invitationJobs.has(invitation))return;
  const sentText=invitation.kind==='guess'?systemText(invitation.options[guess]):text;
  const choice=invitation.options?.[invitation.correctIndex];
  invitationJobs.add(invitation);
  const status=view.querySelector('[data-invite-status]');
  if(status)status.textContent=gardenText('正在回复…','Replying…');
  try{
    const images=photo?await chatImages({photo,visual:true}):undefined;
    if(!valid())return;
    const reply=await requestGlobalText('together-invite',{current:{text:sentText||(photo?'The user shared a photo.':'Reply to the invitation answer.')},
      history:recentCharText(char.id,24),persona:characterPersona(char),
      app:textPersona({invitationKind:invitation.kind,question:invitation.question,correctChoice:invitation.kind==='guess'?(systemEnglish.get(choice)||choice):undefined,
        ...textResponseLanguage()})},AbortSignal.timeout(35000),undefined,{role:char.id},undefined,images);
    const space=valid();
    if(!space)return;
    if(!reply.trim())throw Error('invalid_model_output');
    const id=uuid(),createdAt=Date.now();
    const messages=[...state.messages,{id,role:char.id,author:'user',kind:'togetherInvite',text:sentText,photo,createdAt},
      {id:uuid(),role:char.id,author:'char',kind:'togetherInvite',text:reply,createdAt:createdAt+1,
        invitationQuestion:invitation.question,invitationAnswerId:id}];
    const completed={...space,invitation:{...invitation,replyId:id,answer:sentText,done:true}};
    if(invitation.kind==='guess'&&guess===invitation.correctIndex)completed.quizSolved=true;
    await commitAppToolFields({messages,couples:{...state.couples,[char.id]:completed}},()=>{
      if(valid()!==space)throw Error('request_cancelled');
    });
    if(route.page==='app'&&route.appName==='情侣空间')render();
  }catch(error){if(status&&valid())status.textContent=textRequestFailure(error);}
  finally{invitationJobs.delete(invitation);}
}
async function sendTogetherReply(form){
  const char=state.roles.find(role=>role.id===state.togetherRoleId);
  const invitation=char&&state.couples?.[char.id]?.invitation;
  if(!invitation||invitation.done||invitation.kind==='guess')return;
  const submit=form.querySelector('button');
  submit.disabled=true;
  try{
    const photo=invitation.kind==='photo'?await readImage(form.elements.photo.files[0]):undefined;
    const text=form.elements.answer.value.trim();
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

  return {parseInvitation,refreshDailyInvitation,togetherInvitationHTML,finishTogetherInvitation,sendTogetherReply,
    changeInvitationPhoto,get dailyInvitationPending(){return dailyInvitationPending;},
    get retryInvitation(){return retryInvitation;}};
}
