function createChatPlayback({state,route,view,cachedPictures,chatTimeline,chatStagedBubbles,chatJobStatus,
    playMessageVoice,render},linked){
// Pending text is visible only in the active chat. The committed message is
// already a withdrawal notice, so a reload cannot bring the text back.
const chatPresentation=new WeakMap();
let chatPlayback;
function chatThreadContent(timeline){
  return timeline+chatJobStatus(route.roleId)+'<div class="chat-staged" aria-live="polite">'+chatStagedBubbles(route.roleId)+'</div>';
}
function refreshChatThread(thread){
  const gap=thread.scrollHeight-thread.scrollTop;
  thread.innerHTML=chatThreadContent(cachedPictures(chatTimeline(route.roleId)));
  thread.scrollTop=thread.scrollHeight-gap;
}
function displayChatMessage(m){
  return chatPresentation.has(m)?chatPresentation.get(m):m;
}
function withdrawalNotice({id,role,author,turnId,attemptId,createdAt,imageSourceId}){
  return {id,role,author,turnId,attemptId,createdAt,text:'',revoked:true,...typeof imageSourceId==='string'&&{imageSourceId}};
}
function animateChatArrival(reply){
  if(state.settings.interfaceMotion===false||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  // The terminal job replaces the composer and thread in the same tick.
  requestAnimationFrame(()=>{
    if(document.hidden||route.page!=='chat'||route.roleId!==reply.role)return;
    const index=state.messages.indexOf(reply);
    if(index<0)return;
    const bubble=view.querySelector('#thread [data-bubble="'+index+'"].char-bubble');
    bubble?.animate?.([
      {opacity:.15,transform:'translateY(7px) scale(.965)',transformOrigin:'bottom left'},
      {opacity:1,transform:'translateY(0) scale(1)',transformOrigin:'bottom left'}
    ],{duration:230,easing:'cubic-bezier(.18,.78,.22,1)'});
  });
}
async function presentChatReplies(job,replies,temporary,session){
  job.delivered=true;
  const id=job.message.role;
  if(!replies.length||route.page!=='chat'||route.roleId!==id||document.hidden||job.controller.signal.aborted)return false;
  if(replies.length===1&&!temporary.size){
    animateChatArrival(replies[0]);
    return true;
  }
  // Only presentation waits. The saved turn is available to the next request immediately.
  const controller=new AbortController(),{signal}=controller;
  const playback=chatPlayback={controller,id,job,replies};
  const active=()=>chatPlayback===playback&&route.page==='chat'&&route.roleId===id;
  document.addEventListener('visibilitychange',()=>{if(document.hidden)controller.abort();},{signal});
  const stop=()=>controller.abort();
  job.controller.signal.addEventListener('abort',stop,{signal});
  session?.addEventListener('abort',stop,{signal});
  try{
    await showChatSequence(replies,temporary,active,signal,animateChatArrival);
    return active()&&!signal.aborted;
  }finally{
    const play=active()&&!signal.aborted&&playback.autoplay;
    controller.abort();
    if(chatPlayback===playback)chatPlayback=undefined;
    if(play)playCompletedVoice(id,play);
  }
}
async function showChatSequence(replies,temporary,active,signal,arrive){
  if(!active())return;
  const refresh=()=>{
    if(!active())return;
    const thread=view.querySelector('#thread');
    if(!thread)return;
    const top=thread.scrollTop,follow=thread.scrollHeight-thread.clientHeight-top<64;
    thread.innerHTML=chatThreadContent(cachedPictures(chatTimeline(route.roleId)));
    thread.scrollTop=follow?thread.scrollHeight:top;
  };
  try{
    for(const reply of replies)chatPresentation.set(reply,null);
    for(const reply of replies){
      if(!active()||signal.aborted)break;
      const visible=temporary.get(reply);
      if(visible)chatPresentation.set(reply,visible);
      else chatPresentation.delete(reply);
      arrive?.(reply);
      if(!visible&&reply===replies.at(-1))break;
      refresh();
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
        const delay=visible?Math.min(4000,1500+Array.from(visible.text).length*65):
          Math.min(2600,1050+Array.from(reply.text).length*14);
        const timer=setTimeout(done,delay);
        signal.addEventListener('abort',done,{once:true});
      });
      chatPresentation.delete(reply);
    }
  }finally{
    for(const reply of replies)chatPresentation.delete(reply);
    refresh();
  }
}
// A pending reply can finish while the user is already composing the next message.
function renderChatReply(){
  const draft=view.querySelector('#chatForm textarea[name=message]');
  const focused=draft===document.activeElement;
  render();
  if(!draft?.value)return;
  view.querySelector('#chatForm textarea[name=message]').replaceWith(draft);
  if(focused)draft.focus({preventScroll:true});
}
function playCompletedVoice(id,message){
  if(state.settings.toggle1!==true||!message?.generatedVoice||linked.speechPlayer.currentSpeech||route.page!=='chat'||route.roleId!==id||document.visibilityState!=='visible')return;
  if(chatPlayback?.id===id&&chatPresentation.get(message)===null){
    chatPlayback.autoplay=message;
    return;
  }
  const index=state.messages.indexOf(message);
  const button=index>=0&&view.querySelector('[data-play-voice="'+index+'"]');
  if(button)void playMessageVoice(button,message,true);
}

function stopStalePlayback(){
  if(!chatPlayback)return;
  const {id,job,controller}=chatPlayback;
  if(route.page!=='chat'||route.roleId!==id||linked.chatJobs.has(id)&&linked.chatJobs.get(id)!==job)
    controller.abort();
}

  return {stopStalePlayback,chatPresentation,chatThreadContent,refreshChatThread,displayChatMessage,withdrawalNotice,
    presentChatReplies,renderChatReply,playCompletedVoice,
    get chatPlayback(){return chatPlayback;}};
}
