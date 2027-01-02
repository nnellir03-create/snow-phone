/* standalone *//* global createAccountMemory, createMemoryBinding, createMemoryNetwork, createMemoryCatalog, createMemoryLetters, createMemorySettings *//* end standalone */
// Screen state and cancellable reads are scoped to this page instance.
function createMemoryPreview({route,memoryHistory,view,phoneDialogs,legacyStore,systemLocale,esc,role,name,
    cachedPictures,avatar,headingAction,visibleInChat,messages,localDay,showChatSource,
    messageSavedByUser,modelClient,sceneUsage,downloadBlob,uiIcon,render,go,openPage,
    navigateBack,hasScene,conversation,findRole,motionEnabled}){
  const sessions=new Map();
  const accountPage=true/* standalone */&&!!globalThis.document?.querySelector('meta[name="snow-account"]')/* end standalone */;
/* standalone */  const retired=new Set(['run','breath','network','letters','inbox','letter','sendLetter','letterLock','composeLetter','letterDetail',
    'simulate','reloadOB','anchors','forgotten','pin','anchor','forget','reauthorize','restoreLegacy','unforgetLegacy','edit','editor','backup','archiveRole','service']);/* end standalone */
  const live=Boolean(globalThis.SnowPhoneModelClient?.memoryEnabled);
  const preview=false/* standalone */||!live&&location.protocol==='file:'&&globalThis.snowPhoneTestPreview===true/* end standalone */;
  const unavailable=()=>tr('长期记忆未配置','Long-term memory not configured');
  const memoryRoute=operation=>['previewImport','importMemories','exportMemories','reviewTransfer','undoTransfer'].includes(operation.action)?'transfer':'action';
  const {selectMemoryRole,binding,invalidate}=createMemoryBinding({live,preview,accountPage,route,modelClient,findRole,reset(id){
    cancelReads(sessions.get(id));
    sessions.clear();
    memoryHistory.invalidate();
  }});
  view.addEventListener('click',event=>{if(event.target.matches('#snow-space .sp-layer'))glass.close();});
  view.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&view.querySelector('#snow-space .sp-layer:not([hidden])')){event.stopPropagation();glass.close();}
  });
  function showOptions(e){
    const el=e.target;
    if(!accountPage||!el.matches('#snow-space .sp-body select:enabled')||!view.querySelector('#snow-space .sp-layer[hidden]'))return;
    if(e.type==='pointerdown'&&(e.button!==0||e.pointerType==='touch')||e.type==='keydown'&&!['Enter',' '].includes(e.key))return;
    e.preventDefault();
    const s=session(),root=view.querySelector('#snow-space'),r=root.getBoundingClientRect(),a=el.getBoundingClientRect();
    el.focus({preventScroll:true});
    s.screen.chosenSelect=el;
    glass.sheet(s,tr('选择','Choose'),Array.from(el.options,(o,i)=>btn('option:'+i,'<span class="grow" data-keep-language>'+esc(o.textContent)+'</span>'+
      (i===el.selectedIndex?glass.ic('check'):''),'row'+(i===el.selectedIndex?' chosen':''),o.disabled?'disabled':'')).join(''),true);
    const w=Math.min(r.width-32,Math.max(205,a.width)),below=r.bottom-a.bottom-19,above=a.top-r.top-19,up=below<245&&above>below;
    Object.assign(root.querySelector('.sheet').style,{width:w+'px',left:Math.min(r.width-w-16,Math.max(16,a.left-r.left))+'px',
      maxHeight:Math.max(115,up?above:below)+'px',top:up?'auto':a.bottom-r.top+5+'px',bottom:up?r.bottom-a.top+5+'px':'auto'});
  }
  for(const event of ['pointerdown','touchend','keydown'])view.addEventListener(event,showOptions,{passive:false});
  function cancelSearch(s){
    clearTimeout(s.searchTimer);
    s.searchRequest?.abort();
  }
  function cancelReads(s){
    if(!s)return;
    clearTimeout(s.guardTimer);
    clearTimeout(s.proofTimer);
    s.proofRead?.abort();
    cancelSearch(s);
    s.screen?.monitor?.abort();
    s.screen?.read?.abort(new DOMException('page_detached','AbortError'));
    if(s.viewRequest){
      s.viewRequest.abort(new DOMException('page_detached','AbortError'));
      s.viewRequest=null;
      s.busy=s.loading=false;
      s.ready=true;
    }
  }
  function accessLost(s,error){
    if(!s.replyQueue||sessions.get(route.roleId)!==s||
      !/memory_(?:forbidden|search_disabled|source_invalid)|session_required|business_generation_conflict/.test(error.message))return false;
    cancelReads(s);
    invalidate();
    memoryHistory.invalidate();
    const clean={change:s.change+1,items:[],logs:[],turn:{injected:[],tokens:0},settings:{},online:false,
      pending:0,ready:true,replyQueue:true,sections:s.sections,screen:screen('memory')};
    sessions.set(route.roleId,clean);
    refresh(clean);
    return true;
  }
  async function sync(s,operation={action:'view'},back=false){
    if(s.busy||sessions.get(route.roleId)!==s)return false;
/* standalone */    if(s.replyQueue){
      if(retired.has(operation.action)||operation.legacyRevision)return false;
      if(operation.action==='settings'){
        const value={...operation.value};
        delete value.idle;delete value.interval;
        operation={...operation,value};
      }
    }/* end standalone */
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
        if(accessLost(s,error))return false;
        if(s.replyQueue&&error.message==='memory_stale'){
          originalScreen.selected?.clear();
          originalScreen.selectionVersions?.clear();
          originalScreen.data=null;
          if(['describe','connect','changeEdge','label','writeNote','reviseNote','mergeNotes','spaceLink'].includes(operation.action)){
            originalScreen.conflict=[...view.querySelectorAll('[data-fact]')].filter(el=>el.value!==el.defaultValue&&
              ['title','content','tags','folder','category','entity','aliases','state','eventOn','relation','weight','description','edgeDescription','edgeWeight','edgeType'].includes(el.dataset.fact))
              .map(el=>[el.closest('label')?.firstChild?.textContent||el.dataset.fact,el.value]);
            originalScreen.stale=true;
          }
          if(['noteForm','docForm','labelForm','docReader','edgeEditor'].includes(originalScreen.key))originalScreen.stale=true;
        }
        failure=error.message==='memory_input_too_large'?tr('当前预算不足以容纳输入，请调整记忆预算。','The input exceeds the memory budget.'):
/* standalone */          error.message==='memory_anchor_limit'?tr('已达到 24 条锚点上限，请先解除一条。','Release an anchor first. The limit is 24.'):
          error.message==='memory_flag_conflict'?tr('置顶和锚点不能同时开启','Pinned and anchor are mutually exclusive'):/* end standalone */
          error.message==='memory_stale'&&operation.action==='reviewTransfer'?tr('记忆库已变化。请撤销这批待审导入，重新预览并核对文件。','The library has changed. Discard this pending import and preview the file again.'):
/* standalone */          error.message==='memory_stale'&&operation.legacyRevision?tr('记忆或授权已变化，请在详情中核对最新内容。','The memory or its permissions changed. Review the latest details before trying again.'):
          error.message==='memory_review_failed'?tr('授权未能保存。内容可能已更新，请重新打开详情核对。','Read access could not be saved. The content may have changed. Reopen the details to check.'):/* end standalone */
          error.message==='memory_stale'?tr('空间或内容已变化，请刷新并重新选择。','Space or content changed. Refresh and select again.'):
          error.message==='memory_forbidden'?tr('当前权限不允许此操作。','Access denied. Check permissions.'):
          tr('操作未确认，请核对记录。','Operation unconfirmed. Check activity.');
        data=await request({action:'view'});
      }
      if(!current())return false;
      if(data.state==='done'&&data.job)return true;
      if(operation.summary===true&&Number.isSafeInteger(data.summary?.count)/* standalone */&&(accountPage||data.replyQueue||Number.isSafeInteger(data.summary?.anchors))/* end standalone */){
        s.sections=modelClient().memorySections;
        s.summary=data.summary;
        s.center=data.center;
        s.replyQueue=accountPage||data.replyQueue||s.replyQueue;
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
        if(m.role!==id||!sources.has(m.id))continue;
        if(!visibleInChat(m)){sources.set(m.id,null);continue;}
        sources.set(m.id,sources.get(m.id)===undefined&&!m.revoked?{index,message:m,text:m.text,revision:m.revision,v:m.v}:null);
      }
      const turn=log=>({time:log?.time,toolOnly:log?.toolOnly,diagnostics:log?.diagnostics,reason:log?.reason,tokens:log?.tokens??0,injected:log?.injected||[]});
      const logs=(data.logs??[]).map(log=>({...log,created:log.time,time:new Date(log.time).toLocaleString(),turn:turn(log)}));
      Object.assign(s,{facts:null,factIds:null,selectable:[]},data,{sources,byId,summary:undefined,logs,turn:turn(data.logs?.find(l=>l.type==='recall')),
        result:failure||(Number.isInteger(data.claimed)?tr('本次领取 '+data.claimed+' 批，结果见整理记录。','Claimed '+data.claimed+' batches. Check the activity log.') : ''),testResult:tr('已连接','Connected')});
      if(accountPage)s.replyQueue=true;
      if(!failure&&['spaceBind','spaceSelect','spaceCreate','spaceRestore','spaceRetire'].includes(operation.action)){
        memoryHistory.invalidate();
        s.screen=screen('catalog');
      }
      if(failure)return false;
      if(back&&route.page==='memory'&&s.screen===originalScreen)navigateBack();
      return true;
    }catch(error){
      if(!current())return false;
      if(accessLost(s,error))return false;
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
    rankTest:['模拟长期记忆检索','Preview long-term recall'],proposal:['审核提案','Review proposal'],linksView:['有向关系','Directed link'],roleLimit:['角色记忆权限','Memory limits'],schedule:['空间计划','Space schedule'],glassChat:['本轮记忆','Memory used in a reply'],
    archiveView:['已归档','Archived'],foldersView:['目录管理','Manage folders'],queueView:['选择用户消息','Select messages'],stageSettings:['摘要设置','Summary settings'],
    spaceGraph:['实体关系图','Entity graph'],toolPanel:['模型工具测试','Model tool test'],toolReviews:['待审工具写入','Pending tool writes'],
    memory:['记忆中心','Memory'],library:['记忆库','Memories'],history:['记忆搜索','Memory search'],
/* standalone */    forgotten:['主动遗忘','Forget'],anchors:['Anchor','Anchor'],network:['记忆网络','Memory network'],
    breath:['Breath 模拟','Breath'],letters:['Letters','Letters'],composeLetter:['写信','Write a letter'],letterDetail:['信件','Letter'],/* end standalone */
    organizer:['记忆整理','Organize memories'],preferences:['记忆设置','Memory settings'],
    ranking:['混合检索','Hybrid recall'],
    vector:['Embedding','Embedding'],indexer:['向量索引','Vector index'],
    phase:['阶段摘要','Phase summaries'],phaseSources:['摘要依据','Summary sources'],
    spacesView:['记忆空间','Memory space'],batchView:['批量整理','Batch edit'],catalog:['管理记忆','Manage memories'],noteForm:['手写记忆','Written memory'],profileView:['我的空间档案','My space profile'],
    documents:['参考资料','Documents'],docForm:['编辑资料','Edit document'],docReader:['资料原文','Original document'],
    captureRules:['提取偏好','Extraction preferences'],rebuild:['历史重整','Rebuild history'],labelForm:['批量整理','Batch edit'],
    transfer:['导入与导出','Import and export'],
    timeline:['人物与时间线','People and timeline'],facts:['人物与事件','People and events'],edgeEditor:['有向关系','Directed link'],
    /* standalone */service:['服务信息','Service information'],/* end standalone */advanced:['高级设置','Read and write rules'],
    recalled:['最近一次读取','Last read'],saved:['消息收藏','Saved messages'],
    detail:['记忆详情','Memory details']/* standalone */,editor:['编辑记忆','Edit memory']/* end standalone */
  };
  const categories=[['全部','All'],['偏好','Preferences'],['事件','Events'],['关系','Relationships'],
    ['人物','People'],['角色自身','Character'],['持续事项','Ongoing']];
  if(live)categories.push(['虚构','Fiction'],['推测','Inference']);
  const title=key=>tr(...titles[key]);
  const label=index=>tr(...categories[index]);
  function session(){
    if(!preview&&!sessions.has(route.roleId)){
      selectMemoryRole(route.roleId);
      sessions.set(route.roleId,{replyQueue:accountPage,change:0,items:[],logs:[],turn:{injected:[],tokens:0},settings:{},online:false,ready:!live,pending:0,screen:screen('memory')});
    }
/* standalone */    if(!sessions.has(route.roleId)){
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
    }/* end standalone */
    return sessions.get(route.roleId);
  }
  function screen(key,extra={}){
    return {key,query:'',filter:0,mode:0,limit:20,scroll:0,...extra};
  }
  const viewSections={library:'library',history:'library',/* standalone */anchors:'library',forgotten:'library',/* end standalone */detail:'library',
    timeline:'timeline',facts:'timeline',preferences:'settings',ranking:'settings',indexer:'settings',vector:'manage',phase:'settings',organizer:'organizer',
    linksView:'manage',schedule:'manage',spacesView:'manage',batchView:'manage',catalog:'manage',profileView:'manage',rebuild:'manage',documents:'manage',transfer:'manage'};
  function viewOperation(s,key){
    if(key==='memory')return {action:'view',summary:true};
    if(accountPage&&['library','archiveView','foldersView'].includes(key))return {action:'view',section:'manage'};
    if(accountPage&&['catalog','schedule'].includes(key))return {action:'view'};
    const section=s.sections&&viewSections[key];
    return section?{action:'view',section}:{action:'view'};
  }
  function open(key,extra={}){
    const s=session();
/* standalone */    if(s.replyQueue&&retired.has(key))return;
    if(!s.replyQueue&&['spaceGraph','toolPanel','toolReviews','vector','indexer'].includes(key))return;/* end standalone */
    cancelReads(s);
    if(route.page==='memory'){
      s.screen.scroll=view.scrollTop;
      memoryHistory.push(s.screen);
    }
    const fresh=['foldersView','archiveView','schedule','spacesView','batchView','vector','indexer','ranking','organizer','library',/* standalone */'anchors','forgotten',/* end standalone */'phase','catalog','profileView','rebuild','documents','transfer'].includes(key);
    if(live&&(route.page!=='memory'||fresh||s.sections&&(key==='preferences'||(['timeline','facts'].includes(key)&&!s.facts))))s.ready=false;
    s.screen=screen(key,extra);
    if(key==='phaseSources')void loadNative(s,s.screen,{action:'stageOriginals',stage:extra.stage},true);
    else if(key==='spaceGraph')void loadNative(s,s.screen,{action:key},true);
    else if(key==='toolPanel'||key==='toolReviews')void account.request(s,{action:key},true);
/* standalone */    else if(key==='network'||key==='letters')void loadNative(s,s.screen,{action:key==='network'?'network':'inbox'},true);/* end standalone */
    if(route.page!=='memory')go('memory');
    else if(live&&s.online&&s.ready&&key==='detail'&&s.byId?.has(extra.id))drawMemory(0);
    else openPage('memory');
  }
  function leave(){
    if(route.page==='memory'){
      cancelReads(session());
      session().screen.scroll=view.scrollTop;
      if(session().replyQueue)session().screen.detached=true;
    }
    return route.page==='memory'?session().screen:undefined;
  }
  function restore(previous){
    cancelReads(sessions.get(route.roleId));
    if(previous.memoryScreen&&(!accountPage||Object.hasOwn(titles,previous.memoryScreen.key)))session().screen=previous.memoryScreen;
    else if(previous.page==='memory')session().screen=screen('memory');
    if(!live||previous.page!=='memory')return;
    const s=session(),p=s.screen;
    if(s.replyQueue&&p.detached){
      delete p.detached;
      p.change=undefined;
      p.data=null;p.hits=undefined;p.docs=[];p.results=[];p.sources=[];
      if(p.key==='spaceGraph')void loadNative(s,p,{action:'spaceGraph'},true);
    }
    if(p.key==='memory'&&(!s.online||s.replyQueue)||s.replyQueue&&viewSections[p.key]&&p.change!==s.change)s.ready=false;
    if(p.key==='toolPanel'||p.key==='toolReviews'){
      s.screen=screen(p.key);
      void account.request(s,{action:p.key},true);
      return;
    }
    if(p.key==='phase')p.draft=undefined;
    if(p.key==='rebuild'){p.progressLoaded=false;p.groups=null;p.data=null;}
    if(p.change===s.change)return;
    if(p.query&&['library','history'].includes(p.key))searchLongTerm(s,p);
    if(p.data&&[/* standalone */'network','breath',/* end standalone */'spaceGraph'].includes(p.key))void loadNative(s,p,{action:p.key,...p.draft});
  }
  function drawMemory(position){
    view.innerHTML=cachedPictures(pageHTML());
    mount();
    view.scrollTop=position;
  }
  function refresh(s){
    if(route.page!=='memory'||sessions.get(route.roleId)!==s)return;
    const position=view.scrollTop;
    if(live&&s.ready&&s.online&&['memory','library',/* standalone */'network',/* end standalone */'spaceGraph'].includes(s.screen.key))return drawMemory(position);
    render();
    view.scrollTop=position;
  }
  const btn=(action,content,cls='soft',attrs='')=>'<button type="button" class="'+cls+'" data-mem="'+action+'" '+attrs+'>'+content+'</button>';
  const nav=(key,icon,hint='')=>btn(key,uiIcon(icon)+'<span>'+title(key)+'</span>'+(hint?'<small>'+hint+'</small>':''),'glass');
  const group=html=>accountPage?'<section class="box pad">'+html+'</section>':'<section class="glass">'+html+'</section>';
  const row=(key,value)=>'<div class="mem-row"><span>'+key+'</span><small>'+value+'</small></div>';
  const status=text=>'<div role="status">'+text+'</div>';
  const link=(key,text=title(key))=>btn(key,text+(session().replyQueue?'':'<span>›</span>'),'mem-row');
  const saved=m=>messageSavedByUser(m)||m.remembered;
  const active=s=>s.items.filter(item=>!item.archived&&!item.pendingImport);
  const time=()=>new Date().toTimeString().slice(0,5);
  const connection=s=>s.online?tr('已连接','Connected'):tr('连接失败','Connection failed');
  function organizeButton(s){
    const queued=s.replyQueue?(s.spaceQueued??s.queued):0;
    const ready=s.replyQueue?queued>=5&&!!s.organizerSpace:!!s.pending;
    return btn(/* standalone */!s.replyQueue?'run':/* end standalone */'spaceCheck',s.busy?tr('整理中…','Organizing…'):s.replyQueue?tr('立即检查','Check now'):tr('立即整理','Organize now'),'primary',s.busy||s.effective?.auto===false||!ready?'disabled':'');
  }
  // Presentation from the reviewed Snow Space design. State and writes belong to the bound account.
  const glass=(()=>{
    const paths={
     newest:'M4 5h10M4 10h7M4 15h4M17 4v16m-4-4 4 4 4-4',
     oldest:'M4 19h10M4 14h7M4 9h4M17 20V4m-4 4 4-4 4 4',
     libraryIcon:'M5 5a7 3 0 1 0 14 0 7 3 0 1 0-14 0M5 5v14a7 3 0 0 0 14 0V5M5 12a7 3 0 0 0 14 0',
     nodes:'M4 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M15 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M9.5 18a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M9 6h6M7.6 8.2l3.3 7.5m5.5-7.5-3.3 7.5',
     back:'M15.5 5 8.5 12l7 7',go:'m9 5 7 7-7 7',lock:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',tune:'M3 6h6m4 0h8M3 12h11m4 0h3M3 18h3m4 0h11M9 4h4v4H9zM14 10h4v4h-4zM6 16h4v4H6z',
     close:'m6 6 12 12M6 18 18 6',plus:'M12 4v16M4 12h16',minus:'M4 12h16',fit:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5M9 12h6m-3-3v6',search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5.5',
     inbox:'M3 13 6 5h10m4 5 1 3v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5h5l1.5 3h5l1.5-3h5M17 2v6m-3-3h6',folder:'M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Zm0 2h18',
     pulse:'M2 12h5l3-8 4 16 3-8h5',eye:'M3 3l18 18M9 5.4A11 11 0 0 1 12 5c6 0 10 7 10 7a19 19 0 0 1-3.2 4.1M6.1 7A17 17 0 0 0 2 12s4 7 10 7c1.8 0 3.4-.6 4.8-1.4M10 10a3 3 0 0 0 4 4',
     pen:'m4 16 13-13a2.8 2.8 0 0 1 4 4L8 20l-5 1Zm10-10 4 4M4 16l4 4',
     clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2',person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21c0-5 3-7 8-7s8 2 8 7',file:'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h6',book:'M5 3h14v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 19a2 2 0 0 1 2-2h13M10 3v8l2.5-2L15 11V3',
     share:'M4 13v7h16v-7M12 3v12M7 8l5-5 5 5',link:'M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2',chart:'M3 5h18M3 12h13M3 19h8',box:'M3 4h18v5H3zM5 9v11h14V9m-10 5h6',check:'m4 12 5 5L20 6',chat:'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4 1-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 7h.2M12 11h.2m4.8 0h.2',
     dots:'M5 12h.1m6.9 0h.1m6.9 0h.1',map:'M15 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm14 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12 8v3M5 15v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2'
    };
    const ic=k=>k?'<svg class="ic '+(k==='go'?'chev':'')+'" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(k==='dots'?3.6:1.65)+'" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>':'';
    Object.assign(paths,{
     down:'m6 9 6 6 6-6',arrow:'M4 12h16m-6-6 6 6-6 6',south:'M12 3v18m-6-6 6 6 6-6',
     graph:'M14 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm14 1a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9.6 8 6.3 14.3m6.5-6.8L17.4 15M8 17.2l8 .6',
     list:'M8 5h13M8 12h13M8 19h13M3 5h.6M3 12h.6M3 19h.6',
     stack:'M2 7 12 2l10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5',
     archive:'M3 4h18v5H3zM5 9v11h14V9m-10 5h6',
     card:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Zm6 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm-6 7q4-6 8 0m1-7h4m-4 4h4',
     tune:'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
     coast:'M2 15l6-9 5 7 3-5 6 7M3 18q2-2 5 0t5 0 5 0 4 0M2 21q2-2 5 0t5 0 5 0 5 0M16 4a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 1 1 3.4 0Z',
     train:'M5 5q0-3 7-3t7 3v11q0 2-2 2H7q-2 0-2-2V5ZM5 11h14M12 5v6M6 5h12M8 15h.4M16 15h.4M8 18l-3 4m11-4 3 4M7 20h10',
     coffee:'M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 10h2a3 3 0 0 1 0 6h-2M7 3v3m4-4v4m4-3v3M2 22h18',
     camera:'M4 7h3l2-3h6l2 3h3q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2Zm12 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
     sun:'M5 15a7 7 0 1 1 14 0M2 15h20M5 19h14m-10 3h6M12 2v2M4 6l2 2m12 0 2-2',
     bag:'M4 7h16v14H4zM9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3M8 7v14m8-14v14',
     star:'m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
     place:'M19 10q0 5-7 12-7-7-7-12a7 7 0 1 1 14 0Zm-4 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
     layer:'M4 3h16v18H4zM4 9h16M10 9v12',time:'M3 5v14m4-13h14M7 12h10M7 18h13',
     gear:'M10 2h4l.7 2.8 2.1 1.3 2.9-.7 2 3.6-2.1 2V13l2.1 2-2 3.6-2.9-.7-2.1 1.3L14 22h-4l-.7-2.8-2.1-1.3-2.9.7-2-3.6 2.1-2v-2l-2.1-2 2-3.6 2.9.7 2.1-1.3ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
    });
    const box=(text,pad=false)=>'<div class="box'+(pad?' pad':'')+'">'+text+'</div>';
    const cap=(text,end='')=>'<div class="caption"><span>'+text+'</span>'+(end?'<span>'+end+'</span>':'')+'</div>';
    const sub=text=>'<span class="sub">'+text+'</span>';
    const next=(key,text,end='',desc='')=>btn(key,'<span class="grow">'+text+(desc?sub(desc):'')+'</span><span class="trail">'+end+ic('go')+'</span>','row');
    const field=(key,text,value,hint)=>'<label class="row"><span class="grow">'+text+sub(hint)+'</span><input type="checkbox" role="switch" data-mem-field="'+key+'" '+(value?'checked':'')+'></label>';
    const who=()=>'<span data-keep-language>'+esc(name(role()))+'</span>';
    const space=s=>(s.spaces?.target??s.center?.target)==='private'||(!s.spaces&&s.currentSpace?.startsWith('private:'))?tr('角色私有','Private'):esc(s.spaces?.choices?.find(x=>x.id===s.spaces.space)?.name||s.center?.name||'');
    function center(s){
      const c=s.center;
      if(!c)return status(tr('正在读取记忆空间…','Loading space…'));
      const stat=(v,t)=>'<div><b>'+v+'</b><small>'+t+'</small></div>';
      const tile=(key,icon,text,desc)=>btn(key,ic(icon)+'<strong>'+text+'</strong><small>'+desc+'</small>','tile');
      return '<div class="identity">'+btn('spacesView','<span class="persona" aria-hidden="true">✿</span><span class="grow"><strong data-keep-language>'+esc(name(role()))+
        '</strong><small>'+tr('记忆空间 · ','Space · ')+space(s)+(c.target==='private'?'':c.target==='follow'?tr(' · 跟随当前空间',' · Follow active space'):tr(' · 固定绑定',' · Fixed'))+'</small></span>'+ic('go'),'identity-line')+
        '<div class="stats">'+stat(s.summary?.count??active(s).length,tr('长期记忆','Memories'))+stat(c.reviews,tr('待审核','To review'))+'</div></div>'+
        '<div class="tiles">'+tile('library','libraryIcon',tr('记忆库','Library'),tr('查找、编辑与归档','Find, edit and archive'))+
        tile('preferences','tune',tr('角色行为','Behavior'),tr('设置角色如何读写','Read and write rules'))+
        tile('vector','nodes','Embedding',tr('服务地址与向量模型','Provider and model'))+
        tile('indexer','stack',tr('向量索引','Vector index'),tr('生成或更新记忆向量','Build or update vectors'))+
        tile('ranking','chart',tr('混合检索','Hybrid recall'),tr('调整排序，试查记忆','Tune and preview ranking'))+'</div>';
    }
    function settings(s){
      const p=s.screen,d=p.draft??={...s.settings,...s.roleBehavior},pair=html=>'<div class="box role-pair">'+html+'</div>';
      if(p.key==='roleLimit')return box(select('count',tr('每轮上限','Per-turn limit'),d.count,Array.from({length:10},(_,i)=>[i+1,i+1]))+
        sub(tr('长期记忆、资料、阶段摘要和主动读取共用本轮条数及 '+d.budget+' 字节的预算。','Memories, documents, summaries and tool reads share this limit and the '+d.budget+'-byte budget.')),true)+btn('apply',tr('保存上限','Save limit'),'primary');
      return cap('<span>'+tr('当前角色 · ','Current character · ')+who()+'</span>')+
        pair(field('read',tr('允许读取记忆','Allow memory access'),d.read,tr('允许按对话需要查阅记忆。','Look up memories when needed.'))+
          field('organize',tr('自动整理','Auto organize'),d.organize,tr('每 '+s.checkInterval+' 分钟检查。满 5 条后，每个会话最多整理 20 条。','Check every '+s.checkInterval+' min. At 5 entries, take up to 20 per chat.')))+
        pair(field('recallRole',tr('唤起回忆','Recall memories'),d.recallRole,tr('回复时想起相关内容。','Recall relevant details when replying.'))+
          field('writeRole',tr('主动写入回忆','Proactive writing'),d.writeRole,tr('主动提出值得记住的内容。','Suggest what to remember.')))+
        box(next('roleLimit',tr('每轮记忆上限','Per-turn limit'),d.count+tr(' 条',' entries'))+
          next('advanced',tr('查询与写入规则','Read and write rules'),d.budget+tr(' 字节',' bytes'),tr('设置检索范围、写入审核和重试。','Set search scope, review and retries.')))+
        box(s.toolAllowed===false||!s.effective.read||!s.settings.retrieve?'<div class="row" aria-disabled="true"><span class="grow">'+tr('模型工具测试','Model tool test')+sub(tr('请先允许角色使用记忆并开启读取与扩展检索。','Enable memory in character permissions first.'))+'</span>'+ic('lock')+'</div>':next('toolPanel',tr('模型工具测试','Model tool test'),'',tr('测试角色能查什么、能提交哪些写入。','Check what this character can read or propose.')));
    }
    function hub(s){
      const x=s.spaces,read=s.effective.read&&s.settings.retrieve;
      const recent=s.logs.findIndex(l=>l.type==='recall'&&l.turn?.injected?.length);
      return cap(tr('空间档案','Space profile'),space(s))+
        btn('profileView','<div class="summaryRow"><div class="grow"><strong>'+tr('角色眼中的我','How they know me')+'</strong>'+sub('user.md · '+(x?.locked?tr('已锁定','Locked'):x?.automatic?tr('按证据自动追加','Append verified facts'):tr('手动维护','Manual')))+'</div></div>'+
        '<span data-keep-language class="snippet">'+esc(!read?tr('读取权限已关闭','Reading disabled'):x?.markdown||tr('还没有填写档案','No profile yet'))+'</span>','box reviewcard')+
        box(next('documents',tr('参考资料','Documents'),s.documents.length+tr(' 份',' files'),tr('添加资料，决定角色可以查阅哪些原文。','Add sources and control access to their text.'))+
          (read?next('timeline',tr('人物与时间线','People and timeline'),'',tr('查看人物别名、事件日期与进展。','Review names, dates and event progress.')):''))+
        cap(tr('当前角色的私聊','Private chat'),who())+
        box(next('saved',tr('消息收藏','Saved messages'),messages(route.roleId).filter(saved).length+tr(' 条',' entries'),tr('查找收藏的原话，返回消息出处。','Find saved quotes in their original chat.'))+
          next('glassChat',tr('本轮记忆','Memory used in a reply'),'',tr('从一条回复查看它用到的记忆。','See which memories informed a reply.'))+
          (read&&recent>=0?next('turn:'+recent,tr('最近一次读取','Last recall'),'',tr('查看最近一次检索命中与未选入的原因。','Inspect recent matches and exclusions.')):''))+
        '<div class="safe">'+ic('lock')+tr('空间资料按权限共享，私聊和收藏只属于当前角色。','Space materials follow access grants. Chats and saved quotes stay private.')+'</div>';
    }
    function record(i){
      const ref=i.material?.origin==='document',p=session().screen;
      const updated=i.material?.updated??i.updated??i.autoOrganizedAt;
      const date=Number.isFinite(updated)?localTime(updated):i.date;
      const html='<span class="grow"><b data-keep-language>'+esc(i.title)+'</b><span class="snip" data-keep-language>'+esc(i.text)+'</span><small>'+
        esc([i.chatQuote?tr('聊天原话','Chat quote'):i.fromHistory?tr('历史重整','History'):i.material?.extracted?tr('整理提取','Extracted'):originName(i.origin||i.material?.origin),i.folder||tr('未分类','Unfiled'),date].filter(Boolean).join(' · '))+'</small>'+
        (i.tags?.length?'<span class="row-tags">'+i.tags.map(t=>'#'+esc(t)).join(' · ')+'</span>':'')+'</span>';
      if(p.multi)return '<label class="record mem-catalog-entry">'+html+'<input class="pickmark" type="checkbox" data-select-entry="'+esc(i.id)+'" '+(p.selected.has(i.id)?'checked':'')+'></label>';
      return btn(ref?(i.documentCard?'catRead:'+esc(i.id):'catHit:'+p.docs.indexOf(i)):'detail:'+esc(i.id),html,'record');
    }
    function library(s){
      const p=s.screen,graph=p.key==='spaceGraph',can=s.effective.read&&s.settings.retrieve&&s.settings.structure!==false;
      const q=p.archive?tr('搜索已归档记忆','Search archived memories'):tr('搜索记忆和资料','Search memories and files');
      if(p.archive){
        const dirs=new Set([...s.spaces?.folders||[],...s.items.filter(i=>i.archived).map(i=>i.folder)].filter(Boolean));
        return '<div class="scrollbox archive-list">'+box('<label class="field"><span>'+tr('搜索归档','Search archive')+'</span><input type="search" data-mem-query placeholder="'+q+'" value="'+esc(p.query)+'"></label>'+
          '<label class="field"><span>'+tr('所在目录','Folder')+'</span><select data-archive-folder>'+
          [['',tr('全部目录','All folders')],...[...dirs].map(v=>[v,v]),['/',tr('未分类','Unfiled')]].map(([id,label])=>'<option value="'+esc(id)+'" '+(id===p.facets?.folder?'selected':'')+'>'+esc(label)+'</option>').join('')+
          '</select></label>'+btn('applyArchive',tr('筛选','Filter'),'soft'),true)+'<div data-mem-results>'+results(s)+'</div>'+
          (p.multi?'':sub(tr('归档内容不会参与召回，打开一条即可恢复。','Archived items are excluded from recall. Open one to restore it.')))+'</div>'+(p.multi?controls(p):'');
      }
      const order=p.oldest?tr('最早更新在前，切换为最近更新','Oldest update first, switch to newest'):tr('最近更新在前，切换为最早更新','Newest update first, switch to oldest');
      const toolbar='<div class="search">'+ic('search')+'<input type="search" data-mem-query maxlength="256" value="'+esc(p.query)+'" placeholder="'+q+'" aria-label="'+q+'">'+btn('filters',ic('tune'),'','aria-label="'+tr('筛选','Filter')+'"')+'</div>'+
        '<div class="toolbar">'+btn('glassDirectory','<span>'+esc(p.facets?.folder==='/'?tr('未分类','Unfiled'):p.facets?.folder||tr('全部目录','All folders'))+'</span>'+ic('down'),'dir','aria-label="'+tr('切换目录','Change folder')+'"')+
        (graph?'':btn('sortTime',ic(p.oldest?'oldest':'newest'),'sort-time','aria-label="'+order+'" title="'+order+'"'))+
        '<div class="segments">'+btn('glassList',tr('列表','List'),'','aria-pressed="'+!graph+'"')+btn('spaceGraph',tr('图谱','Map'),'','aria-pressed="'+graph+'" '+(can&&!p.multi?'':'disabled'))+'</div></div>';
      const content=graph?networkPage(s):'<div class="scrollbox" data-mem-results>'+results(s)+'</div>';
      return toolbar+'<div class="scope">'+content+(p.multi?controls(p):'')+'</div>';
    }
    function controls(p){
      const n=p.selected.size,disabled=n?'':'disabled';
      return '<div class="controlbar">'+btn('selectAll',tr('全选','Select all'),'plain')+
        btn('catMove',tr('移动','Move'),'soft',disabled)+btn('catTags',tr('标签','Tags'),'soft',disabled)+
        (p.archive?'':btn('catMerge',tr('合并','Merge'),'soft',n<2?'disabled':''))+
        btn('catArchive',p.archive?tr('恢复所选 · ','Restore · ')+n:tr('归档','Archive'),'primary',disabled)+'</div>';
    }
    function updateControls(p){
      const bar=view.querySelector('#snow-space .controlbar');
      if(p.multi&&bar)bar.outerHTML=controls(p);
    }
    function count(p){
      const f=p.facets,filters=[...f?.tags||[],f?.topic,f?.origin&&originName(f.origin)].filter(Boolean);
      return (filters.length?'<div class="facet-current">'+btn('clearSummary','<span>'+esc(filters.join(' · '))+'</span>'+ic('close'),'plain')+'</div>':'')+
        cap(p.multi?'<span data-count>'+tr('已选 ','Selected ')+p.selected.size+tr(' 条','')+'</span>':p.archive?tr('已归档 · ','Archived · ')+p.results.length:p.results.length+tr(' 个条目',' entries'),
        btn('batchView',p.multi?tr('取消','Cancel'):tr('批量选择','Select multiple'),'plain'));
    }
    function sheet(s,heading,html,floating=false){
      const root=view.querySelector('#snow-space'),layer=root.querySelector('.sp-layer');
      s.screen.trigger=document.activeElement;
      for(const el of root.querySelectorAll('.sp-head,.sp-body,.memdock'))el.inert=true;
      layer.className='sp-layer'+(floating?' floating':'');
      layer.hidden=false;
      layer.innerHTML='<section class="sheet" role="dialog" aria-modal="true" aria-label="'+heading+'"><div class="flow"><h2>'+heading+'</h2>'+btn('glassClose',ic('close'),'close','aria-label="'+tr('关闭','Close')+'"')+'</div>'+html+'</section>';
      if(floating){
        const trigger=s.screen.trigger,anchor=trigger?.closest('button');
        if(anchor&&root.contains(anchor)&&!layer.contains(anchor)){
          const rect=root.getBoundingClientRect(),a=anchor.getBoundingClientRect(),menu=layer.querySelector('.sheet');
          const create=anchor.dataset.mem==='addMenu',width=Math.min(rect.width-32,create?266:258);
          Object.assign(menu.style,{width:width+'px',top:a.bottom-rect.top+5+'px',left:Math.min(rect.width-width-16,Math.max(16,(create?a.right-width:a.left)-rect.left))+'px',
            maxHeight:Math.max(115,rect.bottom-a.bottom-19)+'px'});
        }
      }
      layer.querySelector('.close').focus({preventScroll:true});
    }
    function close(){
      const root=view.querySelector('#snow-space'),layer=root?.querySelector('.sp-layer');
      if(!layer||layer.hidden)return;
      const p=session().screen;
      if(p.beforeFilters){
        p.facets=p.beforeFilters;delete p.beforeFilters;
        const target=view.querySelector('[data-mem-results]');if(target)target.innerHTML=results(session());
      }
      delete p.batchEdit;
      layer.hidden=true;layer.replaceChildren();
      for(const el of root.querySelectorAll('.sp-head,.sp-body,.memdock'))el.inert=false;
      session().screen.trigger?.focus({preventScroll:true});
    }
    function filter(s){
      const p=s.screen;
      p.beforeFilters=structuredClone(p.facets||{tags:[]});
      sheet(s,tr('筛选','Filters'),'<div class="facet-scroll">'+libraryOptions(s,p)+'</div>'+
        '<div class="facet-footer"><div class="facet-context">'+ic('folder')+esc([p.facets?.folder||tr('全部目录','All folders'),p.query].filter(Boolean).join(' · '))+'</div>'+
        '<div class="pair">'+btn('clearFacets',tr('重置','Reset'))+btn('glassDone',tr('查看结果','Show results')+' · '+p.results.length,'primary')+'</div></div>');
      view.querySelector('.sp-layer .sheet').classList.add('memory-facets');
    }
    function directory(s){
      const p=s.screen,rows=facetRows(s);
      p.dirs=['',...new Set([...s.spaces?.folders??[],...rows.map(i=>i.folder)].filter(Boolean).flatMap(path=>path.split('/').map((_,n,a)=>a.slice(0,n+1).join('/')))),'/'];
      sheet(s,tr('目录','Folders'),p.dirs.map((v,i)=>{
        const n=rows.filter(r=>matchesLibrary(r,{...p.facets,folder:v})&&(!p.query||[r.title,r.text,r.folder,...r.tags||[]].join(' ').toLowerCase().includes(p.query.toLowerCase())||p.hits?.has(r.id))).length;
        return btn('glassFolder:'+i,ic('folder')+'<span class="grow">'+esc(v==='/'?tr('未分类','Unfiled'):v||tr('全部目录','All folders'))+'</span><small>'+n+'</small>'+(v===(p.facets?.folder||'')?ic('check'):''),'row');
      }).join('')+'<div class="rule"></div>'+next('foldersView',tr('管理目录','Manage folders'))+next('archiveView',tr('已归档','Archived')),true);
    }
    function frame(s,caption,body,dock){
      const p=s.screen,lib=['library','spaceGraph','archiveView'].includes(p.key)&&s.online&&!needsView(s);
      const back='<button type="button" data-action="back" class="return back-key" aria-label="'+tr('返回','Back')+'"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M10 4 6 8l4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button>';
      return '<section id="snow-space" lang="'+systemLocale()+'" class="memory-ui account-glass'+(dock?' has-dock':'')+'">'+
        '<header class="sp-head page-heading">'+back+'<h1>'+caption+'</h1>'+(lib&&!p.archive?btn('addMenu',ic('plus'),'','aria-label="'+tr('添加到记忆库','Add to library')+'"'):'')+'</header>'+
        '<div class="sp-body'+(lib?' library':'')+'" aria-label="'+caption+'">'+body+'</div>'+dock+'<div hidden class="sp-layer"></div></section>';
    }
    function nodes(s){
      if(!s.spaces||!s.effective.read||!s.settings.retrieve||s.settings.structure===false)return new Map();
      return new Map([...s.items.filter(i=>i.material?.space===s.spaces.space&&i.readable&&!i.archived&&!i.hidden&&!i.chatQuote),
        ...s.documents.filter(d=>d.space===s.spaces.space&&d.authorized)].map(i=>[i.id,i]));
    }
    function scopeNodes(s){
      const all=nodes(s),p=s.screen;
      if(p.key!=='spaceGraph')return all;
      return new Map((p.data?.nodes||[]).filter(n=>all.has(n.id)).map(n=>[n.id,all.get(n.id)]));
    }
    function relations(s,id){
      const all=id?nodes(s):scopeNodes(s),names=relationNames();
      const list=(s.spaces?.links||[]).flatMap(({source,target,type,weight,description},i)=>{
        if(!all.has(source)||!all.has(target)||id&&id!==source&&id!==target)return [];
        const a=all.get(source),b=all.get(target);
        return [next('editLink:'+i,esc(id?(id===source?'→ '+b.title:'← '+a.title):a.title+' → '+b.title),
          esc(Object.hasOwn(names,type)?names[type]:type)+' · '+weight,esc(description))];
      });
      return {count:list.length,html:list.length?box(list.join('')):sub(tr('还没有关联','No links yet'))};
    }
    function pick(s,from){
      const all=scopeNodes(s);
      if(from&&!all.has(from))return;
      const choices=[...all.values()].filter(x=>x.id!==from&&(!from||!s.spaces.links.some(e=>e.source===from&&e.target===x.id)));
      s.screen.linkFrom=from;
      sheet(s,from?tr('选择关联终点','Choose destination'):tr('选择关联起点','Choose source'),
        (from?'<strong>'+esc(all.get(from).title)+'</strong>'+sub(tr('选择要指向的记忆或已授权资料。','Choose a memory or authorized document.')):'')+
        (choices.map(x=>next((from?'linkTo:':'linkFrom:')+esc(x.id),esc(x.title),x.material?tr('记忆','Memory'):tr('资料','Document'),esc(x.folder||''))).join('')||status(tr('没有可连接的其他条目。','No other entries available.'))));
    }
    function organizer(s,actions,select,queued){
      const pending=s.logs.filter(x=>x.type==='review').length,n=queued||0;
      const profileResult=(code,type)=>({
        off:tr('自动追加未开启','Automatic updates off'),locked:tr('已锁定','Locked'),
        budget:tr('超出读取预算','Over budget'),unavailable:tr('本批未查阅','Not consulted'),
        unchanged:tr('没有新内容','No change'),appended:tr('已追加','Appended'),updated:tr('已更新','Updated'),
        review:type==='rejected'?tr('已忽略','Dismissed'):tr('待审核','Pending review'),
        stale:tr('版本或权限已变化','Version or access changed'),full:tr('档案已满','Profile full')
      })[code];
      const batches=s.logs.filter(log=>log.batch).map(({batch:b,time,type,profileDraft})=>
        '<div class="row" data-memory-batch><div class="grow"><strong>'+esc(time)+'</strong>'+
        (Number.isInteger(b.candidates)&&Number.isInteger(b.background)?sub(tr('本批候选 '+b.candidates+' · 背景消息 '+b.background,
          'Candidates '+b.candidates+' · Background messages '+b.background)):'')+
        (b.profileStatus?sub('user.md · '+esc(profileResult(b.profileStatus,type)||'—')):'')+
        (Number.isInteger(b.related)?sub(tr('参考旧记忆 '+b.related+' 条','Related entries supplied '+b.related)):'')+
        (!b.proposed&&!b.links&&!profileDraft?sub(tr('本批未生成记忆或关系提案。','No memory or relationship changes proposed.')):'')+
        sub(tr('记忆提案 '+b.proposed+' · 关系提案 '+b.links+' · 写入 '+b.written+' · 复用 '+b.reused,
          'Proposed '+b.proposed+' · Links proposed '+b.links+' · Written '+b.written+' · Reused '+b.reused))+
        sub(tr('检查旧记忆 '+b.examined+' · 追加查询 '+b.lookups,'Existing entries checked '+b.examined+' · Follow-up searches '+b.lookups))+'</div></div>');
      const run=s.spaceSchedule;
      const ready=n>=5&&s.effective.auto&&s.organizerSpace&&!['permission','model'].includes(run?.status);
      const nextRun={
        paused:tr('自动整理或角色写入授权已关闭。','Check auto organization and character write access.'),
        permission:tr('当前设备或角色没有整理权限。','The device or character lacks organizer access.'),
        model:tr('整理模型暂不可用，请检查模型配置。','The organizer model is unavailable. Check model settings.'),
        pending:tr('等待服务端首次排期。','Waiting for the first scheduled scan.'),
        due:tr('已到检查时间，等待在线设备领取。','Due for an online device to claim.'),
        scheduled:tr('预计下次检查 ','Next scheduled check ')+new Date(run?.due||0).toLocaleString()
      }[run?.status];
      return cap(tr('待审核 · ','Pending review · ')+(pending+(s.toolCount||0)))+
        box(next('toolReviews',tr('待审工具写入','Pending tool writes'),String(s.toolCount||0),tr('角色提交的写入请求会在这里等你批准。','Review writes requested by this character.')))+
        (pending?'':box('<div class="summaryRow"><div class="grow"><strong>'+tr('没有待审核的提案','No proposals to review')+'</strong>'+sub(tr('新提案会在这里出现。','New proposals will appear here.'))+'</div></div>',true))+
        actions+(batches.length?cap(tr('整理批次','Organization batches'))+box(batches.join('')):'')+cap(tr('空间候选','Candidates'),space(s))+
        box('<div class="flow"><span class="countup">'+n+' <small>/ 5 '+tr('条','entries')+'</small></span><span class="badge">'+
          (ready?tr('可整理','Ready'):!s.effective.auto||['permission','model'].includes(run?.status)?tr('已暂停','Paused'):run?.retrying?tr('等待自动重试','Retry scheduled'):tr('待满 5 条','Waiting for five'))+'</span></div>'+
          '<div class="track">'+Array.from({length:5},(_,i)=>'<i class="'+(i<n?'lit':'')+'"></i>').join('')+'</div>'+
          (nextRun?sub(esc(nextRun)):'')+
          sub(tr('满 5 条后可检查。每个会话最多取 20 条，手选内容会先送审。','Check at five messages, up to 20 per chat. Manual selections require review.'))+
          '<div class="pair">'+btn('glassQueue',tr('选择消息','Select messages'),'soft',select?'':'disabled')+
          btn('spaceCheck',tr('立即检查空间','Check space now'),'primary',ready&&!s.busy?'':'disabled')+'</div>'+
          '<div class="candidate-preference">'+next('schedule',tr('自动检查间隔','Automatic checks'),tr('每 ','Every ')+s.checkInterval+tr(' 分钟',' min'))+
          next('captureRules',tr('提取偏好','Extraction preferences'),'',tr('设置本空间今后优先记住或忽略的内容。','Choose what future extractions in this space should keep or skip.'))+'</div>',true)+
        cap(tr('私聊整理','Private chat'),who())+box(next('phase',tr('阶段摘要','Phase summary'),'',tr('汇总近期对话，设置摘要栏目和更新条件。','Summarize chats and choose sections and update rules.')))+
        cap(tr('空间维护','Manage space'),space(s))+box(next('rebuild',tr('历史重整','Rebuild history'),'',tr('从过去的聊天中补提记忆，逐批审核。','Extract and review past conversations in batches.'))+
          next('transfer',tr('导入与导出','Import and export'),'',tr('从文件导入，或将空间记忆导出为 JSON。','Import a file or export space memories as JSON.')));
    }
    return {field,space,sub,organizer,relations,nodes,scopeNodes,updateControls,pick,center,settings,hub,library,record,count,frame,ic,box,cap,next,filter,directory,close,sheet};
  })();

  function homePage(s){
    if(accountPage)return glass.center(s);
    const items=s.summary?null:active(s);
    const count=s.summary?.count??items.length;
    const stat=(n,text)=>'<div><b>'+n+'</b><small>'+text+'</small></div>';
    if(s.replyQueue){
      if(!s.center)return group(link('library')+link('preferences')+link('catalog'));
      const c=s.center;
      const binding=c.target==='private'?tr('角色私有空间','Private space'):
        esc(c.name)+' · '+(c.target==='follow'?tr('跟随当前空间','Follow active space'):tr('固定绑定','Fixed space'));
      const tile=(key,icon,text,desc)=>btn(key,uiIcon(icon)+'<strong>'+text+'</strong><small>'+desc+'</small>','tile');
      return '<div class="identity">'+btn('spacesView',avatar(role())+'<span class="grow"><strong data-keep-language>'+esc(name(role()))+
        '</strong><small>'+binding+'</small></span>','mem-person identity-line')+
        '<div class="stats">'+stat(count,tr('长期记忆','Memories'))+stat(c.reviews,tr('待审核','To review'))+'</div></div>'+
        '<div class="tiles">'+tile('library','memVault',title('library'),tr('浏览、整理与档案','Browse and organize'))+
        tile('preferences','tune',tr('角色行为','Behavior'),tr('读取与写入权限','Read and write access'))+
        tile('vector','memNetwork','Embedding',tr('模型配置与授权','Model and access'))+
        tile('indexer','layers',tr('向量索引','Vector index'),tr('查看进度与重建','Progress and rebuild'))+
        tile('ranking','memPulse',title('ranking'),tr('权重与检索试算','Weights and preview'))+
        '</div>'+
        (hasScene(route.roleId)?group(sceneUsage(route.roleId)):'');
    }
/* standalone */    return group('<div class="mem-person">'+avatar(role())+'<div><strong data-keep-language>'+esc(name(role()))+'</strong><small>'+(s.replyQueue?tr('账号记忆空间','Account memory space'):'Ombre-Brain')+' · '+connection(s)+'</small></div></div>'+
      '<div class="mem-stats">'+stat(count,tr('长期记忆','Memories'))+stat(s.summary?.anchors??items.filter(i=>i.anchor).length,tr('锚点','Anchors'))+
      btn('saved','<b>'+conversation().filter(m=>m.role===route.roleId&&saved(m)&&visibleInChat(m)).length+'</b><small>'+tr('消息收藏','Saved')+'</small>','')+'</div>')+
      (hasScene(route.roleId)?group('<b>'+tr('各场景最近一次带入','Latest context by scene')+'</b>'+sceneUsage(route.roleId)):'')+
      '<div class="mem-grid mem-home">'+nav('library','memVault',tr('查看、搜索、编辑','Browse and edit'))+
      nav('forgotten','memHidden',tr('遗忘、恢复','Hide and restore'))+
      nav('anchors','memAnchor',tr('已锚定的记忆','Anchored memories'))+
      nav('network','memNetwork',tr('概念关系图','Concept map'))+
      (s.replyQueue?nav('preferences','tune',tr('读取与写入权限','Read and write access')):nav('breath','memPulse',tr('记忆浮现与评分','Recall scores')))+
      nav('letters','forumMail',tr('信件、时间锁','Letters and locks'))+'</div>';/* end standalone */
  }
  function chips(action,labels,current){
    return '<div class="mem-filters">'+labels.map((text,i)=>!text?'':btn(action+':'+i,text,'soft','aria-pressed="'+(i===current)+'"')).join('')+'</div>';
  }
/* standalone */  function memorySubset(s){
    const anchors=s.screen.key==='anchors';
    const items=active(s).filter(item=>anchors?item.anchor:item.hidden);
    const count=items.length+(anchors&&!s.replyQueue?' / 24':'');
    return '<div class="mem-list-title">'+(anchors?tr('已锚定的记忆','Anchored memories'):tr('已遗忘的记忆','Forgotten memories'))+'<b>'+count+'</b></div>'+
      (items.length?items.map(card).join(''):status(anchors?tr('在记忆详情中开启「锚点」，就能在这里找到它。','Turn on Anchor in a memory to list it here.'):tr('没有已遗忘的记忆','No forgotten memories')))+
      (!anchors?group('<p class="mem-hint">'+tr('已遗忘的记忆不会自动浮现。打开单条记忆即可恢复，原文会保留。','These memories stay saved but will not surface automatically. Open one to restore it.')+'</p>'+
        link('library',tr('从记忆库选择要遗忘的记忆','Choose a memory to forget'))):'');
  }/* end standalone */
  // Keep private results on their originating screen. Never render a late response for another role.
  async function loadNative(s,p,operation,opening=false){
    if(p.loading/* standalone */||s.replyQueue&&retired.has(operation.action)/* end standalone */)return;
    const id=route.roleId;
    const current=()=>!read?.signal.aborted&&id===route.roleId&&sessions.get(id)===s&&route.page==='memory'&&p===s.screen;
    const write=false/* standalone */||['sendLetter','letterLock'].includes(operation.action)/* end standalone */;
    const read=write?null:(p.read=new AbortController());
/* standalone */    if(s.sections&&['network','breath'].includes(operation.action))operation={...operation,includeItems:true};/* end standalone */
    p.loading=true;p.failure='';p.data=null;
    if(!opening)refresh(s);
    try{
/* standalone */      if(!live){p.failure=tr('示例未连接记忆库，无法使用此功能。','This preview is not connected to a memory library.');return;}/* end standalone */
      const ref=await binding(id);
      if(!current())return;
      const data=await modelClient().memoryRequest(memoryRoute(operation),{ref,operation},read?.signal);
      if(!current())return;
      if(operation.action==='exportMemories'){
        downloadBlob(new Blob([JSON.stringify(data)],{type:'application/json'}),'SnowPhone-memory-'+Date.now()+'.json');
        p.notice=tr('已生成文件','File prepared');
/* standalone */      }else if(write){
        if(!data.ok)throw Error('memory_change_unconfirmed');
        navigateBack();
        if(s.screen.key==='letters'){
          s.screen.notice=operation.action==='sendLetter'?tr('信件已保存','Letter saved'):tr('信件锁已更新','Letter lock updated');
          void loadNative(s,s.screen,{action:'inbox'});
        }/* end standalone */
      }else if(operation.action==='indexBatch'){
        s.index=data;
        p.indexNotice=true;
      }else{
        if(operation.action==='previewHistory'&&s.replyQueue&&
          (operation.roles!==p.roles||operation.range.from!==p.range.from||operation.range.through!==p.range.through))return;
        if(operation.action==='spaceGraph'&&p.scope){
          data.nodes=data.nodes.filter(n=>p.scope.has(n.id));
          data.edges=data.edges.filter(e=>p.scope.has(e.source)&&p.scope.has(e.target));
        }
        p.data=data;
        p.change=s.change;
        if(operation.action==='rankPreview')s.index=data.index;
      }
    }catch(error){
      if(!current())return;
      if(operation.action==='previewHistory'&&/forbidden|disabled/.test(error.message)){
        p.failure=tr('请核对所选角色的记忆权限、自动整理与写入设置。','Check memory, auto organization and write permissions for the selected characters.');return;
      }
      if(accessLost(s,error))return;
      if(s.replyQueue&&/forbidden|stale/.test(error.message))p.failure=tr('权限或资料已变化，请刷新后重选。','Access or data changed. Refresh and select again.');
      else if(error.message==='memory_search_disabled')p.failure=tr('请先开启读取和扩展记忆检索。','Enable reading and extended memory search first.');
      else if(operation.action==='previewImport')p.failure=tr('请检查 Operit 1.0 JSON 的字段和文件大小。','Check the file size and fields in the Operit 1.0 JSON.');
      else if(operation.action==='exportMemories')p.failure=tr('无法导出，请检查当前角色的读取权限和数据量。','Check read access and the size of the library.');
/* standalone */      else if(error.message==='memory_letter_lock')p.failure=tr('信箱未接受这次操作，请核对署名、锁的归属和解锁时间。','Check the signature, lock ownership and unlock time.');/* end standalone */
      else p.failure=/* standalone */write?tr('保存结果未确认，请先返回信箱核对，避免重复写入。','Save unconfirmed. Check the mailbox before trying again.'):/* end standalone */tr('无法读取记忆数据，请稍后重试。','Could not load memory data. Try again later.');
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
    if(p.loading)return status(tr('正在读取记忆库…','Loading memory library…'));
    return p.failure?status(p.failure):'';
  }
  function networkPage(s){
    const p=s.screen;
    if(!p.data)return nativeStatus(p)+(live&&!p.loading?btn(/* standalone */s.replyQueue?/* end standalone */'reloadGraph'/* standalone */:'reloadOB'/* end standalone */,tr('重新加载','Reload')):'');
    const {nodes}=p.data;
    if(!nodes.length)return '<div class="mem-map"><div class="mem-empty">'+status(/* standalone */s.replyQueue||p.data.mode==='space'?/* end standalone */tr('当前空间还没有可读实体。','No readable entities in this space.')/* standalone */:tr('还没有概念。在记忆里用 [[概念]] 标记关键词，同一条记忆里的概念就会连起来。','Use [[concept]] in a memory to connect terms that appear together.')/* end standalone */)+link('library')+'</div></div>';
    const tool=(key,name,path)=>'<button type="button" data-graph-action="'+key+'" aria-label="'+name+'" title="'+name+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg></button>';
    return '<div class="mem-map"><svg class="mem-graph" role="group" data-keep-language aria-label="'+title(p.key)+'">'+
      '<defs><linearGradient id="mem-link" gradientUnits="userSpaceOnUse" x2="1"><stop/><stop offset=".5" stop-opacity=".32"/><stop offset="1"/></linearGradient>'+
      '<radialGradient id="mem-glow"><stop stop-opacity=".2"/><stop offset="1" stop-opacity="0"/></radialGradient></defs>'+
      '<g data-viewport></g></svg><div class="mem-graph-controls graph-foot">'+
      (accountPage?btn('linksView',tr('管理关系 · ','Manage links · ')+glass.relations(s).count+glass.ic('go'),'hint'):'')+'<div class="zoomset">'+
      (nodes.length<=30?'':'<label class="mem-locate"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/></svg>'+
        '<select data-keep-language aria-label="'+(/* standalone */s.replyQueue?/* end standalone */tr('定位实体','Find entity')/* standalone */:tr('定位概念','Find concept')/* end standalone */)+'"><option value="">'+tr('全图','Overview')+'</option>'+
        nodes.map((n,i)=>'<option value="'+i+'">'+esc(n.title??n.label)+'</option>').join('')+'</select></label>')+
      tool('out',tr('缩小','Zoom out'),'M5 12h14')+
      tool('fit',tr('全图','Fit map'),'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5M9 12h6m-3-3v6')+
      tool('in',tr('放大','Zoom in'),'M5 12h14M12 5v14')+
      '</div></div><div class="mem-matches" aria-live="polite"></div></div>';
  }
  function localTime(time){
    return new Date(time).toLocaleString(systemLocale()==='en'?'en-GB':'zh-CN',
      {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  }
  function organizedByCharacter(item){
    if(!Number.isFinite(item.autoOrganizedAt))return '';
    return '<small class="mem-origin">'+tr('角色自动整理','Organized by character')+' · '+esc(localTime(item.autoOrganizedAt))+'</small>';
  }
  function card(item){
    if(item.material?.origin==='document')
      return btn('catHit:'+session().screen.docs.indexOf(item),'<strong data-keep-language>'+esc(item.title)+'</strong><span data-keep-language class="mem-summary">'+
        esc(item.text)+'</span><small>'+tr('资料 · 第 ','Document · Paragraph ')+item.material.paragraph+tr(' 段','')+' · v'+item.material.version+'</small>','glass mem-card');
    const marker=/* standalone */session().replyQueue?/* end standalone */[]/* standalone */:[item.pin?tr('置顶','Pinned'):'',item.anchor?tr('锚点','Anchor'):'',item.hidden?tr('已遗忘','Forgotten'):''].filter(Boolean)/* end standalone */;
/* standalone */    if(!session().replyQueue&&item.localOnly&&item.canReauthorize&&item.legacyRevision)marker.push(tr('可重新授权','Can restore access'));/* end standalone */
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
    if(accountPage)return glass.next(sourceKey(m),author,esc(date),esc(m.text||m.kind||'…'));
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
        p.hits=new Map(data.items.map((item,index)=>[item.id,index]));
        p.docs=data.items.filter(item=>item.material?.origin==='document');
        const target=view.querySelector('[data-mem-results]');
        if(target)target.innerHTML=results(s);
      }catch(error){
        if(current())accessLost(s,error);
      }
    },100);
  }
  function resultPage(p,from=0){
    const display=p.key==='saved'?original:accountPage&&['library','archiveView'].includes(p.key)?glass.record:card;
    return p.results.slice(from,p.limit).map(display).join('')+
      (p.results.length>p.limit?btn('more',tr('加载更多','Load more')):'');
  }
  function facetRows(s){
    const rows=s.items.filter(i=>i.readable&&!i.hidden&&!i.archived&&!i.pendingImport);
    if(!s.effective?.read||!s.settings.retrieve)return [];
    return [...rows,...(s.documents||[]).filter(d=>d.authorized&&d.title&&d.space===s.currentSpace).map(d=>({...d,origin:'document',topics:[d.title],documentCard:true,
      material:{id:d.id,origin:'document',version:d.version,space:d.space}}))];
  }
  const sourceKind=i=>i.chatQuote?'chat':i.fromHistory?'history':i.material?.extracted||Number.isFinite(i.autoOrganizedAt)?'auto':i.origin;
  function matchesLibrary(i,f){
    return !f||(!f.tags||f.tags.every(t=>i.tags?.includes(t)))&&(!f.topic||i.topics?.includes(f.topic))&&
      (!f.folder||f.folder==='/'&&!i.folder||i.folder===f.folder||i.folder?.startsWith(f.folder+'/'))&&(!f.origin||sourceKind(i)===f.origin);
  }
  function libraryOptions(s,p){
    const rows=accountPage?facetRows(s):s.items.filter(i=>i.readable&&!i.hidden&&!i.archived&&!i.pendingImport);
    const f=p.facets??={tags:[]};
    const choices=(key,values,text)=>'<label class="mem-row">'+text+'<select data-facet="'+key+'"><option value="">'+tr('全部','All')+'</option>'+
      [...new Set(values.filter(Boolean))].sort().map(v=>'<option value="'+esc(v)+'" '+(v===f[key]?'selected':'')+'>'+
        esc(key==='origin'?originName(v)||v:v)+'</option>').join('')+'</select></label>';
    if(accountPage){
      const kinds=['',...new Set(rows.map(sourceKind).filter(Boolean))];
      return choices('topic',rows.flatMap(i=>i.topics||[]),tr('主题','Topic'))+
        '<div class="facet-caption"><b>'+tr('来源','Source')+'</b></div><div class="chips facet-chips">'+kinds.map(k=>btn('facetOrigin:'+k,originName(k)||tr('全部','All'),'','aria-pressed="'+((f.origin||'')===k)+'"')).join('')+'</div>';
    }
    const tags=[...new Set(rows.flatMap(i=>i.tags||[]))].sort();
    return group((tags.length?'<div class="mem-buttons">'+tags.map(t=>'<label><input type="checkbox" data-tag-filter="'+esc(t)+'" '+
      (f.tags.includes(t)?'checked':'')+'> '+esc(t)+'</label>').join('')+'</div>':'')+
      choices('topic',rows.flatMap(i=>i.topics||[]),tr('主题','Topic'))+
      choices('folder',rows.flatMap(i=>(i.folder||'').split('/').map((_,n,a)=>a.slice(0,n+1).join('/'))),tr('目录','Folder'))+
      choices('origin',rows.map(i=>i.origin),tr('来源','Source'))+(accountPage?'':btn('clearFacets',tr('清除筛选','Clear filters'))));
  }
  const updateTime=i=>i.material?.updated??i.updated??i.autoOrganizedAt??Date.parse(i.date);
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
      const ranked=s.replyQueue&&p.hits&&p.change===s.change&&!p.mode&&query;
      list=s.items.filter(i=>(!s.replyQueue||!i.hidden)&&!i.pendingImport&&matchesLibrary(i,p.facets)&&Boolean(i.archived)===(p.mode===3)&&(!p.filter||i.category===p.filter)&&
        /* standalone */(p.mode!==1||i.pin)&&(p.mode!==2||i.anchor)&&/* end standalone */(p.mode!==4||Number.isFinite(i.autoOrganizedAt))&&
        (ranked?p.hits.has(i.id):matches(i.title)||matches(i.text)||matches(i.folder)||i.tags?.some(matches)||p.hits?.has(i.id)))
        .sort((a,b)=>/* standalone */(!s.replyQueue&&Number(!!b.pin)-Number(!!a.pin))||/* end standalone */(p.mode===4?b.autoOrganizedAt-a.autoOrganizedAt:0));
      if(accountPage&&p.key==='library'&&!p.multi&&!p.mode){
        const docs=facetRows(s).filter(i=>i.documentCard&&matchesLibrary(i,p.facets));
        if(query){
          for(const hit of p.docs||[]){
            const d=docs.find(d=>d.id===hit.material.id&&d.version===hit.material.version);
            if(d)list.push(Object.assign(hit,{folder:d.folder,tags:d.tags,updated:d.updated}));
          }
        }else if(p.facets?.tags?.length||p.facets?.topic||p.facets?.origin==='document')list.push(...docs);
      }else if(!accountPage&&!p.mode&&!p.filter&&!p.facets?.tags.length&&!p.facets?.topic&&!p.facets?.folder&&!p.facets?.origin&&p.query&&p.docs)list.push(...p.docs.filter(i=>s.documents?.some(d=>
        d.authorized&&d.id===i.material.id&&d.version===i.material.version)));
    }
    if(s.replyQueue&&query&&!p.mode&&p.hits&&p.change===s.change)list.sort((a,b)=>p.hits.get(a.id)-p.hits.get(b.id));
    if(accountPage&&p.key==='library')list.sort((a,b)=>{
      const x=updateTime(a),y=updateTime(b);
      if(!Number.isFinite(x)||!Number.isFinite(y))return Number.isFinite(y)-Number.isFinite(x);
      return p.oldest?x-y:y-x;
    });
    if(accountPage&&p.multi&&!p.beforeFilters){
      const shown=new Set(list.filter(i=>i.editStamp).map(i=>i.id));
      for(const id of p.selected)if(!shown.has(id)){p.selected.delete(id);p.selectionVersions.delete(id);}
      glass.updateControls(p);
    }
    p.results=list;
    if(accountPage&&['library','archiveView'].includes(p.key))return glass.count(p)+(list.length?resultPage(p):
      glass.box('<div class="empty">'+glass.ic('search')+'<h3>'+tr('这里还没有匹配的记忆','No matching memories')+'</h3></div>',true));
    if(accountPage&&p.key==='saved'&&list.length)return glass.box(resultPage(p));
    if(!list.length)return status(tr('暂无匹配内容','No matching entries'));
    return resultPage(p);
  }
  function browse(s){
    if(accountPage&&['library','archiveView'].includes(s.screen.key))return glass.library(s);
    const p=s.screen;
    const search=accountPage?'<div class="search">'+glass.ic('search')+'<input type="search" data-mem-query placeholder="'+tr('搜索消息收藏','Search saved messages')+'" value="'+esc(p.query)+'"></div>':'<label class="search-capsule">'+uiIcon('search')+'<input type="search" data-mem-query placeholder="'+tr('搜索','Search')+'" value="'+esc(p.query)+'"></label>';
    let filters='';
    if(p.key==='library')filters=(s.replyQueue?(p.filters?libraryOptions(s,p):''):chips('filter',categories.map((_,i)=>label(i)),p.filter))+
      (p.filters||p.mode?chips('mode',[label(0),false/* standalone */||!s.replyQueue&&tr('置顶','Pinned')/* end standalone */,false/* standalone */||!s.replyQueue&&tr('锚点','Anchors')/* end standalone */,tr('已归档','Archived'),tr('角色自动整理','Auto-organized')],p.mode):'');

    return search+filters+(p.key==='library'&&live&&(s.sections||s.profile)?group(s.replyQueue?link('batchView')+link('saved'):link('catalog')):'')+
      '<div class="mem-stack" data-mem-results>'+results(s)+'</div>';
  }
  function toggle(key,text,on,hint=''){
    return '<label class="mem-row"><span>'+text+(hint?'<small>'+hint+'</small>':'')+'</span><input type="checkbox" role="switch" data-mem-field="'+key+'" '+(on?'checked':'')+'></label>';
  }
  function select(key,text,value,choices){
    return (accountPage?'<label class="field"><span>'+text+'</span>':'<label class="mem-row">'+text)+'<select data-mem-field="'+key+'">'+choices.map(([id,caption])=>
      '<option value="'+id+'" '+(id===value?'selected':'')+'>'+caption+'</option>').join('')+'</select></label>';
  }
  const {mountNetwork}=createMemoryNetwork({view,session,esc,active,tr,btn,status,motionEnabled,relationNames:()=>relationNames()});
  const account=createAccountMemory({glass:accountPage?glass:null,who:()=>name(role()),accessLost,view,esc,tr,btn,group,row,status,link,binding,modelClient,refresh,sync,phoneDialogs,route,
    current:(s,p)=>route.page==='memory'&&s.screen===p&&sessions.get(route.roleId)===s});
  const {relationNames,originName,entryInfo,catalogPage,profilePage,capturePage,documentPage,
    transferPage,transferAction,historyPage,catalogAction,factPage,factAction,phasePage,
    phaseAction}=createMemoryCatalog({modelClient,vectorBinding:()=>binding(route.roleId),glass:accountPage?glass:null,tr,view,esc,btn,group,link,title,status,row,name,role,categories,label,nativeStatus,
    loadNative,refresh,isCurrent:s=>route.page==='memory'&&sessions.get(route.roleId)===s,sync,phoneDialogs,open,toggle,account});
/* standalone */  const {breathPage,lettersPage,letterPage,saveLetter}=accountPage?{}:createMemoryLetters({group,tr,esc,btn,nativeStatus,active,row,link,live,uiIcon,title,status,view,
    refresh,loadNative});/* end standalone */
  const {rankingPage,settingsPage,detailPage,/* standalone */servicePage,/* end standalone */offline,recallPage,organizerPage}=createMemorySettings({glass:accountPage?glass:null,tr,group,row,esc,toggle,btn,status,nativeStatus,select,live,link,entryInfo,
    categories,label,messages,route,visibleInChat,conversation,original,sourceKey,
    organizedByCharacter,title,name,role,connection,session,originName,relationNames,
    organizeButton});
  function needsView(s){
    const key=s.screen.key;
    return !s.ready||s.online&&s.summary&&(s.sections?key==='detail':!['memory','saved'/* standalone */,'letters','composeLetter','letterDetail'/* end standalone */].includes(key));
  }
  function evidenceCurrent(s,p){
    const item=s.byId?.get(p.id);
    if(p.key!=='detail'||!item?.sourceIds?.length)return true;
    if(!s.effective?.read||!s.settings.retrieve||!item.readable)return false;
    const chat=conversation();
    return item.sourceIds.every((id,i)=>{
      const prior=s.sources?.get(id),m=prior?.message;
      // A verified source may predate the chat window. Never synthesize a local original.
      if(prior===undefined)return !!item.sourceVersions?.[i]&&!chat.some(row=>row.role===route.roleId&&row.id===id);
      return m&&m.id===id&&m.role===route.roleId&&(chat[prior.index]===m||chat.includes(m))&&visibleInChat(m)&&
        !m.revoked&&!m.private&&m.auth!==false&&m.text===prior.text&&m.v===prior.v&&m.revision===prior.revision&&
        (m.revision===undefined||item.sourceVersions?.[i]===m.revision);
    });
  }
  function monitorAccess(s){
    clearTimeout(s.proofTimer);
    s.proofRead?.abort();
    const p=s.screen,id=route.roleId;
    if(!s.ready||!s.online||!s.replyQueue||p.invalid)return;
    const item=p.key==='detail'?s.byId?.get(p.id):null;
    const proof=p.key==='phaseSources'&&p.data?{kind:'phase',id:p.stage}:
      p.key==='docReader'&&p.referenceOnly&&p.data?{kind:'document',id:p.data.id,space:p.data.space,version:p.data.version}:
      item?.sourceIds?.length&&item.material&&item.editStamp?{kind:'detail',id:item.id,space:item.material.space,version:item.material.version,stamp:item.editStamp}:null;
    if(!proof)return;
    const read=s.proofRead=new AbortController();
    const current=()=>!read.signal.aborted&&route.page==='memory'&&id===route.roleId&&sessions.get(id)===s&&s.screen===p;
    const verify=async()=>{
      if(!current())return;
      let valid=false;
      try{
        const ref=await binding(id);
        if(!current())return;
        valid=(await modelClient().memoryRequest('action',{ref,operation:{action:'checkEvidence',...proof}},read.signal)).valid;
      }catch(error){if(!current()||accessLost(s,error))return;}
      if(!current())return;
      if(valid){s.proofTimer=setTimeout(verify,3000);return;}
      p.data=null;p.invalid=true;p.sources=[];s.change++;
      p.failure=tr('依据或权限已变化，请返回重新核对。','Evidence or access changed. Go back and check again.');
      if(item){s.byId.delete(item.id);s.items=s.items.filter(i=>i.id!==item.id);s.sources.clear();}
      refresh(s);
    };
    s.proofTimer=setTimeout(verify,2500);
  }
  function guardEvidence(s){
    clearTimeout(s.guardTimer);
    const p=s.screen,id=route.roleId;
    if(!s.replyQueue||!s.ready||p.key!=='detail'||!s.byId?.get(p.id)?.sourceIds?.length||p.invalid)return;
    const check=()=>{
      if(route.page!=='memory'||route.roleId!==id||sessions.get(id)!==s||s.screen!==p)return;
      if(!evidenceCurrent(s,p)){
        p.invalid=true;p.sources=[];s.sources.clear();s.byId.delete(p.id);
        s.items=s.items.filter(i=>i.id!==p.id);s.change++;
        return refresh(s);
      }
      s.guardTimer=setTimeout(check,150);
    };
    s.guardTimer=setTimeout(check,120);
  }
  function mount(){
    if(accountPage&&route.page==='memory'){
      const p=session().screen,body=view.querySelector('#snow-space .sp-body'),list=body?.querySelector('.scrollbox');
      if(body){body.scrollTop=p.bodyScroll||0;body.onscroll=()=>{p.bodyScroll=body.scrollTop;};}
      if(list){list.scrollTop=p.listScroll||0;list.onscroll=()=>{p.listScroll=list.scrollTop;};}
    }
    // The graph owns its old frame and listeners, including when leaving memory.
    mountNetwork();
    if(route.page!=='memory')return;
    const s=session();
    guardEvidence(s);
    monitorAccess(s);
    if(s.replyQueue&&s.online&&s.ready&&s.screen.key==='rebuild'&&!s.screen.progressLoaded){
      s.screen.progressLoaded=true;
      void account.request(s,{action:'historyProgress'},true);
    }
    if(s.loading||!needsView(s))return;
    s.loading=live?sync(s,viewOperation(s,s.screen.key)):setTimeout(()=>{s.ready=true;refresh(s);},300);
  }
  function pageHTML(){
    const s=session(),p=s.screen;
    let end='';
    if(p.key==='memory'&&!s.replyQueue||s.replyQueue&&['organizer','catalog'].includes(p.key))end=btn('preferences',uiIcon('tune'),'heading-end model-add','aria-label="'+title('preferences')+'"');
    if(p.key==='library')end='<div class="heading-end mem-library-tools">'+
      (!s.replyQueue||s.effective?.read&&s.settings.retrieve&&s.settings.structure!==false?
        btn(/* standalone */!s.replyQueue?'network':/* end standalone */'spaceGraph',uiIcon('memNetwork')+(s.replyQueue?'':tr('图谱','Map')),'model-add','aria-label="'+title(/* standalone */!s.replyQueue?'network':/* end standalone */'spaceGraph')+'"'):'')+
      (s.replyQueue?btn('noteForm','＋','model-add','aria-label="'+title('noteForm')+'"'):'')+btn('filters',uiIcon('tune'),'model-add','aria-label="'+tr('筛选','Filter')+'" aria-expanded="'+Boolean(p.filters||p.mode)+'"')+'</div>';
/* standalone */    if(p.key==='detail'&&s.online){
      const item=s.byId?.get(p.id);
      if(!live||!s.replyQueue&&item&&!item.material&&(!item.localOnly||item.legacyRevision))end=btn('editor',uiIcon('pencil'),'heading-end model-add','aria-label="'+title('editor')+'"');
    }/* end standalone */
    const pages={queueView:organizerPage,stageSettings:phasePage,archiveView:browse,foldersView:catalogPage,proposal:organizerPage,linksView:catalogPage,rankTest:rankingPage,memory:homePage,library:browse,history:browse,saved:browse,preferences:accountPage?glass.settings:settingsPage,advanced:settingsPage,
      spaceGraph:accountPage?glass.library:networkPage,roleLimit:glass.settings,schedule:catalogPage,toolPanel:account.panel,toolReviews:account.reviews,
/* standalone */      forgotten:memorySubset,anchors:memorySubset,network:networkPage,breath:breathPage,letters:lettersPage,composeLetter:letterPage,letterDetail:letterPage,/* end standalone */
      timeline:factPage,facts:factPage,edgeEditor:factPage,phase:phasePage,
      phaseSources:()=>p.data?.stage===p.stage?p.data.originals.map(m=>group(row(m.author==='user'?tr('我','Me'):esc(name(role())),
        esc(new Date(m.createdAt).toLocaleString())+' · v'+m.revision)+'<p data-keep-language>'+esc(m.text)+'</p>')).join(''):nativeStatus(p),
      spacesView:catalogPage,batchView:catalogPage,vector:catalogPage,indexer:rankingPage,catalog:accountPage?glass.hub:catalogPage,profileView:profilePage,noteForm:capturePage,labelForm:capturePage,captureRules:capturePage,
      documents:documentPage,docForm:capturePage,docReader:documentPage,rebuild:historyPage,transfer:transferPage,
      /* standalone */service:servicePage,/* end standalone */organizer:organizerPage,recalled:recallPage,detail:detailPage,/* standalone */editor:detailPage,/* end standalone */ranking:rankingPage};
    let body;
    if(needsView(s)){
      body=status(tr('加载中…','Loading…'));
    }else if(!preview&&!s.online){
      end='';
      const notice=live?offline():group(status(unavailable()));
      if(['saved','history'].includes(p.key))body=browse(s);
/* standalone */      else if(p.key==='service'&&live)body=servicePage(s);/* end standalone */
      else body=notice+'<div class="mem-grid">'+nav('history','search')+nav('saved','layers')+'</div>';
    }else if(!s.online&&['detail',/* standalone */'editor',/* end standalone */'recalled'].includes(p.key))body=offline();
    else if(s.replyQueue&&p.key==='detail'&&(p.invalid||!evidenceCurrent(s,p)))body=status(tr('来源或授权已变化，请返回记忆库重新核对。','Evidence or access changed. Return to the library to check again.'));
    else body=pages[p.key](s)+(live&&s.result&&p.key!=='memory'?status(s.result):'');
    if(p.stale&&p.conflict&&s.online&&s.ready){
      body=group(status(tr('空间或内容已变化，未提交。请复制需要保留的输入，再重新载入核对。','Space or content changed. Nothing saved. Copy your edits before reloading.'))+
        p.conflict.map(([label,value])=>'<label class="line">'+esc(label)+'<textarea readonly>'+esc(value)+'</textarea></label>').join('')+
        btn('reloadConflict',tr('重新载入','Reload')));
    }
    const tabs=[['library','memVault',tr('记忆库','Library')],['organizer','layers',tr('整理','Organize')],['catalog','memAnchor',tr('档案','Profile')]];
    const position=accountPage&&p.key==='spaceGraph'?0:tabs.findIndex(([key])=>key===p.key);
    const dock=s.replyQueue&&s.online&&!needsView(s)&&(position>=0||!accountPage&&p.key==='memory')?
      '<nav class="memdock" aria-label="'+tr('记忆分屏','Memory views')+'" style="--dock-position:'+Math.max(0,position)+'">'+
      tabs.map(([key,icon,text],i)=>btn('dock:'+key,(accountPage?glass.ic(['book','stack','card'][i]):uiIcon(icon))+'<span>'+text+'</span>',i===position?'selected':'',i===position?'aria-current="page"':'')).join('')+'</nav>':'';
    const caption=s.replyQueue&&p.key==='catalog'?tr('档案','Profile'):s.replyQueue&&p.key==='preferences'?tr('角色行为','Behavior'):
      p.merging?tr('合并记忆','Merge memories'):p.key==='noteForm'&&p.id?tr('编辑记忆','Edit memory'):p.key==='docForm'&&!p.original?tr('添加资料','Add document'):title(p.key);
    if(accountPage)return glass.frame(s,p.key==='catalog'?tr('档案与资料','Profile and sources'):p.key==='spaceGraph'?title('library'):caption,body,dock);
    return headingAction(caption,end)+'<div class="memory-ui'+(s.replyQueue?' account-glass':'')+'">'+body+dock+(!preview?'':'<footer>'+tr('示例数据 · 仅本次预览','Sample data · Session only')+'</footer>')+'</div>';
  }
/* standalone */  function testConnection(s){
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
  }/* end standalone */
  function apply(s,item){
    const p=s.screen;
    for(const input of view.querySelectorAll('.memory-ui [required]')){
      if(!input.reportValidity())return;
      if(!input.value.trim()){input.focus();return;}
    }
/* standalone */    if(p.key==='editor'){
      const {id,title,text,date,category,legacyRevision}=p.draft;
      if(live)return sync(s,{action:'edit',item:{id,title,text,date,category},...(legacyRevision&&{legacyRevision})},true);
      Object.assign(item,p.draft);/* end standalone */
    /* standalone */}else/* end standalone */{
      const value={...s.settings};
      const fields=p.key==='advanced'?['retrieve','write','budget','review','retry','advancedQueries','automaticRecall','organizerAgent','vectorPolicy']:/* standalone */s.replyQueue?/* end standalone */['read','organize','recallRole','writeRole','count']/* standalone */:['read','organize','interval','idle','count']/* end standalone */;
      for(const key of fields)if(p.draft[key]!==undefined)value[key]=p.draft[key];
/* standalone */      if(!s.replyQueue&&p.key==='preferences'&&value.organize&&!s.settings.organize&&!p.explicitWrite){
        value.write=true;
        value.review=false;
      }/* end standalone */
      if(p.key==='advanced'&&p.explicitWrite){
        const parent=memoryHistory.parent();
        if(parent?.key==='preferences')parent.explicitWrite=true;
      }
      if(accountPage&&p.key==='roleLimit'){
        const parent=memoryHistory.parent();if(parent?.key==='preferences')parent.draft=undefined;
        return sync(s,{action:'settings',value:{...s.settings,count:p.draft.count}},true);
      }
      if(live)return sync(s,{action:'settings',value},true);
      s.settings=value;
    }
    navigateBack();
  }
  async function click(button){
    const [action,...parts]=button.dataset.mem.split(':'),value=parts.join(':');
    const s=session(),p=s.screen,item=live?s.byId?.get(p.id):s.items.find(i=>i.id===p.id);
    if(accountPage){
      if(action==='option'){
        const el=p.chosenSelect,index=Number(value);
        if(!el?.isConnected||!el.options[index]||el.options[index].disabled)return;
        glass.close();
        if(index!==el.selectedIndex){
          el.selectedIndex=index;
          el.dispatchEvent(new Event('input',{bubbles:true}));
          el.dispatchEvent(new Event('change',{bubbles:true}));
        }
        return;
      }
      if(action==='glassChat')return go('chat',route.roleId);
      if(action==='clearSummary'){p.facets=null;p.mode=0;return refresh(s);}
      if(action==='addMenu')return glass.sheet(s,tr('添加到','Add to ')+glass.space(s),glass.next('noteForm',tr('手写记忆','Written memory'),'',tr('填写主题、正文，选择目录和标签。','Add a title, text, folder and tags.'))+
        glass.next('linkFrom',tr('添加关系','Add link'),'',tr('选择起点和终点','Choose both ends')),true);
      if(action==='linksView'){
        const list=glass.relations(s);
        return glass.sheet(s,tr('当前范围内的关系','Links in this view'),btn('linkFrom',tr('创建关联','Add link'),'primary')+list.html);
      }
      if(action==='factTarget'&&p.key==='facts'&&s.facts.records.some(r=>r.bucket===value&&value!==p.id&&!s.facts.retired.includes(value)))
        return open('edgeEditor',{id:p.id,target:value});
      if(action==='linkFrom')return glass.pick(s,value);
      if(action==='linkTo'||action==='editLink'){
        const edge=action==='editLink'?s.spaces.links[Number(value)]:null;
        const source=edge?.source||p.linkFrom,target=edge?.target||value;
        const all=glass.scopeNodes(s);
        if(!all.has(source)||!all.has(target)||source===target)return;
        return open('linksView',{source,target,edge,stamp:s.spaces.stamp});
      }
      if(action==='cancelStage'&&p.key==='stageSettings')return navigateBack();
      if(action==='applyArchive'&&p.archive){p.limit=20;return refresh(s);}
      if(action==='archiveView')return open('archiveView',{multi:false,archive:true,mode:3,selected:new Set(),selectionVersions:new Map()});
      if(action==='selectAll'){
        const rows=p.results.filter(i=>i.editStamp),all=rows.every(i=>p.selected.has(i.id));
        if(!all&&rows.length>100)return phoneDialogs.alert(tr('一次最多选择 100 条，请先缩小范围。','Narrow the selection to 100 entries.'));
        p.selected=new Set();p.selectionVersions=new Map();
        if(!all)for(const i of rows){p.selected.add(i.id);p.selectionVersions.set(i.id,{stamp:i.editStamp,space:i.material.space,version:i.material.version});}
        return refresh(s);
      }
      if(action==='facetOrigin'){
        p.facets.origin=value;
        for(const b of button.parentElement.children)b.setAttribute('aria-pressed',String(b===button));
        return updateFacets(s);
      }
      if(action==='glassSource')return glass.sheet(s,tr('来源聊天','Source chat'),p.originalMarkup);
      if(action==='rankTest')return open('rankTest',{draft:{...p.draft}});
      if(action==='proposal')return open('proposal',{job:value});
      if(action==='glassTags'||action==='glassMove'){
        if(!item?.editStamp)return;
        return glass.sheet(s,tr('目录和标签','Folder and tags'),'<label class="field">'+tr('目标目录','Destination folder')+'<input placeholder="'+tr('留空移至未分类','Leave empty to unfile')+'" data-fact="folder" maxlength="256" value="'+esc(item.folder||'')+'"></label>'+
          '<label class="field">'+tr('标签','Tags')+'<input placeholder="'+tr('用逗号分隔','Separate with commas')+'" data-fact="tags" maxlength="2600" value="'+esc((item.tags||[]).join(', '))+'"></label>'+btn('applyMetadata',tr('应用到 1 条','Apply to 1 entry'),'primary'));
      }
      if(action==='applyMetadata'){
        if(!item?.editStamp||!evidenceCurrent(s,p))return;
        const tags=view.querySelector('[data-fact=tags]').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean);
        if(tags.length>32||tags.some(t=>t.length>80))return phoneDialogs.alert(tr('最多 32 个标签，每个最多 80 个字符。','Up to 32 tags of 80 characters.'));
        return sync(s,{action:'label',ids:[item.id],space:item.material.space,stamps:[item.editStamp],tags,folder:view.querySelector('[data-fact=folder]').value.trim()});
      }
      if(action==='glassQueue')return open('queueView');
      if(action==='glassDone'){delete p.beforeFilters;glass.close();return refresh(s);}
      if(action==='glassClose'){glass.close();return;}
      if(action==='spaceGraph'&&p.key==='spaceGraph')return;
      if(action==='glassList'){if(p.key==='spaceGraph')navigateBack();return;}
      if(action==='glassDirectory')return glass.directory(s);
      if(action==='sortTime'&&p.key==='library'){
        p.oldest=!p.oldest;p.limit=20;refresh(s);
        view.querySelector('[data-mem=sortTime]')?.focus({preventScroll:true});
        return;
      }
      if(action==='filters'&&p.key==='library')return glass.filter(s);
      if(action==='filters'&&p.key==='spaceGraph'){navigateBack();return glass.filter(session());}
      if(action==='noteForm'&&!value&&['library','spaceGraph'].includes(p.key))return open('noteForm',{folder:p.facets?.folder==='/'?'':p.facets?.folder||''});
      if(action==='glassFolder'){
        const folder=p.dirs[Number(value)];glass.close();
        if(p.key==='spaceGraph')navigateBack();
        const current=s.screen;
        current.facets={tags:[],...current.facets,folder};current.limit=20;return refresh(s);
      }
      if(action==='clearFacets'){delete p.beforeFilters;glass.close();}
      if(action==='batchView'&&['library','archiveView'].includes(p.key)){
        p.multi=!p.multi;p.selected=new Set();p.selectionVersions=new Map();return refresh(s);
      }
    }
    if(s.replyQueue){
      if(/* standalone */retired.has(action)||/* end standalone */action==='mode'&&['1','2'].includes(value))return;
      if(p.key==='detail'&&(p.invalid||!evidenceCurrent(s,p))){p.invalid=true;p.sources=[];s.change++;return refresh(s);}
      if(action==='phaseEvidence')return open('phaseSources',{stage:value});
      if(action==='reloadConflict'&&p.stale){
        s.screen=screen(['facts','edgeEditor'].includes(p.key)?'timeline':'catalog');s.ready=false;
        return openPage('memory');
      }
      if(action==='reloadGraph')return loadNative(s,p,{action:'spaceGraph'});
      if(action.startsWith('acct'))return account.click(s,action,value);
      if(action==='spaceCheck'&&s.organizerSpace)return sync(s,{action,space:s.organizerSpace});
    }
    // The first summary establishes which settings route this server supports.
    if(live&&action==='preferences'&&s.loading){
      button.disabled=true;
      if(!await s.loading||!s.online||route.page!=='memory'||sessions.get(route.roleId)!==s||s.screen!==p)return;
    }
    if(live&&s.replyQueue&&action==='dock'&&['library','organizer','catalog'].includes(value)){
      if(s.busy||p.key===value)return;
      if(p.key==='memory')return open(value);
      cancelReads(s);
      s.screen=screen(value);
      s.ready=false;
      return openPage('memory');
    }
    if(live&&action.startsWith('cat')&&action!=='catalog')return catalogAction(s,action,value);
    if(live&&action.startsWith('file'))return transferAction(s,action,value);
    if(live&&['phase','stageSettings'].includes(p.key)&&['phaseAdd','phaseRemove','phaseSave','phaseRun','phaseYes','phaseNo','phaseRefresh'].includes(action))
      return phaseAction(s,action,value);
    if(live&&['structure','moreFacts','edgeEdit','edgeFrom','saveEdge','reverseEdge','removeEdge','splitFact','saveFacts'].includes(action))
      return factAction(s,action,value);
/* standalone */    if(action==='letterDetail')return open('letterDetail',{letter:p.data.letters[Number(value)]});
    if(action==='reloadOB')return loadNative(s,p,{action:p.key==='network'?'network':'inbox'});/* end standalone */
    if(['rankTest','ranking','indexer'].includes(p.key)&&live){
      if(action==='resetWeights'){
        p.draft=s.replyQueue?{enabled:true,scale:'operit',mode:'balanced',lexical:10,semantic:0,tags:0,links:0.4}:{enabled:true,lexical:1,semantic:1,tags:0.65,links:0.35};p.data=null;p.failure='';
        return refresh(s);
      }
      if(action==='indexMore'||action==='reindex'){
        if(s.replyQueue&&action==='reindex'&&!await phoneDialogs.confirm(tr('重建会重新计算当前空间的向量，可能产生服务费用。继续？','Rebuilding space vectors may incur provider charges. Continue?')))return;
        return loadNative(s,p,{action:'indexBatch',restart:action==='reindex',library:s.libraryPolicy});
      }
      if(action==='saveWeights'||action==='rankPreview'){
        if(!p.draft.lexical&&!p.draft.semantic&&!(s.replyQueue&&p.draft.tags)){
          p.failure=s.replyQueue?tr('关键词、标签和语义至少开启一项。','Enable keywords, tags or semantic search.'):tr('原检索与语义权重至少开启一项。','Set a positive weight for existing or semantic search.');
          return refresh(s);
        }
        if(action==='saveWeights')return sync(s,s.libraryPolicy?
          {action:'spacePolicy',...s.libraryPolicy,weights:{...p.draft}}:
          {action:'settings',value:{...s.settings,hybrid:{...p.draft}}},true);
        const input=view.querySelector('[data-mem-preview]');
        if(!input.value.trim()){input.focus();return;}
        p.query=input.value;
        return loadNative(s,p,{action:'rankPreview',query:p.query,weights:{...p.draft},library:s.libraryPolicy,
          ...s.replyQueue&&p.toolThreshold&&{threshold:0}});
      }
    }
/* standalone */    if(action==='simulate'){
      const input=view.querySelector('[data-ob=query]');
      if(!input.reportValidity()||!input.value.trim()){input.focus();return;}
      return loadNative(s,p,{action:'breath',...p.draft});
    }
    if(action==='sendLetter'||action==='letterLock')return saveLetter(s,p);
    if(live&&action==='editor'&&s.busy)return;/* end standalone */
    if(accountPage&&action==='spaceGraph'&&p.key==='library'){
      const scope=p.query||p.facets||p.mode?new Set(p.results.map(i=>i.material?.id||i.id)):undefined;
      return open('spaceGraph',{scope,query:p.query,facets:p.facets,mode:p.mode});
    }
    if(action==='spaceGraph'&&p.key==='library'&&s.replyQueue&&(p.query||p.facets||p.mode))
      return open('spaceGraph',{scope:new Set(p.results.map(i=>i.material?.id||i.id))});
    if(Object.hasOwn(titles,action))return open(action,{id:live?(value||p.id):Number(value)||p.id});
    if(live){
      if(action==='turn'){
        let log=s.logs[Number(value)];
        if(!log||log.type!=='recall')return;
        if(s.replyQueue){
          // A late withdrawal or a changed grant can invalidate an already displayed receipt.
          const {created,turn}=log;
          if(!await sync(s,{action:'view'})||s.screen!==p||route.page!=='memory')return;
          const matches=s.logs.filter(r=>r.type==='recall'&&r.created===created&&r.turn.injected.some(ref=>
            turn.injected.some(old=>ref.id===old.id&&ref.material?.version===old.material?.version&&ref.material?.space===old.material?.space)));
          if(matches.length!==1){
            s.result=tr('本轮读取记录已变化或不可用。','This receipt changed or is no longer available.');
            return refresh(s);
          }
          log=matches[0];
        }
        s.turn=log.turn;
        return open('recalled');
      }
/* standalone */      if(action==='restoreLegacy'||action==='unforgetLegacy'){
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
      }/* end standalone */
      if(action==='test')return sync(s,s.sections?viewOperation(s,p.key):undefined);
      if(action==='runSelected'&&['organizer','queueView'].includes(p.key)){
        const selection=[...view.querySelectorAll('[data-memory-source]:checked')].map(box=>{
          const {id,revision}=s.selectable[Number(box.dataset.memorySource)];
          return {id,revision};
        });
        if(!selection.length||selection.length>20)return phoneDialogs.alert(tr('请选择 1 至 20 条消息。','Select 1–20 messages.'));
        if(await sync(s,/* standalone */s.replyQueue?/* end standalone */{action:'spaceQueue',space:s.organizerSpace,selection}/* standalone */:{action:'run',selection}/* end standalone */)&&s.screen===p){
          if(p.key==='queueView')navigateBack();
          else await sync(s,{action:'view',section:'organizer'});
        }
        return;
      }
/* standalone */      if(action==='run')return sync(s,{action:'run'});/* end standalone */
      if(['approve','reject','retry','splitFailed'].includes(action)){
        const job=s.logs[Number(value)]?.job;
        if(!job||p.key==='proposal'&&job!==p.job)return;
        const entry=s.logs[Number(value)];
        if(action==='approve'&&entry.profileDraft){
          if(!await phoneDialogs.confirm(tr('用审核中的完整草稿替换当前空间的 user.md？','Replace user.md in this space with the full draft?'))||s.screen!==p||s.logs[Number(value)]!==entry)return;
          return sync(s,{action,job,profileRevision:entry.profileRevision},p.key==='proposal');
        }
        return sync(s,{action,job},p.key==='proposal');
      }
      if(action==='delete'){
        if(item.archived||!await phoneDialogs.confirm(tr('删除会移入归档，可恢复。原消息和收藏将保留。','Move to the archive? You can restore it later. Messages and favorites are kept.')))return;
        if(s.replyQueue&&(!item.material?.space||!item.material.version||s.screen!==p))return;
        return sync(s,{action:'archive',id:item.id,value:true,...s.replyQueue&&{space:item.material.space,version:item.material.version}},true);
      }
      if(action==='archive'&&(/* standalone */item.canFlag||/* end standalone */s.replyQueue&&item.origin==='written'&&item.material?.space))return sync(s,{action:'archive',id:item.id,value:!item.archived,space:item.material.space,version:item.material.version},true);
      if(action==='archive')return sync(s,item.material?{action:'archiveBatch',ids:[item.id],archived:!item.archived,
        ...s.replyQueue&&{space:item.material.space,versions:[item.material.version]}}:
        {action:'archive',id:item.id,value:!item.archived},true);
    }
    switch(action){
      case 'source':{
        const message=p.sources[Number(value)];
        if(message?.role===route.roleId)showChatSource(message);
        return;
      }
      case 'clearFacets':
        p.mode=0;p.facets=null;p.limit=20;searchLongTerm(s,p);break;
      case 'filters':
        p.filters=!p.filters;if(!p.filters)p.facets=null;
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
/* standalone */      case 'test':return testConnection(s);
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
        return;/* end standalone */
    }
    refresh(s);
  }
  // A horizontal swipe switches the three memory screens. Preserve native vertical scrolling and forms.
  let gesture;
  view.addEventListener('pointerdown',event=>{
    if(route.page!=='memory'||!event.isPrimary||event.button!==0||event.target.closest('input,textarea,select,.mem-filters,[contenteditable]'))return;
    const dock=view.querySelector('.account-glass .memdock:has(.selected)');
    if(!dock)return;
    gesture={dock,id:event.pointerId,x:event.clientX,y:event.clientY,bar:dock.contains(event.target),
      start:[...dock.children].findIndex(b=>b.classList.contains('selected'))};
  });
  view.addEventListener('pointermove',event=>{
    const g=gesture;
    if(!g||event.pointerId!==g.id||!g.dock.isConnected)return;
    const dx=event.clientX-g.x,dy=event.clientY-g.y;
    if(!g.active&&(Math.abs(dx)<12||Math.abs(dx)<Math.abs(dy)*1.5))return;
    const rect=g.dock.getBoundingClientRect();
    if(!g.active){g.active=true;g.dock.setPointerCapture(g.id);}
    const offset=g.bar?(event.clientX-rect.left)*3/rect.width-.5:g.start-dx/(rect.width*.45);
    const pos=Math.max(0,Math.min(2,offset));
    g.target=g.bar?Math.round(pos):Math.abs(dx)>54?Math.max(0,Math.min(2,g.start-Math.sign(dx))):g.start;
    g.dock.classList.add('sliding');
    g.dock.style.setProperty('--dock-position',pos);
    [...g.dock.children].forEach((b,i)=>b.toggleAttribute('data-preview',i===g.target));
  });
  function finishSwipe(event){
    const g=gesture;
    if(!g||event.pointerId!==g.id)return;
    gesture=null;
    if(!g.active||!g.dock.isConnected)return;
    g.dock.classList.remove('sliding');
    g.dock.style.setProperty('--dock-position',g.start);
    for(const b of g.dock.children)b.removeAttribute('data-preview');
    if(event.type==='pointerup'&&g.target!==g.start)void click(g.dock.children[g.target]);
  }
  view.addEventListener('pointerup',finishSwipe);
  view.addEventListener('pointercancel',finishSwipe);
  function updateSearch(event){
    const input=event.target;
    if(route.page!=='memory'||!input.hasAttribute('data-mem-query'))return;
    const s=session(),p=s.screen;
    if(event.type==='compositionstart'||event.isComposing)return cancelSearch(s);
    if(p.multi&&p.query!==input.value){p.selected.clear();p.selectionVersions.clear();}
    p.query=input.value;
    p.limit=20;
    searchLongTerm(s,p);
    view.querySelector('[data-mem-results]').innerHTML=results(s);
  }
  function updateFacets(s){
    view.querySelector('[data-mem-results]').innerHTML=results(s);
    const done=view.querySelector('[data-mem=glassDone]');
    if(done)done.textContent=tr('查看结果','Show results')+' · '+s.screen.results.length;
  }
  view.addEventListener('compositionstart',updateSearch);
  view.addEventListener('compositionend',updateSearch);
  view.addEventListener('input',event=>{
    const input=event.target;
    if(route.page!=='memory'||!input.closest('.memory-ui'))return;
    if(input.hasAttribute('data-mem-query')){
      if(accountPage&&session().screen.key==='spaceGraph'){
        const q=input.value;navigateBack();
        const target=view.querySelector('[data-mem-query]');
        if(target){target.value=q;target.focus();return updateSearch({target});}
        return;
      }
      return updateSearch(event);
    }
    if(input.hasAttribute('data-mem-preview')){
      const p=session().screen;
      p.query=input.value;p.data=null;
      p.read?.abort();
      view.querySelector('[data-rank-results]')?.replaceChildren();
      return;
    }
    const s=session(),p=s.screen;
    if(p.archive&&input.hasAttribute('data-archive-folder')){
      p.facets={folder:input.value};p.selected.clear();p.selectionVersions.clear();p.limit=20;
      view.querySelector('[data-mem-results]').innerHTML=results(s);return;
    }
    if(input.hasAttribute('data-structure')){return factAction(s,'structure');}
    if(input.hasAttribute('data-memory-import')){
      p.file=null;p.data=null;p.fileName='';p.notice='';p.failure='';
      view.querySelector('[data-transfer-preview]')?.remove();
      const el=view.querySelector('[data-file-name]');
      if(el)el.textContent=input.files[0]?.name||'';
      return;
    }
    if(s.replyQueue&&p.key==='library'&&(input.dataset.facet||input.hasAttribute('data-tag-filter'))){
      const f=p.facets,t=input.dataset.tagFilter;
      if(t!==undefined)f.tags=input.checked?[...f.tags,t]:f.tags.filter(x=>x!==t);
      else f[input.dataset.facet]=input.value;
      p.limit=20;
      updateFacets(s);
      return;
    }
    if(s.replyQueue&&input.dataset.fact==='strategy'){
      p.strategy=input.value;p.data=null;
      if(p.file&&!p.loading)return loadNative(s,p,{action:'previewImport',file:p.file,strategy:p.strategy});
      return;
    }
    if(s.replyQueue&&account.input(s,input))return;
    if(input.dataset.selectEntry){
      p.selected??=new Set();
      const id=input.dataset.selectEntry;
      if(input.checked){
        p.selected.add(id);
        if(s.replyQueue){
          const material=s.items.find(item=>item.id===id)?.material;
          (p.selectionVersions??=new Map()).set(id,{space:material?.space,version:material?.version,stamp:s.byId.get(id)?.editStamp});
        }
      }else{
        p.selected.delete(id);
        p.selectionVersions?.delete(id);
      }
      view.querySelector('[data-count]').textContent=tr('已选 ','Selected ')+p.selected.size+tr(' 条','');
      if(accountPage)glass.updateControls(p);
      return;
    }
    if(input.dataset.fact==='filterFolder'){p.folder=input.value;p.limit=20;return refresh(s);}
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
    const field=input.dataset.rankingWeight/* standalone */??input.dataset.ob/* end standalone */;
    if(field){
      p.draft[field]=input.type==='range'?Number(input.value):input.value;
      if(s.replyQueue&&p.key==='ranking'&&input.type==='range'){
        p.read?.abort();
        p.draft.scale='operit';
        p.data=null;
        view.querySelector('[data-rank-results]')?.replaceChildren();
      }
      if(input.type==='range')input.nextElementSibling.textContent=p.draft[field].toFixed(2);
/* standalone */      if(field==='lockType'||field==='unlockDate'){
        p.failure='';
        view.querySelector('.memory-ui [role=status]')?.remove();
        if(field==='lockType')refresh(s);
      }/* end standalone */
      return;
    }
    const key=input.dataset.memField;
    if(!key)return;
    if(p.key==='ranking')p.read?.abort();
    if(['rankTest','ranking'].includes(p.key)&&key==='toolThreshold'){
      p.toolThreshold=input.checked;p.data=null;return refresh(s);
    }
/* standalone */    if(key==='simulateFailure'){s.simulateFailure=input.checked;return;}
    if(p.key==='detail'){
      if(s.replyQueue)return;
      if(live){
        const item=s.byId?.get(p.id);
        if(item?.material&&!item.canFlag)return refresh(s);
        return sync(s,{action:key,id:p.id,value:input.checked,...item?.canFlag&&{space:item.material.space,version:item.material.version}});
      }
      s.items.find(i=>i.id===p.id)[key==='forget'?'hidden':key]=input.checked;
      return;
    }/* end standalone */
    if(input.type==='checkbox'){
      p.draft[key]=input.checked;
      if(accountPage&&p.key==='preferences'){
        if(s.busy)return refresh(s);
        const value={...s.settings,[key]:input.checked};
        return sync(s,{action:'settings',value}).then(ok=>{
          if(p===s.screen){p.draft=ok?{...s.settings,...s.roleBehavior}:undefined;refresh(s);}
        });
      }
      if(key==='enabled'&&p.key==='ranking'){p.data=null;return refresh(s);}
      if(key==='write'){if(!s.replyQueue)p.draft.review=!input.checked;p.explicitWrite=true;}
    }
    else if(p.key==='advanced'&&key==='vectorPolicy')p.draft[key]=input.value;
    else if(p.key==='ranking'&&key==='mode'){p.draft.mode=input.value;p.data=null;return refresh(s);}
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
/* standalone */    if(!s.online){statusNode.textContent=tr('连接失败','Connection failed');return;}
    if(s.items.some(i=>i.source===m)){
      statusNode.textContent=tr('已在示例记忆库中','Already in sample memories');
      return;
    }
    if(!await phoneDialogs.confirm(tr('保存为长期记忆？仅本次预览有效。','Save as long-term memory for this preview?')))return;
    s.items.unshift({id:Date.now(),title:Array.from(m.text).slice(0,22).join(''),text:m.text,category:2,
      date:m.createdAt?localDay(new Date(m.createdAt)):'',source:m});
    s.logs.unshift({type:'saved',time:time()});
    statusNode.textContent=tr('已保存为长期记忆（示例）','Saved to sample memories');/* end standalone */
  }
  return {pageHTML,mount,open,leave,restore,click,fromMessage,select:selectMemoryRole,binding,live,scroll:()=>session().screen.scroll};
}
