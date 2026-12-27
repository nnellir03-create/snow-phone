function createMemorySettings({tr,group,row,esc,toggle,btn,status,nativeStatus,select,live,link,entryInfo,
    categories,label,messages,route,visibleInChat,conversation,original,sourceKey,
    organizedByCharacter,title,name,role,connection,session,originName,relationNames,
    organizeButton}){
  function rankingPage(s){
    const p=s.screen,d=p.draft??={...s.weights},index=s.index;
    const labels={lexical:tr('原检索','Existing ranking'),semantic:tr('本地语义','Local meaning'),tags:tr('标签','Tags'),links:tr('关联','Connections')};
    const empty=!s.effective.read||!s.settings.retrieve;
    const disabled=p.loading||empty?'disabled':'';
    const input=Object.entries(labels).map(([key,text])=>'<label class="mem-row"><span>'+text+'</span><input type="range" min="0" max="3" step="0.05" value="'+d[key]+'" data-ob="'+key+'"><output>'+d[key].toFixed(2)+'</output></label>').join('');
    const reasons={duplicate:tr('重复','Duplicate'),selected:tr('入选','Selected'),present:tr('已有原文','Already present'),
      budget:tr('超出预算','Over budget'),count:tr('条数已满','Entry limit')};
    const counts=p.data?.channels?group('<div data-ranking-counts>'+Object.entries(labels)
      .map(([k,text])=>row(text,p.data.channels[k])).join('')+'</div>'):'';
    const hits=(p.data?.hits??[]).map(h=>{
      const doc=h.document;
      const location=doc?'<small data-passage="'+doc.paragraph+'">'+tr('第 ','Paragraph ')+doc.paragraph+tr(' 段','')+' · v'+doc.version+'</small>':'';
      return group(row('<span data-keep-language>'+esc(h.title)+'</span>',reasons[h.reason])+location+
        row(tr('原排名 → 合并排名','Original → Combined'),'<span data-ranking-order>'+(h.prior??'—')+' → '+h.rank+'</span>')+
        '<small>'+Object.entries(h.parts).map(([key,x])=>labels[key]+' '+x.toFixed(3)).join(' · ')+'</small>');
    });
    return group(toggle('enabled',tr('混合检索','Hybrid recall'),d.enabled)+input+
      '<p class="mem-hint">'+tr('按各路排名合并。保存后对当前角色生效。','Combine rankings. Save to apply to this character.')+'</p>'+
      btn('resetWeights',tr('恢复默认','Reset weights'))+btn('saveWeights',tr('保存','Save'),'primary',p.loading?'disabled':''))+
      group(index.configured?row(tr('长期索引','Long-term index'),index.ready+' / '+index.total)+
        '<progress class="mem-meter" value="'+index.ready+'" max="'+Math.max(1,index.total)+'"></progress>'+
        '<small>'+esc(index.version.split(':')[0])+' · '+index.dimensions+'D · '+tr('待计算 ','Missing ')+index.missing+'</small>'+
        '<p class="mem-hint">'+tr('长期索引保存在运行内存，重启后可重建。七天原文的向量仅用于当次对话。','The in-memory index can be rebuilt after restart. Seven-day vectors last one turn.')+'</p>'+
        btn('reindex',tr('重建索引','Rebuild'),'soft',disabled)+
        (index.missing?btn('indexMore',tr('补齐下一批','Index next batch'),'soft',disabled):''):
        status(tr('主机未配置本地模型，当前沿用原检索。','Local model not configured. Using existing recall.'))) +
      (empty?status(tr('模拟和重建需要记忆读取与扩展检索权限。','Enable memory reading and extended search to preview or rebuild.')):
        group('<label class="line">'+tr('模拟长期记忆检索','Preview long-term recall')+'<input data-mem-preview maxlength="256" value="'+esc(p.query)+'"></label>'+
          '<p class="mem-hint">'+tr('按草稿权重和可用纠正工具试算，不发送消息。实际入选还受本轮对话、工具和七天原文影响。','Preview draft weights with eligible correction tools. No message is sent. Actual results depend on the dialogue, tools and seven-day excerpts.')+'</p>'+
          btn('rankPreview',tr('试算排名','Preview ranking'),'soft',disabled)))+
      nativeStatus(p)+(p.data?.unavailable?status(tr('模型暂时不可用，显示原检索。','Model unavailable. Showing original results.')):'')+
      (p.data&&!hits.length?status(tr('没有匹配的记忆','No matches')):counts+hits.join(''));
  }
  function settingsPage(s){
    const p=s.screen,d=p.draft??={...s.settings};
    const option=(key,text,presets)=>{
      const current=d[key];
      const values=presets.includes(current)?presets:[...presets,current].sort((a,b)=>a-b);
      return select(key,text,current,values.map(v=>[v,v]));
    };
    const saveButton=btn('apply',tr('保存','Save'),'primary');
    if(p.key==='advanced')return group(toggle('retrieve',tr('扩展记忆检索','Extended memory search'),d.retrieve)+toggle('write',tr('整理后直接入库','Save organized memories directly'),d.write&&!d.review)+
      (live&&(s.sections||s.transfers)?toggle('advancedQueries',tr('高级只读查询','Advanced read-only queries'),d.advancedQueries,
        tr('按标题、目录、时间、关系和资料段落查询，共用每轮额度。','Filter by title, folder, time, links or document passages within the same turn budget.')):'')+
      '<label class="mem-row">'+tr('记忆预算（字节，含格式）','Memory budget (bytes including formatting)')+'<input type="number" required min="1" max="8000" data-mem-field="budget" value="'+d.budget+'"></label>'+
      '<p class="mem-hint">'+tr('可设为 1–8000 字节。即使条数未满，放不下的整条记忆也会跳过。','Set 1–8,000 bytes. Entries that do not fit are skipped even if the item limit has not been reached.')+'</p>'+
      toggle('retry',tr('失败重试','Retry failures'),d.retry))+saveButton;
    return group(toggle('read',tr('自动读取','Auto read'),d.read,tr('回复前查找相关记忆','Find memories before replying'))+
      toggle('organize',tr('自动整理','Auto organize'),d.organize,
        s.settings.organize&&(!s.settings.write||s.settings.review)?tr('原有审核设置已保留，可在高级设置中开启直接入库。','Review is still on. Enable direct saving in Advanced settings.'):
          tr('开启后，角色整理的记忆将直接存入记忆库。','When enabled, memories go straight to this character’s library.')))+
      group(option('interval',tr('整理间隔（消息）','Interval (messages)'),[10,20,40])+option('idle',tr('空闲整理（分钟）','Idle time (min)'),[5,10,20])+
        option('count',tr('每轮召回上限','Maximum per turn'),[1,2,3,4,5,6,7,8,9,10])+
        '<p class="mem-hint">'+tr('长期记忆、参考资料、七天内对话、阶段摘要和主动读取共用条数与字节预算。可在高级设置调整当前预算（'+s.settings.budget+' 字节）。',
          'Long-term memories, references, seven-day excerpts, phase summaries and tool reads share both limits. Change the current budget of '+s.settings.budget+' bytes in Advanced settings.')+'</p>')+
      group(link('organizer')+(live&&s.index?link('ranking'):'')+
        (live&&(s.sections?s.effective?.read&&s.settings.retrieve:s.facts)?link('timeline'):'')+(live&&s.stage?link('phase'):'')+(live&&(s.sections||s.profile)?link('catalog'):'')+link('service')+link('advanced'))+saveButton;
  }
  function localAction(item,busy){
    if(!item.legacyRevision)return '';
    const disabled=busy?'disabled':'';
    if(item.archived)return btn('restoreLegacy',tr('取消归档','Restore from archive'),'soft',disabled);
    if(item.hidden)return btn('unforgetLegacy',tr('取消主动遗忘','Undo forget'),'soft',disabled);
    return item.canReauthorize?btn('reauthorize',tr('重新授权角色读取','Restore read access'),'primary',disabled):'';
  }
  function detailPage(s){
    const p=s.screen,item=live?s.byId?.get(p.id):s.items.find(i=>i.id===p.id);
    if(!item)return status(tr('记忆已删除','Memory deleted'));
    const evidence=item.origin?group(entryInfo(item)+row(tr('本角色可读取','Readable by this character'),
      item.readable?tr('是','Yes'):tr('否','No'))+(item.unavailableReason?status(memoryReason(item.unavailableReason)):'')+(item.locked?status(tr('已锁定自动改写','Automatic edits locked'))+
        btn('catLock:'+esc(item.id),tr('解除锁定','Unlock')):'')):'';
    if(item.material)return '<section class="glass mem-card"><strong data-keep-language>'+esc(item.title)+
      '</strong><span data-keep-language>'+esc(item.text)+'</span></section>'+evidence+
      (item.origin==='written'?link('noteForm:'+esc(item.id),tr('编辑手写记忆','Edit note')):'')+
      btn('archive',item.archived?tr('恢复','Restore'):tr('归档','Archive'));
    if(p.key==='editor'){
      const d=p.draft??={...item};
      const notice=!d.legacyRevision?'':!d.localOnly?
        tr('保存后保留当前角色的读取授权。记忆设置、分类和隐藏状态仍然生效。','This character keeps read access to your edits. Memory settings, category and visibility still apply.'):
        d.canReauthorize?tr('保存后仍仅供本地查阅。你可以在详情中单独授权角色读取。','Saving keeps this memory local. You can grant read access from its details.'):
          tr('保存后仍仅供本地查阅，当前无法授权角色读取。','Saving keeps this memory local. Read access is currently unavailable.');
      return group('<label class="line">'+tr('标题','Title')+'<input required data-mem-field="title" value="'+esc(d.title)+'"></label>'+
        '<label class="line">'+tr('正文','Text')+'<textarea required data-mem-field="text" data-keep-language>'+esc(d.text)+'</textarea></label>'+
        select('category',tr('分类','Category'),d.category,categories.slice(1).map((_,i)=>[i+1,label(i+1)]))+
        '<label class="line">'+tr('日期','Date')+'<input type="date" data-mem-field="date" value="'+esc(d.date)+'"></label>')+
        (notice?status(notice):'')+btn('apply',tr('保存','Save'),'primary',d.legacyRevision!==item.legacyRevision?'disabled':'');
    }
    p.sources=[];
    const message=item.source&&messages(route.roleId).includes(item.source)?item.source:null;
    let source='';
    if(live&&item.sourceIds?.length){
      let shifted;
      const originals=item.sourceIds.map(id=>{
        const prior=s.sources.get(id),m=prior?.message;
        if(!m||m.id!==id||m.role!==route.roleId||m.revoked||m.text!==prior.text||!visibleInChat(m))return;
        if(conversation()[prior.index]===m||(shifted??=new Set(conversation())).has(m))return m;
      }).filter(Boolean);
      if(originals.length)source=group('<strong>'+tr('来源聊天','Source chat')+'</strong>'+originals.map(original).join(''));
    }else if(message)source=group('<strong>'+tr('来源聊天','Source chat')+'</strong><p data-keep-language>'+esc(message.text)+'</p>'+link(sourceKey(message),tr('查看原文','View original')));
    else if(item.quote||item.source)source=group('<strong>'+tr('来源聊天','Source chat')+'</strong><p data-keep-language>'+esc(item.quote||'')+'</p><small>'+tr('原消息不可定位','Original unavailable')+'</small>');
    return '<section class="glass mem-card"><strong data-keep-language>'+esc(item.title)+'</strong><small>'+label(item.category)+' · '+(esc(item.date)||tr('日期未知','Unknown date'))+
      '</small><span data-keep-language>'+esc(item.text)+'</span>'+organizedByCharacter(item)+'</section>'+
      evidence+(live&&(s.factIds?.includes(item.id)||s.facts?.records.some(r=>r.bucket===item.id))?group(link('facts:'+esc(item.id),title('facts'))):'')+
      (item.localOnly?group(status(tr('仅本地查阅，不参与自动召回','Local only. Excluded from automatic recall.'))+
        localAction(item,s.busy)+row(tr('锚点','Anchor'),item.anchor?'✓':'—')):
      group(toggle('pin',tr('置顶','Pinned'),item.pin)+toggle('anchor',tr('锚点','Anchor'),item.anchor)+
        (item.archived?'':toggle('forget',tr('主动遗忘','Forget'),item.hidden,tr('保留原文，停止自动召回。关闭后可再次召回。','Keep this memory out of automatic recall until restored.')))))+source+(item.localOnly?'':
      '<div class="mem-grid">'+btn('archive',item.archived?tr('恢复','Restore'):tr('归档','Archive'),'glass')+
      btn('delete',tr('删除','Delete'),'glass mem-danger')+'</div>');
  }
  function servicePage(s){
    return group(row(tr('记忆服务','Service'),'Ombre-Brain')+row(tr('当前角色','Character'),'<span data-keep-language>'+esc(name(role()))+'</span>')+
      row(tr('连接状态','Status'),connection(s)))+
      (live?'':group(toggle('simulateFailure',tr('模拟连接失败','Simulate failure'),s.simulateFailure)))+
      btn('test',s.testing?tr('测试中…','Testing…'):tr('测试连接','Test connection'),'primary',s.testing?'disabled':'')+
      status(s.testResult||(live?'':tr('仅模拟测试，不连接真实服务','Simulated test only')));
  }
  function offline(){
    return group(status(tr('连接失败，请检查服务信息','Connection failed. Check service information.'))+link('service')+btn('test',session().testing?tr('测试中…','Testing…'):tr('重试','Retry'),'soft',session().testing?'disabled':''));
  }
  function memoryReason(reason){
    switch(reason){
      case 'disabled':return tr('当前角色未开启记忆读取。','Memory reading is off for this character.');
      case 'hidden':return tr('这条记忆已隐藏或归档。','This memory is hidden or archived.');
      case 'permission':return tr('当前角色没有读取授权。','This character lacks read permission.');
      case 'filtered':return tr('未通过来源或类型检查。','Source or category checks excluded the match.');
      case 'evidence':return tr('无法核实当前来源或版本，原文已保留。','The source or revision could not be verified. The original is retained.');
      case 'budget':return tr('匹配内容超出本轮剩余预算。','The match exceeded the remaining budget.');
      case 'present':return tr('本轮上下文已包含匹配内容。','The context already includes the match.');
      case 'no_match':return tr('没有匹配到可用记忆。','No eligible memory matched.');
      case 'timeout':return tr('本轮检索超时。','Retrieval timed out.');
      case 'unavailable':return tr('本轮检索服务不可用。','Retrieval was unavailable.');
      case 'other_context':return tr('已带入其他记忆上下文。','Other memory context was included.');
      case 'source':return tr('核对来源时失败。','Source verification failed.');
      case 'storage':return tr('写入记忆时失败。','Saving the memory failed.');
      case 'extraction':return tr('提取记忆时失败。','Memory extraction failed.');
      case 'invalid_output':return tr('提取结果格式无效。','The extraction format was invalid.');
      default:return tr('未记录具体原因。','No reason was recorded.');
    }
  }
  function recallPage(s){
    const {injected,tokens}=s.turn;
    return group(row(tr('实际注入','Injected'),injected.length)+row(live?tr('Token 估算','Estimated tokens'):tr('Token 消耗','Tokens used'),live?Math.ceil(tokens/3):tokens??'—'))+
      (live&&!injected.length?status(memoryReason(s.turn.reason)):'')+
      injected.map(i=>'<article class="glass mem-card" data-keep-language><strong>'+esc(i.title||originName(i.material?.origin))+'</strong>'+
        (i.material?tr('只保留来源位置','Source location only')+' · v'+i.material.version:esc(i.text))+'</article>').join('')+
      (live?'':status(tr('示例轮次没有关联原消息','This sample turn has no linked chat message')));
  }
  function organizerPage(s){
    const recall=s.logs.findIndex(l=>l.type==='recall');
    const disabled=s.busy?'disabled':'';
    const actions=s.logs.map((log,i)=>{
      if(log.type==='review'){
        const locked=log.review.some(m=>m.link&&['corrects','conflict','duplicate'].includes(m.link.type)&&s.items.some(i=>i.id===m.link.target&&i.locked));
        return group('<strong>'+(log.history?tr('历史重整 · 待审核','Historical memory · Review'):tr('待审核记忆','Review memory'))+'</strong>'+
        log.review.map(item=>{
          const prior=item.link&&s.facts?.records.some(r=>r.bucket===item.link.target)&&s.items.find(r=>r.id===item.link.target);
          const relation=item.link?.type==='conflict'?tr('冲突 · 确认后新记录将替代旧记录','Conflict · Approval replaces the earlier record'):relationNames()[item.link?.type];
          return '<p data-keep-language>'+esc(item.content)+'</p>'+(item.link?status(esc(relation||'')+' · '+
            (prior?'<span data-keep-language>'+esc(prior.text)+'</span>':tr('旧记录不可用','Prior record unavailable'))):'');
        }).join('')+
        (locked?status(tr('关联的档案已锁定。要更新它，请先解除锁定。','Unlock the related profile entry before updating it.')):'')+
        btn('approve:'+i,tr('确认写入','Approve'),'soft',locked?'disabled':disabled)+btn('reject:'+i,tr('忽略','Dismiss'),'soft',disabled));
      }
      if(log.type==='failed')return group(row(tr('整理失败','Failed to organize'),log.time)+
        (log.count?row(tr('本批消息','Batch size'),log.count):'')+status(memoryReason(log.reason))+
        (log.canSplit?'<p class="mem-hint">'+tr('拆分只重新分组，之后可逐批重试。重试可能产生模型用量。','Split without sending. Retry each group separately. Retries may use model credits.')+'</p>'+
          btn('splitFailed:'+i,tr('拆小批次','Split batch'),'soft',s.effective?.auto===false?'disabled':disabled):'')+
        btn('retry:'+i,tr('重试','Retry'),'soft',disabled));
      return '';
    }).join('');
    const hint=s.effective?.auto===false?tr('请确认已开启全局和当前角色的自动整理，并保存设置。','Enable automatic organization globally and for this character, then save.'):
      !s.pending?tr('当前没有可整理的新消息。','No new messages to organize.'):
      tr('从符合条件的聊天消息中提取记忆，可能产生模型用量。','Extract memories from eligible messages. This can use your model budget.');
    return actions+group('<p class="mem-hint">'+hint+'</p>'+organizeButton(s))+
      (recall<0?'':group(link(live?'turn:'+recall:'recalled',tr('最近一次召回','Latest recall'))))+
      (!live&&s.result?status(s.result):'');
  }
  return {rankingPage,settingsPage,detailPage,servicePage,offline,recallPage,organizerPage};
}
