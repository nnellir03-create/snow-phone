// Stage the actual reply rows once. Keep the original references for rollback and
// expose them to playback only after the existing save path confirms this attempt.
function createReplyDraft({desktopNotesApi,state,amber,toolBindingApi,applyChatQuotes,mergeChatInsights,attachListeningChoice,
    canInviteTrail,attachToysInvitation,logAction,savedReactions,hasForegroundTools,
    activityReceipt,charMediaEnabled,uuid,withdrawalNotice,save,saveState,accountMode,
    dailyChange,showIncomingMessage,clearMessageAudio,clearWithdrawnMedia}){
  return function stageReply({id,char,job,result,body,lastVisible,reference,media,allowReaction,withdrawing}){
    const {message,siblings,controller}=job;
    const {turnId,attemptId,reply:{chatActions}}=result;
    const oldReaction=message.aiReaction;
    const oldInsights=char.chatInsights;
    const merged=mergeChatInsights(oldInsights,result.reply.insights);
    if(merged!==oldInsights)char.chatInsights=merged;
    const targets=result.reply.bubbles.length?siblings:[];
    const previous=targets.length?state.messages.slice():[];
    const index=targets.length?state.messages.indexOf(targets[0]):state.messages.length;
    if(targets.length)state.messages=state.messages.filter(item=>!targets.includes(item));
    const replyTime=targets[0]?.createdAt??Date.now();
    const replies=result.reply.bubbles.map((bubble,index)=>({...targets[index],role:id,text:bubble,author:'char',
      createdAt:replyTime,turnId,attemptId}));
    for(const reply of replies){
      if(reply.charMedia?.kind==='image')delete reply.photo;
      delete reply.deliveryId;
      delete reply.stickerIndex;
      delete reply.quotes;
      delete reply.quotePreviews;
      delete reply.agentActivity;
      delete reply.charMedia;
      delete reply.generatedVoice;
      if(reply.savedVoice)reply.savedVoice=null;
      delete reply.voiceCall;
    }
    applyChatQuotes(replies,chatActions,result.reply.sticker);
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
      if(allowReaction&&state.settings.behavior8===true&&savedReactions().includes(result.reply.reaction))logAction(job,'react_to_message','saved');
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
    const withdrawals=new Map();
    if(withdrawing.length)state.messages=state.messages.map(m=>{
      if(!withdrawing.includes(m))return m;
      const notice=withdrawalNotice(m);
      withdrawals.set(notice,m);
      return notice;
    });
    state.messages.splice(index,0,...replies);
    if(allowReaction&&state.settings.behavior8===true&&savedReactions().includes(result.reply.reaction))message.aiReaction=result.reply.reaction;
    const undoNote=lastVisible&&body.board&&desktopNotesApi.post(id,turnId,result.reply.desktopNote);
    const stagedInsights=char.chatInsights,stagedReaction=message.aiReaction;
    function rollback(){
      if(undoNote)undoNote();
      // A different conversation may have received a reply or withdrawal during this save.
      const rows=state.messages.filter(row=>!replies.includes(row)).map(row=>withdrawals.get(row)||row);
      for(const original of targets){
        if(rows.some(row=>row.id===original.id&&row.role===id))continue;
        const prior=previous.slice(0,previous.indexOf(original)).findLast(row=>rows.includes(row));
        rows.splice(prior?rows.indexOf(prior)+1:0,0,original);
      }
      state.messages=rows;
      if(char.chatInsights===stagedInsights){
        if(oldInsights===undefined)delete char.chatInsights;else char.chatInsights=oldInsights;
      }
      if(message.aiReaction===stagedReaction){
        if(oldReaction===undefined)delete message.aiReaction;else message.aiReaction=oldReaction;
      }
    }
    function confirm(observed){
      window.snowAccount?.confirmTurn?.(attemptId);
      if(accountMode)for(const reply of replies)dailyChange(char).sources.add(reply);
      if(observed&&reference===toolBindingApi.appToolBinding)observed.commit();
    }
    function notify(){
      if(!targets.length&&!controller.signal.aborted&&!result.reply.voiceCall)showIncomingMessage(replies.findLast(r=>!r.revoked));
      for(const target of targets)clearMessageAudio(target);
      for(const target of withdrawing)clearWithdrawnMedia(target);
    }
    // Ordinary page conflicts retain the existing bubble-only retry policy.
    // A verified board arrival can also preserve this turn's local data changes.
    const localReply=Object.keys(result.reply).every(key=>['bubbles','desktopNote','reaction','insights'].includes(key));
    const canRetry=localReply&&!job.actions?.length&&!result.reply.reaction&&stagedInsights===oldInsights;
    const privateReply=accountMode&&job.session&&job.sourceVersion&&message.id&&!targets.length&&!withdrawing.length&&
      !delivery&&!job.attempted?.size&&!job.actions?.some(row=>row.tool!=='react_to_message')&&replies.length?
      {char,message,replies,turnId,attemptId,board:!!undoNote,sourceVersion:job.sourceVersion,
        signal:controller.signal,session:job.session,canRetry,localReply,oldInsights,oldReaction,stagedInsights,stagedReaction}:undefined;
    return {replies,mediaMessage,temporary,rollback,confirm,notify,
      save:onSaveError=>delivery||privateReply||accountMode&&undoNote?saveState({delivery,privateReply,undoNote,onSaveError}):save(undefined,onSaveError)};
  };
}
