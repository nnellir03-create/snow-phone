function createPhoneAccess({legacyStore,state,apps,systemText,view,esc,save,walletBalance,upcomingCalendar,hasForegroundTools,
    toolBindingApi,appToolGranted,canViewMoment,recentCharText,shopDeliveryStage},linked){
const reversePeekModes=[
  ['communication','仅允许 Char 查看通讯界面'],
  ['app','仅允许 Char 查看一个 App'],
  ['all','允许 Char 查看全部手机界面']
];
function reversePeekScope(stored=state.settings.reversePeek){
  return {
    mode:reversePeekModes.some(([id])=>id===stored?.mode)?stored.mode:'',
    app:apps.some(([id])=>id===stored?.app)?stored.app:''
  };
}
function reversePeekAllows(app,scope=reversePeekScope()){
  if(app==='桌面'||app==='设置')return scope.mode==='all';
  if(!apps.some(([id])=>id===app))return false;
  return scope.mode==='all'||(scope.mode==='communication'&&app==='通讯')||
    (scope.mode==='app'&&scope.app===app);
}
const passivePhoneApps={takeout:'外卖',peek:'查手机',shopping:'购物',worldbook:'世界书',games:'游戏大厅',toys:'玩具'};
function readPassivePhoneApp(snapshot,id,args){
  const label=Object.hasOwn(passivePhoneApps,args.app)?passivePhoneApps[args.app]:undefined;
  if(!label||Object.keys(args).length!==1||!reversePeekAllows(label)||
    !reversePeekAllows(label,reversePeekScope(snapshot.settings?.reversePeek??{})))return {status:'unavailable'};
  if(hasForegroundTools()&&['shopping','takeout'].includes(args.app)){
    if(!(appToolGranted.get(args.app+'.order')>Date.now()))return {status:'unavailable'};
  }
  const owned=order=>order?.roleId===id&&(order.role===undefined||order.role===id);
  let info;
  switch(args.app){
    case 'shopping':{
      const now=Date.now();
      const orders=(snapshot.shopping?.orders||[]).filter(order=>owned(order)&&order.recipientId==='char:'+id&&
        Number.isFinite(order.shippedAt)&&Number.isFinite(order.arrivesAt));
      info={orderStatuses:orders.slice(0,4).map(order=>['preparing','shipped','delivered'][shopDeliveryStage(order,now)])};
      break;
    }
    case 'takeout':{
      const orders=Object.values(snapshot.deliveryOrders||{}).filter(owned);
      info={orderStatuses:orders.slice(-4).map(order=>order.status)
        .filter(status=>typeof status==='string'&&Object.hasOwn(linked.orders.deliveryStatuses,status))};
      break;
    }
    case 'worldbook':{
      const books=Array.isArray(snapshot.worldbooks)?snapshot.worldbooks:[];
      const allowed=books.filter(book=>book?.enabled===true&&Array.isArray(book.roles)&&(!book.roles.length||book.roles.includes(id)));
      info={enabledBooks:allowed.length};
      break;
    }
    case 'peek':{
      const phone=snapshot.inspectedPhones?.[id]?.content;
      const summary=!phone&&legacyStore?.inspectionSummary?.(id);
      info=summary?{saved:true,photos:summary.photos,posts:summary.posts}:{saved:Boolean(phone),photos:Array.isArray(phone?.photos)?phone.photos.length:0,
        posts:Array.isArray(phone?.posts)?phone.posts.length:0};
      break;
    }
    case 'games':info=hasForegroundTools()?{implemented:true,game:'star_trail'}:{implemented:false};break;
    case 'toys':info={manualConnectionRequired:true};break;
  }
  return {status:'ok',summary:JSON.stringify(info)};
}
function authorizedPhonePreview(id){
  const scope=reversePeekScope();
  if(hasForegroundTools()&&(!state.settings.behavior4||toolBindingApi.appToolBinding?.roleRef!==id||
    !(appToolGranted.get('phone.inspect')>Date.now())))return;
  if(!scope.mode)return;
  const previews=[
    ['通讯','communications',()=>({conversation:recentCharText(id,5),
      moments:state.posts.filter(post=>canViewMoment(post,id)).slice(-3).map(post=>String(post.text||'').slice(0,140))})],
    ['日历','calendar',()=>upcomingCalendar(id).filter(e=>e.id!=='anniversary').slice(0,5).map(({date,time,title})=>({date,time,title}))],
    ['钱包','wallet',()=>({balanceCents:walletBalance()})],
    ['X 论坛','forum',()=> (state.forum?.posts||[]).slice(0,3).map(post=>String(post.text||'').slice(0,120))]
  ];
  const allowed=previews.filter(([label])=>reversePeekAllows(label,scope));
  const data=Object.fromEntries(allowed.map(([,key,read])=>[key,read()]));
  return JSON.stringify({scope:scope.mode,availableApps:allowed.map(([label])=>label),data}).slice(0,4000);
}
function reversePeekSettings(){
  const scope=reversePeekScope();
  return '<div class="reverse-peek-panel">'+reversePeekModes.map(([id,label])=>
    '<label class="reverse-peek-choice"><input type="radio" name="reversePeekMode" value="'+id+'" '+(scope.mode===id?'checked':'')+'><span>'+label+'</span></label>'
  ).join('')+'<label class="line" id="reversePeekAppField"'+(scope.mode==='app'?'':' hidden')+'>选择允许查看的 App'+
    '<select id="reversePeekApp"><option value="">选择允许查看的 App</option>'+apps.map(([id])=>
      '<option value="'+esc(id)+'" '+(scope.app===id?'selected':'')+'>'+esc(id)+'</option>'
    ).join('')+'</select></label>'+
    '<div class="row"><button type="button" class="black-pill-action" data-action="clearReversePeek">关闭授权</button></div>'+
    '<output id="reversePeekStatus" role="status">'+(scope.mode?'':'尚未授权')+'</output></div>';
}
function updateReversePeek(scope){
  state.settings.reversePeek=scope;
  save();
  const panel=view.querySelector('.reverse-peek-panel');
  panel.querySelector('#reversePeekAppField').hidden=scope.mode!=='app';
  panel.querySelector('#reversePeekApp').value=scope.app;
  for(const radio of panel.querySelectorAll('input[type=radio]'))radio.checked=radio.value===scope.mode;
  panel.querySelector('output').textContent=systemText(!scope.mode?'尚未授权':scope.mode==='app'&&!scope.app?'请先选择一个 App。':'');
}
function changePeek(t){
  if(t.name==='reversePeekMode'&&t.checked&&reversePeekModes.some(([id])=>id===t.value)){
    updateReversePeek({...reversePeekScope(),mode:t.value});
    return;
  }
  if(t.id==='reversePeekApp'&&reversePeekScope().mode==='app'){
    updateReversePeek({mode:'app',app:apps.some(([id])=>id===t.value)?t.value:''});
    return;
  }
}

  return {reversePeekAllows,passivePhoneApps,readPassivePhoneApp,authorizedPhonePreview,
    reversePeekSettings,updateReversePeek,changePeek};
}
