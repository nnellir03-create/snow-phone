function createMusicLibrary({systemText,view,musicTracks,updateMusicStatus},linked){
const likeUpdates=new Set();
let likedSongs;
const remoteMusic=()=>globalThis.SnowPhoneModelClient?.privateMusic===true;
const musicOnline=()=>remoteMusic()||location.protocol==='http:'&&location.hostname==='127.0.0.1'||
  location.protocol==='https:'&&location.hostname.endsWith('.ts.net');
async function musicAPI(route,post=false,body){
  if(remoteMusic()){
    try{return await (await SnowPhoneModelClient.musicRequest(route,post,body)).json();}
    catch(error){
      if(error.message==='music_login_required')throw error;
      throw Error(systemText('音乐服务暂不可用。'));
    }
  }
  const response=await fetch('/api/music/'+route,post?{
    method:'POST',headers:{'X-Snow-Phone-Control':'1',...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined
  }:undefined);
  if(!response.ok){
    const data=await response.json().catch(()=>null);
    const error=Error(data?.code==='music_login_required'?data.code:data?.error||'本地音乐服务暂不可用。');
    error.retryable=data?.retryable!==false;
    throw error;
  }
  return response.json();
}
function loadLikedSongs(){
  if(likedSongs)return likedSongs;
  const request=musicAPI('likes').then(data=>new Set(data.ids)).catch(error=>{
    if(likedSongs===request)likedSongs=undefined;
    throw error;
  });
  likedSongs=request;
  return request;
}
async function updateMusicLike(){
  const button=view.querySelector('[data-music-like]');
  const id=musicTracks()[linked.player.musicIndex]?.originalId;
  if(!button||!id)return;
  button.disabled=likeUpdates.has(id);
  button.setAttribute('aria-busy',String(button.disabled));
  try{
    const ids=await loadLikedSongs();
    if(!button.isConnected||musicTracks()[linked.player.musicIndex]?.originalId!==id)return;
    button.setAttribute('aria-pressed',String(ids.has(id)));
    button.disabled=likeUpdates.has(id);
    button.setAttribute('aria-busy',String(button.disabled));
  }catch{
    if(button.isConnected)button.removeAttribute('aria-pressed');
  }
}
async function toggleMusicLike(){
  const id=musicTracks()[linked.player.musicIndex]?.originalId;
  if(!id||likeUpdates.has(id))return;
  likeUpdates.add(id);
  const button=view.querySelector('[data-music-like]');
  if(button){button.disabled=true;button.setAttribute('aria-busy','true');}
  let errorMessage;
  try{
    // A pending read may finish after sign-out or a replacement QR login.
    const lookup=loadLikedSongs();
    const ids=await lookup;
    if(lookup!==likedSongs)return;
    const {liked}=await musicAPI('like?id='+encodeURIComponent(id)+'&liked='+!ids.has(id),true);
    if(lookup!==likedSongs)return;
    if(liked)ids.add(id);
    else ids.delete(id);
    linked.musicViewApi.musicApp.invalidateLikes();
  }catch(error){errorMessage=error.message;}
  finally{likeUpdates.delete(id);}
  await updateMusicLike();
  if(musicTracks()[linked.player.musicIndex]?.originalId!==id)return;
  if(errorMessage){
    linked.player.musicStatus=errorMessage;updateMusicStatus();
  }else if(document.body.dataset.snowPhoneMotion!=='off'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    view.querySelector('[data-music-like]:not([aria-busy=true]) .ui-icon')?.animate(
      [{transform:'scale(.85)'},{transform:'scale(1.22)',offset:.55},{transform:'scale(1)'}],
      {duration:240,easing:'ease-out'});
  }
}

  return {likeUpdates,remoteMusic,musicOnline,musicAPI,loadLikedSongs,updateMusicLike,
    toggleMusicLike,get likedSongs(){return likedSongs;},
    set likedSongs(value){likedSongs=value;}};
}
