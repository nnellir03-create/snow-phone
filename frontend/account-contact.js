function createAccountContact({acceptHeart,collapseHeart,replyContext,applyChatQuotes,completeCharMedia,charMediaEnabled,uuid,state,pageWrites,accountMode,barPending,habitsApi,pendingHabitWakeup,senseContact,
    flushHabitWakeup,parseCharacterSchedule,requestCharacterDaily,toolBindingApi,
    appToolGranted,chatJobs,modelClient,declinesGarden,showIncomingMessage,coreModelRequest,
    commitAppToolFields,notesEntries,refreshRecoveredChat,
    render,mayOfferAgentCall,showAgentVoiceCall}){
let checkingContact=false,contactAgain;
async function commitAccountContact(char,{message,note,care,daily,following=[],media,sticker},current,canAct,signal,onDailyCommit,wake){
  const id=char.id;
  const turn=message.id;
  if(typeof turn!=='string'||!turn||message.role!==id||message.author!=='char'||message.kind!=='proactive'||
     message.revoked||!Number.isSafeInteger(message.createdAt)||typeof message.text!=='string'||!message.text.trim()||
     [note,care,daily].filter(value=>value!==undefined).length>1)throw Error('invalid_contact');
  const guard=()=>{
    if(!current()||state.messages.some(m=>m.id===turn))throw Error('tool_state_conflict');
    if(daily!==undefined){
      const inline=daily&&Object.hasOwn(daily,'text');
      if(!daily||!['schedule','diary'].includes(daily.kind)||typeof daily.day!=='string'||Object.keys(daily).length!==(inline?3:2)||
        inline&&(typeof daily.text!=='string'||!daily.text.trim()||daily.text.length>1800||daily.kind==='schedule'&&!parseCharacterSchedule(daily.text))||
        !canAct('character.schedule.read')||state.roles.find(r=>r.id===id)?.permissions?.[daily.kind==='schedule'?11:12]!==true)
        throw Error('tool_permission_denied');
      return;
    }
    if(care!==undefined)throw Error('invalid_contact');
    if(note===undefined)return;
    if(!canAct('notes.read'))throw Error('tool_permission_denied');
    const recent=state.messages.filter(m=>m.role===id&&(m.author==='user'||m.author==='char')).slice(-12)
      .filter(m=>m.kind!=='amber'&&typeof m.text==='string'&&m.text);
    const latest=recent.at(-1);
    if(latest?.author!=='user'||latest.revoked||recent.some(m=>m.author==='user'&&!m.revoked&&(
       declinesGarden(m.text.replace(/(?:[别別]|不[要想])(?:[又再]?忘)/gu,' '))||
       /不[记記存写寫]|算了|不必|不可以|不希望|不允许|停止|\bno more\b|no notes?|between us|api[ _-]?key|密钥|口令/i.test(m.text))))
      throw Error('tool_permission_denied');
  };
  guard.source={role:id,permissions:wake.sense?[0,14]:[0]};
  // Finish an unrelated local write before taking the messages and notes for this delivery.
  // A changed conversation, permission or contact source still invalidates the response.
  await pageWrites.waitForSaves(signal);
  guard();
  if(daily&&Object.hasOwn(daily,'text')){
    guard.onDailyCommit=onDailyCommit;
    let failure;
    guard.onSaveError=error=>{failure=error;};
    const result=await requestCharacterDaily(char,daily.kind,daily.day,'mcp',guard,signal,false,new Date(),daily);
    if(result.status!=='saved'||result.created!==true)throw failure||Error('daily_not_confirmed');
    await pageWrites.waitForSaves(signal);
    guard();
  }
  const format=replyContext.delivery();
  if(!Array.isArray(following)||following.length>=format.limit||message.text.length>16000||
     following.some(text=>typeof text!=='string'||!text.trim()||text.length>16000))throw Error('invalid_contact');
  const replies=[message,...following.map((text,index)=>({id:uuid(),role:id,author:'char',kind:'proactive',
    text,createdAt:message.createdAt+index+1}))];
  if(following.length)for(const reply of replies)reply.deliveryId=turn;
  applyChatQuotes(replies,undefined,sticker);
  const source=media&&Number.isSafeInteger(media.bubbleIndex)?replies[media.bubbleIndex]:undefined;
  if(source&&format.media.includes(media.kind)&&charMediaEnabled(media.kind)){
    source.charMedia={wake,kind:media.kind,description:media.description,id:uuid(),status:'pending',selectedAt:Date.now()};
  }
  const fields={messages:[...state.messages,...replies]};
  if(note!==undefined){
    const rows=notesEntries();
    if(!note||note.id!==turn||note.sourceTurn!==turn||note.source!=='idle'||note.authorRole!==id||
       typeof note.authorName!=='string'||!note.authorName.trim()||typeof note.title!=='string'||!note.title.trim()||note.title.length>120||
       typeof note.body!=='string'||!note.body.trim()||note.body.length>400||
       !Number.isSafeInteger(note.createdAt)||!Number.isSafeInteger(note.updatedAt)||
       rows.some(n=>n.id===turn||n.authorRole===id&&n.sourceTurn===turn))throw Error('invalid_contact_note');
    fields.notes=[note,...rows];
  }
  await commitAppToolFields(fields,guard);
  return {replies,source:source?.charMedia?source:undefined};
}
async function checkAccountContact({scheduled=false,since=0,tasks}={}){
  // Activation checks need a visible page. Scheduled activity survives a tab switch.
  const eligible=()=>state.settings.toggle0||scheduled&&tasks?.some(task=>task.autonomous);
  if(!accountMode||!eligible()||!navigator.onLine||(!scheduled&&document.hidden))return;
  const session=window.snowAccount.signal;
  if(session.aborted)return;
  if(checkingContact){
    if(scheduled||!contactAgain)contactAgain={scheduled,since,tasks};
    return;
  }
  checkingContact=true;
  const network=new AbortController();
  const signal=AbortSignal.any([session,network.signal]);
  const stop=()=>network.abort();
  window.addEventListener('offline',stop);
  try{
    const roles=[...state.roles];
    let position=0;
    async function consume(){
      while(position<roles.length){
        const char=roles[position++];
        if(signal.aborted||!eligible())break;
      const enabled=()=>state.settings.toggle0||scheduled&&tasks?.some(task=>task.role===char.id&&task.autonomous);
      if(!enabled())continue;
      if(char.permissions?.[0]!==true||barPending.has(char.id)||chatJobs.has(char.id))continue;
      if(habitsApi.habitWakeJob===char.id)continue;
      const now=Date.now();
      const due=kind=>tasks?.some(task=>task.role===char.id&&task.kind===kind);
      if(tasks&&!due('sense')&&!due('idle'))continue;
      if(!tasks&&pendingHabitWakeup(now,since)?.char===char){
        void flushHabitWakeup(now,since);
        continue;
      }
      const delivered=new Set();
      const latestTimedText=()=>state.messages.findLast(m=>!delivered.has(m)&&m.role===char.id&&(m.author==='user'||m.author==='char')&&
        !m.revoked&&typeof m.text==='string'&&m.text&&Number.isSafeInteger(m.createdAt));
      const last=latestTimedText();
      const hadSense=char.permissions?.[14]===true&&(!tasks||due('sense')),hadTime=state.settings.behavior2===true;
      const allowed=()=>!signal.aborted&&!chatJobs.has(char.id)&&!barPending.has(char.id)&&enabled()&&char.permissions?.[0]===true&&
        (!hadTime||state.settings.behavior2===true)&&
        state.roles.includes(char)&&latestTimedText()===last;
      const id=char.id,permissions=char.permissions;
      const generation=pageWrites.saveVersion?.generation;
      const actionProfile=(grants=char.permissions)=>JSON.stringify([state.user,char.name,char.nickname,char.gender,char.personality,char.bs,char.relation,char.prompt,grants]);
      const profile=actionProfile();
      let dailySource=char.chatDaily;
      const mcp=modelClient().accountTools,proactiveActions=mcp&&state.settings.behavior4===true;
      const reference=toolBindingApi.appToolBinding?.roleRef===id?toolBindingApi.appToolBinding:undefined;
      const canAct=scope=>proactiveActions&&modelClient().accountTools&&state.settings.behavior4===true&&
        char.chatDaily===dailySource&&
        (!reference||reference===toolBindingApi.appToolBinding)&&
        (toolBindingApi.appToolBinding?.roleRef!==id||!toolBindingApi.appToolPending&&appToolGranted.get(scope)>Date.now());
      // Snapshot the role's local conversation before either trigger. A reply may
      // arrive after the server's own validation but before the page saves it.
      const contactState=()=>JSON.stringify([replyContext.delivery(),replyContext.stickerCatalog(false),state.settings.interval,state.settings.language,state.settings.behavior2===true,
        state.messages.filter(m=>!delivered.has(m)&&m.role===id&&(m.author==='user'||m.author==='char')).slice(-12)
          .map(m=>[m.id,m.author,m.createdAt,m.revoked,m.text])]);
      const before=contactState();
      // An idle reply can still depend on a device read. Accept a single revoked
      // sense grant only when the server confirms that no reading was used.
      const currentFor=(sense,result)=>()=>allowed()&&navigator.onLine&&char.id===id&&
        (char.permissions===permissions&&profile===actionProfile()||
         tasks&&!sense&&hadSense&&result.senseUsed===false&&char.permissions?.[14]===false&&
         profile===actionProfile({...char.permissions,14:true}))&&
        pageWrites.saveVersion?.generation===generation&&contactState()===before;
      const catalog=replyContext.stickerCatalog(false);
      const format={...replyContext.delivery(),...(catalog&&{stickers:JSON.parse(catalog)})};
      const body={role:id,format,zone:Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(mcp&&{mcp:true,inlineGeneration:true,...(proactiveActions&&{proactiveActions:true}),...(mayOfferAgentCall(id)&&{voiceCall:true})})};
      const requestSignal=()=>AbortSignal.any([signal,AbortSignal.timeout(45000)]);
      try{
        habitsApi.contactJobRoles?.add(id);
        const idle=tasks?due('idle'):last&&now-last.createdAt>=Math.max(1,Number(state.settings.interval)||60)*60000;
        const requests=[];
        // A legacy activation has no server-confirmed due list. Let it probe
        // for observations before attempting a clock slot inferred on the page.
        const observation=hadSense&&senseContact(tasks?{...body,independent:true}:body,requestSignal(),since);
        if(observation)requests.push(observation.then(result=>({sense:true,result})));
        if(idle&&(tasks||!observation||!(await observation.catch(()=>undefined))?.handled))requests.push(coreModelRequest('/account-wake',{method:'POST',
          body:{...body,...tasks&&hadSense&&{independent:true},...since&&{openedAt:window.snowAccount.openedAt??since}},signal:requestSignal()}).then(result=>({sense:false,result})));
        // Start both reads together. Serialize only the page writes, in arrival
        // order, so a slow or failed request cannot block the other reply.
        const pending=new Map(requests.map((request,key)=>[key,request.then(
          value=>({key,...value}),()=>({key}))]));
        while(pending.size){
          const {key,result,sense}=await Promise.race(pending.values());
          pending.delete(key);
          if(!result)continue;
          const current=currentFor(sense,result);
          if(!current()||sense&&(!result.handled||char.permissions?.[14]!==true)){
            if(result.message?.id){
              globalThis.snowAccount?.confirmTurn?.(result.message.id);
              void modelClient().billResult?.(result.message.id,'discarded');
            }
            continue;
          }
          acceptHeart?.(id,result.heart,tasks?.some(task=>task.role===id&&task.autonomous));
          if(!result.message)continue;
          if(result.voiceCall===true)result.message.voiceCall=true;
          // An inline daily write may replace only its own daily source.
          const wake={sense:sense||result.senseUsed===true,autonomous:!!tasks?.some(task=>task.role===id&&task.autonomous)};
          let committed;
          try{committed=await commitAccountContact(char,result,current,canAct,signal,()=>{dailySource=char.chatDaily;},wake);}
          catch(error){void modelClient().billResult?.(result.message.id,'save_failed',error);continue;}
          const {source,replies}=committed;
          for(const reply of replies)delivered.add(reply);
          globalThis.snowAccount?.confirmTurn?.(result.message.id);
          void modelClient().billResult?.(result.message.id,'saved');
          collapseHeart?.(id,result.message.createdAt);
          showIncomingMessage(result.message);
          if(source&&enabled()&&char.permissions?.[0]===true&&state.roles.includes(char)){
            const permitted=()=>enabled()&&char.permissions?.[0]===true&&state.roles.includes(char)&&
              !source.revoked&&(!wake.sense||char.permissions?.[14]===true);
            void completeCharMedia(source,char,AbortSignal.any([signal,AbortSignal.timeout(90000)]),permitted).then(()=>{
              if(!permitted()||session.aborted)return;
              if(source.charMedia?.kind==='voice'&&document.querySelector('#chatForm'))refreshRecoveredChat(id);
              else if(!document.querySelector('input:focus,textarea:focus,[contenteditable]:focus'))render();
            }).catch(()=>{ /* Text was committed. Never replay a media request. */ });
          }
          if(result.daily&&!Object.hasOwn(result.daily,'text')){
            const check=()=>{
              if(signal.aborted||!enabled()||char.permissions?.[0]!==true||
                 !state.messages.includes(result.message)||result.message.revoked||wake.sense&&char.permissions?.[14]!==true||
                 (toolBindingApi.appToolBinding?.roleRef===id&&!(appToolGranted.get('character.schedule.read')>Date.now())))
                throw Error('tool_permission_denied');
            };
            check.source={role:id,permissions:wake.sense?[0,14]:[0]};
            void requestCharacterDaily(char,result.daily.kind,result.daily.day,'mcp',check,signal);
          }
          if(!document.querySelector('input:focus,textarea:focus,[contenteditable]:focus'))render();
          if(result.voiceCall===true&&!signal.aborted&&!document.hidden&&mayOfferAgentCall(id)&&
             enabled()&&char.permissions?.[0]===true&&state.roles.includes(char)&&state.messages.includes(result.message))
            showAgentVoiceCall(id,result.message.id);
        }
      }catch{/* Another role can still have a valid pending trigger. */}
      finally{habitsApi.contactJobRoles?.delete(id);}
      }
    }
    // Only a server due list establishes independent slots. Legacy activation
    // derives the next role's eligibility from live settings after each reply.
    if(tasks)await Promise.all([consume(),consume()]);
    else await consume();
  }finally{
    window.removeEventListener('offline',stop);
    checkingContact=false;
    if(contactAgain){
      const next=contactAgain;
      contactAgain=undefined;
      queueMicrotask(()=>void checkAccountContact(next));
    }
  }
}

  return {checkAccountContact};
}
