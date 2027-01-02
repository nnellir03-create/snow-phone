function createChatSubmit({sendingChat,state,route,pending,save,accountMode,chatQuoteDrafts,liveQuoteSource,draftQuotes,
    dailyChange,chatStaged,retryChat,chatPlaybackApi,replyToPrivateMessage,chatRecordingDrafts,
    render,uuid}){
async function submitChat(f,data){
    if(f.id==='chatForm'){
      const id=route.roleId,session=globalThis.snowAccount?.signal;
      const staged=chatStaged.get(id)||[];
      const parts=[...staged.map(item=>item.text),data.get('message').trim()].filter(Boolean);
      const caption=parts.join('\n');
      const dictation=data.get('dictation').trim();
      const msg=[caption,dictation].filter(Boolean).join('\n');
      const recording=chatRecordingDrafts.get(f);
      if(pending.has(id)||sendingChat.has(id)||f.dataset.saving||f.dataset.reading)return;
      if(staged.reduce((sum,item)=>sum+(item.stickers?.length||0)+Number(!!item.attachment?.photo),0)>6)return;
      if(!msg){
        if(!recording)await retryChat(id);
        return;
      }
      if(chatPlaybackApi.chatPlayback?.id===id)chatPlaybackApi.chatPlayback.controller.abort();
      f.dataset.saving='true';
      const message={role:id,text:msg,author:'user',createdAt:Date.now(),turnId:uuid()};
      if(staged.some(item=>item.attachment)){
        message.attachments=staged.map(item=>item.attachment||null);
        if(message.attachments.some(item=>item?.photo))message.visual=true;
      }
      const drafts=staged.flatMap((item,part)=>item.drafts
        .filter(d=>d.ref.archived||liveQuoteSource(id,d.ref)).map(d=>({...d,part})));
      for(const draft of draftQuotes(id))drafts.push({...draft,part:Math.max(0,parts.length-1)});
      if(drafts.length){
        message.quotes=drafts.map(d=>d.ref);
        if(parts.length>1)message.quoteParts=drafts.map(d=>d.part);
        if(drafts.some(d=>d.ref.archived))message.quotePreviews=drafts.map(d=>d.preview??null);
      }
      if(parts.length>1){
        message.bubbleParts=dictation&&!recording?[...parts,dictation]:parts;
        message.bubbleIds=message.bubbleParts.map(()=>uuid());
      }
      if(staged.some(item=>item.stickers?.length))message.stickerParts=staged.map(item=>item.stickers||[]);
      if(recording)Object.assign(message,{kind:'voiceMessage',recording,voiceCaption:caption});
      state.messages.push(message);
      sendingChat.add(id);
      try{
        if(!await save()){
          state.messages=state.messages.filter(item=>item!==message);
          return;
        }
        const char=state.roles.find(r=>r.id===id);
        if(accountMode&&char&&!session?.aborted)dailyChange(char).sources.add(message);
        chatStaged.delete(id);
        chatQuoteDrafts.delete(id);
        chatRecordingDrafts.delete(f);
        if(route.page==='chat'&&route.roleId===id){
          if(session?.aborted)render();
          // The reply owns the pending gate from here. Its background audio can outlive the turn.
          else return replyToPrivateMessage(message);
        }
      }finally{sendingChat.delete(id);delete f.dataset.saving;}
      return;
    }
}

  return {submitChat};
}
