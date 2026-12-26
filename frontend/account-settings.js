function createAccountSettings({phoneDialogs,state,pageWrites,systemLocale,systemFontSize,route,view,esc,pic,name,
    cachedPictures,button,heading,headingAction,accountMode,modelClient,uiIcon,
    chatComposerBusy,showMessageCard,render,go,openPage,imageDataUrl}){
// Account settings share the existing editors, session and navigation stack.
const settingsHub=(()=>{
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
    if(route.page==='notifications')return sheet(tr('关于通知','About notifications'),'<p>'+
      tr('仅为当前账号在本机浏览器开启。你可以先选择通知类型，开启后修改会自动保存。','Enable push for this account and browser only. Choose categories before enabling. Changes save automatically once enabled.')+
      '</p><p>'+tr('关闭页面后，系统推送服务仍可转发已有动态。开启通知不会在后台调用模型。','Your device can receive updates even with the page closed. Enabling notifications does not run the model in the background.')+
      '</p><p>'+tr('私聊包含角色主动消息。声音和振动取决于系统与勿扰设置。若收不到通知，请检查系统权限并发送测试通知。','Private chat includes proactive messages. Sound and vibration depend on system and Focus settings. Check permissions and send a test if alerts do not arrive.')+'</p>');
    if(route.page==='plugins')return sheet(tr('关于插件','About plugins'),'<p>'+
      tr('在线接入支持公开的 HTTPS MCP 地址、插件包和清单。导入 ZIP 或 Operit .toolpkg 时，仅使用兼容的工具。','Connect to a public HTTPS MCP server, package or manifest. ZIP and Operit .toolpkg files can provide compatible tools.')+
      '</p><p>'+tr('安装后请逐个授权角色。角色可自行选择何时调用。停用或卸载将撤销所有角色对此插件的授权。','Grant access individually after installation. Characters can choose when to call a tool. Disabling or uninstalling revokes access for all characters.')+
      '</p><p>'+pluginWarning()+'</p>');
    const notes=route.page==='keys'?[
      tr('账号保存模型配置和启用状态。Key 只保存在当前浏览器中，换设备后需重新填写。','Your account stores model settings and selections. Keys stay in this browser and must be added again on another device.'),
      tr('「本机已配置」表示本机有匹配当前地址和协议的 Key。此页面不会调用模型验证它。','“On device” means a key matches this address and protocol. This page makes no model calls to test it.'),
      tr('点「管理」可新增、编辑、启用或删除模型。移除本机 Key 会暂停本设备对该配置的调用。','Manage models to add, edit, activate or delete a profile. Removing a local key stops this device using that profile.')
    ]:[
      tr('当前账号按发出时间保留最近 30 次请求。工具调用中的每轮模型请求单独记录，纯本地操作不计入。','The latest 30 requests for this account are ordered by dispatch time. Each model round counts once. Local actions are excluded.'),
      tr('接口用量来自模型服务。未返回的数值显示「未知」。缓存读写单独列出，不再加到合计中。','Usage comes from the provider. Missing fields are shown as unknown. Cache reads and writes are shown separately and never added to the total.'),
      tr('本次发送构成按本地文本估算，可能与接口用量不同。账单不保存消息正文和密钥。','Composition estimates are based on local text and may differ from reported usage. This log stores neither message content nor keys.'),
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
  let pushState,pluginState,groups,requests,loadFailed=false,revision=0,feature='',model='';
  const expanded=new Set();
  const readSettings=endpoint=>modelClient().modelSettings(endpoint,{signal:AbortSignal.timeout(12000)});
  function enter(target){
    const ticket=++revision;
    popup?.close();
    expanded.clear();
    pushState=pluginState=requests=groups=undefined;
    if(!['keys','tokenBill','plugins','notifications'].includes(target))return;
    loadFailed=false;
    feature=model='';
    const action=target==='notifications'?loadPush():target==='plugins'?modelClient().plugins({action:'list'}):
      target==='keys'?Promise.allSettled(kinds.map(kind=>readSettings(path(kind)))):readSettings('/token-bill');
    action.then(data=>{
      if(revision!==ticket)return;
      if(target==='notifications')pushState=data;
      else if(target==='plugins')pluginState=data;
      else if(target==='keys')groups=data.map(result=>result.value);
      else requests=data.rows.slice(0,30);
    }).catch(()=>{if(revision===ticket)loadFailed=true;}).finally(()=>{
      if(revision===ticket&&route.page===target)render();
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
    'account-wake':['主动消息判断','Proactive decision'],'sense-contact':['感知消息判断','Awareness decision'],
    'private-chat':['私聊','Private chat'],'memory-organize':['记忆整理','Memory organization'],
    'memory-summary':['阶段摘要','Stage summary'],
    'voice-tts':['语音合成','Speech synthesis'],'voice-stt':['语音识别','Transcription'],
    'voice-call-text':['语音通话','Voice call'],'image-generate':['生图','Image generation'],
    'chat-image-scene':['图片场景','Image prompt'],'model-test':['模型测试','Model test'],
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
    return ({
      skipped:['',tr('已判断 · 未发送','Not sent')],
      invalid:['error',tr('返回内容无效','Invalid response')],
      save_failed:['error',tr('模型成功 · 保存失败','Model succeeded · save failed')],
      discarded:['warn',tr('结果未采用','Discarded')],
      pending:['warn',tr('保存待确认','Save unconfirmed')],
      saved:['ok',tr('成功','Saved')]
    })[row.outcome]||['ok',tr('调用成功','Succeeded')];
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
  function card(row){
    const date=new Date(row.at),two=n=>String(n).padStart(2,'0');
    const stamp=two(date.getMonth()+1)+'/'+two(date.getDate())+' '+two(date.getHours())+':'+two(date.getMinutes());
    const [color,status]=outcome(row),usage=row.usage||{};
    const chips=[row.alias,row.model||unknown(),row.role].filter(Boolean).map(s=>'<span dir="auto">'+esc(s)+'</span>').join('');
    const sub=[purpose(row.purpose),source(row.source),row.tool?scene('tool'):'',row.round>1||row.tool?tr('第 '+row.round+' 轮','Round '+row.round):''].filter(Boolean);
    const report=Object.values(usage).some(known)?tr('接口用量','Reported usage'):tr('用量未知','Usage unknown');
    return '<article class="sp-card" data-bill-entry><header><h3>'+scene(row.scene)+'</h3><time datetime="'+date.toISOString()+'">'+stamp+'</time></header>'+
      '<p>'+sub.join(' · ')+'</p><div class="sp-chips">'+chips+'<span class="sp-'+color+'">'+status+'</span></div>'+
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
  async function loadPush(){
    const data=await modelClient().notifications({action:'state'});
    const state={...data,blocked:pushBlock(),connected:false,busy:false};
    if(data.enabled&&!state.blocked&&Notification.permission==='granted'){
      try{
        const sub=await localPush();
        state.connected=await matchingPush(sub,data.subscriptionId)&&(!sub.expirationTime||sub.expirationTime>Date.now());
      }catch{/* A missing local subscription can be reconnected explicitly. */}
    }
    state.preferences={...data.preferences,...pushDevice(),types:selectedPushTypes(data.preferences.types)};
    if(state.connected&&(data.preferences.types.join()!==state.preferences.types.join()||data.preferences.zone!==state.preferences.zone||data.preferences.language!==state.preferences.language)){
      try{await modelClient().notifications({action:'save',preferences:state.preferences});}
      catch(error){state.error=pushError(error);state.retry='save';}
    }
    return state;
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
      const result=await modelClient().notifications(body);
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
    if(!pushState)return top+(loadFailed?errorLine():loading());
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
    if(route.page!=='notifications')return;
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
    if(chatComposerBusy()||document.querySelector('dialog[open],.voice-call')||pageWrites.outstandingSaves||pageWrites.pendingStateSave||pushState?.busy||
        [...view.querySelectorAll('textarea,input:not([type=hidden])')].some(el=>el.value!==el.defaultValue))return;
    if(['chat','proactive','call','diary'].includes(category)){
      if(typeof role==='string'&&state.roles.some(item=>item.id===role))go('chat',role);
      else go('messages');
    }else go(({calendar:'日历',moments:'feed',plugin:'plugins',test:'notifications'})[category]);
    return true;
  }
  function startPushLinks(){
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
  function pluginError(error){
    return ({
      plugin_invalid:tr('请检查插件地址或文件格式。','Check the plugin address or file format.'),
      plugin_unsupported:tr('这个插件没有可用的兼容工具。','This plugin has no supported tools.'),
      plugin_network:tr('连接失败，请检查公开地址和网络。','Could not connect. Check the public URL and your network.'),
      plugin_limit:tr('插件数量、文件大小或工具数量超出限制。','Plugin count, package size or tool count exceeds the limit.'),
      plugin_duplicate:tr('插件已安装，请在列表中管理。','Already installed. Manage it from the list.'),
      plugin_expired:tr('预览已过期，请重新添加。','Preview expired. Add the plugin again.'),
      plugin_missing:tr('插件已变更，请刷新列表。','The plugin changed. Refresh the list.'),
      plugin_global_disabled:tr('请先在「角色行为」开启「允许发起 App 功能（全局）」。','Turn on “Allow app tools globally” under Character behavior first.')
    })[error.message]||tr('操作未确认，请刷新列表后重试。','Could not confirm the change. Refresh the list and try again.');
  }
  function pluginFormat(item){
    return ({zip:'ZIP',toolpkg:'Operit .toolpkg',mcp:'MCP',online:tr('在线','Online')})[item.kind]||'';
  }
  const toolCount=n=>tr(n+' 个工具',n+' tool'+(n===1?'':'s'));
  function plugins(){
    const top=header('plugins');
    if(!pluginState)return top+(loadFailed?errorLine():loading());
    const {plugins:items,globalEnabled}=pluginState;
    const entry=(action,symbol,title,subtitle)=>'<button type="button" '+action+'>'+icon(symbol)+
      '<span>'+title+'<small>'+subtitle+'</small></span>'+icon('next')+'</button>';
    return top+'<div class="sp-plugins" data-keep-language>'+
      '<section><h2>'+tr('添加插件','Add a plugin')+'</h2><div class="sp-plugin-list">'+
      entry('data-plugin-online aria-haspopup="dialog"','link',tr('在线接入','Connect online'),tr('公开 HTTPS 服务或插件地址','Public HTTPS service or plugin URL'))+
      entry('data-plugin-upload','file',tr('从文件导入','Import a file'),'ZIP · Operit .toolpkg · '+tr('最大 8 MB','Up to 8 MB'))+
      '</div><input hidden type="file" data-plugin-file accept=".zip,.toolpkg"></section>'+
      (!globalEnabled?'<button type="button" data-go="behavior" class="sp-plugin-hint">'+
        tr('授权前，请在「角色行为」开启「允许发起 App 功能（全局）」。','To grant access, turn on “Allow app tools globally” under Character behavior.')+icon('next')+'</button>':'')+
      '<section><h2>'+tr('已安装','Installed')+' · '+items.length+
        ctrl('data-hub-reload',tr('刷新列表','Refresh list'),'reload')+'</h2>'+
      (items.length?'<div class="sp-plugin-list">'+items.map((item,i)=>
        entry('data-plugin-manage="'+i+'" aria-haspopup="dialog"','plugins','<bdi>'+esc(item.name)+'</bdi>',
          pluginFormat(item)+' · '+toolCount(item.tools.length)+' · '+(!item.enabled?tr('已停用','Disabled'):
          item.roles.length?tr(item.roles.length+' 个角色已授权',item.roles.length+' authorized'):tr('未授权','No access')))).join('')+'</div>':
        '<div class="sp-plugin-empty">'+icon('plugins')+'<strong>'+tr('尚未安装插件','No plugins installed')+'</strong>'+
        tr('添加后，选择可自主调用工具的角色。','Once installed, choose which characters may use the tools on their own.')+'</div>')+
      '</section></div>';
  }
  function pluginInfo(item,preview){
    const text=value=>'<bdi>'+esc(value)+'</bdi>';
    return '<div class="sp-plugin-info"><strong>'+text(item.name)+'</strong>'+
      '<small>'+pluginFormat(item)+(item.version?' · '+text(item.version):'')+'</small>'+
      (item.description?'<p>'+text(item.description)+'</p>':'')+
      '<p>'+tr('来源','Source')+' · '+text(item.source)+'</p>'+
      (item.origins.length?'<p>'+tr('外部连接','External connections')+'<br>'+item.origins.map(text).join('<br>')+'</p>':'')+
      '<details'+(preview?' open':'')+'><summary>'+toolCount(item.tools.length)+'</summary>'+
      item.tools.map(tool=>'<p><strong>'+text(tool.name)+'</strong><br>'+text(tool.description)+'</p>').join('')+'</details>'+
      item.warnings.map(w=>'<p class="sp-plugin-warning">'+text(w)+'</p>').join('')+'</div>';
  }
  const pluginWarning=()=>tr('调用时，工具参数可能包含对话中的信息，并发送至外部服务。请只授权可信插件。','Tool arguments may include information from conversations and be sent to external services. Only grant access to plugins you trust.');
  const pluginAlert='<div role="alert"></div>';
  async function pluginRequest(dialog,body){
    if(dialog.hasAttribute('aria-busy'))return;
    const ticket=revision,alert=dialog.querySelector('[role=alert]');
    const buttons=dialog.querySelectorAll('button:enabled:not([data-hub-close])');
    dialog.setAttribute('aria-busy','true');
    buttons.forEach(b=>b.disabled=true);
    alert.textContent='';
    try{
      const result=await modelClient().plugins(body);
      if(ticket!==revision||route.page!=='plugins')return;
      if(body.action!=='preview'){
        pluginState=result;
        render();
      }
      if(dialog.open)return result;
    }catch(error){
      if(dialog.open)alert.textContent=pluginError(error);
    }finally{
      dialog.removeAttribute('aria-busy');
      buttons.forEach(b=>b.disabled=false);
    }
  }
  async function previewPlugin(dialog,body){
    const response=await pluginRequest(dialog,{action:'preview',...body});
    if(!response)return;
    const {plugin:item,ticket}=response;
    const preview=sheet(tr('安装预览','Review plugin'),pluginInfo(item,true)+
      '<p>'+tr('安装后默认启用，所有角色均未授权。','The plugin will be enabled. No character will have access yet.')+
      (item.origins.length?' '+pluginWarning():'')+'</p><form><button type="submit" data-plugin-install>'+
      tr('确认安装','Install plugin')+'</button></form>'+pluginAlert);
    preview.querySelector('form').onsubmit=async event=>{
      event.preventDefault();
      const result=await pluginRequest(preview,{action:'install',ticket});
      if(!result)return;
      const saved=result.plugins.find(p=>p.id===item.id);
      if(saved)managePlugin(saved);else preview.close();
    };
  }
  function connectPlugin(){
    const dialog=sheet(tr('在线接入','Connect online'),'<form><label>'+tr('HTTPS 地址','HTTPS URL')+
      '<input type="url" id="sp-plugin-url" maxlength="2048" required placeholder="https://example.org/mcp" autocomplete="off" spellcheck="false" autocapitalize="none"></label>'+
      '<p>'+tr('支持公开的 Streamable HTTP MCP 服务以及 .json、.zip、.toolpkg 链接。预览会连接该地址，请勿在地址中填写密码或 Key。','Use a public Streamable HTTP MCP server or a .json, .zip or .toolpkg link. Preview connects to this address. Keep passwords and keys out of the URL.')+
      '</p><button type="submit">'+tr('预览插件','Preview plugin')+'</button></form>'+pluginAlert);
    const input=dialog.querySelector('input');
    dialog.querySelector('form').onsubmit=event=>{
      event.preventDefault();
      try{
        const url=new URL(input.value);
        if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port||/[\u0000-\u0020\\]/.test(input.value.trim()))throw Error();
      }catch{
        dialog.querySelector('[role=alert]').textContent=tr('请填写公开的 HTTPS 地址，移除账号、密码、非默认端口、查询参数和片段。','Use a public HTTPS URL without credentials, custom ports, query parameters or fragments.');
        return;
      }
      void previewPlugin(dialog,{url:input.value.trim()});
    };
  }
  async function importPlugin(file){
    const dialog=sheet(tr('从文件导入','Import a file'),'<p dir="auto">'+esc(file.name)+'</p><p role="status">'+
      tr('正在读取插件…','Reading plugin…')+'</p>'+pluginAlert);
    try{
      if(!/\.(zip|toolpkg)$/i.test(file.name)||!file.size||file.size>8*1024*1024)throw Error();
      const raw=await imageDataUrl(file);
      if(dialog.open)await previewPlugin(dialog,{filename:file.name,base64:raw.slice(raw.indexOf(',')+1)});
    }catch{
      dialog.querySelector('[role=alert]').textContent=tr('请选择不超过 8 MB 的 ZIP 或 .toolpkg 文件。','Choose a ZIP or .toolpkg file up to 8 MB.');
    }finally{dialog.querySelector('[role=status]').remove();}
  }
  function managePlugin(item){
    const {globalEnabled}=pluginState;
    const roles=state.roles.map((r,i)=>({id:r.id,label:name(r)+(state.roles.some(other=>other!==r&&name(other)===name(r))?' · '+(i+1):'')}));
    const change=async(dialog,body)=>{
      const result=await pluginRequest(dialog,{...body,id:item.id});
      if(!result)return;
      const saved=result.plugins.find(p=>p.id===item.id);
      if(saved)managePlugin(saved);else dialog.close();
    };
    const confirm=(title,description,body)=>{
      const dialog=sheet(title,'<p><strong dir="auto">'+esc(item.name)+'</strong></p>'+description+
        '<form><button type="button" data-plugin-cancel autofocus>'+tr('取消','Cancel')+'</button>'+
        '<button type="submit" data-plugin-confirm>'+title+'</button></form>'+pluginAlert);
      dialog.querySelector('[data-plugin-cancel]').onclick=()=>managePlugin(item);
      dialog.querySelector('form').onsubmit=e=>{e.preventDefault();void change(dialog,body);};
    };
    const dialog=sheet(tr('管理插件','Manage plugin'),pluginInfo(item,false)+
      '<div class="sp-plugin-roles"><strong>'+tr('角色授权','Character access')+'</strong>'+
      (!item.enabled?'<p>'+tr('启用后才能授权。','Enable the plugin to grant access.')+'</p>':
        !globalEnabled?'<p>'+pluginError(Error('plugin_global_disabled'))+'</p>':
        !roles.length?'<p>'+tr('请先在通讯录创建角色。','Create a character in Contacts first.')+'</p>':'')+
      roles.map((r,i)=>{
        const allowed=item.roles.includes(r.id);
        return '<div><bdi>'+esc(r.label)+'</bdi><button type="button" data-plugin-role="'+i+'" aria-pressed="'+allowed+'"'+
          (!allowed&&(!item.enabled||!globalEnabled)?' disabled':'')+'>'+ (allowed?tr('撤销授权','Revoke'):tr('授权','Allow'))+'</button></div>';
      }).join('')+'</div><form><button type="button" data-plugin-enable>'+
      (item.enabled?tr('停用插件','Disable plugin'):tr('启用插件','Enable plugin'))+'</button>'+
      '<button type="button" data-plugin-remove>'+tr('卸载插件','Uninstall plugin')+'</button></form>'+pluginAlert);
    dialog.querySelector('[data-plugin-enable]').onclick=()=>{
      const body={action:'enable',enabled:!item.enabled};
      if(item.enabled)confirm(tr('确认停用','Disable plugin'),'<p>'+tr('停用会撤销所有角色对此插件的授权。','Disabling revokes access for every character.')+'</p>',body);
      else void change(dialog,body);
    };
    dialog.querySelector('[data-plugin-remove]').onclick=()=>confirm(tr('确认卸载','Uninstall plugin'),'<p>'+
      tr('插件和所有角色对此插件的授权将从当前账号移除。','This removes the plugin and all access grants from this account.')+'</p>',{action:'remove'});
    dialog.querySelectorAll('[data-plugin-role]').forEach(b=>b.onclick=()=>{
      const role=roles[+b.dataset.pluginRole];
      const body={action:'grant',role:role.id,allowed:!item.roles.includes(role.id)};
      if(!body.allowed)return void change(dialog,body);
      confirm(tr('允许自主调用','Allow autonomous use'),'<p>'+tr('授权角色','Character')+' · <strong><bdi>'+esc(role.label)+'</bdi></strong></p>'+
        '<p>'+tr('该角色将能自主调用此插件的全部工具，无需逐次确认。','This character may use all tools in this plugin without asking each time.')+'</p>'+
        (item.origins.length?'<p>'+item.origins.map(o=>'<bdi>'+esc(o)+'</bdi>').join('<br>')+'</p><p>'+pluginWarning()+'</p>':''),body);
    });
  }
  const dataLabels=()=>({
    export:tr('导出完整存档','Export full archive'),import:tr('导入完整存档','Import full archive'),
    clear:tr('清空角色交互历史','Clear character history'),reset:tr('重置账号数据','Reset account data')
  });
  let transferring=false;
  function data(){
    const actions=dataLabels();
    const button=(key,iconId)=>'<button type="button" data-transfer="'+key+'"'+
      (transferring||key==='clear'&&!state.roles.length?' disabled':'')+'>'+icon(iconId)+
      '<span>'+actions[key]+'</span>'+icon('next')+'</button>';
    return heading(labels().data).replace('row page-heading','row page-heading sp-top')+
      '<div class="sp-data" data-keep-language>'+
      '<section><h2>'+tr('完整存档','Full archive')+'</h2><div>'+button('export','memVault')+button('import','reload')+
      '</div><p>'+tr('包含角色、对话、记忆、媒体和应用设置。可在同一服务的其他账号导入。存档不包含登录凭据、本机 Key 和工具授权，请妥善保管。','Includes characters, conversations, memories, media and app settings. You can restore it to another account on this service. Keep it private. Login credentials, device keys and tool grants are excluded.')+
      '</p><input hidden type="file" accept=".snow" data-archive-file></section>'+
      '<section><h2>'+tr('角色历史','Character history')+'</h2><div>'+
      (state.roles.length?'<select aria-label="'+tr('选择角色','Choose a character')+'" data-clear-role><option value="">'+
        tr('选择角色','Choose a character')+'</option>'+state.roles.map((r,index)=>'<option value="'+esc(r.id)+'">'+esc(name(r))+
        (state.roles.some(other=>other!==r&&name(other)===name(r))?' · '+(index+1):'')+'</option>').join('')+'</select>':'')+
      button('clear','person')+'</div><p>'+(state.roles.length?tr('保留角色资料和授权。共享内容只移除该角色留下的记录。','Keeps the profile and permissions. Only this character’s contributions are removed from shared content.'):tr('暂无角色。','No characters yet.'))+
      '</p></section><section><h2>'+tr('恢复初始状态','Start over')+'</h2><div>'+button('reset','reload')+
      '</div><p>'+tr('清除整个账号的业务数据和本机 Key，保留账号、邮箱和密码。','Deletes all account data and keys on this device. Your login, email and password stay the same.')+
      '</p></section><output role="status" data-transfer-status></output></div>';
  }
  function status(text){
    const node=view.querySelector('[data-transfer-status]');
    if(node){node.textContent=text;node.scrollIntoView({block:'nearest'});}
  }
  async function transfer(action,file){
    if(transferring||route.page!=='data')return;
    const role=action==='clear'?state.roles.find(r=>r.id===view.querySelector('[data-clear-role]')?.value):undefined;
    if(action==='clear'&&!role){view.querySelector('[data-clear-role]')?.focus();return status(tr('请先选择角色。','Choose a character first.'));}
    if(action==='import'&&(!file?.size||file.size>2147483648))return status(tr('请选择有效的完整存档，最大 2 GB。','Choose a full archive up to 2 GB.'));
    const execute=async dialog=>{
      if(transferring||route.page!=='data')return;
      transferring=true;
      const progress=tr('正在处理，请保持页面打开…','Working… Keep this page open.');
      view.querySelectorAll('[data-transfer]').forEach(b=>b.disabled=true);
      if(dialog)dialog.close();
      status(progress);
      try{
        if(pageWrites.pendingStateSave||pageWrites.outstandingSaves||pageWrites.pendingMusicShare||pageWrites.rolePermissionCommit)throw Error('busy');
        const blob=await window.snowAccount.transfer(action,role?.id,file);
        if(action==='export'){
          const link=document.createElement('a');
          link.href=URL.createObjectURL(blob);
          link.download='Snow-Phone-'+new Date().toISOString().replace(/[:.]/g,'-')+'.snow';
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),60000);
          status(tr('已生成存档，请在下载列表中确认保存成功。','Archive created. Check your downloads to confirm it was saved.'));
        }
      }catch(error){
        status(error.message==='busy'?tr('还有操作未完成，请稍后再试。','Wait for pending changes to finish and try again.'):
          tr('操作未完成。请刷新确认账号数据，并检查存档是否完整且来自同一服务。','Could not complete the operation. Refresh to check your data and verify that the archive came from this service.'));
      }finally{
        transferring=false;
        view.querySelectorAll('[data-transfer]').forEach(b=>b.disabled=b.dataset.transfer==='clear'&&!state.roles.length);
      }
    };
    if(action==='export')return execute();
    const selected=role&&view.querySelector('[data-clear-role]').selectedOptions[0].textContent;
    const username=await window.snowAccount.name().catch(()=>'');
    if(!username||route.page!=='data')return status(tr('无法确认当前账号，请刷新。','Refresh to verify your account.'));
    const label=dataLabels()[action];
    const warning=action==='clear'?tr('将清除该角色的聊天、通话、记忆、日记、日程及其他交互历史。保留角色资料和其他人的内容。','Deletes this character’s chats, calls, memories, diaries, schedules and other interactions. Keeps the profile and other people’s content.'):
      action==='import'?tr('存档会覆盖此账号现有的全部业务数据。账号身份不变，需重新配置本机 Key 和工具授权。','This archive replaces all current data in this account. Login stays the same. Reconfigure device keys and tool grants afterward.'):
      tr('所有角色、聊天、记忆和应用数据将被清空，恢复新账号初始状态。保留登录身份。','Deletes all characters, chats, memories and app data. Only your account identity remains.');
    const dialog=sheet(label,'<p>'+tr('当前账号','Account')+' · <strong dir="auto">'+esc(username)+'</strong></p>'+
      (role?'<p>'+tr('选中角色','Character')+' · <strong dir="auto">'+esc(selected)+'</strong></p>':'')+
      (file?'<p dir="auto">'+esc(file.name)+'</p>':'')+'<p>'+warning+'</p><p>'+tr('此操作无法撤销，建议先导出存档。','This cannot be undone. Export an archive first.')+
      '</p><form><button type="button" data-hub-close autofocus>'+tr('取消','Cancel')+'</button>'+
      '<button type="submit" data-confirm-transfer>'+tr('确认','Confirm · ')+label+'</button></form>');
    dialog.querySelector('form').addEventListener('submit',event=>{event.preventDefault();void execute(dialog);},{once:true});
  }
  if(accountMode){
    view.addEventListener('change',event=>{
      if(event.target.matches('[data-plugin-file]')){
        const file=event.target.files[0];
        event.target.value='';
        if(file)void importPlugin(file);
        return;
      }
      if(!event.target.matches('[data-archive-file]'))return;
      const file=event.target.files[0];
      event.target.value='';
      if(file)void transfer('import',file);
    });
    view.addEventListener('click',event=>{
      const b=event.target.closest('button');
      if(!b)return;
      if(b.matches('[data-settings-menu]'))drawer(b);
      if(b.matches('[data-card-preview]'))showMessageCard();
      if(b.dataset.pushPref)changePushPreference(b.dataset.pushPref);
      if(b.dataset.pushAction&&pushState){
        if(b.dataset.pushAction==='retry')void pushAction(pushState.retry,pushState.retryPreferences);
        else void pushAction(b.dataset.pushAction);
      }
      if(b.matches('[data-plugin-online]'))connectPlugin();
      if(b.matches('[data-plugin-upload]'))view.querySelector('[data-plugin-file]').click();
      if(b.matches('[data-plugin-manage]'))managePlugin(pluginState.plugins[+b.dataset.pluginManage]);
      if(b.dataset.transfer==='import')view.querySelector('[data-archive-file]').click();
      else if(b.dataset.transfer)void transfer(b.dataset.transfer);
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
      if(!event.target.matches('[data-bill-function],[data-bill-model]'))return;
      feature=view.querySelector('[data-bill-function]').value;
      model=view.querySelector('[data-bill-model]').value;
      view.querySelector('.sp-list').innerHTML=list();
    });
  }
  return {menuButton,enter,bill,keys,keyPrompt,data,plugins,notifications,startPushLinks,openAlert};
})();

  return {settingsHub};
}
