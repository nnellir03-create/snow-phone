function createTaskRecovery({legacyStore,desktopNotesApi,parseInvitation,collapseHeart,state,route,pending,view,name,cachedPictures,localDay,desktopNotePreview,
    parsePlannedNote,chatTimeline,dailyChange,dailyZone,chatResults,modelClient,refreshChatInsights,
    rememberChatFailure,chatResult,chatThreadContent,withdrawalNotice,saveRecoveredTask,savedReactions,agentNotice,
    recoverCharMedia,showIncomingMessage,togetherSpace,render,uuid,pageWrites,chatJobs,barPending,coreModelRequest},linked){
async function taskTextHash(text){
  const hash=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
function stickerAllowed(settings,sticker){
  return settings?.behavior4===true&&Number.isSafeInteger(sticker?.index)&&sticker.index>=0&&
    typeof sticker.name==='string'&&sticker.name&&settings.stickerNames?.[sticker.index]===sticker.name&&
    Boolean(settings.stickers?.[sticker.index]);
}
// Keep the original wording for cosmetic edits. Preserve numeric separators and word boundaries.
function insightKey(text){
  return text.normalize('NFC').toLowerCase().replace(/[.,!?:;，。！？；：、…]/gu,
    (mark,index,input)=>/\p{N}/u.test(input[index-1])&&/\p{N}/u.test(input[index+1])?mark:' ')
    .trim().replace(/\s+/gu,' ').replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu,'$1');
}
function mergeChatInsights(previous,patch){
  let next=previous;
  for(const key of ['thought','perspective','wish']){
    const value=patch?.[key],old=previous?.[key];
    if(typeof value!=='string'||!value.trim()||value===old)continue;
    if(key!=='thought'&&typeof old==='string'&&insightKey(value)===insightKey(old))continue;
    if(next===previous)next={...previous};
    next[key]=value;
  }
  return next;
}
function applyChatQuotes(replies,chatActions,sticker){
  if(replies.length&&stickerAllowed(state.settings,sticker))replies.at(-1).stickerIndex=sticker.index;
  for(const {index,refs} of chatActions?.quotes||[]){
    replies[index].quotes=refs.map(({id,archived,attemptId,bubbleId})=>({id,...(bubbleId&&{bubbleId}),...(archived&&{archived}),...(attemptId&&{attemptId})}));
    if(refs.some(r=>r.archived))replies[index].quotePreviews=refs.map(r=>r.archived?r.preview:null);
  }
}
function refreshRecoveredChat(role){
  if(route.page==='messages')return render();
  if(route.page!=='chat'||route.roleId!==role)return;
  const thread=view.querySelector('#thread');
  if(!thread)return;
  const bottom=thread.scrollHeight-thread.scrollTop-thread.clientHeight<2;
  thread.innerHTML=chatThreadContent(cachedPictures(chatTimeline(route.roleId)));
  if(bottom)thread.scrollTop=thread.scrollHeight;
}
async function recoverPrivateReply({role,turnId,attemptId,sourceId,textHash},result,signal){
  const {bubbles,chatActions}=result.reply;
  if(!turnId||!sourceId||turnId!==result.turnId||attemptId!==result.attemptId||
     !Array.isArray(bubbles)||!bubbles.length||bubbles.some(text=>typeof text!=='string'||!text.trim())||
     legacyStore.isHistoryOnly?.(role,sourceId)||pending.has(role))return false;
  // A cross-page withdrawal needs its live approval and UI. Do not downgrade it to an append.
  if(chatActions&&(!chatActions.receipt||!Array.isArray(chatActions.withdraw)||chatActions.withdraw.length))return false;
  const source=state.messages.find(m=>m.role===role&&m.id===sourceId);
  if(!source||typeof source.text!=='string'||await taskTextHash(source.text)!==textHash||signal?.aborted)return false;
  const original=source.text;
  const matches=data=>{
    const users=data.messages.filter(m=>m.role===role&&m.turnId===turnId&&m.author==='user');
    return data.roles.some(r=>r.id===role)&&users.length===1&&users[0].id===sourceId&&
      !users[0].revoked&&users[0].text===original&&!pending.has(role);
  };
  const existing=data=>data.messages.filter(m=>m.role===role&&m.author==='char'&&(m.turnId===turnId||m.attemptId===attemptId));
  if(!matches(state))return false;
  const createdAt=Date.now();
  const replies=bubbles.map(text=>({id:uuid(),role,author:'char',text,turnId,attemptId,createdAt}));
  applyChatQuotes(replies,chatActions,result.reply.sticker);
  for(const index of chatActions?.retract||[])replies[index]=withdrawalNotice(replies[index]);
  const rows=existing(state);
  function confirmRecovery(){
    const current=chatResult(role);
    if(current?.message?.turnId===turnId){chatResults.delete(role);rememberChatFailure(role,null);}
    const notice=agentNotice?.(result.agentState,{showCompleted:true});
    if(notice&&(!current||current.message?.turnId===turnId)&&
       state.messages.findLast(m=>m.role===role&&m.author==='user')?.id===sourceId)
      chatResults.set(role,{message:source,notice,requestId:result.requestId});
    void modelClient().billResult?.(result.requestId,'saved');
  }
  if(rows.length){
    const same=items=>items.length===replies.length&&items.every((m,i)=>m.turnId===turnId&&m.attemptId===attemptId&&
      m.text===replies[i].text&&Boolean(m.revoked)===Boolean(replies[i].revoked));
    return legacyStore.withConfirmedPage(saved=>{
      if(signal?.aborted||![state,saved].every(data=>matches(data)&&same(existing(data))))return false;
      // The original page may have lost the acknowledgement after the transaction committed.
      confirmRecovery();
      refreshRecoveredChat(role);
      return true;
    });
  }
  const delivery=chatActions&&{role,source:sourceId,attemptId,receipt:chatActions.receipt,withdraw:[],replaces:[]};
  // Save the reaction with the reply. A failed commit must leave the original untouched.
  const {reaction,sticker,desktopNote}=result.reply;
  const note=desktopNote&&desktopNotesApi.makeNote(role,turnId,desktopNote);
  let includeNote=!!note&&replies.some(m=>!m.revoked);
  let attach=state.settings?.behavior8===true&&savedReactions().includes(reaction);
  const previous=state.roles.find(r=>r.id===role)?.chatInsights;
  const next=mergeChatInsights(previous,result.reply.insights);
  let includeInsights=next!==previous;
  const changes=(data,latest=data)=>{
    // An in-flight choice may be removed, never re-enabled by a stale tab.
    if(!stickerAllowed(state.settings,sticker)||!stickerAllowed(latest.settings,sticker))
      delete replies.at(-1).stickerIndex;
    const messages=[...data.messages,...replies];
    if(attach){
      const index=messages.findIndex(m=>m.id===sourceId&&m.role===role&&m.turnId===turnId&&m.author==='user');
      attach=state.settings.behavior8===true&&latest.settings?.behavior8===true&&index>=0&&
        savedReactions().includes(reaction)&&savedReactions(latest.settings).includes(reaction)&&!messages[index].aiReaction&&
        !latest.messages.find(m=>m.id===sourceId&&m.role===role)?.aiReaction;
      if(attach)messages[index]={...messages[index],aiReaction:reaction};
    }
    if(includeNote){
      includeNote=JSON.stringify(data.desktopNotes||[])===JSON.stringify(latest.desktopNotes||[])&&
        JSON.stringify(data.desktopNotePlan)===JSON.stringify(latest.desktopNotePlan)&&
        [data,latest].every(snapshot=>desktopNotesApi.canPost(role,turnId,snapshot.desktopNotes||[])&&
        (!snapshot.coupleDesktopRoleId||snapshot.coupleDesktopRoleId===role));
    }
    // commitRaw overlays the final check onto the prepared draft. Remove a provisional
    // note explicitly if another page changed the board or the desktop role.
    const fields={messages};
    if(note&&!includeNote&&latest!==data)fields.desktopNotes=data.desktopNotes;
    if(includeNote)fields.desktopNotes=[note,...data.desktopNotes||[]].slice(0,30);
    // Detached tasks can finish out of order. Do not replace a later turn or another tab's edits.
    if(next!==previous){
      includeInsights=includeInsights&&[state,data,latest].every(snapshot=>
        snapshot.messages.findLast(m=>m.role===role&&m.author==='user')?.id===sourceId&&
        JSON.stringify(snapshot.roles.find(r=>r.id===role)?.chatInsights)===JSON.stringify(previous));
      if(data.roles===state.roles){
        // Only the post-commit publication touches live role references.
        if(includeInsights)data.roles.find(r=>r.id===role).chatInsights=next;
      }else fields.roles=includeInsights?data.roles.map(r=>r.id===role?{...r,chatInsights:next}:r):data.roles;
    }
    return fields;
  };
  const persist=()=>saveRecoveredTask(signal,data=>matches(data)&&!existing(data).length,changes,delivery,undefined,undefined,role);
  try{if(!await persist())return false;}
  catch(error){
    if(!includeNote||!error.rejected||error.unconfirmed||error.status!==409||error.message!=='note_unavailable')throw error;
    includeNote=false;
    if(!await persist())return false;
  }
  const char=state.roles.find(r=>r.id===role);
  if(char)for(const reply of replies)dailyChange(char).sources.add(reply);
  confirmRecovery();
  showIncomingMessage(replies.findLast(m=>!m.revoked));
  refreshRecoveredChat(role);
  if(includeInsights&&route.page==='chat'&&route.roleId===role)refreshChatInsights();
  return true;
}
async function recoverTimedReply(scene,{role,day,zone,turnId,attemptId},result,signal){
  if(!turnId||turnId!==result.turnId||attemptId!==result.attemptId||
    (result.scene!==undefined&&result.scene!==scene)||typeof result.text!=='string'||!result.text.trim())return false;
  const active=data=>!linked.timedWorkApi.away&&!window.snowAccount.signal.aborted&&day===localDay()&&zone===dailyZone()&&
    data.roles.some(r=>r.id===role);
  if(scene==='desktop-note-plan'){
    const when=new Date(),minutes=when.getHours()*60+when.getMinutes();
    const draft=parsePlannedNote(result.text,0);
    const matches=data=>active(data)&&data.desktopNotePlan?.day===day&&data.desktopNotePlan.roleId===role&&
      data.desktopNotePlan.generationAttemptId===attemptId;
    if(!matches(state))return false;
    const current=state.desktopNotePlan;
    if(current.text===draft.text&&Number.isInteger(current.minute)&&
      (current.minute===draft.minute||current.minute>draft.minute&&current.minute<=minutes)){
      await legacyStore.requireCurrent();
      return true;
    }
    const pending=data=>matches(data)&&!data.desktopNotePlan.text&&data.desktopNotePlan.minute===undefined&&
      !data.desktopNotes?.some(note=>note.roleId===role&&note.text===draft.text&&localDay(new Date(note.createdAt))===day);
    const minute=Math.max(minutes,draft.minute);
    const published=minutes>=draft.minute&&{id:uuid(),roleId:role,author:name(state.roles.find(r=>r.id===role)),
      text:draft.text,createdAt:when.getTime()};
    const saved=await saveRecoveredTask(signal,pending,data=>({desktopNotePlan:{...data.desktopNotePlan,minute,text:draft.text},
      ...(published&&{desktopNotes:[published,...(data.desktopNotes||[])].slice(0,30)})}));
    if(saved){
      if(route.page==='desktopBoard')render();
      const preview=view.querySelector('[data-desktop-note-preview]');
      if(published&&preview)preview.outerHTML=desktopNotePreview();
    }
    return saved;
  }
  if(scene!=='together-invite-generate')return false;
  const invitation=data=>data.couples?.[role]?.invitation;
  const matches=data=>active(data)&&new Date().getHours()>=17&&data.togetherRoleId===role&&
    data.couples?.[role]?.acceptedAt&&invitation(data)?.day===day&&invitation(data).generationAttempted===true&&
    (!invitation(data).generationAutomatic||data.roles.some(char=>char.id===role&&char.permissions?.[0]===true))&&
    invitation(data).generationAttemptId===attemptId;
  if(!matches(state))return false;
  const current=invitation(state);
  const draft=parseInvitation(result.text,current)??{generationError:'invitation_unavailable'};
  if(draft.generationError?!current.done&&!current.question&&current.generationError===draft.generationError:
    !current.generationError&&current.question===draft.question&&current.kind===draft.kind){
    await legacyStore.requireCurrent();
    return true;
  }
  const saved=await saveRecoveredTask(signal,data=>matches(data)&&!invitation(data).generationError&&!invitation(data).done&&!invitation(data).question,
    data=>({couples:{...data.couples,[role]:{...data.couples[role],invitation:{...invitation(data),...draft}}}}));
  if(saved&&route.page==='app'&&route.appName==='情侣空间'&&togetherSpace.togetherTab==='invites'&&state.togetherRoleId===role)render();
  return saved;
}
// Only a confirmed sibling delivery may advance the parallel requests' shared source.
let parallelDelivery;
async function recoverContact({path,context,body,type},signal){
  const {role,generation,digest,resultHash,autonomous,independent}=context;
  const sense=path==='/api/v1/b2/sense-contact';
  if(!generation||!digest||generation!==pageWrites.saveVersion?.generation||typeof autonomous!=='boolean'||
     !/^application\/json\b/i.test(type)||!resultHash||await taskTextHash(body)!==resultHash||signal?.aborted)return false;
  const result=JSON.parse(body),message=result.message;
  // Restore delivered text only. A reload must never start a new paid media request.
  const following=result.following??[];
  if(!Array.isArray(following)||following.length>=100||following.some(text=>typeof text!=='string'||!text.trim()||text.length>16000))return false;
  const independentIdle=independent===true&&!sense;
  const needsSense=sense||result.senseUsed===true;
  if(independentIdle&&typeof result.senseUsed!=='boolean')return false;
  if(!message||Object.keys(result).some(k=>!['message','following','media','sticker','heart'].includes(k)&&
     !(independentIdle&&k==='senseUsed')&&!(sense&&k==='handled'&&result.handled===true))||
     Object.keys(message).some(k=>!['id','role','author','kind','text','createdAt'].includes(k))||
     message.role!==role||message.author!=='char'||message.kind!=='proactive'||
     typeof message.id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(message.id)||
     typeof message.text!=='string'||!message.text.trim()||message.text.length>16000||
     !Number.isSafeInteger(message.createdAt)||message.createdAt<=0)return false;
  const allowed=data=>!linked.timedWorkApi.away&&!chatJobs.has(role)&&!barPending.has(role)&&!pending.has(role)&&
    (autonomous||data.settings?.toggle0===true)&&data.roles.some(r=>r.id===role&&r.permissions?.[0]===true&&(!needsSense||r.permissions?.[14]===true));
  if(!allowed(state))return false;
  const existing=state.messages.find(m=>m.id===message.id);
  if(existing){
    const delivered=data=>{
      const row=data.messages.find(m=>m.id===message.id);
      return allowed(data)&&row&&!row.revoked&&Object.keys(message).every(key=>row[key]===message[key])&&
        following.every((text,index)=>data.messages.some(m=>m.role===role&&m.author==='char'&&m.kind==='proactive'&&
          !m.revoked&&m.deliveryId===message.id&&m.text===text&&m.createdAt===message.createdAt+index+1));
    };
    return legacyStore.withConfirmedPage(saved=>{
      if(signal?.aborted||!delivered(state)||!delivered(saved))return false;
      collapseHeart?.(role,message.createdAt);
      void modelClient().billResult?.(message.id,'saved');
      return true;
    });
  }
  let sourceSequence;
  const verifySource=async stamp=>{
    if(generation!==stamp.generation)return false;
    if(digest===stamp.digest)sourceSequence=stamp.sequence;
    else if(independent!==true||parallelDelivery?.role!==role||parallelDelivery.sense===sense||
      parallelDelivery.autonomous!==autonomous||parallelDelivery.generation!==generation||
      parallelDelivery.source!==digest||parallelDelivery.saved!==stamp.digest||parallelDelivery.sequence!==stamp.sequence)return false;
    if(!autonomous&&!needsSense)return true;
    const current=await coreModelRequest('/wake-v2',{method:'POST',body:{role},signal});
    return (!autonomous||current.settings?.enabled===true&&current.grants?.enabled===true)&&
      (!needsSense||current.available?.sense===true);
  };
  const replies=[message,...following.map((text,index)=>({id:uuid(),role,author:'char',kind:'proactive',
    text,createdAt:message.createdAt+index+1}))];
  if(following.length)for(const reply of replies)reply.deliveryId=message.id;
  if(!await saveRecoveredTask(signal,data=>allowed(data)&&!data.messages.some(m=>m.id===message.id)&&
      (!following.length||data.settings?.replies2&&following.length<(data.settings.maxReplies??3)),
    data=>{
      if(stickerAllowed(data.settings,result.sticker))replies.at(-1).stickerIndex=result.sticker.index;
      return {messages:[...data.messages,...replies]};
    },undefined,verifySource,(head,ids)=>{
      parallelDelivery=undefined;
      if(independent===true&&Number.isSafeInteger(sourceSequence)&&head.generation===generation&&
         head.sequence===sourceSequence+1&&ids.length===replies.length&&replies.every(m=>ids.includes(m.id)))
        parallelDelivery={role,sense,autonomous,generation,source:digest,saved:head.digest,sequence:head.sequence};
    }))return false;
  void modelClient().billResult?.(message.id,'saved');
  collapseHeart?.(role,message.createdAt);
  showIncomingMessage(message);
  refreshRecoveredChat(role);
  return true;
}
async function recoverAccountTask(task,claim){
  try{
    const {path,status,context,type,body}=task;
    const session=window.snowAccount?.signal;
    const signal=claim&&session?AbortSignal.any([claim,session]):claim??session;
    if(status!==200||!context?.role||context.superseded||signal?.aborted)return false;
    if(path==='/api/v1/b2/account-wake'||path==='/api/v1/b2/sense-contact')return await recoverContact(task,signal);
    if(!context.attemptId)return false;
    const result=modelClient().readTaskResult(body,type);
    if(path==='/api/v1/b2/private-chat')return await recoverPrivateReply(context,result,signal);
    if(path==='/api/v1/b2/image/generate')return await recoverCharMedia('image',context,result,body,signal);
    if(path==='/api/v1/b2/voice/tts')return await recoverCharMedia('voice',context,result,body,signal);
    if(path==='/api/v1/b2/language/desktop-note-plan'||path==='/api/v1/b2/language/together-invite-generate')
      return await recoverTimedReply(path.split('/').at(-1),context,result,signal);
  }catch{/* Unconfirmed or stale output remains available in the task viewer. */}
  return false;
}

  return {taskTextHash,applyChatQuotes,mergeChatInsights,refreshRecoveredChat,recoverAccountTask};
}
