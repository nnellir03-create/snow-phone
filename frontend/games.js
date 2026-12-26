function createGames({state,systemLocale,route,view,name,messages,save,sampleLocalTime,accountMode,modelClient,
    sceneBinding,recordSceneUsage,chatReplyLanguages,chatPersona,render,go,navigateBack,uuid}){
const barPending=new Set();
const amber=accountMode&&globalThis.createSnowAmber?.({
  view,go,save,systemLocale,pending:barPending,render,gameReply:replyAtBar,back:navigateBack,
  roles:()=>state.roles.map(r=>({id:r.id,name:name(r),avatar:r.avatar})),
  user:()=>state.user?.nickname||state.user?.name||'我',conversation:messages,
  active:()=>route.page==='app'&&route.appName==='游戏大厅',chat:()=>route.page==='chat'?route.roleId:undefined,
  add:m=>state.messages.push(m),remove:m=>{state.messages=state.messages.filter(item=>item!==m);}
});
// The game owns its transcript. A separate binding permits read-only context.
async function replyAtBar(card){
  const {roleId:id,turnId,sessionId,text}=card;
  const char=state.roles.find(entry=>entry.id===id);
  if(!char||!sessionId||!turnId||barPending.has(id))return false;
  barPending.add(id);
  try{
    const time=state.settings.behavior2===true?sampleLocalTime(new Date()):undefined;
    const parameters=Object.fromEntries(['history','maxReplies']
      .filter(key=>typeof state.settings[key]==='number').map(key=>[key,state.settings[key]]));
    const attemptId=uuid();
    const result=await modelClient().privateChat({
      turnId,attemptId,context:{...parameters,time},sceneRef:await sceneBinding(id,'game'),
      personal:{amber:{role:id,turnSource:card.id,eventId:card.id,chatSession:sessionId}},
      input:{current:{id:turnId,text},history:[],persona:chatPersona(char),
        app:{responseLanguage:chatReplyLanguages.get(state.settings.language),
          texting:state.settings.replies1?'enabled':undefined,singleBubble:state.settings.replies2?undefined:'enabled',
          splitBubbles:state.settings.replies2?'enabled':undefined}}
    },undefined,undefined,id);
    recordSceneUsage(id,result);
    const received=result.turnId===turnId&&result.attemptId===attemptId&&!!result.reply?.bubbles?.length;
    // The server settles the bar event before returning the matching reply.
    if(received)globalThis.snowAccount?.confirmTurn?.(attemptId);
    void modelClient().billResult?.(result.requestId,received?'saved':'invalid');
    return received;
  }catch{return false;}
  finally{barPending.delete(id);}
}

  return {barPending,amber};
}
