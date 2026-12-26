function createMusicShare({phoneDialogs,state,pageWrites,systemText,localizeUI,showTemporaryDialog,pending,view,esc,
    role,name,avatar,saveState,withdrawnLabel,hasForegroundTools,toolBindingApi,managedTasks,
    appToolGranted,appToolText,privateRoleFlag,musicQuoteHTML,musicShareCardHTML,
    replyToPrivateMessage,voiceAddressText,musicModes,player,musicAPI,musicCover,musicTracks,
    musicCommentReads,getNeteaseSong,musicIcon,musicAction,commitAppToolFields,
    applySharedMusic,performMusicAction,go,uuid},linked){
let musicShareEpoch=0;
const musicJudgmentKey=key=>'snow-phone:judged:'+key;
function hasMusicJudgment(key){try{return (sessionStorage.getItem(musicJudgmentKey(key))??sessionStorage.getItem('nellie:judged:'+key))==='1';}catch{return false;}}
function rememberMusicJudgment(key){try{sessionStorage.setItem(musicJudgmentKey(key),'1');}catch{}}
function sharedPlaybackContext(id){
  if(hasForegroundTools()&&!privateRoleFlag(state.roles.find(c=>c.id===id),'listening.read'))return;
  if(!id||player.musicInviteRole!==id||state.settings.behavior4!==true||toolBindingApi.appToolBinding?.roleRef!==id||
    !(appToolGranted.get('music.control')>Date.now())||!player.musicAudio||player.musicAudio.paused||player.musicAudio.ended)return;
  const queue=musicTracks(),count=queue.length;
  if(!queue[player.musicIndex])return;
  const title=i=>appToolText(String(queue[(i+count)%count]?.title||''),60);
  const shuffle=musicModes[player.musicMode].icon==='shuffle';
  return JSON.stringify({current:title(player.musicIndex),canSwitch:count>1,shuffle,...(count>1&&{
    previous:title(player.musicIndex-1),next:shuffle?undefined:title(player.musicIndex+1)})});
}
async function prepareMusicShare(id,valid,listening){
  const track=musicTracks()[player.musicIndex],audio=player.musicAudio,revision=player.musicRequest,reference=toolBindingApi.appToolBinding,epoch=musicShareEpoch;
  const songId=String(track?.originalId||track?.id||'');
  const key='music-comment:'+id+':'+songId;
  const current=()=>valid()&&state.settings.behavior4===true&&state.settings.behavior7===true&&
    (!hasForegroundTools()||privateRoleFlag(role(),'listening.read'))&&
    reference?.roleRef===id&&toolBindingApi.appToolBinding===reference&&appToolGranted.get('music.control')>Date.now()&&
    player.musicInviteRole===id&&player.musicAudio===audio&&Boolean(audio&&!audio.paused&&!audio.ended)&&
    musicShareEpoch===epoch&&player.musicRequest===revision&&musicTracks()[player.musicIndex]===track&&String(track?.originalId||track?.id||'')===songId;
  if(!/^\d{1,20}$/.test(songId)||!current()||hasMusicJudgment(key)||state.messages.some(row=>row.id===key))return;
  try{
    await listening?.permit('manage');
    if(!current())return;
    let hot=musicCommentReads.get(track);
    if(!hot){
      hot=track.originalId?musicAPI('comments?id='+encodeURIComponent(songId)):getNeteaseSong(track);
      musicCommentReads.set(track,hot);
    }
    let timer;
    const details=await Promise.race([hot,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1500);})])
      .finally(()=>clearTimeout(timer));
    if(details?.commentsError)musicCommentReads.delete(track);
    if(!current()||details?.commentsError||!Array.isArray(details?.comments))return;
    // Keep the original quote and artwork local. Only the bounded offer goes to the model.
    const originals=new Map();
    const comments=details.comments.filter(row=>typeof row?.text==='string'&&row.text.trim()).slice(0,4)
      .map((row,index)=>{
        const id=String(index+1);
        originals.set(id,{author:typeof row.author==='string'?row.author:'',text:row.text});
        return {id,text:appToolText(row.text,240)};
      }).filter(row=>row.text);
    if(comments.length)return {id,key,current,listening,originals,song:musicCardSong(track),
      offer:{songId,title:appToolText(String(track.title||''),120),comments}};
  }catch{musicCommentReads.delete(track);}
}
async function saveMusicShare(music,action,source){
  if(action.decision!=='share'||action.songId!==music.offer.songId||!music.current())return false;
  const guard=()=>{
    if(!music.current()||state.messages.some(row=>row.id===music.key))throw Error('music_share_cancelled');
  };
  try{
    guard();
    const selected=music.offer.comments.find(row=>row.id===action.commentId);
    if(!selected)return false;
    if(music.listening)guard.permit=()=>music.listening.permit('manage');
    const quote=music.originals?.get(selected.id)||selected;
    const song=music.song||musicCardSong(music.listening?.track);
    const message={id:music.key,role:music.id,author:'char',text:action.reflection,createdAt:Date.now(),
      musicQuote:{title:music.offer.title,author:quote.author||'',text:quote.text,...(song&&{song})}};
    const messages=state.messages.map(row=>{
      if(row!==source||row.role!==music.id||!row.agentActivity)return row;
      const actions=row.agentActivity.actions.map(a=>a.tool==='share_music_comment'&&a.outcome==='pending'?{...a,outcome:'saved'}:a);
      return {...row,agentActivity:{...row.agentActivity,actions}};
    });
    await commitAppToolFields({messages:[...messages,message]},guard);
    return true;
  }catch{return false;}
}
// Persist public catalog fields only. Account state, playable URLs and local files stay in the player.
function musicCardCover(url){
  if(typeof url!=='string'||url.length>2048||!/^https:\/\/(?:[\w-]+\.)*music\.126\.net\//i.test(url))return '';
  try{
    const image=new URL(url);
    image.search='';image.hash='';
    return image.href;
  }catch{return '';}
}
function musicCardSong(track){
  if(typeof track?.title!=='string'||!track.title.trim())return null;
  const id=String(track.originalId||track.id||'');
  return {title:track.title,artist:typeof track.artist==='string'?track.artist:'',
    originalId:/^\d{1,20}$/.test(id)?id:'',cover:musicCardCover(track.cover)};
}
function musicCardTrack(message){
  if(!message||message.revoked)return null;
  const song=musicCardSong(message.musicShare?.song||message.musicQuote?.song||message.listenInvite);
  if(!song?.originalId)return null;
  if(!song.cover)song.cover=musicCardCover(message.musicArtwork);
  return song;
}
function musicChatPreview(message){
  if(message?.revoked)return withdrawnLabel(message);
  const share=message?.musicShare;
  if(!share?.song||message.author!=='user')return message?.text;
  return ['♫ '+share.song.title,share.song.artist,share.note].filter(Boolean).join(' · ');
}
// The memory service checks the persisted text against the chat input, including on later turns.
function musicShareText({song,comment,note}){
  const lines=['Shared song: '+song.title,'Artist: '+song.artist];
  if(note)lines.push('User note: '+note);
  // Keep the archived comment intact even when it exceeds the private chat input budget.
  if(comment){
    const quote='Quoted listener comment by '+(comment.author||'an anonymous listener')+':\n'+comment.text;
    if(lines.join('\n').length+1+quote.length<=16000)lines.push(quote);
  }
  return lines.join('\n');
}
function showMusicReceipt(char,parent){
  // A comments sheet remains modal, so the receipt must live in its top layer.
  document.querySelector('[data-share-open]')?.remove();
  const receipt=document.createElement('button');
  receipt.type='button';
  receipt.className='music-share-receipt';
  receipt.dataset.shareOpen=char.id;
  receipt.innerHTML=avatar(char)+'<b data-keep-language>'+esc(voiceAddressText('已发送给','Sent to ')+name(char))+
    '</b><small>'+voiceAddressText('查看聊天','View chat')+musicIcon('right')+'</small>';
  const host=parent?.open?parent:view.querySelector('.snow-music');
  if(!host)return;
  host.append(receipt);
  const timer=setTimeout(()=>receipt.remove(),4000);
  receipt.addEventListener('click',()=>{
    clearTimeout(timer);receipt.remove();
    if(!state.roles.some(r=>r.id===char.id))return;
    parent?.close();
    player.musicMinimized=true;
    go('chat',char.id);
  },{once:true});
}
function finishMusicShare({message,reply,session}){
  const char=state.roles.find(r=>r.id===message.role);
  const dialog=document.querySelector('[data-music-share][open]');
  if(dialog?.dataset.shareId===message.id){
    dialog.close();
    if(char)showMusicReceipt(char,dialog.shareParent);
  }
  if(char&&reply&&!session?.aborted&&state.messages.findLast(m=>m.role===char.id)===message)void replyToPrivateMessage(message);
}
function shareContacts(){
  const latest=new Map();
  for(const message of state.messages)latest.set(message.role,Math.max(latest.get(message.role)||0,message.createdAt||1));
  const roles=[...state.roles].sort((a,b)=>(latest.get(b.id)||0)-(latest.get(a.id)||0));
  return {roles,latest};
}
function openMusicShare(track,comment,parent){
  const original=pageWrites.pendingMusicShare?.message;
  const song=original?original.musicShare.song:musicCardSong(track);
  if(original)comment=original.musicShare.comment;
  if(!song||document.querySelector('[data-music-share][open]'))return;
  const dialog=document.createElement('dialog'),t=voiceAddressText;
  const contact=id=>state.roles.find(r=>r.id===id);
  let recipient=original?.role??contact(player.musicInviteRole)?.id,note=original?.musicShare.note||'',busy=false;
  dialog.shareParent=parent;
  dialog.className='message-dialog music-panel music-comment-sheet';
  dialog.setAttribute('data-music-share','');
  dialog.setAttribute('aria-label',t('发送到聊天','Send to chat'));
  dialog.innerHTML='<div class="sheet-handle" aria-hidden="true"></div><div class="sheet-header music-comment-head">'+
    '<h2></h2><button type="button" class="sheet-close" aria-label="'+t('关闭','Close')+'">×</button></div>'+
    '<div class="music-comment-scroll"></div>';
  const body=dialog.querySelector('.music-comment-scroll');
  function person(r,change=false){
    return '<button class="share-contact" type="button" '+(change?'data-share-change':'data-share-recipient="'+esc(r.id)+'"')+'>'+
      avatar(r)+'<b data-keep-language>'+esc(name(r))+'</b>'+
      (r.id===player.musicInviteRole?'<small>'+t('一起听中','Listening together')+'</small>':'')+
      '<span class="share-choice">'+(change?t('更换','Change'):'')+musicIcon('right')+'</span></button>';
  }
  function draw(pick=false,error=''){
    const char=!pick&&contact(recipient);
    dialog.querySelector('h2').textContent=char?t('发送到聊天','Send to chat'):t('选择收件人','Choose a contact');
    if(char){
      const label=t('说点什么…（选填）','Add a note (optional)');
      body.innerHTML=person(char,true)+musicShareCardHTML(song,comment,-1)+
        '<textarea rows="2" maxlength="2000" aria-label="'+label+'" placeholder="'+label+'"></textarea>'+
        '<div role="status"></div><button type="button" data-share-send>'+musicIcon('send')+t('发送','Send')+'</button>';
      body.querySelector('textarea').value=note;
    }else{
      const {roles}=shareContacts();
      body.innerHTML='<div role="status"></div>'+(roles.map(r=>person(r)).join('')||'<p>'+t('还没有可用角色','No contacts available')+'</p>');
    }
    body.querySelector('[role=status]').textContent=error;
    body.scrollTop=0;
    if(dialog.open)body.querySelector('button')?.focus({preventScroll:true});
  }
  function showUnconfirmed(){
    dialog.dataset.shareId=pageWrites.pendingMusicShare.message.id;
    body.querySelector('textarea').readOnly=true;
    body.querySelector('[data-share-change]').disabled=true;
    body.querySelector('[data-share-send]').textContent=t('核对并重试','Check and retry');
    body.querySelector('[role=status]').textContent=t('上次分享结果未确认。将先查询回执，未送达时重试原分享。',
      'Last share unconfirmed. Check for a receipt and retry the original share if needed.');
  }
  draw();
  if(original&&contact(recipient))showUnconfirmed();
  showTemporaryDialog(dialog);
  linked.musicViewApi.musicApp.bindSheet(dialog);
  dialog.addEventListener('input',e=>{if(e.target.matches('textarea'))note=e.target.value;});
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();},true);
  body.addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if(!button||busy)return;
    if(button.hasAttribute('data-share-change')){draw(true);return;}
    if(button.hasAttribute('data-share-recipient')){
      recipient=button.dataset.shareRecipient;
      draw();return;
    }
    if(!button.hasAttribute('data-share-send'))return;
    const char=contact(recipient);
    if(!char){draw(true,t('联系人已不可用，请重新选择。','Choose another contact.'));return;}
    const status=body.querySelector('[role=status]');
    if(pending.has(recipient)){
      status.textContent=t('对方正在回复，请稍后再发。','A reply is in progress. Please try again shortly.');return;
    }
    const share={song,...(comment&&{comment}),note:note.trim()?note:''};
    const intent=pageWrites.pendingMusicShare||{position:state.messages.length,
      message:{id:uuid(),turnId:uuid(),role:char.id,author:'user',createdAt:Date.now(),
        text:musicShareText(share),musicShare:share}};
    if(intent.message.role!==char.id)return;
    if(!managedTasks)intent.session=globalThis.snowAccount?.signal;
    dialog.dataset.shareId=intent.message.id;
    busy=true;dialog.inert=true;button.disabled=true;
    if(!await saveState({musicShare:intent})){
      busy=false;dialog.inert=false;button.disabled=false;
      if(pageWrites.pendingMusicShare)showUnconfirmed();
      else draw(false,t('分享未保存，请重试。','Could not save the share. Please try again.'));
    }
  });
}
function openMusicPanel(kind){
  const track=musicTracks()[player.musicIndex];
  const comments=[];
  function commentRow(row){
    const author=String(row.author||''),text=String(row.text||'');
    const index=comments.push({author,text})-1;
    const send='<button type="button" data-share-comment="'+index+
      '" aria-label="'+esc(voiceAddressText('分享评论','Share comment')+(author?' · '+author:''))+'">'+musicIcon('send')+'</button>';
    return musicQuoteHTML(comments[index],-1,{send,likes:row.likes!=null?'♡ '+esc(row.likes):''});
  }
  const title={comments:'热门评论',invite:'邀请 Char 听歌',queue:'播放队列'}[kind];
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog music-panel music-comment-sheet'+(kind==='queue'?' music-track-sheet':'');
  dialog.setAttribute('aria-label',title);
  const options=state.roles.map(role=>'<button class="soft event-row" type="button" data-listen-role="'+esc(role.id)+'">'+avatar(role)+' '+esc(name(role))+'</button>').join('');
  const sharedRole=state.roles.find(char=>char.id===player.musicInviteRole);
  const shared=sharedRole&&state.sharedMusicPlaylists?.[sharedRole.id];
  const sharedLibrary=shared?'<details class="profile-row"><summary>'+esc(shared.title)+'</summary><button type="button" class="soft" data-shared-music-add>'+systemText('添加当前歌曲')+'</button><ul>'+shared.tracks.map((song,index)=>'<li><button type="button" class="link" data-shared-music-track="'+index+'">'+esc(song.title)+'</button></li>').join('')+'</ul></details>':'';
  const content=kind==='invite'?(options||'<p>通讯录暂无 Char。</p>'):kind==='comments'?
    state.messages.filter(m=>m.role===player.musicInviteRole&&m.author==='char'&&!m.revoked&&m.songComment&&m.songComment.songId===String(track?.originalId||track?.id)).slice(-10).map(m=>commentRow(m.songComment)).join('')+
    (track?.id||track?.originalId?'<div data-song-comments role="status">正在载入热门评论…</div>':track?.comments?.map(c=>commentRow({text:c})).join('')||'<p>暂无评论。</p>'):
    '<div class="music-playlist">'+(musicTracks().map((song,index)=>
      '<button type="button" class="music-cover-tile" data-library-track="'+index+'"'+(index===player.musicIndex?' aria-current="true"':'')+'>'+
      musicCover(song.cover)+'<span><b>'+esc(song.title)+'</b><br><small>'+esc(song.artist)+'</small></span></button>'
    ).join('')||'<p>播放队列为空。</p>')+'</div>'+sharedLibrary;
  const header='<div class="sheet-handle" aria-hidden="true"></div><div class="sheet-header music-comment-head"><h2>'+title+'</h2><form method="dialog"><button class="sheet-close" aria-label="关闭">×</button></form></div>';
  dialog.innerHTML=header+'<div class="music-comment-scroll">'+content+'</div>';
  dialog.addEventListener('close',()=>dialog.remove());
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('button');

    if(button?.hasAttribute('data-share-comment')){
      const comment=comments[Number(button.dataset.shareComment)];
      if(comment)openMusicShare(track,comment,dialog);
      return;
    }
    if(button?.hasAttribute('data-shared-music-add')&&sharedRole){
      void applySharedMusic(sharedRole.id,{action:'add'},new AbortController().signal).then(result=>{
        if(result.status==='ok'){dialog.close();openMusicPanel('queue');}
      }).catch(()=>{});
      return;
    }
    if(button?.dataset.sharedMusicTrack!==undefined&&shared?.tracks[Number(button.dataset.sharedMusicTrack)]){
      const selected=Number(button.dataset.sharedMusicTrack);
      player.sharedMusicQueue=shared.tracks.slice();
      player.neteaseQueue=[];
      close();
      void performMusicAction('track',selected);
      return;
    }
    if(button?.dataset.listenRole){
      const role=state.roles.find(r=>r.id===button.dataset.listenRole);
      if(!role||state.roles.some(char=>char.id===player.musicInviteRole))return;
      player.musicInviteRole=role.id;player.musicStatus=name(role)+' 已加入一起听';
      close();linked.musicViewApi.musicApp.draw();
    }else if(button?.dataset.libraryTrack!==undefined){
      close();musicAction({dataset:{music:'track',track:button.dataset.libraryTrack}});
    }
  });
  document.body.append(dialog);localizeUI(dialog);phoneDialogs.show(dialog);
  const close=linked.musicViewApi.musicApp.bindSheet(dialog);
  if(kind==='comments'&&(track?.id||track?.originalId)){
    const target=dialog.querySelector('[data-song-comments]');
    const request=track.originalId?musicAPI('comments?id='+encodeURIComponent(track.originalId)):getNeteaseSong(track);
    request.then(details=>{
      if(!target.isConnected)return;
      target.innerHTML=details.comments.map(commentRow).join('')||'<p>'+(details.commentsError?'评论读取失败。':'暂无热门评论。')+'</p>';
    }).catch(error=>{if(target.isConnected)target.textContent=error.message||'评论读取失败。';});
  }
}

  return {hasMusicJudgment,rememberMusicJudgment,sharedPlaybackContext,prepareMusicShare,
    saveMusicShare,musicCardCover,musicCardSong,musicCardTrack,musicChatPreview,musicShareText,
    finishMusicShare,shareContacts,openMusicShare,openMusicPanel,
    get musicShareEpoch(){return musicShareEpoch;},
    set musicShareEpoch(value){musicShareEpoch=value;}};
}
