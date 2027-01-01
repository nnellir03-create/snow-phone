function createPressEvents({messageForBubble,speechPlayer,view,stageChatText,openChatBubble,messageMenu,showForumDelete,
    momentDeleteDialog,momentActionsApi,showMomentCommentActions}){
const heldVoiceButtons=new WeakSet();
// A horizontal reveal belongs to the thread, not the bubble's long-press menu.
let timeDrag,suppressClick;
view.addEventListener('pointerdown',event=>{
  suppressClick=undefined;
  const thread=event.target.closest('#thread');
  if(!thread||!event.isPrimary||event.button!==0||event.clientX<18||event.clientX>innerWidth-18||
     event.target.closest('button,input,textarea,a,audio,video,summary,select,.chat-quote,[contenteditable]'))return;
  timeDrag={thread,id:event.pointerId,x:event.clientX,y:event.clientY};
});
view.addEventListener('pointermove',event=>{
  if(timeDrag?.id!==event.pointerId)return;
  const {thread,x,y}=timeDrag,dx=x-event.clientX,dy=Math.abs(y-event.clientY);
  if(!timeDrag.active){
    if(dx< -10||dy>10&&dy>=dx){timeDrag=undefined;return;}
    if(dx<12||dx<=dy*1.25)return;
    timeDrag.active=true;
    clearBubblePress();
    thread.setPointerCapture(event.pointerId);
    thread.classList.add('show-chat-times');
  }
  thread.style.setProperty('--time-reveal',Math.max(0,Math.min(1,dx/56)));
});
function endTimeDrag(event){
  if(!timeDrag||event.pointerId!==undefined&&event.pointerId!==timeDrag.id)return;
  const {thread,active}=timeDrag;
  // Moving implicit touch capture from a child to the thread releases that child first.
  if(event.type==='lostpointercapture'&&event.target!==thread)return;
  timeDrag=undefined;
  if(!active)return;
  thread.classList.remove('show-chat-times');
  thread.style.removeProperty('--time-reveal');
  if(event.type==='pointerup')suppressClick=thread;
}
for(const event of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(event,endTimeDrag);
window.addEventListener('blur',endTimeDrag);
view.addEventListener('click',event=>{
  if(event.detail&&suppressClick?.contains(event.target)){
    suppressClick=undefined;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
},true);
function openRecordedVoiceMenu(bubble){
  const play=bubble.querySelector('[data-play-voice]');
  if(!play||heldVoiceButtons.has(play)||!bubble.isConnected)return;
  heldVoiceButtons.add(play);
  const source=messageForBubble(bubble);
  if(source)messageMenu(source,Number(bubble.dataset.part));
}
view.addEventListener('contextmenu',e=>{
  const recording=e.target.closest('.recorded-voice[data-bubble]');
  if(recording){e.preventDefault();clearBubblePress();openRecordedVoiceMenu(recording);return;}
  const comment=e.target.closest('.comment-target[data-reply]');
  if(comment){e.preventDefault();clearBubblePress();showMomentCommentActions(comment);return;}
  const forumPost=e.target.closest('[data-forum-post]');
  if(forumPost){e.preventDefault();clearBubblePress();showForumDelete(forumPost.dataset.forumPost);return;}
  const post=e.target.closest('[data-moment-id]');
  if(post&&!e.target.closest('button,input,form')){e.preventDefault();clearBubblePress();momentDeleteDialog(post.dataset.momentId);}
});
view.addEventListener('pointerdown',e=>{
  const comment=e.target.closest('.comment-target[data-reply]');
  if(comment&&e.isPrimary&&e.button===0){
    momentActionsApi.heldMomentComment=undefined;
    speechPlayer.press={startX:e.clientX,startY:e.clientY,timer:setTimeout(()=>{
      clearBubblePress();
      if(comment.isConnected)showMomentCommentActions(comment);
    },550)};
    return;
  }
  const forumPost=e.target.closest('[data-forum-post]');
  if(forumPost&&e.button===0){
    speechPlayer.press={startX:e.clientX,startY:e.clientY,timer:setTimeout(()=>{
      clearBubblePress();
      if(forumPost.isConnected)showForumDelete(forumPost.dataset.forumPost);
    },550)};
    return;
  }
  const post=e.target.closest('[data-moment-id]');
  if(post&&!e.target.closest('button,input,form')&&e.isPrimary&&e.button===0){
    speechPlayer.press={startX:e.clientX,startY:e.clientY,timer:setTimeout(()=>{
      clearBubblePress();
      if(post.isConnected)momentDeleteDialog(post.dataset.momentId);
    },550)};
    return;
  }
  if(e.target.closest('.chat-quote'))return;
  const bubble=e.target.closest('[data-bubble],[data-staged]');
  if(bubble?.classList.contains('recorded-voice')&&e.isPrimary&&e.button===0){
    const play=bubble.querySelector('[data-play-voice]');
    if(play)heldVoiceButtons.delete(play);
    speechPlayer.press={startX:e.clientX,startY:e.clientY,timer:setTimeout(()=>{
      clearBubblePress();
      openRecordedVoiceMenu(bubble);
    },550)};
    return;
  }
  if(!bubble||e.target.closest('button')||e.button!==0)return;
  const startX=e.clientX,startY=e.clientY;
  speechPlayer.press={startX,startY,timer:setTimeout(()=>{
    const text=bubble.querySelector('.bubble-text:not(.chat-quote)');
    const selection=window.getSelection();
    if(!text?.textContent||!selection)return;
    const range=document.createRange();range.selectNodeContents(text);
    selection.removeAllRanges();selection.addRange(range);
    speechPlayer.suppressBubbleUntil=Date.now()+800;
  },450)};
});
function clearBubblePress(){if(speechPlayer.press){clearTimeout(speechPlayer.press.timer);speechPlayer.press=null;}}
document.addEventListener('pointerup',clearBubblePress);
document.addEventListener('pointercancel',clearBubblePress);
view.addEventListener('pointermove',e=>{
  if(speechPlayer.press&&Math.hypot(e.clientX-speechPlayer.press.startX,e.clientY-speechPlayer.press.startY)>10)clearBubblePress();
});
view.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.matches('#chatForm textarea[name=message]')&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault();stageChatText(e.target);return;
  }
  if(e.key==='Delete'&&e.target.matches('.forum-post-text')){
    e.preventDefault();showForumDelete(e.target.closest('[data-forum-post]').dataset.forumPost);return;
  }
  if(e.target.matches('[data-quote-id], [data-archived-id][tabindex]')&&['Enter',' '].includes(e.key)){
    e.preventDefault();e.target.click();return;
  }
  if(e.target.matches('[data-bubble],[data-staged]')&&['Enter',' '].includes(e.key)){
    e.preventDefault();openChatBubble(e.target);
  }
});
view.addEventListener('beforeinput',e=>{
  if(e.cancelable&&!e.isComposing&&['insertLineBreak','insertParagraph'].includes(e.inputType)&&
     e.target.matches('#chatForm textarea[name=message]')){
    e.preventDefault();stageChatText(e.target);
  }
});

  return {heldVoiceButtons};
}
