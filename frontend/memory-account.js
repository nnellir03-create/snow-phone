// Account requests live only on their originating screen. No credentials or provider configuration.
function createAccountMemory({glass,who,accessLost,view,esc,tr,btn,group,row,status,link,binding,modelClient,refresh,sync,phoneDialogs,route,current}){
  const raw=text=>'<span data-keep-language>'+esc(String(text))+'</span>';
  const json=value=>'<pre data-keep-language>'+esc(JSON.stringify(value,null,2))+'</pre>';
  const choose=(key,name,items,value)=>'<label class="line">'+name+'<select data-account="'+key+'">'+items.map(([id,label])=>
    '<option data-keep-language value="'+esc(id)+'" '+(id===value?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>';
  const member=(s,id)=>s.spaces.members.find(m=>m.id===id)?.name||id;
  async function request(s,operation,opening=false){
    const p=s.screen,id=route.roleId;
    if(p.working)return;
    p.monitor?.abort();
    const abort=p.read=new AbortController();
    const valid=()=>current(s,p)&&!abort.signal.aborted&&id===route.roleId;
    if(operation.action==='startHistory')p.priorGroups=new Set((p.groups??[]).map(g=>g.id));
    if(operation.action==='continueHistory')p.runningGroup=operation.group;
    p.working=operation.action;p.error='';p.notice='';
    if(operation.action==='toolPanel'){
      p.panel=p.receipt=p.page=null;p.history=[];p.args={};
    }
    if(!opening)refresh(s);
    try{
      const ref=await binding(id);
      if(!valid())return;
      const data=await modelClient().memoryRequest('action',{ref,operation},abort.signal);
      if(!valid())return;
      if(operation.action==='toolPanel'){
        p.panel=data;p.message=operation.message;p.selectedTool=data.tools[0]?.name;
        p.args={};p.receipt=null;p.page=null;
      }else if(operation.action==='toolRun'){
        if(!operation.confirm&&data.result.items?.length)p.history.push({name:operation.name,items:data.result.items});
        p.panel.usage=data.usage;
        p.receiptName=operation.name;
        p.receipt=data.result;
        p.page=data.result.snapshotId&&data.result.items?.length?data.result.snapshotId:null;
        if(operation.confirm)s.change++;
      }else if(p.key==='toolReviews'){
        p.reviews=data.items;
        if(operation.action==='toolReview'){
          s.change++;
          p.notice=operation.approve?tr('审核通过','Approved'):tr('已拒绝','Rejected');
        }
      }else{
        p.groups=data.groups;p.modelReady=data.modelReady;
        if(operation.action!=='historyProgress'){
          p.data=null;
          refresh(s);
          await sync(s,{action:'view',section:'manage'});
        }
      }
    }catch(e){
      if(!valid())return;
      if(!(['toolPanel','historyProgress','previewHistory'].includes(operation.action)&&e.message==='memory_forbidden')&&accessLost(s,e))return;
      p.error=e.message==='memory_stale'?tr('资料已变化，请刷新并重新核对。','Content changed. Refresh and review again.'):
        /forbidden|source_invalid|reference_invalid/.test(e.message)?tr('权限、来源或会话已失效，请检查权限并重新打开。','Check access and reopen the session.'):
        tr('操作未确认。请检查参数和记录，避免重复提交。','Unconfirmed. Check parameters and activity before resubmitting.');
      p.panel=p.reviews=p.receipt=p.page=p.groups=p.data=null;
      p.args={};p.history=[];
    }finally{
      if(p.read===abort)p.working=false;
      if(valid())p.monitor?.abort();
      if(valid())refresh(s);
    }
  }
  const message=p=>p.working?status(tr('处理中…','Working…')):p.error?status(p.error):p.notice?status(p.notice):'';
  const toolName=k=>tr(({link_duplicates:'标记重复提取',merge_duplicates:'合并重复记忆',recall_character_memory:'查询记忆',move_memory:'移动目录',link_memories:'建立关系',update_memory_link:'修改关系',delete_memory_link:'删除关系',update_user_profile:'修改档案',delete_memory:'归档记忆',get_memory_by_title:'按标题查找',query_memory_links:'查询关系',remember_character_memory:'写入记忆',update_character_memory:'更正记忆'})[k]||'记忆操作',k.replaceAll('_',' '));
  const paramName=k=>tr(({folderPath:'目录路径',startTime:'开始时间',endTime:'结束时间',chunkIndex:'分块序号',chunkRange:'分块范围',linkType:'关系类型',snapshotId:'翻页凭据',query:'查询词',limit:'数量上限',entity_ref:'条目临时引用',source_ref:'起点临时引用',target_ref:'终点临时引用',source_title:'起点标题',target_title:'终点标题',target_folder_path:'目标目录',folder_path:'目录',title:'标题',link_type:'关系类型',new_link_type:'新关系类型',weight:'权重',description:'关系说明',markdown:'档案正文',content:'正文',tags:'标签',category:'类别',direction:'方向',entity_title:'条目标题',cursor:'翻页位置',reason:'原因',include_links:'包含关联',threshold:'阈值',offset:'起始位置',mode:'模式',depth:'深度',page_size:'每页条数',memory_title:'记忆标题',new_content:'更新正文',new_title:'新标题'})[k]||'可选条件',k.replaceAll('_',' '));
  function changePreview({name,detail:{endpoints,edge,profile,args}}){
    const root=tr('根目录','Root folder');
    const nodes=endpoints.map(m=>raw(m.title)+' · v'+m.version+' · '+raw(m.folder||root)).join('<br>↓<br>');
    if(name==='link_duplicates')return '<p>'+nodes+'</p>'+row(tr('相同正文','Identical content'),raw(args.content))+
      status(tr('确认后标记重复关系，两条记忆和各自的原文来源都会保留。','Mark these as duplicates and retain both records and their original sources.'));
    if(name==='merge_duplicates')return '<p>'+nodes+'</p>'+row(tr('保留标题','Keep title'),raw(args.title))+
      row(tr('相同正文','Identical content'),raw(args.content))+status(tr('确认后将归档两条原文。可在新记忆中撤销合并。','Approval archives both originals. Undo the merge from the new note.'));
    const relation=e=>raw([e.type,e.weight,e.description].filter(x=>x!==undefined&&x!=='').join(' · '));
    return '<p>'+nodes+'</p>'+(name==='move_memory'?row(tr('移至','Move to'),raw(args.target_folder_path||root)):
      name==='delete_memory'?status(tr('归档后可在已归档中恢复。','You can restore this item from the archive.')):
      profile?row(tr('当前档案','Current profile'),raw(profile.markdown))+row(tr('更新后','Proposed'),raw(args.markdown)):
      (edge?row(tr('当前关系','Current link'),relation(edge)):'')+
      (name==='delete_memory_link'?status(tr('将解除这条有向关系。','This directed link will be removed.')):
        row(tr('保存后','Proposed'),relation({type:args.new_link_type??args.link_type,weight:args.weight??edge?.weight??1,description:args.description??edge?.description}))));
  }
  function reviews(s){
    const p=s.screen;
    const heading=glass?glass.cap(tr('当前角色 · ','Current character · ')+raw(who()),btn('acctRefresh',tr('刷新','Refresh'),'plain')):btn('acctRefresh',tr('刷新','Refresh'));
    return message(p)+heading+(p.reviews?.map((r,i)=>group(row(toolName(r.name),esc(new Date(r.created).toLocaleString()))+
      (r.stale||!r.detail?status(tr('依赖已失效，只能拒绝。','Expired. Reject only.')):changePreview(r)+btn('acctApprove:'+i,tr('核对后执行','Approve and execute')))+
      btn('acctReject:'+i,tr('拒绝','Reject')))).join('')??'')+(p.reviews?.length===0?
        glass?group('<div class="empty">'+glass.ic('check')+'<h3>'+tr('没有待审写入','No pending writes')+'</h3>'+
          glass.sub(tr('需要你确认的工具操作会显示在这里。','Tool changes requiring approval appear here.'))+'</div>'):status(tr('没有待审写入','No pending writes')):'');
  }
  const selected=p=>p.panel?.tools.find(t=>t.name===p.selectedTool);
  function field(p,key,schema,required){
    const v=p.args[key]??'';
    const numeric=['integer','number'].includes(schema.type);
    const opts=schema.enum??(schema.type==='boolean'?['true','false']:null);
    const root=key==='target_folder_path';
    const attrs=' data-param="'+esc(key)+'" '+(required&&!root?'required':'');
    return '<label class="'+(glass?'field':'line')+'">'+paramName(key)+(root?tr('（留空移至根目录）',' (empty moves to the root folder)'):required?' *':'')+(opts?'<select'+attrs+'><option></option>'+opts.map(x=>'<option value="'+esc(x)+'" '+(v===x?'selected':'')+'>'+esc(tr(({in:'指向我',out:'从我发出',both:'双向',true:'是',false:'否'})[x]||x,x))+'</option>').join('')+'</select>':
      ['markdown','content','description'].includes(key)?'<textarea data-keep-language'+attrs+'>'+esc(v)+'</textarea>':
      '<input data-keep-language'+attrs+(numeric?' type="number" step="'+(schema.type==='integer'?1:'any')+'"':'')+' value="'+esc(v)+'">')+'</label>';
  }
  function panel(s){
    const p=s.screen,d=p.panel,t=selected(p);
    const pending=p.receipt?.status==='pending_review';
    const params=Object.entries(t?.parameters.properties||{}).filter(([k])=>k!=='snapshotId');
    const extra=k=>glass&&!t.write&&t.name==='recall_character_memory'&&k!=='query'&&!t.parameters.required?.includes(k);
    const fields=more=>params.filter(([k])=>!!extra(k)===more).map(([k,f])=>field(p,k,f,t.parameters.required?.includes(k))).join('');
    const optional=fields(true),usage=d?.usage,hint=glass?glass.sub:status;
    return (glass?glass.cap(esc(who())+' · '+glass.space(s),btn('acctRefresh',tr('重新打开','Reopen'),'plain')):btn('acctRefresh',tr('重新打开','Reopen')))+
      message(p)+(d&&!p.working?group((d.messages.length?
        choose('message',tr('用户原话','User message'),[['',tr('选择消息','Choose message')],...d.messages.map(m=>[m.id,m.text])],p.message):
        status(tr('没有符合条件的用户消息','No eligible user messages')))+
        hint(tr('切换消息会重置查询和临时引用。会话有效期 5 分钟。','Changing messages resets temporary references. Sessions last five minutes.'))+
        (glass?btn('toolReviews',tr('需要批准的写入请到「记忆库 → 整理」处理。','Review pending writes in Library → Organize.'),'plain tool-review-link')+
          (usage?'<div class="flow" data-tool-usage><small>'+tr('已用额度','Used')+'</small><small>'+usage.count+' / '+usage.limit+tr(' 条 · ',' items · ')+usage.spent+' / '+usage.budget+tr(' 字节',' bytes')+'</small></div>':''):link('toolReviews'))):'')+
      (t&&!p.working?group(choose('tool',tr('可用工具','Available tools'),d.tools.map(x=>[x.name,toolName(x.name)]),t.name)+
        hint(tr(t.write?'核对标题或填写本次查询的临时引用，提交后在待审工具写入中确认。':'使用当前消息查询可读取的记忆，输入 * 可浏览全部。',t.description))+
        (t.write?status(tr('标题必须在当前用户原文中明确出现且唯一。关系两端使用同组标题或同次查询会话的临时引用。移除经审核后归档，可恢复。','Use unique titles from the message or temporary references from this session. Use one format for both endpoints. Approved removals can be restored.')):'')+
        (optional?'<details data-tool-options '+(params.some(([k])=>extra(k)&&p.args[k])?'open':'')+'><summary>'+tr('参数约束','Options and filters')+'</summary>'+optional+'</details>':'')+
        fields(false)+
        btn('acctRun',t.write?tr('核对写入参数','Review write'):tr('执行查询','Run query'),'primary',p.working?'disabled':'')):'')+
      (p.history?.length?'<details data-tool-history><summary>'+tr('本次会话的查询与临时引用','Session queries and temporary references')+'</summary>'+
        p.history.map(r=>toolName(r.name)+json(r.items)).join('')+'</details>':'')+
      (p.receipt?group(row('<span data-tool-receipt>'+tr('工具回执','Receipt')+' · '+toolName(p.receiptName)+'</span>',pending?tr('待审核，尚未执行','Pending review, not executed'):p.receipt.status==='no_results'?tr('未找到结果','No results'):tr('已返回回执','Receipt returned'))+
        (glass?(p.receipt.items||[]).map(i=>'<div class="reviewBlock">'+raw(i.title||'')+(i.entity_ref?'<small>'+tr('临时引用','Reference')+' · '+raw(i.entity_ref)+'</small>':'')+'</div>').join('')+
          '<details><summary>'+tr('查看技术回执','Technical receipt')+'</summary>'+json(p.receipt)+'</details>':json(p.receipt))+(p.page?btn('acctMore',tr('下一页','Next page')):'')):'');
  }
  function spaces(x){
    return '<section class="box pad"><strong>'+tr('管理共享空间','Manage shared spaces')+'</strong>'+
      status(tr('默认、当前、末个、已绑定或有待办的空间无法退役。退役后可恢复。','Default, active, last, bound or busy spaces cannot retire. Retirement is reversible.'))+
      x.choices.map((c,i)=>c.target==='private'?'':'<label class="line">'+raw(c.name)+'<input maxlength="80" data-rename="'+i+'" value="'+esc(c.name)+'"></label>'+
        btn('acctRename:'+i,tr('改名','Rename'))+btn('acctRetire:'+i,tr('退役','Retire'),'soft',c.isDefault||c.active||c.id===x.space?'disabled':'')).join('')+
      (x.retired??[]).map((c,i)=>row(raw(c.name),btn('acctRestore:'+i,tr('恢复','Restore')))).join('')+'</section>';
  }
  function roles(s){
    const p=s.screen,m=s.spaces.members;
    const self=s.spaces.choices.find(c=>c.target==='private').id.slice(8);
    p.roles??=[self];
    return m.map(c=>'<label class="row history-member"><span class="grow">'+raw(c.name||c.id)+(self===c.id?'<small class="sub">'+tr('当前角色 · 必选','Current character · Required')+'</small>':'')+'</span><input type="checkbox" role="switch" data-member="'+esc(c.id)+'" '+
      (p.roles.includes(c.id)?'checked ':'')+(self===c.id?'disabled':'')+'></label>').join('');
  }
  function progress(s){
    const p=s.screen;
    const labels={done:tr('已完成','Done'),review:tr('待审核','Review'),ready:tr('待开始','Ready'),pending:tr('处理中','Pending'),
      failed:tr('失败','Failed'),cancelled:tr('已取消','Cancelled'),running:tr('运行中','Running')};
    const stepLabel=state=>labels[state]??state;
    function progressHeader(g){
      const steps=g.sessions.flatMap(a=>a.steps),processed=steps.filter(b=>['done','rejected','review'].includes(b.state)).length;
      const caption=g.cancelled?labels.cancelled:g.sessions.every(a=>a.undone)?tr('已撤销','Undone'):
        steps.some(b=>b.state==='failed')?labels.failed:g.sessions.some(a=>a.next)||steps.some(b=>['pending','running'].includes(b.state))?
          tr('进行中','In progress'):g.review?labels.review:tr('已结束','Finished');
      return row(tr('已处理 ','Processed ')+processed+' / '+g.total,caption)+
        (g.range?glass.sub(esc(g.range.from)+' – '+esc(g.range.through)):'')+
        glass.sub(tr('已完成 ','Completed ')+g.completed+tr(' · 待审核 ',' · Pending review ')+g.review)+
        '<progress aria-label="'+tr('已完成批次','Completed batches')+'" max="'+Math.max(1,g.total)+'" value="'+g.completed+'"></progress>';
    }
    return message(p)+(glass?'':btn('acctProgress',tr('刷新全局进度','Refresh progress')))+(p.groups??[]).map((g,i)=>group(
      (glass?progressHeader(g):row(tr('已完成 / 总批次','Completed / total'),g.completed+' / '+g.total)+row(tr('待审核','To review'),g.review))+
      g.sessions.map((a,j)=>row(raw(member(s,a.role)),a.undone?tr('已撤销','Undone'):raw(a.steps.map((b,k)=>(glass?(k+1)+' · ':'')+stepLabel(b.state)).join('　')))+
        (glass&&a.steps.some(b=>b.state==='failed')?glass.sub(tr('提取未完成，恢复模型配置或授权后重试。','Restore model settings or access and retry.')):'')+
        (!p.working&&!g.cancelled&&a.next?btn('acctContinue:'+i+':'+j,tr('继续下一批','Continue'),'soft',p.modelReady===false?'disabled':'')+
          (p.modelReady===false?status(tr('文字模型未配置或未获授权，暂不可继续。','Configure and authorize a text model to continue.')):''):'')).join('')+
      (g.cancelled?status(tr('已取消，已完成结果保留','Cancelled. Completed results kept.')):g.completed<g.total&&
        (p.working!=='startHistory'||!p.priorGroups.has(g.id))&&(p.working!=='continueHistory'||p.runningGroup===g.id)?
        btn('acctCancel:'+i,tr('取消剩余任务','Cancel remaining steps')):''))).join('');
  }
  function input(s,el){
    const p=s.screen;
    if(el.dataset.member||p.key==='rebuild'&&['from','through'].includes(el.dataset.fact)){
      if(el.dataset.member)p.roles=[...view.querySelectorAll('[data-member]:checked')].map(b=>b.dataset.member);
      if(el.dataset.fact){
        p.range??={};
        p.range[el.dataset.fact]=el.value;
      }
      p.data=null;
      view.querySelector('[data-history-preview]')?.remove();
      return true;
    }
    if(el.dataset.param){p.args[el.dataset.param]=el.value;return true;}
    if(el.dataset.account==='message'){
      if(!p.working)void request(s,{action:'toolPanel',...el.value&&{message:el.value}});
      return true;
    }
    if(el.dataset.account==='tool'){
      p.selectedTool=el.value;p.args={};p.page=p.receipt=null;refresh(s);return true;
    }
    return false;
  }
  // Do not serialize progress or cancellation behind an outstanding model call.
  async function inspectExecution(s,p){
    p.monitor?.abort();
    const monitor=p.monitor=new AbortController(),run=p.read;
    const valid=()=>current(s,p)&&p.read===run&&!run.signal.aborted&&!monitor.signal.aborted;
    try{
      const ref=await binding(route.roleId);
      if(!valid())return;
      const data=await modelClient().memoryRequest('action',{ref,operation:{action:'historyProgress'}},monitor.signal);
      if(valid()){p.groups=data.groups;p.modelReady=data.modelReady;refresh(s);}
    }catch(error){
      if(valid()&&accessLost(s,error))return;
      if(valid()){p.groups=[];await phoneDialogs.alert(tr('进度不可用，请重新检查权限。','Progress unavailable. Check access.'));}
    }
  }
  async function click(s,action,value){
    const p=s.screen;
    const executing=['startHistory','continueHistory'].includes(p.working);
    if(s.busy||p.loading||p.working&&(!executing||!['acctProgress','acctCancel'].includes(action)))return;
    if(executing&&action==='acctProgress')return inspectExecution(s,p);
    const confirm=async text=>await phoneDialogs.confirm(text)&&current(s,p);
    if(action==='acctRefresh')return request(s,{action:p.key});
    if(action==='acctProgress')return request(s,{action:'historyProgress'});
    if(action==='acctContinue'||action==='acctCancel'){
      const [i,j]=value.split(':'),g=p.groups[i];
      if(action==='acctContinue')return request(s,{action:'continueHistory',group:g.id,step:g.sessions[j].next});
      if(await confirm(tr('取消所有未完成批次，包括待审结果？已完成的成果请在对应角色下撤销。','Cancel all unfinished steps including reviews? Undo completed work under each character.'))){
        if(executing){p.read.abort();p.working=false;}
        return request(s,{action:'cancelHistory',group:g.id,confirm:true});
      }
      return;
    }
    if(['acctRename','acctRestore','acctRetire'].includes(action)){
      const {id,revision}=(action==='acctRestore'?s.spaces.retired:s.spaces.choices)[value];
      if(action==='acctRename'){
        const name=view.querySelector('[data-rename="'+value+'"]').value.trim();
        if(name)return sync(s,{action:'spaceRename',id,revision,name});
        return;
      }
      const retire=action==='acctRetire';
      if(await confirm(retire?tr('退役并保留此空间？','Retire and keep this space?'):tr('恢复此空间？','Restore this space?')))
        return sync(s,{action:retire?'spaceRetire':'spaceRestore',id,revision,confirm:true});
      return;
    }
    if(action==='acctApprove'||action==='acctReject'){
      const r=p.reviews[value],approve=action==='acctApprove';
      if(approve&&(r.stale||!r.detail))return;
      if(await confirm(approve?tr('确认执行这项写入？','Execute this write?'):tr('拒绝此提案？','Reject proposal?')))
        return request(s,{action:'toolReview',id:r.id,approve,confirm:true});
      return;
    }
    const t=selected(p);
    if(!t)return;
    const args={};
    if(action==='acctMore'&&p.page)args.snapshotId=p.page;
    else if(action==='acctRun'){
      for(const input of view.querySelectorAll('[data-param]')){
        if(!input.reportValidity())return;
        const key=input.dataset.param,v=input.value,type=t.parameters.properties[key].type;
        if(v!==''||key==='target_folder_path')args[key]=type==='boolean'?v==='true':input.type==='number'?Number(v):v;
      }
    }else return;
    if(t.write&&!await confirm(tr('确认提交写入？','Submit write?')+'\n'+toolName(t.name)+'\n'+Object.entries(args).map(([k,v])=>paramName(k)+' · '+v).join('\n')))return;
    return request(s,{action:'toolRun',session:p.panel.session,name:t.name,args,...t.write&&{confirm:true}});
  }
  return {request,panel,reviews,spaces,roles,progress,input,click,member};
}
