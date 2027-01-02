function createBubbles({state,systemLocale,systemText,esc,pic,name,walletMoney,amber,withdrawnLabel,messageQuotes,
    chatDeliveryStatus,displayChatMessage,activeVoiceReceipts,uiIcon,voiceAddressText,sttMicIcon,deliveryOrder,
    giftLid,deliveryChatCard,player,musicTracks,musicIcon,musicCardCover,musicCardTrack,
    shopData,shopChatCard,toysInviteCard,trailCard,chatGiftMedia,formatCallDuration}){
// During a save, redraws must keep the last confirmed state, including an unsaved removal.
const savingFavorites=new WeakMap();
function favoriteKey(message,part){
  return message.attachments?.[part]?.photo&&message.bubbleIds?.[part]||message.id;
}
function messageSavedByUser(message,part){
  const id=favoriteKey(message,part),pending=savingFavorites.get(message);
  if(pending&&pending.id===id)return pending.saved;
  const record=id&&state.couples?.[message.role]?.keepsakes?.[id];
  return record?.by==='user'||record?.by==='both';
}
function savedHeart(fresh=false){
  return '<span class="message-saved-heart'+(fresh?' just-saved':'')+'" role="img" aria-label="'+esc(systemText('已收藏'))+'">♥</span>';
}
const expandedMusicQuotes=new WeakSet();
let musicQuoteSerial=0;
function measureMusicQuote(copy){
  const toggle=copy.parentElement.querySelector('[data-music-card-fold]');
  if(!toggle||!copy.clientWidth)return;
  const clipped=copy.classList.contains('is-open')?
    copy.scrollHeight>parseFloat(getComputedStyle(copy).lineHeight)*3+1:copy.scrollHeight>copy.clientHeight+1;
  toggle.hidden=!clipped;
}
const musicQuoteSizes=typeof ResizeObserver==='function'&&new ResizeObserver(entries=>{
  for(const {target} of entries){
    if(target.isConnected)measureMusicQuote(target);
    else musicQuoteSizes.unobserve(target);
  }
});
function musicQuoteHTML(comment,index,tools){
  const id='music-card-copy-'+(++musicQuoteSerial);
  const expanded=index>=0&&expandedMusicQuotes.has(state.messages[index]);
  requestAnimationFrame(()=>{
    const copy=document.getElementById(id);
    if(!copy)return;
    if(musicQuoteSizes)musicQuoteSizes.observe(copy);
    else measureMusicQuote(copy);
  });
  const author=typeof comment.author==='string'?comment.author.trim():'';
  const copy='<span data-keep-language class="music-card-copy'+(expanded?' is-open':'')+'" id="'+id+'">'+esc(comment.text)+'</span>';
  const fold='<button type="button" data-music-card-fold="'+index+'" aria-controls="'+id+'" aria-expanded="'+expanded+'" hidden>'+
    (expanded?voiceAddressText('收起','Less'):voiceAddressText('展开','More'))+musicIcon('right')+'</button>';
  if(tools)return '<div class="netease-comment" data-keep-language>'+(author?'<b>'+esc(author)+'</b>':'')+copy+
    '<div class="comment-tools"><small>'+tools.likes+'</small>'+fold+tools.send+'</div></div>';
  return '<div class="music-card-quote"><div>'+copy+'<div class="music-card-credit">'+
    (author?'<span class="music-card-by" data-keep-language>@'+esc(author)+'</span>':'')+fold+'</div></div></div>';
}
document.addEventListener('click',event=>{
  const toggle=event.target.closest('[data-music-card-fold]');
  if(!toggle)return;
  const copy=document.getElementById(toggle.getAttribute('aria-controls'));
  if(!copy)return;
  const message=state.messages[Number(toggle.dataset.musicCardFold)];
  const before=copy.getBoundingClientRect().height;
  const expanded=copy.classList.toggle('is-open');
  if(message){
    if(expanded)expandedMusicQuotes.add(message);
    else expandedMusicQuotes.delete(message);
  }
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.firstChild.data=expanded?voiceAddressText('收起','Less'):voiceAddressText('展开','More');
  if(copy.animate&&state.settings.interfaceMotion!==false&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    copy.getAnimations().forEach(animation=>animation.cancel());
    copy.animate([{height:before+'px'},{height:copy.getBoundingClientRect().height+'px'}],{duration:210,easing:'cubic-bezier(.24,.75,.25,1)'});
  }
},true);
document.addEventListener('error',event=>{
  if(event.target.matches?.('.music-share-card img'))event.target.remove();
},true);
function musicInvitePresentation(invitation,song){
  const joined=invitation.role===player.musicInviteRole&&musicTracks()[player.musicIndex]?.originalId===song.originalId&&
    Boolean(player.musicAudio&&!player.musicAudio.paused&&!player.musicAudio.ended);
  const char=state.roles.find(role=>role.id===invitation.role);
  return {joined,label:joined&&char?voiceAddressText('正在和'+name(char)+'一起听','Listening with '+name(char)):voiceAddressText('邀请你一起听','Listen together'),
    action:joined?voiceAddressText('同听中','Joined'):voiceAddressText('加入','Join')};
}
function musicShareCardHTML(song,comment,index,invitation=null){
  const cover=musicCardCover(song?.cover);
  const image=cover?'src="'+esc(cover)+'" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"':'';
  const playable=index>=0&&/^\d{1,20}$/.test(song?.originalId);
  let tag='',action='',status='';
  if(invitation){
    const display=musicInvitePresentation(invitation,song);
    const {joined,label}=display;
    tag='<div class="music-card-tag" data-keep-language>'+musicIcon('phones')+esc(label)+'</div>';
    if(playable)action='<button type="button" class="music-card-join" data-listen-card="'+index+'"'+(joined?' disabled data-joined':'')+'>'+
      display.action+'</button>';
  }else if(playable){
    const listen=state.messages[index]?.author==='char'?' data-listen-card="'+index+'"':'';
    action='<button type="button" class="music-card-play"'+listen+' data-music-card-play="'+index+'" aria-label="'+systemText('播放')+'" aria-pressed="false">'+musicIcon('play')+'</button>';
    status='<span data-music-card-status="'+index+'" role="status" hidden></span>';
  }
  return '<div class="music-share-card">'+(image?'<img class="music-card-bg" '+image+'>':'')+tag+
    (comment?.text?musicQuoteHTML(comment,index):'')+
    '<div class="music-card-track"><span class="music-card-art" aria-hidden="true">'+musicIcon('note')+(image?'<img '+image+'>':'')+'</span>'+
    '<div class="music-card-names" data-keep-language><b>'+esc(song?.title)+'</b>'+(song?.artist?'<small>'+esc(song.artist)+'</small>':'')+'</div>'+
    action+'</div>'+status+'</div>';
}
function chatMusicCard(m,index){
  if(m.revoked)return '';
  if(m.musicShare?.song){
    return musicShareCardHTML(musicCardTrack(m)||m.musicShare.song,m.musicShare.comment,index);
  }
  if(m.author!=='char')return '';
  // Older comment shares also carry listenInvite as their only song reference.
  if(m.musicQuote){
    const song=musicCardTrack(m)||m.musicQuote.song||{title:m.musicQuote.title};
    return musicShareCardHTML(song,m.musicQuote,index);
  }
  if(m.listenInvite){
    const song=musicCardTrack(m)||{title:m.listenInvite.title,artist:m.listenInvite.artist};
    return musicShareCardHTML({...song,cover:song.cover||m.musicArtwork},null,index,m);
  }
  return '';
}
const voiceWave=[5,8,11,6,9,12,7,10,5,9,12,8,10,6].map(height=>'<i style="height:'+height+'px"></i>').join('');
function renderBubble(m,index=state.messages.indexOf(m)){
  if(typeof displayChatMessage==='function')m=displayChatMessage(m);
  if(!m)return '';
  if(m.revoked)return '<div class="archived-notice" data-keep-language>'+esc(withdrawnLabel(m))+'</div>';
  if(m.author==='char'&&m.charMedia?.kind==='voice'&&m.charMedia.status==='pending'){
    // An interrupted page may leave a pending receipt without a recoverable recording.
    // Preserve access to that transcript without exposing it during a live synthesis.
    if(activeVoiceReceipts.has(m.charMedia))return '';
    return '<details class="bubble char-bubble"><summary>'+voiceAddressText('查看文字','Transcript')+
      '</summary><span class="bubble-text" data-keep-language>'+esc(m.text)+'</span></details>';
  }
  const isChar=m.author==='char'||m.author==='assistant',quotes=messageQuotes(m);
  const controls=' data-bubble="'+index+'" data-message-id="'+esc(m.id||'')+'" tabindex="0" aria-label="'+esc(systemText('消息操作'))+'"';
  if(m.author==='system')return '<div class="chat-status-item"'+controls+'><span data-keep-language>'+esc(m.text||'')+'</span></div>';
  const reaction=(emoji,label)=>emoji?'<span class="reaction-badge" role="img" aria-label="'+esc(label+' '+emoji)+'">'+esc(emoji)+'</span>':'';
  const en=systemLocale()==='en';
  const reactions=reaction(m.reaction,en?'You reacted':'你的表情回应')+reaction(m.aiReaction,en?'Char reacted':'Char 的表情回应');
  const reactionBadges=reactions?'<span class="bubble-reactions" data-keep-language>'+reactions+'</span>':'';
  const badges=(messageSavedByUser(m)?savedHeart():'')+reactionBadges;
  const textParts=Array.isArray(m.bubbleParts)&&m.bubbleParts.length?m.bubbleParts:[m.text];
  const stickersAt=part=>{
    const items=isChar?[m.stickerIndex]:m.stickerParts?.[part];
    if(!Array.isArray(items))return '';
    return items.filter(i=>Number.isSafeInteger(i)&&state.settings.stickers?.[i]).map(i=>
      '<img class="chat-sticker '+(isChar?'from-role':'from-user')+'" alt="'+esc(state.settings.stickerNames?.[i]||systemText('表情包'))+
      '" src="'+pic(state.settings.stickers[i])+'">').join('');
  };
  const partControls=i=>controls+' data-part="'+i+'"';
  const textFavoritePart=m.attachments?textParts.findLastIndex((_,i)=>!m.attachments[i]?.photo):-1;
  const userParts=(parts,delivery=false)=>parts.map((text,i)=>{
    const photo=m.attachments?.[i]?.photo,last=delivery&&i===parts.length-1;
    const content=photo?'<img class="photo" alt="'+voiceAddressText('聊天图片','Chat image')+'" src="'+pic(photo)+'">':
      '<span class="bubble-text" data-keep-language>'+esc(text)+'</span>';
    const heart=m.attachments&&(photo?messageSavedByUser(m,i):i===textFavoritePart&&messageSavedByUser(m))?savedHeart():'';
    const bubble='<div class="bubble mine'+(photo?' chat-photo':'')+'"'+partControls(i)+'>'+messageQuotes(m,i)+content+heart+(last?(m.attachments?reactionBadges:badges):'')+'</div>';
    return (last?'<div class="chat-status-item">'+bubble+chatDeliveryStatus(true)+'</div>':bubble)+stickersAt(i);
  }).join('');
  const src=m.photo&&pic(m.photo);
  const photo=src?'<img loading="lazy" class="photo'+(m.kind==='sticker'?' chat-sticker':'')+'" alt="'+voiceAddressText('聊天图片','Chat image')+'" src="'+src+'">':'';
  if(m.kind==='voiceCall'&&Number.isFinite(m.durationSeconds)){
    const outcome=m.callStatus==='declined'?voiceAddressText('已拒接','Declined'):
      m.callStatus==='missed'?voiceAddressText('未接','Missed'):formatCallDuration(m.durationSeconds);
    return '<div class="bubble '+(isChar?'char-bubble':'mine')+'"'+controls+'>'+esc(systemText('语音通话'))+' · '+outcome+'</div>';
  }
  if(m.kind==='voiceMessage'&&m.recording){
    const duration=Number.isFinite(m.recording.seconds)?Math.max(1,Math.ceil(m.recording.seconds)):1;
    const clip='<div class="bubble mine recorded-voice"'+controls+'>'+(m.voiceCaption?'':quotes)+'<button type="button" data-play-voice="'+index+
      '" aria-label="播放录音" aria-pressed="false">'+sttMicIcon()+'<span class="recorded-voice-wave" aria-hidden="true"></span>'+
      '<span>'+duration+'″</span></button>'+badges+'</div>';
    const caption=m.voiceCaption?userParts(Array.isArray(m.bubbleParts)?textParts:[m.voiceCaption]):'';
    return caption+'<div class="chat-status-item">'+clip+chatDeliveryStatus(true)+'</div>';
  }
  if(m.kind==='shopGift'&&m.gift?.title){
    return '<div class="mine gift-box"'+controls+'>'+giftLid+'<div class="chat-item">'+chatGiftMedia(m.gift,m.photo)+
      '<strong data-keep-language>'+esc(m.gift.title)+'</strong></div>'+badges+'</div>';
  }
  if(m.kind==='virtualLocation'&&typeof m.locationName==='string'){
    return '<div class="bubble mine virtual-location-card"'+controls+'><span class="virtual-location-icon">'+uiIcon('extraPin')+
      '</span><div><strong data-keep-language>'+esc(m.locationName)+'</strong><small>'+
      systemText('位置')+'</small>'+photo+'</div>'+badges+'</div>';
  }
  if(m.kind==='transfer'&&Number.isSafeInteger(m.transferCents)&&m.transferCents>0){
    return '<div class="bubble '+(isChar?'char-bubble':'mine')+' chat-transfer-message"'+controls+'><strong>'+walletMoney(m.transferCents)+'</strong>'+
      (m.transferNote?'<span class="transfer-note" data-keep-language>'+esc(m.transferNote)+'</span>':'')+
      photo+'<small>'+systemText('转账')+'</small>'+badges+'</div>';
  }
  if(m.forumPostId)return '<div class="bubble '+(isChar?'char-bubble':'mine')+'"'+controls+'><button type="button" class="forum-chat-share" data-forum-shared="'+esc(m.forumPostId)+'"><strong>X Forum</strong><span data-keep-language>'+esc(m.text)+'</span></button>'+
    photo+badges+'</div>';

  if(m.deliveryOrderId&&deliveryOrder(m.deliveryOrderId))return deliveryChatCard(deliveryOrder(m.deliveryOrderId));
  if(m.shopOrderId){
    const order=shopData().orders.find(entry=>entry.id===m.shopOrderId);
    if(order)return shopChatCard(order);
  }
  const barCard=amber&&amber.cardHTML(m);
  if(barCard&&m.kind==='amber')return barCard;
  const musicCard=barCard||chatMusicCard(m,index);
  const bundle=caption=>'<div class="music-card-bundle'+(isChar?'':' from-me')+'"'+controls+'>'+musicCard+caption+badges+
    (isChar?'':chatDeliveryStatus(true))+'</div>';
  if(musicCard&&!isChar){
    const note=m.musicShare.note;
    return bundle(photo+(note?'<div class="bubble mine"><span class="bubble-text" data-keep-language>'+esc(note)+'</span></div>':''));
  }
  if(musicCard&&!m.text&&!photo)return bundle('');
  const imageBubble=photo?'<div class="bubble chat-photo '+(isChar?'char-bubble':'mine')+'" data-bubble="'+index+
    '" data-message-id="'+esc(m.id||'')+'" tabindex="0" role="button" aria-haspopup="dialog" aria-label="'+(en?'Preview image':'预览图片')+'">'+photo+(!m.text||textParts.length>1?badges:'')+'</div>':'';
  if(imageBubble&&(!m.text||m.visual))return imageBubble;
  if(!isChar&&!m.kind&&m.attachments?.length)return userParts(textParts,true);
  if(!isChar&&!m.kind&&textParts.length>1){
    if(imageBubble)return userParts(textParts)+imageBubble;
    return userParts(textParts.slice(0,-1))+'<div class="chat-status-item"><div class="bubble mine"'+partControls(textParts.length-1)+'>'+messageQuotes(m,textParts.length-1)+'<span class="bubble-text" data-keep-language>'+esc(textParts.at(-1))+'</span>'+badges+'</div>'+chatDeliveryStatus(true)+'</div>'+stickersAt(textParts.length-1);
  }
  if(isChar&&m.charMedia?.kind==='voice'&&m.charMedia.status==='done'&&m.generatedVoice?.base64){
    const label=voiceAddressText('语音消息','Voice message');
    const voice='<div class="bubble char-bubble" data-character-voice'+(musicCard?'':controls)+'>'+quotes+trailCard(m)+toysInviteCard(m,index)+'<button type="button" data-play-voice="'+index+
      '" aria-pressed="false" aria-label="'+label+'">'+sttMicIcon()+'<span class="voice-wave" aria-hidden="true">'+voiceWave+'</span><small>'+label+'</small></button>'+
      '<details><summary>'+voiceAddressText('查看文字','Transcript')+'</summary><span class="bubble-text" data-keep-language>'+esc(m.text)+'</span></details>'+photo+(musicCard?'':badges)+'</div>';
    return (musicCard?bundle(voice):voice)+stickersAt(0);
  }
  const bubble='<div class="bubble '+(isChar?'char-bubble':'mine')+'"'+(musicCard?'':m.bubbleIds?.length===1?partControls(0):controls)+'>'+
    quotes+(isChar?trailCard(m)+toysInviteCard(m,index):'')+
    (isChar&&m.songComment?'<small data-keep-language>♫ '+esc(m.songComment.title)+' · '+esc(m.songComment.author)+' · '+esc(m.songComment.text)+'</small><br>':'')+
    '<span class="bubble-text">'+esc(m.text)+'</span>'+
    (isChar&&m.text||m.generatedVoice?.base64?'<div class="voice-strip"><button type="button" data-play-voice="'+index+'" aria-label="播放语音">▶</button><span class="voice-wave" aria-hidden="true">'+voiceWave+'</span><small data-voice-time>0:00</small></div>':'')+
    (musicCard?'':badges)+'</div>';
  if(musicCard)return bundle(bubble)+imageBubble+stickersAt(0);
  return (m.author==='user'&&m.text&&!m.kind?'<div class="chat-status-item">'+bubble+chatDeliveryStatus(true)+'</div>':bubble)+imageBubble+stickersAt(0);
}
const defaultReactions=['❤️','👍','👎','😂','‼️','❓','🥰','😭','😮','🔥','🎉','✨'];
const savedReactions=(settings=state.settings)=>Array.isArray(settings?.reactions)?settings.reactions:defaultReactions;
function reactionButtons(m){
  return savedReactions().map((emoji,i)=>'<button data-reaction="'+i+'" aria-pressed="'+(m.reaction===emoji)+'">'+esc(emoji)+'</button>').join('');
}

  return {savingFavorites,favoriteKey,messageSavedByUser,savedHeart,musicQuoteHTML,musicInvitePresentation,musicShareCardHTML,
    renderBubble,savedReactions,reactionButtons};
}
