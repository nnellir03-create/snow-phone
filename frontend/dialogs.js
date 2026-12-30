// Shared by the phone and its archive recovery screen.
globalThis.SnowPhoneDialogs=(()=>{
  const opened=new WeakMap();
  let sequence=0;
  function top(){
    let last=null;
    for(const dialog of document.querySelectorAll('dialog[open]')){
      if(!last||opened.get(dialog)>opened.get(last))last=dialog;
    }
    return last;
  }
  function value(field){
    if(field.type==='checkbox'||field.type==='radio')return field.checked;
    if(field.type==='file')return field.files[0];
    if(field.isContentEditable)return field.textContent;
    return field.value;
  }
  const fields='input:not([type=hidden]):not([type=search]),textarea,select,[contenteditable=true]';
  function show(dialog){
    const initial=new Map();
    const remember=field=>{
      if(field.matches(fields)&&!initial.has(field))initial.set(field,value(field));
    };
    dialog.querySelectorAll(fields).forEach(remember);
    const lifetime=new AbortController();
    const options={capture:true,signal:lifetime.signal};
    // Some editors (e.g. a message body) are added after opening the sheet.
    for(const type of ['focusin','pointerdown','beforeinput']){
      dialog.addEventListener(type,event=>remember(event.target),options);
    }
    let discard=false;
    dialog.addEventListener('cancel',event=>{
      if(discard)return;
      if(![...initial].some(([field,original])=>dialog.contains(field)&&!field.readOnly&&value(field)!==original))return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const en=document.documentElement.lang==='en';
      void question('confirm',en?'Discard unsaved changes?':'放弃未保存的修改？',en?'Discard':'放弃修改').then(yes=>{
        if(!yes||!dialog.open||!dialog.isConnected||dialog!==top())return;
        discard=true;
        dismiss(dialog);
        discard=false;
      });
    },options);
    dialog.addEventListener('close',()=>lifetime.abort(),{once:true});
    opened.set(dialog,++sequence);
    dialog.showModal();
  }
  function dismiss(dialog=top()){
    if(!dialog?.open)return;
    // Dispatch one cancellable event, including for nested dialogs and older WebViews.
    if(dialog.dispatchEvent(new Event('cancel',{cancelable:true}))&&dialog.open)dialog.close();
  }
  function question(type,text,acceptLabel){
    const en=document.documentElement.lang==='en';
    const dialog=document.createElement('dialog');
    dialog.className='message-dialog phone-question';
    dialog.dataset.phoneQuestion=type;
    dialog.setAttribute('data-keep-language','');
    const form=document.createElement('form');
    form.method='dialog';
    const message=document.createElement('p');
    message.id='phone-question-'+(sequence+1);
    message.textContent=text;
    dialog.setAttribute('aria-labelledby',message.id);
    form.append(message);
    const input=document.createElement('input');
    if(type==='prompt'){
      input.setAttribute('aria-labelledby',message.id);
      input.autofocus=true;
      form.append(input);
    }
    const row=document.createElement('div');
    row.className='row';
    function action(value,label,style){
      const button=document.createElement('button');
      button.value=value;
      button.className=style;
      button.textContent=label;
      row.append(button);
    }
    if(type!=='alert')action('cancel',en?'Cancel':'取消','soft');
    action('accept',acceptLabel||(en?'OK':'确定'),'primary');
    form.append(row);
    dialog.append(form);
    document.body.append(dialog);
    return new Promise(resolve=>{
      dialog.addEventListener('close',()=>{
        const yes=dialog.returnValue==='accept';
        dialog.remove();
        resolve(type==='prompt'?(yes?input.value:null):yes);
      },{once:true});
      show(dialog);
    });
  }
  document.addEventListener('click',event=>{
    const dialog=event.target;
    if(!(dialog instanceof HTMLDialogElement)||!dialog.open)return;
    const box=dialog.getBoundingClientRect();
    if(event.clientX>=box.left&&event.clientX<=box.right&&event.clientY>=box.top&&event.clientY<=box.bottom)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    dismiss(dialog);
  },true);
  return {show,dismiss,top,alert:text=>question('alert',text),confirm:(text,label)=>question('confirm',text,label),
    prompt:text=>question('prompt',text)};
})();
