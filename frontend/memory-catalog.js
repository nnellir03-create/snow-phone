function createMemoryCatalog({tr,view,esc,btn,group,link,title,status,row,name,role,categories,label,nativeStatus,
    loadNative,refresh,isCurrent,sync,phoneDialogs,open,toggle}){
  const relationNames=()=>({related:tr('相关','Related to'),samePerson:tr('同一人物','Same person'),before:tr('发生在此前','Happened before'),
    causes:tr('导致','Causes'),partOf:tr('属于','Part of'),updates:tr('后续进展','Follow-up to'),corrects:tr('更正旧记录','Corrects'),
    duplicate:tr('合并重复项','Merge duplicate')});
  const phaseNames=()=>({'':tr('未指定','Unspecified'),planned:tr('已计划','Planned'),waiting:tr('等结果','Waiting'),
    completed:tr('已完成','Completed'),cancelled:tr('已取消','Cancelled'),changed:tr('有变更','Changed'),unknown:tr('未知','Unknown')});
  const fieldValue=key=>view.querySelector('[data-fact="'+key+'"]')?.value??'';
  function memoryField(key,caption,value='',type='text',attrs=''){
    const props=' data-fact="'+key+'" '+attrs;
    return '<label class="line">'+caption+(type==='textarea'?'<textarea'+props+' data-keep-language>'+esc(value)+'</textarea>':
      '<input type="'+type+'"'+props+' value="'+esc(String(value))+'">')+'</label>';
  }
  function memoryChoice(key,caption,value,options){
    return '<label class="mem-row">'+caption+'<select data-fact="'+key+'">'+Object.entries(options).map(([id,text])=>
      '<option value="'+esc(id)+'" '+(value===id?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select></label>';
  }
  function originName(origin){
    return ({written:tr('手写','Written'),document:tr('资料','Document'),chat:tr('聊天','Chat'),
      imported:tr('外部导入','Imported'),promoted:tr('转正旧消息','Promoted history'),
      legacy:tr('旧库','Legacy'),other:tr('其他来源','Other source')})[origin]||'';
  }
  function entryInfo(item){
    return '<small data-keep-language class="mem-origin">'+[originName(item.origin),item.folder,...(item.tags||[]).map(t=>'#'+t)]
      .filter(Boolean).map(esc).join(' · ')+'</small>';
  }
  function catalogPage(s){
    const p=s.screen;
    const editable=s.items.filter(i=>!i.localOnly&&!i.pendingImport&&i.origin!=='legacy');
    const pending=s.transfers?.filter(b=>b.state==='review').length;
    const archive=!!p.archive;
    const folders=[...new Set(editable.map(i=>i.folder||''))].sort();
    const folder=memoryChoice('filterFolder',tr('所在目录','Folder'),p.folder??'*',
      Object.fromEntries([['*',tr('全部','All')],...folders.map(f=>[f,f||tr('未分类','Unfiled')])]));
    const list=editable.filter(i=>!!i.archived===archive&&((p.folder??'*')==='*'||(i.folder||'')===p.folder));
    const items=list.slice(0,p.limit).map(i=>'<div class="mem-catalog-entry"><input type="checkbox" data-select-entry="'+esc(i.id)+
      '" aria-label="'+tr('选择 ','Select ')+esc(i.title)+'" '+(p.selected?.has(i.id)?'checked':'')+'>'+
      btn('detail:'+esc(i.id),'<b data-keep-language>'+esc(i.title)+'</b>'+entryInfo(i),'mem-entry-link')+'</div>').join('');
    return group(link('noteForm')+link('profileView',title('profileView')+' · '+s.profile.length)+
      link('documents',title('documents')+' · '+s.documents.length)+link('rebuild')+link('captureRules')+
      (s.transfers?link('transfer',title('transfer')+(pending?' · '+pending+tr(' 批待复核',' pending'):'')):''))+
      group('<div class="mem-buttons">'+btn('catSwitch',archive?tr('返回在用记忆','Show active'):tr('查看归档','Show archive'))+
        '<small data-count>'+tr('已选 ','Selected ')+(p.selected?.size||0)+'</small></div>'+folder+
        (items||status(tr('这里还没有记忆。','No entries here yet.')))+(list.length>p.limit?btn('more',tr('加载更多','Load more')):''))+
      group('<div class="mem-buttons">'+btn('catMove',tr('移动','Move'))+btn('catTags',tr('设置标签','Set tags'))+
        btn('catArchive',archive?tr('恢复已选','Restore selected'):tr('归档已选','Archive selected'))+'</div>'+
        '<p class="mem-hint">'+tr('最多选择 100 条。归档后暂停召回，保留原文。','Select up to 100. Archiving pauses recall and keeps the original.')+'</p>');
  }
  function profilePage(s){
    const disabled=!s.effective.read||!s.settings.retrieve;
    const header=group(row(tr('当前角色','Character'),'<span data-keep-language>'+esc(name(role()))+'</span>')+
      '<p class="mem-hint">'+tr('这里列出由你亲口说明的偏好和事实。锁定后，角色不能自动改写这条记忆。来源撤回后会停用。','Preferences and facts based on your messages. A lock blocks automatic edits. Withdrawing evidence disables the entry.')+'</p>');
    return header+(disabled?status(tr('请先开启读取和扩展检索。','Enable reading and extended search first.')):s.profile.length?
      s.profile.map(m=>{
        const i=s.byId.get(m.id);
        if(!i)return '';
        return group('<b data-keep-language>'+esc(i.title)+'</b><p data-keep-language>'+esc(i.text)+'</p>'+
          row(m.locked?tr('已锁定','Locked'):tr('可自动更新','Automatic edits allowed'),m.sources.length+tr(' 条依据',' sources'))+
          '<div class="mem-buttons">'+btn('detail:'+esc(i.id),tr('查看依据','Evidence'))+btn('editor:'+esc(i.id),tr('纠正','Correct'))+
          btn('catLock:'+esc(i.id),m.locked?tr('解除锁定','Unlock'):tr('锁定','Lock'))+'</div>');
      }).join(''):status(tr('没有可用的用户陈述。','No eligible user statements.')));
  }
  function labelFields(entry={}){
    return memoryField('folder',tr('目录，用 / 分层','Folder, separated by /'),entry.folder||'','text','maxlength="256"')+
      memoryField('tags',tr('标签，用逗号分隔','Tags, separated by commas'),(entry.tags||[]).join(', '),'text','maxlength="2600"');
  }
  function capturePage(s){
    const p=s.screen;
    if(p.key==='captureRules')return group(memoryField('preferences',tr('优先记住或忽略什么','What to keep or ignore'),
      s.settings.selectionPreferences||'','textarea','maxlength="800"')+
      '<p class="mem-hint">'+tr('用于以后整理。只提供内容偏好，不能改变权限、保密和审核设置。','For future extractions. Preferences cannot change access, privacy or review settings.')+'</p>')+
      btn('catSaveRules',tr('保存','Save'),'primary');
    if(p.key==='labelForm')return group(row(tr('已选','Selected'),p.ids.length)+
      (p.editTags?memoryField('tags',tr('替换标签，用逗号分隔','Replace tags, separated by commas'),p.tags||''):
        memoryField('folder',tr('目标目录，留空移至未分类','Destination folder, blank to unfile'),p.folder||'','text','maxlength="256"')))+
      btn('catApplyLabel',tr('应用','Apply'),'primary');
    const doc=p.key==='docForm';
    const prior=doc?p.original:s.items.find(i=>i.id===p.id);
    const fields=memoryField('title',tr('标题','Title'),prior?.title||'','text','maxlength="200" required')+
      memoryField('content',tr('原文','Text'),prior?.content??prior?.text??'','textarea',doc?'required':'maxlength="16000" required')+
      (doc?'':memoryChoice('category',tr('分类','Category'),String(prior?.category||1),Object.fromEntries(categories.slice(1).map((_,n)=>[n+1,label(n+1)]))))+
      labelFields(prior);
    return group((doc?'<label class="line">'+tr('UTF-8 纯文本，或直接粘贴','UTF-8 text or paste below')+
      '<input type="file" data-doc-file accept=".txt,.md,text/plain,text/markdown"></label>':'')+fields+
      '<p class="mem-hint">'+(doc?tr('每份最多 96 KiB（含转义）。保存后仅授权当前角色按段查阅。','Up to 96 KiB including escapes. Only this character can retrieve passages.'):
        tr('手写内容在回复时标为参考资料。','Written content is labeled as reference material.'))+'</p>')+
      '<span role="alert" data-cat-alert></span>'+btn(doc?'catAttach':'catWrite',doc?tr('保存并授权','Save and authorize'):tr('保存','Save'),'primary');
  }
  function documentPage(s){
    const p=s.screen;
    if(p.key==='documents')return btn('docForm',tr('添加资料','Add document'),'primary')+
      (s.documents.map(d=>group(btn('catRead:'+esc(d.id),'<b data-keep-language>'+esc(d.title)+'</b><small>v'+d.version+' · '+
        (d.authorized?d.parts+tr(' 段',' passages'):tr('授权已撤销','Access revoked'))+'</small>','mem-entry-link')+
        entryInfo({...d,origin:'document'})+'<div class="mem-buttons">'+btn('catGrant:'+esc(d.id),d.authorized?tr('撤销授权','Revoke'):tr('重新授权','Authorize'))+
        btn('catRemove:'+esc(d.id),tr('删除','Delete'),'soft mem-danger')+'</div>')).join('')||status(tr('还没有资料。','No documents yet.')));
    const d=p.data;
    if(!d)return nativeStatus(p);
    const hit=d.ranges.find(x=>x.start===p.range?.start&&x.end===p.range.end&&p.range.version===d.version);
    const text=hit?esc(d.content.slice(0,hit.start))+'<mark data-hit>'+esc(d.content.slice(hit.start,hit.end))+'</mark>'+esc(d.content.slice(hit.end)):esc(d.content);
    return group('<b data-keep-language>'+esc(d.title)+'</b>'+row('v'+d.version,hit?tr('第 ','Paragraph ')+hit.paragraph+tr(' 段',''):d.parts+tr(' 段',' passages'))+
      (hit?btn('catLocate',tr('定位命中段落','Jump to passage')):'')+
      btn('catReplace',tr('更新版本','New version'))+'<div class="mem-document" data-keep-language>'+text+'</div>');
  }
  function transferPage(s){
    const p=s.screen,data=p.data;
    const names={review:tr('待复核','Review'),active:tr('已授权','Approved'),undone:tr('已撤销','Undone'),
      duplicate:tr('重复','Duplicate'),conflict:tr('冲突','Conflict')};
    const preview=data&&p.file?'<div data-transfer-preview>'+group(row(tr('文件','File'),'<span data-keep-language>'+esc(p.fileName)+'</span>')+
      row(tr('待导入','To import'),data.accepted)+row(names.duplicate,data.duplicate)+
      row(names.conflict,data.conflict)+row(tr('有效关系','Valid links'),data.links)+
      row(tr('端点缺失或不可用','Missing or blocked ends'),data.missing)+row(tr('重复或冲突关系','Duplicate or conflicting links'),data.duplicateLinks+data.linkConflict)+
      '<details><summary>'+tr('查看条目和来源','Inspect items and sources')+'</summary>'+
      p.file.memories.map((m,i)=>row('<span data-keep-language>'+esc(m.title)+' · '+esc(m.source)+'</span>',names[data.choices[i]])).join('')+'</details>'+
      (data.accepted||data.links?btn('fileImport',tr('导入到待复核区','Import for review'),'primary'):'') )+'</div>':'';
    const lookup=new Map(s.items.map(i=>[i.id,i]));
    const batches=s.transfers.map(b=>{
      const records=b.ids.map(id=>lookup.get(id)).filter(Boolean);
      const edges=b.relations.flatMap(e=>{
        const from=lookup.get(e.source),to=lookup.get(e.target);
        if(!from||!to)return [];
        return ['<p data-keep-language>'+esc(from.title)+' → '+esc(to.title)+' · '+esc(e.type)+' · '+e.weight+
          '<small>'+esc(e.description)+'</small></p>'];
      });
      return group(row(esc(new Date(b.created).toLocaleString()),names[b.state])+
        (b.state==='undone'?'':'<details><summary>'+tr('外部资料 ','External entries ')+records.length+tr(' · 关系 ',' · Links ')+edges.length+'</summary>'+
          records.map(i=>'<p data-keep-language><b>'+esc(i.title)+'</b><br>'+esc(i.text)+'</p>').join('')+edges.join('')+'</details>'+
          (b.stale?'<p class="mem-hint">'+tr('本批与本地资料有冲突。请撤销导入，再重新预览文件。','This batch conflicts with local material. Undo the import and preview the file again.')+'</p>':'')+
          '<div class="mem-buttons">'+(b.state==='review'&&!b.stale?btn('fileApprove:'+b.id,tr('复核并授权','Approve access')):'')+
          btn('fileUndo:'+b.id,tr('撤销导入','Undo import'),'soft mem-danger')+'</div>'));
    }).join('');
    return group(row(tr('当前角色','Character'),'<span data-keep-language>'+esc(name(role()))+'</span>')+
      '<p class="mem-hint">'+tr('导出可读的非文档记忆和有效关系。JSON 包含明文，请妥善保管。','Exports readable entries and links without documents. Keep the plain-text JSON private.')+'</p>'+
      btn('fileExport',tr('导出 Operit JSON','Export Operit JSON')))+
      group('<label class="line">Operit 1.0 · JSON · 4 MiB<input type="file" data-memory-import accept=".json,application/json"'+(p.loading||s.busy?' disabled':'')+'></label>'+
        '<p class="mem-hint">'+tr('复核前，角色不能读取导入的记忆。外部内容不能修改原有事实。','Imported entries stay private until reviewed. They cannot change existing facts.')+'</p>'+
        btn('filePreview',tr('预览文件','Preview file'),'soft',p.loading?'disabled':''))+
      nativeStatus(p)+(p.notice?status(p.notice):'')+preview+batches;
  }
  async function transferAction(s,action,batch){
    const p=s.screen;
    if(p.loading||s.busy)return;
    p.notice='';
    if(action==='fileExport')return loadNative(s,p,{action:'exportMemories'});
    if(action==='filePreview'){
      const file=view.querySelector('[data-memory-import]').files[0];
      if(!file||file.size>4*1024*1024){p.failure=tr('请选择不超过 4 MiB 的 JSON。','Choose a JSON file up to 4 MiB.');p.data=null;return refresh(s);}
      const current=()=>isCurrent(s)&&s.screen===p;
      try{
        const bytes=await file.arrayBuffer();
        if(!current()||view.querySelector('[data-memory-import]').files[0]!==file)return;
        p.file=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
        p.fileName=file.name;
        return loadNative(s,p,{action:'previewImport',file:p.file});
      }catch{
        if(current()){p.data=null;p.failure=tr('无法读取 UTF-8 JSON。','Could not read UTF-8 JSON.');refresh(s);}
        return;
      }
    }
    if(action==='fileImport'&&p.data&&p.file){
      const {file,data}=p;
      p.data=null;p.file=null;p.fileName='';
      return sync(s,{action:'importMemories',file,preview:data.preview,confirm:true});
    }
    if(action==='fileApprove'&&await phoneDialogs.confirm(tr('已核对条目和关系，允许此角色读取这些外部资料？','Have you reviewed the entries and links and want to allow this character to read them?')))
      return sync(s,{action:'reviewTransfer',batch,confirm:true});
    if(action==='fileUndo'&&await phoneDialogs.confirm(tr('撤销本批导入并移除本批条目和关系？','Remove the entries and links from this import?')))
      return sync(s,{action:'undoTransfer',batch,confirm:true});
  }
  function historyPage(s){
    const p=s.screen,preview=p.data;
    const local=date=>new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
    const reasons={promoted:tr('转正旧消息','Promoted history'),imported:tr('只读导入','Read-only import'),private:tr('保密或拒记','Private'),
      withdrawn:tr('撤回或失效','Withdrawn'),covered:tr('已有处理记录','Already processed'),restricted:tr('受限或同轮排除','Restricted turn'),
      oversize:tr('超出单批预算','Over budget'),system:tr('系统事件','System event'),unsupported:tr('不支持的类型','Unsupported')};
    const entries=s.rebuilds.map(b=>{
      const review=b.steps.filter(j=>j.state==='review').length;
      const remaining=b.steps.filter(j=>['ready','pending','failed'].includes(j.state)).length;
      return group(row(esc(b.range.from)+' – '+esc(b.range.through),b.undone?tr('已撤销','Undone'):
        (b.steps.length-remaining)+' / '+b.steps.length)+
        (b.undone?'':'<div class="mem-buttons">'+(b.next?btn('catNext:'+b.id,tr('继续下一批','Continue')):'')+
          (review?btn('organizer',tr('待审 ','Review ')+review):'')+
          btn('catUndo:'+b.id,tr('撤销此任务','Undo task'),'soft mem-danger')+'</div>'));
    });
    return group(memoryField('from',tr('开始日期','From'),p.range?.from||local(new Date(Date.now()-6*86400000)),'date','required')+
      memoryField('through',tr('结束日期（含当天）','Through (inclusive)'),p.range?.through||local(new Date()),'date','required')+
      '<p class="mem-hint">'+tr('按当前设备时区。预览不会调用模型。只处理本角色未整理的原生私聊。','Uses device time. Preview is local. Only unprocessed native messages for this character are eligible.')+'</p>'+
      btn('catPreview',tr('预览范围','Preview'),'soft',p.loading?'disabled':''))+nativeStatus(p)+
      (preview?group(row(tr('可处理 / 范围内','Eligible / total'),preview.eligible+' / '+preview.total)+
        Object.entries(preview.excluded).map(([key,n])=>row(reasons[key]||'—',n)).join('')+
        row(tr('预计模型调用','Estimated calls'),preview.calls)+row(tr('输入估算（字节）','Estimated input bytes'),preview.estimatedInput)+
        row(tr('输出上限（Token）','Max output tokens'),preview.maxOutput)+
        (preview.eligible?'<p class="mem-hint">'+tr('每次处理一批，可能计费。其余消息保留到继续或撤销。结果需要审核。','One batch per step. Calls may cost money. Remaining messages are reserved until resumed or undone. Results require review.')+'</p>'+
          btn('catStart',tr('确认并处理第一批','Confirm and process first batch'),'primary') :'')):'')+entries.join('');
  }
  async function catalogAction(s,action,id){
    const p=s.screen,field=fieldValue;
    const entry=s.items.find(m=>m.id===id);
    const d=s.documents.find(m=>m.id===id);
    const tags=()=>field('tags').split(/[,，]/).map(t=>t.trim()).filter(Boolean);
    if(action==='catLock')return sync(s,{action:'lockProfile',bucket:id,locked:!entry.locked});
    if(action==='catSwitch'){p.archive=!p.archive;p.selected=new Set();p.limit=20;return refresh(s);}
    if(['catMove','catTags','catArchive'].includes(action)){
      const ids=[...(p.selected||[])];
      if(!ids.length||ids.length>100){s.result=tr('请选择 1 至 100 条记忆。','Select 1 to 100 entries.');return refresh(s);}
      if(action!=='catArchive'){
        const first=s.items.find(i=>i.id===ids[0]);
        return open('labelForm',{ids,editTags:action==='catTags',folder:first?.folder,tags:first?.tags?.join(', ')});
      }
      if(!p.archive&&!await phoneDialogs.confirm(tr('归档已选记忆？原文会保留。','Archive selected entries and keep originals?')))return;
      if(await sync(s,{action:'archiveBatch',ids,archived:!p.archive})){p.selected.clear();refresh(s);}
      return;
    }
    if(action==='catApplyLabel')return sync(s,{action:'label',ids:p.ids,...(p.editTags?{tags:tags()}:{folder:field('folder')})},true);
    if(action==='catSaveRules')return sync(s,{action:'settings',value:{...s.settings,selectionPreferences:field('preferences')}},true);
    if(action==='catWrite'||action==='catAttach'){
      const doc=action==='catAttach';
      const prior=doc?p.original:s.items.find(m=>m.id===p.id)?.material;
      const title=field('title'),input=field('content');
      const raw=doc?(p.fileContent??prior?.content):undefined;
      const content=raw?.replace(/\r\n?/g,'\n')===input?raw:input;
      const warn=text=>{view.querySelector('[data-cat-alert]').textContent=text;};
      if(!title.trim()||!content.trim())return warn(tr('请填写标题和原文。','Enter a title and text.'));
      if(doc&&new TextEncoder().encode(JSON.stringify(content)).length>96*1024)return warn(tr('请拆为较小的文档。','Split the document into smaller files.'));
      const packet={title,content,tags:tags(),folder:field('folder'),...(prior?{id:prior.id,version:prior.version}:{request:p.request??=crypto.randomUUID()})};
      const operation=doc?{...packet,action:prior?'replaceDocument':'attachDocument',authorized:true}:
        {...packet,action:prior?'reviseNote':'writeNote',category:Number(field('category'))};
      const done=await sync(s,operation,true);
      if(done&&doc&&prior&&s.screen.key==='docReader'){
        const version=s.documents.find(m=>m.id===prior.id)?.version;
        if(version)await loadNative(s,s.screen,{action:'readDocument',id:prior.id,version});
      }
      return;
    }
    if(action==='catLocate')return view.querySelector('[data-hit]')?.scrollIntoView({block:'center'});
    if(action==='catReplace')return open('docForm',{original:p.data});
    if(action==='catRead'||action==='catHit'){
      const range=action==='catHit'?p.docs?.[Number(id)]?.material:undefined;
      const current=range?s.documents.find(m=>m.id===range.id):d;
      if(!current)return;
      open('docReader',{range});
      return loadNative(s,s.screen,{action:'readDocument',id:current.id,version:current.version});
    }
    if(action==='catGrant')return sync(s,{action:'documentAccess',id,version:d.version,authorized:!d.authorized});
    if(action==='catRemove'){
      if(await phoneDialogs.confirm(tr('删除这份资料和当前索引？','Delete this document and its current index?')))
        return sync(s,{action:'removeDocument',id,version:d.version,confirm:true});
      return;
    }
    if(action==='catPreview'||action==='catStart'){
      const from=field('from'),through=field('through');
      if(!from||!through||from>through){p.failure=tr('请检查起止日期。','Check the date range.');p.data=null;return refresh(s);}
      const offset=(day,next=0)=>{
        const date=new Date(day+'T00:00:00');
        date.setDate(date.getDate()+next);
        return -date.getTimezoneOffset();
      };
      p.range={from,through,startOffset:offset(from),endOffset:offset(through,1)};
      if(action==='catPreview'||!p.data||from!==p.data.range.from||through!==p.data.range.through)
        return loadNative(s,p,{action:'previewHistory',range:p.range});
      const preview=p.data.preview;
      p.data=null;
      return sync(s,{action:'startHistory',range:p.range,preview,confirm:true});
    }
    if(action==='catNext')return sync(s,{action:'resumeHistory',batch:id,step:s.rebuilds.find(b=>b.id===id)?.next});
    if(action==='catUndo'&&await phoneDialogs.confirm(tr('撤销本次历史整理？聊天原文和你后来的独立纠正会保留。','Undo this task? Original messages and later corrections are kept.')))
      return sync(s,{action:'undoHistory',batch:id,confirm:true});
  }
  function factPage(s){
    const p=s.screen,book=s.facts;
    if(!book)return status(tr('请先开启读取和扩展检索。','Enable reading and extended search first.'));
    const record=id=>book.records.find(r=>r.bucket===id);
    const short=id=>{const m=s.byId.get(id);return m?m.title+' · '+m.text.slice(0,40):'—';};
    const past=new Set(book.retired);
    const retired=id=>past.has(id);
    const labels=phaseNames(),relations=relationNames();
    if(p.key==='timeline'){
      const events=book.records.filter(r=>r.details.eventOn||r.details.state||r.details.entity||retired(r.bucket))
        .sort((a,b)=>(b.details.eventOn||'').localeCompare(a.details.eventOn||'')||(b.sentAt||0)-(a.sentAt||0));
      const controls=btn('structure',s.settings.structure===false?tr('启用时间线召回','Enable timeline recall'):tr('暂停时间线召回','Pause timeline recall'),'soft');
      const connections=book.edges.slice(0,p.limit).map(e=>group(row(relations[e.type],String(e.weight))+
        link('facts:'+esc(e.source),'<span data-keep-language>'+esc(short(e.source))+'</span>')+
        link('facts:'+esc(e.target),'<span data-keep-language>↳ '+esc(short(e.target))+'</span>')+
        btn('edgeFrom:'+e.id,tr('修改关系','Edit link')))).join('');
      return group(row(tr('角色关系与事件','Connections and events'),book.edges.length+' / '+events.length)+controls+
        status(tr('从任一记忆详情标注人物、日期或添加连线。暂停后仍会排除旧版本。','Edit a memory to add a name, date or link. Older versions stay excluded while paused.')))+
        events.slice(0,p.limit).map(({bucket,details:d})=>group(row(esc(d.eventOn||tr('未注明日期','Undated')),retired(bucket)?tr('历史版本','Superseded'):labels[d.state||''])+
          link('facts:'+esc(bucket),'<span data-keep-language>'+esc(short(bucket))+'</span>'))).join('')+
        connections+(Math.max(events.length,book.edges.length)>p.limit?btn('moreFacts',tr('更多','More')):'')+
        group(link('library',tr('从记忆库选择','Choose from library')));
    }
    const id=p.id,info=record(id);
    if(!info)return status(tr('这条记忆当前不可用。','This record is unavailable.'));
    const d=info.details,out=book.edges.filter(e=>e.source===id||e.target===id);
    const lines=out.map(edge=>{
      const other=edge.source===id?edge.target:edge.source;
      return group(row(edge.source===id?'→ '+relations[edge.type]:'← '+relations[edge.type],String(edge.weight))+
        link('facts:'+esc(other),'<span data-keep-language>'+esc(short(other))+'</span>')+
        (edge.description?'<p data-keep-language>'+esc(edge.description)+'</p>':'')+
        btn('edgeEdit:'+edge.id,tr('修改关系','Edit link'))+btn('removeEdge:'+edge.id,tr('断开','Disconnect'),'soft mem-danger'));
    }).join('');
    if(p.key==='edgeEditor'){
      const edge=out.find(e=>e.id===p.edge);
      if(p.edge&&!edge)return status(tr('关系已失效','Link unavailable'));
      const options=Object.fromEntries(book.records.filter(r=>r.bucket!==id&&!retired(r.bucket)).map(r=>[r.bucket,short(r.bucket)]));
      if(!edge&&!Object.keys(options).length)return status(tr('暂时没有另一条可连接的记忆。','There is no other eligible memory yet.'));
      return group('<strong data-keep-language>'+esc(short(edge?.source||id))+'</strong>'+
        memoryChoice('relation',tr('关系','Relation'),edge?.type||'related',relations)+
        (edge?'<p data-keep-language>→ '+esc(short(edge.target))+'</p>':memoryChoice('target',tr('指向','Target'),'',options))+
        memoryField('weight',tr('关联强度','Weight'),edge?.weight??1,'number','min="0" max="1" step="0.01" required')+
        memoryField('description',tr('关系依据','Reason'),edge?.description||'','textarea','maxlength="300"')+
        status(tr('更正或合并后只召回箭头起点。可以在旧记录中拆分。','A correction or merge keeps the first record current. Split it later from the older record.'))+
        btn('saveEdge',tr('保存关系','Save link'),'primary')+(edge?btn('reverseEdge',tr('反向并保存','Reverse and save')):''));
    }
    const versions=book.versions.filter(v=>v.bucket===id);
    return group('<strong data-keep-language>'+esc(short(id))+'</strong>'+
      row(tr('可信度估计','Evidence rating'),Math.round(info.credibility*100)+'/100 · '+info.evidence+tr(' 条依据',info.evidence===1?' source':' sources'))+
      row(tr('原消息时间','Source sent'),info.sentAt?new Date(info.sentAt).toLocaleString():'—')+row(tr('记忆创建','Created'),Number.isNaN(Date.parse(info.created))?esc(info.created):new Date(info.created).toLocaleString())+
      (retired(id)?btn('splitFact',tr('恢复为独立记忆','Restore as separate memory')):''))+
      group(memoryField('entity',tr('人物或事件','Person or event'),d.entity||'','text','maxlength="80"')+
        memoryField('aliases',tr('别名，用逗号分隔','Aliases, comma separated'),(d.aliases||[]).join(', '))+
        memoryField('eventOn',tr('事件发生日期','Event date'),d.eventOn||'','date')+
        memoryChoice('state',tr('进展','Progress'),d.state||'',labels)+
        btn('saveFacts',tr('保存标注','Save details'),'primary'))+
      group((retired(id)?'':link('edgeEdit',tr('添加有向关系','Add a directed link')))+link('timeline'))+lines+
      versions.map(v=>group(row(tr('更正前','Before edit'),new Date(v.changed).toLocaleString())+
        '<p data-keep-language>'+esc(v.previous.title)+' · '+esc(v.previous.content)+'</p>')).join('');
  }
  async function factAction(s,action,value){
    const {id,edge}=s.screen;
    if(action==='moreFacts'){s.screen.limit+=20;return refresh(s);}
    if(action==='structure')return sync(s,{action:'settings',value:{...s.settings,structure:s.settings.structure===false}});
    if(action==='edgeEdit')return open('edgeEditor',{id,edge:value});
    if(action==='edgeFrom'){
      const edge=s.facts?.edges.find(e=>e.id===value);
      if(edge)return open('edgeEditor',{id:edge.source,edge:value});
      return;
    }
    if(action==='saveFacts'){
      const text=key=>fieldValue(key).trim()||undefined;
      const aliases=fieldValue('aliases').split(/[,，]/).map(x=>x.trim()).filter(Boolean);
      if(aliases.length&&!text('entity')){view.querySelector('[data-fact=entity]').focus();return;}
      return sync(s,{action:'describe',bucket:id,details:{entity:text('entity'),aliases,eventOn:text('eventOn'),state:text('state')}},true);
    }
    if(action==='splitFact'||action==='removeEdge'){
      if(await phoneDialogs.confirm(tr('断开这条关系？更正或合并过的旧记录将可以再次召回。','Disconnect this link? A previously superseded record could be recalled again.')))
        return sync(s,action==='splitFact'?{action:'split',bucket:id}:{action:'disconnect',edge:value});
      return;
    }
    if(!view.querySelector('[data-fact=weight]').reportValidity())return;
    const fields={type:fieldValue('relation'),description:fieldValue('description'),weight:Number(fieldValue('weight'))};
    return sync(s,edge?{action:'changeEdge',edge,reverse:action==='reverseEdge',...fields}:
      {action:'connect',source:id,target:fieldValue('target'),...fields},true);
  }
  function phasePage(s){
    const p=s.screen,phase=s.stage;
    if(!phase)return status(tr('阶段摘要当前不可用。','Phase summaries are unavailable.'));
    const fields={Progress:tr('近期进展','Progress'),Mood:tr('情绪','Mood'),Relationship:tr('关系变化','Relationship'),Promises:tr('约定','Promises')};
    const d=p.draft??={enabled:false,care:true,columns:Object.keys(fields),...s.settings.stage};
    const labels={...phaseNames(),promised:tr('已约定','Promised'),resolved:tr('已解决','Resolved')};
    function section(data,review){
      if(!data)return '';
      return group(row(review?tr('等待审核','Review draft'):tr('当前阶段','Current phase'),new Date(data.at).toLocaleString())+
        data.sections.map(r=>'<strong data-keep-language>'+esc(Object.hasOwn(fields,r.column)?fields[r.column]:r.column)+'</strong><p data-keep-language>'+esc(r.text)+'</p>').join('')+
        data.events.map(e=>row('<span data-keep-language>'+esc(e.topic)+'</span>',labels[e.state]+(e.on?' · '+esc(e.on):''))+
          '<p data-keep-language>'+esc(e.text)+'</p>'+status(tr('个人意义','Personal significance')+' '+e.significance+'/10')).join('')+
        status(tr('已核对的消息','Verified messages')+' · '+data.sources)+
        (review?btn('phaseYes:'+data.id,tr('确认使用','Approve'),'primary')+btn('phaseNo:'+data.id,tr('忽略','Dismiss')):''));
    }
    return group(toggle('enabled',tr('独立生成阶段摘要','Separate phase summaries'),d.enabled)+
      status(tr('将获准的对话、上一份摘要和相关记忆发送给配置的文字服务，单独计费。需先开启自动整理。','Sends authorized messages, the prior summary and related records to the configured text service. Billed separately. Auto organize is required.'))+
      toggle('care',tr('适时关心重要事件','Occasional check-ins'),d.care,tr('只在回复中使用。需要时间授权，不单独发消息。','Only when replying with time access. No separate messages.'))+
      memoryField('columns',tr('摘要栏目，每行一项，最多 8 项','Columns, up to 8, one per line'),d.columns.map(v=>Object.hasOwn(fields,v)?fields[v]:v).join('\n'),'textarea','rows="4" maxlength="400"')+
      btn('phaseSave',tr('保存设置','Save settings'),'primary')+(p.error?status(p.error):''))+
      (s.settings.stage?.enabled?group(row(tr('更新条件','Update at'),tr('16 条用户消息或窗口 70%','16 user messages or 70% of context'))+
        status(tr('重要进展合并 5 分钟。低频对话有新增时，满 24 小时补充。没有新内容不调用。','Important changes are grouped for 5 minutes. Check sparse updates after 24 hours. No request without new material.'))+
        (phase.rebuild?status(tr('来源变化，旧摘要已停用。','Sources changed. The earlier summary is inactive.')):'')+
        (!phase.available?status(tr('请检查全局整理、角色整理、模型与写入授权。','Check global and character organization, model and write permissions.')):'')+
        (phase.retryStopped?status(tr('已连续失败 3 次，自动重试已暂停。手动重试先处理前半批消息，其余留给下一次总结。','Automatic retries paused after three failures. A manual retry processes the first half of the batch and leaves the rest for the next summary.')):'')+
        btn('phaseRun',phase.running?tr('正在总结','Summarizing'):phase.failed?tr('上次失败，重试','Retry failed summary'):tr('立即总结','Summarize now'),
          'primary',phase.pending||!phase.available||phase.running||s.busy?'disabled':'')+btn('phaseRefresh',tr('刷新','Refresh'))+
        (p.notice?status(p.notice):''))+section(phase.pending,true)+section(phase.active,false):'');
  }
  async function phaseAction(s,action,id){
    const p=s.screen;
    if(action==='phaseRefresh')return sync(s);
    if(action==='phaseSave'){
      const translated=new Map([[tr('近期进展','Progress'),'Progress'],[tr('情绪','Mood'),'Mood'],[tr('关系变化','Relationship'),'Relationship'],[tr('约定','Promises'),'Promises']]);
      const columns=fieldValue('columns').split('\n').map(x=>x.trim()).filter(Boolean).map(x=>translated.get(x)||x);
      p.draft.columns=columns;
      if(!columns.length||columns.length>8||columns.some(c=>c.length>48)||new Set(columns).size!==columns.length){
        p.error=tr('请填写 1 至 8 个不重复的栏目，每项最多 48 个字符。','Enter 1–8 distinct columns of up to 48 characters.');
        return refresh(s);
      }
      p.error='';p.notice='';
      return sync(s,{action:'settings',value:{...s.settings,stage:{...p.draft,columns}}});
    }
    if(action==='phaseRun'){
      const prior=s.stage.active?.id;
      if(await sync(s,{action:'summarize'})&&s.screen===p){
        p.notice=!s.stage.pending&&s.stage.active?.id===prior?tr('没有新的合格消息。','No eligible new messages.'):'';
        refresh(s);
      }
      return;
    }
    return sync(s,{action:'stageReview',stage:id,approve:action==='phaseYes'});
  }
  return {relationNames,originName,entryInfo,catalogPage,profilePage,capturePage,documentPage,
    transferPage,transferAction,historyPage,catalogAction,factPage,factAction,phasePage,
    phaseAction};
}
