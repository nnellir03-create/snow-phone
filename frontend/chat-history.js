function createChatHistory({earlierMessages,legacyStore,phoneDialogs,state,systemLocale,systemText,showTemporaryDialog,route,view,esc,
    pic,role,name,cachedPictures,visibleInChat,messages,localDay,archiveClock,walletMoney,
    accountMode,currentCharacterSchedule,hasDailyEntry,dailyRetryButtons,renderBubble,
    chatResults,modelClient,refreshChatThread,uiIcon,voiceAddressText,notesEntries,go,uuid}){
let archivedChat;
const chatQuoteDrafts=new Map();
const quoteUnavailable=()=>voiceAddressText('原消息已撤回或不可用','Original message withdrawn or unavailable');
function withdrawnLabel(m){
  if(m.author==='user')return voiceAddressText('你撤回了一条消息','You withdrew a message');
  const sender=state.roles.find(char=>char.id===m.role);
  return (sender?name(sender):voiceAddressText('对方','They'))+voiceAddressText('撤回了一条消息',' withdrew a message');
}
function quoteText(m){
  if(!m||m.revoked||!['char','user','assistant'].includes(m.author))return '';
  if(m.charMedia?.kind==='voice'&&['pending','done'].includes(m.charMedia.status))return voiceAddressText('语音消息','Voice message');
  if(typeof m.text==='string'&&m.text.trim())return m.text;
  if(m.photo)return voiceAddressText('图片','Photo');
  if(m.recording||m.generatedVoice)return voiceAddressText('语音消息','Voice message');
  if(m.transferCents)return voiceAddressText('转账','Transfer')+' · '+walletMoney(m.transferCents);
  return voiceAddressText('附件','Attachment');
}
function liveQuoteSource(role,ref){
  const message=state.messages.find(m=>m.role===role&&m.id===ref.id&&m.attemptId===ref.attemptId&&!m.revoked&&m.author!=='system');
  if(!ref.bubbleId||!message)return message;
  const index=message.bubbleParts?.findIndex((_,i)=>(message.bubbleIds?.[i]??'part-'+i)===ref.bubbleId);
  if(index>=0)return {...message,text:message.bubbleParts[index]};

}
function quoteBlock(ref,text){
  const link=text?' tabindex="0" role="button" data-quote-id="'+esc(ref.id)+'"'+
    (ref.bubbleId?' data-quote-bubble="'+esc(ref.bubbleId)+'"':'')+(ref.archived?' data-quote-archived':'')+(ref.attemptId?' data-quote-attempt="'+esc(ref.attemptId)+'"':''):'';
  return '<blockquote class="bubble-text chat-quote" data-keep-language'+link+'>'+esc(text||quoteUnavailable())+'</blockquote>';
}
function messageQuotes(m,part){
  if(!Array.isArray(m.quotes))return '';
  return m.quotes.map((ref,index)=>{
    if(part!==undefined&&(m.quoteParts?.[index]??0)!==part)return '';
    if(!ref||typeof ref.id!=='string'||!ref.id)return quoteBlock({},'');
    const match=ref.archived&&archivedChat?.id===m.role&&archivedChat.rows.find(row=>row.id===ref.id);
    const source=ref.archived?match?.profile:liveQuoteSource(m.role,ref);
    const sourceIndex=ref.archived&&ref.bubbleId&&source?.bubbleParts?.findIndex((_,i)=>(source.bubbleIds?.[i]??'part-'+i)===ref.bubbleId);
    const preview=source?(ref.archived&&ref.bubbleId?source.bubbleParts?.[sourceIndex]:quoteText(source)):
      ref.archived||legacyStore.hasEarlierMessages?.(m.role)&&!state.messages.some(row=>row.role===m.role&&row.id===ref.id)?
        m.quotePreviews?.[index]:'';
    return quoteBlock(ref,preview);
  }).join('');
}
function draftQuotes(id){
  const drafts=chatQuoteDrafts.get(id)||[];
  return drafts.filter(({ref})=>ref.archived||liveQuoteSource(id,ref));
}
function draftQuotesHTML(id){
  const drafts=draftQuotes(id);
  if(!drafts.length)return '';
  return '<div class="row"><strong>'+voiceAddressText('引用','Quotes')+' · '+drafts.length+'</strong><button type="button" data-quote-clear>'+
    voiceAddressText('清空','Clear all')+'</button></div>'+drafts.map(({ref,preview},i)=>'<div class="row">'+
      quoteBlock(ref,ref.archived?preview:quoteText(liveQuoteSource(id,ref)))+
      '<button type="button" data-quote-remove="'+i+'" aria-label="'+voiceAddressText('移除引用','Remove quote')+'">×</button></div>').join('');
}
function updateQuotes(drafts){
  if(view.querySelector('#chatForm[data-reading]'))return;
  if(drafts.length)chatQuoteDrafts.set(route.roleId,drafts);
  else chatQuoteDrafts.delete(route.roleId);
  const tray=view.querySelector('[data-quote-drafts]');
  tray.innerHTML=draftQuotesHTML(route.roleId);
  tray.scrollTop=tray.scrollHeight;
}
function addChatQuote(message,row,bubbleId){
  if(route.page!=='chat'||!quoteText(message))return;
  if(row?(!archivedChat?.current()||!archivedChat.rows.includes(row)):
    (message.role!==route.roleId||!state.messages.includes(message)))return;
  const ref=row?{id:row.id,archived:true,...(bubbleId&&{bubbleId})}:{id:message.id||(message.id=uuid()),...(bubbleId&&{bubbleId}),...(message.attemptId&&{attemptId:message.attemptId})};
  const drafts=draftQuotes(route.roleId);
  if(!drafts.some(d=>d.ref.id===ref.id&&d.ref.bubbleId===ref.bubbleId&&d.ref.archived===ref.archived&&d.ref.attemptId===ref.attemptId))
    drafts.push({ref,preview:row?(bubbleId?message.bubbleParts.find((_,i)=>(message.bubbleIds?.[i]??'part-'+i)===bubbleId):quoteText(message)):undefined});
  updateQuotes(drafts);
  view.querySelector('#chatForm textarea[name=message]').focus({preventScroll:true});
}
async function locateChatQuote(block){
  const id=route.roleId,ref={id:block.dataset.quoteId,bubbleId:block.dataset.quoteBubble,attemptId:block.dataset.quoteAttempt};
  const archived=block.hasAttribute('data-quote-archived');
  const current=()=>route.page==='chat'&&route.roleId===id;
  const initial=state.messages.length;
  // Older account pages precede the archive. Loading them changes DOM indices.
  while(legacyStore.hasEarlierMessages?.(id)&&(archived||!state.messages.some(row=>row.id===ref.id&&row.role===id))){
    const before=state.messages.length;
    try{await earlierMessages(id,current);}catch{break;}
    if(!current())return;
    if(before===state.messages.length)break;
  }
  if(initial!==state.messages.length)refreshChatThread(view.querySelector('#thread'));
  let target;
  if(archived){
    const h=archivedChat;
    if(!h?.current())return;
    const find=()=>view.querySelector('#thread [data-archived-id="'+CSS.escape(ref.id)+'"].bubble'+(ref.bubbleId?'[data-source-part="'+CSS.escape(ref.bubbleId)+'"]':''));
    target=find();
    while(!target&&h.current()&&h.rows.length<h.total){
      const previous=h.rows.length;
      await loadEarlierChat(h);
      if(!h.current()||h.failed||previous===h.rows.length)return;
      target=find();
    }
  }else{
    // The first archive response rebuilds the live nodes as well. Resolve
    // the target after that replacement, while still in the same chat.
    const h=archivedChat;
    if(h?.current()&&!h.rows.length&&h.request){
      await h.request;
      if(!current()||!h.current())return;
    }
    const message=liveQuoteSource(id,ref);
    if(message){
      const row=state.messages.find(m=>m.id===message.id&&m.role===id);
      const part=ref.bubbleId?row.bubbleParts.findIndex((_,i)=>(row.bubbleIds?.[i]??'part-'+i)===ref.bubbleId):undefined;
      target=locateLiveBubble(row,part);
      if(part===undefined&&row.kind==='voiceMessage'&&row.recording)
        target=view.querySelector('#thread .recorded-voice[data-bubble="'+state.messages.indexOf(row)+'"]')||target;
    }
  }
  if(!target)return;
  target.scrollIntoView({block:'center'});
  const targets=archived&&!ref.bubbleId?
    view.querySelectorAll('#thread [data-archived-id="'+CSS.escape(ref.id)+'"].bubble'):[target];
  for(const part of targets)part.classList.add('source-flash');
  setTimeout(()=>{for(const part of targets)part.classList.remove('source-flash');},1800);
}
function archivedQuoteMenu(node){
  if(!archivedChat?.current())return;
  const row=archivedChat.rows.find(item=>item.id===node.dataset.archivedId);
  if(row)readOnlyQuoteMenu(row.profile,row,undefined,node.dataset.sourcePart);
}
function readOnlyQuoteMenu(message,row,showTurnMemory,bubbleId){
  if(!quoteText(message))return;
  // A migrated local reply can explain the missing recall log. Account archive rows remain quote-only.
  const localReply=!row&&message.author==='char'&&legacyStore.isHistoryOnly?.(message.role,message.id);
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog';
  dialog.setAttribute('aria-label',systemText('消息操作'));
  dialog.innerHTML='<div class="sheet-handle"></div><div class="sheet-header"><span></span><b>'+systemText('消息操作')+
    '</b><button class="sheet-close" '+(localReply?'data-message="close" ':'')+'aria-label="'+systemText('关闭')+'">×</button></div><div class="message-actions">'+
    '<button type="button" data-message="quote">'+uiIcon('chatQuote')+voiceAddressText('引用','Quote')+'</button>'+
    (localReply?'<button type="button" data-message="turnMemory">'+uiIcon('notesFile')+voiceAddressText('本轮记忆','Turn memories')+'</button>':'')+
    '</div><p class="message-status" role="status"></p>';
  dialog.onclick=e=>{
    if(!e.target.closest('button')&&e.target!==dialog)return;
    if(localReply&&e.target.closest('[data-message=turnMemory]')){
      dialog.close();
      dialog.remove();
      showTurnMemory();
      return;
    }
    dialog.close();
    if(e.target.closest('[data-message=quote]'))addChatQuote(message,row,bubbleId);
  };
  showTemporaryDialog(dialog);
}

function archivedChatRow(row,char,time){
  const m=row.profile;
  const t=voiceAddressText,mine=m.author==='user',system=m.author==='system';
  const sender=system?t('系统','System'):mine?t('我','Me'):name(char);
  const article='<article data-keep-language data-archived-id="'+esc(row.id)+'" title="'+esc(sender+(time?' · '+time:''))+'"';
  if(m.revoked)return article+' class="archived-notice">'+esc(withdrawnLabel({...m,role:char.id}))+'</article>';
  // Historical attachments use only the authenticated library, never an imported URL or a live message action.
  const photo=typeof m.photo==='string'&&pic(m.photo);
  const clip=m.recording?.base64||m.generatedVoice?.base64;
  const marker=typeof clip==='string'&&/^(?:snow-phone|nellie)-media:([a-f0-9]{64})$/.exec(clip);
  const audio=marker&&modelClient().libraryStore({source:'sqlite'}).mediaUrl(marker[1]);
  const kind=m.importOrigin?.kind;
  const media=photo?'<img loading="lazy" alt="'+t('图片','Photo')+'" src="'+esc(photo)+'">':
    m.imageExpired||kind==='image'||kind==='sticker'?'<small>'+t('图片不可用','Image unavailable')+'</small>':'';
  const voice=audio?'<audio controls preload="none" src="'+esc(audio)+'"></audio>':
    kind==='voice'?'<small>'+t('语音转写','Voice transcript')+'</small>':'';
  const transfer=Number.isSafeInteger(m.transferCents)&&m.transferCents>0?
    '<strong>'+t('转账','Transfer')+' · '+esc(walletMoney(m.transferCents))+'</strong>'+
      (m.transferNote?'<div class="bubble-text">'+esc(m.transferNote)+'</div>':''):'';
  const quote=m.replyToId?quoteBlock({id:m.replyToId,archived:true},m.replyToContent):'';
  const plain=m.text&&!quote&&!transfer&&!media&&!voice;
  if(plain&&Array.isArray(m.bubbleParts)&&m.bubbleParts.join('\n')===m.text)
    return m.bubbleParts.map((text,i)=>article+' data-source-part="'+esc(m.bubbleIds?.[i]??'part-'+i)+'" tabindex="0" aria-haspopup="dialog" class="bubble '+(mine?'mine':'char-bubble')+' bubble-text">'+esc(text)+'</article>').join('');
  const text=!m.text?'':plain?esc(m.text):'<div class="bubble-text">'+esc(m.text)+'</div>';
  return article+(quoteText(m)?' tabindex="0" aria-haspopup="dialog"':'')+
    ' class="'+(system?'archived-notice':mine?'bubble mine':'bubble char-bubble')+(plain?' bubble-text':'')+'">'+
    quote+transfer+media+voice+text+'</article>';
}
// Keep the paged archive read-only. The server independently selects history for each request.
function archiveControls(history){
  const t=voiceAddressText;
  if(history.rows.length===history.total)return '';
  const retry=history.failed?'<span role="alert">'+t('消息加载失败','Could not load messages')+'</span> ':'';
  const label=history.loading?t('正在加载…','Loading…'):history.failed?t('重试','Retry'):t('加载更早的消息','Load earlier messages');
  return '<div class="archive-paging">'+retry+'<button type="button" data-older'+(history.loading?' disabled':'')+'>'+label+'</button></div>';
}
function diaryNotice(entry){
  return '<button type="button" class="chat-diary-notice" data-open-character-diary="'+esc(entry.day)+'">'+
    voiceAddressText('对方更新了日记','They updated their diary')+'</button>';
}
function diaryMoment(entry,part){
  const stamp=part?.generatedAt;
  const time=typeof stamp==='number'?stamp:Date.parse(stamp);
  return Number.isFinite(new Date(time).getTime())?time:diaryTime(entry);
}
function chatSignedNotes(id){
  return notesEntries().filter(n=>n.authorRole===id&&n.authorName&&n.sourceTurn&&
    (n.source==='chat'||n.source==='idle')&&Number.isFinite(n.createdAt??n.updatedAt))
    .map(n=>({time:n.createdAt??n.updatedAt,id:n.id})).sort((a,b)=>a.time-b.time);
}
function signedNoteNotice(id){
  return '<button type="button" class="chat-diary-notice" data-open-signed-note="'+esc(id)+'">'+
    voiceAddressText('对方新建了备忘录','They created a note')+'</button>';
}
// Bubble actions address the original array, including when legacy message IDs collide.
function chatIndices(id){
  const indices=[];
  state.messages.forEach((message,index)=>{
    if(message.role===id&&visibleInChat(message))indices.push(index);
  });
  return indices;
}
function datedRow(message,html,info){
  if(!info?.short)return html;
  const time=message.createdAt;
  const {separator,divider,short}=info;
  const heading=separator?'<time class="archive-time" data-stamp="'+time+'" data-keep-language>'+esc(divider)+'</time>':'';
  return heading+'<div class="chat-time-row'+(message.author==='user'?' from-user':'')+'">'+html+
    '<time class="chat-sent-at" data-keep-language datetime="'+new Date(time).toISOString()+'">'+short+'</time></div>';
}
function timelineBubble(index,stamp){
  const message=state.messages[index];
  const html=renderBubble(message,index);
  return datedRow(message,html,html&&stamp?.(message.createdAt))+(message.mock?'<small data-chat-mock>模拟回复</small>':'');
}
function inlineHistory(history,rows,from,until,liveIndices){
  const {char,id}=history;
  const stamp=rows.length||liveIndices.length?archiveClock(systemLocale()):null;
  if(from===Infinity)return liveIndices.map(index=>timelineBubble(index,stamp)).join('');
  const events=[];
  const inRange=time=>time>=from&&time<until;
  function addDiary(time,entry){
    if(inRange(time))events.push({time,html:diaryNotice(entry)});
  }
  // Show the standard notice once per original writing time. Only the diary reader opens the text.
  for(const entry of orderedDiaries(char)){
    if(Array.isArray(entry.legacyEntries)&&entry.legacyEntries.length){
      for(const part of entry.legacyEntries)addDiary(diaryMoment(entry,part),entry);
    }else addDiary(diaryTime(entry),entry);
  }
  for(const {time,id:noteId} of chatSignedNotes(id)){
    if(inRange(time))events.push({time,html:signedNoteNotice(noteId)});
  }
  events.sort((a,b)=>a.time-b.time);
  let index=0,html='';
  function through(time){
    while(index<events.length&&events[index].time<=time)html+=events[index++].html;
  }
  // Bound grid layout to one page. Older insertions leave existing page heights intact.
  let count=0;
  for(const row of rows){
    if(count%100===0)html+='<div class="archive-block">';
    const m=row.profile;
    through(m.createdAt);
    const info=stamp(m.createdAt);
    html+=datedRow(m,archivedChatRow(row,char,info.label),info);
    if(++count%100===0||count===rows.length)html+='</div>';
  }
  for(const position of liveIndices){
    through(state.messages[position].createdAt);
    html+=timelineBubble(position,stamp);
  }
  through(Infinity);
  return html;
}
function historyThread(id,total){
  if(!archivedChat){
    const char=role(),controller=new AbortController();
    const history={id,char,total,controller,rows:[],start:Infinity,
      current:()=>archivedChat===history&&route.page==='chat'&&route.roleId===id&&role()===char&&legacyStore.archiveCount(id)===total,
      close(){controller.abort();if(archivedChat===history)archivedChat=undefined;}
    };
    archivedChat=history;
    void loadEarlierChat(history);
  }
  const h=archivedChat;
  return archiveControls(h)+inlineHistory(h,h.rows,h.start,Infinity,chatIndices(id))+
    '<span hidden data-archive-end></span>';
}
function loadEarlierChat(h){
  if(!h?.current()||h.total===h.rows.length)return;
  if(!h.request)h.request=fetchEarlierChat(h).finally(()=>{h.request=undefined;});
  return h.request;
}
async function fetchEarlierChat(h){
  h.loading=true;
  h.failed=false;
  const button=view.querySelector('#thread [data-older]');
  if(button)button.disabled=true;
  try{
    const {items,next}=await legacyStore.archivedMessages(h.id,h.after,h.controller.signal);
    if(!h.current())return;
    const remaining=h.total-h.rows.length-items.length;
    if(remaining<0||Boolean(next)!==(remaining>0))throw Error('invalid_archive_page');
    const thread=view.querySelector('#thread'),control=thread?.querySelector('.archive-paging');
    if(!control)return;
    const first=!h.rows.length,start=next?items[0].profile.createdAt:-Infinity;
    const html=inlineHistory(h,items,start,h.start,first?chatIndices(h.id):[]);
    const previous=control.nextElementSibling;
    const heading=!first&&previous?.querySelector('.archive-time');
    const anchor=heading?.nextElementSibling||previous;
    const follow=first&&(emptyArchive(thread)||thread.scrollHeight-thread.scrollTop-thread.clientHeight<32);
    const top=!follow&&anchor?.getBoundingClientRect().top;
    if(first){
      const end=thread.querySelector('[data-archive-end]');
      if(!end)return;
      const live=document.createRange();
      live.setStartAfter(control);
      live.setEndBefore(end);
      live.deleteContents();
    }
    h.rows=items.concat(h.rows);
    h.start=start;
    h.after=next;
    h.loading=false;
    control.outerHTML=archiveControls(h)+cachedPictures(html);
    // The first loaded row used to be a page boundary. Recheck it against its new predecessor.
    if(heading&&items.length){
      const stamp=archiveClock(systemLocale());
      stamp(items.at(-1).profile.createdAt);
      if(!stamp(Number(heading.dataset.stamp)).separator)heading.remove();
    }
    if(follow)thread.scrollTop=thread.scrollHeight;
    else if(anchor?.isConnected)thread.scrollTop+=anchor.getBoundingClientRect().top-top;
  }catch{
    if(!h.current())return;
    h.failed=true;
    h.loading=false;
    const control=view.querySelector('#thread .archive-paging');
    if(control)control.outerHTML=archiveControls(h);
  }
}
function emptyArchive(thread){
  return thread.firstElementChild?.nextElementSibling?.hasAttribute('data-archive-end')&&
    thread.lastElementChild?.matches('.chat-staged:empty')&&thread.childElementCount===3;
}
function historyDiagnostic(selection){
  if(!Number.isInteger(selection?.requestedTurns)||!Number.isInteger(selection.includedTurns))return '';
  const t=voiceAddressText;
  const reason={
    disabled:t('已关闭历史读取','History is off'),
    budget:t('输入预算不足，已跳过放不下的完整轮次','Input budget exhausted. Only complete turns fit.'),
    insufficient_history:selection.includedTurns?t('可用历史少于设置轮数','Fewer eligible turns than requested'):t('没有可用历史','No eligible history'),
    turn_limit:t('已达到设置轮数','Turn limit reached'),
    unverified_source:t('本轮无法核实对话来源','Conversation source could not be verified'),
    none:t('已带入设置范围内的全部轮次','All requested turns included')
  }[selection.historyReason];
  return '<div class="insight" data-history-diagnostic><b>'+t('本轮上下文','Conversation context')+'</b><p data-keep-language>'+
    t('设置轮数：','Requested turns: ')+selection.requestedTurns+' · '+t('实际带入：','Included turns: ')+selection.includedTurns+
    '<br>'+esc(reason||t('未记录原因','No reason recorded'))+
    (Number.isInteger(selection.inputBudgetTokens)?'<br>'+t('输入预算约 ','Estimated input budget: ')+selection.inputBudgetTokens+' tokens':'')+'</p></div>';
}
function chatInsights(){
  const r=role(), updates=r.chatInsights||{};
  const values=[
    ['当前的想法',updates.thought||'暂无'],
    ['怎么看你',updates.perspective||'暂无'],
    ['心愿',updates.wish||'暂无']
  ];
  const entry=orderedDiaries(r).at(-1);
  return '<section id="chatInsights" class="glass overflow-menu chat-insights" hidden>'+values.map(([label,text])=>'<div class="insight"><b>'+label+'</b><p data-keep-language>'+esc(text)+'</p></div>').join('')+
    historyDiagnostic(chatResults.get(route.roleId)?.detail?.selection)+
    '<div class="insight"><b>日程</b><p data-current-char-schedule data-keep-language>'+esc(currentCharacterSchedule(r))+'</p></div>'+
    (accountMode&&r.permissions?.[11]===true&&!hasDailyEntry(r,'schedule',localDay())?
      '<button type="button" class="soft daily-manual" data-write-schedule>'+voiceAddressText('生成今日日程','Generate today’s schedule')+'</button>':'')+
    (globalThis.SnowPhoneModelClient?.ownerBudget?'<button type="button" class="insight diary-menu" data-go="ownerBudget"><b>'+voiceAddressText('后台权限','Background permissions')+'</b></button>':'')+
    '<button type="button" class="insight diary-menu" data-mem="memory"><b>'+(systemLocale()==='en'?'Memory':'记忆中心')+'</b></button>'+
    '<button type="button" class="insight diary-menu" data-open-character-diary="'+esc(entry?.day||'')+'"><b>日记</b><p>'+esc(entry?.day||'暂无角色日记。')+'</p></button>'+dailyRetryButtons(r)+'</section>';
}
async function showChatSource(source,link){
    // Existing session links keep their object identity even when legacy ids collide.
    const unavailable=()=>phoneDialogs.alert(systemLocale()==='en'?'Original unavailable':'原消息不可定位');
    const id=source?.role??link?.role;
    if(source?!state.messages.includes(source):!accountMode||!link?.id||!legacyStore.hasEarlierMessages?.(id))return unavailable();
    await go('chat',id);
    if(route.page!=='chat'||route.roleId!==id)return;
    if(!source){
      const find=()=>state.messages.find(row=>row.role===id&&row.id===link.id);
      source=find();
      while(!source&&legacyStore.hasEarlierMessages?.(id)){
        try{await earlierMessages(id);}catch{return unavailable();}
        if(route.page!=='chat'||route.roleId!==id)return;
        source=find();
      }
      refreshChatThread(view.querySelector('#thread'));
    }
    if(!source||source.revoked)return unavailable();
    const bubble=locateLiveBubble(source);
    if(bubble){bubble.classList.add('source-flash');bubble.scrollIntoView({block:'nearest'});}
}
function orderedDiaries(char){
  return (char.chatDaily?.diaries||[]).filter(item=>typeof item.day==='string'&&/^\d{4}-\d\d-\d\d$/.test(item.day))
    .sort((a,b)=>a.day.localeCompare(b.day));
}
function diaryTime(entry){
  // Imported period diaries use Hong Kong time. Local backfills belong to the selected date.
  const end=Date.parse(entry.day+'T23:59:59.999'+(Array.isArray(entry.periods)?'+08:00':''));
  return Number.isFinite(end)?Math.min(end,entry.createdAt??end):entry.createdAt;
}
// Keep large, editable histories in the normal message store. Only render the
// most recent page initially. Source links can expand the window before scrolling.
let liveChatWindow;
function extendLiveChat(source){
  const thread=view.querySelector('#thread');
  if(!thread||route.page!=='chat'||liveChatWindow?.id!==route.roleId)return;
  const window=liveChatWindow;
  if(!source&&legacyStore.hasEarlierMessages?.(window.id)&&chatIndices(window.id).length<=window.limit){
    if(window.loading)return;
    window.loading=true;
    const height=thread.scrollHeight,top=thread.scrollTop;
    void earlierMessages(window.id).then(()=>{
      window.failed=false;
      window.limit+=100;
    }).catch(()=>{window.failed=true;}).finally(()=>{
      window.loading=false;
      if(window===liveChatWindow&&thread.isConnected&&route.roleId===window.id){
        refreshChatThread(thread);
        thread.scrollTop=top+thread.scrollHeight-height;
      }
    });
    return;
  }
  let limit=liveChatWindow.limit+100;
  if(source){
    const chat=messages(route.roleId);
    limit=chat.length-chat.indexOf(source);
  }
  if(limit<=liveChatWindow.limit)return;
  liveChatWindow.limit=limit;
  refreshChatThread(thread);
}
function locateLiveBubble(source,part){
  const find=()=>view.querySelector('#thread [data-bubble="'+state.messages.indexOf(source)+'"]'+(part===undefined?'':'[data-part="'+part+'"]'));
  if(!find())extendLiveChat(source);
  return find();
}
function chatTimeline(id){
  const hasPrevious=accountMode&&legacyStore.hasEarlierMessages?.(id);
  const total=accountMode&&!hasPrevious&&legacyStore.archiveCount?.(id);
  if(total)return historyThread(id,total);
  const entries=orderedDiaries(role());
  const indices=chatIndices(id);
  if(accountMode&&(hasPrevious||indices.length>100||entries.some(entry=>entry.legacyEntries?.length))){
    if(liveChatWindow?.id!==id)liveChatWindow={id,limit:100};
    const rows=indices.slice(-liveChatWindow.limit);
    const from=rows.length===indices.length?-Infinity:state.messages[rows[0]].createdAt;
    return archiveControls({...liveChatWindow,rows,total:indices.length+Number(!!hasPrevious)})+inlineHistory({id,char:role()},[],from,Infinity,rows);
  }
  const signed=chatSignedNotes(id);
  let next=0;
  function signedThrough(until){
    let html='';
    while(next<signed.length&&signed[next].time<=until){
      html+=signedNoteNotice(signed[next++].id);
    }
    return html;
  }
  let index=0,earlier='';
  while(index<entries.length&&diaryTime(entries[index])<state.messages[indices[0]]?.createdAt)index++;
  if(index>1){
    const label=systemLocale()==='en'?'Earlier diaries':'更早的日记';
    earlier='<details style="align-self:center;text-align:center"><summary class="chat-diary-notice">'+label+' ('+index+')</summary>'+
      entries.slice(0,index).map(entry=>'<div><button type="button" class="chat-diary-notice" data-open-character-diary="'+esc(entry.day)+'">'+esc(entry.day)+'</button></div>').join('')+'</details>';
  }else index=0;
  // Keep all source links and text in the DOM. Small grids let the browser skip layout
  // outside the viewport. The newest 50–99 bubbles always have their natural height.
  const size=50;
  const grouped=indices.length>size*2?Math.floor((indices.length-size)/size)*size:0;
  let html=earlier;
  const stamp=archiveClock?.(systemLocale());
  for(let i=0;i<indices.length;i++){
    const position=indices[i],message=state.messages[position];
    if(i<grouped&&i%size===0)html+='<div class="chat-history-block">';
    while(entries[index]&&diaryTime(entries[index])<=message.createdAt)html+=diaryNotice(entries[index++]);
    html+=signedThrough(message.createdAt)+timelineBubble(position,stamp);
    if(i<grouped&&(i+1)%size===0)html+='</div>';
  }
  return html+entries.slice(index).map(diaryNotice).join('')+signedThrough(Infinity);
}

function leaveStaleThread(){
  if(archivedChat&&!archivedChat.current())archivedChat.close();
  if(route.page!=='chat'||liveChatWindow?.id!==route.roleId)liveChatWindow=undefined;
}

  return {leaveStaleThread,chatQuoteDrafts,quoteUnavailable,withdrawnLabel,quoteText,liveQuoteSource,messageQuotes,
    draftQuotes,draftQuotesHTML,updateQuotes,addChatQuote,locateChatQuote,archivedQuoteMenu,
    readOnlyQuoteMenu,loadEarlierChat,emptyArchive,historyDiagnostic,chatInsights,
    showChatSource,orderedDiaries,extendLiveChat,chatTimeline,
    get archivedChat(){return archivedChat;}};
}
