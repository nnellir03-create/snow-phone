function createMemorySettings({glass,tr,group,row,esc,toggle,btn,status,nativeStatus,select,live,link,entryInfo,
    categories,label,messages,route,visibleInChat,conversation,original,sourceKey,
    organizedByCharacter,title,name,role,connection,session,originName,relationNames,
    organizeButton}){
  function rankingPage(s){
    const p=s.screen,d=p.draft??={...s.weights},index=s.index;
    const labels={lexical:s.replyQueue?tr('关键词','Keywords'):tr('原检索','Existing ranking'),semantic:tr('语义检索','Semantic search'),tags:tr('标签','Tags'),links:tr('关联','Connections')};
    const empty=!s.effective.read||!s.settings.retrieve;
    const disabled=p.loading||empty?'disabled':'';
    const input=Object.entries(labels).map(([key,text])=>'<label class="mem-row"><span>'+text+'</span><input type="range" min="0" max="'+(s.replyQueue?10:3)+'" step="0.05" value="'+d[key]+'" '+(/* standalone */!s.replyQueue?'data-ob':/* end standalone */'data-ranking-weight')+'="'+key+'"><output>'+d[key].toFixed(2)+'</output></label>').join('');
    const debug=p.data?.debug;
    // Mirror spaceThreshold for pre-Operit weights until the server returns the exact value.
    const scale=Math.max(d.lexical,d.tags??0,d.semantic);
    const threshold=debug?.threshold??(p.toolThreshold?0:d.enabled&&!d.scale&&scale<=3?0.025*scale/10:0.025);
    const summary=debug?group('<div data-space-debug>'+
      row(tr('查询词','Search terms'),esc(debug.keywords.join(' | ')))+
      row(tr('片段','Fragments'),esc(debug.tokens.join(' · ')))+
      row(tr('阈值','Threshold'),debug.threshold.toFixed(5))+
      row(tr('通过 / 计分 / 可检索','Passed / Scored / In scope'),debug.passed+' / '+debug.scored+' / '+debug.scope)+
      row(tr('语义归一系数','Semantic normalization'),debug.norm.toFixed(4))+
      row(tr('遍历关系','Edges traversed'),debug.counts.edges)+
      Object.entries(debug.effective).map(([key,value])=>row(labels[key],value.toFixed(3))).join('')+'</div>'):'';
    const reasons={threshold:tr('低于阈值','Below threshold'),duplicate:tr('重复','Duplicate'),selected:tr('入选','Selected'),present:tr('已有原文','Already present'),
      budget:tr('超出预算','Over budget'),count:tr('条数已满','Entry limit')};
    const counts=p.data?.channels?group('<div data-ranking-counts>'+Object.entries(labels)
      .map(([k,text])=>row(text,p.data.channels[k])).join('')+'</div>'):'';
    if(debug)labels.reverse=tr('反向包含','Reverse containment');
    const hits=(p.data?.hits??[]).map(h=>{
      const doc=h.document;
      const location=doc?'<small data-passage="'+doc.paragraph+'">'+tr('第 ','Paragraph ')+doc.paragraph+tr(' 段','')+' · v'+doc.version+'</small>':'';
      return group(row('<span data-keep-language>'+esc(h.title)+'</span>',reasons[h.reason])+location+
        row(tr('原排名 → 合并排名','Original → Combined'),'<span data-ranking-order>'+(h.prior??'—')+' → '+h.rank+'</span>')+
        (debug?row(tr('总分 / 命中片段','Score / Matched fragments'),h.score.toFixed(5)+' / '+h.matched):'')+
        '<small>'+Object.entries(h.parts).map(([key,x])=>labels[key]+' '+x.toFixed(debug?5:3)).join(' · ')+'</small>');
    });
    const modes=[
      ['balanced',tr('均衡','Balanced')],['keyword',tr('关键词优先','Keyword first')],['semantic',tr('语义优先','Semantic first')]];
    const mode=s.replyQueue?select('mode',tr('排序模式','Ranking mode'),d.mode??'balanced',modes):'';
    const sizes=(data,caption)=>data?group('<strong>'+caption+'</strong>'+['memories','documents'].map(key=>
      row(key==='memories'?tr('记忆实测维度','Memory vector sizes'):tr('资料分块实测维度','Passage vector sizes'),
        Object.entries(data[key]).sort((a,b)=>b[1]-a[1]||Number(a[0])-Number(b[0])).map(([size,n])=>size+'D × '+n).join(' · ')||'—')).join('')):'';
    const measured=sizes(index.distribution,tr('当前配置','Current configuration'))+
      sizes(index.historical,tr('历史留存','Previously stored'))+
      (index.historical?status(tr('仅统计本空间仍可读取的已存向量。已覆盖或删除的向量无法追溯。','Only readable vectors still stored in this space are counted. Overwritten or deleted vectors are unavailable.')):'');
    const indexPanel='<div data-panel="indexer">'+group(index.configured?row(tr('长期索引','Long-term index'),index.ready+' / '+index.total)+
        '<progress class="mem-meter" value="'+index.ready+'" max="'+Math.max(1,index.total)+'"></progress>'+
        '<small>'+esc(index.version.split(':')[0])+' · '+tr('配置 ','Configured ')+index.dimensions+'D · '+tr('待计算 ','Missing ')+index.missing+'</small>'+
        '<p class="mem-hint">'+(s.replyQueue?tr('空间向量按模型和内容版本保存在账号库。','Space vectors are stored by model and content version.'):
          tr('长期索引保存在运行内存，重启后可重建。','The in-memory index can be rebuilt after restart.'))+'</p>'+
        btn('reindex',tr('重建索引','Rebuild'),'soft',disabled)+
        (index.missing?btn('indexMore',tr('补齐下一批','Index next batch'),'soft',disabled):''):
        status(tr('语义检索暂不可用，已保留权重。其他通道按现有设置检索。','Semantic search is unavailable. Saved weights still apply to the other channels.')))+'</div>';
    if(glass&&p.key==='indexer'&&!index.configured)return '<div data-panel="indexer">'+group('<div class="empty">'+glass.ic('stack')+'<h3>'+tr('向量索引未启用','Index disabled')+'</h3>'+
      glass.sub(tr('请先在记忆中心的 Embedding 中授权当前空间。','Enable embeddings in the memory center first.'))+'</div>')+'</div>'+measured+status(tr('现有关键词和关联检索仍按有效权重运行。','Keyword and link retrieval remain available.'));
    if(glass&&p.key==='indexer')return glass.cap(tr('当前空间 · ','Current space · ')+glass.space(s))+
      '<div data-panel="indexer">'+group('<div class="flow"><b data-keep-language>'+esc(s.indexModel||tr('向量索引','Vector index'))+'</b><span class="badge">'+tr('配置 ','Configured ')+index.dimensions+'D</span></div>'+
      '<div class="index-num">'+index.ready+' <small>/ '+index.total+tr(' 条',' entries')+'</small></div><progress value="'+index.ready+'" max="'+Math.max(1,index.total)+'"></progress>'+
      glass.sub(tr('待计算 ','Pending ')+index.missing+tr(' 条',' entries'))+'<div class="pair">'+btn('reindex',tr('重建索引','Rebuild'),'soft',index.total?disabled:'disabled')+
      (index.missing?btn('indexMore',tr('补齐下一批','Index next batch'),'primary',disabled):'')+'</div>')+'</div>'+measured+nativeStatus(p);
    if(p.key==='indexer')return indexPanel+measured+nativeStatus(p);
    if(glass&&p.key==='rankTest')return empty?status(tr('请先开启读取与扩展检索。','Enable reading and extended search.')):
      group('<label class="field"><span>'+tr('查询词','Query')+'</span><input type="search" data-mem-preview maxlength="256" required value="'+esc(p.query)+'"></label>'+
        glass.sub(tr('用 | 分隔备选短语，用 * 匹配中间文字。仅试算当前范围，不发送聊天消息。','Separate alternatives with | and match gaps with *. No chat message is sent.'))+
        glass.field('toolThreshold',tr('使用主动查询阈值 0','Use query threshold 0'),!!p.toolThreshold,tr('只改变试算阈值，不消耗对话额度。','Only changes the preview threshold.'))+
        '<div class="flow"><small>'+(modes.find(([key])=>key===d.mode)||modes[0])[1]+' · '+
          (Object.keys(d).some(k=>d[k]!==s.weights?.[k])?tr('草稿','Draft'):tr('已保存','Saved'))+
          '</small><span class="badge">'+tr('阈值 ','Threshold ')+Number(threshold.toFixed(5))+'</span></div>'+
        btn('rankPreview',tr('试算排名','Preview ranking'),'primary',disabled))+
      glass.box('<details><summary>'+tr('本次权重','Effective weights')+'</summary>'+Object.entries(labels).map(([k,label])=>row(label,Number(d[k]||0).toFixed(2))).join('')+'</details>',true)+
      '<div data-rank-results>'+nativeStatus(p)+summary+(p.data?.unavailable?status(tr('语义检索暂不可用。','Semantic search unavailable.')):'')+
      (p.data?counts+(hits.join('')||status(tr('没有匹配的记忆','No matches'))):glass.sub(tr('试算后可查看命中片段、排名、分项与未选入原因。','Preview matches, rankings, scores and exclusions.')))+'</div>';
    if(glass&&p.key==='ranking')return glass.cap(tr('排序与权重 · ','Ranking and weights · ')+glass.space(s))+
      group(glass.field('enabled',tr('混合检索','Hybrid recall'),d.enabled,'')+mode+input+
      glass.sub(s.libraryPolicy?tr('权重由当前空间共用，读取权限按角色分别判断。','Shared weights, per-character read permissions.'):tr('权重仅应用到当前角色的私有空间。','Weights apply to this private space.'))+
      '<div class="pair">'+btn('resetWeights',tr('恢复默认','Reset weights'))+btn('saveWeights',tr('保存权重','Save weights'),'primary')+'</div>')+
      glass.box(glass.next('rankTest',tr('模拟长期记忆检索','Preview long-term recall'),'',tr('只看排序和命中原因，不向角色发送消息。','Inspect rankings and matches without sending messages.')))+nativeStatus(p);
    return (glass?'':group(toggle('enabled',tr('混合检索','Hybrid recall'),d.enabled)+mode+input+
      '<p class="mem-hint">'+(s.libraryPolicy?tr('权重对同一空间的角色生效，读取权限仍由各角色决定。','Weights apply across this space. Access stays per character.'):
        tr('按各路排名合并。保存后对当前角色生效。','Combine rankings. Save to apply to this character.'))+'</p>'+
      btn('resetWeights',tr('恢复默认','Reset weights'))+btn('saveWeights',tr('保存','Save'),'primary',p.loading?'disabled':''))+
      (s.replyQueue?'':indexPanel))+
      (empty?status(tr('模拟和重建需要记忆读取与扩展检索权限。','Enable memory reading and extended search to preview or rebuild.')):
        group('<label class="line">'+tr('模拟长期记忆检索','Preview long-term recall')+'<input data-mem-preview maxlength="256" value="'+esc(p.query)+'"></label>'+
          '<p class="mem-hint">'+(s.replyQueue?tr('按草稿权重与管理阈值试算，角色主动查询默认阈值为 0。关闭混合后仅用关键词。空格分词，用 | 分隔短语，用 * 匹配中间文字。语义检索仅查询已建索引。','Draft weights and the management threshold apply. Role queries default to zero. Hybrid off uses keywords only. Use spaces for words, | for phrases and * between fragments. Semantic search uses indexed entries only.'):tr('按草稿权重和可用纠正工具试算，不发送消息。实际入选还受本轮对话、工具影响。','Preview draft weights with eligible correction tools. No message is sent. Actual results depend on the dialogue and tools.'))+'</p>'+
          (s.replyQueue?toggle('toolThreshold',tr('使用主动查询阈值 0','Use query threshold 0'),p.toolThreshold,
            tr('仅对齐阈值，不执行角色工具或消耗对话额度。','Changes the threshold only. Does not run a tool or use the conversation quota.')):'')+
          btn('rankPreview',tr('试算排名','Preview ranking'),'soft',disabled)))+
      '<div data-rank-results>'+nativeStatus(p)+summary+(p.data?.unavailable?status(tr('模型暂时不可用，显示原检索。','Model unavailable. Showing original results.')):'')+
      (p.data&&!hits.length?status(tr('没有匹配的记忆','No matches')):counts+hits.join(''))+'</div>';
  }
  function settingsPage(s){
    const p=s.screen,d=p.draft??={...s.settings,...s.roleBehavior};
    const option=(key,text,presets)=>{
      const current=d[key];
      const values=presets.includes(current)?presets:[...presets,current].sort((a,b)=>a-b);
      return select(key,text,current,values.map(v=>[v,v]));
    };
    const saveButton=btn('apply',tr('保存','Save'),'primary');
    if(glass&&p.key==='advanced')return glass.cap(tr('查询','Read'))+
      glass.box(glass.field('retrieve',tr('扩展记忆检索','Extended search'),d.retrieve,'')+
      glass.field('automaticRecall',tr('私聊每轮召回','Recall on each private turn'),d.automaticRecall,
        tr('需允许读取、唤起回忆和扩展检索。每轮将当前空间匹配的记忆发给聊天模型，与主动查询共用额度。','Requires access, recall and extended search. Send matching memories from this space to the chat model within the same budget as tool queries.'))+
      select('vectorPolicy',tr('每轮向量检索','Per-turn vector search'),d.vectorPolicy??'smart',[
        ['off',tr('关闭','Off')],['smart',tr('智能','Smart')],['always',tr('始终','Always')]])+
      glass.sub(tr('开启每轮召回后，智能模式仅在本地线索不足或有歧义时查询。始终模式会尝试每个允许的查询。仅在索引就绪且空间已授权时，将本轮查询发给向量服务，可能计费。关闭后，自动召回和同轮主动补查都只在本地检索。',
        'With per-turn recall on, Smart queries when local evidence is weak or ambiguous. Always tries every eligible query. Only a ready, authorized space can send the current query to its embedding provider. Charges may apply. Off keeps automatic and follow-up tool searches local.'))+
      (s.automaticWeights?glass.sub(!s.automaticWeights.enabled||!s.automaticWeights.semantic?
        tr('混合检索已关闭或语义权重为零，本轮召回只使用本地线索。','Hybrid search is off or semantic weight is zero. Automatic recall stays local.'):
        tr('每轮召回的语义权重为 ','Automatic semantic weight is ')+s.automaticWeights.semantic):'')+
      glass.field('advancedQueries',tr('高级只读查询','Advanced read-only queries'),d.advancedQueries,tr('按标题、目录、时间、关系或资料段落查找。','Find by title, folder, date, link or passage.')))+
      glass.cap(tr('写入与整理','Writing and organization'))+glass.box(glass.field('write',tr('允许写入','Allow writes'),d.write,'')+
      glass.field('organizerAgent',tr('自动查证与维护','Check and maintain memories'),d.organizerAgent,
        tr('需开启自动整理、角色读写和扩展检索。允许整理模型分批查看旧记忆并追加查询，可能计费。每批最多 3 次请求，共用 30 秒、20,000 字节输入和 2,000 个输出 token。','Requires automatic organization, character read and write access, and extended search. The organizer can review older memories and request related records. Charges may apply. Each batch shares 30 seconds, 20,000 input bytes and 2,000 output tokens across up to three requests.'))+
      glass.field('review',tr('写入前审核','Review before saving'),d.review,tr('关闭后可直接保存整理结果。手选、历史重整、合并和工具变更仍需批准。','Turn off to save automatic extractions directly. Selections, history, merges and tool changes still require approval.'))+
      glass.field('retry',tr('失败重试','Retry failures'),d.retry,''))+
      group('<label class="field"><span>'+tr('记忆预算（字节，含格式）','Memory budget in bytes, including formatting')+'</span><input type="number" min="1" max="8000" required data-mem-field="budget" value="'+d.budget+'"></label>'+
      glass.sub(tr('可设为 1–8000 字节。放不下的整条记忆会跳过。','Use 1–8,000 bytes. Entries that do not fit are skipped.')))+btn('apply',tr('保存设置','Save settings'),'primary');
    if(p.key==='advanced')return group(toggle('retrieve',tr('扩展记忆检索','Extended memory search'),d.retrieve)+
      (/* standalone */s.replyQueue?/* end standalone */toggle('write',tr('允许写入','Allow writes'),d.write)+toggle('review',tr('写入前审核','Review before saving'),d.review)/* standalone */:toggle('write',tr('整理后直接入库','Save organized memories directly'),d.write&&!d.review)/* end standalone */)+
      (live&&(s.sections||s.transfers)?toggle('advancedQueries',tr('高级只读查询','Advanced read-only queries'),d.advancedQueries,
        tr('按标题、目录、时间、关系和资料段落查询，共用每轮额度。','Filter by title, folder, time, links or document passages within the same turn budget.')):'')+
      '<label class="mem-row">'+tr('记忆预算（字节，含格式）','Memory budget (bytes including formatting)')+'<input type="number" required min="1" max="8000" data-mem-field="budget" value="'+d.budget+'"></label>'+
      '<p class="mem-hint">'+tr('可设为 1–8000 字节。即使条数未满，放不下的整条记忆也会跳过。','Set 1–8,000 bytes. Entries that do not fit are skipped even if the item limit has not been reached.')+'</p>'+
      toggle('retry',tr('失败重试','Retry failures'),d.retry))+saveButton;
    return group(toggle('read',s.replyQueue?tr('允许读取','Allow reading'):tr('自动读取','Auto read'),d.read,s.replyQueue?tr('角色可按需查证。自动检索由「私聊每轮召回」控制。','Allows on-demand lookups. Automatic searches use the Recall on each private turn setting.'):tr('回复前查找相关记忆','Find memories before replying'))+
      toggle('organize',tr('自动整理','Auto organize'),d.organize,
        /* standalone */s.replyQueue?/* end standalone */tr('按空间计划整理。是否直接入库由高级设置单独控制。','Runs on the space schedule. Direct saving is controlled separately in Advanced settings.')/* standalone */:
        s.settings.organize&&(!s.settings.write||s.settings.review)?tr('原有审核设置已保留，可在高级设置中开启直接入库。','Review is still on. Enable direct saving in Advanced settings.'):
          tr('开启后，角色整理的记忆将直接存入记忆库。','When enabled, memories go straight to this character’s library.')/* end standalone */)+
      (s.replyQueue?toggle('recallRole',tr('唤起回忆','Recall memories'),d.recallRole,tr('仅此角色，需同时允许读取。','This character only. Reading must also be enabled.'))+
        toggle('writeRole',tr('主动写入回忆','Proactive writing'),d.writeRole,tr('仅此角色，自动整理和写入审批单独控制。','This character only. Organization and approval are separate.')):''))+
      group((/* standalone */s.replyQueue?/* end standalone */row(tr('回复后入队','Queue after reply'),tr('每 '+(s.checkInterval??5)+' 分钟检查，空间满 5 条后每个会话最多取 20 条','Every '+(s.checkInterval??5)+' min. At five per space, take up to 20 per chat'))/* standalone */:option('interval',tr('整理间隔（消息）','Interval (messages)'),[10,20,40])+option('idle',tr('空闲整理（分钟）','Idle time (min)'),[5,10,20])/* end standalone */)+
        option('count',tr('每轮召回上限','Maximum per turn'),[1,2,3,4,5,6,7,8,9,10])+
        '<p class="mem-hint">'+tr('长期记忆、参考资料、阶段摘要和主动读取共用条数与字节预算。可在高级设置调整当前预算（'+s.settings.budget+' 字节）。',
          'Long-term memories, references, phase summaries and tool reads share both limits. Change the current budget of '+s.settings.budget+' bytes in Advanced settings.')+'</p>')+
      group((s.replyQueue?link('toolPanel')+link('toolReviews'):'')+link('organizer')+(live&&s.index?link('ranking'):'')+
        (live&&(s.sections?s.effective?.read&&s.settings.retrieve:s.facts)?link('timeline'):'')+(live&&s.stage?link('phase'):'')+(live&&(s.sections||s.profile)?link('catalog'):'')+/* standalone */(s.replyQueue?'':link('service'))+/* end standalone */link('advanced'))+saveButton;
  }
/* standalone */  function localAction(item,busy){
    if(!item.legacyRevision)return '';
    const disabled=busy?'disabled':'';
    if(item.archived)return btn('restoreLegacy',tr('取消归档','Restore from archive'),'soft',disabled);
    if(item.hidden)return btn('unforgetLegacy',tr('取消主动遗忘','Undo forget'),'soft',disabled);
    return item.canReauthorize?btn('reauthorize',tr('重新授权角色读取','Restore read access'),'primary',disabled):'';
  }/* end standalone */
  function detailPage(s){
    const p=s.screen,item=live?s.byId?.get(p.id):s.items.find(i=>i.id===p.id);
    if(!item)return status(tr('记忆已变化或当前不可用。','This memory changed or is unavailable.'));
    const evidence=item.origin?group(entryInfo(item)+row(tr('本角色可读取','Readable by this character'),
      item.readable?tr('是','Yes'):tr('否','No'))+(item.unavailableReason?status(memoryReason(item.unavailableReason)):'')+(item.locked?status(tr('已锁定自动改写','Automatic edits locked'))+
        btn('catLock:'+esc(item.id),tr('解除锁定','Unlock')):'')):'';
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
      if(originals.length)source=group((glass?'':'<strong>'+tr('来源聊天','Source chat')+'</strong>')+originals.map(original).join(''));
    }else if(message)source=group('<strong>'+tr('来源聊天','Source chat')+'</strong><p data-keep-language>'+esc(message.text)+'</p>'+link(sourceKey(message),tr('查看原文','View original')));
    else if(item.quote||item.source)source=group('<strong>'+tr('来源聊天','Source chat')+'</strong><p data-keep-language>'+esc(item.quote||'')+'</p><small>'+tr('原消息不可定位','Original unavailable')+'</small>');
    if(glass&&item.material){
      const canEdit=item.origin==='written'&&!item.archived&&!item.chatQuote&&!item.fromHistory&&!item.material.extracted&&!item.sourceIds?.length,canLink=s.effective.read&&s.settings.retrieve&&s.settings.structure!==false&&item.readable;
      const facts=s.factIds?.includes(item.id)||s.facts?.records.some(r=>r.bucket===item.id);
      const links=canLink&&glass.nodes(s).has(item.id)?glass.relations(s,item.id):null;
      p.originalMarkup=source;
      return group('<div class="summaryRow"><div class="grow"><strong data-keep-language>'+esc(item.title)+'</strong>'+
        glass.sub(esc([item.chatQuote?tr('聊天原话','Chat quote'):item.fromHistory?tr('历史重整','History'):item.material.extracted?tr('整理提取','Extracted'):originName(item.origin),item.date].filter(Boolean).join(' · ')))+'</div></div>'+
        '<p class="prose" data-keep-language>'+esc(item.text)+'</p><div class="flow"><small>'+esc(item.folder||tr('未分类','Unfiled'))+'</small><small>v'+item.material.version+'</small></div>'+
        (item.tags?.length?'<div class="chips">'+item.tags.map(t=>'<span class="badge" data-keep-language>'+esc(t)+'</span>').join('')+'</div>':''))+
        glass.box(row(esc(name(role()))+tr('可读取',' can read'),item.readable?tr('是','Yes'):item.archived?tr('否 · 已归档','No · Archived'):tr('否','No'))+
          (facts&&!item.archived?glass.next('facts:'+esc(item.id),tr('人物与事件标注','People and events')):'')+
          (!item.archived&&item.editStamp?glass.next('glassMove',tr('目录和标签','Folder and tags'),esc(item.folder||tr('未分类','Unfiled'))):'')+
          (source?glass.next('glassSource',tr('来源聊天','Source chat'),tr('查看原话','View original')):'')+
          (item.locked||s.profile?.some(m=>m.id===item.id)?glass.next('catLock:'+esc(item.id),item.locked?tr('已锁定自动改写','Locked'):tr('允许自动改写','Automatic updates'),item.locked?tr('解锁','Unlock'):tr('锁定','Lock')):''))+
        (links?glass.cap(tr('有向关系 · ','Directed links · ')+links.count,btn('linkFrom:'+esc(item.id),glass.ic('plus')+tr('关联','Link'),'plain'))+links.html:'')+
        (item.canUndoMerge?btn('catUndo:'+esc(item.id),tr('撤销合并','Undo merge')):'')+
        '<div class="'+(canEdit?'pair':'flow')+'">'+btn('archive',item.archived?tr('恢复到记忆库','Restore to library'):tr('归档','Archive'),item.archived?'primary':'soft')+
        (canEdit?btn('noteForm:'+esc(item.id),tr('编辑内容','Edit content'),'primary'):'')+'</div>';
    }
    if(item.material)return '<section class="glass mem-card"><strong data-keep-language>'+esc(item.title)+
      '</strong><span data-keep-language>'+esc(item.text)+'</span></section>'+evidence+source+
      (item.canUndoMerge?btn('catUndo:'+esc(item.id),tr('撤销合并','Undo merge')):'')+
      (item.material.space&&(s.factIds?.includes(item.id)||s.facts?.records.some(r=>r.bucket===item.id))?
        group(link('facts:'+esc(item.id),title('facts'))):'')+
/* standalone */      (!s.replyQueue&&item.canFlag?group('<span data-material-version="'+item.material.version+'"></span>'+
        toggle('pin',tr('置顶','Pinned'),item.pin,tr('列表优先，阻止角色改写。检索不加分。','List priority and edit protection. No search boost.'))+
        toggle('anchor',tr('锚点','Anchor'),item.anchor,tr('阻止角色遗忘和自动替换，不保证召回。','Prevents role hiding and automatic replacement. Recall is not guaranteed.'))+
        toggle('forget',tr('主动遗忘','Hide from recall'),item.hidden,tr('保留正文，关闭后按权限恢复读取。','Keeps the text. Turn off to restore authorized access.'))):'')+/* end standalone */
      (item.material.extracted?status(tr('手动修改后将作为手写资料，原提取身份和别名不再生效。','Manual edits convert this extraction to a note and remove its extracted identity and aliases.')):'')+
      (item.origin==='written'?link('noteForm:'+esc(item.id),tr('编辑记忆','Edit memory')):'')+
      btn('archive',item.archived?tr('恢复','Restore'):tr('归档','Archive'));
/* standalone */    if(p.key==='editor'){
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
    return '<section class="glass mem-card"><strong data-keep-language>'+esc(item.title)+'</strong><small>'+label(item.category)+' · '+(esc(item.date)||tr('日期未知','Unknown date'))+
      '</small><span data-keep-language>'+esc(item.text)+'</span>'+organizedByCharacter(item)+'</section>'+
      evidence+(live&&(s.factIds?.includes(item.id)||s.facts?.records.some(r=>r.bucket===item.id))?group(link('facts:'+esc(item.id),title('facts'))):'')+
      (s.replyQueue?'':item.localOnly?group(status(tr('仅本地查阅，不参与自动召回','Local only. Excluded from automatic recall.'))+
        localAction(item,s.busy)+row(tr('锚点','Anchor'),item.anchor?'✓':'—')):
      group(toggle('pin',tr('置顶','Pinned'),item.pin)+toggle('anchor',tr('锚点','Anchor'),item.anchor)+
        (item.archived?'':toggle('forget',tr('主动遗忘','Forget'),item.hidden,tr('保留原文，停止自动召回。关闭后可再次召回。','Keep this memory out of automatic recall until restored.')))))+source+(item.localOnly?'':
      '<div class="mem-grid">'+btn('archive',item.archived?tr('恢复','Restore'):tr('归档','Archive'),'glass')+
      btn('delete',tr('删除','Delete'),'glass mem-danger')+'</div>');/* end standalone */
  }
/* standalone */  function servicePage(s){
    return group(row(tr('记忆服务','Service'),s.replyQueue?tr('账号记忆空间','Account memory space'):'Ombre-Brain')+row(tr('当前角色','Character'),'<span data-keep-language>'+esc(name(role()))+'</span>')+
      row(tr('连接状态','Status'),connection(s)))+
      (live?'':group(toggle('simulateFailure',tr('模拟连接失败','Simulate failure'),s.simulateFailure)))+
      btn('test',s.testing?tr('测试中…','Testing…'):tr('测试连接','Test connection'),'primary',s.testing?'disabled':'')+
      status(s.testResult||(live?'':tr('仅模拟测试，不连接真实服务','Simulated test only')));
  }/* end standalone */
  function offline(){
    if(session().replyQueue)return group(status(tr('暂时无法读取账号记忆，请检查权限后重试。','Cannot load account memories. Check access and retry.'))+btn('test',tr('重试','Retry')));
/* standalone */    return group(status(tr('连接失败，请检查服务信息','Connection failed. Check service information.'))+link('service')+btn('test',session().testing?tr('测试中…','Testing…'):tr('重试','Retry'),'soft',session().testing?'disabled':''));/* end standalone */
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
    const {injected,tokens,diagnostics:d}=s.turn;
    if(glass){
      s.screen.docs=injected;
      const origin=s.turn.toolOnly?tr('工具查询','Tool query'):d?tr('对话召回','Conversation recall'):tr('读取回执','Read receipt');
      const summary=d?tr('检索候选 ','Candidates ')+d.raw+tr(' 条 · 关键词命中 ',' · Keyword matches ')+d.lexical+tr(' 条 · 语义命中 ',' · Semantic matches ')+d.semanticHits:
        origin+tr(' · 读取 ',' · Read ')+injected.length+tr(' 条',' entries');
      return glass.cap(origin,s.turn.time?esc(new Date(s.turn.time).toLocaleString()):'')+
        group('<b>'+summary+'</b>'+glass.sub(esc(name(role()))+' · '+glass.space(s))+
          glass.sub(tr('回执未保留查询原文。','The original query was not retained.')))+
        glass.cap(tr('已选入','Included'),injected.length+' · ≈ '+Math.ceil(tokens/3)+' Token')+
        glass.box(injected.map(({material:m,id},i)=>{
          const doc=s.documents?.find(x=>x.id===m?.id&&x.authorized&&x.version===m.version);
          const item=s.byId.get(id);
          return doc||item?glass.next(doc?'catHit:'+i:'detail:'+esc(id),esc((doc||item).title),'v'+m.version,
            doc?tr('参考资料 · 查看原文','Source · View passage'):esc(item.text.slice(0,90))):status(tr('此引用当前无法打开','Reference unavailable'));
        }).join(''))+
        glass.cap(tr('命中说明','Matches'))+(d?glass.box(row(tr('关键词','Keywords'),d.lexical)+row(tr('语义匹配','Semantic'),d.semanticHits)+row(tr('工具补充','Tools'),d.tools)):
          s.turn.toolOnly?glass.box(row(tr('工具查询读取','Tool read'),injected.length)):status(tr('这次读取只保留了来源，没有记录命中过程。','Only references remain for this read.')))+
        glass.cap(tr('未选入原因','Exclusions'))+(d?glass.box(row(tr('已过滤','Filtered'),d.filtered)+row(tr('重复内容','Duplicates'),d.duplicate)+row(tr('对话中已有','Already present'),d.present)+row(tr('超出预算','Over budget'),d.budget)+row(tr('超过条数','Count limit'),d.count)):
          status(tr('没有可用的排除记录。','No exclusion details available.')));
    }
    return group(row(tr('本轮读取','Read this turn'),injected.length)+row(live?tr('Token 估算','Estimated tokens'):tr('Token 消耗','Tokens used'),live?Math.ceil(tokens/3):tokens??'—'))+
      (live&&!injected.length?status(memoryReason(s.turn.reason)):'')+
      injected.map(i=>'<article class="glass mem-card" data-keep-language><strong>'+esc(i.title||originName(i.material?.origin))+'</strong>'+
        (i.material?tr('只保留来源位置','Source location only')+' · v'+i.material.version:esc(i.text))+'</article>').join('')+
      (live?'':status(tr('示例轮次没有关联原消息','This sample turn has no linked chat message')));
  }
  function organizerPage(s){
    const recall=s.logs.findIndex(l=>l.type==='recall');
    const disabled=s.busy?'disabled':'';
    const actions=s.logs.map((log,i)=>{
/* standalone */      if(s.replyQueue&&log.type==='legacyUnavailable')return '';
      if(log.type==='legacyUnavailable')return group(row(tr('旧提案已保留','Legacy proposal preserved'),log.time)+
        status(tr('原库已停用，不能查看内容、重试或批准。','The old library is offline. Content, retries and approvals are unavailable.')));/* end standalone */
      if(glass&&s.screen.key==='proposal'&&s.screen.job!==log.job)return '';
      if(log.type==='review'){
        if(glass&&s.screen.key==='organizer'){
          const first=log.review?.[0],count=log.review?.length||0;
          return btn('proposal:'+esc(log.job),'<span class="orange">'+(log.history?tr('历史重整','History'):log.selected?tr('手选提取','Selected messages'):tr('自动提取','Automatic extraction'))+'</span>'+
            '<div class="summaryRow"><div class="grow"><strong data-keep-language>'+esc(first?.unavailable?tr('依据不可用','Evidence unavailable'):first?.title||(log.profileDraft?tr('更新空间档案 user.md','Update user.md'):tr('待审核记忆','Review memory')))+'</strong>'+
            glass.sub(count+tr(' 条记忆',' memories')+(log.reviewLinks?.length?' · '+log.reviewLinks.length+tr(' 条关系',' links'):'')+
              (first?.merge?' · '+first.merge.length+tr(' 条合并为 1 条',' into 1'):''))+'</div></div>','box reviewcard');
        }
        const mergeRecord=id=>s.items.find(i=>i.id===id&&(
          i.material?.space&&i.material.space===(s.organizerSpace||s.libraryPolicy?.space||s.spaces?.space)&&i.readable&&!i.archived||
          s.facts?.records.some(r=>r.bucket===id)));
        const endpoint=id=>{
          if(!id)return;
          const batch=/^new[1-6]$/.test(id);
          const record=batch?log.review[Number(id.slice(3))-1]:mergeRecord(id);
          if(!record||!batch&&(!record.readable||record.archived||record.hidden||!record.material?.space))return;
          const text=batch?record.content:record.text;
          if(!record.title?.trim()||!text?.trim())return;
          const label=batch?tr('本批','Batch')+' #'+id.slice(3):tr('已有','Existing');
          return {key:(record.title+'\n'+text).normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '),
            html:esc(label)+' · <span data-keep-language>'+esc(record.title)+' · '+esc(text)+'</span>'};
        };
        const relations=(log.reviewLinks||[]).map(e=>{
          const from=endpoint(e.source),to=endpoint(e.target);
          if(e.unavailable||!from||!to||from.key===to.key)return;
          return status(from.html+' → '+to.html+' · '+esc(relationNames()[e.type]||e.type)+
            ' · '+esc(String(e.weight))+' · '+esc(e.description));
        });
        const restricted=s.replyQueue&&(s.effective?.read===false||s.effective?.auto===false||s.settings.write===false||
          (log.reviewLinks?.length||log.review.some(m=>m.graph||m.merge?.length||m.aliasFor||m.update||m.link))&&
          (s.settings.retrieve===false||s.settings.structure===false));
        if(restricted)return group(status(tr('权限或结构化设置已变化，本批内容暂不可用。','Permissions or structure settings changed. This batch is unavailable.'))+
          btn('approve:'+i,tr('确认整批写入','Approve batch'),'soft','disabled')+btn('reject:'+i,tr('忽略','Dismiss'),'soft',disabled));
        const locked=log.profileDraftBlocked||relations.some(r=>!r)||log.review.some(m=>m.unavailable||m.graph?.refs.some(r=>!mergeRecord(r.id))||
          m.merge?.some(id=>!mergeRecord(id)||mergeRecord(id).locked)||m.link&&['corrects','conflict','duplicate'].includes(m.link.type)&&s.items.some(i=>i.id===m.link.target&&i.locked));
        const plan=glass&&log.review.length===1&&log.review[0].merge?.length?log.review[0]:null;
        const footer=glass?'<div class="shortActions"><div class="pair">'+btn('reject:'+i,tr('忽略整批','Dismiss batch'),'soft',disabled)+
          btn('approve:'+i,tr('确认写入','Approve batch'),'primary',locked?'disabled':disabled)+'</div></div>':'';
        if(plan&&!log.profileDraft&&!locked&&!log.reviewLinks?.length&&!log.profileEntries?.length&&!log.profileSkipped){
          const originals=plan.merge.map(mergeRecord);
          const edges=(s.facts?.edges||[]).filter(e=>plan.merge.includes(e.source)||plan.merge.includes(e.target));
          return glass.cap((log.history?tr('历史重整','History'):log.selected?tr('手选提取','Selected'):tr('自动提取','Auto'))+tr(' · 整批审核',' · Batch review'),
            '<span class="badge">'+plan.merge.length+tr(' 条合并为 1 条',' into one')+'</span>')+
            (log.semanticUnavailable?status(tr('本批未使用语义检索','Semantic search unavailable')):'')+
            glass.cap(tr('合并与冲突','Merge and conflicts'),tr('归档原记忆','Archive originals'))+
            group((plan.reason?'<p data-keep-language>'+esc(plan.reason)+'</p>':'')+
              glass.sub(tr('批准后原记忆归档，依据保留。提交时会重新核对版本与锁定状态。','Approval archives the originals and preserves evidence. Versions and locks are checked again.')))+
            originals.map(m=>group('<div class="flow"><b data-keep-language>'+esc(m.title)+'</b><span class="badge">v'+m.material.version+tr(' · 未锁定',' · Unlocked')+'</span></div>'+
              '<p class="prose" data-keep-language>'+esc(m.text)+'</p>'+
              (m.sourceIds||[]).map(id=>{
                const prior=s.sources.get(id),message=prior?.message;
                if(!message||message.role!==route.roleId||message.revoked||message.private||message.auth===false||message.v!==prior.v||message.revision!==prior.revision||message.text!==prior.text||!visibleInChat(message)||!conversation().includes(message))return '';
                return '<div class="ancestry">'+original(message)+'</div>';
              }).join(''))).join('')+
            (edges.length?glass.cap(tr('关系重定向','Redirected links'))+group(edges.map(e=>row(esc(mergeRecord(e.source)?.title||'—')+' → '+esc(mergeRecord(e.target)?.title||'—'),esc(relationNames()[e.type]||e.type))).join('')):'')+
            glass.cap(tr('合并结果','Merged memory'),glass.space(s))+group('<b data-keep-language>'+esc(plan.title)+'</b><p class="prose" data-keep-language>'+esc(plan.content)+'</p>')+footer;
        }
        return group('<strong>'+(log.history?tr('历史重整 · 待审核','Historical memory · Review'):tr('待审核记忆','Review memory'))+'</strong>'+
        (s.replyQueue?row(tr('整批审核','Batch review'),log.review.length+tr(' 条 · ',' entries · ')+(log.reviewLinks?.length??0)+tr(' 条关系',' links')):'')+
        (log.semanticUnavailable?status(tr('本批未使用语义检索','Semantic search unavailable for this batch')):'')+
        log.review.map((item,index)=>{
          const meta=item.unavailable?'':row('#'+(index+1)+' · '+esc(item.title||''),tr('依据 ','Sources ')+(item.sources?.length??0))+
            (item.reason?status(esc(item.reason)):'')+(item.credibility!==undefined?row(tr('提取置信度','Extraction confidence'),item.credibility):'');
          if(item.unavailable)return status(tr('关联记录已变化或不可用，请重新整理。','A related record changed or is unavailable. Run organization again.'));
          const aliases=meta+(item.graph&&item.details?.aliases?.length?
            status(tr('确认别名','Confirm aliases')+' · '+esc(item.details.entity)+' → '+esc(item.details.aliases.join('、'))):'');
          if(item.graph&&(item.update||item.aliasFor)){
            const old=item.aliasFor?.startsWith('new')?{text:log.review[Number(item.aliasFor.slice(3))-1]?.content}:mergeRecord(item.update||item.aliasFor);
            return aliases+status(item.aliasFor?tr('添加别名','Add alias')+' · '+esc(item.title):tr('更新记忆，旧版将归档','Update and archive the previous version'))+
              '<p data-keep-language>'+esc(old?.text||tr('旧记录不可用','Prior record unavailable'))+'</p>'+
              '<p data-keep-language>'+esc(item.content)+'</p>';
          }
          if(item.merge)return aliases+status(tr('合并后将用以下新记忆替代原记录，原记录保留在历史中。','Approval replaces these records with the proposed memory and preserves their history.'))+
            '<details open><summary>'+tr('查看原文','View originals')+' · '+item.merge.length+'</summary><ul>'+item.merge.map(id=>'<li data-keep-language>'+esc(mergeRecord(id)?.text||tr('旧记录不可用','Prior record unavailable'))+'</li>').join('')+'</ul></details>'+
            item.merge.map(id=>{
              const source=mergeRecord(id);
              if(!s.replyQueue||!source?.material)return '';
              const links=s.facts?.edges?.filter(e=>e.source===id||e.target===id)??[];
              return '<small data-keep-language>'+esc(source.title||'')+' · v'+source.material.version+
                ' · '+tr('当前私聊依据 ','Sources in this chat ')+(source.sourceIds?.length||0)+(source.locked?' · '+tr('已锁定','Locked'):'')+'</small>'+
                links.map(e=>'<small>'+tr('关系将转向合并结果','Link will redirect to result')+' · '+esc(e.type)+' · '+
                  esc(mergeRecord(e.source===id?e.target:e.source)?.title||tr('关联条目','Linked entry'))+'</small>').join('');
            }).join('')+
            '<strong>'+tr('合并结果','Merged memory')+'</strong><p data-keep-language>'+esc(item.content)+'</p>';
          const prior=item.link&&(item.link.target.startsWith('new')&&item.graph?
            {text:log.review[Number(item.link.target.slice(3))-1]?.content}:mergeRecord(item.link.target));
          const relation=item.link?.type==='conflict'?tr('冲突 · 确认后新记录将替代旧记录','Conflict · Approval replaces the earlier record'):relationNames()[item.link?.type];
          return aliases+'<p data-keep-language>'+esc(item.content)+'</p>'+(item.link?status(esc(relation||'')+' · '+
            (prior?'<span data-keep-language>'+esc(prior.text)+'</span>':tr('旧记录不可用','Prior record unavailable'))):'');
        }).join('')+
        relations.map(r=>r||status(tr('无法核对关系两端，请重新整理。','The endpoints cannot be verified. Run organization again.'))).join('')+
        (log.profileDraft?'<strong>'+tr('当前档案','Current profile')+'</strong><p style="white-space:pre-wrap;overflow-wrap:anywhere" data-keep-language>'+esc(log.profileBefore||'—')+'</p>'+
          '<strong>'+tr('待确认的完整档案','Proposed full profile')+'</strong><p style="white-space:pre-wrap;overflow-wrap:anywhere" data-keep-language>'+esc(log.profileDraft)+'</p>':'')+
        (log.profileSkipped?status(tr('档案授权、锁或版本已变化，无法应用原档案提案。','Profile access, lock or revision changed. The previous profile proposal cannot be applied.')):'')+
        (log.profileEntries||[]).map(j=>status(tr('追加到档案','Append to profile')+' · '+esc(log.review[j].content))).join('')+
        (locked?status(tr('关联的档案已锁定或不可用。请核对原记录。','A related record is locked or unavailable. Check the original records.')):'')+
        (glass?'':btn('approve:'+i,s.replyQueue?tr('确认整批写入','Approve batch'):tr('确认写入','Approve'),'soft',locked?'disabled':disabled)+btn('reject:'+i,tr('忽略','Dismiss'),'soft',disabled)))+footer;
      }
      if(log.type==='failed')return group(row(tr('整理失败','Failed to organize'),log.time)+
        (Number.isInteger(log.attempts)?row(tr('已尝试','Attempts'),log.attempts)+
          (log.retryAt?row(tr('下次重试时间','Next retry'),new Date(log.retryAt).toLocaleString()):'')+
          (log.expiresAt?row(tr('自动重试截止','Automatic retry deadline'),new Date(log.expiresAt).toLocaleString()):''):'')+
        (log.count?row(tr('本批消息','Batch size'),log.count):'')+status(memoryReason(log.reason))+
        (log.canSplit?'<p class="mem-hint">'+tr('拆分只重新分组，之后可逐批重试。重试可能产生模型用量。','Split without sending. Retry each group separately. Retries may use model credits.')+'</p>'+
          btn('splitFailed:'+i,tr('拆小批次','Split batch'),'soft',s.effective?.auto===false?'disabled':disabled):'')+
        btn('retry:'+i,tr('重试','Retry'),'soft',disabled));
      return '';
    }).join('');
    const queued=s.spaceQueued??s.queued;
    const hint=s.effective?.auto===false?tr('请确认已开启全局和当前角色的自动整理，并保存设置。','Enable automatic organization globally and for this character, then save.'):
      s.replyQueue&&queued>0&&queued<5?tr('本空间候选 '+queued+' / 5，满 5 条后提取。','Space queue '+queued+' / 5. Extraction starts at five.'):
      s.replyQueue&&queued>=5?tr('本空间已满 5 条，将按角色分开整理，可能产生模型用量。','Ready to process each chat separately. Charges may apply.'):
      !s.pending?tr('当前没有可整理的新消息。','No new messages to organize.'):
      tr('从符合条件的聊天消息中提取记忆，可能产生模型用量。','Extract memories from eligible messages. This can use your model budget.');
    const select=live&&s.selectable?.length?group('<details><summary>'+tr('选择用户消息','Select user messages')+'</summary>'+
      '<p class="mem-hint">'+tr('最近 100 条可选消息中最多选 20 条。与自动候选合计满 5 条后分组提取，选中消息的结果先审核。','Select up to 20 of the latest 100 eligible messages. Queued with automatic candidates. Extraction starts at five. Review selected results before saving.')+'</p>'+
      s.selectable.map((m,i)=>'<label style="display:block;padding:8px;overflow-wrap:anywhere"><input type="checkbox" data-memory-source="'+i+'" '+disabled+'> '+esc(m.preview)+'</label>').join('')+
      btn('runSelected',tr('选中消息入队','Queue selection'),'primary',disabled)+'</details>'):'';
    if(glass&&s.screen.key==='proposal')return actions||status(tr('提案已变化，请返回重新核对。','Proposal changed. Go back and check again.'));
    if(glass){
      if(s.screen.key==='queueView')return glass.cap(tr('当前私聊','Current chat'),tr('最多 20 条','Up to 20'))+
        group(glass.sub(tr('从最近 100 条可选消息中选择。手选消息优先入队，整理结果先送审。','Choose from the last 100 eligible messages. Selected messages are queued for review.'))+
          (s.selectable||[]).map((m,i)=>'<label class="row"><input type="checkbox" class="pickmark" data-memory-source="'+i+'"><span class="grow" data-keep-language>'+esc(m.preview)+'</span></label>').join(''))+
        '<div class="shortActions">'+btn('runSelected',tr('选中消息入队','Queue selection'),'primary',disabled)+'</div>';
      return glass.organizer(s,actions,select,queued);
    }
    const degraded=s.logs.find(l=>l.type!=='recall')?.semanticUnavailable;
    return (degraded?status(tr('上次整理未能使用语义检索。请检查向量配置和索引。','Semantic search was unavailable during the last run. Check the embedding settings and index.')):'')+
      (s.replyQueue?group(link('toolReviews')+link('phase')+link('rebuild')+link('transfer')):'')+actions+select+group('<p class="mem-hint">'+hint+'</p>'+organizeButton(s))+
      (recall<0?'':group(link(live?'turn:'+recall:'recalled',tr('最近一次读取记录','Latest read receipt'))))+
      (!live&&s.result?status(s.result):'');
  }
  return {rankingPage,settingsPage,detailPage,/* standalone */servicePage,/* end standalone */offline,recallPage,organizerPage};
}
