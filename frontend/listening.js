function createListening({phoneDialogs,legacyStore,state,pageWrites,route,role,name,hasForegroundTools,
    toolBindingApi,appToolGranted,restoreAppToolBinding,appToolText,chatJobs,modelClient,
    voiceAddressText,player,likeUpdates,musicLibraryApi,remoteMusic,musicAPI,musicTracks,
    hasMusicJudgment,sharedPlaybackContext,musicCardCover,musicCardSong,stopMusic,
    commitAppToolFields,performMusicAction},linked){
const publicMusicName=value=>typeof value==='string'&&value.trim().length>0&&value.length<=80&&!/[:<>@/\\\r\n]|\d{7}/.test(value);
function catalogSong(track){
  if(!publicMusicName(track?.title)||!publicMusicName(track.artist)||!/^\d{1,20}$/.test(track.originalId))return;
  return {title:track.title.trim(),artist:track.artist.trim(),originalId:String(track.originalId)};
}
const declinesMusic=text=>/(?:不要|不用|不想|不许|不准|禁止|请勿|无需|取消|不再|(?<!特)别|別).{0,18}(?:音乐|音樂|歌|听|聽|赞|讚|喜欢|喜歡|邀请|分享|换|切|评论|操作|播放)|(?:不听|不聽|不喜欢|不喜歡|不换|不切|不点|只看|只查|仅查看|只读)|^(?:算了|先?不要了?|不用了?|取消|停|别了|不了|no)[。！!. ]*$|\b(?:do not|don['’]t|never|stop|no thanks|not now|no music|unlike|only (?:read|check))\b/i.test(text.trim());
async function permitMusic(reference,tool,signal){
  await modelClient().modelSettings('/app-tools/permissions/current',{method:'POST',body:{reference,tool},autoConnect:false,signal});
}
function privateListening(char,message,valid,signal){
  const reference=toolBindingApi.appToolBinding,revision=player.musicRequest,audio=player.musicAudio,partner=player.musicInviteRole,epoch=linked.musicShareApi.musicShareEpoch;
  const track=musicTracks()[player.musicIndex],songId=String(track?.originalId||track?.id||'');
  const available=()=>{
    if(!valid()||message.author!=='user'||!message.turnId||message.revoked||declinesMusic(message.text)||document.hidden||
       role()!==char||state.settings.behavior4!==true||reference!==toolBindingApi.appToolBinding||!(appToolGranted.get('music.control')>Date.now()))return [];
    const items=remoteMusic()?['search']:[];
    if(sharedPlaybackContext(char.id)){
      items.push('manage');
      if(songId)items.push('comment');
      if(remoteMusic()&&catalogSong(track))items.push('share','like');
    }else if(remoteMusic()&&(partner!==char.id||!audio||audio.paused||audio.ended))items.push('invite');
    return items;
  };
  const choices=available();
  const check=kind=>{
    signal.throwIfAborted();
    if(!choices.includes(kind)||!available().includes(kind)||revision!==player.musicRequest||audio!==player.musicAudio||
      epoch!==linked.musicShareApi.musicShareEpoch||partner!==player.musicInviteRole||track!==musicTracks()[player.musicIndex]||
      songId!==String(track?.originalId||track?.id||''))throw Error('tool_state_conflict');
  };
  const permit=async kind=>{
    check(kind);
    await permitMusic(reference,kind==='search'?'search_shared_music':'manage_shared_music',signal);
    check(kind);
  };
  let candidates;
  const artwork=new Map();
  const search=async({title,artist})=>{
    if(candidates||!publicMusicName(title)||artist!==undefined&&!publicMusicName(artist)||title.length+(artist?.length||0)>119)
      throw Error('invalid_tool_arguments');
    candidates=[];
    await permit('search');
    const result=await musicAPI('search?q='+encodeURIComponent([title,artist].filter(Boolean).join(' ')));
    await permit('search');
    candidates=result.tracks.map(track=>{
      const song=catalogSong(track);
      if(song&&track.cover)artwork.set(song.originalId,musicCardCover(track.cover));
      return song;
    }).filter(Boolean).slice(0,4);
    return candidates;
  };
  const choose=async action=>{
    const songs=candidates??await search(action);
    const matches=songs.filter(s=>s.title.toLowerCase()===action.title.toLowerCase()&&
      (!action.artist||s.artist.toLowerCase().includes(action.artist.toLowerCase())));
    if(matches.length!==1)throw Error('tool_unavailable');
    await permit('invite');
    return {...matches[0],queue:songs};
  };
  return {choices,track,check,permit,search,choose,artwork};
}
async function likeSharedSong(track,permit){
  const id=String(track.originalId);
  if(likeUpdates.has(id))throw Error('tool_state_conflict');
  likeUpdates.add(id);
  try{
    const read=async()=>{
      const data=await musicAPI('likes');
      if(!Array.isArray(data.ids))throw Error('tool_result_invalid');
      await permit('like');
      return new Set(data.ids.map(String));
    };
    let ids=await read();
    if(!ids.has(id)){
      const value=await musicAPI('like?id='+encodeURIComponent(id)+'&liked=true',true);
      musicLibraryApi.likedSongs=undefined;
      await permit('like');
      if(value.liked!==true)throw Error('tool_result_invalid');
      ids=await read();
      if(!ids.has(id))throw Error('tool_result_invalid');
    }
    musicLibraryApi.likedSongs=Promise.resolve(ids);
    linked.musicViewApi.musicApp.invalidateLikes();
  }finally{likeUpdates.delete(id);}
}
function registerMusicChatTools(actions,id,turnId,listening){
  const job=chatJobs.get(id);
  if(!Array.isArray(listening?.choices)||!turnId||job?.message?.turnId!==turnId)return;
  const kinds={listen_invite:'invite',song_share:'share',song_comment:'comment',song_like:'like',share_music_comment:'manage'};
  for(const [tool,kind] of Object.entries(kinds)){
    if(!listening.choices.includes(kind)||tool==='share_music_comment'&&!job.musicOffer)continue;
    actions.set(tool,['music.control',async(args,signal,guard)=>{
      signal.throwIfAborted();
      guard();
      const char=role();
      if(char?.id!==id||chatJobs.get(id)!==job||job.musicClaimed||job.trailStrategy&&kind==='invite')
        return {status:'unavailable'};
      listening.check(kind);
      job.musicClaimed=tool;
      if(kind!=='like')await guard.permit();
      guard();
      if(tool==='share_music_comment'){
        const music=job.musicOffer;
        await listening.permit('manage');
        guard();
        if(!music.current()||hasMusicJudgment(music.key)||!music.offer.comments.some(c=>c.id===args.commentId))
          return {status:'unavailable'};
        job.musicQuoteChoice={decision:'share',songId:music.offer.songId,commentId:args.commentId,reflection:args.reflection};
      }else{
        const prepared=await prepareListeningChoice(char,job,{...args,kind},guard);
        if(prepared===false)return {status:'declined'};
      }
      guard();
      if(kind==='like')return {status:'ok'};
      job.musicStaged=kind;
      return {status:'pending_delivery'};
    }]);
  }
}
async function prepareListeningChoice(char,job,action,guard){
  const {track,permit,choose}=job.listening;
  await permit(action.kind);
  if(action.kind==='invite'){
    job.invite=await choose(action);
    job.musicArtwork=job.listening.artwork?.get(job.invite.originalId);
  }
  if(action.kind==='share')job.sharedSong=musicCardSong(track);
  if(action.kind==='like'){
    if(guard&&!await phoneDialogs.confirm(voiceAddressText('在你关联的网易云账号中将这首歌标为喜欢？','Like this song on your linked NetEase account?')+
      '\n'+track.title+' · '+track.artist))return false;
    if(guard)await guard.permit();
    const recheck=async kind=>{
      guard?.();
      await permit(kind);
      guard?.();
    };
    await recheck('like');
    await likeSharedSong(track,recheck);
    job.notices.push(voiceAddressText('网易云已喜欢','Liked on NetEase')+' · '+track.title);
  }
  if(action.kind==='comment')job.comment={author:name(char),title:track.title,songId:String(track.originalId||track.id),text:action.text};
}
function attachListeningChoice(replies,job){
  for(const r of replies){delete r.listenInvite;delete r.songComment;delete r.musicArtwork;delete r.musicShare;delete r.musicQuote;}
  if(job.sharedSong)replies.at(-1).musicShare={song:job.sharedSong};
  if(job.invite){
    replies.at(-1).listenInvite=job.invite;
    if(job.musicArtwork)replies.at(-1).musicArtwork=job.musicArtwork;
  }
  if(job.comment)replies.at(-1).songComment=job.comment;
  // Store the receipt in the same save as the card. A failed save drops both.
  for(const entry of job.actions||[]){
    if(entry.outcome==='pending'&&(entry.tool==='listen_invite'&&job.invite||
      entry.tool==='song_share'&&job.sharedSong||entry.tool==='song_comment'&&job.comment))entry.outcome='saved';
  }
}
async function acceptListeningCard(button){
  const row=state.messages[Number(button.dataset.listenCard)],char=role(),invitation=row?.listenInvite;
  const song=catalogSong(invitation);
  if(!char||row?.role!==char.id||route.page!=='chat'||row.author!=='char'||row.revoked||!song||button.disabled||!remoteMusic())return;
  button.disabled=true;
  const version=player.musicRequest;
  try{
    await restoreAppToolBinding(char.id,true);
    const reference=toolBindingApi.appToolBinding,epoch=linked.musicShareApi.musicShareEpoch;
    const guard=()=>{
      if(document.hidden||role()!==char||state.settings.behavior4!==true||toolBindingApi.appToolBinding!==reference||reference?.roleRef!==char.id||
        !(appToolGranted.get('music.control')>Date.now())||epoch!==linked.musicShareApi.musicShareEpoch||row.revoked||!state.messages.includes(row))throw Error('tool_permission_denied');
    };
    guard();
    guard.permit=()=>permitMusic(reference,'manage_shared_music',AbortSignal.timeout(8000));
    await guard.permit();
    guard();
    if(!button.isConnected||route.page!=='chat'||player.musicRequest!==version)return;
    const queue=Array.isArray(invitation.queue)?invitation.queue.slice(0,4).map(catalogSong).filter(Boolean):[];
    const matches=t=>t.originalId===song.originalId&&t.title===song.title&&t.artist===song.artist;
    const selected=queue.findIndex(matches);
    const existing=player.musicInviteRole===char.id?musicTracks().findIndex(matches):-1;
    stopMusic();
    if(existing<0){
      player.neteaseQueue=selected<0?[song]:queue;
      player.sharedMusicQueue=[];
    }
    player.musicIndex=existing>=0?existing:selected<0?0:selected;
    player.musicInviteRole=char.id;
    player.musicStatus=name(char)+' 已加入一起听';
    linked.musicViewApi.musicApp.openPlayer();
    await performMusicAction('play',undefined,undefined,undefined,guard);
  }catch{
    if(button.isConnected)button.textContent='♫ '+song.title+' · '+voiceAddressText('暂不可用，点击重试','Unavailable, tap to retry');
  }finally{button.disabled=false;}
}
async function applySharedMusic(id,args,signal,guard=()=>signal.throwIfAborted()){
  signal.throwIfAborted();
  if(player.musicInviteRole!==id)return {status:'unavailable'};
  const tracks=musicTracks(), playlist=state.sharedMusicPlaylists?.[id];
  const shortTitle=track=>appToolText(String(track?.title||'Unknown track'),60);
  const summarize=items=>items.slice(0,4).map((track,index)=>({index,title:appToolText(shortTitle(track),22)}));
  if(args.action==='list')return {status:'ok',queue:summarize(tracks),playlist:summarize(playlist?.tracks||[])};
  if(args.action==='next'||args.action==='previous'){
    if(tracks.length<2)return {status:'unavailable'};
    const playbackGuard=()=>{
      guard();
      if(player.musicInviteRole!==id)throw Error('tool_permission_denied');
    };
    if(hasForegroundTools())playbackGuard.permit=guard.permit;
    await performMusicAction(args.action==='previous'?'prev':'next',undefined,undefined,signal,playbackGuard);
    signal.throwIfAborted();
    return {status:'ok',title:shortTitle(tracks[player.musicIndex]),playing:Boolean(player.musicAudio&&!player.musicAudio.paused)};
  }
  if(pageWrites.outstandingSaves||pageWrites.pendingStateSave)throw Error('tool_state_conflict');
  legacyStore.requireVersion(pageWrites.saveVersion);
  const previous=state.sharedMusicPlaylists;
  let value;
  const select=index=>{
    const track=Number.isInteger(index)&&index>=0&&index<300?tracks[index]:undefined;
    return track&&{title:shortTitle(track),artist:appToolText(String(track.artist||''),60),
      originalId:track.originalId,id:track.id,url:track.url};
  };
  if(args.action==='create'){
    if(playlist||typeof args.title!=='string'||!args.title.trim()||args.title.trim().length>60)return {status:'unavailable'};
    const first=select(args.queueIndex);
    if(args.queueIndex!==undefined&&!first)return {status:'unavailable'};
    value={title:args.title.trim(),tracks:first?[first]:[]};
  }else{
    const selection=select(args.queueIndex??player.musicIndex);
    if(!playlist||!selection||!['add','replace'].includes(args.action))return {status:'unavailable'};
    const updated=[...playlist.tracks];
    if(args.action==='add'){
      if(updated.length>=50||updated.some(item=>item.title===selection.title&&item.artist===selection.artist))return {status:'unavailable'};
      updated.push(selection);
    }else{
      if(!Number.isInteger(args.playlistIndex)||args.playlistIndex<0||args.playlistIndex>=updated.length)return {status:'unavailable'};
      updated[args.playlistIndex]=selection;
    }
    value={...playlist,tracks:updated};
  }
  signal.throwIfAborted();
  const next={...previous,[id]:value};
  await commitAppToolFields({sharedMusicPlaylists:next},guard);
  return {status:'ok',title:value.title,count:value.tracks.length};
}

  return {privateListening,registerMusicChatTools,prepareListeningChoice,attachListeningChoice,
    acceptListeningCard,applySharedMusic};
}
