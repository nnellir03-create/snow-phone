function memorySpaceLabel(choices,entry){
  return choices.some(c=>c.id!==entry.id&&c.name===entry.name)?entry.name+' · '+entry.id:entry.name;
}
function memoryBindingOptions(x,tr){
  return Object.fromEntries(x.bindings.map(({target,name,id})=>[target,target==='private'?tr('角色私有','Private'):
    (target==='follow'?tr('跟随当前空间','Follow active space'):tr('固定','Fixed'))+' · '+memorySpaceLabel(x.bindings,{name,id})]));
}
function createMemoryCatalog({modelClient,vectorBinding,glass,tr,view,esc,btn,group,link,title,status,row,name,role,categories,label,nativeStatus,
    loadNative,refresh,isCurrent,sync,phoneDialogs,open,toggle,account}){
  const relationNames=()=>({related:tr('相关','Related to'),samePerson:tr('同一人物','Same person'),before:tr('发生在此前','Happened before'),
    causes:tr('导致','Causes'),partOf:tr('属于','Part of'),updates:tr('后续进展','Follow-up to'),corrects:tr('更正旧记录','Corrects'),
    duplicate:tr('合并重复项','Merge duplicate')});
  const phaseNames=()=>({'':tr('未指定','Unspecified'),planned:tr('已计划','Planned'),waiting:tr('等结果','Waiting'),
    completed:tr('已完成','Completed'),cancelled:tr('已取消','Cancelled'),changed:tr('有变更','Changed'),unknown:tr('未知','Unknown')});
  const fieldValue=key=>view.querySelector('[data-fact="'+key+'"]')?.value??'';
  function memoryField(key,caption,value='',type='text',attrs=''){
    const props=' data-fact="'+key+'" '+attrs;
    return (glass?'<label class="field"><span>'+caption+'</span>':'<label class="line">'+caption)+(type==='textarea'?'<textarea'+props+' data-keep-language>'+esc(value)+'</textarea>':
      '<input type="'+type+'"'+props+' value="'+esc(String(value))+'">')+'</label>';
  }
  function memoryChoice(key,caption,value,options,disabled=false){
    return (glass?'<label class="field"><span>'+caption+'</span>':'<label class="mem-row">'+caption)+'<select data-fact="'+key+'" '+(disabled?'disabled':'')+'>'+Object.entries(options).map(([id,text])=>
      '<option value="'+esc(id)+'" '+(value===id?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select></label>';
  }
  function originName(origin){
    return ({history:tr('历史重整','History'),auto:tr('角色自动整理','Auto-organized'),written:tr('手写','Written'),document:tr('资料','Document'),chat:tr('聊天','Chat'),
      imported:tr('外部导入','Imported'),promoted:tr('转正旧消息','Promoted history'),
      /* standalone */legacy:tr('旧库','Legacy'),/* end standalone */other:tr('其他来源','Other source')})[origin]||'';
  }
  function entryInfo(item){
    return '<small data-keep-language class="mem-origin">'+[item.material?.extracted?tr('整理记忆','Extracted memory'):item.origin==='written'&&item.sourceIds?.length?
      tr('有聊天来源','Chat-sourced'):originName(item.origin),item.folder,...(item.tags||[]).map(t=>'#'+t)]
      .filter(Boolean).map(esc).join(' · ')+'</small>';
  }
  function vectorPanel(s,x,embedding){
    const own=!!embedding?.independent,source=own?x.independent:x.provider;
    const manual=tr('手动输入模型 ID','Enter model ID manually');
    return '<div data-panel="vector" data-reuse="'+esc(x.provider?.base||'')+'" data-own="'+esc(x.independent?.base||'')+'">'+
      glass.cap(tr('模型配置 · ','Model settings · ')+glass.space(s))+
      (embedding&&embedding.provider!==source?.provider?status(tr('原服务不可用，语义检索已暂停。','Original provider unavailable. Semantic search paused.')):'')+
      group(memoryChoice('embedSource',tr('服务来源','Provider'),own?'own':'reuse',{reuse:tr('沿用事实提取配置','Use fact extraction settings'),own:tr('独立配置','Separate configuration')})+
        memoryField('embedBase',tr('API 地址','API URL'),source?.base||'','url','autocomplete="off" spellcheck="false" maxlength="500" required placeholder="https://api.example.com/v1" '+(own?'':'readonly'))+
        '<label class="field"><span>API Key</span><input aria-describedby="snow-key-info" type="password" data-embedding-key autocomplete="off" data-1p-ignore data-lpignore="true" spellcheck="false" maxlength="4096" '+(own?'':'disabled')+
        ' placeholder="'+(own?tr('同一地址留空沿用','Leave blank to reuse at the same address'):tr('沿用已有密钥','Using existing key'))+'"></label>'+
        '<div class="sub" id="snow-key-info">'+tr('密钥不回显。更换地址须重新输入。','Keys stay hidden. Re-enter after changing the URL.')+'</div>'+
        '<div class="sub" data-embed-notice role="alert">'+(!source&&!own?tr('未配置兼容的事实提取服务，可选择独立配置。','No compatible provider. Choose separate configuration.'):'')+'</div>')+
      group('<div class="field"><div class="flow"><label for="snow-embedding-model">'+tr('向量模型','Embedding model')+'</label>'+
        btn('catListVector',tr('拉取模型','Load models'),'embed-refresh')+'</div><select id="snow-embedding-model" data-fact="embedChoice">'+
        (embedding?'<option>'+esc(embedding.model)+'</option>':'')+'<option value="">'+manual+'</option></select></div>'+
        '<div class="sub" role="status" data-embed-models></div><div data-model-custom '+(embedding?'hidden':'')+'>'+
        memoryField('embedModel',tr('模型 ID','Model ID'),'','text','maxlength="160" required')+'</div>'+
        memoryField('embedDimensions',tr('输出维度','Output dimensions'),embedding?.dimensions||'','number','required min="1" max="4096"')+
        glass.sub(tr('请填写服务商实际返回的向量维度。','Enter the vector size returned by the provider.'))+
        btn('catSaveVector',embedding?tr('更新空间授权','Update access'):tr('授权此空间使用','Enable for this space'),'primary'))+
      (embedding?btn('catDisableVector',tr('关闭向量服务','Disable embeddings')):'')+
      status(tr('独立配置只影响本空间。更换服务、模型或维度后请重建索引。','Separate settings apply only to this space. Rebuild after changing the provider, model or dimensions.'))+'</div>';
  }
  if(glass)view.addEventListener('input',({target})=>{
    const panel=target.closest('[data-panel=vector]');
    if(!panel)return;
    const field=id=>panel.querySelector('[data-fact="'+id+'"]');
    const base=field('embedBase'),key=panel.querySelector('[data-embedding-key]'),choice=field('embedChoice');
    if(target===field('embedSource')){
      const own=target.value==='own';
      base.readOnly=key.disabled=!own;
      key.placeholder=own?tr('同一地址留空沿用','Leave blank to reuse at the same address'):tr('沿用已有密钥','Using existing key');
      base.value=panel.dataset[target.value];
      key.value='';
    }
    if(target===base||target===key||target===field('embedSource')){
      panel.querySelector('[data-embed-notice]').textContent='';
      panel.querySelector('[data-embed-models]').textContent='';
      choice.replaceChildren(choice.lastElementChild);
      field('embedModel').value='';
      field('embedDimensions').value='';
    }
    if(target===choice)field('embedDimensions').value='';
    panel.querySelector('[data-model-custom]').hidden=!!choice.value;
  });
  async function vectorAction(s,p,listing){
    const panel=view.querySelector('[data-panel=vector]');
    if(!panel||panel.dataset.busy)return;
    const x=s.spaces,own=fieldValue('embedSource')==='own',source=own?x.independent:x.provider;
    const base=fieldValue('embedBase').trim(),keyField=panel.querySelector('[data-embedding-key]');
    const key=keyField.value.trim()||undefined,notice=panel.querySelector('[data-embed-notice]');
    const choice=panel.querySelector('[data-fact=embedChoice]'),model=(choice.value||fieldValue('embedModel')).trim();
    const dimensions=Number(fieldValue('embedDimensions')),revision=x.configRevision;
    const current=()=>panel.isConnected&&isCurrent(s)&&s.screen===p&&fieldValue('embedBase').trim()===base&&
      (fieldValue('embedSource')==='own')===own&&(keyField.value.trim()||undefined)===key;
    notice.textContent='';
    if(!base||!own&&!source){notice.textContent=tr('请选择可用配置或填写独立地址。','Select a provider or enter a separate URL.');return;}
    if(key&&(base.includes(key)||model.includes(key))){notice.textContent=tr('地址和模型不能包含密钥。','Remove the key from the URL and model.');return;}
    if(!listing&&(!model||!panel.querySelector('[data-fact=embedDimensions]').reportValidity())){
      if(!model)notice.textContent=tr('请选择或填写模型。','Choose or enter a model.');return;
    }
    panel.dataset.busy='1';
    const request=(path,body)=>modelClient().modelSettings(path,{method:'POST',body,signal:AbortSignal.timeout(20000)});
    try{
      const scope=own?{ref:await vectorBinding(),slot:x.embeddingSlot,revision:x.schedule.revision}:undefined;
      if(!current())return;
      if(listing){
        const info=panel.querySelector('[data-embed-models]');
        info.textContent=tr('正在拉取…','Loading…');
        const result=await request('/draft-models',{base,key,revision,id:source?.id,approveUpstream:true,embedding:scope});
        if(!current())return;
        if((choice.value||fieldValue('embedModel')).trim()!==model){info.textContent='';return;}
        const models=result.models.filter(id=>id.trim()===id&&id.length>0&&id.length<=160&&!/[\x00-\x1f]/.test(id));
        choice.replaceChildren(choice.lastElementChild);
        for(const id of models)choice.add(new Option(id,id),choice.lastElementChild);
        choice.value=models.includes(model)?model:'';
        panel.querySelector('[data-model-custom]').hidden=!!choice.value;
        if(!choice.value)panel.querySelector('[data-fact=embedModel]').value=model;
        info.textContent=models.length?tr('已拉取 ','Loaded ')+models.length+tr(' 个模型，请选择向量模型。',' models. Choose an embedding model.'):tr('未找到模型，可手动填写。','No models found. Enter an ID manually.');
        return;
      }
      if(!await phoneDialogs.confirm(tr('向量计算可能计费。允许此空间发送获准的查询和记忆至 ','Embedding may incur charges. Send authorized queries and memories to ')+base+'?')||!current())return;
      let provider=source?.provider;
      if(own){
        const saved=await request('/embedding/settings',{revision,base,key,scope,approveUpstream:true});
        if(!current())return;
        keyField.value='';
        provider=saved.provider;
      }
      return await sync(s,{action:'spacePolicy',space:x.space,revision:x.schedule.revision,embedding:{provider,model,dimensions,...own&&{independent:true}}});
    }catch(error){
      if(!current())return;
      panel.querySelector('[data-embed-models]').textContent='';
      notice.textContent=['config_changed','memory_stale'].includes(error.message)?tr('配置已变化，请重新打开此页。','Configuration changed. Reopen this page.'):
        error.message==='endpoint_forbidden'?tr('请使用允许访问的 HTTPS 服务地址。','Use an allowed HTTPS URL.'):
        error.message==='upstream_authentication_failed'?tr('服务认证失败，请检查密钥。','Authentication failed. Check the key.'):
        error.message==='upstream_rate_limited'?tr('请求过于频繁，请稍后重试。','Rate limited. Try again later.'):
        error.message==='new_key_required'?tr('此设备需要重新填写密钥。','Enter a key on this device.'):
        tr('请求失败，请检查地址、密钥或服务状态。仍可手动填写模型。','Check the URL, key or service. You can still enter a model manually.');
    }finally{delete panel.dataset.busy;}
  }
  function policyPanel(s,x){
    const policy=x.policy,schedule=x.schedule||policy;
    if(!schedule)return '';
    const plan=group(memoryField(policy?'interval':'privateInterval',tr('自动检查间隔（分钟）','Check interval (minutes)'),schedule.interval,'number','min="1" max="1440" required')+
      row(tr('本空间下次检查','Next check for this space'),x.due?esc(new Date(x.due).toLocaleString()):tr('等待首次调度','Not yet scheduled'))+
      '<p class="mem-hint">'+tr('空间内满 5 条后分角色整理。设备在线并提供密钥时才能调用模型，可能产生费用。','At five candidates, each chat is processed separately. An online device must supply the key. Charges may apply.')+'</p>'+
      btn('catInterval',tr('保存空间计划','Save schedule'))+btn('catCheck',tr('立即检查空间','Check space now')));
    if(glass&&s.screen.key==='schedule')return group(memoryField(policy?'interval':'privateInterval',tr('自动检查间隔（分钟）','Check interval (minutes)'),schedule.interval,'number','min="1" max="1440" required')+
      glass.sub(tr('空间满 5 条后按会话提取。每个会话最多取 20 条。','At five messages, process up to 20 per chat.'))+btn('catInterval',tr('保存空间计划','Save schedule'),'primary'))+
      group(row(tr('当前空间','Current space'),glass.space(s))+row(tr('候选消息','Candidates'),s.spaceQueued==null?'—':(s.spaceQueued===5?'5+':s.spaceQueued)+tr(' 条',' entries'))+
        row(tr('下次检查','Next check'),x.due?esc(new Date(x.due).toLocaleString()):tr('等待首次调度','Not yet scheduled'))+
        glass.sub(tr('账号页面需在线并可使用整理模型密钥。到期时不足 5 条会顺延。','Keep the account page online with an available organizer key. Fewer than five candidates carry over.')));
    if(s.screen.key==='schedule')return plan;
    if(s.screen.key!=='vector')return group(link('ranking')+(policy?link('captureRules'):''))+plan;
    const embedding=schedule.embedding??policy?.embedding,provider=x.provider;
    if(glass)return vectorPanel(s,x,embedding);
    if(!policy&&!provider&&!embedding)return (
      '<div data-panel="vector">'+status(tr('Embedding 未启用。请在全局模型配置中选择兼容的整理服务。','Embedding is off. Choose a compatible organizer in global model settings.'))+'</div>');
    return (
      '<div data-panel="vector">'+group(row(tr('向量服务','Embedding service'),provider?esc(provider.host):tr('未配置兼容服务','No compatible provider'))+
        (embedding&&embedding.provider!==provider?.provider?status(tr('原服务不可用，语义检索已暂停。','Original provider unavailable. Semantic search paused.')):'')+
        '<p class="mem-hint">'+tr('使用已批准的记忆整理服务。开启后，获准的查询和记忆内容会发送到该服务，可能产生费用。',
          'Uses the approved organizer provider. Authorized queries and memory text may incur charges.')+'</p>'+
        (provider?row('API',esc(provider.host))+row('Key',tr('沿用已授权配置，不显示密钥','Uses approved credentials. Key hidden.'))+memoryField('embedModel',tr('向量模型','Embedding model'),embedding?.model||'','text','maxlength="160" required')+
          memoryField('embedDimensions',tr('输出维度','Output dimensions'),embedding?.dimensions||'','number','min="1" max="4096" required')+
          btn('catEnableVector',tr('启用或更新向量服务','Enable or update embeddings')):'')+
        (embedding?btn('catDisableVector',tr('关闭向量服务','Disable embeddings')):''))+'</div>');
  }
  function spacePanel(s){
    const x=s.spaces;
    if(!x)return '';
    const choices=Object.fromEntries(x.choices.filter(c=>c.target!=='private').map(c=>[c.id,memorySpaceLabel(x.choices,c)]));
    const on=tr('开启','On'),off=tr('关闭','Off');
    const active=x.choices.find(c=>c.active)?.id;
    const nodes=Object.fromEntries(!s.effective.read||!s.settings.retrieve||s.settings.structure===false?[]:[...s.items.filter(i=>i.material?.space===x.space&&i.readable&&!i.archived&&!i.hidden),
      ...s.documents.filter(d=>d.space===x.space&&d.authorized)].map(i=>[i.id,i.title]));
    const ids=Object.keys(nodes);
    if(glass&&s.screen.key==='spacesView')return group(row(tr('当前角色','Current character'),esc(name(role())))+
      '<div class="flow"><strong>'+glass.space(s)+'</strong>'+(x.target==='private'?glass.ic('lock'):'')+'</div>'+
      glass.sub(tr('成员 · ','Members · ')+esc(x.members.map(m=>m.name||m.id).join(' · ')))+
      glass.sub(tr('本角色读取','Reading ')+(s.effective.read?on:off)+tr(' · 自动整理',' · Auto organize ')+(s.effective.auto?on:off)))+
      glass.cap(tr('角色绑定','Character binding'))+group(memoryChoice('binding',esc(name(role()))+tr('的记忆保存到哪里',' · Save memories to'),x.target,memoryBindingOptions(x,tr))+
        glass.sub(tr('私有只供当前角色使用。跟随会随账号切换，固定则始终使用选定空间。切换不会搬走已有记忆。','Private stays with this character. Follow tracks the account. Fixed stays in the chosen space. Existing memories stay put.'))+
        (active?btn('catSpaceBind',tr('保存绑定','Save binding'),'primary'):''))+
      (active?glass.cap(tr('账号当前空间','Active account space'))+group(memoryChoice('activeSpace',tr('跟随角色共用','Shared by followers'),active,choices)+btn('catSpaceSelect',tr('切换当前空间','Switch active space'))+
      glass.sub(tr('只有跟随角色会一起切换。私聊原文、消息收藏和摘要仍按角色隔离。','Only followers switch. Chats, saved messages and summaries remain private.'))):'')+
      glass.cap(tr('创建共享空间','Create shared space'))+group(memoryField('spaceName',tr('空间名称','Space name'),'','text','maxlength="80"')+btn('catSpaceCreate',tr('创建空间','Create space'),'primary'))+account.spaces(x);
    if(glass&&s.screen.key==='linksView'){
      const {source,target,edge,stamp}=s.screen,all=glass.nodes(s);
      if(stamp!==x.stamp||!all.has(source)||!all.has(target))return status(tr('关系已变化，请返回后重新选择。','This link changed. Select it again.'));
      const endpoint=(id,caption)=>'<b data-keep-language>'+esc(nodes[id])+'</b>'+glass.sub(caption+' · '+(all.get(id).material?originName(all.get(id).origin):tr('资料','Document')));
      return group(endpoint(source,tr('起点','Source'))+'<div class="cap">↓</div>'+endpoint(target,tr('终点','Destination')))+
        group(memoryField('edgeType',tr('关系类型','Relationship'),edge&&Object.hasOwn(relationNames(),edge.type)?relationNames()[edge.type]:edge?.type??tr('相关','Related'),'text','required maxlength="60"')+
          memoryField('edgeWeight',tr('权重（0 – 1）','Weight (0 – 1)'),edge?.weight??1,'number','required min="0" max="1" step="any"')+
          memoryField('edgeDescription',tr('关系说明','Description'),edge?.description||'','text','maxlength="500"'))+
        btn('catLink',tr('保存关联','Save link'),'primary')+(edge?'<div class="pair">'+
          (all.get(source).material&&all.get(target).material?btn('catReverse',tr('反向并保存','Reverse and save'),'soft'):'')+
          btn('catUnlink',tr('解除关联','Disconnect'),'warn')+'</div>':'');
    }
    return group(row(tr('记忆空间','Memory space'),esc(choices[x.space]??tr('角色私有','Private')))+
      row(tr('空间成员','Space members'),esc(x.members.map(m=>m.name||m.id).join(' · ')))+
      row(tr('本角色读取 / 自动整理','Read / auto-organize'),(s.effective.read?on:off)+' / '+(s.effective.auto?on:off))+
      '<p class="mem-hint">'+tr('绑定后，新对话提取的记忆、手写记忆、文档和用户档案由同一空间的角色共享。私聊原文保持独立。切换当前空间会影响所有跟随角色。',
        'Bound characters share memories extracted from new messages, notes, documents and the profile. Chats stay private. Changing the active space affects all followers.')+'</p>'+
      memoryField('spaceName',tr('新空间名称','New space name'),'','text','maxlength="80"')+
      btn('catSpaceCreate',tr('创建空间','Create space'))+
      (active?memoryChoice('activeSpace',tr('当前空间','Active space'),active,choices)+btn('catSpaceSelect',tr('切换当前空间','Switch active space')):'')+
      memoryChoice('binding',tr('角色绑定','Character binding'),x.target,memoryBindingOptions(x,tr))+
      (active?btn('catSpaceBind',tr('保存绑定','Save binding')):'')+account.spaces(x)+
      (ids.length>1?memoryChoice('fromNode',tr('关联起点','Link from'),ids[0],nodes)+
        memoryChoice('toNode',tr('关联终点','Link to'),ids[1],nodes)+
        memoryField('edgeType',tr('关系类型','Relationship'),'related','text','maxlength="60"')+
        memoryField('edgeWeight',tr('关联权重','Link weight'),1,'number','min="0" max="1" step="0.05"')+
        memoryField('edgeDescription',tr('关系说明','Description'),'','text','maxlength="500"')+
        btn('catLink',tr('保存有向关联','Save directed link')):'')+
      x.links.map(({source,target,type,weight,description},i)=>nodes[source]&&nodes[target]?row(esc(nodes[source]+' → '+nodes[target])+
        '<small>'+esc([relationNames()[type]||type,weight,description].filter(v=>v!==undefined&&v!=='').join(' · '))+'</small>',
        btn('catUnlink:'+i,tr('解除关联','Unlink'))):'').join(''))+policyPanel(s,x);
  }
  function catalogPage(s){
    const p=s.screen;
    if(p.key==='foldersView'){
      const paths=s.spaces?.folders||[];
      return group(memoryField('folderName',tr('新目录路径','New folder path'),'','text','maxlength="256"')+
        glass.sub(tr('用 / 创建多级目录。移除目录时保留内容。','Use / for nested folders. Removing a folder keeps its contents.'))+
        btn('catFolderCreate',tr('创建目录','Create folder'),'primary'))+
        glass.cap(tr('已有目录','Folders'),paths.length)+glass.box(paths.map((path,i)=>glass.next('catFolderEdit:'+i,esc(path),
          String([...s.items,...s.documents].filter(r=>!r.archived&&(r.folder===path||r.folder?.startsWith(path+'/'))).length))).join('')||status(tr('还没有目录','No folders yet')));
    }
    if(p.key==='schedule')return s.spaces?policyPanel(s,s.spaces):status(tr('当前空间不可用','Space unavailable'));
    if(p.key==='spacesView'||p.key==='linksView')return spacePanel(s);
    if(p.key==='vector')return s.spaces?policyPanel(s,s.spaces):status(tr('当前空间不可用','Space unavailable'));
    const editable=s.items.filter(i=>(!p.scope||p.scope.has(i.id))&&!i.pendingImport/* standalone */&&!i.localOnly&&i.origin!=='legacy'/* end standalone */);
    const pending=s.transfers?.filter(b=>b.state==='review').length;
    const archive=!!p.archive;
    const folders=[...new Set([...editable.map(i=>i.folder||''),...s.spaces?.folders??[]])].sort();
    const folder=memoryChoice('filterFolder',tr('所在目录','Folder'),p.folder??'*',
      Object.fromEntries([['*',tr('全部','All')],...folders.map(f=>[f,f||tr('未分类','Unfiled')])]));
    const list=editable.filter(i=>!!i.archived===archive&&((p.folder??'*')==='*'||(i.folder||'')===p.folder));
    const items=list.slice(0,p.limit).map(i=>'<div class="mem-catalog-entry"><input type="checkbox" data-select-entry="'+esc(i.id)+
      '" aria-label="'+tr('选择 ','Select ')+esc(i.title)+'" '+(p.selected?.has(i.id)?'checked':'')+'>'+
      btn('detail:'+esc(i.id),'<b data-keep-language>'+esc(i.title)+'</b>'+entryInfo(i),'mem-entry-link')+'</div>').join('');
    const unfiled=editable.filter(i=>i.material?.extracted&&!i.archived&&i.readable&&!i.folder).length;
    const classify=s.spaces&&unfiled&&s.effective.auto&&s.settings.write&&!s.settings.review&&s.settings.retrieve&&s.settings.structure!==false;
    return (p.key==='batchView'?'':spacePanel(s))+(classify?group(btn('catClassify',tr('自动整理未分类记忆','Categorize unfiled memories')+' · '+unfiled)+
      status(tr('仅整理没有目录的提取记忆，每批最多 10 条。','Only unfiled extracted memories, up to 10 per batch.'))):'')+
      (p.key==='batchView'?'':group((s.replyQueue&&s.effective.read&&s.settings.retrieve?link('timeline'):'')+link('noteForm')+link('profileView',title('profileView')+' · '+s.profile.length)+
      link('documents',title('documents')+' · '+s.documents.length)+link('rebuild')+(s.spaces?.policy?'':link('captureRules'))+
      (s.transfers?link('transfer',title('transfer')+(pending?' · '+pending+tr(' 批待复核',' pending'):'')):'')))+
      group('<div class="mem-buttons">'+btn('catSwitch',archive?tr('返回在用记忆','Show active'):tr('查看归档','Show archive'))+
        '<small data-count>'+tr('已选 ','Selected ')+(p.selected?.size||0)+'</small></div>'+folder+
        (s.spaces?.folders?'<details><summary>'+tr('管理目录','Manage folders')+'</summary>'+
          memoryField('folderName',tr('新目录路径','New folder path'),'','text','maxlength="256"')+
          btn('catFolderCreate',tr('创建目录','Create folder'))+
          (p.folder&&p.folder!=='*'?btn('catFolderRename',tr('重命名所选目录','Rename selected folder'))+
            btn('catFolderRemove',tr('移除所选目录','Remove selected folder')):'')+'</details>':'')+
        (items||status(tr('这里还没有记忆。','No entries here yet.')))+(list.length>p.limit?btn('more',tr('加载更多','Load more')):''))+
      group('<div class="mem-buttons">'+(s.replyQueue&&!archive?btn('catMerge',tr('合并','Merge')):'')+btn('catMove',tr('移动','Move'))+btn('catTags',tr('设置标签','Set tags'))+
        btn('catArchive',archive?tr('恢复已选','Restore selected'):tr('归档已选','Archive selected'))+'</div>'+
        '<p class="mem-hint">'+tr('最多选择 100 条。归档后暂停召回，保留原文。','Select up to 100. Archiving pauses recall and keeps the original.')+'</p>');
  }
  function profilePage(s){
    const disabled=!s.effective.read||!s.settings.retrieve;
    const header=group(row(tr('当前角色','Character'),'<span data-keep-language>'+esc(name(role()))+'</span>')+
      '<p class="mem-hint">'+tr('这里列出由你亲口说明的偏好和事实。锁定后，角色不能自动改写这条记忆。来源撤回后会停用。','Preferences and facts based on your messages. A lock blocks automatic edits. Withdrawing evidence disables the entry.')+'</p>');
    const x=s.spaces;
    const mode=!x?.automatic?tr('手动维护，开启下方开关并保存后才会自动更新。','Manual. Enable updates below and save to allow automatic updates.'):
      x.locked?tr('档案已锁定，整理不会修改它。','Locked. Automatic changes are paused.'):
      disabled||!s.effective.auto||s.settings.structure===false?tr('需开启角色读取、自动整理、扩展检索和结构化整理。','Enable reading, auto organization, extended search and structured extraction.'):
      !s.settings.organizerAgent?tr('仅按依据追加。开启「自动查证与维护」后，Agent 可对照原档案整理。','Append only. Enable Check and maintain memories for profile comparison.'):
      new TextEncoder().encode(x.markdown).length>s.settings.budget?tr('档案超过角色的读取预算，无法交给整理模型。','The profile exceeds the character’s reading budget.'):
      s.settings.review||!s.settings.write?tr('当前设置要求审核，档案更新会送审。','Your settings require review before profile updates.'):
      tr('Agent 会对照原档案自动整理并保存。','The agent uses the current profile and saves updates automatically.');
    const editor=x?group((glass?glass.sub(mode):'')+memoryField('markdown',glass?tr('空间档案','Space profile'):'user.md · '+esc(x.choices.find(c=>c.id===x.space)?.name??tr('角色私有','Private')),
      x.markdown,'textarea','maxlength="12000" rows="7"')+
      (glass?'':'<p class="mem-hint">'+tr('开启后可追加事实和偏好。打开自动查证与维护后，整理模型可按写入设置更新全文。共享空间内的角色可读取档案。锁定只阻止自动更新。',
      'Updates append supported facts and preferences. Agent maintenance can revise the full profile under your write policy. Characters bound to this space can read this profile. Locking stops automatic changes.')+'</p>')+
      (glass?['profileAuto','profileLock'].map((key,i)=>'<label class="row"><span class="grow">'+(i?tr('锁定档案','Lock profile'):tr('自动维护档案','Maintain profile automatically'))+
        glass.sub(i?tr('锁定后仍可手动修改。','Manual edits are still available.'):tr('按你的陈述追加事实和偏好。启用自动查证后，整理模型会读取档案，并按写入设置整理全文。','Append supported facts and preferences. Agent checks send this profile to the organizer model for full updates under your write policy.'))+'</span><input role="switch" type="checkbox" data-fact="'+key+'" '+((i?x.locked:x.automatic)?'checked':'')+'></label>').join(''):
        memoryChoice('profileAuto',tr('自动更新','Auto-update'),String(x.automatic),{false:tr('关闭','Off'),true:tr('开启','On')})+memoryChoice('profileLock',tr('锁定','Lock'),String(x.locked),{false:tr('未锁定','Unlocked'),true:tr('锁定','Locked')}))+
      btn('catProfile',tr('保存档案','Save profile'),'primary')):'';
    return (glass?glass.cap('user.md · '+glass.space(s))+editor+glass.sub(tr('同空间角色可按授权读取档案。原话仅限来源角色查看。','Authorized members may read the profile. Quotes remain private.'))+glass.cap(tr('本人陈述 · ','Your statements · ')+esc(name(role()))):editor+header)+(disabled?status(tr('请先开启读取和扩展检索。','Enable reading and extended search first.')):s.profile.length?
      s.profile.map(m=>{
        const i=s.byId.get(m.id);
        if(!i)return '';
        return group('<b data-keep-language>'+esc(i.title)+'</b><p data-keep-language>'+esc(i.text)+'</p>'+
          row(m.locked?tr('已锁定','Locked'):tr('可自动更新','Automatic edits allowed'),m.sources.length+tr(' 条依据',' sources'))+
          '<div class="mem-buttons">'+btn('detail:'+esc(i.id),tr('查看依据','Evidence'))+btn((i.material?'noteForm:':'editor:')+esc(i.id),tr('纠正','Correct'))+
          btn('catLock:'+esc(i.id),m.locked?tr('解除锁定','Unlock'):tr('锁定','Lock'))+'</div>');
      }).join(''):status(tr('没有可用的用户陈述。','No eligible user statements.')));
  }
  function labelFields(entry={}){
    return memoryField('folder',tr('目录，用 / 分层','Folder, separated by /'),entry.folder||'','text','maxlength="256"')+
      memoryField('tags',tr('标签，最多 32 个，每个 80 字符，含实体名和别名','Comma-separated tags, up to 32 including names and aliases, 80 characters each'),(entry.tags||[]).join(', '),'text','maxlength="2600"');
  }
  function capturePage(s){
    const p=s.screen;
    if(p.stale)return group(status(tr('原版本已失效，请返回并重新选择。','This version expired. Go back and select again.')));
    if(glass&&p.key==='captureRules')return group(memoryField('preferences',tr('优先记住或忽略什么 · ','What to keep or ignore · ')+glass.space(s),
      s.settings.selectionPreferences||'','textarea','maxlength="800"')+
      glass.sub(tr('只影响本空间今后的记忆提取，权限、保密和审核设置保持不变。','Applies to future extractions in this space. Permissions, privacy and review settings stay unchanged.')))+
      btn('catSaveRules',tr('保存','Save'),'primary');
    if(p.key==='captureRules')return group(memoryField('preferences',tr('优先记住或忽略什么','What to keep or ignore'),
      s.settings.selectionPreferences||'','textarea','maxlength="800"')+
      '<p class="mem-hint">'+tr('用于以后整理。只提供内容偏好，不能改变权限、保密和审核设置。','For future extractions. Preferences cannot change access, privacy or review settings.')+'</p>')+
      btn('catSaveRules',tr('保存','Save'),'primary');
    if(p.key==='labelForm')return group(row(tr('已选','Selected'),p.ids.length)+
      (p.editTags?memoryField('tags',tr('替换标签，用逗号分隔','Replace tags, separated by commas'),p.tags||''):
        memoryField('folder',tr('目标目录，留空移至未分类','Destination folder, blank to unfile'),p.folder||'','text','maxlength="256"')))+
      btn('catApplyLabel',tr('应用','Apply'),'primary');
    const doc=p.key==='docForm';
    const prior=doc?p.original:p.merging??s.items.find(i=>i.id===p.id);
    if(glass&&!doc&&!p.merging){
      const folder=prior?.folder??p.folder??'';
      if(p.id&&!prior)return status(tr('记忆已变化，请返回重新选择。','Memory changed. Go back and select again.'));
      return (prior?.material?.extracted?status(tr('保存后成为独立的手写记忆，解除旧来源绑定并移除提取标注与别名。','Saving converts this to a note without the original identity or aliases.')):'')+
        group(memoryField('title',tr('标题（主题）','Title (topic)'),prior?.title||'','text','required maxlength="200" placeholder="'+tr('记忆的名称','Name this memory')+'"')+
          memoryField('content',tr('正文','Text'),prior?.text||'','textarea','required maxlength="16000" placeholder="'+tr('写下想记住的事…','Write what you want to remember…')+'"'))+
        glass.cap(tr('目录与标签','Folder and tags'))+group(memoryField('folder',tr('目录','Folder'),folder,'text','maxlength="256" placeholder="'+tr('使用 / 分层，例如 旅行/冬日','Use / for subfolders')+'"')+
          memoryField('tags',tr('标签','Tags'),(prior?.tags||[]).join(', '),'text','maxlength="2600" placeholder="'+tr('用逗号分隔','Separate with commas')+'"')+
          glass.sub(tr('保存后，可按目录、标签和标题组合筛选。','Filter by folder, tags and title after saving.')))+
        group(memoryChoice('category',tr('内容性质','Content type'),String(prior?.category||2),Object.fromEntries(categories.slice(1).map((_,n)=>[n+1,n===3?tr('事实','Fact'):label(n+1)])))+
          glass.sub(tr('虚构和推测会保留在库中，不参与记忆召回。','Fiction and inference stay in the library and are excluded from recall.')))+
        '<div class="safe">'+glass.ic('lock')+tr('保存至','Save to ')+glass.space(s)+tr('。角色按各自的授权读取。','. Characters read according to their permissions.')+'</div>'+
        '<span role="alert" data-cat-alert></span>'+btn('catWrite',tr('保存记忆','Save memory'),'primary');
    }
    const fields=memoryField('title',tr('标题','Title'),prior?.title||'','text','maxlength="200" required')+
      memoryField('content',tr('正文','Text'),prior?.content??prior?.text??'','textarea',doc?'required':'maxlength="16000" required')+
      (doc?'':memoryChoice('category',tr('分类','Category'),String(prior?.category||1),Object.fromEntries(categories.slice(1).map((_,n)=>[n+1,label(n+1)]))))+
      labelFields(prior);
    return (p.merging?group(row(tr('当前角色','Character'),esc(name(role())))+row(tr('写入空间','Destination space'),glass.space(s))+
      row(tr('受影响的关系','Affected links'),(s.spaces.links||[]).filter(e=>p.merging.entries.some(i=>i.id===e.source||i.id===e.target)).length)+
      status(tr('原条目将归档，关系与依据留在原条目上。合并后如有改动将不能撤销。','Original entries will be archived with their links and evidence. Later changes prevent undo.')))+glass.cap(tr('合并来源','Originals'),p.merging.entries.length+tr(' 条',' entries'))+group(
      p.merging.entries.map(i=>'<details><summary>'+esc(i.title)+' · v'+i.material.version+'</summary><p class="prose" data-keep-language>'+esc(i.text)+'</p></details>').join(''))+glass.cap(tr('新记忆','New memory')):'')+group((doc?'<label class="line">'+tr('UTF-8 纯文本，或直接粘贴','UTF-8 text or paste below')+
      '<span class="soft file-picker">'+tr('选择文件','Choose file')+'</span><input hidden type="file" data-doc-file accept=".txt,.md,text/plain,text/markdown"></label>':'')+fields+
      '<p class="mem-hint">'+(doc?tr('每份最多 96 KiB（含转义）。保存后，当前空间中已获读取和检索授权的角色可按段查阅。','Up to 96 KiB including escapes. Characters with read and search permission in this space can retrieve passages.'):
        tr('手写内容在回复时标为参考资料。','Written content is labeled as reference material.'))+'</p>')+
      '<span role="alert" data-cat-alert></span>'+btn(doc?'catAttach':'catWrite',doc?tr('保存并授权','Save and authorize'):tr('保存','Save'),'primary');
  }
  function documentPage(s){
    const p=s.screen;
    if(glass&&p.key==='documents')return btn('docForm',glass.ic('plus')+tr('添加资料','Add document'),'primary')+
      (s.documents.map(d=>group(glass.next('catRead:'+esc(d.id),esc(d.title),'v'+d.version,d.authorized?d.parts+tr(' 段 · 已授权',' passages · Authorized'):tr('已撤销授权','Revoked'))+
      '<div class="pair">'+btn('catGrant:'+esc(d.id),d.authorized?tr('撤销授权','Revoke'):tr('重新授权','Authorize'))+
        btn('catRemove:'+esc(d.id),tr('删除','Delete'),'warn')+'</div>')).join('')||
      group('<div class="empty">'+glass.ic('file')+'<h3>'+tr('还没有资料。','No documents yet.')+'</h3>'+glass.sub(tr('可以粘贴文字，或导入 UTF-8 文本。','Paste text or import a UTF-8 file.'))+'</div>'));
    if(p.key==='documents')return btn('docForm',tr('添加资料','Add document'),'primary')+
      (s.documents.map(d=>group(btn('catRead:'+esc(d.id),'<b data-keep-language>'+esc(d.title)+'</b><small>v'+d.version+' · '+
        (d.authorized?d.parts+tr(' 段',' passages'):tr('授权已撤销','Access revoked'))+'</small>','mem-entry-link')+
        entryInfo({...d,origin:'document'})+'<div class="mem-buttons">'+btn('catGrant:'+esc(d.id),d.authorized?tr('撤销授权','Revoke'):tr('重新授权','Authorize'))+
        btn('catRemove:'+esc(d.id),tr('删除','Delete'),'soft mem-danger')+'</div>')).join('')||status(tr('还没有资料。','No documents yet.')));
    const d=p.data;
    if(!d)return nativeStatus(p);
    const hit=d.ranges.find(x=>x.start===p.range?.start&&x.end===p.range.end&&p.range.version===d.version);
    const text=hit?esc(d.content.slice(0,hit.start))+'<mark data-hit>'+esc(d.content.slice(hit.start,hit.end))+'</mark>'+esc(d.content.slice(hit.end)):esc(d.content);
    const find=memoryField('findText',tr('文内查找','Find in document'),'')+btn('catFind',tr('下一处','Find next'));
    return (glass?'<div class="doc-search">'+find+'</div>':'')+group('<b data-keep-language>'+esc(d.title)+'</b>'+row('v'+d.version,hit?tr('第 ','Paragraph ')+hit.paragraph+tr(' 段',''):d.parts+tr(' 段',' passages'))+
      (glass?'':find)+
      (hit?btn('catLocate',tr('定位命中段落','Jump to passage')):'')+
      '<div class="mem-document prose" data-keep-language>'+text+'</div>'+
      (p.referenceOnly?'':btn('catReplace',tr('更新版本','New version')))+
      (!p.referenceOnly&&d.space&&d.authorized?d.ranges.map((r,i)=>'<details><summary>'+tr('编辑分块 ','Edit chunk ')+(i+1)+'</summary>'+
        '<textarea data-fact="chunk'+i+'" data-keep-language>'+esc(d.content.slice(r.start,r.end))+'</textarea>'+
        btn('catChunk:'+i,tr('保存此分块','Save chunk'))+'</details>').join(''):''));
  }
  function transferPage(s){
    const p=s.screen,data=p.data;
    const names={review:tr('待复核','Review'),active:tr('已授权','Approved'),undone:tr('已撤销','Undone'),
      update:tr('更新','Update'),create_new:tr('另建','Create new'),duplicate:tr('重复','Duplicate'),conflict:tr('冲突','Conflict')};
    const preview=data&&p.file?'<div data-transfer-preview>'+group(row(tr('文件','File'),'<span data-keep-language>'+esc(p.fileName)+'</span>')+
      row(tr('待导入','To import'),data.accepted)+row(names.duplicate,data.duplicate)+
      row(names.conflict,data.conflict)+row(tr('有效关系','Valid links'),data.links)+
      (s.replyQueue?row(tr('更新条目','Updates'),data.updated)+row(tr('重映射数量','Remapped'),data.remapped):'')+
      row(tr('端点缺失或不可用','Missing or blocked ends'),data.missing)+row(tr('重复或冲突关系','Duplicate or conflicting links'),data.duplicateLinks+data.linkConflict)+
      '<details><summary>'+tr('查看条目和来源','Inspect items and sources')+'</summary>'+
      p.file.memories.map((m,i)=>row('<span data-keep-language>'+esc(m.title)+' · '+esc(m.source)+'</span>',names[data.choices[i]])).join('')+'</details>'+
      (data.accepted||data.updated||data.links?btn('fileImport',tr('导入到待复核区','Import for review'),'primary'):'') )+'</div>':'';
    const lookup=new Map(s.items.map(i=>[i.id,i]));
    const batches=s.transfers.map(b=>{
      const records=b.ids.map(id=>lookup.get(id)).filter(Boolean);
      const updates=b.stale?[]:b.updates??[];
      const changes=updates.map(({id,entry})=>{
        const prior=lookup.get(id);
        return '<article data-transfer-update>'+row(tr('更新前','Before'),prior?'<span data-keep-language>'+esc(prior.title)+' · '+esc(prior.text)+'</span>':'—')+
          row(tr('复核后','After'),'<span data-keep-language>'+esc(entry.title)+' · '+esc(entry.content)+'</span>')+
          '<small data-keep-language>'+esc([entry.folderPath,...entry.tagNames].filter(Boolean).join(' · '))+'</small></article>';
      }).join('');
      const edges=b.relations.flatMap(e=>{
        const from=lookup.get(e.source),to=lookup.get(e.target);
        if(!from||!to)return [];
        return ['<p data-keep-language>'+esc(from.title)+' → '+esc(to.title)+' · '+esc(e.type)+' · '+e.weight+
          '<small>'+esc(e.description)+'</small></p>'];
      });
      return group(row(esc(new Date(b.created).toLocaleString()),names[b.state])+row(tr('批次','Batch'),esc(b.id))+
        (b.state==='undone'?'':'<details><summary>'+tr('外部资料 ','External entries ')+(records.length+updates.length)+tr(' · 关系 ',' · Links ')+edges.length+'</summary>'+
          records.map(i=>'<p data-keep-language><b>'+esc(i.title)+'</b><br>'+esc(i.text)+'</p>').join('')+changes+edges.join('')+'</details>'+
          (b.stale?'<p class="mem-hint">'+tr('本批与本地资料有冲突。请撤销导入，再重新预览文件。','This batch conflicts with local material. Undo the import and preview the file again.')+'</p>':'')+
          '<div class="mem-buttons">'+(b.state==='review'&&!b.stale?btn('fileApprove:'+b.id,tr('复核并授权','Approve access')):'')+
          btn('fileUndo:'+b.id,tr('撤销导入','Undo import'),'soft mem-danger')+'</div>'));
    }).join('');
    const strategies={skip:tr('跳过','Skip'),update:tr('更新','Update'),create_new:tr('另建','Create new')};
    return (glass?glass.cap(tr('导入记忆','Import memories'),glass.space(s)):'')+
      group((glass?'<div class="flow"><b>Operit 1.0 · JSON</b><span class="badge">4 MiB</span></div>'+glass.sub(tr('请核对文件来源。预览不会写入记忆。','Check the source. Preview does not save memories.')):'')+
        '<label class="line"><span class="soft file-picker">'+tr('选择本地 JSON 文件','Choose local JSON file')+'</span><input hidden type="file" data-memory-import accept=".json,application/json"'+(p.loading||s.busy?' disabled':'')+'></label>'+
        '<small data-file-name>'+esc(p.fileName||(glass?'':'Operit 1.0 · JSON · 4 MiB'))+'</small>'+
        (glass?glass.cap(tr('冲突处理','Conflict handling')):'')+(s.replyQueue?'<div class="chips">'+Object.entries(strategies).map(([k,n])=>btn('fileStrategy:'+k,n,'','aria-pressed="'+((p.strategy||'skip')===k)+'"')).join('')+'</div>'+
          status(tr('更改策略将重新预览。更新在复核通过后生效。','Changing strategy refreshes the preview. Updates take effect after review.')):'')+
        btn('filePreview',tr('预览文件','Preview file'),'primary',p.loading?'disabled':''))+
      (glass?glass.cap(tr('导出记忆','Export memories')):'')+group(row(tr('导出当前空间','Export current space'),glass?glass.space(s):esc(name(role())))+
        status(tr('导出可读记忆和有效关系，不包含资料原文。JSON 包含明文，请妥善保管。','Exports readable memories and links without documents. Keep the plain-text JSON private.'))+
        btn('fileExport',tr('导出 Operit JSON','Export Operit JSON')))+
      nativeStatus(p)+(p.notice?status(p.notice):'')+preview+batches;
  }
  async function transferAction(s,action,batch){
    const p=s.screen;
    if(p.loading||s.busy)return;
    p.notice='';
    if(action==='fileStrategy'){
      p.strategy=batch;p.data=null;
      if(p.file)return loadNative(s,p,{action:'previewImport',file:p.file,strategy:batch});
      for(const b of view.querySelectorAll('[data-mem^="fileStrategy:"]'))b.setAttribute('aria-pressed',String(b.dataset.mem==='fileStrategy:'+batch));
      return;
    }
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
        return loadNative(s,p,{action:'previewImport',file:p.file,...s.replyQueue&&{strategy:p.strategy??'skip'}});
      }catch{
        if(current()){p.data=null;p.failure=tr('无法读取 UTF-8 JSON。','Could not read UTF-8 JSON.');refresh(s);}
        return;
      }
    }
    if(action==='fileImport'&&p.data&&p.file){
      const {file,data}=p;
      p.data=null;p.file=null;p.fileName='';
      return sync(s,{action:'importMemories',file,...s.replyQueue&&{strategy:p.strategy??'skip'},preview:data.preview,confirm:true});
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
      const completed=b.steps.filter(j=>j.state==='done').length;
      return group(row(esc(b.range.from)+' – '+esc(b.range.through),b.undone?tr('已撤销','Undone'):
        completed+' / '+b.steps.length)+
        (b.undone?'':'<div class="mem-buttons">'+(b.next&&!b.group?btn('catNext:'+b.id,tr('继续下一批','Continue')):'')+
          (review?btn('organizer',tr('待审 ','Review ')+review):'')+
          btn('catUndo:'+b.id,tr('撤销此任务','Undo task'),'soft mem-danger')+'</div>'));
    });
    return (glass?glass.cap(tr('全局进度','Overall progress'),btn('acctProgress',tr('刷新','Refresh'),'plain'))+account.progress(s)+(!p.groups?.length&&!p.working&&!p.error?status(tr('暂无任务','No tasks')):'')+glass.cap(tr('新建重整任务','New rebuild')):'')+group(memoryField('from',tr('开始日期','From'),p.range?.from||local(new Date(Date.now()-6*86400000)),'date','required')+
      memoryField('through',tr('结束日期（含当天）','Through (inclusive)'),p.range?.through||local(new Date()),'date','required')+
      (s.replyQueue?account.roles(s)+status(tr('仅限同一空间已授权的会话。按设备时区预览，不调用模型。','Authorized sessions in this space only. Preview uses device time without calling a model.')):
'<p class="mem-hint">'+tr('按当前设备时区。预览不会调用模型。只处理本角色未整理的原生私聊。','Uses device time. Preview is local. Only unprocessed native messages for this character are eligible.')+'</p>')+
      (s.replyQueue&&(!s.effective.auto||!s.settings.write||s.toolAllowed===false)?
        status(tr('请先允许该角色使用记忆、开启自动整理和写入，再预览历史范围。','Enable memory permission, auto organization and writing before previewing history.')):
        btn('catPreview',tr('预览范围','Preview'),'soft',p.loading||p.working?'disabled':'')))+nativeStatus(p)+
      (preview?'<div data-history-preview>'+group(row(tr('可处理 / 范围内','Eligible / total'),preview.eligible+' / '+preview.total)+
        (preview.sessions??[]).map(m=>row(esc(account.member(s,m.role)),m.eligible+tr(' 条 · ',' entries · ')+m.steps+tr(' 批',' steps'))+
          Object.entries(m.excluded).map(([key,n])=>row(reasons[key]||'—',n)).join('')).join('')+
        Object.entries(preview.excluded??{}).map(([key,n])=>row(reasons[key]||'—',n)).join('')+
        row(tr('预计模型调用','Estimated calls'),preview.calls)+row(tr('输入估算（字节）','Estimated input bytes'),preview.estimatedInput)+
        row(tr('输出上限（Token）','Max output tokens'),preview.maxOutput)+
        (preview.eligible?'<p class="mem-hint">'+tr('每次处理一批，可能计费。其余消息保留到继续或撤销。结果需要审核。','One batch per step. Calls may cost money. Remaining messages are reserved until resumed or undone. Results require review.')+'</p>'+
          btn('catStart',tr('确认并处理第一批','Confirm and process first batch'),'primary',preview.modelReady===false||p.working?'disabled':'')+
          (preview.modelReady===false?status(tr('文字模型未配置或未获授权，暂不可启动。','Configure and authorize a text model to start.')):''):status(tr('此范围内没有可处理的消息。','No eligible messages in this range.'))))+'</div>':'')+(s.replyQueue&&!glass?account.progress(s):'')+entries.join('');
  }
  async function catalogAction(s,action,id){
    const p=s.screen,field=fieldValue;
    if(p.stale)return;
    const entry=s.items.find(m=>m.id===id);
    const d=s.documents?.find(m=>m.id===id);
    const tags=()=>field('tags').split(/[,，]/).map(t=>t.trim()).filter(Boolean);
    if(p.referenceOnly&&['catReplace','catChunk','catAttach','catGrant','catRemove'].includes(action))return;
    if(action==='catChunk'){
      const doc=p.data,index=Number(id),content=field('chunk'+id);
      if(!content.trim()||!doc.ranges[index])return;
      return sync(s,{action:'editChunk',id:doc.id,version:doc.version,index,content},true);
    }
    if(action==='catFolderEdit'){
      p.folder=s.spaces.folders[Number(id)];
      return glass.sheet(s,tr('管理目录','Manage folder'),memoryField('destination',tr('目录路径','Folder path'),p.folder,'text','maxlength="256"')+
        '<div class="pair">'+btn('catFolderRemove',tr('移除目录','Remove folder'))+btn('catFolderRename',tr('重命名','Rename'),'primary')+'</div>');
    }
    if(['catFolderCreate','catFolderRename','catFolderRemove'].includes(action)){
      const name=field(p.key==='foldersView'&&action==='catFolderRename'?'destination':'folderName').trim(),remove=action==='catFolderRemove';
      if(!remove&&!name)return;
      if(remove&&!await phoneDialogs.confirm(tr('移除目录并保留所有内容？子目录将移到根目录。','Remove this folder and keep all contents? Subfolders will move to the root.')))return;
      const path=action==='catFolderCreate'?name:p.folder;
      const destination=action==='catFolderRename'?name:undefined;
      if(destination&&!await phoneDialogs.confirm(tr('将目录及子目录移至 '+destination+'，同名目录会合并。继续？','Move this folder and its subfolders to '+destination+'? Matching paths will merge.')))return;
      p.folder='*';
      return sync(s,{action:'spaceFolder',space:s.spaces.space,path,destination,remove});
    }
    if(action==='catListVector'||action==='catSaveVector')return vectorAction(s,p,action==='catListVector');
    if(action==='catCheck')return sync(s,{action:'spaceCheck',space:s.spaces.space});
    if(['catInterval','catEnableVector','catDisableVector'].includes(action)){
      const x=s.spaces,op={action:x.policy||action!=='catInterval'?'spacePolicy':'privateInterval',space:x.space,revision:(x.schedule||x.policy).revision};
      const interval=x.policy?'interval':'privateInterval';
      const inputs=action==='catInterval'?[interval]:action==='catEnableVector'?['embedModel','embedDimensions']:[];
      for(const key of inputs)if(!view.querySelector('[data-fact="'+key+'"]').reportValidity())return;
      if(action==='catInterval')return sync(s,{...op,interval:Number(field(interval))});
      if(action==='catDisableVector')return sync(s,{...op,embedding:null});
      const model=field('embedModel').trim();
      if(!model||!await phoneDialogs.confirm(tr('向量计算可能计费。允许同空间角色将获准的查询和记忆发送到 ','Embedding may incur charges. Send authorized queries and memories in this space to ')+x.provider.host+'?'))return;
      if(!isCurrent(s)||s.screen!==p)return;
      return sync(s,{...op,embedding:{model,dimensions:Number(field('embedDimensions')),provider:x.provider.provider}});
    }
    if(action==='catClassify'){
      const space=s.spaces.space;
      if(await phoneDialogs.confirm(tr('将本批标题、内容摘录和可用目录发送给整理模型，可能产生费用。继续吗？',
        'Send titles, excerpts and available folders to the organizer? This may incur charges.'))&&isCurrent(s)&&s.screen===p)
        return sync(s,{action:'spaceClassify',space});
      return;
    }
    if(action==='catSpaceCreate'){
      const name=field('spaceName').trim();
      if(name)return sync(s,{action:'spaceCreate',name});
      return;
    }
    if(action==='catSpaceBind'||action==='catSpaceSelect'){
      const unsaved=[...view.querySelectorAll('[data-fact]')].some(el=>
        !['activeSpace','binding','filterFolder'].includes(el.dataset.fact)&&
        (el.tagName==='SELECT'?[...el.options].some(o=>o.defaultSelected!==o.selected):el.defaultValue!==el.value));
      const expectedActive=s.spaces.choices.find(c=>c.active)?.id;
      const op=action==='catSpaceBind'?{action:'spaceBind',target:field('binding'),expected:s.spaces.target,expectedActive}:
        {action:'spaceSelect',id:field('activeSpace'),expectedActive};
      if(!await phoneDialogs.confirm((unsaved?tr('本页未保存的修改将丢失。','Unsaved edits on this page will be discarded. '):'')+tr('确认更改记忆空间？新对话提取的记忆会与同一空间的角色共享。','Change space? Memories extracted from new conversations will be shared with bound characters.')))return;
      if(s.screen!==p||isCurrent&&!isCurrent(s))return;
      p.selected=new Set();p.folder='*';
      return sync(s,op);
    }
    if(action==='catProfile')return sync(s,{action:'spaceProfile',space:s.spaces.space,revision:s.spaces.revision,
      markdown:field('markdown'),automatic:glass?view.querySelector('[data-fact=profileAuto]').checked:field('profileAuto')==='true',locked:glass?view.querySelector('[data-fact=profileLock]').checked:field('profileLock')==='true'});
    if(glass&&p.key==='linksView'&&['catLink','catUnlink','catReverse'].includes(action)){
      const remove=action==='catUnlink',reverse=action==='catReverse';
      if(remove&&(!await phoneDialogs.confirm(tr('解除这条有向关系？','Disconnect this link?'))||s.screen!==p))return;
      if(!remove&&(!field('edgeType').trim()||!view.querySelector('[data-fact=edgeWeight]').reportValidity()))return;
      return sync(s,{action:'spaceLink',expected:p.stamp,space:s.spaces.space,source:p.source,target:p.target,remove,reverse,
        ...!remove&&{type:p.edge&&Object.hasOwn(relationNames(),p.edge.type)&&field('edgeType').trim()===relationNames()[p.edge.type]?p.edge.type:field('edgeType').trim(),weight:Number(field('edgeWeight')),description:field('edgeDescription')}},true);
    }
    if(action==='catLink'||action==='catUnlink'){
      const remove=action==='catUnlink';
      const {source,target}=remove?s.spaces.links[Number(id)]:{source:field('fromNode'),target:field('toNode')};
      if(source!==target)return sync(s,{action:'spaceLink',expected:s.spaces.stamp,space:s.spaces.space,source,target,remove,
        ...!remove&&{type:field('edgeType').trim()||'related',weight:Number(field('edgeWeight')),description:field('edgeDescription')}});
      return;
    }
    if(action==='catLock')return sync(s,{action:'lockProfile',bucket:id,locked:!entry.locked});
    if(action==='catSwitch'){p.archive=!p.archive;p.selected=new Set();p.limit=20;return refresh(s);}
    if(action==='catUndo'&&entry?.canUndoMerge){
      if(await phoneDialogs.confirm(tr('归档合并结果并恢复全部原条目？','Archive the result and restore all originals?'))&&s.screen===p)
        return sync(s,{action:'undoMerge',id,space:entry.material.space,stamp:entry.editStamp},true);
      return;
    }
    if(action==='catMerge'){
      const entries=[...(p.selected||[])].map(key=>s.byId.get(key));
      const space=s.spaces?.space;
      if(!space||entries.length<2||entries.length>100||entries.some(i=>!i?.canMerge||i.material.space!==space||
        i.editStamp!==p.selectionVersions?.get(i.id)?.stamp))
        return phoneDialogs.alert(tr('请选择同一空间内 2 至 100 条未锁定、无来源绑定的有效手写记忆。','Select 2–100 current, unlocked, unbound notes in one space.'));
      const first=entries[0];
      return open('noteForm',{merging:{entries,space,title:first.title,category:first.category,folder:first.folder,
        tags:[...new Set(entries.flatMap(i=>i.tags||[]))],text:entries.map(i=>i.text).join('\n\n')}});
    }
    if(['catMove','catTags','catArchive'].includes(action)){
      const ids=[...(p.selected||[])];
      if(!ids.length||ids.length>100){s.result=tr('请选择 1 至 100 条记忆。','Select 1 to 100 entries.');return refresh(s);}
      if(action!=='catArchive'){
        const first=s.items.find(i=>i.id===ids[0]);
        if(glass){
          const editTags=action==='catTags';
          p.batchEdit={ids,space:s.spaces.space,stamps:ids.map(key=>p.selectionVersions.get(key).stamp),editTags};
          return glass.sheet(s,editTags?tr('替换标签','Replace tags'):tr('移动到目录','Move to folder'),
            (editTags?memoryField('tags',tr('标签','Tags'),first?.tags?.join(', '),'text','maxlength="2600" placeholder="'+tr('用逗号分隔','Separate with commas')+'"'):
              memoryField('folder',tr('目标目录','Destination folder'),first?.folder,'text','maxlength="256" placeholder="'+tr('留空移至未分类','Leave empty to unfile')+'"'))+
            btn('catApplyLabel',tr('应用到 ','Apply to ')+ids.length+tr(' 条',' entries'),'primary'));
        }
        return open('labelForm',{ids,...s.replyQueue&&{space:s.spaces.space,stamps:ids.map(key=>p.selectionVersions.get(key).stamp)},editTags:action==='catTags',folder:first?.folder,tags:first?.tags?.join(', ')});
      }
      const space=s.spaces?.space;
      const versions=ids.map(id=>p.selectionVersions?.get(id)?.version);
      if(s.replyQueue&&(!space||ids.some((id,i)=>p.selectionVersions?.get(id)?.space!==space||
        !Number.isSafeInteger(versions[i])||s.byId.get(id)?.material?.version!==versions[i]))){
        p.selected.clear();
        s.result=tr('空间或内容已变化，请重新选择。','Space or content changed. Select again.');
        return refresh(s);
      }
      if(!p.archive&&!await phoneDialogs.confirm(tr('归档已选记忆？原文会保留。','Archive selected entries and keep originals?')))return;
      if(s.screen!==p)return;
      if(await sync(s,{action:'archiveBatch',ids,archived:!p.archive,...s.replyQueue&&{space,versions}})){p.selected.clear();p.selectionVersions?.clear();if(p.key==='library')p.multi=false;refresh(s);}
      return;
    }
    if(glass&&action==='catApplyLabel'){
      if(!p.batchEdit||!view.querySelector('.sp-layer:not([hidden]) [data-mem=catApplyLabel]'))return;
      const {ids,space,stamps,editTags}=p.batchEdit;
      if(editTags&&(tags().length>32||tags().some(t=>t.length>80)))
        return phoneDialogs.alert(tr('最多 32 个标签，每个最多 80 个字符。','Use up to 32 tags of at most 80 characters each.'));
      const change=editTags?{tags:tags()}:{folder:field('folder')};
      delete p.batchEdit;
      glass.close();
      if(await sync(s,{action:'label',ids,space,stamps,...change})&&s.screen===p){
        p.selected.clear();p.selectionVersions.clear();p.multi=false;refresh(s);
      }
      return;
    }
    if((action==='catApplyLabel'&&p.editTags||action==='catWrite'||action==='catAttach')&&
       (tags().length>32||tags().some(t=>t.length>80)))
      return phoneDialogs.alert(tr('最多 32 个标签，每个最多 80 个字符。','Use up to 32 tags of at most 80 characters each.'));
    if(action==='catApplyLabel')return sync(s,{action:'label',ids:p.ids,...s.replyQueue&&{space:p.space,stamps:p.stamps},...(p.editTags?{tags:tags()}:{folder:field('folder')})},true);
    if(action==='catSaveRules')return sync(s,s.libraryPolicy?
      {action:'spacePolicy',...s.libraryPolicy,rules:field('preferences')}:
      {action:'settings',value:{...s.settings,selectionPreferences:field('preferences')}},true);
    if(action==='catWrite'||action==='catAttach'){
      const doc=action==='catAttach';
      const prior=doc?p.original:s.items.find(m=>m.id===p.id)?.material;
      const title=field('title'),input=field('content');
      const raw=doc?(p.fileContent??prior?.content):undefined;
      const content=raw?.replace(/\r\n?/g,'\n')===input?raw:input;
      const warn=text=>{view.querySelector('[data-cat-alert]').textContent=text;};
      if(!title.trim()||!content.trim())return warn(tr('请填写标题和原文。','Enter a title and text.'));
      if(doc&&new TextEncoder().encode(JSON.stringify(content)).length>96*1024)return warn(tr('请拆为较小的文档。','Split the document into smaller files.'));
      const packet={title,content,...(prior?.space||s.currentSpace||s.spaces?.space)&&{space:prior?.space??s.currentSpace??s.spaces.space},tags:tags(),folder:field('folder'),...(prior?{id:prior.id,version:prior.version}:{request:p.request??=crypto.randomUUID()})};
      const operation=doc?{...packet,action:prior?'replaceDocument':'attachDocument',authorized:true}:
        {...packet,action:prior?'reviseNote':'writeNote',category:Number(field('category'))};
      if(s.replyQueue&&prior&&!doc)operation.expected=s.byId.get(p.id)?.editStamp;
      if(p.merging)Object.assign(operation,{action:'mergeNotes',space:p.merging.space,
        sources:p.merging.entries.map(i=>({id:i.id,stamp:i.editStamp}))});
      const done=await sync(s,operation,true);
      if(done&&doc&&prior&&s.screen.key==='docReader'){
        const version=s.documents.find(m=>m.id===prior.id)?.version;
        if(version)await loadNative(s,s.screen,{action:'readDocument',id:prior.id,version,...s.replyQueue&&{manage:true}});
      }
      return;
    }
    if(action==='catFind'){
      const el=view.querySelector('.mem-document'),q=field('findText');
      if(!el||!q)return;
      const text=p.data.content;
      let at=text.indexOf(q,p.find===q?p.offset:0);
      if(at<0)at=text.indexOf(q);
      if(at<0)return phoneDialogs.alert(tr('未找到匹配文字。','No matches.'));
      p.find=q;p.offset=at+q.length;
      const mark=document.createElement('mark');mark.textContent=q;
      el.replaceChildren(text.slice(0,at),mark,text.slice(p.offset));
      mark.scrollIntoView({block:'center'});return;
    }
    if(action==='catLocate'){
      const hit=p.data.ranges.find(r=>r.start===p.range?.start&&r.end===p.range.end&&p.range.version===p.data.version);
      if(!hit)return;
      const mark=document.createElement('mark'),text=p.data.content;
      mark.dataset.hit='';mark.textContent=text.slice(hit.start,hit.end);
      view.querySelector('.mem-document').replaceChildren(text.slice(0,hit.start),mark,text.slice(hit.end));
      mark.scrollIntoView({block:'center'});return;
    }
    if(action==='catReplace')return open('docForm',{original:p.data});
    if(action==='catRead'||action==='catHit'){
      const range=action==='catHit'?p.docs?.[Number(id)]?.material:undefined;
      const current=range?s.documents.find(m=>m.id===range.id):d;
      if(!current)return;
      const reference=p.key==='spaceGraph'?p.data?.nodes.find(n=>n.kind==='document'&&n.id===id):range;
      if(s.replyQueue&&(p.key==='spaceGraph'||action==='catHit')&&(!reference||!current.authorized||
        current.version!==reference.version||current.space&&current.space!==(range?.space??p.data?.space))){
        s.result=tr('资料版本或权限已变化，请重新选择。','Document access or version changed. Select again.');
        return refresh(s);
      }
      open('docReader',{range,referenceOnly:s.replyQueue&&p.key!=='documents'});
      return loadNative(s,s.screen,{action:'readDocument',id:current.id,version:current.version,...s.replyQueue&&!s.screen.referenceOnly&&{manage:true}});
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
        return loadNative(s,p,{action:'previewHistory',range:{...p.range},...s.replyQueue&&{roles:p.roles}});
      const preview=p.data.preview;
      p.data=null;
      if(s.replyQueue)return account.request(s,{action:'startHistory',range:p.range,roles:p.roles,preview,confirm:true});
      return sync(s,{action:'startHistory',range:p.range,preview,confirm:true});
    }
    if(action==='catNext')return sync(s,{action:'resumeHistory',batch:id,step:s.rebuilds.find(b=>b.id===id)?.next});
    if(action==='catUndo'&&await phoneDialogs.confirm(tr('撤销本次历史整理？聊天原文和你后来的独立纠正会保留。','Undo this task? Original messages and later corrections are kept.'))){
      if(await sync(s,{action:'undoHistory',batch:id,confirm:true})&&s.replyQueue&&p===s.screen)return account.request(s,{action:'historyProgress'});
    }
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
      const controls=glass?'<label class="row"><span class="grow">'+tr('人物与时间线召回','People and timeline recall')+'</span><input type="checkbox" role="switch" data-structure '+(s.settings.structure!==false?'checked':'')+'></label>':btn('structure',s.settings.structure===false?tr('启用时间线召回','Enable timeline recall'):tr('暂停时间线召回','Pause timeline recall'),'soft');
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
        (glass&&p.target?'<p data-keep-language>→ '+esc(short(p.target))+'</p>':edge?'<p data-keep-language>→ '+esc(short(edge.target))+'</p>':memoryChoice('target',tr('指向','Target'),'',options))+
        memoryField('weight',tr('关联强度','Weight'),edge?.weight??1,'number','min="0" max="1" step="0.01" required')+
        memoryField('description',tr('关系依据','Reason'),edge?.description||'','textarea','maxlength="300"')+
        status(tr('更正或合并后只召回箭头起点。可以在旧记录中拆分。','A correction or merge keeps the first record current. Split it later from the older record.'))+
        btn('saveEdge',tr('保存关系','Save link'),'primary')+(edge?btn('reverseEdge',tr('反向并保存','Reverse and save'))+(glass?btn('removeEdge:'+esc(edge.id),tr('解除关联','Disconnect'),'warn'):''):''));
    }
    const versions=book.versions.filter(v=>v.bucket===id);
    if(glass){
      const created=Number.isNaN(Date.parse(info.created))?esc(info.created):new Date(info.created).toLocaleDateString();
      return group('<strong data-keep-language>'+esc(s.byId.get(id)?.title||short(id))+'</strong>'+
        glass.sub(tr('记忆创建于 ','Created ')+created)+
        memoryField('entity',tr('人物或事件','Person or event'),d.entity||'','text','maxlength="80"')+
        memoryField('aliases',tr('别名，用逗号分隔','Aliases, comma separated'),(d.aliases||[]).join(', '))+
        memoryField('eventOn',tr('事件发生日期','Event date'),d.eventOn||'','date')+
        memoryChoice('state',tr('进展','Progress'),d.state||'',labels))+
        btn('saveFacts',tr('保存标注','Save details'),'primary')+
        glass.box(glass.next('timeline',tr('人物与时间线','People and timeline'))+
          (retired(id)?btn('splitFact',tr('恢复为独立记忆','Restore independent memory')):glass.next('edgeEdit',tr('添加有向关系','Add a directed link')))+
          out.map(e=>glass.next('edgeEdit:'+esc(e.id),esc((s.byId.get(e.source)?.title||'—')+' → '+(s.byId.get(e.target)?.title||'—')),e.weight,esc(relations[e.type]||e.type))).join(''))+
        '<details><summary>'+tr('依据与版本','Evidence and versions')+'</summary>'+row(tr('可信度估计','Evidence rating'),Math.round(info.credibility*100)+'/100 · '+info.evidence+tr(' 条依据',' sources'))+
        row(tr('原消息时间','Source sent'),info.sentAt?new Date(info.sentAt).toLocaleString():'—')+
        versions.map(v=>group(row(tr('更正前','Before edit'),new Date(v.changed).toLocaleString())+'<p data-keep-language>'+esc(v.previous.title)+' · '+esc(v.previous.content)+'</p>')).join('')+'</details>';
    }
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
    if(s.screen.stale)return;
    const expected=s.facts?.stamp;
    if(action==='moreFacts'){s.screen.limit+=20;return refresh(s);}
    if(action==='structure')return sync(s,{action:'settings',value:{...s.settings,structure:s.settings.structure===false}});
    if(action==='edgeEdit'){
      if(!glass||value)return open('edgeEditor',{id,edge:value});
      const choices=s.facts.records.filter(r=>r.bucket!==id&&!s.facts.retired.includes(r.bucket));
      return glass.sheet(s,tr('选择关联终点','Choose destination'),choices.map(r=>glass.next('factTarget:'+esc(r.bucket),esc(s.byId.get(r.bucket)?.title||'—'))).join('')||status(tr('没有可连接的其他条目。','No other entries available.')));
    }
    if(action==='edgeFrom'){
      const edge=s.facts?.edges.find(e=>e.id===value);
      if(edge)return open('edgeEditor',{id:edge.source,edge:value});
      return;
    }
    if(action==='saveFacts'){
      const text=key=>fieldValue(key).trim()||undefined;
      const aliases=fieldValue('aliases').split(/[,，]/).map(x=>x.trim()).filter(Boolean);
      if(aliases.length&&!text('entity')){view.querySelector('[data-fact=entity]').focus();return;}
      return sync(s,{action:'describe',expected,bucket:id,details:{entity:text('entity'),aliases,eventOn:text('eventOn'),state:text('state')}},true);
    }
    if(action==='splitFact'||action==='removeEdge'){
      if(await phoneDialogs.confirm(tr('断开关联？已归档的旧记录需另行恢复，不会自动撤销合并。','Disconnect the relationship? Archived entries need separate restoration. Merges will remain in effect.')))
        return sync(s,action==='splitFact'?{action:'split',expected,bucket:id}:{action:'disconnect',expected,edge:value},s.screen.key==='edgeEditor');
      return;
    }
    if(!view.querySelector('[data-fact=weight]').reportValidity())return;
    const fields={type:fieldValue('relation'),description:fieldValue('description'),weight:Number(fieldValue('weight'))};
    return sync(s,edge?{action:'changeEdge',expected,edge,reverse:action==='reverseEdge',...fields}:
      {action:'connect',expected,source:id,target:s.screen.target||fieldValue('target'),...fields},true);
  }
  function phasePage(s){
    const p=s.screen,phase=s.stage;
    if(!phase)return status(tr('阶段摘要当前不可用。','Phase summaries are unavailable.'));
    const fields={Progress:tr('近期进展','Progress'),Mood:tr('情绪','Mood'),Relationship:tr('关系变化','Relationship'),Promises:tr('约定','Promises')};
    const d=p.draft??={enabled:false,care:true,columns:Object.keys(fields),...s.settings.stage};
    const count=d.countThreshold??16,percent=d.windowPercent??70;
    const labels={...phaseNames(),promised:tr('已约定','Promised'),resolved:tr('已解决','Resolved')};
    function section(data,review){
      if(!data)return '';
      return group(row(review?tr('等待审核','Review draft'):tr('当前阶段','Current phase'),new Date(data.at).toLocaleString())+
        data.sections.map(r=>'<strong data-keep-language>'+esc(Object.hasOwn(fields,r.column)?fields[r.column]:r.column)+'</strong><p data-keep-language>'+esc(r.text)+'</p>').join('')+
        data.events.map(e=>row('<span data-keep-language>'+esc(e.topic)+'</span>',labels[e.state]+(e.on?' · '+esc(e.on):''))+
          '<p data-keep-language>'+esc(e.text)+'</p>'+status(tr('个人意义','Personal significance')+' '+e.significance+'/10')).join('')+
        status(tr('已核对的消息','Verified messages')+' · '+data.sources)+
        (s.replyQueue&&s.effective?.read&&s.settings.retrieve?btn('phaseEvidence:'+data.id,tr('查看本次摘要依据','View summary sources')):'')+
        (review?btn('phaseYes:'+data.id,tr('确认使用','Approve'),'primary')+btn('phaseNo:'+data.id,tr('忽略','Dismiss')):''));
    }
    if(glass&&p.key==='phase')return glass.cap(esc(name(role()))+tr(' · 角色私聊',' · Private chat'),btn('stageSettings',tr('摘要设置','Summary settings'),'plain'))+
      (d.enabled?group('<div class="flow"><b>'+tr('更新条件','Update conditions')+'</b>'+btn('phaseRefresh',tr('刷新','Refresh'),'plain')+'</div>'+
        glass.sub((count?count+tr(' 条用户消息或',' user messages or '):'')+tr('上下文窗口达到 ','context reaches ')+percent+'%')+
        glass.sub(tr('重要进展合并 5 分钟。低频对话有新增时，满 24 小时补充。','Important changes are grouped for 5 minutes. Sparse chats are checked after 24 hours.'))):
        status(tr('独立摘要已关闭，可从摘要设置开启。','Enable separate summaries in settings.')))+
      (!s.effective.read||!s.settings.retrieve?status(tr('读取权限已变化，摘要内容已隐藏。','Access changed. Summary hidden.')):
        (phase.rebuild?status(tr('来源或栏目已变化，原摘要已停用。','Sources or sections changed. Previous summary disabled.')):'')+
        section(phase.pending,true)+(section(phase.active,false)||status(tr('暂无摘要','No summary yet'))))+
      (d.enabled&&!phase.available?status(tr('请检查当前角色的读取、自动整理、写入授权和模型配置。','Check read, organization, write permissions and model settings.')):'')+
      (phase.retryStopped?status(tr('连续失败后自动重试已暂停，手动重试先处理前半批。','Retries paused. Manual retry starts with half a batch.')):'')+
      (d.enabled?btn('phaseRun',phase.running?tr('正在总结','Summarizing'):phase.failed?tr('重试','Retry'):tr('立即总结','Summarize now'),'primary',phase.pending||!phase.available||phase.running||s.busy?'disabled':''):'')+
      (p.notice?status(p.notice):'')+status(tr('摘要随角色保存，切换空间不会共享私聊摘要。','Private summaries stay with this character.'));
    if(glass)return glass.box(glass.field('enabled',tr('独立生成阶段摘要','Separate phase summaries'),d.enabled,tr('向已配置的文字服务发送获准对话和摘要，单独计费。','Authorized messages go to the configured text service. Billed separately.'))+
      glass.field('care',tr('适时关心重要事件','Occasional check-ins'),d.care,tr('只在合适的对话中考虑尚未问过的重要事件。','Considers unasked important events during suitable chats.'))+
      glass.field('dialogueReview',tr('附加对话回顾','Include dialogue review'),!!d.dialogueReview,tr('下次总结起可附带获准的原话摘录。','Allow authorized excerpts from the next summary.')))+
      group('<div class="pair">'+memoryField('countThreshold',tr('用户消息条数（0 关闭）','Messages (0 off)'),count,'number','required min="0" max="40"')+
      memoryField('windowPercent',tr('窗口占比（%）','Window (%)'),percent,'number','required min="1" max="100"')+'</div>'+
      memoryField('reviewTitle',tr('对话回顾标题','Review title'),d.reviewTitle||'','text','maxlength="48"')+
      memoryField('rules',tr('总结偏好','Summary preferences'),d.rules||'','textarea','maxlength="300"'))+
      glass.cap(tr('摘要栏目','Summary sections'),btn('phaseAdd',tr('新增栏目','Add section'),'plain',d.columns.length>=8?'disabled':''))+
      group(d.columns.map((col,i)=>'<div class="reviewBlock" data-column>'+memoryField('column'+i,tr('栏目 ','Section ')+(i+1),Object.hasOwn(fields,col)?fields[col]:col,'text','maxlength="48" required')+
        memoryField('guidance'+i,tr('栏目要求','Guidance'),d.guidance?.[i]||'','text','maxlength="100"')+
        btn('phaseRemove:'+i,tr('移除栏目','Remove section'),'plain',d.columns.length===1?'disabled':'' )+'</div>').join(''))+
      (p.error||p.notice?status(p.error||p.notice):'')+'<div class="shortActions"><div class="pair">'+btn('cancelStage',tr('取消','Cancel'))+btn('phaseSave',tr('保存设置','Save settings'),'primary')+'</div></div>';
    return group(toggle('enabled',tr('独立生成阶段摘要','Separate phase summaries'),d.enabled)+
      status(tr('将获准的对话、上一份摘要和相关记忆发送给配置的文字服务，单独计费。需先开启自动整理。','Sends authorized messages, the prior summary and related records to the configured text service. Billed separately. Auto organize is required.'))+
      toggle('care',tr('适时关心重要事件','Occasional check-ins'),d.care,tr('仅在有时间授权的适宜对话中考虑已到期或无日期、未问过的待办事件。个人意义至少 3 分，评分不代表一定触发，不单独发消息。','Only considers due or undated open events not yet asked about, during suitable chats with time access. A score of 3 or more does not guarantee a check-in. No separate messages.'))+
      (memoryField('columns',tr('摘要栏目，每行一项，最多 8 项','Columns, up to 8, one per line'),d.columns.map(v=>Object.hasOwn(fields,v)?fields[v]:v).join('\n'),'textarea','rows="4" maxlength="400"')+
        memoryField('guidance',tr('栏目要求，按上方顺序每行一项，可留空','Guidance in column order'),(d.guidance||[]).join('\n'),'textarea','rows="4" maxlength="807"'))+
      memoryField('rules',tr('总结偏好','Summary preferences'),d.rules||'','textarea','maxlength="300"')+
      memoryField('countThreshold',tr('用户消息条数（0 关闭条数触发）','User messages (0 disables count trigger)'),count,'number','required min="0" max="40"')+
      memoryField('windowPercent',tr('上下文窗口占比（%）','Context window (%)'),percent,'number','required min="1" max="100"')+
      (s.replyQueue?toggle('dialogueReview',tr('附加对话回顾','Include dialogue review'),!!d.dialogueReview,
        tr('从下次总结起，聊天可附带本批获准的原话摘录，优先保留新对话。','From the next summary, include authorized excerpts when space remains after recent turns.'))+
        memoryField('reviewTitle',tr('回顾标题','Review title'),d.reviewTitle||'','text','maxlength="48"'):'')+
      btn('phaseSave',tr('保存设置','Save settings'),'primary')+(p.error||p.notice?status(p.error||p.notice):''))+
      (!glass&&s.settings.stage?.enabled?group(row(tr('更新条件','Update at'),(count?count+tr(' 条用户消息或',' user messages or '):'')+tr('窗口 ','context ')+percent+'%')+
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
    if(['phaseSave','phaseAdd','phaseRemove'].includes(action)){
      const translated=new Map([[tr('近期进展','Progress'),'Progress'],[tr('情绪','Mood'),'Mood'],[tr('关系变化','Relationship'),'Relationship'],[tr('约定','Promises'),'Promises']]);
      const columns=(glass?p.draft.columns.map((_,i)=>fieldValue('column'+i).trim()):fieldValue('columns').split('\n').map(x=>x.trim()).filter(Boolean)).map(x=>translated.get(x)||x);
      for(const key of ['countThreshold','windowPercent']){
        const input=view.querySelector('[data-fact="'+key+'"]');
        if(!input.reportValidity())return;
        p.draft[key]=Number(input.value);
      }
      p.draft.rules=fieldValue('rules');
      if(s.replyQueue)p.draft.reviewTitle=fieldValue('reviewTitle');
      const lines=glass?columns.map((_,i)=>fieldValue('guidance'+i)):fieldValue('guidance').split('\n');
      p.draft.guidance=columns.map((_,i)=>lines[i]||'');
      p.draft.columns=columns;
      if(action==='phaseAdd'&&columns.length<8){columns.push('');p.draft.guidance.push('');return refresh(s);}
      if(action==='phaseRemove'&&columns.length>1){columns.splice(Number(id),1);p.draft.guidance.splice(Number(id),1);return refresh(s);}
      if(lines.some((line,i)=>line.length>100||line&&i>=columns.length)){
        p.error=tr('每个栏目最多对应一行要求，每行最多 100 个字符。','Use at most one line per column, up to 100 characters each.');
        return refresh(s);
      }
      if(!columns.length||columns.length>8||columns.some(c=>!c||c.length>48)||new Set(columns).size!==columns.length){
        p.error=tr('请填写 1 至 8 个不重复的栏目，每项最多 48 个字符。','Enter 1–8 distinct columns of up to 48 characters.');
        return refresh(s);
      }
      p.error='';p.notice='';
      const ok=await sync(s,{action:'settings',value:{...s.settings,stage:{...p.draft,columns}}});
      if(ok&&glass&&s.screen===p){p.notice=tr('设置已保存','Settings saved');refresh(s);}
      return ok;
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
