// The subscription belongs to one visit. Account-checked push links live for the whole page.
function createAccountPush({tr,icon,header,sheet,placeholder,view,systemLocale,request,
    isActive,hasRole,hasPendingSave,chatComposerBusy,showMessageCard,go}){
  let pushState,linksStarted=false;
  function leave(){pushState=undefined;}
  function help(){
    return sheet(tr('关于通知','About notifications'),'<p>'+
      tr('仅为当前账号在本机浏览器开启。你可以先选择通知类型，开启后修改会自动保存。','Enable push for this account and browser only. Choose categories before enabling. Changes save automatically once enabled.')+
      '</p><p>'+tr('关闭页面后，系统推送服务仍可转发已有动态。开启通知不会在后台调用模型。','Your device can receive updates even with the page closed. Enabling notifications does not run the model in the background.')+
      '</p><p>'+tr('私聊包含角色主动消息。声音和振动取决于系统与勿扰设置。若收不到通知，请检查系统权限并发送测试通知。','Private chat includes proactive messages. Sound and vibration depend on system and Focus settings. Check permissions and send a test if alerts do not arrive.')+'</p>');
  }
  const pushTypes={chat:['私聊','Private chat'],call:['语音来电','Voice calls']};
  function selectedPushTypes(types){
    return [...(types.includes('chat')||types.includes('proactive')?['chat','proactive']:[]),...(types.includes('call')?['call']:[])];
  }
  const pushDevice=()=>({language:systemLocale(),zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'});
  function pushBlock(){
    const ios=/iP(ad|hone|od)/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;
    if(ios&&!navigator.standalone&&!matchMedia('(display-mode: standalone)').matches)
      return tr('请在 Safari 中点「分享」→「添加到主屏幕」，再从主屏幕打开 Snow Phone 开启通知。','In Safari, tap Share → Add to Home Screen. Open Snow Phone from the Home Screen to enable notifications.');
    if(!window.isSecureContext||!navigator.serviceWorker||!window.PushManager||!window.Notification?.requestPermission||!crypto.subtle)
      return tr('当前环境不支持后台推送，请用支持通知的浏览器通过 HTTPS 打开。','Push is unavailable here. Open this site over HTTPS in a browser that supports notifications.');
    if(Notification.permission==='denied')
      return tr('通知权限已被拒绝。请在系统或浏览器的站点设置中允许通知，再重新检查。','Permission denied. Allow notifications in your browser or system settings, then check again.');
    return '';
  }
  function pushError(error){
    return ({
      push_invalid:tr('订阅或设置无效，请重新检查。','Invalid subscription or settings. Check again.'),
      push_missing:tr('没有找到此设备的订阅，请重新开启。','No subscription found. Enable notifications again.'),
      push_expired:tr('订阅已失效，请重新连接。','Subscription expired. Reconnect this device.'),
      push_unavailable:tr('推送服务暂不可用，请稍后重试。','The push service is unavailable. Try again later.'),
      push_rate_limit:tr('操作过于频繁，请稍后重试。','Too many requests. Please try again later.'),
      push_permission:tr('未获得通知权限，可再次开启。','Permission was not granted. Try enabling notifications again.')
    })[error.message]||tr('操作未确认，请检查网络后重试。','Could not confirm this change. Check your connection and try again.');
  }
  const vapidKey=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  async function matchingPush(subscription,id){
    if(!subscription||!id)return false;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(subscription.endpoint));
    return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')===id;
  }
  async function localPush(){
    const registration=await navigator.serviceWorker?.getRegistration('/');
    return registration?.pushManager?.getSubscription();
  }
  async function load(isCurrent){
    const data=await request({action:'state'});
    const state={...data,blocked:pushBlock(),connected:false,busy:false};
    if(data.enabled&&!state.blocked&&Notification.permission==='granted'){
      try{
        const sub=await localPush();
        state.connected=await matchingPush(sub,data.subscriptionId)&&(!sub.expirationTime||sub.expirationTime>Date.now());
      }catch{/* A missing local subscription can be reconnected explicitly. */}
    }
    state.preferences={...data.preferences,...pushDevice(),types:selectedPushTypes(data.preferences.types)};
    if(isCurrent()&&state.connected&&(data.preferences.types.join()!==state.preferences.types.join()||data.preferences.zone!==state.preferences.zone||data.preferences.language!==state.preferences.language)){
      try{await request({action:'save',preferences:state.preferences});}
      catch(error){state.error=pushError(error);state.retry='save';}
    }
    if(isCurrent())pushState=state;
  }
  async function subscribePush(state){
    // Permission must be requested directly from the user's enable gesture.
    if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw Error('push_permission');
    if(state!==pushState)return;
    const worker=navigator.serviceWorker;
    const registration=await worker.register('/snow-phone-push.js',{scope:'/'});
    if(!registration.active){
      let timer;
      try{
        await Promise.race([worker.ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('push_unavailable')),15000);})]);
      }finally{clearTimeout(timer);}
    }
    if(state!==pushState)return;
    const manager=registration.pushManager,key=vapidKey(state.publicKey);
    let sub=await manager.getSubscription();
    const previous=sub?.options?.applicationServerKey;
    if(sub&&(!state.enabled||sub.expirationTime&&sub.expirationTime<=Date.now()||
        previous&&(previous.byteLength!==key.length||new Uint8Array(previous).some((v,i)=>key[i]!==v)))){
      await sub.unsubscribe();
      sub=null;
    }
    if(state!==pushState)return;
    sub??=await manager.subscribe({userVisibleOnly:true,applicationServerKey:key});
    return sub.toJSON();
  }
  async function pushAction(action,preferences){
    const state=pushState;
    if(!state||state.busy)return;
    const desired={...(preferences||state.preferences),...pushDevice()};
    state.busy=true;
    state.error=state.status=state.retry='';
    const body={action};
    if(action==='enable'||action==='save')body.preferences=desired;
    try{
      const subscription=action==='enable'?subscribePush(state):undefined;
      updatePushView();
      if(subscription){
        body.subscription=await subscription;
        if(!body.subscription||state!==pushState)return;
      }
      const result=await request(body);
      if(action==='disable'){
        await window.snowDismissNotifications?.();
        try{
          const sub=await localPush();
          if(await matchingPush(sub,state.subscriptionId))await sub.unsubscribe();
        }catch{/* Server delivery is already disabled. */}
      }
      if(state!==pushState)return;
      Object.assign(state,result,{connected:result.enabled,preferences:{...result.preferences,...pushDevice()}});
      if(action==='test'&&result.test==='accepted')
        state.status=tr('推送服务已接受测试请求，请查看系统通知。','The push service accepted the test. Check your system notifications.');
    }catch(error){
      if(state!==pushState)return;
      state.blocked=pushBlock();
      state.error=pushError(error);
      state.retry=action;
      state.retryPreferences=desired;
      if(['push_missing','push_expired'].includes(error.message)){
        state.enabled=false;
        state.connected=false;
        state.retry='';
      }
    }finally{
      state.busy=false;
      if(state===pushState)updatePushView();
    }
  }
  function changePushPreference(key){
    if(!pushState||pushState.busy)return;
    const next={...pushState.preferences};
    if(Object.hasOwn(pushTypes,key)){
      const group=key==='chat'?['chat','proactive']:[key];
      next.types=selectedPushTypes(next.types.includes(key)?next.types.filter(type=>!group.includes(type)):[...next.types,...group]);
    }else next[key]=!next[key];
    if(pushState.connected)void pushAction('save',next);
    else{
      pushState.preferences=next;
      pushState.error=pushState.retry='';
      updatePushView();
    }
  }
  function notifications(){
    const top=header('notifications');
    if(!pushState)return top+placeholder();
    const {enabled,connected,blocked,preferences:p,busy,status,error,retry}=pushState;
    const disabled=condition=>busy||condition?' disabled':'';
    const row=(key,label,on,lock=false)=>'<button type="button" role="switch" aria-checked="'+on+'" data-push-pref="'+key+'"'+
      disabled(lock||blocked)+'><span>'+label+'</span><i aria-hidden="true"></i></button>';
    const action=(key,label)=>'<button type="button" data-push-action="'+key+'"'+disabled()+'>'+label+'</button>';
    const prompt=blocked||(enabled&&!connected?tr('本机订阅已断开，请重新连接。','This subscription is disconnected. Reconnect to receive notifications.'):
      connected?tr('关闭页面后也可接收通知。','Notifications can arrive even when the page is closed.'):
        tr('选好通知类型后开启。系统会请求通知权限，关闭页面后也可接收。','Choose what to receive before enabling. Allow notifications to receive them even when the page is closed.'));
    return top+'<div class="sp-push" data-keep-language aria-busy="'+busy+'">'+
      '<section><div class="sp-push-list"><button type="button" role="switch" aria-checked="'+enabled+'" data-push-action="'+(enabled?'disable':'enable')+'"'+
      disabled(!enabled&&blocked)+'><strong>'+tr('本机通知','Notifications on this device')+'</strong><i aria-hidden="true"></i></button>'+
      '<button type="button" data-card-preview>'+tr('预览消息卡片','Preview message card')+'</button>'+
      (connected?action('test',tr('发送测试通知','Send a test notification')):enabled&&!blocked?action('enable',tr('重新连接','Reconnect')):'')+
      '</div><p'+(blocked||enabled&&!connected?' class="sp-push-warn"':'')+'>'+prompt+'</p>'+
      (blocked?'<button type="button" data-hub-reload>'+icon('reload')+tr('重新检查','Check again')+'</button>':'')+'</section>'+
      '<section><h2>'+tr('通知类型','Notification types')+'</h2><div class="sp-push-list">'+
      Object.entries(pushTypes).map(([key,label])=>row(key,tr(...label),p.types.includes(key))).join('')+'</div>'+
      (!p.types.length?'<p>'+tr('尚未选择通知类型，当前仅可发送测试通知。','No notification types selected. Only tests will arrive.')+'</p>':'')+
      '</section><section><h2>'+tr('提醒方式','Alert options')+'</h2><div class="sp-push-list">'+
      row('sound',tr('声音','Sound'),p.sound)+row('vibrate',tr('振动','Vibration'),p.sound&&p.vibrate,!p.sound)+
      row('preview',tr('内容预览','Show previews'),p.preview)+'</div><p>'+
      (p.sound?tr('声音和振动以系统设置为准。','Sound and vibration depend on system settings.'):
        tr('关闭声音时，振动也会暂停。','Turning off sound also pauses vibration.'))+' '+
      tr('开启预览后，锁屏上可能显示消息内容。','Previews may show message content on your lock screen.')+'</p>'+
      '</section>'+
      '<div role="status" aria-live="polite">'+(busy?tr('正在处理…','Working…'):error&&!blocked?
        '<span>'+error+'</span>'+(retry?action('retry',tr('重试','Retry')):''):status||'')+'</div></div>';
  }
  function updatePushView(){
    if(!isActive())return;
    const target=document.activeElement?.closest('.sp-push button');
    const key=target?.dataset.pushPref,action=target?.dataset.pushAction;
    const top=view.scrollTop;
    view.innerHTML=notifications();
    view.scrollTop=top;
    if(key||action)view.querySelector(key?'[data-push-pref="'+key+'"]':'[data-push-action="'+action+'"]')?.focus({preventScroll:true});
  }
  function openPushTarget(data){
    const account=document.querySelector('meta[name=snow-account]')?.content;
    if(!account||data?.type!=='snow-push-open'||data.account!==account||
        typeof data.category!=='string'||!(['test','proactive','calendar','moments','diary','plugin'].includes(data.category)||Object.hasOwn(pushTypes,data.category)))return;
    openAlert(data.category,data.role);
  }
  function openAlert(category,role){
    if(chatComposerBusy()||document.querySelector('dialog[open],.voice-call')||hasPendingSave()||pushState?.busy||
        [...view.querySelectorAll('textarea,input:not([type=hidden])')].some(el=>el.value!==el.defaultValue))return;
    if(['chat','proactive','call','diary'].includes(category)){
      if(typeof role==='string'&&hasRole(role))go('chat',role);
      else go('messages');
    }else go(({calendar:'日历',moments:'feed',plugin:'plugins',test:'notifications'})[category]);
    return true;
  }
  function startPushLinks(){
    if(linksStarted)return;
    linksStarted=true;
    const readHash=()=>{
      if(!location.hash.startsWith('#snow-push='))return;
      const value=location.hash.slice('#snow-push='.length);
      history.replaceState(history.state,'',location.pathname+location.search);
      if(value.length>4096)return;
      let data;
      try{data=JSON.parse(decodeURIComponent(value));}catch{return;}
      openPushTarget(data);
    };
    navigator.serviceWorker?.addEventListener('message',event=>{
      if(event.origin===location.origin)openPushTarget(event.data);
    });
    window.addEventListener('hashchange',readHash);
    readHash();
  }
  function click(b){
    if(b.matches('[data-card-preview]'))showMessageCard();
    if(b.dataset.pushPref)changePushPreference(b.dataset.pushPref);
    if(b.dataset.pushAction&&pushState){
      if(b.dataset.pushAction==='retry')void pushAction(pushState.retry,pushState.retryPreferences);
      else void pushAction(b.dataset.pushAction);
    }
  }
  return {notifications,help,load,leave,click,startPushLinks,openAlert};
}
