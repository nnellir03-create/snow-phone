/* global createAccountPlugins, createAccountPush, createAccountData */
function createAccountSettings({phoneDialogs,state,pageWrites,systemLocale,systemFontSize,route,view,esc,pic,name,
    cachedPictures,button,heading,headingAction,accountMode,modelClient,uiIcon,
    chatComposerBusy,showMessageCard,render,go,openPage,imageDataUrl}){
  const tr=(zh,en)=>systemLocale()==='en'?en:zh;
  const paths={
    menu:'M3.5 5.5h17m-17 6.5h17m-17 6.5h12',
    close:'M5 5l14 14M19 5 5 19',back:'M20 12H4m7-7-7 7 7 7',down:'m5 9 7 7 7-7',next:'m9 5 7 7-7 7',
    exit:'M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m-1-9h12m-5-5 5 5-5 5',
    keys:'M15.5 2.75a5.75 5.75 0 1 1-1.88 11.18l-2.12 2.12H9v2.5H6.5V21H3v-4.1l7.07-7.07A5.75 5.75 0 0 1 15.5 2.75Zm1.3 4.5h.01',
    tokenBill:'M5 2.5 7.3 4l2.4-1.5L12 4l2.3-1.5L16.7 4 19 2.5v19L16.7 20l-2.4 1.5L12 20l-2.3 1.5L7.3 20 5 21.5ZM9 8h6m-6 4h6m-6 4h4',
    help:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0Zm-12-3a2.65 2.65 0 1 1 4 2.3c-1.2.8-1.5 1.2-1.5 2.2m0 3.2h.01',
    person:'M16.4 7.5a4.4 4.4 0 1 1-8.8 0 4.4 4.4 0 0 1 8.8 0ZM3.5 21a8.5 6 0 0 1 17 0',
    link:'M9 15l6-6m-4-3 2-2a5 5 0 1 1 7 7l-2 2m-5 5-2 2a5 5 0 1 1-7-7l2-2',
    file:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6m-8 10v-7m-3 3 3-3 3 3',
    plugins:'M9 3H5a2 2 0 0 0-2 2v4a2.75 2.75 0 1 1 0 5.5V19a2 2 0 0 0 2 2h4a2.75 2.75 0 1 1 5.5 0H18a2 2 0 0 0 2-2v-4.5a2.75 2.75 0 1 0 0-5.5V5a2 2 0 0 0-2-2h-3.5a2.75 2.75 0 1 1-5.5 0Z',
    notifications:'M5.5 9a6.5 6.5 0 0 1 13 0v2c0 2.75 1.15 4.4 2.05 5.65A.85.85 0 0 1 19.8 18H4.2a.85.85 0 0 1-.75-1.35C4.35 15.4 5.5 13.75 5.5 11Zm4 11.5a3 3 0 0 0 5 0',
    text:'M4 5h16v4M12 5v14m-4 0h8M4 5v4',
    voice:'M3 10v4m4.5-8v12M12 3v18m4.5-14v10m4.5-7v4',
    image:'M6 3.5h12a2.5 2.5 0 0 1 2.5 2.5v12a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18V6A2.5 2.5 0 0 1 6 3.5Zm-2 13 5-5 4 4 2.5-2.5 5 5M15 8h.01',
    reload:'M20 9a8.5 8.5 0 1 0 .2 5M20 4v5h-5'
  };
  const icon=key=>paths[key]?'<svg class="sp-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[key]+'"/></svg>':uiIcon(key);
  const labels=()=>({
    data:tr('数据管理','Data management'),plugins:tr('插件','Plugins'),notifications:tr('通知','Notifications'),
    keys:tr('Keys 管理','Keys'),tokenBill:tr('Token 账单','Token usage'),
    accent:tr('主题','Theme'),
    text:tr('文字模型','Text'),voice:tr('语音模型','Voice'),image:tr('生图模型','Image')
  });
  const ctrl=(attr,label,symbol)=>'<button type="button" '+attr+' aria-label="'+label+'">'+icon(symbol)+'</button>';
  function menuButton(){
    return ctrl('class="soft icon-key heading-end" data-settings-menu aria-haspopup="dialog" aria-expanded="false"',
      tr('打开设置侧栏','Open settings menu'),'menu');
  }
  function header(id){
    return headingAction(labels()[id],ctrl('class="soft icon-key heading-end" data-bill-help aria-haspopup="dialog"',tr('使用说明','Help'),'help'))
      .replace('row page-heading','row page-heading sp-top');
  }
  let popup;
  function modal(className,title,html){
    popup?.close();
    const dialog=document.createElement('dialog');
    popup=dialog;
    dialog.className=className;
    dialog.style.setProperty('--font-size',systemFontSize()+'px');
    dialog.setAttribute('aria-label',title);
    dialog.setAttribute('data-keep-language','');
    dialog.innerHTML=cachedPictures(html);
    document.body.append(dialog);
    const fit=()=>{
      if(className!=='sp-drawer')return;
      const box=view.closest('.phone').getBoundingClientRect();
      Object.assign(dialog.style,{top:Math.max(0,box.top)+'px',left:box.left+'px',
        width:Math.min(box.width*.78,312)+'px',height:Math.min(innerHeight,box.height)+'px'});
    };
    fit();
    window.addEventListener('resize',fit);
    dialog.addEventListener('close',()=>{
      window.removeEventListener('resize',fit);
      dialog.remove();
      if(dialog===popup)popup=undefined;
    },{once:true});
    dialog.addEventListener('click',event=>{
      const r=dialog.getBoundingClientRect();
      if(event.target.closest('[data-hub-close]')||event.target===dialog&&
        (event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom))dialog.close();
    });
    phoneDialogs.show(dialog);
    return dialog;
  }
  const close=()=>ctrl('data-hub-close',tr('关闭','Close'),'close');
  function sheet(title,html){
    return modal('sp-dialog',title,'<header><h2>'+title+'</h2>'+close()+'</header>'+html);
  }
  function drawer(trigger){
    const items=labels(),photo=pic(state.user?.avatar);
    const row=key=>'<button type="button" data-hub-page="'+key+'">'+
      icon(({accent:'palette',data:'memVault'})[key]||key)+'<span>'+items[key]+'</span></button>';
    const dialog=modal('sp-drawer',tr('设置侧栏','Settings menu'),
      '<header>'+close()+'<span class="sp-user">'+(photo?'<img src="'+esc(photo)+'" alt="">':icon('person'))+
      '</span><strong dir="auto">'+tr('我的账号','My account')+'</strong><small>'+tr('已登录','Signed in')+'</small></header>'+
      '<nav>'+row('data')+row('plugins')+row('keys')+row('notifications')+row('tokenBill')+
      row('accent')+'</nav>'+
      '<footer><button type="button" data-account-exit aria-description="'+tr('仅退出当前设备','Sign out on this device only')+'">'+
      icon('exit')+tr('退出当前账号','Sign out of this account')+'</button></footer>');
    trigger.setAttribute('aria-expanded','true');
    dialog.addEventListener('close',()=>{
      if(!popup?.open)trigger.setAttribute('aria-expanded','false');
    },{once:true});
    window.snowAccount?.name().then(name=>{
      if(name&&dialog.open)dialog.querySelector('strong').textContent=name;
    }).catch(()=>{});
    dialog.addEventListener('click',event=>{
      const key=event.target.closest('[data-hub-page]:enabled')?.dataset.hubPage;
      if(!key)return;
      dialog.close();
      if(key!==route.page)go(key);
    });
    let start;
    dialog.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null;},{passive:true});
    dialog.addEventListener('touchend',e=>{
      const end=e.changedTouches[0];
      if(start&&start.clientX-end.clientX>65&&Math.abs(start.clientY-end.clientY)<38)dialog.close();
    },{passive:true});
  }
  function help(){
    if(route.page==='notifications')return push.help();
    if(route.page==='plugins')return pluginPage.help();
    const notes=route.page==='keys'?[
      tr('账号保存模型配置和启用状态。Key 只保存在当前浏览器中，换设备后需重新填写。','Your account stores model settings and selections. Keys stay in this browser and must be added again on another device.'),
      tr('「本机已配置」表示本机有匹配当前地址和协议的 Key。此页面不会调用模型验证它。','“On device” means a key matches this address and protocol. This page makes no model calls to test it.'),
      tr('点「管理」可新增、编辑、启用或删除模型。移除本机 Key 会暂停本设备对该配置的调用。','Manage models to add, edit, activate or delete a profile. Removing a local key stops this device using that profile.')
    ]:[
      tr('当前账号按发出时间保留最近 30 次请求。工具调用中的每轮模型请求单独记录，纯本地操作不计入。','The latest 30 requests for this account are ordered by dispatch time. Each model round counts once. Local actions are excluded.'),
      tr('接口用量来自模型服务。未返回的数值显示「未知」。缓存读写单独列出，不再加到合计中。','Usage comes from the provider. Missing fields are shown as unknown. Cache reads and writes are shown separately and never added to the total.'),
      tr('本次发送构成按本地文本估算，可能与接口用量不同。账单不保存消息正文和密钥。','Composition estimates are based on local text and may differ from reported usage. This log stores neither message content nor keys.'),
      tr('回执待确认时，内容可能已经保存。请先在对应应用核对，避免重复请求。','If confirmation is pending, the item may already be saved. Check the app before requesting it again.'),
      tr('结果未知时，请先核对服务方用量。保存失败或未发送也可能已经消耗 Token。','Check provider usage before retrying an unknown outcome. A failed save or unsent message can still use tokens.')
    ];
    sheet(route.page==='keys'?tr('关于 Keys','About Keys'):tr('账单说明','About token usage'),notes.map(note=>'<p>'+note+'</p>').join(''));
  }
  const kinds=['text','voice','image'];
  const path=kind=>(kind==='text'?'':'/'+kind)+'/settings';
  const hasKey=(kind,item)=>accountMode?!!window.snowAccount?.has(kind,item):item.hasKey;
  function keyPrompt(kind,item,fallback){
    return hasKey(kind,item)?(accountMode?tr('本机已配置，留空保持不变','On device · leave blank to keep'):'已保存，留空保持不变'):fallback;
  }
  const service=row=>{
    try{return new URL(row.base).host;}catch{return '';}
  };
  const errorLine=()=>'<div class="sp-load" role="status">'+tr('暂时无法读取','Could not load')+
    '<button type="button" data-hub-reload>'+icon('reload')+tr('重新读取','Try again')+'</button></div>';
  const loading=()=>'<div class="sp-load" role="status">'+tr('正在读取…','Loading…')+'</div>';
  let groups,requests,loadFailed=false,revision=0,feature='',model='';
  const placeholder=()=>loadFailed?errorLine():loading();
  // Both lists distinguish characters with identical labels by the same position.
  function roleOptions(){
    const roles=state.roles,counts=new Map();
    for(const r of roles)counts.set(name(r),(counts.get(name(r))||0)+1);
    return roles.map((r,i)=>({id:r.id,label:name(r)+(counts.get(name(r))>1?' · '+(i+1):'')}));
  }
  const hasRole=id=>state.roles.some(item=>item.id===id);
  const hasPendingSave=()=>pageWrites.outstandingSaves||pageWrites.pendingStateSave;
  const push=createAccountPush({tr,icon,header,sheet,placeholder,view,systemLocale,
    request:body=>modelClient().notifications(body),isActive:()=>route.page==='notifications',
    hasRole,hasPendingSave,chatComposerBusy,showMessageCard,go});
  const pluginPage=createAccountPlugins({tr,esc,icon,ctrl,header,sheet,placeholder,view,roleOptions,
    request:body=>modelClient().plugins(body),imageDataUrl,render});
  const archive=createAccountData({tr,esc,icon,heading,title:()=>labels().data,sheet,view,roleOptions,
    isActive:()=>route.page==='data',hasRole,hasRoles:()=>state.roles.length>0,
    hasPendingWrites:()=>hasPendingSave()||pageWrites.pendingMusicShare||pageWrites.rolePermissionCommit,
    accountName:()=>window.snowAccount.name(),
    transferArchive:(action,id,file)=>window.snowAccount.transfer(action,id,file)});
  const expanded=new Set();
  const readSettings=endpoint=>modelClient().modelSettings(endpoint,{signal:AbortSignal.timeout(12000)});
  function enter(target){
    const ticket=++revision;
    popup?.close();
    expanded.clear();
    push.leave();
    pluginPage.leave();
    requests=groups=undefined;
    if(!['keys','tokenBill','plugins','notifications'].includes(target))return;
    loadFailed=false;
    feature=model='';
    const isCurrent=()=>revision===ticket&&route.page===target;
    const action=target==='notifications'?push.load(isCurrent):target==='plugins'?pluginPage.load(isCurrent):
      target==='keys'?Promise.allSettled(kinds.map(kind=>readSettings(path(kind)))):readSettings('/token-bill');
    action.then(data=>{
      if(revision!==ticket)return;
      if(target==='keys')groups=data.map(result=>result.value);
      else if(target==='tokenBill')requests=data.rows.slice(0,30);
    }).catch(()=>{if(revision===ticket)loadFailed=true;}).finally(()=>{
      if(isCurrent())render();
    });
  }
  async function refreshBill(button){
    const ticket=revision;
    button.disabled=true;
    try{
      const data=await readSettings('/token-bill');
      if(ticket!==revision||route.page!=='tokenBill')return;
      requests=data.rows.slice(0,30);
      if(!requests.some(r=>feature==='tool'?r.tool:r.scene===feature))feature='';
      if(!requests.some(r=>r.model===model))model='';
      for(const id of expanded)if(!requests.some(row=>row.id===id))expanded.delete(id);
      render();
    }catch{
      if(button.isConnected){
        button.disabled=false;
        view.querySelector('[data-bill-notice]').textContent=tr('刷新失败，仍显示上次读取的明细。','Refresh failed. Showing the previous results.');
      }
    }
  }
  function keys(){
    const title=labels();
    const content=loadFailed?errorLine():!groups?loading():kinds.map((kind,i)=>{
      const data=groups[i];
      const rows=data?.configs.map((row,j)=>{
        const active=(data.active?data.active[row.capability]:data.activeId)===row.id;
        const local=hasKey(kind,row);
        const capability=row.capability==='tts'?tr('合成','TTS'):row.capability==='stt'?tr('识别','STT'):'';
        return '<article data-key-row="'+j+'" data-active="'+active+'" data-local="'+local+'">'+
          '<div class="sp-key-name"><strong dir="auto">'+esc(row.label)+'</strong>'+
            (capability?'<small>'+capability+'</small>':'')+'</div>'+
          '<div class="sp-model" dir="auto">'+esc(row.model)+'</div><small>'+esc(service(row))+'</small>'+
          '<div class="sp-key-state"><span>'+(active?tr('账号已启用','Active'):tr('账号未启用','Inactive'))+'</span>'+
          '<span>'+(local?tr('本机已配置','On device'):tr('本机缺 Key','Key missing'))+'</span>'+
          '<button type="button" data-key-edit aria-haspopup="dialog">'+(local?tr('管理 Key','Edit key'):tr('填写 Key','Add key'))+
          '</button></div></article>';
      }).join('');
      return '<section class="sp-key-group" data-key-kind="'+kind+'"><header><h2>'+icon(kind)+title[kind]+'</h2>'+
        button(tr('管理','Manage')+icon('next'),kind+'Model','sp-manage')+'</header>'+
        (data?rows||'<p>'+tr('暂无配置','No profiles')+'</p>':errorLine())+'</section>';
    }).join('');
    return header('keys')+'<div class="sp-keys" data-keep-language><p>'+tr('Key 仅保存在当前浏览器，换设备后需重新填写。','Keys stay in this browser. Add them again on other devices.')+'</p>'+content+'</div>';
  }
  function editKey(kind,index){
    const row=groups?.[kinds.indexOf(kind)]?.configs[index];
    if(!row)return;
    const local=hasKey(kind,row);
    const dialog=sheet(local?tr('管理本机 Key','Manage device key'):tr('填写本机 Key','Add device key'),
      '<p><strong dir="auto">'+esc(row.label)+'</strong><br>'+esc(row.model)+' · '+esc(service(row))+'</p>'+
      '<form><label>API Key<input id="sp-key-input" type="password" required maxlength="4096" autocomplete="new-password" spellcheck="false" '+
      'autocapitalize="off" placeholder="'+tr('输入新的 Key','Enter a new key')+'"></label>'+
      '<p>'+tr('只保存在本机，原有 Key 不会显示。','Saved on this device. Your current key stays hidden.')+'</p>'+
      '<button type="submit">'+tr('保存到本机','Save to this device')+'</button>'+
      (local?'<button type="button" data-key-remove>'+tr('从本机移除','Remove from this device')+'</button>':'')+
      '</form><div role="alert"></div>');
    const form=dialog.querySelector('form');
    const alert=dialog.querySelector('[role=alert]');
    const apply=async value=>{
      alert.textContent='';
      form.querySelectorAll('button').forEach(b=>{b.disabled=true;});
      try{
        await window.snowAccount.update(kind,row,value);
        dialog.close();
        if(route.page==='keys'){
          const y=view.scrollTop;
          render();
          view.scrollTop=y;
        }
      }catch(error){
        alert.textContent=error.message==='bad_input'?tr('请填写有效的 Key，不含空格。','Enter a valid key without spaces.'):
          error.message==='stale_config'?tr('模型配置已变更，请重新打开本页。','The profile changed. Reopen this page.'):
          tr('未保存，请检查网络和浏览器存储权限。','Not saved. Check your connection and browser storage.');
      }finally{
        form.querySelectorAll('button').forEach(b=>{b.disabled=false;});
      }
    };
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const input=form.querySelector('input');
      if(input)void apply(input.value);
    });
    form.querySelector('[data-key-remove]')?.addEventListener('click',()=>{
      alert.textContent='';
      form.innerHTML='<p>'+tr('确认移除本机 Key？账号中的模型配置和其他设备将保留。','Remove this key? Your account profile and other devices will be kept.')+
        '</p><button type="button" data-key-confirm>'+tr('确认移除','Confirm removal')+'</button>'+
        '<button type="button" data-hub-close>'+tr('取消','Cancel')+'</button>';
      form.querySelector('[data-key-confirm]').addEventListener('click',()=>void apply(null));
    });
  }
  const scenes={
    'character-schedule':['日程','Schedule'],'character-diary':['日记','Diary'],
    'account-wake':['主动消息判断','Proactive decision'],'garden-visit':['花园到访','Garden visit'],'sense-contact':['感知消息判断','Awareness decision'],
    'private-chat':['私聊','Private chat'],'memory-organize':['记忆整理','Memory organization'],
    'memory-summary':['阶段摘要','Stage summary'],
    'voice-tts':['语音合成','Speech synthesis'],'voice-stt':['语音识别','Transcription'],
    'voice-call-text':['语音通话','Voice call'],'image-generate':['生图','Image generation'],
    'chat-image-scene':['图片场景','Image prompt'],'model-test':['模型测试','Model test'],
    'desktop-note-evaluate':['桌面留言判断','Desktop note decision'],'garden-note-evaluate':['花园便签判断','Garden note decision'],
    'desktop-note':['桌面留言','Desktop note'],'desktop-note-plan':['留言判断','Note decision'],
    'garden-note':['花园留言','Garden note'],'moment-reply':['动态回复','Moment reply'],
    'moment-update':['动态发布','Moment'],'moment-update-with-image':['图文动态','Moment with image'],
    'together-invite':['情侣邀请回复','Invitation reply'],'together-invite-generate':['情侣邀请','Invitation'],
    'habit-wake-up':['习惯提醒','Habit reminder'],'delivery-shops':['外卖店铺','Delivery shops'],
    'phone-sync':['查手机','Phone sync'],'shopping-recommendation':['购物推荐','Shopping'],
    'toys-chat':['玩具对话','Toy chat'],'forum-generate':['论坛内容','Forum'],
    'forum-character-post':['角色发帖','Character post'],'forum-reply':['论坛回复','Forum reply'],
    'book-discussion':['共读讨论','Book discussion'],tool:['工具调用','Tool use']
  };
  const scene=id=>Object.hasOwn(scenes,id)?tr(...scenes[id]):tr('其他请求','Other request');
  const source=id=>({
    manual:tr('手动补写','Manual'),automatic:tr('自动生成','Automatic'),mcp:tr('角色自主调用','Character tool'),
    idle:tr('自动消息','Idle check'),sense:tr('环境感知','Awareness'),memory:tr('自动整理','Background'),
    test:tr('测试','Test'),chat:tr('聊天回复','Chat reply'),app:tr('应用请求','App')
  })[id]||tr('应用请求','App');
  const purpose=id=>({
    'voice-preview':tr('语音试听','Voice preview'),
    'private-chat-image':tr('私聊配图','Chat image'),'private-chat-auto-image':tr('角色发图','Character image'),
    'character-avatar':tr('角色头像','Character avatar'),'moments-image':tr('动态配图','Moment image'),
    'garden-image':tr('花园配图','Garden image'),'peek-video-cover':tr('视频封面','Video cover'),
    'peek-photo':tr('查手机照片','Phone photo'),'shopping-image':tr('商品配图','Product image'),
    'forum-image':tr('论坛配图','Forum image'),'private-chat-tts':tr('朗读消息','Read aloud'),
    'private-chat-auto-voice':tr('角色语音','Voice message'),'voice-call-tts':tr('通话播报','Call audio'),
    'voice-call-stt':tr('通话转写','Call transcript'),dictation:tr('语音输入','Dictation')
  })[id];
  const unknown=()=>tr('未知','Unknown');
  const known=value=>Number.isSafeInteger(value)&&value>=0;
  const fmt=value=>known(value)?value.toLocaleString('en-US'):unknown();
  const size=bytes=>!known(bytes)?unknown():bytes<1024?bytes+' B':+(bytes/1024).toFixed(1)+' KB';
  function outcome(row){
    if(row.status==='unknown')return ['warn',tr('结果未知','Unknown outcome')];
    if(row.status==='failed')return ['error',tr('请求失败','Failed')];
    if(row.status==='running')return ['',tr('请求中','In progress')];
    if(row.outcome==='pending'&&row.saveReason==='unconfirmed')return ['warn',tr('回执待确认','Awaiting confirmation')];
    return ({
      skipped:['',tr('已判断 · 未发送','Not sent')],
      invalid:['error',tr('返回内容无效','Invalid response')],
      save_failed:['error',tr('模型成功 · 保存失败','Model succeeded · save failed')],
      discarded:['warn',tr('结果未采用','Discarded')],
      pending:['warn',tr('保存待确认','Save unconfirmed')],
      saved:['ok',tr('成功','Saved')]
    })[row.outcome]||['ok',tr('调用成功','Succeeded')];
  }
  function saveNotice(row){
    if(row.status!=='ok')return '';
    if(row.outcome==='pending'&&row.saveReason==='unconfirmed')
      return tr('内容可能已保存，请先在应用内核对。','This may already be saved. Check the app first.');
    if(row.outcome!=='save_failed'||!row.saveReason)return '';
    const messages={
      conflict:tr('存档已更新，未写入本次结果。','Saved data changed before this result could be applied.'),
      permission:tr('授权或会话已变更。','Permissions or the session changed.'),
      timeout:tr('保存已超时。','Saving timed out.'),
      invalid_data:tr('保存内容未通过校验。','The data did not pass validation.'),
      storage:tr('存储空间不足或不可用。','Storage is full or unavailable.'),
      cancelled:tr('保存已取消。','Saving was cancelled.'),
      unknown:tr('未能确定原因，请在应用内核对。','The cause is unknown. Check the app.')
    };
    return Object.hasOwn(messages,row.saveReason)?messages[row.saveReason]:'';
  }
  function roundDetails(trace){
    if(!trace||!known(trace.offered))return '';
    const trigger=trace.trigger==='correction'?tr('工具参数纠错','Tool argument correction'):
      trace.trigger==='discovery'?tr('展开工具包后','After package discovery'):
      trace.trigger==='tools'?tr('工具回执后','After tool results'):tr('首次请求','Initial request');
    const time=(label,value)=>known(value)?label+' '+fmt(value)+' ms':'';
    const stages=[time(tr('连接就绪','Connected'),trace.connectedMs),time(tr('请求写完','Request written'),trace.sentMs),
      time(tr('收到响应头','Headers received'),trace.headersMs),time(tr('模型阶段结束','Model stage ended'),trace.modelMs)].filter(Boolean);
    const counts=[tr('提供工具 ','Offered ')+fmt(trace.offered),tr('模型选用 ','Selected ')+fmt(trace.selected),
      trace.packages?tr('请求展开包 ','Packages requested ')+fmt(trace.packages):'',
      tr('有效回执 ','Valid results ')+fmt(trace.receipts),time(tr('工具处理耗时','Tool processing'),trace.toolMs)].filter(Boolean);
    return '<p data-round-details>'+trigger+' · '+counts.join(' · ')+'</p>'+
      (stages.length?'<p>'+tr('从本轮开始计时','Elapsed from request start')+' · '+stages.join(' · ')+'</p>':'');
  }
  function composition(parts,id,trace){
    const categories=[
      ['current',tr('当前输入','Current input'),'#93abbe'],['history',tr('历史消息','Chat history'),'#b7accc'],
      ['persona',tr('角色与用户资料','Profiles'),'#9cbdb2'],['system',tr('系统指令','System instructions'),'#d0b294'],
      ['memory',tr('记忆','Memories'),'#c69cad'],['worldbook',tr('世界书','Worldbook'),'#a8b588'],
      ['app',tr('应用上下文','App context'),'#91a0c8'],['tools',tr('工具定义与记录','Tools and results'),'#aaa6a0']
    ].filter(([key])=>known(parts?.[key])&&parts[key]>0);
    const total=categories.reduce((n,[key])=>n+parts[key],0);
    const body=!total?'<p>'+tr('本次没有可用的文字构成估算。','No text estimate is available.')+'</p>':
      '<div class="sp-parts-bar" aria-hidden="true">'+categories.map(([key,,color])=>
        '<i style="background:'+color+';flex:'+parts[key]+'"></i>').join('')+'</div><p>'+
      tr('文字占比 · 合计约 '+fmt(total)+' Token','Text · about '+fmt(total)+' tokens')+'</p>'+
      categories.map(([key,label,color])=>'<div class="sp-part"><i style="background:'+color+'"></i><span>'+label+
        '</span><span>'+tr('约 ','≈ ')+fmt(parts[key])+'</span></div>').join('')+'<p>'+
      tr('按本地文字估算，不含图片、音频等内容，可能与接口用量不同。','Local text estimate only. Excludes images and audio and may differ from reported usage.')+'</p>';
    return '<details data-bill-parts="'+esc(id)+'"'+(expanded.has(id)?' open':'')+'><summary><strong>'+tr('本次发送构成','Request composition')+'</strong><span>'+
      tr('查看明细','Details')+'</span><span>'+tr('收起','Less')+'</span>'+icon('down')+'</summary>'+roundDetails(trace)+body+'</details>';
  }
  function metrics(usage){
    const cache=usage.cacheRead>0||usage.cacheWrite>0?tr('已缓存','Cached'):
      usage.cacheRead===0&&usage.cacheWrite===0?tr('未缓存','None'):unknown();
    return '<dl class="sp-metrics">'+[
      [tr('输入','Input'),fmt(usage.input)],[tr('输出','Output'),fmt(usage.output)],[tr('合计','Total'),fmt(usage.total)],
      [tr('缓存读取','Cache read'),fmt(usage.cacheRead)],[tr('缓存写入','Cache write'),fmt(usage.cacheWrite)],
      [tr('缓存状态','Cache'),cache]
    ].map(([key,value])=>'<div><dt>'+key+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
  }
  function speechInfo(row){
    if(row.scene!=='voice-tts')return '';
    const info=row.speech,lines=[];
    if(info?.code){
      const reason=info.code==='unclassified'?tr('未识别拒绝原因','Unclassified rejection'):
        [info.code,info.field].filter(Boolean).join(' / ');
      lines.push(esc(reason));
    }
    if(row.purpose!=='voice-preview'){
      const preview=requests.filter(r=>r.scene==='voice-tts'&&r.purpose==='voice-preview'&&r.status==='ok'&&
        info?.scope&&r.speech?.scope===info.scope&&r.speech.voice&&r.speech.settings)
        .sort((a,b)=>Math.abs(a.at-row.at)-Math.abs(b.at-row.at))[0];
      if(preview&&info.voice&&info.settings){
        const at=new Date(preview.at).toLocaleTimeString(systemLocale(),{hourCycle:'h23'});
        lines.push(tr('对比 ','Compared with ')+esc(at)+tr(' 的试听',' preview'),
          info.voice===preview.speech.voice?tr('音色一致','Same voice'):tr('音色不同','Different voice'),
          info.settings===preview.speech.settings?tr('参数一致','Same settings'):tr('参数不同','Different settings'));
      }else if(row.status==='failed')lines.push(tr('暂无可对比的成功试听','No comparable successful preview'));
    }
    return lines.length?'<p data-speech-diagnostic>'+lines.join(' · ')+'</p>':'';
  }
  function card(row){
    const date=new Date(row.at),two=n=>String(n).padStart(2,'0');
    const stamp=two(date.getMonth()+1)+'/'+two(date.getDate())+' '+two(date.getHours())+':'+two(date.getMinutes());
    const [color,status]=outcome(row),usage=row.usage||{},notice=saveNotice(row);
    const chips=[row.alias,row.model||unknown(),row.role].filter(Boolean).map(s=>'<span dir="auto">'+esc(s)+'</span>').join('');
    const sub=[purpose(row.purpose),source(row.source),row.tool?scene('tool'):'',row.round>1||row.tool?tr('第 '+row.round+' 轮','Round '+row.round):''].filter(Boolean);
    const report=Object.values(usage).some(known)?tr('接口用量','Reported usage'):tr('用量未知','Usage unknown');
    return '<article class="sp-card" data-bill-entry><header><h3>'+scene(row.scene)+'</h3><time datetime="'+date.toISOString()+'">'+stamp+'</time></header>'+
      '<p>'+sub.join(' · ')+'</p><div class="sp-chips">'+chips+'<span class="sp-'+color+'">'+status+'</span></div>'+
      (notice?'<p data-bill-save-notice>'+notice+'</p>':'')+speechInfo(row)+
      '<div class="sp-chips"><span>'+report+'</span><span>'+(known(row.duration)?(row.duration/1000).toFixed(1)+'s':unknown())+'</span>'+
      (row.http>=400?'<span>HTTP '+esc(row.http)+'</span>':'')+'</div>'+
      '<div class="sp-bytes">'+tr('请求体 ','Request size ')+size(row.bytes)+'</div>'+metrics(usage)+composition(row.parts,row.id,row.trace)+'</article>';
  }
  function list(){
    const rows=requests.filter(r=>(!model||r.model===model)&&(!feature||(feature==='tool'?r.tool:r.scene===feature)));
    return '<div class="sp-count"><h2>'+tr('明细','Details')+'</h2><button type="button" data-bill-refresh aria-label="'+
      tr('刷新明细','Refresh requests')+'">'+icon('reload')+'<span data-bill-count aria-live="polite">'+
      rows.length+tr(' 条',rows.length===1?' request':' requests')+'</span></button></div><p role="status" data-bill-notice></p>'+
      (rows.length?rows.map(card).join(''):'<div class="sp-load" data-bill-empty>'+icon('tokenBill')+
        (requests.length?tr('没有符合筛选条件的请求','No matching requests'):tr('暂无请求明细','No requests yet'))+'</div>');
  }
  function bill(){
    const title=header('tokenBill');
    if(!requests)return title+(loadFailed?errorLine():loading());
    const select=(key,label,all,current,items)=>'<label>'+label+'<span><select data-bill-'+key+'>'+
      '<option value="">'+all+'</option>'+items.map(([value,text])=>'<option value="'+esc(value)+'"'+
        (current===value?' selected':'')+'>'+esc(text)+'</option>').join('')+'</select>'+icon('down')+'</span></label>';
    const features=new Set(requests.map(r=>r.scene));
    if(requests.some(r=>r.tool))features.add('tool');
    const models=new Set(requests.map(r=>r.model).filter(Boolean));
    return title+'<div class="sp-filters" data-keep-language>'+
      select('function',tr('功能','Feature'),tr('全部功能','All features'),feature,Array.from(features,id=>[id,scene(id)]))+
      select('model',tr('模型','Model'),tr('全部模型','All models'),model,Array.from(models,id=>[id,id]))+
      '</div><section class="sp-list" data-keep-language>'+list()+'</section>';
  }
  if(accountMode){
    view.addEventListener('click',event=>{
      const b=event.target.closest('button');
      if(!b)return;
      if(b.matches('[data-settings-menu]'))drawer(b);
      if(route.page==='notifications')push.click(b);
      if(route.page==='plugins')pluginPage.click(b);
      if(route.page==='data')archive.click(b);
      if(b.matches('[data-bill-help]'))help();
      if(b.matches('[data-hub-reload]'))openPage(route.page);
      if(b.matches('[data-bill-refresh]'))void refreshBill(b);
      if(b.matches('[data-key-edit]'))editKey(b.closest('[data-key-kind]').dataset.keyKind,+b.closest('[data-key-row]').dataset.keyRow);
    });
    view.addEventListener('toggle',event=>{
      const id=event.target.dataset?.billParts;
      if(!id)return;
      if(event.target.open)expanded.add(id);
      else expanded.delete(id);
    },true);
    view.addEventListener('change',event=>{
      if(route.page==='plugins')return pluginPage.change(event.target);
      if(route.page==='data')return archive.change(event.target);
      if(!event.target.matches('[data-bill-function],[data-bill-model]'))return;
      feature=view.querySelector('[data-bill-function]').value;
      model=view.querySelector('[data-bill-model]').value;
      view.querySelector('.sp-list').innerHTML=list();
    });
  }
  return {settingsHub:{menuButton,enter,bill,keys,keyPrompt,data:archive.data,plugins:pluginPage.plugins,
    notifications:push.notifications,startPushLinks:push.startPushLinks,openAlert:push.openAlert}};
}
