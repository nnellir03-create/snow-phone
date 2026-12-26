function createCoupleTools({legacyStore,state,pageWrites,route,role,messages,localDay,relationshipDate,
    approvePrivateAction,chatJobs,modelClient,privateTurnChoices,voiceAddressText,gardenPlants,
    gardenSeedChoices,gardenJobs,gardenGoal,recordGardenCare,coupleAwards,togetherHeat,
    invitationsApi,commitAppToolFields,deletingBooks}){
const declinesGarden=text=>/不要|不用|(?<![特分区區识識])[别別]|禁止|取消|不许|不准|不想|无需|勿|只看|只查|只读|仅查看|不(?:浇|种|收获|剪|留|邀请|收藏)|保密|秘密|祕密|私密|隐私|密码|验证码|do not|don['’]t|never|\bstop\b|read.only|only (?:read|check)|no thanks|private|secret|confidential|off the record|password|passcode|verification code/i.test(text);
function savedCouple(id){
  return legacyStore.confirmedCouple?legacyStore.confirmedCouple(id):legacyStore.readState()?.couples?.[id];
}
function sharedGardenVersion(id){
  const space=state.couples?.[id],garden=space?.garden;
  return JSON.stringify([space?.acceptedAt,garden?.bagIndex,garden?.bagRefreshed,garden?.active,garden?.lastAgentTurn]);
}
function sharedGardenChoices(space,turnId){
  if(!space?.acceptedAt||!turnId)return [];
  const garden=space.garden||{},plant=garden.active;
  if(garden.lastAgentTurn===turnId||garden.agentTurns?.includes(turnId))return [];
  if(!plant)return gardenSeedChoices(garden).map(seed=>'plant_'+seed);
  if(!Object.hasOwn(gardenPlants,plant.species))return [];
  if(plant.care>=gardenGoal)return ['harvest'];
  if(plant.health<20||!Number.isInteger(plant.slot))return [];
  const choices=[];
  if(plant.careSlots?.prune!==plant.slot)choices.push('prune');
  if(!plant.note?.text)choices.push('leave_note');
  return choices;
}
function canAskTogether(char,space,message){
  const prior=space?.invitation;
  return Boolean(space?.acceptedAt&&state.togetherRoleId===char.id&&message.turnId&&!invitationsApi.dailyInvitationPending&&
    !declinesGarden(message.text)&&!message.revoked&&message.author==='user'&&prior?.sourceTurn!==message.turnId&&
    (prior?.day!==localDay()||!prior.done&&!prior.question&&!prior.generationAttempted));
}
function harvestSharedPlant(garden){
  const plant=garden.active,journal=garden.journal??={};
  const entry=journal[plant.species]??={count:0,user:''};
  entry.count++;
  garden.careHistory??=[...(plant.careLog||[])];
  entry.harvest={health:plant.health,care:plant.care,careLog:plant.careLog||[]};
  delete entry.charNote;
  delete garden.active;
  garden.bagRefreshed=false;
  return entry;
}
async function commitSharedGarden(id,turnId,args,version,guard){
  const {task,message}=args,space=state.couples?.[id];
  if(Object.keys(args).some(key=>!['task','message'].includes(key))||
    (task==='leave_note'?(typeof message!=='string'||!message.trim()||message.length>400):message!==undefined))
    throw Error('invalid_tool_arguments');
  const check=()=>{
    guard();
    const source=state.messages.find(m=>m.role===id&&m.author==='user'&&m.turnId===turnId&&!m.revoked);
    if(!source||declinesGarden(source.text)||!globalThis.SnowPhoneModelClient?.accountTools&&(document.hidden||route.page!=='chat')||route.roleId!==id||
      state.couples?.[id]!==space||sharedGardenVersion(id)!==version||!sharedGardenChoices(space,turnId).includes(task))
      throw Error('tool_state_conflict');
  };
  check.permit=guard.permit;
  check();
  const garden=structuredClone(space.garden||{}),plant=garden.active,now=Date.now();
  if(task.startsWith('plant_')){
    garden.active={species:task.slice(6),started:now,careEpoch:now,slot:0,health:100,care:0,done:''};
  }else if(task==='harvest')harvestSharedPlant(garden);
  else if(task==='prune'){
    (plant.careSlots??={}).prune=plant.slot;
    recordGardenCare(garden,'char','prune',now);
  }else if(task==='leave_note')plant.note={task:'note',at:now,text:message};
  else throw Error('tool_unavailable');
  (garden.agentTurns??=[]).push(turnId);
  garden.lastAgentTurn=turnId;
  await commitAppToolFields({couples:{...state.couples,[id]:{...space,garden}}},check);
  const saved=savedCouple(id)?.garden;
  if(saved?.lastAgentTurn!==turnId||JSON.stringify(saved)!==JSON.stringify(garden))throw Error('tool_state_conflict');
  return {status:'ok',task};
}
function registerCoupleReadingTools(actions,id,turnId,reading){
  const job=chatJobs.get(id),char=state.roles.find(item=>item.id===id);
  const source=state.messages.find(m=>m.role===id&&m.author==='user'&&m.turnId===turnId&&!m.revoked);
  if(!job||!char||!source||!turnId)return;
  const original=source.text;
  const current=(background=false)=>{
    if(job!==chatJobs.get(id)||!background&&(document.hidden||route.page!=='chat')||role()!==char||!state.messages.includes(source)||
      source.turnId!==turnId||source.text!==original||source.revoked||job.declinedAction)throw Error('tool_permission_denied');
  };
  if(reading?.charId===id&&legacyStore.currentReading){
    actions.set('read_shared_discussion',['book.annotate',async(_args,signal,guard)=>{
      const check=()=>{
        guard();current();
        if(deletingBooks.has(reading.id))throw Error('tool_state_conflict');
      };
      check();
      await approvePrivateAction(id,voiceAddressText('本次分享这本书里与该角色最近的两条简短讨论？','Share up to two recent short exchanges with this character from this book?')+' '+reading.title);
      await guard.permit();
      check();
      const row=await modelClient().libraryStore({source:'sqlite'}).book(reading.id,signal);
      await legacyStore.requireCurrent();
      check();
      if(row.id!==reading.id||row.version!==reading.version||row.revision!==reading.revision||
        row.progress.charId!==id||row.progress.anchor!==reading.anchor||row.progress.openedAt!==reading.openedAt)throw Error('tool_state_conflict');
      const entries=row.discussion.filter(e=>e?.charId===id&&Number.isSafeInteger(e.anchor)&&e.anchor>=0&&e.anchor<=reading.anchor).slice(-2)
        .filter(e=>typeof e.question==='string'&&e.question.length<=200&&typeof e.answer==='string'&&e.answer&&e.answer.length<=200)
        .map(({question,answer})=>({question,answer}));
      return {status:'ok',entries};
    }]);
  }
  const space=state.couples?.[id];
  if(!space?.acceptedAt)return;
  const version=pageWrites.saveVersion;
  const add=(tool,run)=>actions.set(tool,['garden.read',async(args,signal,guard)=>{
    const check=()=>{
      guard();current(tool==='read_garden_journal');
      if(state.couples?.[id]!==space||!space.acceptedAt||pageWrites.saveVersion!==version)throw Error('tool_state_conflict');
      legacyStore.requireVersion(version);
    };
    check();
    await legacyStore.requireCurrent();
    check();
    return run(args,check,guard.permit);
  }]);
  add('get_couple_overview',async(_args,check,permit)=>{
    await approvePrivateAction(id,voiceAddressText('本次分享情侣空间的互动统计和成就数量？','Share activity totals and achievement counts this time?'));
    await permit();
    check();
    const thread=messages(id),heat=togetherHeat(thread),date=relationshipDate(state,id);
    const elapsed=date?Math.max(0,Math.round((Date.parse(localDay())-Date.parse(date))/86400000)):0;
    const awards=coupleAwards(space,thread,elapsed);
    return {status:'ok',messages:heat.count,minutes:heat.minutes,heat:heat.score,
      unlocked:awards.filter(([, , ,count,goal])=>count>=goal).length,achievements:awards.length};
  });
  const journal=()=>Object.entries(space.garden?.journal||{}).filter(([species,item])=>
    Object.hasOwn(gardenPlants,species)&&Number.isSafeInteger(item?.count)&&item.count>0)
    .map(([species,item])=>({species,count:item.count,canComment:Boolean(item.harvest&&!gardenJobs.has(item)&&typeof item.charNote!=='string')}));
  add('read_garden_journal',async(_args,check,permit)=>{
    await permit();
    check();
    return {status:'ok',plants:journal()};
  });
  const choices=privateTurnChoices(char,source);
  const save=(tool,allowed,update,receipt)=>add(tool,async(args,check,permit)=>{
    if(job.attempted.has(tool))throw Error('already_recorded');
    job.attempted.add(tool);
    const valid=()=>{
      check();
      if(declinesGarden(source.text)||!allowed(args))throw Error('tool_permission_denied');
    };
    valid();
    // The save lock acquires this one-shot permit immediately before commit.
    valid.permit=permit;
    const next=update(args);
    await commitAppToolFields({couples:{...state.couples,[id]:next}},valid);
    if(!receipt(savedCouple(id),args))throw Error('tool_state_conflict');
    return {status:'ok'};
  });
  const today=localDay();
  if(choices.question)save('couple_question',()=>today===localDay()&&canAskTogether(char,space,source),
    ({question})=>({...space,invitation:{day:today,kind:'answer',options:[],correctIndex:0,question,generationAttempted:true,sourceTurn:turnId}}),
    (saved,{question})=>saved?.invitation?.sourceTurn===turnId&&saved.invitation.question===question);
  if(choices.keep)save('keep_message',()=>privateTurnChoices(char,source).keep,({comment})=>{
    const old=space.keepsakes?.[source.id];
    const item={...old,id:source.id,text:source.text,by:old?.by==='user'?'both':'char',...(comment&&{charNote:comment})};
    return {...space,keepsakes:{...space.keepsakes,[source.id]:item}};
  },(saved,{comment})=>{
    const item=saved?.keepsakes?.[source.id];
    return item?.text===source.text&&['both','char'].includes(item.by)&&(!comment||item.charNote===comment);
  });
  const garden=space.garden;
  if(!declinesGarden(source.text)&&journal().some(p=>p.canComment))save('comment_garden_harvest',({species})=>
    !job.attempted.has('tend_shared_plant')&&!job.attempted.has('manage_shared_garden')&&!garden.agentTurns?.includes(turnId)&&
    journal().some(p=>p.species===species&&p.canComment),({species,comment})=>({...space,garden:{...garden,
      agentTurns:[...(garden.agentTurns||[]),turnId],lastAgentTurn:turnId,
      journal:{...garden.journal,[species]:{...garden.journal[species],charNote:comment}}}}),
    (saved,{species,comment})=>saved?.garden?.lastAgentTurn===turnId&&saved.garden.journal?.[species]?.charNote===comment);
}

  return {declinesGarden,savedCouple,sharedGardenVersion,sharedGardenChoices,canAskTogether,
    harvestSharedPlant,commitSharedGarden,registerCoupleReadingTools};
}
