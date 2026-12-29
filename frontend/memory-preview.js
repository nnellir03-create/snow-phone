/* global createMemoryBinding, createMemoryNetwork, createMemoryCatalog, createMemoryLetters, createMemorySettings */
// Screen state and cancellable reads are scoped to this page instance.
function createMemoryPreview({route,memoryHistory,view,phoneDialogs,legacyStore,systemLocale,esc,role,name,
    cachedPictures,avatar,headingAction,visibleInChat,messages,localDay,showChatSource,
    messageSavedByUser,modelClient,sceneUsage,downloadBlob,uiIcon,render,go,openPage,
    navigateBack,hasScene,conversation,findRole,motionEnabled}){
  const sessions=new Map();
  const live=Boolean(globalThis.SnowPhoneModelClient?.memoryEnabled);
  const preview=!live&&location.protocol==='file:'&&globalThis.snowPhoneTestPreview===true;
  const unavailable=()=>tr('长期记忆未配置','Long-term memory not configured');
  const memoryRoute=operation=>['previewImport','importMemories','exportMemories','reviewTransfer','undoTransfer'].includes(operation.action)?'transfer':'action';
  const {selectMemoryRole,binding,invalidate}=createMemoryBinding({live,preview,route,modelClient,findRole,reset(id){
    cancelReads(sessions.get(id));
    sessions.clear();
    memoryHistory.invalidate();
  }});
  function cancelSearch(s){
    clearTimeout(s.searchTimer);
    s.searchRequest?.abort();
  }
  function cancelReads(s){
    if(!s)return;
    cancelSearch(s);
    s.screen?.read?.abort(new DOMException('page_detached','AbortError'));
    if(s.viewRequest){
      s.viewRequest.abort(new DOMException('page_detached','AbortError'));
      s.viewRequest=null;
      s.busy=s.loading=false;
      s.ready=true;
    }
  }
  async function sync(s,operation={action:'view'},back=false){
    if(s.busy||sessions.get(route.roleId)!==s)return false;
    const id=route.roleId;
    const originalScreen=s.screen;
    const read=operation.action==='view'?(s.viewRequest=new AbortController()):null;
    const current=()=>!read?.signal.aborted&&id===route.roleId&&sessions.get(id)===s;
    s.busy=true;
    try{
      const ref=await binding(id);
      if(!current())return false;
      // Let a dispatched home count settle on navigation. Only the originating screen can consume it.
      const request=operation=>modelClient().memoryRequest(memoryRoute(operation),{ref,operation},operation.summary?undefined:read?.signal);
      let data,failure='';
      try{data=await request(operation);}
      catch(error){
        if(operation.action==='view'||sessions.get(id)!==s||id!==route.roleId)throw error;
        failure=error.message==='memory_anchor_limit'?tr('已达到 24 条锚点上限，请先解除一条。','Release an anchor first. The limit is 24.'):
          error.message==='memory_flag_conflict'?tr('置顶和锚点不能同时开启','Pinned and anchor are mutually exclusive'):
          error.message==='memory_stale'&&operation.action==='reviewTransfer'?tr('记忆库已变化。请撤销这批待审导入，重新预览并核对文件。','The library has changed. Discard this pending import and preview the file again.'):
          error.message==='memory_stale'&&operation.legacyRevision?tr('记忆或授权已变化，请在详情中核对最新内容。','The memory or its permissions changed. Review the latest details before trying again.'):
          error.message==='memory_review_failed'?tr('授权未能保存。内容可能已更新，请重新打开详情核对。','Read access could not be saved. The content may have changed. Reopen the details to check.'):
          tr('操作未确认，请核对记录。','Operation unconfirmed. Check activity.');
        data=await request({action:'view'});
      }
      if(!current())return false;
      if(data.state==='done'&&data.job)return true;
      if(operation.summary===true&&Number.isSafeInteger(data.summary?.count)&&Number.isSafeInteger(data.summary?.anchors)){
        s.sections=modelClient().memorySections;
        s.summary=data.summary;
        s.online=data.online;
        s.result='';
        return true;
      }
      if(operation.section==='settings'&&data.settings&&!data.items){
        Object.assign(s,data,{result:''});
        return true;
      }
      if(!Array.isArray(data.items))throw Error('memory_view_invalid');
      if(operation.action!=='view')s.change++;
      // Keep the identities from this response. Regenerated messages can reuse an ID.
      const sources=new Map(),byId=new Map();
      for(const item of data.items){
        if(!byId.has(item.id))byId.set(item.id,item);
        for(const key of item.sourceIds??[])sources.set(key,undefined);
      }
      if(sources.size)for(let index=0;index<conversation().length;index++){
        const m=conversation()[index];
        if(m.role!==id||!sources.has(m.id)||!visibleInChat(m))continue;
        sources.set(m.id,sources.get(m.id)===undefined&&!m.revoked?{index,message:m,text:m.text}:null);
      }
      const turn=log=>({reason:log?.reason,tokens:log?.tokens??0,injected:log?.injected||[]});
      const logs=(data.logs??[]).map(log=>({...log,time:new Date(log.time).toLocaleString(),turn:turn(log)}));
      Object.assign(s,{facts:null,factIds:null},data,{sources,byId,summary:undefined,logs,turn:turn(data.logs?.find(l=>l.type==='recall')),
        result:failure,testResult:tr('已连接','Connected')});
      if(failure)return false;
      if(back&&route.page==='memory'&&s.screen===originalScreen)navigateBack();
      return true;
    }catch(error){
      if(!current())return false;
      if(error.message==='memory_forbidden')invalidate();
      s.online=false;
      s.testResult=s.result=tr('操作失败，请检查权限和服务。','Check permissions and service availability.');
      return false;
    }finally{
      if(current()){
        s.viewRequest=null;
        s.ready=true;s.loading=false;s.busy=false;
        refresh(s);
      }
    }
  }
  const tr=(zh,en)=>systemLocale()==='en'?en:zh;
  const titles={
    memory:['记忆中心','Memory'],library:['记忆库','Memories'],history:['记忆搜索','Memory search'],
    forgotten:['主动遗忘','Forget'],anchors:['Anchor','Anchor'],network:['记忆网络','Memory network'],
    breath:['Breath 模拟','Breath'],letters:['Letters','Letters'],composeLetter:['写信','Write a letter'],letterDetail:['信件','Letter'],
    organizer:['记忆整理','Organize memories'],preferences:['记忆设置','Memory settings'],
    ranking:['混合检索','Hybrid recall'],
    phase:['阶段摘要','Phase summaries'],
    catalog:['管理记忆','Manage memories'],noteForm:['手写记忆','Written memory'],profileView:['角色眼中的我','How they know me'],
    documents:['参考资料','Documents'],docForm:['编辑资料','Edit document'],docReader:['资料原文','Original document'],
    captureRules:['提取偏好','Extraction preferences'],rebuild:['历史重整','Rebuild history'],labelForm:['批量整理','Batch edit'],
    transfer:['导入与导出','Import and export'],
    timeline:['人物与时间线','People and timeline'],facts:['依据与版本','Evidence and versions'],edgeEditor:['编辑关系','Edit connection'],
    service:['服务信息','Service information'],advanced:['高级设置','Advanced settings'],
    recalled:['本轮召回','This turn'],saved:['消息收藏','Saved messages'],
    detail:['记忆详情','Memory details'],editor:['编辑记忆','Edit memory']
  };
  const categories=[['全部','All'],['偏好','Preferences'],['事件','Events'],['关系','Relationships'],
    ['人物','People'],['角色自身','Character'],['持续事项','Ongoing']];
  if(live)categories.push(['虚构','Fiction'],['推测','Inference']);
  const title=key=>tr(...titles[key]);
  const label=index=>tr(...categories[index]);
  function session(){
    if(!preview&&!sessions.has(route.roleId)){
      selectMemoryRole(route.roleId);
      sessions.set(route.roleId,{change:0,items:[],logs:[],turn:{injected:[],tokens:0},settings:{},online:false,ready:!live,pending:0,screen:screen('memory')});
    }
    if(!sessions.has(route.roleId)){
      const items=[
        {id:1,title:'靠窗的位置',text:'喜欢坐在靠窗的位置，看街上的人来人往。',category:1,date:'2026-12-14',pin:true},
        {id:2,title:'冬天的海',text:'约好下次一起坐火车去看海。',category:2,date:'2026-12-10',anchor:true,quote:'冬天一起去看海吧。'},
        {id:3,title:'咖啡不加糖',text:'常点热拿铁，不加糖。',category:1,date:'2026-12-08'},
        {id:4,title:'周五的电影',text:'每周五一起选一部电影。',category:6,date:'2026-12-06'}
      ];
      sessions.set(route.roleId,{
        items,turn:{injected:items.map(item=>({...item})),tokens:164},
        settings:{read:true,organize:true,interval:20,idle:10,count:6,retrieve:true,write:true,budget:1200,review:false,retry:true},
        online:true,simulateFailure:false,logs:[{type:'recall',time:'14:08'},{type:'failed',time:'12:30'}],
        pending:8,screen:{},ready:false
      });
    }
    return sessions.get(route.roleId);
  }
  function screen(key,extra={}){
    return {key,query:'',filter:0,mode:0,limit:20,scroll:0,...extra};
  }
  const viewSections={library:'library',history:'library',anchors:'library',forgotten:'library',detail:'library',
    timeline:'timeline',facts:'timeline',preferences:'settings',phase:'settings',organizer:'organizer',
    catalog:'manage',profileView:'manage',rebuild:'manage',documents:'manage',transfer:'manage'};
  function viewOperation(s,key){
    if(key==='memory')return {action:'view',summary:true};
    const section=s.sections&&viewSections[key];
    return section?{action:'view',section}:{action:'view'};
  }
  function open(key,extra={}){
    const s=session();
    cancelReads(s);
    if(route.page==='memory'){
      s.screen.scroll=view.scrollTop;
      memoryHistory.push(s.screen);
    }
    const fresh=['organizer','library','anchors','forgotten','phase','catalog','profileView','rebuild','documents','transfer'].includes(key);
    if(live&&(route.page!=='memory'||fresh||s.sections&&(key==='preferences'||(['timeline','facts'].includes(key)&&!s.facts))))s.ready=false;
    s.screen=screen(key,extra);
    if(key==='network'||key==='letters')void loadNative(s,s.screen,{action:key==='network'?'network':'inbox'},true);
    if(route.page!=='memory')go('memory');
    else if(live&&s.online&&s.ready&&key==='detail'&&s.byId?.has(extra.id))drawMemory(0);
    else openPage('memory');
  }
  function leave(){
    if(route.page==='memory'){
      cancelReads(session());
      session().screen.scroll=view.scrollTop;
    }
    return route.page==='memory'?session().screen:undefined;
  }
  function restore(previous){
    cancelReads(sessions.get(route.roleId));
    if(previous.memoryScreen)session().screen=previous.memoryScreen;
    else if(previous.page==='memory')session().screen=screen('memory');
    if(!live||previous.page!=='memory')return;
    const s=session(),p=s.screen;
    if(p.key==='memory'&&!s.online)s.ready=false;
    if(p.change===s.change)return;
    if(p.query&&['library','history'].includes(p.key))searchLongTerm(s,p);
    if(p.data&&['network','breath'].includes(p.key))void loadNative(s,p,{action:p.key,...p.draft});
  }
  function drawMemory(position){
    view.innerHTML=cachedPictures(pageHTML());
    mount();
    view.scrollTop=position;
  }
  function refresh(s){
    if(route.page!=='memory'||sessions.get(route.roleId)!==s)return;
    const position=view.scrollTop;
    if(live&&s.ready&&s.online&&['memory','library','network'].includes(s.screen.key))return drawMemory(position);
    render();
    view.scrollTop=position;
  }
  const btn=(action,content,cls='soft',attrs='')=>'<button type="button" class="'+cls+'" data-mem="'+action+'" '+attrs+'>'+content+'</button>';
  const nav=(key,icon,hint='')=>btn(key,uiIcon(icon)+'<span>'+title(key)+'</span>'+(hint?'<small>'+hint+'</small>':''),'glass');
  const group=html=>'<section class="glass">'+html+'</section>';
  const row=(key,value)=>'<div class="mem-row"><span>'+key+'</span><small>'+value+'</small></div>';
  const status=text=>'<div role="status">'+text+'</div>';
  const link=(key,text=title(key))=>btn(key,text+'<span>›</span>','mem-row');
  const saved=m=>messageSavedByUser(m)||m.remembered;
  const active=s=>s.items.filter(item=>!item.archived&&!item.pendingImport);
  const time=()=>new Date().toTimeString().slice(0,5);
  const connection=s=>s.online?tr('已连接','Connected'):tr('连接失败','Connection failed');
  function organizeButton(s){
    return btn('run',s.busy?tr('整理中…','Organizing…'):tr('立即整理','Organize now'),'primary',s.busy||s.effective?.auto===false||!s.pending?'disabled':'');
  }
  function homePage(s){
    const items=s.summary?null:active(s);
    const {count,anchors}=s.summary??{count:items.length,anchors:items.filter(i=>i.anchor).length};
    const stat=(n,text)=>'<div><b>'+n+'</b><small>'+text+'</small></div>';
    return group('<div class="mem-person">'+avatar(role())+'<div><strong data-keep-language>'+esc(name(role()))+'</strong><small>Ombre-Brain · '+connection(s)+'</small></div></div>'+
      '<div class="mem-stats">'+stat(count,tr('长期记忆','Memories'))+stat(anchors,tr('锚点','Anchors'))+
      btn('saved','<b>'+conversation().filter(m=>m.role===route.roleId&&saved(m)&&visibleInChat(m)).length+'</b><small>'+tr('消息收藏','Saved')+'</small>','')+'</div>')+
      (hasScene(route.roleId)?group('<b>'+tr('各场景最近一次带入','Latest context by scene')+'</b>'+sceneUsage(route.roleId)):'')+
      '<div class="mem-grid mem-home">'+nav('library','memVault',tr('查看、搜索、编辑','Browse and edit'))+
      nav('forgotten','memHidden',tr('遗忘、恢复','Hide and restore'))+
      nav('anchors','memAnchor',tr('已锚定的记忆','Anchored memories'))+
      nav('network','memNetwork',tr('概念关系图','Concept map'))+
      nav('breath','memPulse',tr('记忆浮现与评分','Recall scores'))+
      nav('letters','forumMail',tr('信件、时间锁','Letters and locks'))+'</div>';
  }
  function chips(action,labels,current){
    return '<div class="mem-filters">'+labels.map((text,i)=>btn(action+':'+i,text,'soft','aria-pressed="'+(i===current)+'"')).join('')+'</div>';
  }
  function memorySubset(s){
    const anchors=s.screen.key==='anchors';
    const items=active(s).filter(item=>anchors?item.anchor:item.hidden);
    const count=items.length+(anchors?' / 24':'');
    return '<div class="mem-list-title">'+(anchors?tr('已锚定的记忆','Anchored memories'):tr('已遗忘的记忆','Forgotten memories'))+'<b>'+count+'</b></div>'+
      (items.length?items.map(card).join(''):status(anchors?tr('在记忆详情中开启「锚点」，就能在这里找到它。','Turn on Anchor in a memory to list it here.'):tr('没有已遗忘的记忆','No forgotten memories')))+
      (!anchors?group('<p class="mem-hint">'+tr('已遗忘的记忆不会自动浮现。打开单条记忆即可恢复，原文会保留。','These memories stay saved but will not surface automatically. Open one to restore it.')+'</p>'+
        link('library',tr('从记忆库选择要遗忘的记忆','Choose a memory to forget'))):'');
  }
  // Keep private results on their originating screen. Never render a late response for another role.
  async function loadNative(s,p,operation,opening=false){
    if(p.loading)return;
    const id=route.roleId;
    const current=()=>!read?.signal.aborted&&id===route.roleId&&sessions.get(id)===s&&route.page==='memory'&&p===s.screen;
    const write=['sendLetter','letterLock'].includes(operation.action);
    const read=write?null:(p.read=new AbortController());
    if(s.sections&&['network','breath'].includes(operation.action))operation={...operation,includeItems:true};
    p.loading=true;p.failure='';p.data=null;
    if(!opening)refresh(s);
    try{
      if(!live){p.failure=tr('示例未连接 OB，无法使用此功能。','This preview is not connected to OB.');return;}
      const ref=await binding(id);
      if(!current())return;
      const data=await modelClient().memoryRequest(memoryRoute(operation),{ref,operation},read?.signal);
      if(!current())return;
      if(operation.action==='exportMemories'){
        downloadBlob(new Blob([JSON.stringify(data)],{type:'application/json'}),'SnowPhone-memory-'+Date.now()+'.json');
        p.notice=tr('已生成文件','File prepared');
      }else if(write){
        if(!data.ok)throw Error('memory_change_unconfirmed');
        navigateBack();
        if(s.screen.key==='letters'){
          s.screen.notice=operation.action==='sendLetter'?tr('信件已保存','Letter saved'):tr('信件锁已更新','Letter lock updated');
          void loadNative(s,s.screen,{action:'inbox'});
        }
      }else if(operation.action==='indexBatch'){
        s.index=data;
        p.indexNotice=true;
      }else{
        p.data=data;
        p.change=s.change;
        if(operation.action==='rankPreview')s.index=data.index;
      }
    }catch(error){
      if(error.message==='memory_search_disabled')p.failure=tr('请先开启读取和扩展记忆检索。','Enable reading and extended memory search first.');
      else if(operation.action==='previewImport')p.failure=tr('请检查 Operit 1.0 JSON 的字段和文件大小。','Check the file size and fields in the Operit 1.0 JSON.');
      else if(operation.action==='exportMemories')p.failure=tr('无法导出，请检查当前角色的读取权限和数据量。','Check read access and the size of the library.');
      else if(error.message==='memory_letter_lock')p.failure=tr('OB 未接受这次操作，请核对署名、锁的归属和解锁时间。','Check the signature, lock ownership and unlock time.');
      else p.failure=write?tr('保存结果未确认，请先返回信箱核对，避免重复写入。','Save unconfirmed. Check the mailbox before trying again.'):tr('无法读取 OB 数据，请稍后重试。','Could not load data from OB. Try again later.');
    }finally{
      p.loading=false;
      if(current()){
        refresh(s);
        if(operation.action==='rankPreview'||operation.action==='previewImport')
          view.querySelector('[data-ranking-counts],[data-transfer-preview]')?.scrollIntoView({block:'center'});
      }
    }
  }
  function nativeStatus(p){
    if(p.loading)return status(tr('正在读取 OB…','Loading from OB…'));
    return p.failure?status(p.failure):'';
  }
  function networkPage(s){
    const p=s.screen;
    if(!p.data)return nativeStatus(p)+(live&&!p.loading?btn('reloadOB',tr('重新加载','Reload')):'');
    const {nodes}=p.data;
    if(!nodes.length)return '<div class="mem-map"><div class="mem-empty">'+status(tr('还没有概念。在记忆里用 [[概念]] 标记关键词，同一条记忆里的概念就会连起来。','Use [[concept]] in a memory to connect terms that appear together.'))+link('library')+'</div></div>';
    const tool=(key,name,path)=>'<button type="button" data-graph-action="'+key+'" aria-label="'+name+'" title="'+name+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg></button>';
    return '<div class="mem-map"><svg class="mem-graph" role="group" data-keep-language aria-label="'+tr('记忆网络','Memory network')+'">'+
      '<defs><linearGradient id="mem-link" gradientUnits="userSpaceOnUse" x2="1"><stop/><stop offset=".5" stop-opacity=".32"/><stop offset="1"/></linearGradient>'+
      '<radialGradient id="mem-glow"><stop stop-opacity=".2"/><stop offset="1" stop-opacity="0"/></radialGradient></defs>'+
      '<g data-viewport></g></svg><div class="mem-graph-controls">'+
      (nodes.length<=30?'':'<label class="mem-locate"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/></svg>'+
        '<select data-keep-language aria-label="'+tr('定位概念','Find concept')+'"><option value="">'+tr('全图','Overview')+'</option>'+
        nodes.map((n,i)=>'<option value="'+i+'">'+esc(n.label)+'</option>').join('')+'</select></label>')+
      tool('out',tr('缩小','Zoom out'),'M5 12h14')+tool('in',tr('放大','Zoom in'),'M5 12h14M12 5v14')+
      tool('fit',tr('全图','Fit map'),'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5M9 12h6m-3-3v6')+
      '</div><div class="mem-matches" aria-live="polite"></div></div>';
  }
  function organizedByCharacter(item){
    if(!Number.isFinite(item.autoOrganizedAt))return '';
    const stamp=new Date(item.autoOrganizedAt).toLocaleString(systemLocale()==='en'?'en-GB':'zh-CN',
      {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
    return '<small class="mem-origin">'+tr('角色自动整理','Organized by character')+' · '+esc(stamp)+'</small>';
  }
  function card(item){
    if(item.material?.origin==='document')
      return btn('catHit:'+session().screen.docs.indexOf(item),'<strong data-keep-language>'+esc(item.title)+'</strong><span data-keep-language class="mem-summary">'+
        esc(item.text)+'</span><small>'+tr('资料 · 第 ','Document · Paragraph ')+item.material.paragraph+tr(' 段','')+' · v'+item.material.version+'</small>','glass mem-card');
    const marker=[item.pin?tr('置顶','Pinned'):'',item.anchor?tr('锚点','Anchor'):'',item.hidden?tr('已遗忘','Forgotten'):''].filter(Boolean);
    if(item.localOnly&&item.canReauthorize&&item.legacyRevision)marker.push(tr('可重新授权','Can restore access'));
    return btn('detail:'+esc(item.id),'<strong data-keep-language>'+esc(item.title)+'</strong><span class="mem-summary" data-keep-language>'+esc(item.text)+'</span><small>'+
      [label(item.category),esc(item.date)||tr('日期未知','Unknown date'),...marker].join(' · ')+'</small>'+
      (item.material||item.folder||item.tags?.length?entryInfo(item):'')+organizedByCharacter(item),'glass mem-card');
  }
  function sourceKey(m){
    const sources=session().screen.sources??=[];
    return 'source:'+(sources.push(m)-1);
  }
  function original(m){
    const author=m.author==='system'?tr('系统','System'):m.author==='user'?tr('我','Me'):esc(name(role()));
    const date=m.createdAt?new Date(m.createdAt).toLocaleString():'—';
    return btn(sourceKey(m),'<strong data-keep-language>'+author+'</strong><small>'+esc(date)+'</small><span data-keep-language class="mem-summary">'+esc(m.text||m.kind||'…')+'</span>','glass mem-card');
  }
  function searchLongTerm(s,p){
    cancelSearch(s);
    p.hits=undefined;
    p.change=undefined;
    p.docs=[];
    const query=p.query.trim(),id=route.roleId;
    if(!live||!['library','history'].includes(p.key)||p.mode!==0||!s.settings.retrieve||!query||query.length>256)return;
    const {signal}=s.searchRequest=new AbortController();
    const current=()=>!signal.aborted&&sessions.get(id)===s&&id===route.roleId&&route.page==='memory'&&
      s.screen===p&&s.settings.retrieve&&p.mode===0&&p.query.trim()===query;
    s.searchTimer=setTimeout(async()=>{
      if(!current())return;
      try{
        const ref=await binding(id);
        if(!current())return;
        const data=await modelClient().memoryRequest('action',{ref,operation:{action:'search',query}},signal);
        if(!current())return;
        p.change=s.change;
        p.hits=new Set(data.items.map(item=>item.id));
        p.docs=data.items.filter(item=>item.material?.origin==='document');
        const target=view.querySelector('[data-mem-results]');
        if(target)target.innerHTML=results(s);
      }catch{/* Keep local title and text matches when the runtime is unavailable. */}
    },100);
  }
  function resultPage(p,from=0){
    const display=p.key==='saved'?original:card;
    return p.results.slice(from,p.limit).map(display).join('')+
      (p.results.length>p.limit?btn('more',tr('加载更多','Load more')):'');
  }
  function results(s){
    const p=s.screen;
    p.sources=[];
    const query=p.query.trim().toLowerCase();
    const matches=value=>!query||String(value||'').toLowerCase().includes(query);
    let list;
    if(p.key==='saved'){
      list=messages(route.roleId).filter(m=>saved(m)&&matches(m.text)).reverse();
    }else{
      if(!s.online)return offline();
      list=s.items.filter(i=>!i.pendingImport&&Boolean(i.archived)===(p.mode===3)&&(!p.filter||i.category===p.filter)&&
        (p.mode!==1||i.pin)&&(p.mode!==2||i.anchor)&&(p.mode!==4||Number.isFinite(i.autoOrganizedAt))&&
        (matches(i.title)||matches(i.text)||matches(i.folder)||i.tags?.some(matches)||p.hits?.has(i.id)))
        .sort((a,b)=>Number(!!b.pin)-Number(!!a.pin)||(p.mode===4?b.autoOrganizedAt-a.autoOrganizedAt:0));
      if(!p.mode&&!p.filter&&p.query&&p.docs)list.push(...p.docs.filter(i=>s.documents?.some(d=>
        d.authorized&&d.id===i.material.id&&d.version===i.material.version)));
    }
    p.results=list;
    if(!list.length)return status(tr('暂无匹配内容','No matching entries'));
    return resultPage(p);
  }
  function browse(s){
    const p=s.screen;
    const search='<label class="search-capsule">'+uiIcon('search')+'<input type="search" data-mem-query placeholder="'+tr('搜索','Search')+'" value="'+esc(p.query)+'"></label>';
    let filters='';
    if(p.key==='library')filters=chips('filter',categories.map((_,i)=>label(i)),p.filter)+
      (p.filters||p.mode?chips('mode',[label(0),tr('置顶','Pinned'),tr('锚点','Anchors'),tr('已归档','Archived'),tr('角色自动整理','Auto-organized')],p.mode):'');

    return search+filters+(p.key==='library'&&live&&(s.sections||s.profile)?group(link('catalog')):'')+
      '<div class="mem-stack" data-mem-results>'+results(s)+'</div>';
  }
  function toggle(key,text,on,hint=''){
    return '<label class="mem-row"><span>'+text+(hint?'<small>'+hint+'</small>':'')+'</span><input type="checkbox" role="switch" data-mem-field="'+key+'" '+(on?'checked':'')+'></label>';
  }
  function select(key,text,value,choices){
    return '<label class="mem-row">'+text+'<select data-mem-field="'+key+'">'+choices.map(([id,caption])=>
      '<option value="'+id+'" '+(id===value?'selected':'')+'>'+caption+'</option>').join('')+'</select></label>';
  }
  const {mountNetwork}=createMemoryNetwork({view,session,esc,active,tr,btn,status,motionEnabled});
  const {relationNames,originName,entryInfo,catalogPage,profilePage,capturePage,documentPage,
    transferPage,transferAction,historyPage,catalogAction,factPage,factAction,phasePage,
    phaseAction}=createMemoryCatalog({tr,view,esc,btn,group,link,title,status,row,name,role,categories,label,nativeStatus,
    loadNative,refresh,isCurrent:s=>route.page==='memory'&&sessions.get(route.roleId)===s,sync,phoneDialogs,open,toggle});
  const {breathPage,lettersPage,letterPage,saveLetter}=createMemoryLetters({group,tr,esc,btn,nativeStatus,active,row,link,live,uiIcon,title,status,view,
    refresh,loadNative});
  const {rankingPage,settingsPage,detailPage,servicePage,offline,recallPage,organizerPage}=createMemorySettings({tr,group,row,esc,toggle,btn,status,nativeStatus,select,live,link,entryInfo,
    categories,label,messages,route,visibleInChat,conversation,original,sourceKey,
    organizedByCharacter,title,name,role,connection,session,originName,relationNames,
    organizeButton});
  function needsView(s){
    const key=s.screen.key;
    return !s.ready||s.online&&s.summary&&(s.sections?key==='detail':!['memory','saved','letters','composeLetter','letterDetail'].includes(key));
  }
  function mount(){
    // The graph owns its old frame and listeners, including when leaving memory.
    mountNetwork();
    if(route.page!=='memory')return;
    const s=session();
    if(s.loading||!needsView(s))return;
    s.loading=live?sync(s,viewOperation(s,s.screen.key)):setTimeout(()=>{s.ready=true;refresh(s);},300);
  }
  function pageHTML(){
    const s=session(),p=s.screen;
    let end='';
    if(p.key==='memory')end=btn('preferences',uiIcon('tune'),'heading-end model-add','aria-label="'+title('preferences')+'"');
    if(p.key==='library')end='<div class="heading-end mem-library-tools">'+
      btn('network',uiIcon('memNetwork')+tr('记忆网络','Map'),'model-add','aria-label="'+title('network')+'"')+
      btn('filters',uiIcon('tune'),'model-add','aria-label="'+tr('筛选','Filter')+'" aria-expanded="'+Boolean(p.filters||p.mode)+'"')+'</div>';
    if(p.key==='detail'&&s.online){
      const item=s.byId?.get(p.id);
      if(!live||item&&!item.material&&(!item.localOnly||item.legacyRevision))end=btn('editor',uiIcon('pencil'),'heading-end model-add','aria-label="'+title('editor')+'"');
    }
    const pages={memory:homePage,library:browse,history:browse,saved:browse,preferences:settingsPage,advanced:settingsPage,
      forgotten:memorySubset,anchors:memorySubset,network:networkPage,breath:breathPage,letters:lettersPage,composeLetter:letterPage,letterDetail:letterPage,
      timeline:factPage,facts:factPage,edgeEditor:factPage,phase:phasePage,
      catalog:catalogPage,profileView:profilePage,noteForm:capturePage,labelForm:capturePage,captureRules:capturePage,
      documents:documentPage,docForm:capturePage,docReader:documentPage,rebuild:historyPage,transfer:transferPage,
      service:servicePage,organizer:organizerPage,recalled:recallPage,detail:detailPage,editor:detailPage,ranking:rankingPage};
    let body;
    if(needsView(s)){
      body=status(tr('加载中…','Loading…'));
    }else if(!preview&&!s.online){
      end='';
      const notice=live?offline():group(status(unavailable()));
      if(['saved','history'].includes(p.key))body=browse(s);
      else if(p.key==='service'&&live)body=servicePage(s);
      else body=notice+'<div class="mem-grid">'+nav('history','search')+nav('saved','layers')+'</div>';
    }else if(!s.online&&['detail','editor','recalled'].includes(p.key))body=offline();
    else body=pages[p.key](s)+(live&&s.result&&p.key!=='memory'?status(s.result):'');
    return headingAction(title(p.key),end)+'<div class="memory-ui">'+body+(!preview?'':'<footer>'+tr('示例数据 · 仅本次预览','Sample data · Session only')+'</footer>')+'</div>';
  }
  function testConnection(s){
    if(s.testing)return;
    s.testing=true;
    s.testResult=tr('正在测试…','Testing…');
    refresh(s);
    setTimeout(()=>{
      s.testing=false;
      s.online=!s.simulateFailure;
      s.testResult=s.online?tr('连接测试成功','Test passed'):tr('测试失败，请关闭模拟故障后重试','Test failed. Disable simulated failure and retry.');
      s.result='';
      refresh(s);
    },850);
  }
  function organize(s,failed){
    if(s.busy)return;
    s.busy=true;
    s.result='';
    refresh(s);
    setTimeout(()=>{
      s.busy=false;
      if(s.online){
        if(failed)s.logs.splice(s.logs.indexOf(failed),1);
        s.logs.unshift({type:'done',time:time(),count:s.pending});
        s.pending=0;
        s.result=tr('整理完成','Organized');
      }else{
        if(!failed)s.logs.unshift({type:'failed',time:time()});
        s.result=tr('整理失败，请检查服务连接','Failed. Check the connection.');
      }
      refresh(s);
    },1300);
  }
  function apply(s,item){
    const p=s.screen;
    for(const input of view.querySelectorAll('.memory-ui [required]')){
      if(!input.reportValidity())return;
      if(!input.value.trim()){input.focus();return;}
    }
    if(p.key==='editor'){
      const {id,title,text,date,category,legacyRevision}=p.draft;
      if(live)return sync(s,{action:'edit',item:{id,title,text,date,category},...(legacyRevision&&{legacyRevision})},true);
      Object.assign(item,p.draft);
    }else{
      const value={...s.settings};
      const fields=p.key==='advanced'?['retrieve','write','budget','review','retry','advancedQueries']:['read','organize','interval','idle','count'];
      for(const key of fields)value[key]=p.draft[key];
      if(p.key==='preferences'&&value.organize&&!s.settings.organize&&!p.explicitWrite){
        value.write=true;
        value.review=false;
      }
      if(p.key==='advanced'&&p.explicitWrite){
        const parent=memoryHistory.parent();
        if(parent?.key==='preferences')parent.explicitWrite=true;
      }
      if(live)return sync(s,{action:'settings',value},true);
      s.settings=value;
    }
    navigateBack();
  }
  async function click(button){
    const [action,...parts]=button.dataset.mem.split(':'),value=parts.join(':');
    const s=session(),p=s.screen,item=live?s.byId?.get(p.id):s.items.find(i=>i.id===p.id);
    // The first summary establishes which settings route this server supports.
    if(live&&action==='preferences'&&s.loading){
      button.disabled=true;
      if(!await s.loading||!s.online||route.page!=='memory'||sessions.get(route.roleId)!==s||s.screen!==p)return;
    }
    if(live&&action.startsWith('cat')&&action!=='catalog')return catalogAction(s,action,value);
    if(live&&action.startsWith('file'))return transferAction(s,action,value);
    if(live&&p.key==='phase'&&['phaseSave','phaseRun','phaseYes','phaseNo','phaseRefresh'].includes(action))
      return phaseAction(s,action,value);
    if(live&&['structure','moreFacts','edgeEdit','edgeFrom','saveEdge','reverseEdge','removeEdge','splitFact','saveFacts'].includes(action))
      return factAction(s,action,value);
    if(action==='letterDetail')return open('letterDetail',{letter:p.data.letters[Number(value)]});
    if(action==='reloadOB')return loadNative(s,p,{action:p.key==='network'?'network':'inbox'});
    if(p.key==='ranking'&&live){
      if(action==='resetWeights'){
        p.draft={enabled:true,lexical:1,semantic:1,tags:0.65,links:0.35};p.data=null;p.failure='';
        return refresh(s);
      }
      if(action==='indexMore'||action==='reindex'){
        return loadNative(s,p,{action:'indexBatch',restart:action==='reindex'});
      }
      if(action==='saveWeights'||action==='rankPreview'){
        if(!p.draft.lexical&&!p.draft.semantic){
          p.failure=tr('原检索与语义权重至少开启一项。','Set a positive weight for existing or semantic search.');
          return refresh(s);
        }
        if(action==='saveWeights')return sync(s,{action:'settings',value:{...s.settings,hybrid:{...p.draft}}},true);
        const input=view.querySelector('[data-mem-preview]');
        if(!input.value.trim()){input.focus();return;}
        p.query=input.value;
        return loadNative(s,p,{action:'rankPreview',query:p.query,weights:{...p.draft}});
      }
    }
    if(action==='simulate'){
      const input=view.querySelector('[data-ob=query]');
      if(!input.reportValidity()||!input.value.trim()){input.focus();return;}
      return loadNative(s,p,{action:'breath',...p.draft});
    }
    if(action==='sendLetter'||action==='letterLock')return saveLetter(s,p);
    if(live&&action==='editor'&&s.busy)return;
    if(Object.hasOwn(titles,action))return open(action,{id:live?(value||p.id):Number(value)||p.id});
    if(live){
      if(action==='turn'){s.turn=s.logs[Number(value)].turn;return open('recalled');}
      if(action==='restoreLegacy'||action==='unforgetLegacy'){
        if(s.busy||p.key!=='detail'||!item?.localOnly||!item.legacyRevision)return;
        const restore=action==='restoreLegacy';
        if(restore?!item.archived:item.archived||!item.hidden)return;
        return sync(s,{action:restore?'archive':'forget',id:item.id,value:false,legacyRevision:item.legacyRevision});
      }
      if(action==='reauthorize'){
        if(s.busy||p.key!=='detail'||!item?.canReauthorize||!item.legacyRevision||item.hidden||item.archived)return;
        button.disabled=true;
        const confirmed=await phoneDialogs.confirm(tr(
          '允许「'+name(role())+'」读取「'+item.title+'」的当前内容吗？只会重新授权这一条记忆。',
          'Allow '+name(role())+' to read the current contents of “'+item.title+'”? Only this memory will be reauthorized.'));
        if(route.page!=='memory'||sessions.get(route.roleId)!==s||s.screen!==p||s.byId.get(p.id)!==item)return;
        if(!confirmed){button.disabled=false;return;}
        return sync(s,{action,id:item.id,legacyRevision:item.legacyRevision});
      }
      if(action==='test')return sync(s,s.sections?viewOperation(s,p.key):undefined);
      if(action==='run')return sync(s,{action:'run'});
      if(['approve','reject','retry','splitFailed'].includes(action))return sync(s,{action,job:s.logs[Number(value)].job});
      if(action==='delete'){
        if(item.archived||!await phoneDialogs.confirm(tr('删除会移入归档，可恢复。原消息和收藏将保留。','Move to the archive? You can restore it later. Messages and favorites are kept.')))return;
        return sync(s,{action:'archive',id:item.id,value:true},true);
      }
      if(action==='archive')return sync(s,item.material?{action:'archiveBatch',ids:[item.id],archived:!item.archived}:
        {action:'archive',id:item.id,value:!item.archived},true);
    }
    switch(action){
      case 'source':{
        const message=p.sources[Number(value)];
        if(message?.role===route.roleId)showChatSource(message);
        return;
      }
      case 'filters':
        p.filters=!p.filters;
        if(!p.filters&&p.mode){p.mode=0;searchLongTerm(s,p);}
        break;
      case 'mode':
      case 'filter':
        p[action]=Number(value);
        if(action==='mode')searchLongTerm(s,p);
        p.limit=20;
        for(const chip of button.parentElement.children)chip.setAttribute('aria-pressed',String(chip===button));
        view.querySelector('[data-mem-results]').innerHTML=results(s);
        button.scrollIntoView({block:'nearest',inline:'nearest'});
        return;
      case 'more':
        p.limit+=20;
        if(p.results){
          button.outerHTML=resultPage(p,p.limit-20);
          return;
        }
        break;
      case 'apply':return apply(s,item);
      case 'test':return testConnection(s);
      case 'run':return organize(s);
      case 'retry':return organize(s,s.logs[Number(value)]);
      case 'archive':
        item.archived=!item.archived;
        navigateBack();
        return;
      case 'delete':
        if(await phoneDialogs.confirm(tr('删除这条示例记忆？聊天原文和收藏会保留。','Delete this sample memory? Chat and favorites will be kept.'))){
          s.items.splice(s.items.indexOf(item),1);
          navigateBack();
        }
        return;
    }
    refresh(s);
  }
  function updateSearch(event){
    const input=event.target;
    if(route.page!=='memory'||!input.hasAttribute('data-mem-query'))return;
    const s=session(),p=s.screen;
    if(event.type==='compositionstart'||event.isComposing)return cancelSearch(s);
    p.query=input.value;
    p.limit=20;
    searchLongTerm(s,p);
    view.querySelector('[data-mem-results]').innerHTML=results(s);
  }
  view.addEventListener('compositionstart',updateSearch);
  view.addEventListener('compositionend',updateSearch);
  view.addEventListener('input',event=>{
    const input=event.target;
    if(route.page!=='memory'||!input.closest('.memory-ui'))return;
    if(input.hasAttribute('data-mem-query'))return updateSearch(event);
    const s=session(),p=s.screen;
    if(input.dataset.selectEntry){
      p.selected??=new Set();
      if(input.checked)p.selected.add(input.dataset.selectEntry);else p.selected.delete(input.dataset.selectEntry);
      view.querySelector('[data-count]').textContent=tr('已选 ','Selected ')+p.selected.size;
      return;
    }
    if(input.dataset.fact==='filterFolder'){p.folder=input.value;p.limit=20;return refresh(s);}
    if(input.hasAttribute('data-memory-import')){
      p.file=null;p.data=null;p.fileName='';p.notice='';p.failure='';
      view.querySelector('[data-transfer-preview]')?.remove();
      return;
    }
    if(input.hasAttribute('data-doc-file')){
      const file=input.files[0];
      if(!file)return;
      const warn=view.querySelector('[data-cat-alert]');
      if(file.size>96*1024){warn.textContent=tr('请拆为较小的文档。','Split the document into smaller files.');return;}
      file.arrayBuffer().then(bytes=>{
        if(sessions.get(route.roleId)!==s||route.page!=='memory'||s.screen!==p||file!==input.files[0])return;
        const content=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        if(content.includes('\0'))throw Error('Invalid text');
        p.fileContent=content;
        view.querySelector('[data-fact=content]').value=content;
        const heading=view.querySelector('[data-fact=title]');
        if(!heading.value)heading.value=file.name.slice(0,200);
        warn.textContent='';
      }).catch(()=>{warn.textContent=tr('请选择 UTF-8 纯文本。','Choose UTF-8 plain text.');});
      return;
    }
    const field=input.dataset.ob;
    if(field){
      p.draft[field]=input.type==='range'?Number(input.value):input.value;
      if(input.type==='range')input.nextElementSibling.textContent=p.draft[field].toFixed(2);
      if(field==='lockType'||field==='unlockDate'){
        p.failure='';
        view.querySelector('.memory-ui [role=status]')?.remove();
        if(field==='lockType')refresh(s);
      }
      return;
    }
    const key=input.dataset.memField;
    if(!key)return;
    if(key==='simulateFailure'){s.simulateFailure=input.checked;return;}
    if(p.key==='detail'){
      if(live)return sync(s,{action:key,id:p.id,value:input.checked});
      s.items.find(i=>i.id===p.id)[key==='forget'?'hidden':key]=input.checked;
      return;
    }
    if(input.type==='checkbox'){
      p.draft[key]=input.checked;
      if(key==='write'){p.draft.review=!input.checked;p.explicitWrite=true;}
    }
    else if(input.type==='number'||input.tagName==='SELECT')p.draft[key]=Number(input.value);
    else p.draft[key]=input.value;
  });
  async function fromMessage(m,statusNode){
    const s=session();
    if(m.role!==route.roleId||!conversation().includes(m)||!m.text?.trim()){
      statusNode.textContent=tr('没有可保存的文字','No text to save');
      return;
    }
    if(legacyStore.isHistoryOnly?.(m.role,m.id)||m.author==='system'||m.revoked){
      statusNode.textContent=tr('此消息仅供查阅，不写入长期记忆','Read-only message. Memory saving is disabled.');
      return;
    }
    if(!live&&!preview){statusNode.textContent=unavailable();return;}
    if(live){
      if(!m.id||messages(route.roleId).filter(entry=>entry.id===m.id).length!==1){
        statusNode.textContent=tr('无法唯一定位原文','Cannot identify the original message');
        return;
      }
      if(!await phoneDialogs.confirm(tr('保存为长期记忆？','Save as long-term memory?')))return;
      return sync(s,{action:'save',message:m.id}).then(ok=>{
        statusNode.textContent=ok?tr('已保存','Saved'):tr('保存失败','Save failed');
      });
    }
    if(!s.online){statusNode.textContent=tr('连接失败','Connection failed');return;}
    if(s.items.some(i=>i.source===m)){
      statusNode.textContent=tr('已在示例记忆库中','Already in sample memories');
      return;
    }
    if(!await phoneDialogs.confirm(tr('保存为长期记忆？仅本次预览有效。','Save as long-term memory for this preview?')))return;
    s.items.unshift({id:Date.now(),title:Array.from(m.text).slice(0,22).join(''),text:m.text,category:2,
      date:m.createdAt?localDay(new Date(m.createdAt)):'',source:m});
    s.logs.unshift({type:'saved',time:time()});
    statusNode.textContent=tr('已保存为长期记忆（示例）','Saved to sample memories');
  }
  return {pageHTML,mount,open,leave,restore,click,fromMessage,select:selectMemoryRole,binding,live,scroll:()=>session().screen.scroll};
}
