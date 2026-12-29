function createMemoryLetters({group,tr,esc,btn,nativeStatus,active,row,link,live,uiIcon,title,status,view,
    refresh,loadNative}){
  function breathPage(s){
    const p=s.screen,d=p.draft??={query:'',valence:0.5,arousal:0.5};
    const slider=(key,caption)=>'<label class="mem-row"><span>'+caption+'</span><input type="range" min="0" max="1" step="0.05" value="'+d[key]+'" data-ob="'+key+'"><output>'+d[key].toFixed(2)+'</output></label>';
    const form=group('<label class="line">'+tr('模拟对话','Simulated message')+'<input required maxlength="256" data-ob="query" value="'+esc(d.query)+'" placeholder="'+tr('输入一句话，看看会想起什么','Enter a message to preview recall')+'"></label>'+
      (s.replyQueue?'':slider('valence',tr('愉悦度','Valence'))+slider('arousal',tr('唤醒度','Arousal')))+
      '<p class="mem-hint">'+tr('只查看当前记忆库的模拟评分，不发送消息或保存新记忆。','Preview library scores without sending a message or saving memories.')+'</p>')+
      btn('simulate',tr('模拟浮现','Simulate recall'),'primary',p.loading?'disabled':'');
    if(!p.data)return form+nativeStatus(p);
    const data=p.data,items=new Map((data.items??active(s)).filter(i=>!i.hidden).map(i=>[i.id,i]));
    if(data.mode==='space')return form+(data.debug?group(row(tr('通过 / 计分','Passed / Scored'),data.debug.passed+' / '+data.debug.scored)+
      row(tr('阈值','Threshold'),data.debug.threshold.toFixed(5))+row(tr('片段','Fragments'),esc(data.debug.tokens.join(' · ')))):'')+(data.unavailable?status(tr('语义服务不可用，显示其余通道的结果。','Semantic search unavailable. Showing other channels.')):'')+
      (data.hits.map(h=>group(row(esc(h.title),h.score.toFixed(5))+(h.passed===false?status(tr('低于阈值','Below threshold')):'')+
        Object.entries(h.parts).map(([k,v])=>row(({reverse:tr('反向包含','Reverse containment'),lexical:tr('关键词','Keyword'),tags:tr('标签','Tags'),links:tr('关系','Links'),semantic:tr('语义','Semantic')})[k],v.toFixed(5))).join(''))).join('')||status(tr('没有匹配项','No matches')));
    const summary=row(tr('达到浮现阈值','Above threshold'),data.passed_count+' / '+data.total_candidates)+row(tr('浮现阈值','Threshold'),data.threshold);
    return form+group(summary)+data.results.map(r=>{
      const item=items.get(r.id);
      if(!item)return '';
      const scores=r.scores;
      return group(link('detail:'+esc(item.id),'<strong data-keep-language>'+esc(item.title)+'</strong>')+
        row(r.passed_threshold?tr('会浮现','Surfaces'):tr('低于阈值','Below threshold'),r.normalized+' / 100')+
        '<progress class="mem-meter" max="100" value="'+r.normalized+'"></progress>'+
        '<small>'+[tr('主题','Topic')+' '+scores.topic,tr('情绪','Emotion')+' '+scores.emotion,tr('时间','Time')+' '+scores.time,tr('重要性','Importance')+' '+scores.importance].join(' · ')+'</small>');
    }).join('');
  }
  function letterTime(value){
    const time=new Date(value);
    return Number.isFinite(time.getTime())?time.toLocaleString():value;
  }
  function letterLockText(l){
    if(l.lock_type==='timed')return tr('定时解锁 · ','Opens · ')+letterTime(l.unlock_date);
    return l.lock_type==='permanent'?tr('长期锁定','Locked indefinitely'):tr('未上锁','Unlocked');
  }
  function lettersPage(s){
    const p=s.screen;
    if(!p.data)return nativeStatus(p)+(live&&!p.loading?btn('reloadOB',tr('重新加载','Reload')):'');
    return btn('composeLetter',uiIcon('pencil')+' '+title('composeLetter'),'primary')+
      (p.notice?status(p.notice):'')+
      (p.data.letters.map((l,i)=>btn('letterDetail:'+i,'<strong data-keep-language>'+esc(l.locked?tr('尚未解锁的信','Sealed letter'):l.title||tr('无标题','Untitled'))+
        '</strong><small data-keep-language>'+esc(l.writer_name||l.user_name||l.author)+' · '+esc(l.date)+'</small><span>'+esc(letterLockText(l))+'</span>','glass mem-card')).join('')||
        status(tr('还没有信件','No letters yet')))+btn('reloadOB',tr('刷新信箱','Refresh mailbox'));
  }
  function localDate(value){
    const dt=new Date(value);
    if(!value||!Number.isFinite(dt.getTime()))return '';
    return new Date(dt.getTime()-dt.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }
  function letterPage(s){
    const p=s.screen,l=p.letter;
    const d=p.draft??={title:'',writer:'',text:'',lockType:l?.lock_type||'none',unlockDate:localDate(l?.unlock_date)};
    const field=(key,caption,max)=>'<label class="line">'+caption+'<input data-ob="'+key+'" maxlength="'+max+'" value="'+esc(d[key])+'" required></label>';
    let body;
    if(l){
      body=group('<div class="mem-card"><small data-keep-language>'+esc(l.writer_name||l.user_name||l.author)+' · '+esc(l.date)+'</small>'+
        (l.locked?status(tr('信件尚未解锁','Letter is still sealed')):'<strong data-keep-language>'+esc(l.title)+'</strong><div class="mem-letter" data-keep-language>'+esc(l.content)+'</div>')+
        '<small>'+esc(letterLockText(l))+'</small></div>');
      if(l.locked||!l.lock_owner)return body;
    }else{
      body=group(field('writer',tr('我的署名','Signed by'),80)+field('title',tr('标题','Title'),120)+
        '<label class="line">'+tr('正文','Letter')+'<textarea data-ob="text" maxlength="10000" required>'+esc(d.text)+'</textarea></label>');
    }
    const locks=[['none',tr('不上锁','Unlocked')],['timed',tr('定时解锁','Timed')],['permanent',tr('长期锁定','Indefinite')]];
    return body+group('<label class="mem-row">'+tr('信件锁','Letter lock')+'<select data-ob="lockType">'+
      locks.map(([k,v])=>'<option value="'+k+'" '+(k===d.lockType?'selected':'')+'>'+v+'</option>').join('')+'</select></label>'+
      (d.lockType==='timed'?'<label class="line">'+tr('手机本地解锁时间','Open at (local time)')+'<input data-ob="unlockDate" type="datetime-local" value="'+esc(d.unlockDate)+'" required></label>':'')+
      '<p class="mem-hint">'+tr('上锁后仅写信人可读。定时锁到期自动解除，长期锁需写信人手动解除。','Only the writer can read a sealed letter. Timed locks expire automatically. Indefinite locks must be removed by the writer.')+'</p>')+
      (p.failure?status(p.failure):'')+btn(l?'letterLock':'sendLetter',p.loading?tr('保存中…','Saving…'):l?tr('保存信件锁','Save lock'):tr('保存信件','Save letter'),'primary',p.loading?'disabled':'');
  }
  function saveLetter(s,p){
    if(p.loading)return;
    for(const input of view.querySelectorAll('[data-ob][required]')){
      if(!input.reportValidity())return;
      if(!input.value.trim()){input.focus();return;}
    }
    const {title,writer,text,lockType,unlockDate}=p.draft;
    const operation=p.letter?{action:'letterLock',id:p.letter.id,lockType}:{action:'sendLetter',title,writer,text,lockType};
    if(lockType==='timed'){
      const when=new Date(unlockDate);
      if(!(when.getTime()>Date.now())){
        p.failure=tr('请选择未来的解锁时间。','Choose a future unlock time.');
        return refresh(s);
      }
      operation.unlockDate=when.toISOString();
    }
    return loadNative(s,p,operation);
  }
  return {breathPage,lettersPage,letterPage,saveLetter};
}
