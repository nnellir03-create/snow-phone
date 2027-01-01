function createPlayer({state,apps,systemText,route,view,esc,name,avatar,backIcon,save,musicInvitePresentation,
    voiceAddressText,renderMusicFloat,remoteMusic,musicOnline,musicAPI,toggleMusicLike,updateMusicLike,
    musicCardTrack,openMusicPanel,updateRangeProgress,render,go,returnToMusicChat},linked){
const musicModes=[
  {icon:'repeat',label:'全部循环'},
  {icon:'repeatOne',label:'单曲循环'},
  {icon:'shuffle',label:'随机播放'}
];
let musicIndex=0,musicAudio=null,musicStatus='',musicMode=0;
let musicVolume=1,volumeLocked=false;

let musicInviteRole='',musicMinimized=false;
function musicCover(url){
  return url?'<img class="music-cover" src="'+esc(url)+'" alt="" loading="lazy" referrerpolicy="no-referrer">':'<span class="music-cover" aria-hidden="true">♪</span>';
}
const musicFiles=[];
let neteaseQueue=[],sharedMusicQueue=[];
let musicRequest=0;
const musicTracks=()=>neteaseQueue.length?neteaseQueue:sharedMusicQueue.length?sharedMusicQueue:[...(state.musicImport||[]),...musicFiles];
const musicCommentReads=new WeakMap();
async function getNeteaseSong(track){
  if(track.detailsPromise)return track.detailsPromise;
  track.detailsPromise=(remoteMusic()?SnowPhoneModelClient.musicRequest('song?id='+encodeURIComponent(track.id)):fetch('/api/music/song?id='+encodeURIComponent(track.id))).then(response=>{
    if(!response.ok)throw Error('歌词和评论读取失败。');
    return response.json();
  }).then(details=>{
    track.lyrics=details.lyrics;
    track.comments=details.comments;
    track.commentsError=details.commentsError;
    return details;
  }).catch(error=>{delete track.detailsPromise;throw error;});
  return track.detailsPromise;
}
function applyNeteaseLyrics(track){
  if(!track.id&&!track.originalId)return;
  const request=track.id?getNeteaseSong(track):(track.lyricsPromise||=musicAPI('lyrics?id='+encodeURIComponent(track.originalId)).then(result=>{
    track.lyrics=result.lyrics;
  }).catch(error=>{delete track.lyricsPromise;throw error;}));
  const refresh=()=>{
    if(route.page!=='app'||route.appName!=='听歌'||musicTracks()[musicIndex]!==track)return;
    const lyrics=view.querySelector('.music-lyric-window');
    if(lyrics){
      lyrics.innerHTML=musicLyricsHTML(track);
      updateMusic();
    }
  };
  request.then(refresh,refresh);
}
function musicLyricsHTML(track){
  if(!track)return '';
  return musicLines(track.lyrics).map((line,index)=>'<p data-lyric="'+index+'" data-keep-language>'+esc(line.text)+'</p>').join('')||
    '<p>'+systemText('暂无歌词')+'</p>';
}

function musicLines(lyrics){
  const source=String(lyrics||'');
  const offset=Number(source.match(/^\[offset:([+-]?\d+)\]\s*$/im)?.[1]||0)/1000;
  const lines=source.split(/\r?\n/).flatMap(line=>{
    const timestamps=line.match(/^(?:\[\d+:\d+(?:\.\d+)?\])+/)?.[0]||'';
    const text=line.slice(timestamps.length).trim();
    if(!text||/^\[[a-z]+:.*\]$/i.test(text))return [];
    if(!timestamps)return [{time:null,text}];
    return Array.from(timestamps.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g),match=>({
      time:Math.max(0,Number(match[1])*60+Number(match[2])+offset),text
    }));
  });
  return lines.sort((a,b)=>(a.time??-1)-(b.time??-1));
}
function musicIcon(key){
  if(key==='back')return backIcon;
  const paths={
    send:'<path d="M21.5 2.5 15 21l-4.1-8L3 9zM10.9 13 21 3"/>',
    home:'<path d="M2 10l10-8 10 8M5 8v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/>',
    library:'<path d="M3 5h11M3 10h8M3 15h4m13 1V5l-6 1.5v11M14 17a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0M20 15.5a2.5 2.4 0 1 1-5 0 2.5 2.4 0 1 1 5 0"/>',
    phones:'<path d="M3 16v-4a9 9 0 0 1 18 0v4M3 15a2 2 0 0 1 2-2h2v7H5a2 2 0 0 1-2-2ZM21 15a2 2 0 0 0-2-2h-2v7h2a2 2 0 0 0 2-2Z"/>',
    note:'<path d="M10 17V6l10-2v11M10 17a3.5 3 0 1 1-7 0 3.5 3 0 0 1 7 0M20 15a3.5 3 0 1 1-7 0 3.5 3 0 0 1 7 0"/>',
    date:'<path d="M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM3 10h18M8 3v4m8-4v4"/>',
    hot:'<path d="M12 2c0 6-5 6-2 11-3-1-3-3-3-4-7 10 6 17 11 9 4-6-3-11-6-16Z"/>',
    right:'<path d="M9 5l7 7-7 7"/>',
    renew:'<path d="M21 5v6h-6m6 0a9 9 0 1 0-2 7"/>',
    qnext:'<path d="M4 5h16M4 12h7M4 19h7M15 10l7 5-7 5Z"/>',
    qadd:'<path d="M3 6h14M3 12h9M3 18h8M18 13v8M14 17h8"/>',
    minimize:'<path d="M5 12h14"/>',record:apps.find(([label])=>label==='听歌')[1],plus:'<path d="M12 5v14M5 12h14"/>',
    search:'<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
    previous:'<path d="M6 5v14m13-14L8 12l11 7z"/>',next:'<path d="M18 5v14M5 5l11 7-11 7z"/>',
    skipBack:'<path fill="currentColor" stroke="none" d="M12 5v6l11-6v14l-11-6v6L1 12Z"/>',
    skipForward:'<path fill="currentColor" stroke="none" d="M12 5v6L1 5v14l11-6v6l11-7Z"/>',
    quiet:'<path fill="currentColor" stroke="none" d="M4 9h5l6-5v16l-6-5H4Z"/>',
    loud:'<path fill="currentColor" stroke="none" d="M1 9h5l6-5v16l-6-5H1Z"/><path d="M15 8q4 4 0 8m3-11q7 7 0 14"/>',
    play:'<path d="m8 5 12 7-12 7z" fill="currentColor"/>',pause:'<path d="M9 5v14m6-14v14" stroke-width="3"/>',
    comment:'<path d="M20 11a8 8 0 0 1-8 8H5l1-3a8 8 0 1 1 14-5zM9 10h6m-6 4h4"/>',
    heart:'<path d="M20.6 8.9c0 4.2-8.6 9.7-8.6 9.7S3.4 13.1 3.4 8.9a4.4 4.4 0 0 1 8.6-1.3 4.4 4.4 0 0 1 8.6 1.3Z"/>',
    repeat:'<path d="M3 11V8a3 3 0 0 1 3-3h13m-4-3 4 3-4 3m6 5v3a3 3 0 0 1-3 3H5m4-3-4 3 4 3"/>',
    repeatOne:'<path d="M3 11V8a3 3 0 0 1 3-3h13m-4-3 4 3-4 3m6 5v3a3 3 0 0 1-3 3H5m4-3-4 3 4 3m2-12 2-1v6"/>',
    shuffle:'<path d="M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3c2 0 3-2 4-4m4-4c1-2 2-4 4-4h3m-3-3 3 3-3 3"/>',
    queue:'<path d="M10 6h10m-10 6h10M4 18h16M4 4l4 3-4 3z"/>',
    person:'<circle cx="12" cy="8" r="3"/><path d="M5 20c0-7 14-7 14 0"/>'
  };
  return '<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+paths[key]+'</svg>';
}
function musicControl(icon,label,attrs,tooltip=true){
  return '<button type="button" class="music-icon" aria-label="'+label+'"'+(tooltip?' title="'+label+'"':'')+' '+attrs+'>'+musicIcon(icon)+'</button>';
}
function musicPlayer(){
  const track=musicTracks()[musicIndex];
  const mode=musicModes[musicMode];
  const invited=state.roles.find(r=>r.id===musicInviteRole);
  return '<div class="music-page"><div class="music-hero"><div class="music-top">'+musicControl('back','返回','data-music-back')+'<h1>一起听</h1>'+
    '<div class="music-pair">'+avatar(state.user)+(invited?'<button type="button" class="music-partner" data-music-leave aria-label="'+esc(systemText('结束一起听')+' · '+name(invited))+'">'+avatar(invited)+'</button>':
    '<button class="music-invite" data-music-panel="invite" type="button">'+musicIcon('plus')+'<span>邀请一起听</span></button>')+'</div>'+musicControl('minimize','最小化听歌','data-action="minimizeMusic"')+'</div>'+
    '<div id="musicDisc" class="music-disc"><div class="music-record">'+(track?.cover?'<img src="'+esc(track.cover)+'" alt="歌曲封面" referrerpolicy="no-referrer">':'<span>♪</span>')+'</div></div><div class="music-lyric-window" aria-label="歌词" tabindex="0">'+
    musicLyricsHTML(track)+'</div>'+
    '<div class="music-meta"><div><h2>'+esc(track?.title||systemText('选一首歌'))+'</h2><p>'+esc(track?.artist||systemText('从搜索或歌单开始'))+'</p></div>'+
    '<div class="music-meta-actions">'+musicControl('heart','网易云喜欢的音乐','data-music-like'+(track?.originalId?'':' disabled'))+
    musicControl('comment','热门评论','data-music-panel="comments"'+(track?'':' disabled'))+'</div></div>'+
    '<input id="musicSeek" aria-label="播放进度" type="range" min="0" max="1" step=".1" value="0"><div class="music-times"><span id="musicElapsed">00:00</span><span id="musicDuration">00:00</span></div>'+
    '<div class="music-controls">'+musicControl(mode.icon,mode.label+'，点击切换','data-music="mode"',false)+musicControl('previous','上一曲','data-music="prev"'+(track?'':' disabled'))+
    musicControl('play','播放','data-music="play" id="musicPlay"'+(track?'':' disabled'))+musicControl('next','下一曲','data-music="next"'+(track?'':' disabled'))+musicControl('queue','播放队列','data-music-panel="queue"')+'</div>'+
    '<small id="musicStatus" role="status">'+esc(musicStatus)+'</small></div></div>';
}
// Only page two mounts this view. The queue, audio and playback commands belong to the regular player.
const desktopSongs=new WeakMap();
let selectedSong;
function desktopMusicEntry(track,queued){
  const open=voiceAddressText('打开一起听','Open Listen Together');
  const button='<button class="desktop-music-open" type="button" data-action="restoreMusic" aria-label="';
  if(track)return button+open+'"></button>';
  const idle=voiceAddressText('未在播放','Not Playing');
  const skip='<svg class="desktop-music-idle-skip" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">'+
    '<rect x="2.3" y="3.1" width="3.6" height="17.8" rx="1.5"/>'+
    '<path d="M21.6 5.2c0-2-1.2-2.6-2.9-1.5L8.2 10.3c-1.6 1-1.6 2.4 0 3.4l10.5 6.6c1.7 1.1 2.9.4 2.9-1.5Z"/></svg>';
  const play='<svg class="desktop-music-idle-play" viewBox="0 0 28 28" aria-hidden="true" fill="currentColor">'+
    '<path d="M5.2 4.3c0-2.2 1.56-3.13 3.5-2.07l16.1 9.57c1.96 1.14 1.96 3.28 0 4.41L8.7 25.77C6.76 26.84 5.2 25.9 5.2 23.7Z"/></svg>';
  // With no queue the triangle shares the card's picker action.
  return button+idle+' · '+open+'">'+
    '<span class="desktop-music-idle-tile"><svg viewBox="0 0 64 64" aria-hidden="true" fill="currentColor">'+
      '<path d="M21 15.6c0-1.8.7-2.7 2.6-3.2l26.7-6.5c2.1-.5 3.1.5 3.1 2.3v32.9c0 5.9-3.1 10.1-9.2 11.2-5.8 1.1-10.1-1.7-10.1-6.6 0-4.7 3.7-8.2 9-9.4l4.7-.9c.8-.2 1.1-.7 1.1-1.7V19.1l-23.4 5.6v23.1c0 6-3.4 9.9-9.6 11.1-5.4 1-9.7-1.8-9.7-6.5 0-4.6 3.3-8.1 9-9.4l4.7-1c.8-.2 1.1-.7 1.1-1.8Z"/></svg></span>'+
    '<svg class="desktop-music-output" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.15">'+
      '<path d="M5.7 24.4a13.8 13.8 0 1 1 20.6 0M9.6 20.7a8.5 8.5 0 1 1 12.8 0"/><circle cx="16" cy="15.1" r="2.8"/>'+
      '<path fill="currentColor" stroke="none" d="M15 20.8a1.45 1.45 0 0 1 2 0l6.5 6.5c.55.56.4 1.19-.21 1.5a16.9 16.9 0 0 1-14.58 0c-.64-.31-.78-.94-.21-1.5Z"/></svg>'+
    '<span class="desktop-music-idle-title">'+idle+'</span></button>'+
    '<div class="desktop-music-idle-actions">'+
      '<button type="button" data-music="prev" disabled aria-label="'+voiceAddressText('上一曲','Previous track')+'">'+skip+'</button>'+
      (queued?'<button type="button" data-music="play" aria-label="'+voiceAddressText('播放','Play')+'">'+play+'</button>':play)+
      '<button type="button" data-music="next" disabled aria-label="'+voiceAddressText('下一曲','Next track')+'">'+skip+'</button></div>';
}
function desktopMusic(slot){
  // An imported list or "add to queue" alone does not select a song.
  const current=musicTracks()[musicIndex];
  const track=musicAudio||selectedSong===current?current:undefined;
  const queued=!!current&&!track;
  const previous=desktopSongs.get(slot);
  if(previous&&previous.track===track&&previous.queued===queued)return;
  desktopSongs.set(slot,{track,queued});
  const cover=linked.musicShareApi.musicCardCover(track?.cover);
  const image=cover?'<img src="'+esc(cover)+'" alt="" referrerpolicy="no-referrer" draggable="false">':'';
  const disabled=track?'':' disabled';
  const title=track?.title||voiceAddressText('选一首歌','Choose a song');
  const artist=track?.artist||voiceAddressText('一起听','Listen Together');
  slot.innerHTML='<section class="desktop-music"'+(track?'':' data-idle')+' aria-label="'+voiceAddressText('音乐播放器','Music player')+'">'+image+
    desktopMusicEntry(track,queued)+
    '<div class="desktop-music-art">'+musicIcon('note')+image+
      '<span class="desktop-music-beats" aria-hidden="true"><i></i><i></i><i></i><i></i></span><small id="musicStatus" role="status"></small></div>'+
    '<div class="desktop-music-info"'+(track?'':' inert')+'><div class="desktop-music-title"><div data-keep-language><strong>'+esc(title)+'</strong><span>'+esc(artist)+'</span></div>'+
      musicControl('heart','网易云喜欢的音乐','data-music-like'+(track?.originalId?'':' disabled'),false)+'</div>'+
    '<input id="musicSeek" aria-label="播放进度" type="range" min="0" max="1" step=".1" value="0">'+
    '<div class="desktop-music-time"><span id="musicElapsed"></span><span id="musicDuration"></span></div>'+
    '<div class="desktop-music-buttons">'+(track?musicControl('skipBack','上一曲','data-music="prev"',false):'')+
      (queued?'':musicControl('play','播放','data-music="play" id="musicPlay"'+disabled,false))+
      (track?musicControl('skipForward','下一曲','data-music="next"',false):'')+'</div>'+
    '<div class="desktop-music-volume">'+musicIcon('quiet')+'<input type="range" min="0" max="100" id="musicVolume" aria-label="'+
      voiceAddressText('音乐音量','Music volume')+'">'+musicIcon('loud')+'</div></div></section>';
  for(const img of slot.querySelectorAll('img'))img.addEventListener('error',()=>img.remove(),{once:true});
  if(track?.originalId)void updateMusicLike();
}
function applyMusicVolume(audio){
  // Some phones leave media volume under exclusive control of the device.
  try{audio.volume=musicVolume;}catch{/* Read the effective level below. */}
  volumeLocked=!Number.isFinite(audio.volume)||Math.abs(audio.volume-musicVolume)>.001;
  if(volumeLocked)musicVolume=Number.isFinite(audio.volume)?audio.volume:1;
}
async function desktopControl(track){
  const params=new URLSearchParams({action:'play',id:track.id,original:track.originalId});
  if(remoteMusic())return musicAPI('local?'+params,true);
  const response=await fetch('/api/music/local?'+params,{method:'POST',headers:{'X-Snow-Phone-Control':'1'}});
  if(!response.ok)throw Error('本机播放器暂时无法执行。');
  return response.json();
}
let pendingMusicCard,playingCardId='';
function syncMusicCards(force=false){
  const id=musicAudio&&!musicAudio.error&&!musicAudio.paused&&!musicAudio.ended?String(musicTracks()[musicIndex]?.originalId||''):'';
  if(!force&&id===playingCardId)return;
  playingCardId=id;
  for(const button of view.querySelectorAll('.music-card-join[data-listen-card]')){
    const row=state.messages[Number(button.dataset.listenCard)];
    if(!row?.listenInvite||row.revoked)continue;
    const display=musicInvitePresentation(row,row.listenInvite);
    if(display.joined===button.hasAttribute('data-joined'))continue;
    button.toggleAttribute('data-joined',display.joined);
    button.disabled=display.joined;
    button.textContent=display.action;
    button.closest('.music-share-card').querySelector('.music-card-tag').lastChild.textContent=display.label;
  }
  for(const button of view.querySelectorAll('[data-music-card-play]')){
    const row=state.messages[Number(button.dataset.musicCardPlay)];
    const on=Boolean(id&&row&&!row.revoked&&String(musicCardTrack(row)?.originalId)===id);
    button.setAttribute('aria-pressed',String(on));
    button.setAttribute('aria-label',systemText(on?'暂停':'播放'));
    button.innerHTML=musicIcon(on?'pause':'play');
  }
}
function cancelMusicCard(){
  const pending=pendingMusicCard;
  if(!pending)return;
  pendingMusicCard=null;
  pending.audio?.pause();
  pending.button.disabled=false;
  pending.message('');
}
async function playMusicCard(button){
  const index=Number(button.dataset.musicCardPlay),row=state.messages[index];
  if(route.page!=='chat'||!row||row.revoked||row.role!==route.roleId||row.listenInvite&&!row.musicQuote||button.disabled)return;
  const track=musicCardTrack(row);
  const message=text=>{
    const status=view.querySelector('[data-music-card-status="'+state.messages.indexOf(row)+'"]');
    if(status){status.hidden=!text;status.textContent=text;}
  };
  if(!track||!track.originalId||!musicOnline()){
    message(voiceAddressText('暂时无法播放这首歌。','This song is unavailable.'));return;
  }
  const song={...track};
  cancelMusicCard();
  const version=++musicRequest,epoch=linked.musicShareApi.musicShareEpoch;
  const valid=()=>version===musicRequest&&epoch===linked.musicShareApi.musicShareEpoch&&route.page==='chat'&&
    row.role===route.roleId&&!row.revoked&&state.messages.includes(row)&&musicCardTrack(row)?.originalId===song.originalId;
  const current=musicTracks()[musicIndex];
  message('');
  if(musicAudio&&!musicAudio.error&&String(current?.originalId)===String(song.originalId)){
    const audio=musicAudio;
    await performMusicAction('play');
    if(valid()&&musicAudio===audio&&musicStatus)message(systemText(musicStatus));
    return;
  }
  const pending=pendingMusicCard={button,message,row,valid};
  button.disabled=true;
  message(voiceAddressText('正在加载…','Loading…'));
  try{
    const result=await musicAPI('netease-audio?id='+encodeURIComponent(song.originalId));
    if(!valid())return;
    if(!result.url){
      message(result.reason==='login'?voiceAddressText('请先在听歌中登录网易云。','Sign in to NetEase in Music first.'):
        voiceAddressText('这首歌暂无可播放音源。','This song is unavailable.'));
      return;
    }
    // Leave the original audio and queue untouched until the new stream starts.
    const audio=pending.audio=new Audio(result.url);
    applyMusicVolume(audio);
    await audio.play();
    if(!valid()){audio.pause();return;}
    pendingMusicCard=null;
    stopMusic();
    const queue=musicTracks();
    if(!queue.length){neteaseQueue=[song];musicIndex=0;}
    else{
      if(!neteaseQueue.length&&!sharedMusicQueue.length)sharedMusicQueue=queue;
      if(String(current?.originalId)===String(song.originalId))queue[musicIndex]=song;
      else queue.splice(++musicIndex,0,song);
    }
    song.isTrial=Boolean(result.trial);
    attachMusicAudio(audio,song,musicTracks());
    linked.musicViewApi.musicApp.record(song);
    applyNeteaseLyrics(song);
    musicMinimized=true;
    renderMusicFloat();
    musicStatus=song.isTrial?'网易云授权试听 · 以实际提供时长为准':'';
    updateMusic();
    message(systemText(musicStatus));
  }catch(error){
    if(valid())message(error.message==='music_login_required'?voiceAddressText('请先在听歌中登录网易云。','Sign in to NetEase in Music first.'):
      voiceAddressText('音源无法播放，请重试。','Unable to play this song. Try again.'));
  }finally{
    if(pendingMusicCard===pending){
      if(!valid())message('');
      pendingMusicCard=null;
    }
    if(pendingMusicCard?.button!==pending.button)pending.button.disabled=false;
  }
}
function stopMusic(){
  cancelMusicCard();
  selectedSong=undefined;
  musicRequest++;
  if(musicAudio){
    const audio=musicAudio;
    musicAudio=null;
    audio.releaseMusicSession?.();
    audio.pause();
  }
}
function musicTime(n,desktop){
  return String(Math.floor(n/60)).padStart(desktop?1:2,'0')+':'+String(Math.floor(n%60)).padStart(2,'0');
}
function updateMusic(){
  if(route.page==='chat'){syncMusicCards();return;}
  const desktop=route.page==='home'&&view.querySelector('.desktop-music-slot');
  if(desktop)desktopMusic(desktop);
  else if(route.page==='app'&&route.appName==='听歌')linked.musicViewApi.musicApp.update();
  else return;
  const audio=musicAudio,playing=Boolean(audio&&!audio.paused&&!audio.ended);
  if(desktop){
    desktop.classList.toggle('playing',playing);
    const volume=desktop.querySelector('#musicVolume');
    volume.value=Math.round(musicVolume*100);
    volume.disabled=volumeLocked||!desktopSongs.get(desktop).track;
    updateRangeProgress(volume);
    const status=desktop.querySelector('#musicStatus');
    const text=musicStatus?systemText(musicStatus):volumeLocked?voiceAddressText('请使用系统音量键','Use the device volume buttons'):'';
    if(status.textContent!==text)status.textContent=text;
  }else view.querySelector('#musicDisc')?.classList.toggle('playing',playing);
  const play=view.querySelector('#musicPlay');
  if(play){
    const label=systemText(playing?'暂停':'播放');
    if(play.getAttribute('aria-label')!==label){play.setAttribute('aria-label',label);play.title=label;play.innerHTML=musicIcon(playing?'pause':'play');}
  }
  const seek=view.querySelector('#musicSeek');
  if(!seek)return;
  const current=audio?.currentTime??0;
  const duration=Number.isFinite(audio?.duration)?audio.duration:0;
  seek.disabled=!duration;seek.max=duration||1;
  if(!seek.matches(':active'))seek.value=current;
  updateRangeProgress(seek);
  view.querySelector('#musicElapsed').textContent=musicTime(seek.valueAsNumber,desktop);
  view.querySelector('#musicDuration').textContent=musicTime(duration,desktop);
  if(desktop)return;
  const index=musicLines(musicTracks()[musicIndex]?.lyrics).findLastIndex(line=>line.time!==null&&line.time<=current);
  const window=view.querySelector('.music-lyric-window');
  view.querySelectorAll('[data-lyric]').forEach(line=>{
    const active=Number(line.dataset.lyric)===index;
    if(active&&!line.classList.contains('current')&&window){
      window.scrollTop+=line.getBoundingClientRect().top-window.getBoundingClientRect().top-(window.clientHeight-line.offsetHeight)/2;
    }
    line.classList.toggle('current',active);
  });
}
async function musicAction(button){
  return performMusicAction(button.dataset.music,Number(button.dataset.track),button);
}
function attachMusicAudio(audio,track,tracks){
  applyMusicVolume(audio);
  audio.loop=musicModes[musicMode].icon==='repeatOne'&&!tracks.priority;
  musicAudio?.releaseMusicSession?.();
  musicAudio=audio;
  bindMusicSession(audio,track);
  audio.addEventListener('playing',()=>{if(musicAudio===audio)linked.musicViewApi.musicApp.record(track);});
  audio.addEventListener('volumechange',()=>{
    if(musicAudio!==audio)return;
    musicVolume=audio.volume;
    updateMusic();
  });
  for(const event of ['timeupdate','seeked','loadedmetadata','durationchange','play','playing','pause'])audio.addEventListener(event,()=>{if(musicAudio===audio)updateMusic();});
  audio.addEventListener('ended',()=>{if(musicAudio===audio)musicAction({dataset:{music:'next'}});});
  audio.addEventListener('error',()=>{if(musicAudio===audio){musicStatus='音源无法播放。';updateMusicStatus();}});
}
function bindMusicSession(audio,track){
  const owner=document.querySelector('meta[name="snow-account"]')?.content||'local';
  const key='snow.music.resume.v1.'+owner;
  // A tab can restore the same track after eviction. Never persist a media URL or the playlist.
  const id=track.originalId?'cloud:'+track.originalId:JSON.stringify([track.title,track.artist]);
  const media=navigator.mediaSession;
  let restored=false,last=-1;
  const active=()=>musicAudio===audio;
  const remember=()=>{
    if(!active()||!restored)return;
    try{
      if(audio.ended||audio.currentTime<1)sessionStorage.removeItem(key);
      else if(Number.isFinite(audio.currentTime))sessionStorage.setItem(key,JSON.stringify({id,position:audio.currentTime}));
    }catch{/* Playback also works with storage disabled. */}
  };
  const restore=()=>{
    if(!active()||restored)return;
    restored=true;
    try{
      const saved=JSON.parse(sessionStorage.getItem(key)||'null');
      if(saved?.id===id&&Number.isFinite(saved.position)&&saved.position>0&&saved.position<audio.duration-1)
        audio.currentTime=saved.position;
    }catch{/* Unseekable media starts at the beginning. */}
  };
  const control=(action,fn)=>{
    try{media?.setActionHandler(action,fn);}catch{/* Unsupported media key. */}
  };
  const handlers={
    play:async()=>{if(active()&&audio.paused)try{await audio.play();}catch{if(active())updateMusic();}},
    pause:()=>{if(active()&&!audio.paused)audio.pause();},
    previoustrack:()=>{if(active())void musicAction({dataset:{music:'prev'}});},
    nexttrack:()=>{if(active())void musicAction({dataset:{music:'next'}});},
    seekto:event=>{if(active()&&Number.isFinite(event.seekTime)&&Number.isFinite(audio.duration))
      audio.currentTime=Math.max(0,Math.min(audio.duration,event.seekTime));}
  };
  const status=()=>{
    if(!active()||!media)return;
    try{
      media.playbackState=audio.paused||audio.ended?'paused':'playing';
      if(Number.isFinite(audio.duration)&&audio.duration>0)
        media.setPositionState?.({duration:audio.duration,position:Math.min(audio.duration,audio.currentTime),playbackRate:audio.playbackRate||1});
    }catch{/* Optional OS controls vary by browser. */}
  };
  const hidden=()=>{if(document.hidden)remember();};
  window.addEventListener('pagehide',remember);
  document.addEventListener('visibilitychange',hidden);
  audio.addEventListener('loadedmetadata',restore);
  if(audio.readyState>=1)restore();
  for(const event of ['pause','seeked','ended'])audio.addEventListener(event,()=>{remember();status();});
  audio.addEventListener('timeupdate',()=>{
    const bucket=Math.floor(audio.currentTime/5);
    if(bucket!==last){last=bucket;remember();status();}
  });
  const publish=()=>{
    if(!active()||!media)return;
    for(const [action,fn] of Object.entries(handlers))control(action,fn);
    try{media.metadata=new MediaMetadata({title:track.title||'',artist:track.artist||''});}catch{/* Metadata unavailable. */}
    status();
  };
  audio.addEventListener('playing',publish);
  if(!audio.paused&&!audio.ended)publish();
  audio.releaseMusicSession=()=>{
    document.removeEventListener('visibilitychange',hidden);
    window.removeEventListener('pagehide',remember);
    for(const action of Object.keys(handlers))control(action,null);
    try{if(media){media.metadata=null;media.playbackState='none';media.setPositionState?.();}}catch{/* Optional. */}
    try{sessionStorage.removeItem(key);}catch{/* Storage unavailable. */}
  };
}
async function performMusicAction(action,index,button,signal,guard){
  signal?.throwIfAborted();
  const tracks=musicTracks();
  if(action==='mode'){
    musicMode=(musicMode+1)%musicModes.length;
    if(musicAudio)musicAudio.loop=musicModes[musicMode].icon==='repeatOne'&&!tracks.priority;
    const mode=musicModes[musicMode];
    button.setAttribute('aria-label',mode.label+'，点击切换');
    button.innerHTML=musicIcon(mode.icon);
    return;
  }
  if(!tracks.length)return;
  if(action!=='play'){
    if(action==='next'&&tracks.extend&&!tracks.priority&&musicIndex+1>=tracks.length-(tracks.tail||0)){
      const version=musicRequest;
      if(!await tracks.extend()||version!==musicRequest||tracks!==musicTracks())return;
      signal?.throwIfAborted();guard?.();
    }
    let next=(musicIndex+(action==='prev'?-1:1)+tracks.length)%tracks.length;
    if(action==='track')next=index;
    else if(action==='next'&&tracks.priority)tracks.priority--;
    else if(action==='next'&&musicModes[musicMode].icon==='shuffle'&&tracks.length>1){
      next=(musicIndex+1+Math.floor(Math.random()*(tracks.length-1)))%tracks.length;
    }
    if(!tracks[next])return;
    stopMusic();musicStatus='';
    musicIndex=next;
  }
  // Keep the selected song visible during loading, pauses and source errors.
  const track=tracks[musicIndex];
  selectedSong=track;
  if(action!=='play'){
    if(route.page==='app'&&route.appName==='听歌')linked.musicViewApi.musicApp.trackChanged();
    else if(route.page==='home')updateMusic();
  }
  if(musicAudio&&!musicAudio.paused){musicAudio.pause();updateMusic();return;}
  if(!musicAudio){
    let url=track.url||'';
    const request=++musicRequest;
    let unavailableMessage='这首歌没有可播放音源。';
    const cloudTrack=track.originalId&&(neteaseQueue.length||sharedMusicQueue.length);
    if(cloudTrack)applyNeteaseLyrics(track);
    if(cloudTrack&&!track.id){
      musicStatus='正在获取网易云音源…';updateMusicStatus();
      try{
        const result=await musicAPI('netease-audio?id='+encodeURIComponent(track.originalId));
        if(request!==musicRequest)return;
        url=result.url||'';
        track.isTrial=Boolean(result.trial);
        unavailableMessage=result.reason==='login'?'请点底部用户图标扫码登录网易云。':'网易云没有为当前账号返回这首歌的可播放音源。';
      }catch(error){unavailableMessage=error.message;}
      if(request!==musicRequest)return;
    }else if(cloudTrack){
      musicStatus='正在检查播放音源…';updateMusicStatus();
      unavailableMessage='这首歌没有可用的公开音源。可以用「下一曲」切换，或点评论图标查看评论。';
      try{
        if(track.originalId){
          const response=remoteMusic()?await SnowPhoneModelClient.musicRequest('audio?id='+encodeURIComponent(track.originalId)):await fetch('/api/music/audio?id='+encodeURIComponent(track.originalId));
          if(response.status===404){
            unavailableMessage='本地服务版本较旧。关闭命令窗口后，重新双击「启动联网小手机」。';
          }else if(!response.ok){
            unavailableMessage='本地音源服务暂时无法读取。请重新启动联网小手机后重试。';
          }else{
            const result=await response.json();
            url=result.url;
            if(result.reason==='upstream')unavailableMessage='暂时连不上网易云音源，请稍后再点播放。';
          }
        }
      }catch{unavailableMessage='本地音源服务连接失败，请确认联网小手机仍在运行。';}
      if(request!==musicRequest)return;
    }
    if(!url&&cloudTrack&&track.id&&track.originalId){
      musicStatus='正在获取网易云授权音源…';updateMusicStatus();
      try{
        const result=await desktopControl(track);
        if(request!==musicRequest)return;
        url=result.url||'';
        if(!url){
          musicStatus=result.reason==='unavailable'?'网易云没有为这首歌返回可在 Snow Phone 内播放的授权音源。':result.reason==='login'?'网易云授权已失效，请重新运行「网易云配置」扫码。':'网易云授权音源请求超时，已自动重试。';
          updateMusicStatus();return;
        }
        track.isTrial=Boolean(result.trial);
      }catch(error){
        if(request===musicRequest){musicStatus=error.message;updateMusicStatus();}
        return;
      }
    }
    if(!url){musicStatus=unavailableMessage;updateMusicStatus();return;}
    if(guard?.permit){
      await guard.permit();
      if(request!==musicRequest)throw Error('tool_state_conflict');
    }
    signal?.throwIfAborted();
    guard?.();
    attachMusicAudio(new Audio(url),track,tracks);
  }
  const audio=musicAudio;
  guard?.();
  try{await audio.play();if(audio===musicAudio){musicStatus=track.isTrial?'网易云授权试听 · 以实际提供时长为准':'';updateMusicStatus();}}
  catch(error){if(audio===musicAudio){musicStatus=error.name==='NotAllowedError'?'浏览器拦截了自动播放，请再点一次播放。':'音源无法播放，请尝试下一曲。';updateMusicStatus();}}
}
function updateMusicStatus(){
  linked.musicViewApi.musicApp.showStatus();
  const status=view.querySelector('#musicStatus');
  if(status)status.textContent=musicStatus;
  updateMusic();
}
async function importMusic(input){
  try{
    if(input.id==='musicFiles'){
      for(const file of input.files)musicFiles.push({title:file.name,artist:'本机音频',url:URL.createObjectURL(file)});
    }else{
      const data=JSON.parse(await input.files[0].text());
      const items=Array.isArray(data)?data:data.tracks||data.playlist?.tracks;
      if(!Array.isArray(items)||!items.length)throw Error('歌单需要 tracks 数组。');
      state.musicImport=items.slice(0,300).filter(item=>item&&typeof (item.title||item.name)==='string').map(item=>({
        title:item.title||item.name,artist:item.artist||item.ar?.map(a=>a.name).join('、')||'未知歌手',
        url:typeof item.url==='string'&&/^https:\/\//i.test(item.url)?item.url:'',
        lyrics:typeof item.lyrics==='string'?item.lyrics:'',
        comments:Array.isArray(item.comments)?item.comments.map(c=>typeof c==='string'?c:c?.content).filter(c=>typeof c==='string'):[]
      }));
      stopMusic();musicIndex=0;save();
    }
    musicStatus='已导入歌单。';
  }catch(error){musicStatus=error.message;}
  if(route.page==='app'&&route.appName==='听歌')render();
}
view.addEventListener('input',event=>{
  const input=event.target;
  if(input.id==='musicSeek'&&musicAudio&&Number.isFinite(musicAudio.duration)){
    musicAudio.currentTime=input.valueAsNumber;
    view.querySelector('#musicElapsed').textContent=musicTime(input.valueAsNumber,route.page==='home');
  }
  if(input.id==='musicVolume'){
    musicVolume=input.valueAsNumber/100;
    if(musicAudio)applyMusicVolume(musicAudio);
    updateMusic();
  }
});
function clickPlayer(b,action){
  if(action==='minimizeMusic'){
    if(returnToMusicChat())return;
    musicMinimized=true;
    go('home');
    return;
  }
  if(action==='restoreMusic'){
    linked.musicViewApi.musicApp.openPlayer();
    return;
  }
  if(b.dataset.go==='听歌'&&musicMinimized){
    go('听歌',undefined,b);
    musicMinimized=false;
    return;
  }
  if(b.dataset.musicPanel){openMusicPanel(b.dataset.musicPanel);return;}
  if(b.hasAttribute('data-music-like')){toggleMusicLike();return;}
  if(b.dataset.music){musicAction(b);return;}
  if(b.closest('.snow-music')&&!action){linked.musicViewApi.musicApp.action(b);return;}
  return false;
}

function minimizeMusic(){musicMinimized=true;}
function switchMusicPage(open){
  if(musicAudio){
    if(!open)musicMinimized=true;
  }else if(!musicMinimized)stopMusic();
}
function isMusicPartner(id){return musicInviteRole===id;}

function rebindMusicCards(){
  // Replies rebuild the chat DOM. Follow the original message, never a stale array index.
  if(pendingMusicCard){
    const request=pendingMusicCard;
    const next=request.valid()&&view.querySelector('[data-music-card-play="'+state.messages.indexOf(request.row)+'"]');
    if(!next)cancelMusicCard();
    else{
      request.button=next;
      next.disabled=true;
      request.message(voiceAddressText('正在加载…','Loading…'));
    }
  }
  if(route.page==='chat')syncMusicCards(true);
  if(route.page==='home')updateMusic();
}

  return {minimizeMusic,rebindMusicCards,switchMusicPage,isMusicPartner,musicModes,musicCover,musicFiles,musicTracks,musicCommentReads,getNeteaseSong,
    applyNeteaseLyrics,musicIcon,musicPlayer,syncMusicCards,cancelMusicCard,playMusicCard,
    stopMusic,updateMusic,musicAction,performMusicAction,updateMusicStatus,importMusic,
    clickPlayer,get musicIndex(){return musicIndex;},set musicIndex(value){musicIndex=value;},
    get musicAudio(){return musicAudio;},get musicStatus(){return musicStatus;},
    set musicStatus(value){musicStatus=value;},get musicMode(){return musicMode;},
    get musicInviteRole(){return musicInviteRole;},
    set musicInviteRole(value){musicInviteRole=value;},
    get musicMinimized(){return musicMinimized;},
    set musicMinimized(value){musicMinimized=value;},get neteaseQueue(){return neteaseQueue;},
    set neteaseQueue(value){neteaseQueue=value;},
    get sharedMusicQueue(){return sharedMusicQueue;},
    set sharedMusicQueue(value){sharedMusicQueue=value;},
    get musicRequest(){return musicRequest;},get pendingMusicCard(){return pendingMusicCard;}};
}
