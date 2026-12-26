function createNotes({phoneDialogs,state,systemLocale,localizeUI,view,esc,headingAction,save,localDay,uiIcon,
    voiceAddressText,render,uuid}){
function notesEntries(source=state){
  if(Array.isArray(source.notes))return source.notes;
  const old=typeof source.note==='string'?source.note:'';
  return old.trim()?[{id:'legacy-note',body:old}]:[];
}
function noteSignature(row){
  return row?.authorRole&&row.authorName?'<span data-keep-language data-note-author>'+esc(row.authorName)+' · </span>':'';
}
function notesScreen(){
  const entries=notesEntries();
  return headingAction('备忘录','<button class="soft icon-key heading-end" type="button" data-action="toggleNotesSearch" aria-controls="notesSearch" aria-expanded="false" aria-label="搜索笔记">'+uiIcon('search')+'</button>')+
    '<div id="notesSearch" class="notes-search" hidden><input type="search" aria-label="搜索笔记" placeholder="搜索笔记"></div>'+
    '<ul class="notes-list">'+entries.map(note=>{
      const [first,...rest]=note.body.split(/\r?\n/);
      const date=note.updatedAt?new Date(note.updatedAt):null;
      const displayDate=date?(localDay(date)===localDay()?date.toLocaleTimeString(systemLocale(),{hour:'numeric',minute:'2-digit'}):date.toLocaleDateString(systemLocale(),{month:'short',day:'numeric'})):'';
      return '<li class="notes-row"><button type="button" class="notes-open" data-note-open="'+esc(note.id)+'">'+
        '<span class="notes-file">'+uiIcon('notesFile')+'</span><span class="notes-summary"><strong>'+esc(note.title||first)+'</strong>'+
        '<small>'+noteSignature(note)+esc(note.title?note.body:rest.join(' ').trim())+'</small></span>'+
        (displayDate?'<time datetime="'+date.toISOString()+'">'+esc(displayDate)+'</time>':'')+'</button>'+
        '<button type="button" class="notes-star" data-note-star="'+esc(note.id)+'" aria-pressed="'+Boolean(note.starred)+'" aria-label="收藏笔记">'+(note.starred?'★':'☆')+'</button></li>';
    }).join('')+'<li class="muted" id="notesEmpty"'+(entries.length?' hidden':'')+'>'+(entries.length?'没有匹配的笔记':'还没有笔记')+'</li></ul>'+
    '<button type="button" class="notes-add" data-action="newNote">＋ <span>新建笔记</span></button>';
}
function openNoteEditor(id,preview=false){
  const entry=id?notesEntries().find(note=>note.id===id):null;
  if(id&&!entry)return;
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog notes-editor';
  dialog.setAttribute('aria-labelledby','noteEditorTitle');
  const signatures=(entry?.signedAppends||[]).map(mark=>'<p data-keep-language data-note-append>'+
    noteSignature(mark)+esc(entry.body.slice(mark.start,mark.end))+'</p>').join('');
  dialog.innerHTML='<form><h2 id="noteEditorTitle">'+noteSignature(entry)+(entry?'编辑笔记':'新建笔记')+'</h2>'+
    signatures+'<label class="line"><span>笔记标题</span><input name="title" maxlength="120" value="'+esc(entry?.title||'')+'"></label>'+
    '<label class="line"><span>笔记正文</span><textarea name="body" maxlength="20000" required>'+esc(entry?.body||'')+'</textarea></label>'+
    '<div class="row"><button type="button" class="soft" data-note-cancel>取消</button><button class="primary">保存</button></div></form>';
  const form=dialog.querySelector('form');
  if(preview){
    dialog.querySelector('h2').innerHTML=noteSignature(entry)+voiceAddressText('已保存的备忘录','Saved note');
    form.elements.title.readOnly=true;
    form.elements.body.readOnly=true;
    form.querySelector('.primary').remove();
    const close=form.querySelector('[data-note-cancel]');
    close.textContent=voiceAddressText('关闭','Close');
    close.autofocus=true;
  }
  form.querySelector('[data-note-cancel]').addEventListener('click',()=>dialog.close());
  form.addEventListener('submit',event=>{
    event.preventDefault();
    event.stopPropagation();
    if(preview)return;
    const body=form.elements.body.value.trim();
    if(!body){form.elements.body.focus();return;}
    const record={...entry,id:entry?.id||uuid(),title:form.elements.title.value.trim(),body,updatedAt:Date.now()};
    if(entry?.signedAppends)record.signedAppends=entry.signedAppends.filter(mark=>
      body.slice(mark.start,mark.end)===entry.body.slice(mark.start,mark.end));
    state.notes=[record,...notesEntries().filter(note=>note.id!==record.id)];
    save();
    dialog.close();
    render();
    view.querySelector('[data-note-open="'+CSS.escape(record.id)+'"]')?.focus({preventScroll:true});
  });
  const viewport=window.visualViewport;
  const fit=()=>{
    if(viewport.scale!==1){
      dialog.style.removeProperty('--notes-viewport-top');
      dialog.style.removeProperty('--notes-viewport-height');
      return;
    }
    dialog.style.setProperty('--notes-viewport-top',viewport.offsetTop+'px');
    dialog.style.setProperty('--notes-viewport-height',viewport.height+'px');
  };
  dialog.addEventListener('close',()=>{
    viewport?.removeEventListener('resize',fit);
    viewport?.removeEventListener('scroll',fit);
    dialog.remove();
  },{once:true});
  document.body.append(dialog);
  localizeUI(dialog);
  if(viewport){
    fit();
    viewport.addEventListener('resize',fit);
    viewport.addEventListener('scroll',fit);
  }
  phoneDialogs.show(dialog);
}
function filterNotes(query){
  const term=query.trim().toLocaleLowerCase();
  let visible=0;
  for(const row of view.querySelectorAll('.notes-row')){
    const text=row.querySelector('.notes-summary').textContent.toLocaleLowerCase();
    row.hidden=!text.includes(term);
    if(!row.hidden)visible++;
  }
  view.querySelector('#notesEmpty').hidden=visible>0;
}
function clickNote(b,action){
  if(action==='newNote'||b.dataset.noteOpen){openNoteEditor(b.dataset.noteOpen);return;}
  if(action==='toggleNotesSearch'){
    const search=view.querySelector('#notesSearch');
    search.hidden=!search.hidden;
    b.setAttribute('aria-expanded',String(!search.hidden));
    const input=search.querySelector('input');
    if(search.hidden){input.value='';filterNotes('');}
    else input.focus();
    return;
  }
  if(b.dataset.noteStar){
    const notes=notesEntries();
    const entry=notes.find(note=>note.id===b.dataset.noteStar);
    if(entry){
      entry.starred=!entry.starred;
      state.notes=notes;
      save();
      b.setAttribute('aria-pressed',String(entry.starred));
      b.textContent=entry.starred?'★':'☆';
    }
    return;
  }
  return false;
}

  return {notesEntries,notesScreen,openNoteEditor,filterNotes,clickNote};
}
