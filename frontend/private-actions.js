function createPrivateActions({legacyStore,state,pageWrites,systemText,role,name,choosePrivateItem,approvePrivateAction,
    privateNote,validAgreementTitle,calendarSlotValid,matchingAgreements,
    requireCalendarReceipt,savedCouple,canViewMoment,voiceAddressText,gardenWindow,gardenGoal,
    gardenNeed,gardenStart,tendGarden,commitAppToolFields,notesEntries,uuid}){
async function commitPrivateAction(id,tool,args,guard){
  guard();
  const version=pageWrites.saveVersion;
  const clean=text=>typeof text==='string'&&text.trim()&&!/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/.test(text);
  if(args.text!==undefined&&!clean(args.text))throw Error('invalid_tool_arguments');
  let fields,result={status:'ok'};
  if(tool==='create_calendar_event'){
    if(!validAgreementTitle(args.title)||!calendarSlotValid(args.date,args.time)||args.utcOffsetMinutes!==-new Date(args.date+'T'+(args.time||'12:00')).getTimezoneOffset())throw Error('invalid_tool_arguments');
    const event={id:uuid(),role:id,title:args.title,date:args.date,time:args.time,repeat:'never',note:''};
    const events=state.events||[];
    if(matchingAgreements(events,event).length)throw Error('already_recorded');
    await approvePrivateAction(id,voiceAddressText('新建日历事件？','Create a calendar event?')+'\n'+event.date+' '+(event.time||systemText('全天'))+'\n'+event.title);
    fields={events:[...events,event]};result.eventId=event.id;
  }else if(tool==='append_shared_note'){
    const note=await privateNote(state,id,args.text);
    const updatedAt=Date.now();
    const body=note.body+'\n'+args.text;
    if(body.length>20000||note.body.endsWith('\n'+args.text))throw Error('tool_state_conflict');
    const rows=notesEntries();
    if(guard.turnId&&rows.some(entry=>entry.signedAppends?.some(item=>item.sourceTurn===guard.turnId)))throw Error('already_recorded');
    const signature={authorRole:id,authorName:name(role()),start:note.body.length+1,end:body.length,sourceTurn:guard.turnId,sourceOperation:guard.operationId};
    const signedAppends=[...(note.signedAppends||[]),signature];
    fields={notes:rows.map(item=>item.id===note.id?{...note,body,updatedAt,signedAppends}:item)};
    result={status:'ok',noteId:note.id,updatedAt};
  }else if(tool==='tend_shared_plant'){
    const space=state.couples?.[id],garden=structuredClone(space?.garden),plant=garden?.active;
    if(!space?.acceptedAt||!plant||plant.health<20||plant.care>=gardenGoal||plant.done||gardenNeed(plant)!==args.task||
       plant.careSlots?.[args.task]===plant.slot||args.generateNote||Date.now()>=gardenStart(plant)+gardenWindow)throw Error('tool_unavailable');
    if((document.hidden&&!globalThis.SnowPhoneModelClient?.accountTools)||Date.now()<gardenStart(plant))throw Error('tool_state_conflict');
    if(Date.now()>=gardenStart(plant)+gardenWindow)throw Error('tool_state_conflict');
    if(guard.gardenTurn){
      if(garden.agentTurns?.includes(guard.gardenTurn))throw Error('already_recorded');
      (garden.agentTurns??=[]).push(guard.gardenTurn);
      garden.lastAgentTurn=guard.gardenTurn;
    }
    tendGarden(garden,'char',args.task,Date.now(),args.message);
    fields={couples:{...state.couples,[id]:{...space,garden}}};
    result={status:'ok',task:args.task,health:plant.health,care:plant.care};
  }else if(tool==='change_chat_theme'){
    const background={apricot:'暖杏色',lilac:'浅紫色'}[args.theme];
    if(!background||state.settings.chatWallpaper)throw Error('tool_unavailable');
    await approvePrivateAction(id,voiceAddressText('更换全局聊天背景？','Change the global chat background?')+'\n'+background);
    fields={settings:{...state.settings,background}};
  }else{
    const posts=state.posts||[],text=args.text;
    if(tool==='draft_user_reply'){
      const post=await choosePrivateItem(posts.filter(p=>p.id&&p.text&&canViewMoment(p,id)).slice(-20),
        voiceAddressText('选择要回复的动态编号','Choose the post number to reply to'),p=>p.text);
      await approvePrivateAction(id,voiceAddressText('以你的身份回复这条朋友圈？','Reply to this post as you?')+'\n'+post.text+'\n\n'+voiceAddressText('回复草稿','Draft reply')+'\n'+text);
      if(post.comments?.some(c=>!c.author&&c.text===text))throw Error('already_recorded');
      fields={posts:posts.map(p=>p===post?{...p,comments:[...(p.comments||[]),{id:uuid(),text}]}:p)};
    }else{
      const own=tool==='publish_character_moment';
      if(!own&&tool!=='draft_user_moment')throw Error('tool_unavailable');
      const post={id:uuid(),text,visibility:'public',comments:[],createdAt:Date.now(),...(own?{author:id}:{audience:[],mentions:[]})};
      if(posts.some(p=>p.author===post.author&&p.text===text&&Date.now()-p.createdAt<60000))throw Error('already_recorded');
      await approvePrivateAction(id,(own?voiceAddressText('以角色身份公开发布朋友圈？','Post publicly as the character?'):voiceAddressText('以你的身份公开发布朋友圈？','Post publicly as you?'))+'\n\n'+text);
      fields={posts:[...posts,post]};
    }
  }
  if(pageWrites.saveVersion!==version)throw Error('tool_state_conflict');
  guard();
  await commitAppToolFields(fields,guard);
  if(result.noteId){
    const saved=legacyStore.confirmedNote?legacyStore.confirmedNote(result.noteId):legacyStore.readState().notes?.find(n=>n.id===result.noteId);
    const expected=fields.notes.find(n=>n.id===result.noteId);
    const mark=saved?.signedAppends?.at(-1);
    if(!saved||saved.body!==expected.body||saved.updatedAt!==result.updatedAt||saved.authorRole!==expected.authorRole||
       mark?.authorRole!==id||mark.sourceTurn!==guard.turnId||mark.authorName!==expected.signedAppends.at(-1).authorName||
       saved.body.slice(mark.start,mark.end)!==args.text)throw Error('note_receipt_missing');
  }
  if(result.eventId)await requireCalendarReceipt(fields.events.find(e=>e.id===result.eventId));

  if(guard.gardenTurn){
    const saved=savedCouple(id)?.garden;
    if(saved?.lastAgentTurn!==guard.gardenTurn||JSON.stringify(saved)!==JSON.stringify(fields.couples[id].garden))
      throw Error('tool_state_conflict');
  }
  return result;
}

  return {commitPrivateAction};
}
