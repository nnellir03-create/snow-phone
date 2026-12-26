function createPrivateReply({legacyStore,state,route,pending,view,messages,eligibleChatContext,archiveModelOutput,save,
    saveState,localDay,sampleLocalTime,accountMode,amber,habitChatContext,
    readCharacterActivity,dailyChange,dailyZone,memoryPreview,hasForegroundTools,
    toolBindingApi,managedTasks,appToolGranted,readAppFeatureCapabilities,appToolRequest,
    restoreAppToolBinding,appToolHandlers,defaultReactions,chatJobs,chatResults,avatarAttempts,
    avatarChangeEnabled,modelClient,userAvatarForModel,textRequestFailure,chatReplyLanguages,
    changedChatApps,characterCatalog,privateTurnChoices,calendarWriteRequest,applyTurnChoices,
    prepareTurnHandlers,declinedToolNotice,turnStatus,rememberChatFailure,clearWithdrawnMedia,
    syncChatWithdrawals,chatPersona,chatPlaybackApi,withdrawalNotice,applyChatQuotes,
    presentChatReplies,renderChatReply,playCompletedVoice,completeCharAvatar,charMediaEnabled,
    completeCharMedia,clearMessageAudio,logAction,removeDeclinedSpending,activityReceipt,
    showIncomingMessage,reversePeekAllows,passivePhoneApps,authorizedPhonePreview,
    prepareCharacterWeather,voiceAddressText,privateListening,prepareListeningChoice,
    attachListeningChoice,rememberMusicJudgment,sharedPlaybackContext,prepareMusicShare,
    saveMusicShare,canOfferToys,attachToysInvitation,worldbookContext,sharedBookForRole,
    sharedReadingContext,trailGames,canInviteTrail,trailRequest,render,uuid,mayOfferAgentCall,
    showAgentVoiceCall}){
async function replyToPrivateMessage(message, replaced, retry=false){
  const {role:id,text}=message;
  const session=globalThis.snowAccount?.signal;
  if(pending.has(id)||session?.aborted)return;
  const controller=new AbortController();
  const siblings=replaced?.attemptId?state.messages.filter(item=>item.role===id&&item.attemptId===replaced.attemptId):
    replaced?[replaced]:[];
  if(message.revoked||siblings.some(m=>m.revoked))return;
  const originalReplies=siblings.map(item=>({item,text:item.text}));
  const job={controller,message,siblings,notices:[],attempted:new Set(),calendarRequested:hasForegroundTools()&&calendarWriteRequest(text)};
  chatJobs.set(id,job);pending.add(id);chatResults.delete(id);rememberChatFailure(id,null);
  if(!message.musicShare||route.page==='chat'&&route.roleId===id)render();
  const snapshot=text;
  const valid=()=>!controller.signal.aborted&&state.messages.includes(message)&&message.text===snapshot&&
    originalReplies.every(original=>state.messages.includes(original.item)&&original.item.text===original.text)&&
    state.roles.some(role=>role.id===id)&&chatJobs.get(id)===job&&!message.revoked;
  // Saving a reply belongs to the original message. Interactive tools still require the active conversation.
  const foreground=()=>valid()&&route.page==='chat'&&route.roleId===id;
  // A restored document receives a new session. Keep every phase of this turn
  // bound to the one that accepted it, including preparation and presentation.
  const stop=()=>controller.abort();
  session?.addEventListener('abort',stop,{once:true});
  try{
    if(retry||replaced){
      await legacyStore.withSaveLock(()=>syncChatWithdrawals(true));
      if(!valid())throw Error('request_cancelled');
    }
    const char=state.roles.find(entry=>entry.id===id);
    if(!char)throw Error('角色不存在。');
    const conversation=messages(id);
    const preceding=conversation.slice(0,conversation.indexOf(message)).filter(eligibleChatContext);
    const hidden=(state.callHistory||[]).filter(call=>call.role===id).flatMap(call=>call.turns)
      .filter(eligibleChatContext).filter(item=>!message.createdAt||item.createdAt<=message.createdAt);
    const prior=[...preceding,...hidden].sort((a,b)=>(a.createdAt||0)-(b.createdAt||0))
      .filter(item=>item.text&&(!item.kind||item.kind==='voiceMessage')&&String(item.text).length<=16000).slice(-100);
    // Only the server knows which complete history turns fit this request.
    const memories=state.settings.behavior0?[...preceding,...hidden].filter(item=>item.remembered&&item.text&&String(item.text).length<=500)
      .slice(-12).map(item=>String(item.text)):[];
    const allowReaction=state.settings.behavior8===true&&!conversation.slice(-5).some(item=>item.aiReaction);
    const projection=object=>Object.fromEntries(Object.entries(object).filter(([,value])=>typeof value==='string'&&value.length<=4000));
    const parameters=Object.fromEntries(['history','maxReplies']
      .filter(key=>typeof state.settings[key]==='number').map(key=>[key,state.settings[key]]));
    const turnId=message.turnId||uuid(), attemptId=uuid();
    if(!message.turnId){
      message.turnId=turnId;
      if(!await save()){delete message.turnId;throw Error('消息尚未落盘。');}
    }
    if(avatarChangeEnabled()&&!avatarAttempts.has(message))job.avatarController=new AbortController();
    const media=[state.settings.charAutoVoice===true&&'voice',state.settings.charAutoImage===true&&'image'].filter(Boolean);
    const {thought,perspective,wish}=char.chatInsights||{};
    // A forwarded comment is quoted material. Never give it interactive tools or rebind the listening partner.
    const [capabilities]=await Promise.all([readAppFeatureCapabilities(),!message.musicShare&&restoreAppToolBinding(id)]);
    const forumRead=capabilities.forumPilot?.role===id?capabilities.forumPilot.action:undefined;
    const musicListOnly=capabilities.localActions!==true||capabilities.musicListRole===id;
    const phoneApp=capabilities.phonePilot?.role===id?capabilities.phonePilot.app:undefined;
    const restricted=Boolean(message.musicShare)||musicListOnly||forumRead||capabilities.phonePilot||capabilities.noteRole||capabilities.serverCalendar===true||capabilities.localWrite;
    if(!valid())throw Error('request_cancelled');
    const canReadTogether=!restricted&&capabilities.readingForum&&state.settings.behavior4===true&&
      (!legacyStore.currentReading||!/保密|秘密|祕密|私密|隐私|隱私|禁止|取消|不(?:要|许|准|想)|[别別](?![忘人])|do not|don['’]t|never|private|secret|confidential|off the record/iu.test(text))&&
      toolBindingApi.appToolBinding?.roleRef===id&&appToolGranted.get('book.annotate')>Date.now();
    let reading;
    if(canReadTogether){
      try{reading=legacyStore.currentReading?await legacyStore.currentReading(id):sharedBookForRole(id);}catch{}
      if(!valid())throw Error('request_cancelled');
    }
    const worldbookLayout=[];
    const worldbook=worldbookContext('chat',id,[...prior.map(item=>String(item.text)),text],16000,worldbookLayout);
    const input={current:{id:turnId,text},history:prior.map((item,index)=>({id:'prior-'+index,role:item.author==='user'?'user':'assistant',
        text:String(item.text)})),persona:chatPersona(char),worldbook:worldbook||undefined,worldbookLayout:worldbookLayout.length?worldbookLayout:undefined,
        worldbookLimited:worldbookLayout.limited||undefined,
        userAvatar:await userAvatarForModel(),memories,app:projection({responseLanguage:chatReplyLanguages.get(state.settings.language),
          reactions:allowReaction?defaultReactions.join(' '):undefined,media:media.join(',')||undefined,thought,perspective,wish,
          avatarChange:job.avatarController&&!job.avatarController.signal.aborted?'enabled':undefined,
          texting:state.settings.replies1?'enabled':undefined,singleBubble:state.settings.replies2?undefined:'enabled',
          splitBubbles:capabilities.chatContext&&state.settings.replies2?'enabled':undefined,habitStatus:capabilities.chatContext&&!hasForegroundTools()?habitChatContext():undefined,
          readingPosition:reading?sharedReadingContext(id,reading):undefined,
          memeSearch:!restricted&&state.settings.replies0?'enabled':undefined,phonePreview:restricted?undefined:authorizedPhonePreview(id)})};
    const onEvent=(event,value)=>{
        if(event==='start')job.requestId=value.requestId;
        if(event==='delta'&&foreground()){
          const status=view.querySelector('[data-chat-pending] [data-chat-progress]');
          if(status){
            job.receivedChars=(job.receivedChars||0)+value.text.length;
            status.textContent='正在接收回复 · '+job.receivedChars;
          }
        }
    };
    const weather=await prepareCharacterWeather(id,controller.signal);
    if(!restricted&&hasForegroundTools()&&toolBindingApi.appToolBinding?.roleRef===id&&appToolGranted.get('music.control')>Date.now())
      job.listening=privateListening(char,message,foreground,controller.signal);
    const music=restricted||job.listening&&!job.listening.choices.includes('manage')?undefined:await prepareMusicShare(id,foreground,job.listening);
    job.musicOffer=music;

    if(!valid())throw Error('request_cancelled');
    const life=globalThis.SnowPhoneModelClient?.isolatedCharacterLife;
    const lifeData=life?await life.read(id,{view:'chat',signal:controller.signal}):undefined;
    if(lifeData&&!valid())throw Error('request_cancelled');
    const now=new Date();
    const activeChar=lifeData?life.projectRole(char,lifeData):char;
    if(lifeData){
      for(const key of ['thought','perspective','wish','habitStatus'])delete input.app[key];
      const {thought,perspective,wish}=activeChar.chatInsights||{};
      Object.assign(input.app,projection({thought,perspective,wish,
        habitStatus:capabilities.chatContext&&!hasForegroundTools()?habitChatContext(lifeData.collections['habit-checkin']
          .find(entry=>entry.id===localDay(now))?.payload??{}):undefined}));
    }
    const activity=capabilities.chatContext?readCharacterActivity(activeChar,now):undefined;
    if(activity&&activity.length<=512)input.app.characterActivity=activity;
    // Only send the browser sample when time awareness is enabled.
    const time=state.settings.behavior2===true?sampleLocalTime(now):undefined;
    const body={turnId,attemptId,input,context:{history:parameters.history,maxReplies:parameters.maxReplies,weather,time}};
    if(memoryPreview.live&&message.id&&message.kind!=='amber'){
      // Server-side role bindings expire independently of an open chat page.
      if(!message.musicShare&&id===route.roleId)memoryPreview.select(id,true);
      try{body.memory={...await memoryPreview.binding(id,Boolean(message.musicShare)),message:message.id};}
      catch(error){if(error.message==='memory_forbidden')throw error;}
      if(!valid())throw Error('request_cancelled');
    }
    const playback=restricted||job.listening&&!job.listening.choices.includes('manage')?undefined:sharedPlaybackContext(id);
    if(playback)input.app.sharedPlayback=playback;
    if(music?.current())input.app.musicComments=JSON.stringify(music.offer);
    const reference=toolBindingApi.appToolBinding;
    const handlers=message.kind!=='amber'&&!message.musicShare&&state.settings.behavior4===true&&reference?.roleRef===id?appToolHandlers(id,reference,foreground,turnId,forumRead,reading,valid):undefined;
    // These paths can capture a local writer before the normal chat action observer runs.
    removeDeclinedSpending(handlers,text,input.history);
    if(!capabilities.noteRole&&!hasForegroundTools())handlers?.delete('read_notes');
    if(!restricted&&hasForegroundTools()&&!reading){
      handlers?.delete('read_shared_reading_position');
      handlers?.delete('leave_reading_bubble');
    }
    if(capabilities.localWrite&&handlers){
      const {tool,role,action}=capabilities.localWrite;
      const write=handlers.get(tool);
      handlers.clear();
      if(write&&role===id)handlers.set(tool,(args,signal,event)=>{
        if(Boolean(capabilities.localWrite.generation)!==Boolean(event?.generation))throw Error('tool_permission_denied');
        if(!event?.writeDigest||(action==='bubble'?Object.keys(args).some(key=>key!=='text'):action==='gift'?Object.keys(args).some(key=>!['cents','note'].includes(key)):args.action!==action))
          throw Error('tool_permission_denied');
        return write(args,signal,event);
      });
    }else if(capabilities.serverCalendar===true&&handlers){
      const calendar=handlers.has('get_calendar_events');
      handlers.clear();
      if(calendar&&id==='synthetic-f3-calendar')handlers.set('get_calendar_events',()=>{throw Error('tool_permission_denied');});
    }else if(capabilities.noteRole&&handlers){
      const read=handlers.get('read_notes');
      handlers.clear();
      if(read&&capabilities.noteRole===id&&capabilities.readingForum===true)handlers.set('read_notes',read);
    }else if(capabilities.phonePilot&&handlers){
      const inspect=handlers.get('inspect_phone_app');
      handlers.clear();
      if(inspect&&phoneApp&&capabilities.localActions===true&&reversePeekAllows(passivePhoneApps[phoneApp])){
        handlers.set('inspect_phone_app',async(args,signal,event)=>{
          const allowed=()=>reversePeekAllows(passivePhoneApps[phoneApp]);
          if(args?.app!==phoneApp||!allowed())throw Error('tool_permission_denied');
          const result=await inspect(args,signal,event);
          if(!allowed())throw Error('tool_permission_denied');
          return result.status==='ok'?{...result,app:phoneApp}:result;
        });
      }
    }else if(forumRead&&handlers){
      const read=handlers.get('use_x_forum');
      handlers.clear();
      if(read&&capabilities.readingForum===true)handlers.set('use_x_forum',read);
    }else if(musicListOnly&&handlers){
      const list=handlers.get('manage_shared_music');
      handlers.clear();
      if(list)handlers.set('manage_shared_music',(args,signal,event)=>{
        if(args?.action!=='list'||Object.keys(args).length!==1)throw Error('tool_permission_denied');
        return list(args,signal,event);
      });
    }
    job.noteRequested=hasForegroundTools()&&/备忘|備忘|笔记|筆記|便签|memo|note/i.test(text)&&
      /写|寫|新建|创建|存|记下|记到|留|放进|write|create|save|jot|leave|make/i.test(text)&&
      !/不要|别(?:再|写|记|存|留|帮|把|给|替|往)|不(?:用|许|准|想|写|记|存|必)|禁止|请勿|无需|只看|查看|看看|写了|写过|写的|写完|记过|已经|追加|续写|取消|do not|don't|append|read.only|wrote|already/i.test(text);
    job.noteAvailable=handlers?.has('create_signed_note');
    const client=modelClient();
    if(hasForegroundTools()&&!restricted&&state.settings.behavior4===true){
      job.track=true;
      prepareTurnHandlers(handlers,job,client.accountTools);
      const choices=privateTurnChoices(char,message,handlers);
      if(media.length&&!handlers?.size)choices.nativeMedia=true;
      if(handlers?.has('invite_star_trail'))choices.game=true;
      if(client.ownerBudget&&!replaced&&canOfferToys(char,message))choices.toysRole=char.id;
      const catalog=characterCatalog(handlers,id);
      if(catalog)choices.catalog=catalog;
      if(job.listening&&handlers?.has('search_shared_music'))choices.music=job.listening.choices;
      if(Object.keys(choices).length)body.personal=choices;
    }
    if(client.accountTools&&!restricted&&message.kind!=='amber'){
      const daily=handlers?.has('generate_character_diary')||handlers?.has('generate_character_schedule');
      body.personal={...body.personal,mcp:true,appSnapshot:true,inlineGeneration:true,...(daily&&{dailyZone:dailyZone()}),...(!replaced&&mayOfferAgentCall(id)&&{voiceCall:true})};
    }
    if(amber&&(!replaced||message.kind==='amber')&&message.id&&!message.musicShare&&(!message.kind||['amber','voiceMessage'].includes(message.kind))){
      body.personal={...body.personal,amber:{role:id,turnSource:message.id,
        ...(message.kind==='amber'?{eventId:message.amberCard.id}:{})}};
    }
    // A failed optional capability lookup must not fall back to unchecked browser history.
    const privateSource=legacyStore.chatActions&&message.id&&!message.musicShare&&message.kind!=='amber'&&
      !legacyStore.isHistoryOnly?.(id,message.id);
    if(privateSource&&(capabilities.localActions===undefined||capabilities.chatActions===true&&!restricted)){
      if(client.memoryEnabled&&!body.memory)throw Error('chat_source_unavailable');
      body.chatSource={role:id,id:message.id};
    }else if(message.quotes?.length)throw Error('chat_source_unavailable');
    const observed=!restricted&&handlers?.size?await changedChatApps(reference,handlers,input.app.readingPosition,controller.signal):undefined;
    if(!valid()||observed&&reference!==toolBindingApi.appToolBinding)throw Error('request_cancelled');
    if(observed?.changes.length)body.changedApps=observed.changes;
    const result=handlers?.size?await client.privateChatWithTools(body,reference,controller.signal,handlers,onEvent):
      await client.privateChat(body,controller.signal,onEvent,id);
    job.pendingBill=result.requestId;
    if(music){
      if(result.musicJudgmentCalls===1&&result.reply?.musicShare&&music.current())rememberMusicJudgment(music.key);
    }
    if(!valid())throw Error('request_cancelled');
    const chatActions=result.reply?.chatActions;
    if(result.turnId!==turnId||result.attemptId!==attemptId||!Array.isArray(result.reply?.bubbles)||
       !result.reply.bubbles.length&&!chatActions?.withdraw?.length||chatActions&&(!body.chatSource||!chatActions.receipt))
      throw Error('invalid_provider_output');
    const withdrawing=(chatActions?.withdraw||[]).map(ref=>{
      const target=state.messages.find(m=>m.role===id&&m.id===ref.id&&m.author==='char'&&!m.revoked);
      if(!target||legacyStore.isHistoryOnly?.(id,target.id)||siblings.includes(target))throw Error('tool_state_conflict');
      return target;
    });
    if(body.personal&&!body.personal.amber?.eventId){
      try{await applyTurnChoices(char,message,body.personal,result.reply,handlers,job,foreground);}
      catch{job.notices.push(voiceAddressText('本轮有操作未保存。','An action was not saved.'));}
      if(!valid())throw Error('request_cancelled');
    }
    if(!chatActions)await archiveModelOutput('private-chat','text',result.reply,result.requestId,char.id);
    else{
      const archived={...result.reply,bubbles:result.reply.bubbles.filter((_,i)=>!chatActions.retract.includes(i))};
      delete archived.chatActions;
      if(archived.bubbles.length)await archiveModelOutput('private-chat','text',archived,result.requestId,char.id);
    }
    if(!valid())throw Error('request_cancelled');
    const lastVisible=result.reply.bubbles.length&&!chatActions?.retract.includes(result.reply.bubbles.length-1);
    const strategy=lastVisible&&(job.trailStrategy||result.reply.gameInvite?.strategy);
    if(body.personal?.game&&strategy&&!job.invite&&!result.reply.musicAction&&!result.reply.toysInvite&&canInviteTrail(message)&&reference===toolBindingApi.appToolBinding){
      try{
        const offered=await trailRequest({action:'offer',turnId,strategy},reference,controller.signal);
        if(offered?.status==='invited'&&offered.strategy===strategy&&reference===toolBindingApi.appToolBinding&&canInviteTrail(message))
          job.gameInvite={id:offered.id};
      }catch{job.notices.push(voiceAddressText('未新建游戏邀请，请核对游戏大厅。','No new invitation. Check Games.'));}
      if(!valid())throw Error('request_cancelled');
    }
    if(result.reply.musicAction&&job.listening&&!job.musicClaimed){
      const songAction=({invite:'listen_invite',share:'song_share',comment:'song_comment',like:'song_like'})[result.reply.musicAction.kind];
      try{const prepared=await prepareListeningChoice(char,job,result.reply.musicAction);
        logAction(job,songAction,prepared===false?'declined':songAction==='song_like'?'done':'saved');}
      catch{logAction(job,songAction,'unknown');job.notices.push(voiceAddressText('音乐操作未确认，请核对播放状态和权限。','Music action unconfirmed. Check playback and permissions.'));}
      if(!valid())throw Error('request_cancelled');
    }
    if(!lastVisible&&job.musicStaged){
      delete job.musicStaged;
      delete job.invite;delete job.sharedSong;delete job.comment;delete job.musicQuoteChoice;
      for(const entry of job.actions||[])if(entry.outcome==='pending')entry.outcome='cancelled';
    }
    if(job.musicStaged){
      try{
        await job.listening.permit(job.musicStaged);
      }catch{
        delete job.invite;delete job.musicArtwork;delete job.comment;delete job.sharedSong;delete job.musicQuoteChoice;
        const action=job.actions?.find(item=>item.tool===job.musicClaimed&&item.outcome==='pending');
        if(action)action.outcome='cancelled';
        job.notices.push(voiceAddressText('共听状态已改变，本次音乐卡片未发送。','Listening changed. The music card was not sent.'));
      }
      if(!valid())throw Error('request_cancelled');
    }
    const previous=state.messages.slice(), oldReaction=message.aiReaction;
    const oldInsights=char.chatInsights;
    if(result.reply.insights&&Object.keys(result.reply.insights).length){
      char.chatInsights={...oldInsights,...result.reply.insights};
    }
    const targets=result.reply.bubbles.length?siblings:[];
    const index=targets.length?state.messages.indexOf(targets[0]):state.messages.length;
    if(targets.length)state.messages=state.messages.filter(item=>!targets.includes(item));
    const replies=result.reply.bubbles.map((bubble,index)=>({...targets[index],role:id,text:bubble,author:'char',
      createdAt:targets[index]?.createdAt??Date.now()+index,turnId,attemptId}));
    for(const reply of replies){
      if(reply.charMedia?.kind==='image')delete reply.photo;
      delete reply.quotes;
      delete reply.quotePreviews;
      delete reply.agentActivity;
      delete reply.charMedia;
      delete reply.generatedVoice;
      if(reply.savedVoice)reply.savedVoice=null;
      delete reply.voiceCall;
    }
    applyChatQuotes(replies,chatActions);
    if(replies.length&&body.personal?.voiceCall&&result.reply.voiceCall===true)replies[0].voiceCall=true;
    if(amber){
      for(const bubble of replies)delete bubble.amberCard;
      const card=result.reply.amberCard;
      if(card?.roleId===id&&card.type==='invite')replies.at(-1).amberCard=card;
      if(card?.roleId===id&&message.kind==='amber'&&message.amberCard.id===card.id)message.amberCard=card;
    }
    attachListeningChoice(replies,lastVisible?job:{});

    for(const reply of replies)delete reply.gameInvite;
    if(lastVisible&&job.gameInvite&&reference===toolBindingApi.appToolBinding&&canInviteTrail(message))replies.at(-1).gameInvite=job.gameInvite;
    attachToysInvitation(replies,char,message,body.personal?.toysRole===id&&result.reply.toysInvite===true&&!job.invite);
    if(replies.some(r=>r.gameInvite?.id))logAction(job,'invite_star_trail','saved');
    else if(job.trailStrategy)logAction(job,'invite_star_trail','unknown');
    if(replies.some(r=>r.toysInvite===true))logAction(job,'toys_invite','saved');
    if(body.personal?.mcp){
      if(replies.some(r=>r.amberCard?.type==='invite'))logAction(job,'invite_amber','saved');
      if(result.reply.voiceCall===true)logAction(job,'start_voice_call','selected');
      if(result.reply.avatarAction)logAction(job,'change_character_avatar','done');
      if(allowReaction&&state.settings.behavior8===true&&defaultReactions.includes(result.reply.reaction))logAction(job,'react_to_message','saved');
    }
    if(replies.length&&(job.track||hasForegroundTools()&&media.length||body.personal?.mcp&&job.actions?.length))replies[0].agentActivity=activityReceipt(job,result);
    const action=result.reply.media, mediaMessage=replies[action?.bubbleIndex];
    if(mediaMessage&&media.includes(action.kind)&&charMediaEnabled(action.kind)){
      mediaMessage.charMedia={kind:action.kind,description:action.description,id:uuid(),status:'pending',selectedAt:Date.now()};
    }
    const temporary=new Map();
    for(const i of chatActions?.retract||[]){
      const visible=replies[i];
      replies[i]=withdrawalNotice(visible);
      temporary.set(replies[i],visible);
    }
    const delivery=chatActions&&{role:id,source:message.id,attemptId,receipt:chatActions.receipt,
      withdraw:chatActions.withdraw,replaces:targets.map(({id})=>({id}))};
    if(withdrawing.length)state.messages=state.messages.map(m=>withdrawing.includes(m)?withdrawalNotice(m):m);
    state.messages.splice(index,0,...replies);
    if(allowReaction&&state.settings.behavior8===true&&defaultReactions.includes(result.reply.reaction))message.aiReaction=result.reply.reaction;
    if(!await (delivery?saveState({delivery}):save())){
      state.messages=previous;
      if(oldInsights===undefined)delete char.chatInsights;else char.chatInsights=oldInsights;
      if(oldReaction===undefined)delete message.aiReaction;else message.aiReaction=oldReaction;
      void client.billResult?.(result.requestId,'save_failed');
      job.pendingBill=undefined;
      throw Error('回复未落盘，请重试。');
    }
    window.snowAccount?.confirmTurn?.(attemptId);
    if(accountMode)for(const reply of replies)dailyChange(char).sources.add(reply);
    if(observed&&reference===toolBindingApi.appToolBinding)observed.commit();
    void client.billResult?.(result.requestId,'saved');
    job.pendingBill=undefined;
    if(!targets.length&&!controller.signal.aborted&&!result.reply.voiceCall)showIncomingMessage(replies.findLast(r=>!r.revoked));
    for(const target of targets)clearMessageAudio(target);
    for(const target of withdrawing)clearWithdrawnMedia(target);
    const presentation=presentChatReplies(job,replies,temporary,session);
    if(session?.aborted)return;
    if(body.personal?.voiceCall&&result.reply.voiceCall===true&&mayOfferAgentCall(id)&&route.page==='chat'&&route.roleId===id&&!controller.signal.aborted)
      showAgentVoiceCall(id,attemptId);
    const {reply:completedReply,avatarSession,...detail}=result;
    if(job.gameInvite){
      try{
        const confirmed=await trailRequest({action:'read'},reference,controller.signal);
        if(confirmed?.id!==job.gameInvite.id)throw Error('tool_state_conflict');
        trailGames.set(id,confirmed);
      }catch{job.notices.push(voiceAddressText('游戏邀请保存未确认，请在大厅核对。','Invitation unconfirmed. Check Games.'));}
    }
    let mediaError;
    if(mediaMessage?.charMedia){
      // Keep the original session and cancel handle, but let a new turn interrupt playback.
      if(chatPlaybackApi.chatPlayback?.job===job){
        pending.delete(id);
        renderChatReply();
      }
      const presented=await presentation;
      if(session?.aborted||chatJobs.get(id)!==job)return;
      if(presented&&!controller.signal.aborted&&!document.hidden&&route.page==='chat'&&id===route.roleId){
        pending.add(id);
        job.media=mediaMessage.charMedia.kind;
        renderChatReply();
        mediaError=await completeCharMedia(mediaMessage,char,controller.signal);
      }
    }
    if(session?.aborted)return;
    if(result.reply.avatarAction&&job.avatarController&&avatarSession)await completeCharAvatar(result.reply.avatarAction,char,job,avatarSession);
    const quoteChoice=job.musicClaimed?job.musicQuoteChoice:!result.reply.musicAction&&result.reply.musicShare;
    const musicSaved=music&&quoteChoice&&lastVisible?await saveMusicShare(music,quoteChoice,job.musicQuoteChoice&&replies[0]):false;
    if(job.musicQuoteChoice&&musicSaved)rememberMusicJudgment(music.key);
    if(job.musicQuoteChoice&&!musicSaved)job.notices.push(voiceAddressText('乐评分享未保存。','The shared comment was not saved.'));
    if(!mediaError&&mediaMessage?.generatedVoice&&!controller.signal.aborted)job.autoplay=mediaMessage;
    chatResults.set(id,{notice:turnStatus(job),requestId:result.requestId,message,replaced,detail:completedReply?{...detail,...(music&&{musicShareSaved:Number(musicSaved)})}:undefined,mediaError});
  }catch(error){
    if(managedTasks&&session?.aborted)return;
    if(job.pendingBill)void globalThis.SnowPhoneModelClient?.billResult?.(job.pendingBill,'discarded');
    if(job.delivered){
      chatResults.set(id,{message,requestId:job.requestId,notice:voiceAddressText(
        '回复已保存，部分附加操作未完成。','Reply saved. Some additional actions did not finish.')});
      return;
    }
    const unsavedActivity=job.track&&job.actions?.length?activityReceipt(job,error.detail):undefined;
    const handled=error?.message==='tool_failed'&&!controller.signal.aborted&&(job.declinedAction||job.unconfirmedTheme);
    if(handled)job.notices.push(job.unconfirmedTheme?
      voiceAddressText('背景保存未确认，请刷新后核对。','Background not confirmed. Reload to check.') :
      declinedToolNotice(job.declinedAction));
    const interrupted=error.billing==='unknown'||['provider_stream_incomplete','model_connection_failed','tool_timed_out',
      'tool_result_invalid','tool_cancelled','tool_connection_expired'].includes(error.message)||
      job.requestId&&['AbortError','TimeoutError','TypeError'].includes(error.name);
    const warning=interrupted?voiceAddressText(' 未自动重发，重试可能再次计费。',' No automatic retry. You may be charged again if you retry.'):'';
    chatResults.set(id,{notice:turnStatus(job),requestId:job.requestId||error.requestId,message,replaced,detail:error.detail,unsavedActivity,
      error:handled?'':controller.signal.aborted||error.message==='request_cancelled'?'已取消回复。':
        voiceAddressText('回复失败 · ','Reply failed · ')+textRequestFailure(error)+warning});
    rememberChatFailure(id,chatResults.get(id));
  }finally{
    session?.removeEventListener('abort',stop);
    if(job.detachedBinding&&!session?.aborted)void appToolRequest('/bindings/release','POST',job.detachedBinding).catch(()=>{});
    if(chatJobs.get(id)===job){
      chatJobs.delete(id);pending.delete(id);
    }
    if(amber&&!session?.aborted)void amber.completed(message);
    if(route.page==='chat'&&id===route.roleId){renderChatReply();playCompletedVoice(id,job.autoplay);}
    else if(route.page==='messages')render();
  }
}

  return {replyToPrivateMessage};
}
