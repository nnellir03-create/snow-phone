function createAccountContact({state,pageWrites,accountMode,barPending,habitsApi,pendingHabitWakeup,senseContact,
    flushHabitWakeup,parseCharacterSchedule,requestCharacterDaily,toolBindingApi,
    appToolGranted,chatJobs,modelClient,declinesGarden,showIncomingMessage,coreModelRequest,
    gardenWindow,gardenGoal,gardenNeed,gardenStart,tendGarden,commitAppToolFields,notesEntries,
    render,mayOfferAgentCall,showAgentVoiceCall}){
let checkingContact=false,contactAgain;
function accountContactCare(id,care,turn,now){
  const space=state.couples?.[id],garden=space?.garden,plant=garden?.active;
  return space?.acceptedAt&&plant&&Number.isSafeInteger(care.started)&&Number.isSafeInteger(care.slot)&&care.slot>=0&&
    plant.started===care.started&&plant.slot===care.slot&&plant.health>=20&&plant.care<gardenGoal&&!plant.done&&
    gardenNeed(plant)===care.task&&plant.careSlots?.[care.task]!==plant.slot&&
    now>=gardenStart(plant)&&now<gardenStart(plant)+gardenWindow&&
    garden.lastAgentTurn!==turn&&!garden.agentTurns?.includes(turn);
}
async function commitAccountContact(char,{message,note,care,daily},current,canAct,signal,onDailyCommit){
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
    if(note===undefined&&care===undefined)return;
    if(!canAct(note!==undefined?'notes.read':'garden.read'))throw Error('tool_permission_denied');
    const recent=state.messages.filter(m=>m.role===id&&(m.author==='user'||m.author==='char')).slice(-12)
      .filter(m=>m.kind!=='amber'&&typeof m.text==='string'&&m.text);
    const latest=recent.at(-1);
    if(latest?.author!=='user'||latest.revoked||recent.some(m=>m.author==='user'&&!m.revoked&&(
       declinesGarden(m.text.replace(/(?:[别別]|不[要想])(?:[又再]?忘)/gu,' '))||
       /不[记記存写寫]|算了|不必|不可以|不希望|不允许|停止|\bno more\b|no notes?|between us|api[ _-]?key|密钥|口令/i.test(m.text))))
      throw Error('tool_permission_denied');
    if(care!==undefined&&(!care||!accountContactCare(id,care,turn,Date.now())))throw Error('tool_state_conflict');
  };
  guard();
  if(daily&&Object.hasOwn(daily,'text')){
    guard.onDailyCommit=onDailyCommit;
    const result=await requestCharacterDaily(char,daily.kind,daily.day,'mcp',guard,signal,false,new Date(),daily);
    if(result.status!=='saved'||result.created!==true)throw Error('daily_not_confirmed');
    guard();
  }
  const fields={messages:[...state.messages,message]};
  if(note!==undefined){
    const rows=notesEntries();
    if(!note||note.id!==turn||note.sourceTurn!==turn||note.source!=='idle'||note.authorRole!==id||
       typeof note.authorName!=='string'||!note.authorName.trim()||typeof note.title!=='string'||!note.title.trim()||note.title.length>120||
       typeof note.body!=='string'||!note.body.trim()||note.body.length>400||
       !Number.isSafeInteger(note.createdAt)||!Number.isSafeInteger(note.updatedAt)||
       rows.some(n=>n.id===turn||n.authorRole===id&&n.sourceTurn===turn))throw Error('invalid_contact_note');
    fields.notes=[note,...rows];
  }else if(care!==undefined){
    const space=state.couples[id],garden=structuredClone(space.garden);
    tendGarden(garden,'char',care.task,Date.now());
    (garden.agentTurns??=[]).push(turn);
    garden.lastAgentTurn=turn;
    fields.couples={...state.couples,[id]:{...space,garden}};
  }
  await commitAppToolFields(fields,guard);
}
async function checkAccountContact({scheduled=false,since=0,tasks}={}){
  // Activation checks need a visible page. Scheduled activity survives a tab switch.
  if(!accountMode||!state.settings.toggle0||!navigator.onLine||(!scheduled&&document.hidden))return;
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
    for(const char of state.roles){
      if(signal.aborted||!state.settings.toggle0)break;
      if(char.permissions?.[0]!==true||barPending.has(char.id)||chatJobs.has(char.id))continue;
      if(habitsApi.habitWakeJob===char.id)continue;
      const now=Date.now();
      const due=kind=>tasks?.some(task=>task.role===char.id&&task.kind===kind);
      if(tasks&&!due('sense')&&!due('idle'))continue;
      if(!tasks&&pendingHabitWakeup(now,since)?.char===char){
        void flushHabitWakeup(now,since);
        continue;
      }
      const latestTimedText=()=>state.messages.findLast(m=>m.role===char.id&&(m.author==='user'||m.author==='char')&&
        !m.revoked&&typeof m.text==='string'&&m.text&&Number.isSafeInteger(m.createdAt));
      const last=latestTimedText();
      const hadSense=char.permissions?.[14]===true&&(!tasks||due('sense')),hadTime=state.settings.behavior2===true;
      const allowed=()=>!signal.aborted&&!chatJobs.has(char.id)&&!barPending.has(char.id)&&state.settings.toggle0&&char.permissions?.[0]===true&&
        (!hadSense||char.permissions?.[14]===true)&&(!hadTime||state.settings.behavior2===true)&&
        state.roles.includes(char)&&latestTimedText()===last;
      const id=char.id,permissions=char.permissions;
      let version=pageWrites.saveVersion;
      const mcp=modelClient().accountTools,proactiveActions=mcp&&state.settings.behavior4===true;
      const reference=toolBindingApi.appToolBinding?.roleRef===id?toolBindingApi.appToolBinding:undefined;
      const canAct=scope=>proactiveActions&&modelClient().accountTools&&state.settings.behavior4===true&&pageWrites.saveVersion===version&&
        (!reference||reference===toolBindingApi.appToolBinding)&&
        (toolBindingApi.appToolBinding?.roleRef!==id||!toolBindingApi.appToolPending&&appToolGranted.get(scope)>Date.now());
      // Snapshot the role's local conversation before either trigger. A reply may
      // arrive after the server's own validation but before the page saves it.
      const contactState=()=>JSON.stringify([state.settings.interval,state.settings.language,state.settings.behavior2===true,
        state.messages.filter(m=>m.role===id&&(m.author==='user'||m.author==='char')).slice(-12)
          .map(m=>[m.id,m.author,m.createdAt,m.revoked,m.text])]);
      const before=contactState();
      const current=()=>allowed()&&navigator.onLine&&char.id===id&&char.permissions===permissions&&contactState()===before;
      const body={role:id,zone:Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(mcp&&{mcp:true,inlineGeneration:true,...(proactiveActions&&{proactiveActions:true}),...(mayOfferAgentCall(id)&&{voiceCall:true})})};
      const requestSignal=()=>AbortSignal.any([signal,AbortSignal.timeout(45000)]);
      try{
        habitsApi.contactJobRole=id;
        const event=hadSense?await senseContact(body,requestSignal(),since):undefined;
        if(!current())continue;
        if(event?.handled){
          if(!event.message||char.permissions?.[14]!==true)continue;
        }else if(tasks?!due('idle'):!last||now-last.createdAt<Math.max(1,Number(state.settings.interval)||60)*60000)continue;
        const result=event?.handled?event:await coreModelRequest('/account-wake',{method:'POST',
          body:since?{...body,openedAt:window.snowAccount.openedAt??since}:body,signal:requestSignal()});
        if(!result.message)continue;
        if(result.voiceCall===true)result.message.voiceCall=true;
        // Only the confirmed daily write may advance the expected revision.
        try{await commitAccountContact(char,result,current,canAct,signal,saved=>{version=saved});}
        catch(error){void modelClient().billResult?.(result.message.id,'save_failed');throw error;}
        globalThis.snowAccount?.confirmTurn?.(result.message.id);
        void modelClient().billResult?.(result.message.id,'saved');
        showIncomingMessage(result.message);
        if(result.daily&&!Object.hasOwn(result.daily,'text')){
          const check=()=>{
            if(signal.aborted||!state.settings.toggle0||char.permissions?.[0]!==true||
               !state.messages.includes(result.message)||result.message.revoked||hadSense&&char.permissions?.[14]!==true||
               (toolBindingApi.appToolBinding?.roleRef===id&&!(appToolGranted.get('character.schedule.read')>Date.now())))
              throw Error('tool_permission_denied');
          };
          void requestCharacterDaily(char,result.daily.kind,result.daily.day,'mcp',check,signal);
        }
        if(!document.querySelector('input:focus,textarea:focus,[contenteditable]:focus'))render();
        if(result.voiceCall===true&&!signal.aborted&&!document.hidden&&mayOfferAgentCall(id)&&
           state.settings.toggle0&&char.permissions?.[0]===true&&state.roles.includes(char)&&state.messages.includes(result.message))
          showAgentVoiceCall(id,result.message.id);
      }catch{/* Another role can still have a valid pending trigger. */}
      finally{habitsApi.contactJobRole=undefined;}
    }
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
