function createMusicView({state,systemLocale,systemText,localizeUI,showTemporaryDialog,route,view,esc,name,localDay,
    voiceAddressText,player,musicLibraryApi,musicOnline,musicAPI,loadLikedSongs,
    updateMusicLike,setupNeteaseAccount,musicFiles,musicTracks,musicShareApi,
    applyNeteaseLyrics,musicIcon,musicPlayer,openMusicShare,stopMusic,updateMusic,
    performMusicAction,go,navigateBack,returnToMusicChat}){
// One playback session across all music pages. Only the visible page subscribes to catalog changes.
const musicApp=(()=>{
  const tabs=[['home','首页','home'],['library','音乐库','library'],['player','一起听','phones'],['search','搜索','search'],['account','网易云账号','person']];
  const catalog=new Map();
  const deviceKey='snow.device.v1.'+(document.querySelector('meta[name="snow-account"]')?.content||'local')+'.music.recent';
  let tab='home',section=0,detail=null,backTo=null,keyword='',search='',visible=new Set(),rows=[],source=null;
  let expired=false;
  let accountPage,unmountAccount,scroll,toastTimer,requestFrame,miniTrack,miniRole,hold;
  const active=()=>route.page==='app'&&route.appName==='听歌'?view.querySelector('.snow-music'):null;
  const motion=()=>state.settings.interfaceMotion!==false&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate=(el,frames,duration=225)=>motion()?el?.animate(frames,{duration,easing:'cubic-bezier(.22,.75,.18,1)'}):undefined;
  function slide(el,x,y){
    animate(el,[{opacity:0,transform:'translate('+x+'px,'+y+'px)'},{opacity:1,transform:'none'}],255);
  }
  const button=(attrs,content,cls='')=>'<button type="button" class="'+cls+'" '+attrs+'>'+content+'</button>';
  const iconButton=(attrs,key,label,cls='plain')=>button(attrs+' aria-label="'+esc(label)+'"',musicIcon(key),cls);
  const names=(title,sub)=>'<span class="names" data-keep-language><b>'+esc(title)+'</b><small>'+esc(sub)+'</small></span>';
  function picture(url,cls='thumb'){
    return safeCover(url)?'<img class="'+cls+'" alt="" src="'+esc(url)+'" referrerpolicy="no-referrer" loading="lazy" draggable="false">':
      '<span class="'+cls+' placeholder">'+musicIcon('note')+'</span>';
  }
  function safeCover(url){
    return typeof url==='string'&&/^https:\/\/(?:[\w-]+\.)*music\.126\.net\//i.test(url);
  }
  const titleRow=(text,extra='')=>'<div class="spread sub"><h2>'+esc(text)+'</h2>'+extra+'</div>';
  const empty=text=>'<div class="box empty" role="status">'+esc(text)+'</div>';
  function header(text,extra=''){
    return '<div class="line heading">'+iconButton('data-music-back','back','返回','round')+'<h1'+(detail?' data-keep-language':'')+'>'+esc(text)+'</h1>'+extra+'</div>';
  }
  function tile(attrs,icon,title,info){
    return button(attrs,'<span class="symbol">'+musicIcon(icon)+'</span><span><b>'+esc(title)+'</b><small>'+esc(info)+'</small></span>','tile');
  }
  function message(text){
    const el=active()?.querySelector('.note');
    if(!el)return;
    el.textContent=systemText(text);
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>{el.textContent='';},2600);
  }
  function recent(){
    try{
      const data=JSON.parse(localStorage.getItem(deviceKey)||'[]');
      return Array.isArray(data)?data.filter(t=>t&&typeof t.title==='string'&&typeof t.artist==='string'&&
        (t.local===true||/^\d{1,20}$/.test(t.originalId))).slice(0,100):[];
    }catch{return [];}
  }
  const keyOf=t=>t.originalId?'song:'+t.originalId:JSON.stringify([t.title,t.artist]);
  function record(track){
    const item={title:String(track.title||''),artist:String(track.artist||'')};
    if(track.originalId)item.originalId=String(track.originalId);
    else item.local=true;
    if(safeCover(track.cover))item.cover=track.cover;
    const clean=[item,...recent().filter(t=>keyOf(t)!==keyOf(item))].slice(0,100);
    try{localStorage.setItem(deviceKey,JSON.stringify(clean));}catch{return;}
    if(active()&&tab==='library'&&(!detail||detail.kind==='recent'))draw();
  }
  function resolveRecent(t){
    if(!t.local)return {originalId:String(t.originalId),title:t.title,artist:t.artist,cover:t.cover};
    return [...(state.musicImport||[]),...musicFiles].find(s=>keyOf(s)===keyOf(t))||{title:t.title,artist:t.artist};
  }
  const account=()=>catalog.get('account/status')?.data?.loggedIn;
  const routeFor=(route,offset)=>route+(route.includes('?')?'&':'?')+'offset='+offset;
  // A replaced entry must never publish a late result into the next account or search.
  function read(route,field='',paged=false){
    if(route==='daily'&&catalog.get(route)?.date!==localDay())catalog.delete(route);
    if(catalog.has(route))return catalog.get(route);
    const entry={route,field,paged,offset:0,more:false};
    if(route==='daily')entry.date=localDay();
    catalog.set(route,entry);
    fetchEntry(entry);
    return entry;
  }
  async function fetchEntry(entry){
    if(entry.pending)return entry.pending;
    const {field,route,paged}=entry;
    entry.error='';entry.loginRequired=false;
    entry.pending=(async()=>{
      try{
        // A whole page of IDs can be unavailable. Bound each scan and keep the next offset for manual continuation.
        for(let scan=0;scan<3;scan++){
          const result=route==='likes'?{ids:[...await loadLikedSongs()]}:await musicAPI(paged?routeFor(route,entry.offset):route);
          if(catalog.get(route)!==entry&&musicTracks().sourceEntry!==entry)return;
          if(!result||field&&!Array.isArray(result[field])||route==='playlists'&&(!Array.isArray(result.created)||!Array.isArray(result.collected))||
            route==='account/status'&&typeof result.loggedIn!=='boolean')throw Error('读取失败，请重试。');
          if(paged&&entry.data)entry.data[field].push(...result[field]);
          else entry.data=result;
          entry.offset+=30;
          entry.more=paged&&result.more===true&&entry.offset<=100000;
          if(!entry.more||result[field].length)break;
        }
      }catch(error){
        if(error.message==='music_login_required'){
          if(catalog.get(route)===entry)expired=true;
          entry.loginRequired=true;
          entry.error='网易云授权已失效，请重新登录。';
        }else entry.error=error.message||'读取失败，请重试。';
      }
    })().finally(()=>{
      entry.pending=null;
      if(catalog.get(route)===entry&&visible.has(entry)&&active()){
        cancelAnimationFrame(requestFrame);
        requestFrame=requestAnimationFrame(()=>{if(active()&&visible.has(entry))draw();});
      }
    });
    return entry.pending;
  }
  function use(route,field,paged){
    const entry=read(route,field,paged);
    visible.add(entry);
    return entry;
  }
  function footer(entry){
    if(entry.pending)return empty('正在加载…');
    if(entry.loginRequired)return '<div class="box empty" role="status">'+esc(entry.error)+button('data-music-login','重新登录','pill dark')+'</div>';
    if(entry.error)return '<div class="box empty" role="status"><span>'+esc(entry.error)+'</span>'+
      button('data-music-fetch="'+esc(entry.route)+'"','重试','pill')+'</div>';
    if(entry.more)return button('data-music-fetch="'+esc(entry.route)+'"','加载更多','pill full');
    return '';
  }
  const playing=()=>player.musicAudio&&!player.musicAudio.paused&&!player.musicAudio.ended;
  const equalizer='<span class="playingwave"><i></i><i></i><i></i></span>';
  function trackList(tracks,entry=null,limit=tracks.length){
    rows=tracks;source=entry;
    if(!rows.length)return (entry&&footer(entry))||empty('暂无歌曲');
    return '<div class="list">'+tracks.slice(0,limit).map((t,i)=>button('data-music-song="'+i+'"',
      picture(t.cover)+names(t.title,(t.artist||'')+(t.vip?' · VIP':''))+
      '<span class="playdot">'+musicIcon('play')+'</span>','song')).join('')+'</div>';
  }
  function browse(artist,rail){
    const entry=artist?use('artists','artists',true):use('featured','playlists',true);
    const items=entry.data?.[entry.field];
    if(!items?.length)return footer(entry)||empty('暂无内容');
    const body=items.slice(0,rail?10:items.length).map((item,i)=>{
      let count=Number(item.playCount);
      const stats=Number.isFinite(count)&&count>0?(count>=10000?(count/10000).toFixed(1).replace(/\.0$/,'')+systemText('万'):count)+' '+systemText('播放'):songCount(item.count);
      return button('data-music-collection="'+entry.route+'" data-item="'+i+'"',picture(item.cover,artist?'face':'sleeve-art')+
        '<b data-keep-language>'+esc(item.name)+'</b>'+(artist?'':'<small>'+esc(stats)+'</small>'),artist?'artist':'sleeve');
    }).join('');
    return '<div class="'+(rail?'rail':'grid2')+'">'+body+'</div>'+(rail?'':footer(entry));
  }
  function songCount(n){return Number.isFinite(n)?String(n)+' '+systemText('首歌曲'):'';}
  const cursorPosition=index=>'translateX('+index*100+'%)';
  function drawHome(stage){
    // Keep the selector mounted while a collection loads or the section changes.
    if(!stage.querySelector('[data-home-feed]')){
      stage.innerHTML=header('首页')+'<div class="segments"><span class="cursor" aria-hidden="true" style="transform:'+cursorPosition(section)+'"></span>'+
        ['推荐','歌单','艺人'].map((n,i)=>button('data-music-section="'+i+'"',n)).join('')+'</div><div data-home-feed></div>';
    }
    const nav=stage.querySelector('.segments');
    nav.querySelectorAll('button').forEach((item,i)=>{
      item.classList.toggle('on',i===section);
      item.setAttribute('aria-pressed',String(i===section));
    });
    if(!nav.classList.contains('is-sliding'))nav.querySelector('.cursor').style.transform=cursorPosition(section);
    stage.querySelector('[data-home-feed]').innerHTML=homeFeed();
  }
  function homeFeed(){
    if(section)return titleRow(section===1?'精选歌单':'热门艺人')+browse(section===2,false);
    const session=use('account/status');
    const auth=account();
    const daily=auth?use('daily','tracks'):null;
    const popular=!daily||daily.error||daily.data&&!daily.data.tracks.length?use('hot','tracks',true):null;
    const feed=popular||daily;
    const songs=feed.data?.tracks||[];
    const launch=songs.length?button('data-music-all',musicIcon('play')+'播放全部','more'):'';
    return '<div class="cards">'+
      tile('data-music-list="daily"','date','每日推荐',auth===false?'登录后为你推荐':'为你定制的歌曲')+
      tile('data-music-list="hot"','hot','热歌榜','大家都在听')+'</div>'+
      (session.error?footer(session):'')+(daily?.error?footer(daily):'')+
      titleRow('开始收听','<div class="line"><small>'+systemText(popular?'热歌榜':'每日推荐')+'</small>'+launch+'</div>')+
      trackList(songs,feed,3)+titleRow('精选推荐歌单',iconButton('data-music-section="1"','right','全部歌单','more'))+
      browse(false,true)+titleRow('热门艺人',iconButton('data-music-section="2"','right','全部艺人','more'))+browse(true,true);
  }
  function library(){
    const session=musicOnline()?use('account/status'):null,auth=account();
    const likes=auth?use('likes','ids'):null;
    const count=likes?.data?.ids.length;
    const top=header('音乐库')+'<div class="cards">'+
      tile('data-music-list="liked-tracks"','heart','我喜欢的音乐',auth?songCount(count)||'查看红心歌曲':'登录后同步红心')+
      tile('data-music-list="recent"','note','最近播放',songCount(recent().length))+'</div>';
    if(auth===undefined)return top+titleRow('网易云歌单')+(session?footer(session):empty('音乐服务暂不可用。'));
    if(!auth)return top+titleRow('网易云歌单')+'<div class="box empty"><span>登录后即可同步网易云歌单</span>'+
      button('data-music-login','登录网易云','pill dark')+'</div>';
    const groups=use('playlists');
    const content=titleRow('网易云歌单',button('data-music-refresh',musicIcon('renew')+'刷新','more'));
    if(!groups.data)return top+content+footer(groups);
    let body='';
    for(const [key,label] of [['created','我创建的'],['collected','我收藏的']]){
      const entries=groups.data[key];
      if(!entries.length)continue;
      body+='<small class="group-label">'+systemText(label)+' · '+entries.length+'</small><div class="list">'+entries.map((item,i)=>
        button('data-music-collection="'+key+'" data-item="'+i+'"',picture(item.cover)+names(item.name,songCount(item.count))+musicIcon('right'),'song')).join('')+'</div>';
    }
    return top+content+(body||empty('暂无歌单'));
  }
  function find(){
    const field='<form class="find" data-music-search>'+musicIcon('search')+
      '<input name="q" type="search" maxlength="120" autocomplete="off" value="'+esc(keyword)+'" aria-label="歌曲或歌手" placeholder="搜索歌曲或歌手" required>'+
      '<button type="submit" class="more">搜索</button></form>';
    const entry=search?use('search?q='+encodeURIComponent(search),'tracks'):use('hot','tracks',true);
    const tracks=entry.data?.tracks||[];
    const artists=[...new Set(tracks.map(t=>t.artist).filter(Boolean))].slice(0,4);
    const suggestions=!search&&artists.length?titleRow('试试搜索')+'<div class="tags">'+artists.map(artist=>
      button('data-music-keyword="'+esc(artist)+'" data-keep-language',esc(artist),'pill')).join('')+'</div>':'';
    return header('搜索')+field+suggestions+titleRow(search?'单曲':'热门单曲')+trackList(tracks,entry)+(tracks.length?footer(entry):'');
  }
  function collection(){
    const {route,kind,title}=detail;
    const entry=kind==='recent'?null:use(route,'tracks',kind!=='daily');
    const tracks=entry?entry.data?.tracks||[]:recent().map(resolveRecent);
    return header(kind==='artist'||kind==='tracks'?title:systemText(title))+titleRow(kind==='recent'?'仅当前设备':'单曲',tracks.length?button('data-music-all',musicIcon('play')+'播放全部','more'):'')+
      trackList(tracks,entry)+(entry&&tracks.length?footer(entry):'');
  }
  function login(){
    return header('网易云账号')+'<div class="box login" data-music-account><span class="profile-note" hidden>'+musicIcon('person')+'</span><h2 data-qr-heading>扫码登录</h2>'+
      '<div data-music-qr role="status">正在检查登录状态…</div>'+
      '<button type="button" class="pill dark" data-qr-login hidden>网易云扫码登录</button>'+
      '<button type="button" class="pill dark" data-open-library hidden>查看我的歌单</button>'+
      '<button type="button" class="pill" data-qr-logout hidden>退出登录</button></div>';
  }
  function screen(){
    return '<div class="snow-music"><div class="stage"></div><div class="bar"><nav class="music-nav" aria-label="听歌导航"><div class="links music-glass">'+
      '<span class="cursor" aria-hidden="true" style="transform:translateX('+tabs.findIndex(([id])=>id===tab)*100+'%)"></span>'+
      tabs.map(([id,label,key])=>iconButton('data-music-tab="'+id+'"',key,label,'')).join('')+
      '</div></nav></div><div class="note" role="status"></div></div>';
  }
  function offsets(stage){
    return {top:stage.scrollTop,rails:[...stage.querySelectorAll('.rail')].map(el=>el.scrollLeft)};
  }
  function draw(reset=false,dir=0){
    const root=active();
    if(!root)return;
    const stage=root.querySelector('.stage');
    const position=reset?null:scroll||offsets(stage);
    const focused=stage.querySelector('.find input:focus');
    const from=focused?.selectionStart,to=focused?.selectionEnd;
    if(tab==='account'&&accountPage&&stage.contains(accountPage))return;
    dispose(!reset&&!dir);
    visible=new Set();rows=[];source=null;delete stage.dataset.playback;
    if(detail)stage.innerHTML=collection();
    else if(tab==='player')stage.innerHTML=musicPlayer();
    else if(tab==='library')stage.innerHTML=library();
    else if(!musicOnline())stage.innerHTML=header(tabs.find(([id])=>id===tab)[1])+empty('音乐服务暂不可用。');
    else if(tab==='home')drawHome(stage);
    else stage.innerHTML=({search:find,account:login})[tab]();
    stage.classList.toggle('is-player',tab==='player'&&!detail);
    if(focused&&!reset){
      const input=stage.querySelector('.find input');
      input?.focus({preventScroll:true});input?.setSelectionRange(from,to);
    }
    root.querySelectorAll('[data-music-tab]').forEach(el=>{
      const on=el.dataset.musicTab===tab;
      el.classList.toggle('on',on);
      if(on)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
    });
    const links=root.querySelector('.links');
    if(!links.classList.contains('is-sliding'))links.querySelector('.cursor').style.transform=cursorPosition(tabs.findIndex(([id])=>id===tab));
    if(dir)slide(stage,dir*14,0);
    accountPage=stage.querySelector('[data-music-account]');
    if(accountPage)unmountAccount=setupNeteaseAccount(accountPage);
    if(tab==='player'){
      updateMusicLike();
      const track=musicTracks()[player.musicIndex];
      if(track?.originalId&&musicOnline())applyNeteaseLyrics(track);
    }
    localizeUI(root);
    updateMusic();
    stage.scrollTop=position?.top||0;
    stage.querySelectorAll('.rail').forEach((el,i)=>{el.scrollLeft=position?.rails[i]||0;});
    scroll=null;
  }
  function dispose(keepGesture=false){
    if(!keepGesture)finishSwipe();
    clearTimeout(hold?.timer);hold=null;
    cancelAnimationFrame(requestFrame);
    unmountAccount?.();unmountAccount=null;accountPage=null;
  }
  function change(next,item=null,remember=false){
    const stage=active()?.querySelector('.stage');
    backTo=remember?{tab,section,detail,backTo,scroll:stage?offsets(stage):scroll}:null;
    const dir=tabs.findIndex(([id])=>id===next)-tabs.findIndex(([id])=>id===tab);
    tab=next;detail=item;scroll=null;
    draw(true,Math.sign(dir)||1);
  }
  function back(){
    if(tab==='player'&&(!backTo||backTo.fromChat)&&returnToMusicChat())return true;
    if(!backTo){
      if(detail||tab!=='home'||section){section=0;change('home');return true;}
      return false;
    }
    ({tab,detail,section,scroll,backTo}=backTo);loginReturn=false;
    draw(false,-1);
    return true;
  }
  function openPlayer(){
    if(tab!=='player')change('player',null,true);
    if(backTo)backTo.fromChat=route.page==='chat'&&route.roleId===player.musicInviteRole;
    player.musicMinimized=true;
    go('听歌');
    player.musicMinimized=false;
  }
  function invalidateLikes(){
    for(const key of ['likes','liked-tracks','playlists'])catalog.delete(key);
  }
  function session(loggedIn,changed=false){
    changed=changed||account()!==undefined&&account()!==loggedIn;
    if(changed||!loggedIn)expired=false;
    if(changed||account()!==loggedIn){
      catalog.clear();musicLibraryApi.likedSongs=undefined;
      if(changed&&musicTracks().some(t=>t.originalId)){
        stopMusic();player.neteaseQueue=[];player.sharedMusicQueue=[];player.musicIndex=0;player.musicStatus='';
        // Logout or QR confirmation can finish after the user returns to the desktop.
        if(route.page==='home')updateMusic();
      }
      if(changed){keyword=search='';detail=backTo=scroll=null;musicShareApi.musicShareEpoch++;}
    }
    catalog.set('account/status',{route:'account/status',data:{loggedIn}});
    if(changed&&loggedIn&&tab==='account'&&loginReturn){
      loginReturn=false;
      change('library');
    }else if(changed&&active()&&tab!=='account')draw(true);
  }
  let loginReturn=false;
  function openLogin(){
    loginReturn=tab==='library';
    change('account',null,true);
  }
  function update(){
    const root=active();
    if(!root)return;
    const stage=root.querySelector('.stage'),bar=root.querySelector('.bar');
    const track=musicTracks()[player.musicIndex],show=track&&tab!=='player'&&tab!=='account';
    const play=Boolean(playing());
    let mini=bar.querySelector('.music-mini');
    stage.classList.toggle('miniOn',Boolean(show));
    if(!show){if(mini&&swipe?.surface===mini)finishSwipe();mini?.remove();mini=null;}
    if(show&&(!mini||track!==miniTrack||miniRole!==player.musicInviteRole)){
      const invited=state.roles.find(r=>r.id===player.musicInviteRole);
      const info=invited?(systemLocale()==='en'?'Listening with '+name(invited):'正在与'+name(invited)+'一起听'):track.artist;
      const fresh=!mini;
      if(fresh){mini=document.createElement('div');mini.className='mini music-mini music-glass';bar.prepend(mini);}
      mini.innerHTML=button('data-music-expand',picture(track.cover)+names(track.title,info),'line')+
        iconButton('data-music="play"','play','播放')+iconButton('data-music="next"','next','下一曲')+
        iconButton('data-music-panel="queue"','queue','播放列表')+'<span class="trackline"><i></i></span>';
      miniTrack=track;miniRole=player.musicInviteRole;
      localizeUI(mini);
      if(fresh)slide(mini,0,20);else slide(mini.querySelector('.line'),0,5);
    }
    if(mini){
      const p=mini.querySelector('[data-music="play"]');
      if(p.dataset.playing!==String(play)){
        p.dataset.playing=String(play);
        p.setAttribute('aria-label',systemText(play?'暂停':'播放'));
        p.innerHTML=musicIcon(play?'pause':'play');
        animate(p.firstElementChild,[{transform:'scale(.7)'},{transform:'scale(1)'}]);
      }
      const ratio=player.musicAudio?.duration?player.musicAudio.currentTime/player.musicAudio.duration:0;
      mini.querySelector('i').style.width=Math.min(100,ratio*100)+'%';
    }
    const current=track?rows.findIndex(t=>keyOf(t)===keyOf(track)):-1;
    const status=current+':'+play;
    if(stage.dataset.playback!==status){
      stage.dataset.playback=status;
      for(const el of stage.querySelectorAll('[data-music-song]')){
        const on=Number(el.dataset.musicSong)===current,dot=el.querySelector('.playdot');
        el.classList.toggle('live',on&&play);dot.classList.toggle('now',on);
        dot.innerHTML=on&&play?equalizer:musicIcon('play');
        if(on&&play)animate(dot,[{transform:'scale(.7)'},{transform:'scale(1.05)'},{transform:'scale(1)'}]);
      }
    }
  }
  function makeQueue(tracks,entry){
    const queue=tracks.slice();
    if(entry?.paged){
      queue.sourceEntry=entry;
      let taken=queue.length;
      queue.extend=async()=>{
        if(taken>=entry.data.tracks.length&&entry.more)await fetchEntry(entry);
        if(musicTracks()!==queue)return false;
        if(entry.error){message('加载更多歌曲失败');return false;}
        const rest=entry.data.tracks.slice(taken);
        if(!rest.length&&entry.more){
          message(voiceAddressText('这几页没有可用歌曲，点下一曲继续查找。','No available songs on these pages. Tap Next to keep looking.'));
          return false;
        }
        queue.splice(queue.length-(queue.tail||0),0,...rest);
        taken+=rest.length;
        return true;
      };
    }
    return queue;
  }
  function selectSong(index,tracks=rows,entry=source){
    if(!tracks[index])return;
    player.sharedMusicQueue=[];
    player.neteaseQueue=makeQueue(tracks,entry);
    void performMusicAction('track',index);
  }
  function put(song,mode){
    const queue=musicTracks();
    if(!queue.length){
      player.neteaseQueue=[song];player.musicIndex=0;
      if(mode==='now')selectSong(0,[song],null);
      else updateMusic();
      return;
    }
    if(!player.neteaseQueue.length&&!player.sharedMusicQueue.length)player.sharedMusicQueue=queue;
    if(mode==='end'){
      queue.push(song);
      queue.tail=(queue.tail||0)+1;
      message('已加入播放队列');
    }else{
      queue.splice(player.musicIndex+1,0,song);
      queue.priority=(queue.priority||0)+1;
      if(player.musicAudio)player.musicAudio.loop=false;
      if(mode==='now')void performMusicAction('next');
      else message('已设为下一首');
    }
  }
  function bindSheet(dialog){
    const handle=dialog.querySelector('.sheet-handle');
    const entrance=animate(dialog,[{transform:'translateY(100%)'},{transform:'none'}],285);
    let closing=false,start=0,dy=0,pressedAt=0;
    function close(){
      if(closing||dialog.inert)return;
      closing=true;
      const animation=animate(dialog,[{transform:getComputedStyle(dialog).transform},{transform:'translateY(104%)'}],205);
      if(animation)animation.finished.finally(()=>dialog.close()).catch(()=>{});
      else dialog.close();
    }
    dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
    dialog.addEventListener('click',e=>{
      if(e.target.closest('.sheet-close')){e.preventDefault();close();}
      if(e.target===dialog&&e.clientY<dialog.getBoundingClientRect().top)close();
    });
    handle.onpointerdown=e=>{
      entrance?.finish();
      start=e.clientY;dy=0;pressedAt=performance.now();handle.setPointerCapture(e.pointerId);
    };
    handle.onpointermove=e=>{
      if(!handle.hasPointerCapture(e.pointerId))return;
      dy=Math.max(0,e.clientY-start);
      dialog.style.transform='translateY('+dy+'px)';
    };
    handle.onpointerup=()=>{
      if(dy>Math.min(80,dialog.offsetHeight*.28)||dy>28&&performance.now()-pressedAt<dy*2)close();
      else{
        dialog.style.transform='';
        animate(dialog,[{transform:'translateY('+dy+'px)'},{transform:'none'}]);
      }
    };
    handle.onpointercancel=()=>{dialog.style.transform='';};
    return close;
  }
  function songOptions(song){
    if(!song||document.querySelector('dialog.music-panel[open]'))return;
    const sheet=document.createElement('dialog');
    sheet.className='message-dialog music-panel music-comment-sheet music-options';
    sheet.setAttribute('aria-label',song.title);
    sheet.innerHTML='<div class="sheet-handle"></div><div class="sheet-header music-comment-head"><h2 data-keep-language>'+esc(song.title)+'</h2>'+
      button('aria-label="关闭"','×','sheet-close')+'</div><div class="music-comment-scroll">'+
      [['next','qnext','下一首播放'],['end','qadd','加入播放队列'],['now','play','立即插播']].map(([id,k,label])=>
        button('data-music-put="'+id+'"',musicIcon(k)+label,'music-option')).join('')+
      button('data-share-song',musicIcon('send')+voiceAddressText('分享歌曲','Share song'),'music-option')+'</div>';
    showTemporaryDialog(sheet,true);
    const close=bindSheet(sheet);
    sheet.addEventListener('click',e=>{
      if(e.target.closest('[data-share-song]')){
        sheet.close();
        openMusicShare(song);
        return;
      }
      const choice=e.target.closest('[data-music-put]');
      if(!choice||choice.disabled)return;
      sheet.querySelectorAll('[data-music-put]').forEach(el=>{el.disabled=true;});
      close();put(song,choice.dataset.musicPut);
    });
  }
  let swipe=null,ignoreSwipeClick=false;
  view.addEventListener('pointerdown',event=>{
    ignoreSwipeClick=false;
    if(swipe)finishSwipe();
    if(!event.isPrimary||event.button!==0)return;
    const surface=event.target.closest('.snow-music :is(.music-mini,.segments,.links)');
    if(!surface)return;
    const cursor=surface.querySelector('.cursor');
    const buttons=cursor&&surface.querySelectorAll('button');
    const first=buttons?.[0].getBoundingClientRect();
    swipe={surface,cursor,buttons,first,id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  view.addEventListener('pointermove',event=>{
    if(!swipe||swipe.id!==event.pointerId)return;
    const {surface,cursor,buttons,first,x,y}=swipe;
    const dx=event.clientX-x,dy=event.clientY-y;
    if(!swipe.dragging){
      if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
      if(Math.abs(dx)<Math.abs(dy)*1.25){finishSwipe();return;}
      surface.setPointerCapture(event.pointerId);
      swipe.dragging=true;
      surface.classList.add('is-sliding');
    }
    if(cursor){
      const position=Math.max(0,Math.min(buttons.length-1,(event.clientX-first.left)/first.width-.5));
      swipe.destination=Math.round(position);
      cursor.style.transform=cursorPosition(position);
    }else{
      surface.style.transform='translateX('+Math.max(-52,Math.min(52,dx*.45))+'px)';
    }
  });
  function finishSwipe(event){
    if(!swipe||event&&event.pointerId!==swipe.id)return;
    const {surface,cursor,buttons,destination,dragging,id,x,y}=swipe;
    swipe=null;
    if(!dragging)return;
    if(surface.hasPointerCapture(id))surface.releasePointerCapture(id);
    surface.classList.remove('is-sliding');
    const commit=event?.type==='pointerup'&&surface.isConnected;
    ignoreSwipeClick=commit;
    if(cursor){
      const selected=surface.querySelector('button.on');
      const next=commit?buttons[destination]:selected;
      cursor.style.transform=cursorPosition(Array.prototype.indexOf.call(buttons,next));
      if(next&&next!==selected)action(next);
    }else{
      surface.style.transform='';
      if(!commit)return;
      const dx=event.clientX-x;
      if(Math.abs(dx)>=40&&Math.abs(dx)>Math.abs(event.clientY-y)*1.25)void performMusicAction(dx<0?'next':'prev');
    }
  }
  view.addEventListener('pointerup',finishSwipe);
  view.addEventListener('pointercancel',finishSwipe);
  view.addEventListener('lostpointercapture',event=>{
    if(event.target===swipe?.surface)finishSwipe(event);
  });
  view.addEventListener('click',event=>{
    if(!ignoreSwipeClick||!event.detail||!event.target.closest('.snow-music'))return;
    ignoreSwipeClick=false;
    event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  view.addEventListener('pointerdown',e=>{
    const row=e.target.closest('[data-music-song]');
    if(!row||e.button!==0)return;
    const song=rows[Number(row.dataset.musicSong)];
    hold={x:e.clientX,y:e.clientY,timer:setTimeout(()=>{if(row.isConnected)songOptions(song);},500)};
  });
  function cancelHold(){clearTimeout(hold?.timer);hold=null;}
  view.addEventListener('pointermove',e=>{if(hold&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>9)cancelHold();});
  for(const type of ['pointerup','pointercancel','pointerleave'])view.addEventListener(type,cancelHold);
  view.addEventListener('contextmenu',e=>{
    const row=e.target.closest('[data-music-song]');
    if(row){e.preventDefault();cancelHold();songOptions(rows[Number(row.dataset.musicSong)]);}
  });
  view.addEventListener('input',e=>{if(e.target.matches('[data-music-search] input'))keyword=e.target.value;});
  view.addEventListener('submit',e=>{
    if(!e.target.matches('[data-music-search]'))return;
    e.preventDefault();
    const q=e.target.elements.q.value.trim();
    if(!q)return;
    catalog.delete('search?q='+encodeURIComponent(search));
    keyword=search=q;
    draw(true);
  });
  function action(el){
    const d=el.dataset;
    if(d.musicTab){
      if(d.musicTab===tab&&!detail)return;
      loginReturn=false;
      change(d.musicTab);
    }else if(el.hasAttribute('data-open-library')){
      change('library');
    }else if(d.musicKeyword){
      const form=el.closest('.stage').querySelector('[data-music-search]');
      form.elements.q.value=d.musicKeyword;
      form.requestSubmit();
    }else if(el.hasAttribute('data-music-back')){
      navigateBack();
    }else if(el.hasAttribute('data-music-login')){
      openLogin();
    }else if(el.hasAttribute('data-music-expand')){
      change('player',null,true);
    }else if(el.hasAttribute('data-music-leave')){
      musicShareApi.musicShareEpoch++;
      player.musicInviteRole='';player.musicStatus='';
      draw();message('已结束一起听');
    }else if(d.musicSection!==undefined){
      const prev=section;
      section=Number(d.musicSection);
      if(section!==prev){
        draw(true);
        slide(active()?.querySelector('[data-home-feed]'),Math.sign(section-prev)*14,0);
      }
    }else if(d.musicList){
      const kind=d.musicList;
      if(kind!=='recent'&&kind!=='hot'&&(!account()||expired)){openLogin();return;}
      const title={daily:'每日推荐',hot:'热歌榜','liked-tracks':'我喜欢的音乐',recent:'最近播放'}[kind];
      change(tab,{kind,title,route:kind},true);
    }else if(d.musicCollection){
      const key=d.musicCollection,artist=key==='artists';
      const entry=catalog.get(['created','collected'].includes(key)?'playlists':key);
      const item=entry?.data?.[key==='featured'?'playlists':key]?.[Number(d.item)];
      if(!item)return;
      const kind=artist?'artist':'tracks';
      change(tab,{kind,title:item.name,route:kind+'?id='+encodeURIComponent(item.id)},true);
    }else if(d.musicFetch){
      const entry=catalog.get(d.musicFetch);
      if(entry&&!entry.pending){fetchEntry(entry);draw();}
    }else if(el.hasAttribute('data-music-refresh')){
      invalidateLikes();musicLibraryApi.likedSongs=undefined;catalog.delete('account/status');draw();
    }else if(el.hasAttribute('data-music-all')||d.musicSong!==undefined){
      if(!document.querySelector('dialog.music-panel[open]'))selectSong(Number(d.musicSong||0));
    }
  }
  return {screen,draw,update,record,bindSheet,back,openPlayer,session,invalidateLikes,action,expired:()=>expired,
    trackChanged(){if(tab==='player')draw();else updateMusic();},
    // Navigation has already changed the global page, but the outgoing view is still mounted.
    beforeRender(){scroll=offsets(view.querySelector('.snow-music .stage'));dispose();},
    showStatus(){if(tab!=='player')message(player.musicStatus);}};
})();

  return {musicApp};
}
