function createChatExtras({legacyStore,sendingChat,state,pageWrites,systemLocale,systemText,route,view,pic,role,name,
    cachedPictures,infoBubble,save,settleWalletRecord,walletMoney,walletRollback,runWalletTask,
    walletDebit,amber,uiIcon,stickerImportHint,chatStaged,chatStagedBubbles,rolePosting,player,musicApp,commitAppToolFields,
    shop,toysApi,render,go,uuid,readImage,stageChatText,setChatExtras,showChatGifts,openVoiceCall,pending,replyToPrivateMessage}){
const imageCount=items=>(items||[]).reduce((sum,item)=>sum+(item.stickers?.length||0)+Number(!!item.attachment?.photo),0);
function openChatExtra(label){
  const status=document.querySelector('#extraStatus'), id=route.roleId;
  setChatExtras(view.querySelector('#extras'),false);
  status.replaceChildren();
  if(label==='位置'){showVirtualChatLocation(status,id);return;}
  if(label==='送礼'){showChatGifts(status,id);return;}
  if(label==='玩具'){toysApi.toys.charId=id;go('玩具');return;}
  if(label==='发起游戏'&&(amber||globalThis.SnowPhoneModelClient?.ownerBudget)){go('游戏大厅',id);return;}
  if(label==='商品推荐'){
    shop.roleId=id;
    shop.screen='home';
    shop.query='';
    shop.note='';
    go('购物');
    return;
  }
  if(label==='一起听歌'){
    const char=role();
    if(!char)return;
    if(player.musicInviteRole!==char.id){
      player.musicInviteRole=char.id;
      player.musicStatus=name(char)+' 已加入一起听';
    }
    musicApp.openPlayer();
    return;
  }
  const add=async(text,photo,kind)=>{
    if(photo&&(sendingChat.has(id)||pending.has(id)||route.page!=='chat'||route.roleId!==id)){
      status.textContent=systemText('请等待当前回复完成。');return;
    }
    const message={role:id,text,photo,kind,author:'user',createdAt:Date.now()};
    if(photo)Object.assign(message,{turnId:uuid(),visual:true,text:kind==='sticker'?'[Sticker]':'[Image]'});
    const input=view.querySelector('#chatForm [name=message]'),draft=input?.value;
    state.messages.push(message);
    if(photo)sendingChat.add(id);
    try{
      if(!await save()){state.messages=state.messages.filter(m=>m!==message);return;}
    }finally{if(photo)sendingChat.delete(id);}
    if(route.page!=='chat'||route.roleId!==id)return;
    if(photo)await replyToPrivateMessage(message);
    else render();
    const current=view.querySelector('#chatForm [name=message]');
    if(draft&&current&&!current.value&&route.roleId===id)current.value=draft;
  };
  if(label==='转账'){
    showChatTransfer(status,id);
    return;
  }
  if(label==='语音通话'){
    openVoiceCall(role());
    return;
  }
  if(label==='表情包'){
    const stickers=state.settings.stickers||[];
    if(!stickers.length)status.textContent=stickerImportHint();
    const tray=document.createElement('div');
    tray.className='chat-sticker-tray';
    for(const [index,src] of stickers.entries()){
      const choice=document.createElement('button');
      choice.type='button';
      choice.innerHTML=cachedPictures('<img alt="发送表情" src="'+pic(src)+'">');
      const label=state.settings.stickerNames?.[index];
      if(label){
        const caption=document.createElement('span');
        caption.textContent=label;
        choice.append(caption);
      }
      choice.addEventListener('click',()=>{
        const staged=chatStaged.get(id)?.at(-1);
        if(!staged){
          void add('',src,'sticker');
          return;
        }
        // Keep the sticker with its preceding staged bubble until the turn is submitted.
        if(imageCount(chatStaged.get(id))>=6){
          status.textContent=systemLocale()==='en'?'Up to 6 photos and stickers per turn.':'图片和表情包合计最多 6 张。';
          return;
        }
        (staged.stickers??=[]).push(index);
        status.replaceChildren();
        view.querySelector('.chat-staged').innerHTML=cachedPictures(chatStagedBubbles(id));
        const thread=view.querySelector('#thread');
        thread.scrollTop=thread.scrollHeight;
      });
      tray.append(choice);
    }
    if(stickers.length)status.append(tray);
    return;
  }
  if(['图片','拍摄','文件'].includes(label)){
    if(view.querySelector('#chatForm[data-reading],#chatForm[data-saving]'))return;
    const originForm=view.querySelector('#chatForm');
    const picker=document.createElement('input');
    picker.type='file';
    picker.multiple=label!=='拍摄';
    picker.hidden=true;
    picker.setAttribute('aria-label',label);
    picker.accept=label==='文件'?'.txt,.md,.pdf,.docx':'image/png,image/jpeg,image/webp,image/gif';
    if(label==='拍摄')picker.setAttribute('capture','environment');
    picker.addEventListener('change',async()=>{
      const files=Array.from(picker.files),form=view.querySelector('#chatForm'),session=globalThis.snowAccount?.signal;
      if(!files.length||!form||form!==originForm||form.dataset.reading||form.dataset.saving||sendingChat.has(id))return;
      const send=form.querySelector('[type=submit]'),en=systemLocale()==='en';
      const current=()=>form.isConnected&&route.page==='chat'&&route.roleId===id&&!session?.aborted;
      form.dataset.reading='true';
      const input=form.elements.message,wasReadOnly=input.readOnly;
      input.readOnly=true;
      if(send)send.disabled=true;
      status.textContent=en?'Reading attachment…':'正在读取附件…';
      try{
        const attachments=[];
        if(label==='文件'){
          if((chatStaged.get(id)||[]).filter(item=>item.attachment?.content).length+files.length>4)
            throw Error(en?'Up to 4 documents per turn.':'每次最多发送 4 份文档。');
          const {readDocument}=await import('./chat-document.js');
          for(const file of files){
            if(!current())return;
            attachments.push(await readDocument(file,en));
          }
        }else{
          const checkLimit=()=>{
            if(imageCount(chatStaged.get(id))+files.length>6)throw Error(en?'Up to 6 photos and stickers per turn.':'图片和表情包合计最多 6 张。');
          };
          checkLimit();
          for(const file of files){
            if(!current())return;
            const photo=await readImage(file);
            const image=new Image();
            image.src=photo;
            try{await image.decode();}catch{throw Error(en?'Unreadable image.':'图片为空或无法读取。');}
            attachments.push({photo});
          }
          checkLimit();
        }
        if(!current())return;
        delete form.dataset.reading;
        stageChatText(input);
        for(const attachment of attachments)stageChatText(input,attachment);
        status.replaceChildren();
      }catch(error){if(current())status.textContent=error.message;}
      finally{delete form.dataset.reading;input.readOnly=wasReadOnly;if(send)send.disabled=false;}
    });
    view.querySelector('[data-chat-file-picker]')?.remove();
    picker.dataset.chatFilePicker='';
    view.append(picker);
    picker.addEventListener('cancel',()=>picker.remove(),{once:true});
    picker.addEventListener('change',()=>picker.remove(),{once:true});
    picker.click();
    return;
  }
  status.textContent=label+' · 功能预览，服务待接入。';
}
function showVirtualChatLocation(container,recipientId){
  const t=(zh,en)=>systemLocale()==='en'?en:zh;
  container.innerHTML='<form id="virtualLocationForm" class="chat-virtual-location"><header>'+
    '<span class="virtual-location-icon">'+uiIcon('extraPin')+'</span><div><strong>'+
    t('分享当前位置','Share current location')+'</strong></div>'+
    infoBubble(t('位置名称由你填写。','The location uses the place name you enter.'))+'</header>'+
    '<label class="chat-virtual-location-field">'+t('位置名称','Place name')+'<span><input name="place" maxlength="40" autocomplete="off" required placeholder="'+
    t('例如：湖边长椅','e.g. A bench by the lake')+'"><output>0/40</output></span></label>'+
    '<button type="submit" class="primary" disabled>'+t('发送位置','Send location')+'</button></form>';
  const form=container.firstElementChild,field=form.elements.place;
  const count=form.querySelector('output'),button=form.querySelector('button');
  field.addEventListener('input',()=>{
    count.textContent=field.value.length+'/40';
    button.disabled=!field.value.trim();
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const locationName=field.value.trim();
    if(!locationName||locationName.length>40||route.page!=='chat'||route.roleId!==recipientId)return;
    state.messages.push({role:recipientId,author:'user',createdAt:Date.now(),kind:'virtualLocation',locationName,
      text:t('虚拟位置','Virtual location')+' · '+locationName});
    if(!await save()){state.messages.pop();return;}
    render();
  });
}
function chatTransferCents(value){
  const amount=value.normalize('NFKC').trim().replace(',','.');
  if(!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amount))return 0;
  const [whole,fraction='']=amount.split('.');
  const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  return Number.isSafeInteger(cents)?cents:0;
}
async function giveSimulatedGift(id,turnId,args,signal,guard=()=>signal.throwIfAborted()){
  if(typeof turnId!=='string'||!turnId||!Number.isSafeInteger(args.cents)||args.cents<1||args.cents>100000||
    Object.keys(args).some(key=>!['cents','note'].includes(key))||
    (args.note!==undefined&&(typeof args.note!=='string'||args.note.length>48)))throw Error('invalid_tool_arguments');
  signal.throwIfAborted();
  if(pageWrites.outstandingSaves||pageWrites.pendingStateSave)throw Error('tool_state_conflict');
  legacyStore.requireVersion(pageWrites.saveVersion);
  const sender=state.roles.find(char=>char.id===id);
  if(!sender)throw Error('tool_permission_denied');
  const transferId='char-gift:'+id+':'+turnId;
  const entryId='transfer:'+transferId;
  const old=state.wallet?.ledger.find(entry=>entry.id===entryId);
  if(old){
    globalThis.SnowPhoneModelClient?.clearConfirmedReceipts?.();
    return {status:'already_recorded',cents:old.cents};
  }
  const createdAt=Date.now(),text=systemText('转账')+' · '+walletMoney(args.cents);
  const wallet=settleWalletRecord(state.wallet?structuredClone(state.wallet):undefined,new Date(createdAt));
  const entry={id:entryId,kind:'transfer',title:text+' · '+name(sender),cents:args.cents,createdAt,roleFunds:rolePosting(id,-args.cents)};
  const message={role:id,author:'char',kind:'transfer',text,transferId,transferCents:args.cents,transferNote:args.note?.trim(),createdAt};
  wallet.ledger.push(entry);
  await commitAppToolFields({wallet,messages:[...state.messages,message]},guard);
  return {status:'ok',cents:args.cents};
}
function showChatTransfer(container,recipientId){
  const t=(zh,en)=>systemLocale()==='en'?en:zh;
  container.innerHTML='<form id="chatTransfer" class="chat-transfer" aria-label="'+t('转账','Transfer')+'">'+
    '<label for="chatTransferAmount">'+t('转账金额','Transfer amount')+'</label>'+
    '<div class="chat-transfer-amount"><span aria-hidden="true">¥</span><input id="chatTransferAmount" name="amount" inputmode="decimal" maxlength="18" placeholder="0.00" autocomplete="off"></div>'+
    '<input class="chat-transfer-note" name="note" maxlength="120" aria-label="'+t('添加转账说明','Add a transfer note')+'" placeholder="'+t('添加转账说明','Add a transfer note')+'">'+
    '<p role="status"></p><button type="submit" class="primary">'+t('确认转账','Confirm transfer')+'</button></form>';
  const form=container.firstElementChild,{amount,note}=form.elements;
  const confirm=form.querySelector('button'),status=form.querySelector('[role=status]');
  amount.addEventListener('input',()=>{status.textContent='';});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    // The delegated submit fallback would start a second save before the wallet lock is acquired.
    event.stopPropagation();
    const cents=chatTransferCents(amount.value),description=note.value.trim();
    if(confirm.disabled)return;
    if(!cents){
      status.textContent=t('请输入大于 0、最多两位小数的金额。','Enter an amount above zero with up to two decimal places.');
      return;
    }
    confirm.disabled=true;
    amount.readOnly=note.readOnly=true;
    try{
      await runWalletTask(async()=>{
        const recipient=state.roles.find(char=>char.id===recipientId);
        if(!recipient){
          status.textContent=t('找不到收款角色。','The recipient could not be found.');
          return;
        }
        const rollback=walletRollback(),createdAt=Date.now();
        const text=t('转账','Transfer')+' · '+walletMoney(cents);
        const transferId=uuid();
        if(!walletDebit(transferId,'transfer',text+' · '+name(recipient),cents,createdAt)){
          rollback();
          status.textContent=t('钱包余额不足。','Insufficient wallet balance.');
          return;
        }
        state.wallet.ledger.at(-1).roleFunds=rolePosting(recipientId,cents);
        state.messages.push({role:recipientId,text:text+(description?'\n'+description:''),kind:'transfer',
          transferId,transferCents:cents,transferNote:description,author:'user',createdAt});
        if(!await save()){
          rollback();
          state.messages.pop();
          status.textContent=t('转账未保存，请重试。','The transfer could not be saved. Try again.');
          return;
        }
        if(route.page==='chat'&&route.roleId===recipientId)render();
      });
    }finally{amount.readOnly=note.readOnly=false;confirm.disabled=false;}
  });
}

  return {openChatExtra,giveSimulatedGift};
}
