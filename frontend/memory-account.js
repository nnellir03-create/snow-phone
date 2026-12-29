// Account requests live only on their originating screen. No credentials or provider configuration.
function createAccountMemory({accessLost,view,esc,tr,btn,group,row,status,link,binding,modelClient,refresh,sync,phoneDialogs,route,current}){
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
        p.groups=data.groups;
        if(operation.action!=='historyProgress'){
          p.data=null;
          refresh(s);
          await sync(s,{action:'view',section:'manage'});
        }
      }
    }catch(e){
      if(!valid())return;
      if(accessLost(s,e))return;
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
  function reviews(s){
    const p=s.screen;
    return message(p)+btn('acctRefresh',tr('刷新','Refresh'))+(p.reviews?.map((r,i)=>group(row(raw(r.name),esc(new Date(r.created).toLocaleString()))+
      (r.stale||!r.detail?status(tr('依赖已失效，只能拒绝。','Expired. Reject only.')):json(r.detail)+btn('acctApprove:'+i,tr('核对后执行','Approve and execute')))+
      btn('acctReject:'+i,tr('拒绝','Reject')))).join('')??'')+(p.reviews?.length===0?status(tr('没有待审写入','No pending writes')):'');
  }
  const selected=p=>p.panel?.tools.find(t=>t.name===p.selectedTool);
  function field(p,key,schema,required){
    const v=p.args[key]??'';
    const numeric=['integer','number'].includes(schema.type);
    const opts=schema.enum??(schema.type==='boolean'?['true','false']:null);
    const root=key==='target_folder_path';
    const attrs=' data-param="'+esc(key)+'" '+(required&&!root?'required':'');
    return '<label class="line">'+raw(key)+(root?tr('（留空移至根目录）',' (empty moves to the root folder)'):required?' *':'')+(opts?'<select'+attrs+'><option></option>'+opts.map(x=>'<option '+(v===x?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select>':
      ['markdown','content','description'].includes(key)?'<textarea data-keep-language'+attrs+'>'+esc(v)+'</textarea>':
      '<input data-keep-language'+attrs+(numeric?' type="number" step="'+(schema.type==='integer'?1:'any')+'"':'')+' value="'+esc(v)+'">')+'</label>';
  }
  function panel(s){
    const p=s.screen,d=p.panel,t=selected(p);
    const pending=p.receipt?.status==='pending_review';
    return group(status(tr('使用当前角色的读取、扩展检索和写入权限。选择消息后，会话有效期为 5 分钟。','Uses this character’s read, search and write permissions. Sessions last five minutes.'))+
      btn('acctRefresh',tr('重新打开','Reopen'))+link('toolReviews'))+message(p)+(d&&!p.working?group(d.messages.length?
        choose('message',tr('用户原话','User message'),[['',tr('选择消息','Choose message')],...d.messages.map(m=>[m.id,m.text])],p.message):
        status(tr('没有符合条件的用户消息','No eligible user messages'))):'')+
      (t&&!p.working?group(choose('tool',tr('可用工具','Available tools'),d.tools.map(x=>[x.name,x.name]),t.name)+
        status(raw(t.description))+'<details><summary>'+tr('参数约束','Parameter schema')+'</summary>'+json(t.parameters)+'</details>'+
        (t.write?status(tr('标题必须在当前用户原文中明确出现且唯一。关系两端使用同组标题或同次查询会话的临时引用。移除经审核后归档，可恢复。','Use unique titles from the message or temporary references from this session. Use one format for both endpoints. Approved removals can be restored.')):'')+
        Object.entries(t.parameters.properties).map(([k,f])=>field(p,k,f,t.parameters.required?.includes(k))).join('')+
        btn('acctRun',t.write?tr('核对写入参数','Review write'):tr('执行查询','Run query'),'primary',p.working?'disabled':'')):'')+
      (p.history?.length?'<details data-tool-history><summary>'+tr('本次会话的查询与临时引用','Session queries and temporary references')+'</summary>'+
        p.history.map(r=>raw(r.name)+json(r.items)).join('')+'</details>':'')+
      (p.receipt?group(row('<span data-tool-receipt>'+tr('工具回执','Receipt')+' · '+esc(p.receiptName)+'</span>',pending?tr('待审核，尚未执行','Pending review, not executed'):raw(p.receipt.status))+
        json(p.receipt)+(p.page?btn('acctMore',tr('下一页','Next page')):'')):'');
  }
  function spaces(x){
    return '<details><summary>'+tr('管理共享空间','Manage shared spaces')+'</summary>'+
      status(tr('默认、当前、末个、已绑定或有待办的空间无法退役。退役后可恢复。','Default, active, last, bound or busy spaces cannot retire. Retirement is reversible.'))+
      x.choices.map((c,i)=>c.target==='private'?'':'<label class="line">'+raw(c.name)+'<input maxlength="80" data-rename="'+i+'" value="'+esc(c.name)+'"></label>'+
        btn('acctRename:'+i,tr('改名','Rename'))+btn('acctRetire:'+i,tr('退役','Retire'),'soft',c.isDefault||c.active||c.id===x.space?'disabled':'')).join('')+
      (x.retired??[]).map((c,i)=>row(raw(c.name),btn('acctRestore:'+i,tr('恢复','Restore')))).join('')+'</details>';
  }
  function roles(s){
    const p=s.screen,m=s.spaces.members;
    const self=s.spaces.choices.find(c=>c.target==='private').id.slice(8);
    p.roles??=[self];
    return m.map(c=>'<label class="mem-row">'+raw(c.name||c.id)+'<input type="checkbox" data-member="'+esc(c.id)+'" '+
      (p.roles.includes(c.id)?'checked ':'')+(self===c.id?'disabled':'')+'></label>').join('');
  }
  function progress(s){
    const p=s.screen;
    const labels={done:tr('已完成','Done'),review:tr('待审核','Review'),ready:tr('待开始','Ready'),pending:tr('处理中','Pending'),
      failed:tr('失败','Failed'),cancelled:tr('已取消','Cancelled'),running:tr('运行中','Running')};
    const stepLabel=state=>labels[state]??state;
    return message(p)+btn('acctProgress',tr('刷新全局进度','Refresh progress'))+(p.groups??[]).map((g,i)=>group(
      row(tr('已完成 / 总批次','Completed / total'),g.completed+' / '+g.total)+row(tr('待审核','To review'),g.review)+
      g.sessions.map((a,j)=>row(raw(member(s,a.role)),a.undone?tr('已撤销','Undone'):raw(a.steps.map(b=>stepLabel(b.state)).join(' · ')))+
        (!p.working&&!g.cancelled&&a.next?btn('acctContinue:'+i+':'+j,tr('继续下一批','Continue')):'')).join('')+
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
      if(valid()){p.groups=data.groups;refresh(s);}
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
    if(t.write&&!await confirm(tr('确认提交写入？','Submit write?')+'\n'+t.name+'\n'+JSON.stringify(args,null,2)))return;
    return request(s,{action:'toolRun',session:p.panel.session,name:t.name,args,...t.write&&{confirm:true}});
  }
  return {request,panel,reviews,spaces,roles,progress,input,click,member};
}
