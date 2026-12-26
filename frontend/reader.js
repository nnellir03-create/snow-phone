function createReader({legacyStore,state,pageWrites,reportSaveFailure,systemLocale,localizeUI,
    showTemporaryDialog,route,view,esc,pic,role,name,cachedPictures,avatar,headingAction,save,
    managedTasks,appToolText,requestGlobalText,textResponseLanguage,textRequestFailure,
    characterPersona,worldbookContext,updateRangeProgress,render,uuid}){
const bookText=(zh,en)=>systemLocale()==='en'?en:zh;
const bookActive=()=>route.page==='app'&&route.appName==='阅读';
const bookPrefs=()=>state.settings.bookReader??{size:18,leading:1.7,paper:'white'};
let bookShelf=null,bookCurrent=null,bookStatus='',bookImporting=false;
let bookFinishedTab=false;
const deletingBooks=new Set();
const bookIsFinished=book=>book.finished??(book.progress>=1);
function useBookStore(mode,action){
  if(mode!=='readwrite')return legacyStore.books(mode,action);
  return legacyStore.withSaveLock(()=>{
    if(legacyStore.readVersion().generation!==pageWrites.saveVersion?.generation){
      const error=new Error('The save was restored. Reload before editing the bookshelf.',{cause:'conflict'});
      reportSaveFailure(error);
      throw error;
    }
    return legacyStore.books(mode,action);
  });
}
async function loadBookShelf(){
  if(bookShelf)return;
  try{
    const records=await useBookStore('readonly',store=>store.getAll());
    const progress=new Map(records.filter(record=>record.readingState).map(record=>[record.id,record.readingState]));
    bookShelf=records.filter(record=>!record.readingState&&record.recordType!=='model-output')
      .map(book=>Object.assign(book,progress.get(bookProgressKey(book))))
      .sort((a,b)=>b.openedAt-a.openedAt);
  }
  catch{bookShelf=[];bookStatus=bookText('无法读取本地书架。','Could not read the local bookshelf.');}
  if(bookActive()&&!bookCurrent)render();
}
// A cover is optional. Keep the book even when the SQLite media store does
// not support its image type. Match the signatures in business/media-files.ts.
function imageSignature(head){
  if(head.startsWith('\xff\xd8\xff'))return 'image/jpeg';
  if(head.startsWith('\x89PNG\r\n\x1a\n')&&head.slice(12,16)==='IHDR')return 'image/png';
  if(/^GIF8[79]a/.test(head))return 'image/gif';
  if(head.startsWith('RIFF')&&head.slice(8,12)==='WEBP')return 'image/webp';
  return '';
}
async function canStoreBookCover(cover){
  const head=String.fromCharCode(...new Uint8Array(await cover.slice(0,16).arrayBuffer()));
  return !!cover.type&&imageSignature(head)===cover.type;
}
async function bookCover(ebook){
  try{
    const cover=await ebook.getCover?.();
    if(!cover?.size)return '';
    if(cover.size>8*1024*1024||!/^image\/(jpeg|png|gif|webp|avif|bmp|svg\+xml)$/i.test(cover.type)||
       (legacyStore.readBook&&!await canStoreBookCover(cover)))return null;
    return await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(cover);
    });
  }catch{return null;}
}
async function openEpub(file){
  const {makeBook}=await import(new URL('book-engine/foliate.mjs',location.href).href)
    .catch(()=>{throw Error('book_reader_unavailable');});
  return makeBook(file);
}
async function bookFileContent(file,format){
  if(format==='txt'){
    const bytes=await file.arrayBuffer();
    if(new Uint8Array(bytes,0,Math.min(2,bytes.byteLength)).join(',')==='255,254')return {text:new TextDecoder('utf-16le').decode(bytes)};
    if(new Uint8Array(bytes,0,Math.min(2,bytes.byteLength)).join(',')==='254,255')return {text:new TextDecoder('utf-16be').decode(bytes)};
    try{return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes)};}
    catch{return {text:new TextDecoder('gb18030').decode(bytes)};}
  }
  const ebook=await openEpub(file);
  const sections=[],chapters=[];
  let offset=0;
  try{
    for(const section of ebook.sections){
      if(section.linear==='no'||!section.createDocument)continue;
      const doc=await section.createDocument();
      const body=doc.body||doc.querySelector('body');
      if(!body)continue;
      for(const node of body.querySelectorAll('script,style,noscript,svg,iframe,object'))node.remove();
      for(const br of body.querySelectorAll('br'))br.after(doc.createTextNode('\n'));
      for(const block of body.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div'))block.after(doc.createTextNode('\n\n'));
      const chapter=body.textContent.replace(/\n[ \t]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
      if(chapter){
        const heading=body.querySelector('h1,h2,h3')?.textContent?.trim();
        if(heading)chapters.push({offset,title:heading.slice(0,200)});
        sections.push(chapter);
        offset+=chapter.length+2;
      }
    }
    const title=ebook.metadata?.title;
    return {title:typeof title==='string'?title:'',text:sections.join('\n\n'),chapters,cover:await bookCover(ebook)};
  }finally{ebook.destroy?.();}
}
async function importBook(file){
  if(!file||bookImporting)return;
  const format=file.name.split('.').at(-1).toLowerCase();
  if(!['txt','epub'].includes(format)||file.size>32*1024*1024){
    bookStatus=bookText('请选择 32 MB 以内的 TXT 或 EPUB。','Choose a TXT or EPUB up to 32 MB.');render();return;
  }
  bookImporting=true;bookStatus=bookText('正在导入…','Importing…');render();
  let saving=false;
  try{
    const {title,text,chapters=[],cover=''}=await bookFileContent(file,format);
    const content=text.replace(/\r\n?/g,'\n').trim();
    if(!content)throw Error('Empty book');
    const book={id:uuid(),title:title||file.name.replace(/\.[^.]+$/,''),format,text:content,chapters,cover:cover||'',anchor:0,progress:0,openedAt:Date.now(),charId:'',discussion:[]};
    saving=true;
    await useBookStore('readwrite',store=>store.put(book));
    if(bookShelf&&!bookShelf.some(item=>item.id===book.id))bookShelf.unshift(book);
    bookFinishedTab=false;
    bookStatus=cover===null?bookText('正文已导入，未导入封面。','Book imported without a cover.'):bookText('已导入。','Book imported.');
  }catch(error){
    if(error?.message==='book_reader_unavailable')bookStatus=bookText('无法加载 EPUB 阅读器。请刷新页面后重试。','The EPUB reader could not load. Refresh the page and try again.');
    else if(!saving)bookStatus=bookText('导入失败。请检查 TXT 或 EPUB 内是否有可读取的正文。','Import failed. Check that the TXT or EPUB contains readable text.');
    else bookStatus=bookText('无法确认书籍是否已保存。请刷新后检查书架。','Could not confirm the save. Refresh and check the bookshelf.');
  }
  finally{bookImporting=false;if(bookActive()&&!bookCurrent)render();}
}
function bookShelfRows(){
  const t=bookText;
  const books=bookShelf?.filter(item=>bookIsFinished(item)===bookFinishedTab);
  if(!books?.length)return '<p class="muted">'+(books?(bookFinishedTab?t('还没有读完的书。','No finished books yet.'):t('导入 TXT 或 EPUB 开始阅读。','Import a TXT or EPUB to start reading.')):t('正在读取书架…','Loading bookshelf…'))+'</p>';
  return books.map(item=>{
    const cover=legacyStore.readBook?pic(item.cover):esc(item.cover||'');
    return '<div class="book-shelf-row"><button type="button" class="book-shelf-delete" data-book="delete" data-book-id="'+esc(item.id)+'">'+t('删除','Delete')+'</button>'+
    '<button type="button" class="book-shelf-item" data-book="open" data-book-id="'+esc(item.id)+'">'+
    '<span class="book-cover">'+(cover?'<img src="'+cover+'" alt="" loading="lazy">':item.format.toUpperCase())+'</span><span><strong data-keep-language>'+esc(item.title)+'</strong><small>'+
    Math.round(item.progress*100)+'%</small></span><span aria-hidden="true">›</span></button></div>';
  }).join('');
}
function bookCharButton(char){
  return char?'<button type="button" class="book-char-button" data-book="char" aria-controls="bookChat" aria-expanded="false" aria-label="'+esc(name(char))+'">'+avatar(char)+'</button>':'';
}
function bookFinishLabel(book){
  return bookIsFinished(book)?bookText('移回正在读','Move to Reading'):bookText('标记为读完','Mark as finished');
}
function bookScreen(){
  const t=bookText,b=bookCurrent;
  if(!b){
    if(!bookShelf)queueMicrotask(loadBookShelf);
    return headingAction(t('阅读','Book'),'<button type="button" class="primary heading-end" data-book="import" '+(bookImporting?'disabled':'')+'>'+t('＋ 导入','＋ Import')+'</button>')+
      '<section class="book-shelf"><input type="file" hidden data-book-file accept=".epub,.txt,application/epub+zip,text/plain">'+
      '<div class="book-shelf-tabs" data-finished="'+bookFinishedTab+'" role="group" aria-label="'+t('阅读状态','Reading status')+'">'+
      '<button type="button" data-book="reading-tab" aria-pressed="'+!bookFinishedTab+'">'+t('正在读','Reading')+'</button>'+
      '<button type="button" data-book="finished-tab" aria-pressed="'+bookFinishedTab+'">'+t('读完','Finished')+'</button></div>'+
      '<small role="status">'+esc(bookStatus)+'</small>'+
      '<div class="book-shelf-list">'+bookShelfRows()+'</div></section>';
  }
  const char=state.roles.find(role=>role.id===b.charId);
  return headingAction('<span data-keep-language>'+esc(b.title)+'</span>','<div class="book-char-slot" '+(char?'':'hidden')+'>'+bookCharButton(char)+'</div><details class="book-menu heading-end"><summary aria-label="'+t('阅读菜单','Reading menu')+'">⋯</summary><div class="book-menu-items">'+
    '<button type="button" data-book="settings">'+t('阅读设置','Reading settings')+'</button>'+
    '<button type="button" data-book="invite">'+t('邀请共读','Invite to read together')+'</button>'+
    '<button type="button" data-book="discuss" '+(char?'':'hidden')+'>'+t('聊聊这段','Discuss this passage')+'</button>'+
    '<button type="button" data-book="finish">'+bookFinishLabel(b)+'</button>'+
    (b.format==='epub'&&!b.cover?'<button type="button" data-book="cover">'+t('从原 EPUB 读取封面','Read cover from original EPUB')+'</button>':'')+
    '</div></details>')+'<section class="book-reader"><aside class="book-chat" id="bookChat" hidden></aside><input type="file" hidden data-book-cover accept=".epub,application/epub+zip"><small data-book-cover-status role="status" hidden></small><small data-book-save-status role="status" hidden></small>'+
    '<div class="book-pages" tabindex="0" aria-label="'+t('书籍正文','Book text')+'"><div class="book-columns"><p data-keep-language></p></div></div>'+
    '<div class="book-reader-nav"><button type="button" class="soft" data-book="prev" aria-label="'+t('上一页','Previous page')+'">‹</button>'+
    '<input class="book-reader-progress" type="range" min="1" max="1" value="1" aria-label="'+t('跳至页码','Jump to page')+'"><small data-book-page role="status"></small>'+
    '<button type="button" class="soft" data-book="next" aria-label="'+t('下一页','Next page')+'">›</button></div></section>';
}
let bookPagination;
function renderBookView(){
  bookPagination?.observer.disconnect();
  view.classList.toggle('book-reading',Boolean(bookCurrent));
  view.innerHTML=cachedPictures(bookScreen());
  view.scrollTop=0;
  mountBookReader();
  localizeUI(view);
}
const bookProgressKey=book=>'progress:'+book.id;
function sharedBookForRole(id){
  return bookCurrent?.charId===id?bookCurrent:bookShelf?.find(item=>item.charId===id&&item.openedAt);
}
function sharedReadingContext(id,book=sharedBookForRole(id)){
  if(!book||deletingBooks.has(book.id))return;
  const chapter=book.chapters?.findLast(item=>item.offset<=book.anchor)?.title;
  return JSON.stringify({title:appToolText(book.title,60),
    ...(chapter?{chapter:appToolText(chapter,40)}:{})});
}
async function leaveReadingBubble(id,turnId,args,signal,guard,book=sharedBookForRole(id)){
  if(!book||deletingBooks.has(book.id))return {status:'unavailable'};
  const text=appToolText(args.text,160);
  if(!text)throw Error('invalid_tool_arguments');
  const key=bookProgressKey(book),title=appToolText(book.title,60);
  const operation='char-bubble:'+turnId;
  // Obtain the one-shot permit before opening IndexedDB. Recheck the target inside the transaction.
  if(guard.permit)await guard.permit();
  let outcome='unavailable',next;
  await useBookStore('readwrite',(store,tx)=>{
    const request=store.get(key);
    request.onsuccess=()=>{
      try{
        signal.throwIfAborted();
        const progress=request.result?.readingState;
        guard(progress,book);
        if(!progress||progress.charId!==id||deletingBooks.has(book.id))return;
        if(legacyStore.currentReading&&(book.charId!==id||book.anchor!==progress.anchor||book.openedAt!==progress.openedAt))
          throw Error('tool_state_conflict');
        const discussion=Array.isArray(progress.discussion)?progress.discussion:[];
        if(discussion.some(item=>item.operation===operation)){outcome='already_recorded';return;}
        next=[...discussion,{charId:id,anchor:progress.anchor,question:'',answer:text,at:Date.now(),operation,
          ...(legacyStore.currentReading&&{authorName:name(role())})}];
        store.put({id:key,readingState:{...progress,discussion:next}});
        outcome='ok';
      }catch{tx.abort();}
    };
    return request;
  });
  if(next){
    if(legacyStore.confirmBubble)await legacyStore.confirmBubble(book,operation,text);
    const current=bookShelf?.find(item=>item.id===book.id)??book;
    current.discussion=next;
  }
  return {status:outcome,title};
}
function saveCurrentBook(book,entry,valid){
  if(!bookShelf?.includes(book)||deletingBooks.has(book.id))return;
  let next;
  return useBookStore('readwrite',store=>{
    if(entry&&!valid())return;
    const {openedAt,anchor,progress,finished,charId,discussion}=book;
    if(entry)next=[...discussion,entry];
    const readingState={openedAt,anchor,progress,finished,charId};
    // A progress-only SQLite write must never replace the saved discussion.
    if(entry||!legacyStore.readBook)readingState.discussion=next??discussion;
    return store.put({id:bookProgressKey(book),readingState});
  }).then(()=>{
    if(entry&&!next)return false;
    if(entry)book.discussion=next;
    const status=view.querySelector('[data-book-save-status]');
    if(status&&book===bookCurrent)status.hidden=true;
    return true;
  }).catch(error=>{
    if(entry)return false;
    const message=SnowPhoneLegacyStore.failureKind(error)==='quota'
      ?bookText('存储配额不足，阅读记录未落盘。','Storage quota exceeded. Reading progress was not saved.')
      :bookText('阅读记录未落盘。','Reading progress was not saved.');
    const status=view.querySelector('[data-book-save-status]');
    if(status&&book===bookCurrent){status.textContent=message;status.hidden=false;}
    else bookStatus=message;
  });
}
function readingPassage(book,picked,pageStart,pageEnd){
  if(!picked?.excerpt||picked.anchor<pageStart||picked.anchor>=pageEnd)return null;
  const {anchor}=picked;
  const limit=book.chapters?.find(chapter=>chapter.offset>anchor)?.offset??book.text.length;
  const end=Math.min(pageEnd,limit,anchor+picked.excerpt.length,anchor+2400);
  const excerpt=book.text.slice(anchor,end);
  if(!excerpt.trim()||!picked.excerpt.startsWith(excerpt))return null;
  return {anchor,excerpt,start:anchor,end};
}
function mountBookReader(){
  bookPagination?.observer.disconnect();
  bookPagination=null;
  if(!bookActive()||!bookCurrent)return;
  const book=bookCurrent, pages=view.querySelector('.book-pages');
  const columns=pages.firstElementChild, paragraph=columns.firstElementChild, slider=view.querySelector('.book-reader-progress');
  const text=paragraph.appendChild(document.createTextNode(book.text));
  if(!text)return;
  const range=document.createRange();
  let extent=0,total=1,current=1,pointer,selection=null,vertical=false,scrollSave,layoutKey='';
  const selectedPassage=()=>{
    const selected=getSelection();
    if(!selected||selected.isCollapsed||!pages.contains(selected.anchorNode)||!pages.contains(selected.focusNode))return null;
    const excerpt=selected.toString(),selectedRange=selected.getRangeAt(0);
    return excerpt&&selectedRange.startContainer===text?{anchor:selectedRange.startOffset,excerpt}:null;
  };
  const pageAt=offset=>{
    const index=Math.min(text.length-1,Math.max(0,offset));
    range.setStart(text,index);range.setEnd(text,index+1);
    const box=range.getBoundingClientRect();
    const viewport=pages.getBoundingClientRect();
    return vertical?box.top-viewport.top+pages.scrollTop:box.left-viewport.left+pages.scrollLeft;
  };
  const anchorAt=position=>{
    let lo=0,hi=text.length-1;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(pageAt(mid)<position-.5)lo=mid+1;else hi=mid;
    }
    return lo;
  };
  const pageLabel=page=>{
    view.querySelector('[data-book-page]').textContent=page+' / '+total;
    updateRangeProgress(slider);
  };
  const updatePage=page=>{
    current=Math.max(1,Math.min(total,page));
    slider.value=current;pageLabel(current);
    view.querySelector('[data-book=prev]').disabled=current===1;
    view.querySelector('[data-book=next]').disabled=current===total;
  };
  const recordProgress=progress=>{
    if(progress>=1&&total>1&&!bookIsFinished(book)){
      book.finished=true;
      view.querySelector('[data-book="finish"]').textContent=bookFinishLabel(book);
    }
    book.progress=progress;
  };
  const go=page=>{
    if(!extent)return;
    updatePage(page);
    selection=null;
    if(vertical){
      pages.scrollTop=current===total?pages.scrollHeight:(current-1)*extent;
    }else{
      pages.scrollLeft=(current-1)*extent;
      book.anchor=anchorAt(pages.scrollLeft);
      recordProgress(total===1?book.progress:(current-1)/(total-1));
      saveCurrentBook(book);
    }
  };
  const layout=()=>{
    if(!pages.isConnected)return;
    const width=pages.clientWidth,height=pages.clientHeight;
    if(!width||!height)return;
    const prefs=bookPrefs();
    const key=[width,height,prefs.mode,prefs.size,prefs.leading,prefs.paper].join('|');
    if(key===layoutKey)return;
    layoutKey=key;
    const themes={white:['#fff','#18181b'],paper:['#f4ead5','#40352a'],night:['#202124','#eee']};
    const [paper,ink]=themes[prefs.paper]||themes.white;
    vertical=prefs.mode==='scroll';
    pages.classList.toggle('book-scroll',vertical);
    extent=vertical?height:width;
    pages.parentElement.style.setProperty('--book-paper',paper);pages.parentElement.style.setProperty('--book-ink',ink);
    columns.style.setProperty('--book-size',prefs.size+'px');columns.style.setProperty('--book-leading',prefs.leading);
    columns.style.width=width+'px';
    columns.style.columnWidth=width+'px';
    total=Math.max(1,vertical?Math.ceil(pages.scrollHeight/extent):Math.round(pages.scrollWidth/extent));
    slider.max=total;
    const position=pageAt(book.anchor);
    if(vertical){
      pages.scrollLeft=0;
      pages.scrollTop=position;
      updatePage(scrollPage());
    }else{
      pages.scrollTop=0;
      updatePage(Math.floor((position+.5)/extent)+1);
      pages.scrollLeft=(current-1)*extent;
    }
  };
  const scrollPage=()=>pages.scrollTop>=pages.scrollHeight-extent-1?total:Math.floor(pages.scrollTop/extent)+1;
  pages.addEventListener('scroll',()=>{
    if(!vertical||!pages.isConnected||!extent)return;
    updatePage(scrollPage());
    book.anchor=anchorAt(pages.scrollTop);
    recordProgress(total===1?book.progress:Math.min(1,pages.scrollTop/(pages.scrollHeight-extent)));
    clearTimeout(scrollSave);
    scrollSave=setTimeout(()=>saveCurrentBook(book),250);
  },{passive:true});
  const observer=new ResizeObserver(layout);
  observer.observe(pages);
  slider.addEventListener('input',()=>pageLabel(Number(slider.value)));
  slider.addEventListener('change',()=>go(Number(slider.value)));
  pages.addEventListener('keydown',event=>{
    if(vertical)return;
    if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
    event.preventDefault();go(current+(event.key==='ArrowLeft'?-1:1));
  });
  pages.addEventListener('pointerdown',event=>{pointer={x:event.clientX,y:event.clientY};});
  pages.addEventListener('pointercancel',()=>{pointer=null;});
  pages.addEventListener('pointerup',event=>{
    if(!pointer)return;
    const dx=event.clientX-pointer.x,dy=event.clientY-pointer.y;
    pointer=null;
    selection=selectedPassage();
    if(selection)return;
    if(!vertical&&Math.abs(dx)>42&&Math.abs(dx)>Math.abs(dy))go(current+(dx<0?1:-1));
  });
  bookPagination={observer,layout,turn:delta=>go(current+delta),rememberSelection:()=>{
    const picked=selectedPassage();
    if(picked)selection=picked;
  },passage:()=>{
    if(!extent)return null;
    const position=vertical?pages.scrollTop:pages.scrollLeft;
    const start=anchorAt(position),end=position+extent<(vertical?pages.scrollHeight:pages.scrollWidth)?anchorAt(position+extent):book.text.length;
    const picked=selectedPassage()||selection||{anchor:start,excerpt:book.text.slice(start,end)};
    return readingPassage(book,picked,start,end);
  }};
}
document.addEventListener('selectionchange',()=>bookPagination?.rememberSelection());
function bookDialog(title,markup,submit){
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog book-dialog';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML='<div class="row"><h2>'+esc(title)+'</h2><form method="dialog"><button class="soft" aria-label="'+bookText('关闭','Close')+'">×</button></form></div>'+markup;
  if(submit)dialog.querySelector('[data-book-form]').addEventListener('submit',event=>{
    event.preventDefault();submit(event.currentTarget,dialog);
  });
  showTemporaryDialog(dialog);
  return dialog;
}
async function bookAction(button){
  const t=bookText,b=bookCurrent;
  const menu=button.closest('.book-menu');
  if(menu)menu.open=false;
  switch(button.dataset.book){
    case 'reading-tab':
    case 'finished-tab':{
      bookFinishedTab=button.dataset.book==='finished-tab';
      const tabs=button.parentElement;
      tabs.dataset.finished=bookFinishedTab;
      for(const tab of tabs.querySelectorAll('button'))tab.setAttribute('aria-pressed',String(tab===button));
      view.querySelector('.book-shelf-list').innerHTML=cachedPictures(bookShelfRows());
      break;
    }
    case 'delete':{
      const book=bookShelf?.find(item=>item.id===button.dataset.bookId);
      if(!book||deletingBooks.has(book.id))return;
      bookDialog(t('删除书籍','Delete book'),'<p data-keep-language>'+esc(book.title)+'</p>'+
        '<p>'+t('这本书的阅读进度和共读记录也会删除。','Reading progress and discussions for this book will also be deleted.')+'</p>'+
        '<form data-book-form><p role="status"></p><button class="primary">'+t('确认删除','Delete book')+'</button></form>',async(form,dialog)=>{
          if(deletingBooks.has(book.id))return;
          deletingBooks.add(book.id);
          form.querySelector('button').disabled=true;
          try{
            await useBookStore('readwrite',store=>{
              store.delete(bookProgressKey(book));
              return store.delete(book.id);
            });
            bookShelf=bookShelf.filter(item=>item!==book);
            dialog.close();
            if(bookActive()&&!bookCurrent)view.querySelector('.book-shelf-list').innerHTML=cachedPictures(bookShelfRows());
          }catch{
            form.querySelector('[role=status]').textContent=t('删除失败，请重试。','Could not delete the book. Try again.');
            form.querySelector('button').disabled=false;
          }finally{deletingBooks.delete(book.id);}
        });
      break;
    }
    case 'finish':
      b.finished=!bookIsFinished(b);
      bookFinishedTab=b.finished;
      button.textContent=bookFinishLabel(b);
      saveCurrentBook(b);
      break;
    case 'char':{
      if(view.querySelector('#bookChat').hidden)showBookDiscussion(b);
      else closeBookDiscussion();
      break;
    }
    case 'import':view.querySelector('[data-book-file]')?.click();break;
    case 'cover':view.querySelector('[data-book-cover]')?.click();break;
    case 'open':{
      const found=bookShelf?.find(item=>item.id===button.dataset.bookId);
      if(!found)return;
      if(legacyStore.readBook&&found.text===undefined){
        const content=await legacyStore.readBook(found.id);
        if(!bookActive()||!bookShelf?.includes(found)||deletingBooks.has(found.id))return;
        Object.assign(found,content);
      }
      bookCurrent=found;found.openedAt=Date.now();saveCurrentBook(found);
      bookShelf.sort((a,b)=>b.openedAt-a.openedAt);renderBookView();break;
    }
    case 'prev':bookPagination?.turn(-1);break;
    case 'next':bookPagination?.turn(1);break;
    case 'settings':{
      const prefs=bookPrefs();
      bookDialog(t('阅读设置','Reading settings'),
        '<form data-book-form><label class="line">'+t('字号','Font size')+'<input name="size" type="range" min="12" max="36" value="'+prefs.size+'"></label>'+
        '<label class="line">'+t('行距','Line spacing')+'<input name="leading" type="range" min="1.2" max="2.5" step=".1" value="'+prefs.leading+'"></label>'+
        '<label class="line">'+t('背景','Background')+'<select name="paper">'+[['white',t('白色','White')],['paper',t('纸色','Paper')],['night',t('夜间','Night')]].map(([id,label])=>
          '<option value="'+id+'" '+(prefs.paper===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
        '<label class="line">'+t('阅读方式','Reading mode')+'<select name="mode"><option value="pages">'+t('左右翻页','Horizontal pages')+'</option><option value="scroll" '+(prefs.mode==='scroll'?'selected':'')+'>'+t('上下滚动','Vertical scrolling')+'</option></select></label>'+
        '<button class="primary">'+t('保存','Save')+'</button></form>',(form,dialog)=>{
          state.settings.bookReader={...prefs,size:form.elements.size.valueAsNumber,leading:form.elements.leading.valueAsNumber,paper:form.elements.paper.value,mode:form.elements.mode.value};
          save();bookPagination?.layout();dialog.close();
        });break;
    }
    case 'invite':{
      const dialog=bookDialog(t('邀请共读','Invite to read together'),'<div class="toys-character-options">'+state.roles.map(role=>
        '<button type="button" class="soft" aria-pressed="'+(role.id===b.charId)+'" data-book-char="'+esc(role.id)+'">'+avatar(role)+'<span data-keep-language>'+esc(name(role))+'</span></button>').join('')+'</div>');
      dialog.addEventListener('click',event=>{
        const option=event.target.closest('[data-book-char]');
        if(!option||bookCurrent!==b)return;
        b.charId=option.dataset.bookChar;
        dialog.close();
        view.querySelector('[data-book="discuss"]').hidden=false;
        const slot=view.querySelector('.book-char-slot');
        slot.innerHTML=bookCharButton(state.roles.find(role=>role.id===b.charId));
        slot.hidden=false;
        if(!view.querySelector('#bookChat').hidden)showBookDiscussion(b);
        slot.firstElementChild?.focus({preventScroll:true});
        setTimeout(()=>saveCurrentBook(b),0);
      });break;
    }
    case 'discuss':showBookDiscussion(b);break;
  }
}
function closeBookDiscussion(){
  view.querySelector('#bookChat').hidden=true;
  const avatarButton=view.querySelector('[data-book="char"]');
  avatarButton?.setAttribute('aria-expanded','false');
  avatarButton?.focus({preventScroll:true});
}
function showBookDiscussion(book){
  const t=bookText,char=state.roles.find(role=>role.id===book?.charId),panel=view.querySelector('#bookChat');
  if(!char||!panel)return;
  panel.hidden=false;
  view.querySelector('[data-book="char"]')?.setAttribute('aria-expanded','true');
  if(panel.dataset.charId===char.id)return;
  panel.dataset.charId=char.id;
  const charName=esc(name(char));
  panel.setAttribute('aria-label',t('共读讨论','Reading discussion'));
  panel.innerHTML='<div class="book-chat-header"><strong data-keep-language>'+charName+'</strong><small data-keep-language>'+esc(book.title)+'</small>'+
    '<button type="button" data-book="invite" aria-label="'+t('更换角色','Change companion')+'">⇆</button>'+
    '<button type="button" data-book-chat-close aria-label="'+t('收起共读','Close discussion')+'">×</button></div>'+
    '<div class="book-discussion" role="log"></div><p class="book-chat-hint">'+t('读到这里，想和 '+charName+' 说什么？','What would you like to tell '+charName+' about this passage?')+'</p>'+
    '<p role="status"></p><form class="book-chat-form"><input name="question" maxlength="800" required aria-label="'+t('共读消息','Discussion message')+
    '" placeholder="'+t('和 '+charName+' 聊聊…','Talk to '+charName+'…')+'"><button type="submit">'+t('发送','Send')+'</button></form>';
  const form=panel.querySelector('form'),log=panel.querySelector('[role=log]'),status=panel.querySelector('[role=status]'),send=form.querySelector('button');
  const history=()=>book.discussion.filter(item=>item.charId===char.id);
  const showReplies=()=>{
    log.innerHTML=history().slice(-12).map(item=>{
      const chapter=book.chapters?.findLast(ch=>ch.offset<=item.anchor)?.title;
      return '<article data-keep-language data-reading-anchor="'+esc(String(item.anchor))+'">'+
        (chapter?'<small>'+esc(chapter)+'</small>':'')+(item.question?'<p>'+esc(item.question)+'</p>':'')+
        '<b>'+(item.authorName?esc(item.authorName):charName)+'</b><p>'+esc(item.answer)+'</p></article>';
    }).join('');
    log.scrollTop=log.scrollHeight;
  };
  showReplies();
  panel.querySelector('[data-book-chat-close]').addEventListener('click',closeBookDiscussion);
  form.addEventListener('submit',async event=>{
      event.preventDefault();
      event.stopPropagation();
      const question=form.elements.question.value.trim(),passage=bookPagination?.passage();
      if(!question||send.disabled)return;
      if(!passage?.excerpt){status.textContent=t('当前没有可讨论的正文。','No passage is available to discuss.');return;}
      const {anchor,excerpt,start,end}=passage;
      const chapter=book.chapters?.findLast(chapter=>chapter.offset<=anchor)?.title;
      const owner=window.snowAccount?.signal;
      send.disabled=true;
      try{
        const recent=history().filter(item=>item.anchor>=start&&item.anchor<end).slice(-5);
        status.textContent=t('正在回复…','Replying…');
        const worldbook=worldbookContext('book',char.id,[...recent.flatMap(item=>[item.question,item.answer]),excerpt,question]);
        const answer=(await requestGlobalText('book-discussion',{
          current:{text:question},history:recent.flatMap(item=>[...(item.question?[{role:'user',text:item.question}]:[]),{role:'assistant',text:item.answer}])
            .filter(item=>item.text.length<=16000),
          persona:characterPersona(char),
          app:{book:book.title,chapter,excerpt,...textResponseLanguage()},
          ...(worldbook&&worldbook.length<=16000&&{worldbook})
        },AbortSignal.timeout(30000),undefined,{role:char.id})).trim();
        if(!answer)throw Error('Empty reply');
        const valid=()=>{
          if(document.hidden||!form.isConnected||bookCurrent!==book||book.charId!==char.id||deletingBooks.has(book.id)||
            panel.hidden||panel.dataset.charId!==char.id)return false;
          const current=bookPagination?.passage();
          return current?.anchor===anchor&&current.excerpt===excerpt;
        };
        // The original passage can still receive its reply after the reader closes.
        // Only update the visible form if it still shows that same passage.
        const current=managedTasks?()=>!owner?.aborted&&state.roles.includes(char)&&book.charId===char.id&&
          bookShelf?.includes(book)&&!deletingBooks.has(book.id)&&book.text.slice(anchor,anchor+excerpt.length)===excerpt:valid;
        if(!current())return;
        const saved=await saveCurrentBook(book,{anchor,charId:char.id,question,answer,authorName:name(char),at:Date.now()},current);
        if(!valid())return;
        if(!saved){
          status.textContent=t('保存未确认，请刷新后查看共读讨论。','Save not confirmed. Reload to check the discussion.');
          return;
        }
        showReplies();
        if(form.elements.question.value.trim()===question)form.reset();
        status.textContent='';
      }catch(error){status.textContent=textRequestFailure(error);}
      finally{send.disabled=false;}
    });
}
let bookShelfSwipe,bookSwipedRow;
view.addEventListener('pointerdown',event=>{
  const row=event.target.closest('.book-shelf-row');
  bookSwipedRow=null;
  bookShelfSwipe=row&&event.isPrimary&&event.button===0&&!event.target.closest('.book-shelf-delete')
    ?{row,id:event.pointerId,x:event.clientX,y:event.clientY}:null;
});
view.addEventListener('pointercancel',()=>{bookShelfSwipe=null;});
view.addEventListener('pointerup',event=>{
  const swipe=bookShelfSwipe;
  if(!swipe||swipe.id!==event.pointerId)return;
  bookShelfSwipe=null;
  const dx=event.clientX-swipe.x,dy=event.clientY-swipe.y;
  if(Math.abs(dx)<38||Math.abs(dx)<=Math.abs(dy)*1.3)return;
  view.querySelector('.book-shelf-row[data-revealed]')?.removeAttribute('data-revealed');
  swipe.row.toggleAttribute('data-revealed',dx<0);
  bookSwipedRow=swipe.row;
});
view.addEventListener('click',event=>{
  const row=event.target.closest('.book-shelf-row');
  if(row&&event.target.closest('.book-shelf-item')&&(row===bookSwipedRow||row.hasAttribute('data-revealed'))){
    if(row!==bookSwipedRow)row.removeAttribute('data-revealed');
    bookSwipedRow=null;
    event.stopImmediatePropagation();
    return;
  }
  const revealed=view.querySelector('.book-shelf-row[data-revealed]');
  if(revealed&&revealed!==row)revealed.removeAttribute('data-revealed');
},true);
view.addEventListener('click',event=>{
  const menu=view.querySelector('.book-menu[open]');
  if(menu&&!menu.contains(event.target))menu.open=false;
});
view.addEventListener('change',async event=>{
  if(!bookActive())return;
  if(event.target.hasAttribute('data-book-file')){importBook(event.target.files[0]);return;}
  if(!event.target.hasAttribute('data-book-cover'))return;
  const input=event.target,file=input.files[0],book=bookCurrent;
  if(!file||!book||input.disabled)return;
  input.disabled=true;
  const status=view.querySelector('[data-book-cover-status]');
  status.hidden=false;
  status.textContent=bookText('正在读取封面…','Reading cover…');
  let ebook;
  try{
    if(file.size>32*1024*1024||!/\.epub$/i.test(file.name))throw Error('Invalid EPUB');
    ebook=await openEpub(file);
    const cover=await bookCover(ebook);
    if(!cover)throw Error('No cover');
    book.cover=cover;
    await useBookStore('readwrite',store=>store.put(book));
    status.textContent=bookText('已保存封面。','Cover saved.');
    if(input.isConnected)view.querySelector('[data-book="cover"]')?.remove();
  }catch{status.textContent=bookText('无法读取或保存封面。请选择带封面的原 EPUB。','Could not read or save the cover. Choose the original EPUB with a cover.');}
  finally{ebook?.destroy?.();input.value='';input.disabled=false;}
});

function backBook(){
  if(!bookActive()||!bookCurrent)return false;
  bookCurrent=null;renderBookView();return true;
}

  return {backBook,bookActive,deletingBooks,useBookStore,imageSignature,bookScreen,renderBookView,
    bookProgressKey,sharedBookForRole,sharedReadingContext,leaveReadingBubble,mountBookReader,
    bookAction,get bookCurrent(){return bookCurrent;}};
}
