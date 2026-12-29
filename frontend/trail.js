function createTrail({state,systemLocale,route,view,esc,role,name,heading,hasForegroundTools,toolBindingApi,
    appToolGranted,restoreAppToolBinding,modelClient,voiceAddressText,render,go}){
// Only server receipts populate this cache. Reloading or opening another device
// reads the same role-bound match and never repeats an unconfirmed move.
const trailGames=new Map();
let trailTimer,trailBusy=false;
function canInviteTrail(message){
  return Boolean(message?.author==='user'&&!message.revoked&&message.turnId&&message.role===route.roleId&&
    state.settings.behavior4===true&&appToolGranted.get('game.play')>Date.now()&&route.page==='chat'&&!document.hidden&&
    !/玩具|\btoys?\b|(?<!要)不要|不用|不想|不玩|不约|别(?:再|玩|发|邀请|叫|来|打|开)|取消|拒绝|退出|别了|算了|请勿|不许|不准|先不|不了|没兴趣|\b(?:do not|don['’]t|never|stop|decline|no thanks|no games?|not now|not interested|quit)\b/i.test(message.text));
}
async function trailRequest(action,reference=toolBindingApi.appToolBinding,signal=AbortSignal.timeout(8000)){
  const check=()=>{
    signal.throwIfAborted();
    if(!reference||route.roleId!==reference.roleRef||reference!==toolBindingApi.appToolBinding||state.settings.behavior4!==true||
      !(appToolGranted.get('game.play')>Date.now()))throw Error('tool_permission_denied');
  };
  check();
  const result=await modelClient().modelSettings('/app-tools/star-trail',{method:'POST',body:{reference,...action},signal,autoConnect:false});
  check();
  return result.game;
}
function trailActions(id){
  const t=voiceAddressText;
  return '<div class="trail-choices"><button type="button" data-trail-accept="'+esc(id)+'">'+t('加入对局','Join game')+'</button>'+
    '<button type="button" data-trail-decline="'+esc(id)+'">'+t('婉拒','Decline')+'</button></div>';
}
// One role has at most one current match. Verify every visible card with the same read.
let trailCardsQueued=false,trailRead=0;
function trailPending(){
  return '<div class="trail-choices"><button disabled type="button">'+voiceAddressText('正在核对…','Checking…')+'</button></div>';
}
document.addEventListener('visibilitychange',()=>{
  if(route.page!=='chat'||!view.querySelector('[data-trail-card]'))return;
  trailRead++;
  if(document.hidden){
    for(const card of view.querySelectorAll('[data-trail-card]'))card.innerHTML=trailPending();
  }else queueTrailCards();
});
function queueTrailCards(){
  if(trailCardsQueued)return;
  trailCardsQueued=true;
  queueMicrotask(syncTrailCards);
}
async function syncTrailCards(){
  trailCardsQueued=false;
  if(route.page!=='chat'||document.hidden)return;
  const cards=view.querySelectorAll('#thread [data-trail-card]'),id=route.roleId,epoch=toolBindingApi.appToolEpoch,t=voiceAddressText;
  if(!cards.length)return;
  const read=++trailRead;
  const current=()=>read===trailRead&&route.page==='chat'&&route.roleId===id&&epoch===toolBindingApi.appToolEpoch&&cards[0].isConnected&&!document.hidden;
  let game;
  try{
    await restoreAppToolBinding(id);
    if(!current())return;
    game=await trailRequest({action:'read'});
  }catch{
    if(!current())return;
    for(const card of cards)card.innerHTML='<button type="button" data-trail-check>'+t('核对游戏授权并重试','Check game access and retry')+'</button>';
    return;
  }
  if(!current())return;
  for(const card of cards){
    if(!game||game.id!==card.dataset.trailCard)card.textContent=t('邀请已失效','Invitation expired');
    else if(game.status==='invited')card.innerHTML=trailActions(game.id);
    else card.innerHTML='<div class="trail-choices"><button type="button" data-trail-open>'+t(game.status==='playing'?'继续游戏':'查看对局',game.status==='playing'?'Continue':'View game')+'</button></div>';
  }
}
function trailCard(row){
  if(!row.gameInvite?.id||row.author!=='char'||row.revoked||!hasForegroundTools())return '';
  queueTrailCards();
  const t=voiceAddressText;
  return '<section class="trail-card" data-trail-ui><b>✦ '+t('摘星径','Star Trail')+'</b><small>'+
    t('双人回合制 · 摘取 12 颗星，比比谁更亮。','Two players · Collect 12 stars. Highest score wins.')+'</small>'+
    '<div data-trail-card="'+esc(row.gameInvite.id)+'">'+trailPending()+'</div><small role="status"></small></section>';
}
function trailScreen(){
  const t=voiceAddressText;
  const choices=state.roles.map(c=>'<button type="button" class="soft" data-trail-role="'+esc(c.id)+'" aria-pressed="'+(c.id===route.roleId)+'">'+esc(name(c))+'</button>').join('');
  return heading(t('游戏','Games'))+'<div data-trail-ui><div class="trail-roles">'+choices+'</div><section class="trail-panel" data-trail-live>'+
    (role()?t('正在同步对局…','Syncing game…'):t('请先选择一位角色。','Choose a character to play with.'))+'</section></div>';
}
function trailBoard(game){
  const t=voiceAddressText,partner=esc(name(role())),title='<h2>✦ '+t('摘星径','Star Trail')+'</h2>';
  if(!game)return title+'<p>'+t('还没有对局。和角色聊聊想玩的游戏，收到邀请后点加入。','No game yet. Talk about playing together and join when invited.')+'</p><button type="button" data-trail-chat>'+t('去聊天','Open chat')+'</button>';
  const status=game.status,turn=game.moves.length/2;
  const label='<div data-trail-status="'+status+'" data-trail-round="'+turn+'">';
  if(status==='invited')return title+label+'<p>'+partner+t(' 邀请你玩一局。',' invited you to play.')+'</p>'+trailActions(game.id)+'</div>';
  const scores='<div class="trail-score"><span>'+t('你','You')+'<strong>'+game.user+'</strong></span><small>'+turn+' / 6</small><span>'+partner+'<strong>'+game.char+'</strong></span></div>';
  const last=game.moves.at(-1);
  const recap=last?'<small role="status">'+t('你摘得 ','You took ')+game.moves.at(-2).points+' · '+partner+t(' 在第 ',' took ')+
    (systemLocale()==='en'?last.points+' from lane '+(last.lane+1):(last.lane+1)+' 条星径摘得 '+last.points)+'</small>':'';
  const board=game.lanes.map((lane,index)=>'<button type="button" class="trail-lane" data-trail-lane="'+index+'" '+
    (lane.length?'':'disabled ')+'aria-label="'+t('星径 ','Lane ')+(index+1)+' · '+lane.join(' · ')+'"><i>'+(index+1)+'</i>'+
    (lane.length?lane.map(star=>'<span>'+star+'</span>').join(''):'—')+'</button>').join('');
  const outcome=status==='left'?t('已退出对局','Game closed'):game.user===game.char?t('平局','Draw'):
    game.user>game.char?t('你赢了！','You win!'):partner+t(' 获胜',' wins');
  return title+label+scores+recap+(status==='playing'?'<p>'+t('轮到你了。点一行摘下最左侧的金星，分数高的一方获胜。','Your turn. Tap a row to take its leftmost gold star. Highest score wins.')+'</p>'+board+
    '<button type="button" data-trail-leave>'+t('退出对局','Leave game')+'</button>':'<p>'+outcome+'</p><button type="button" data-trail-chat>'+t('返回聊天','Back to chat')+'</button>')+'</div>';
}
function trailPoll(){
  clearTimeout(trailTimer);
  if(view.querySelector('[data-trail-live]'))trailTimer=setTimeout(()=>void syncTrail(),2200);
}
async function syncTrail(){
  const panel=view.querySelector('[data-trail-live]'),id=route.roleId;
  if(!panel||!role())return;
  if(trailBusy||document.hidden){trailPoll();return;}
  trailBusy=true;
  try{
    await restoreAppToolBinding(id);
    if(!panel.isConnected||id!==route.roleId)return;
    const game=await trailRequest({action:'read'});
    if(!panel.isConnected||id!==route.roleId)return;
    const shown=panel.dataset.trailKey,key=game?game.id+'-'+game.version:'none';
    trailGames.set(id,game);
    if(shown!==key){panel.innerHTML=trailBoard(game);panel.dataset.trailKey=key;}
    if(game&&['playing','invited'].includes(game.status))trailPoll();
  }catch{
    trailGames.delete(id);
    if(panel.isConnected){
      delete panel.dataset.trailKey;
      panel.innerHTML='<p>'+voiceAddressText('无法同步，请检查连接和该角色的游戏授权。','Could not sync. Check your connection and this character’s game access.')+
        '</p><button type="button" data-trail-reload>'+voiceAddressText('重新同步','Sync again')+'</button>';
    }
  }finally{trailBusy=false;}
}
async function trailClick(button){
  const d=button.dataset,id=route.roleId;
  const target=globalThis.SnowPhoneModelClient?.accountTools?'starTrail':'游戏大厅';
  if(d.trailCheck!==undefined){await restoreAppToolBinding(id,true);if(button.isConnected&&route.roleId===id)queueTrailCards();return;}
  if(d.trailRole!==undefined){go(target,d.trailRole);return;}
  if(d.trailChat!==undefined){go('chat',id);return;}
  if(d.trailOpen!==undefined){go(target,id);return;}
  if(d.trailReload!==undefined){void syncTrail();return;}
  if(trailBusy||button.disabled||!role()||document.hidden)return;
  const inChat=route.page==='chat',panel=view.querySelector('[data-trail-live]');
  const invited=d.trailAccept??d.trailDecline;
  if(!invited&&d.trailLane===undefined&&d.trailLeave===undefined)return;
  if(inChat&&(!invited||!state.messages.some(m=>m.role===id&&m.author==='char'&&!m.revoked&&m.gameInvite?.id===invited)))return;
  trailBusy=true;
  button.disabled=true;
  clearTimeout(trailTimer);
  try{
    await restoreAppToolBinding(id);
    if(!button.isConnected||id!==route.roleId)return;
    let game=invited?await trailRequest({action:'read'}):trailGames.get(id);
    if(!button.isConnected||id!==route.roleId||document.hidden)return;
    if(!game||invited&&invited!==game.id)throw Error('game_turn_unavailable');
    if(!invited||game.status==='invited'){
      const action=d.trailLane!==undefined?'move':d.trailAccept!==undefined?'accept':'leave';
      const receipt=await trailRequest({action,id:game.id,version:game.version,...action==='move'&&{lane:Number(d.trailLane)}});
      if(id!==route.roleId||!button.isConnected)return;
      if(receipt?.id!==game.id||receipt.version!==game.version+1)throw Error('game_turn_unavailable');
      game=receipt;
    }
    trailGames.set(id,game);
    if(inChat){
      if(d.trailAccept!==undefined)go(target,id);
      else render();
    }else if(panel?.isConnected){
      panel.innerHTML=trailBoard(game);
      panel.dataset.trailKey=game.id+'-'+game.version;
    }
  }catch{
    const status=button.closest('.trail-card')?.querySelector('[role="status"]');
    if(status)status.textContent=voiceAddressText('邀请不可用，请在大厅核对。','Invitation unavailable. Check Games.');
    if(panel?.isConnected)delete panel.dataset.trailKey;
  }finally{
    button.disabled=false;
    trailBusy=false;
    if(view.querySelector('[data-trail-live]'))void syncTrail();
  }
}

  return {trailGames,canInviteTrail,trailRequest,trailCard,trailScreen,syncTrail,trailClick};
}
