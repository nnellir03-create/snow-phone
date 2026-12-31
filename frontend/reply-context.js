// Snapshot preceding messages before the turn id is saved. Later inputs are sampled
// separately to preserve the original order of avatar, weather and character-life reads.
function createReplyContext({legacyStore,state,messages,eligibleChatContext,worldbookContext,chatPersona,
    chatReplyLanguages,savedReactions,hasForegroundTools,habitChatContext,
    sharedReadingContext,authorizedPhonePreview,readCharacterActivity,sampleLocalTime,localDay}){
  const projection=object=>Object.fromEntries(Object.entries(object).filter(([,value])=>typeof value==='string'&&value.length<=4000));
  function history(id,message){
    const conversation=messages(id);
    const preceding=conversation.slice(0,conversation.indexOf(message)).filter(eligibleChatContext);
    const hidden=(state.callHistory||[]).filter(call=>call.role===id).flatMap(call=>call.turns)
      .filter(eligibleChatContext).filter(item=>!message.createdAt||item.createdAt<=message.createdAt);
    const prior=[...preceding,...hidden].sort((a,b)=>(a.createdAt||0)-(b.createdAt||0))
      .filter(item=>item.text&&(!item.kind||item.kind==='voiceMessage')&&String(item.text).length<=16000).slice(-100);
    // Only the server knows which complete history turns fit this request.
    const earlier=state.settings.behavior0?legacyStore?.earlierMemories?.(id)??[]:[];
    const memories=state.settings.behavior0?[...earlier,...preceding,...hidden].filter(item=>item.remembered&&item.text&&String(item.text).length<=500)
      .slice(-12).map(item=>String(item.text)):[];
    const allowReaction=state.settings.behavior8===true&&!conversation.slice(-5).some(item=>item.aiReaction);
    const parameters=Object.fromEntries(['history','maxReplies']
      .filter(key=>typeof state.settings[key]==='number').map(key=>[key,state.settings[key]]));
    return {prior,memories,allowReaction,parameters};
  }
  function boundaries(item){
    if(item?.author!=='user'||!Array.isArray(item.bubbleParts))return;
    const parts=item.bubbleParts;
    if(item.kind==='voiceMessage'&&item.voiceCaption&&item.text.startsWith(item.voiceCaption+'\n'))
      return {bubbleParts:[...parts,item.text.slice(item.voiceCaption.length+1)]};
    return {bubbleParts:parts};
  }
  function compose({id,char,turnId,text,prior,message}){
    const worldbookLayout=[];
    const worldbook=worldbookContext('chat',id,[...prior.map(item=>String(item.text)),text],16000,worldbookLayout);
    return {current:{id:turnId,text,...boundaries(message)},history:prior.map((item,index)=>({id:'prior-'+index,role:item.author==='user'?'user':'assistant',
        text:String(item.text),...boundaries(item)})),persona:chatPersona(char),worldbook:worldbook||undefined,worldbookLayout:worldbookLayout.length?worldbookLayout:undefined,
        worldbookLimited:worldbookLayout.limited||undefined};
  }
  function stickerCatalog(restricted){
    const names=state.settings.stickerNames;
    if(restricted||state.settings.behavior4!==true||!Array.isArray(names))return;
    const stickers=[];
    for(let i=names.length-1;i>=0&&stickers.length<64;i--){
      const name=names[i];
      if(state.settings.stickers?.[i]&&typeof name==='string'&&name.trim()&&name.length<=32)stickers.push([i,name.trim()]);
    }
    while(stickers.length){
      const catalog=JSON.stringify(stickers);
      if(catalog.length<=4000)return catalog;
      stickers.pop();
    }
  }
  function preferences({id,job,allowReaction,media,thought,perspective,wish,capabilities,reading,restricted}){
    return projection({responseLanguage:chatReplyLanguages.get(state.settings.language),
          reactions:allowReaction?savedReactions().join(' '):undefined,media:media.join(',')||undefined,thought,perspective,wish,
          avatarChange:job.avatarController&&!job.avatarController.signal.aborted?'enabled':undefined,
          texting:state.settings.replies1?'enabled':undefined,singleBubble:state.settings.replies2?undefined:'enabled',
          splitBubbles:capabilities.chatContext&&state.settings.replies2?'enabled':undefined,habitStatus:capabilities.chatContext&&!hasForegroundTools()?habitChatContext():undefined,
          readingPosition:reading?sharedReadingContext(id,reading):undefined,
          memeSearch:!restricted&&state.settings.replies0?'enabled':undefined,phonePreview:restricted?undefined:authorizedPhonePreview(id)});
  }
  function sampleLife({char,input,capabilities,life,lifeData}){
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
    return state.settings.behavior2===true?sampleLocalTime(now):undefined;
  }
  function delivery(){
    const s=state.settings;
    const media=[s.charAutoVoice===true&&'voice',s.charAutoImage===true&&'image'].filter(Boolean);
    return {media,texting:!!s.replies1,limit:s.replies2?Math.min(100,Math.max(1,Number(s.maxReplies)||3)):1};
  }
  return {history,compose,preferences,stickerCatalog,sampleLife,delivery};
}
