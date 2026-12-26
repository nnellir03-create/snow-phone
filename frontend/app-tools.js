function createAppTools({legacyStore,state,pageWrites,route,role,name,localDay,walletMonth,readCharacterActivity,
    requestCharacterDaily,hasForegroundTools,toolBindingApi,appToolGranted,appToolRequest,
    appToolText,readCalendarForTool,sharedNotesForTurn,privateRoleFlag,privateNotes,
    privateNote,privateReads,commitPrivateAction,chatJobs,modelClient,chatReplyLanguages,
    sharedGardenVersion,commitSharedGarden,registerCoupleReadingTools,taskTextHash,
    readPassivePhoneApp,gardenPlants,gardenGoal,readGardenTasks,gardenPlant,player,
    registerMusicChatTools,musicTracks,commitAppToolFields,applySharedMusic,backgroundAppTools,
    registerShopNoteTools,sendCatalogGift,notesEntries,applyForumTool,deletingBooks,
    useBookStore,bookProgressKey,sharedBookForRole,leaveReadingBubble,canInviteTrail,
    giveSimulatedGift}){
const appToolReads=new Map([
  ['read_notes',['notes.read',async(snapshot,id,args,_now,event)=>{
    const query=typeof args.query==='string'?args.query.trim().toLowerCase():'';
    let shared;
    if(hasForegroundTools()){
      const candidates=privateNotes(snapshot,id).filter(note=>!query||String(note.title||'').toLowerCase().includes(query)||note.body.toLowerCase().includes(query));
      if(!candidates.length||Number.isInteger(args.index)&&args.index>=candidates.length)return {notes:[]};
      const notes=Number.isInteger(args.index)?[candidates[args.index]]:candidates;
      shared=[await privateNote({notes},id)];
    }else shared=await sharedNotesForTurn(snapshot,id,event);
    const filtered=shared.filter(note=>typeof note?.body==='string'&&
      (!query||String(note.title||'').toLowerCase().includes(query)||note.body.toLowerCase().includes(query)));
    if(Number.isInteger(args.index)){
      const selected=filtered[hasForegroundTools()?0:args.index];
      if(!selected)return {notes:[]};
      const source=Array.from(selected.body);
      const start=args.offset??0;
      const end=start+80;
      return {notes:[{title:appToolText(String(selected.title||''),36),excerpt:source.slice(start,end).join(''),
        ...(end<source.length?{nextOffset:end}:{})}]};
    }
    return {notes:filtered.slice(0,2).map(note=>({title:appToolText(String(note.title||''),36),excerpt:appToolText(note.body,60)}))};
  }]],
  ['inspect_phone_app',['phone.inspect',(snapshot,id,args)=>readPassivePhoneApp(snapshot,id,args)]],
  ['get_calendar_events',['calendar.read',(snapshot,id,args,now)=>readCalendarForTool(snapshot.events,id,args,now,false)]],
  ['get_upcoming_events',['calendar.read',(snapshot,id,args,now)=>readCalendarForTool(snapshot.events,id,args,now,true)]],
  ['get_character_schedule',['character.schedule.read',(snapshot,id,_args,now)=>{
    const activity=readCharacterActivity(snapshot.roles.find(item=>item.id===id),now);
    return activity?{status:'ok',data:{activity:appToolText(activity,240)}}:{status:'unavailable',data:{}};
  }]],
  ['get_garden_status',['garden.read',(snapshot,id)=>{
    const plant=gardenPlant(snapshot.couples?.[id]?.garden);
    if(!plant||!Object.hasOwn(gardenPlants,plant.species)||!Number.isFinite(plant.health)||!Number.isFinite(plant.care)){
      return {status:'empty',data:{plant:null}};
    }
    return {status:'ok',data:{species:plant.species,health:Math.max(0,Math.min(100,plant.health)),
      care:Math.max(0,Math.min(plant.careGoal??gardenGoal,plant.care)),careGoal:plant.careGoal??gardenGoal,source:'saved_state'}};
  }]],
  ['get_garden_tasks',['garden.read',(snapshot,id,_args,now)=>{
    const garden=snapshot.couples?.[id]?.garden;
    const tasks=gardenPlant(garden)?readGardenTasks(garden,now.getTime()):[];
    return {status:tasks.length?'ok':'empty',data:{tasks}};
  }]]
]);
const sensitiveForum=['refresh','publish','reply','share','repost','vote','profile','delete_own'];
function sensitiveTarget(role,action,generation=false){
  const stored=legacyStore.readState(),actor='char:'+role;
  const conflict=()=>{throw Error('tool_state_conflict');};
  if(role!=='synthetic-f3-write'||globalThis.SnowPhoneModelClient?.isolatedSocial)conflict();
  const messages=stored.messages.filter(m=>m.role===role&&m.author==='char');
  if(action==='gift'){
    const wallet=stored.wallet;
    if(!wallet||wallet.ledger.length>128||JSON.stringify(wallet)!==JSON.stringify(state.wallet)||
      wallet.nextSalaryMonth<=walletMonth(new Date()))conflict();
    return {role,recipient:'user',month:wallet.nextSalaryMonth,
      ledger:wallet.ledger.map(e=>({id:e.id,cents:e.cents,at:e.createdAt})),
      transfers:messages.filter(m=>m.kind==='transfer'&&m.transferId?.startsWith('char-gift:'+role+':'))
        .map(m=>({id:m.transferId,cents:m.transferCents,note:m.transferNote??'',at:m.createdAt}))};
  }
  const data=stored.forum;
  if(!data||data.posts.length>32||JSON.stringify(state.forum)!==JSON.stringify(data))conflict();
  const local=data.charActors?.[actor];
  const visible=p=>!p.author.startsWith('char:')||p.author===actor;
  if(generation&&stored.settings?.charAutoImage!==state.settings.charAutoImage)conflict();
  const allowed=data.posts.filter(p=>visible(p)&&!p.demo&&(!p.image||generation&&p.author===actor)&&
    (!p.parent||data.posts.some(parent=>parent.id===p.parent&&!parent.parent&&visible(parent))));
  if(new Set(data.posts.map(p=>p.id)).size!==data.posts.length)conflict();
  const posts=allowed.map(p=>({id:p.id,author:p.author,text:p.text,parent:p.parent??null,options:p.poll?.options??[],
    ...(action==='delete_own'&&{userVoted:p.poll?.vote!=null}),
    ...(generation&&p.image&&{image:p.image}),
    ...(action==='refresh'&&Object.hasOwn(data.people||{},p.author)&&{person:{
      name:data.people[p.author].name,handle:data.people[p.author].handle,bio:data.people[p.author].bio??'',
      translation:p.translation??''}})}));
  const protectedIds=action!=='delete_own'?[]:posts.filter(p=>p.userVoted||data.posts.some(child=>child.parent===p.id&&!allowed.includes(child))||
    data.likes?.[p.id]||data.reposts?.[p.id]||Object.values(data.charActors||{}).some(a=>
      a.likes?.[p.id]||a.reposts?.[p.id]||Object.hasOwn(a.votes||{},p.id))||
    stored.messages.some(m=>m.forumPostId===p.id)).map(p=>p.id);
  const language=chatReplyLanguages.get(state.settings.language);
  return {role,...(generation&&{generation:{images:stored.settings?.charAutoImage===true,
    countries:local?.preferences?.countries??data.preferences?.countries??[],...(language&&{language})}}),
    posts,protectedIds,reposts:Object.keys(local?.reposts||{}).sort(),
    votes:Object.entries(local?.votes||{}).sort(([a],[b])=>a.localeCompare(b)),
    profile:{name:local?.profile?.name??'',bio:local?.profile?.bio??'',handle:local?.profile?.handle??''},
    shares:messages.filter(m=>m.forumPostId).map(m=>({id:m.id,post:m.forumPostId,text:m.text})),
    operations:Object.entries(local?.operations||{})};
}
function forumWriteTarget(role){
  const forum=legacyStore.readState().forum;
  if(!forum||forum.posts.length>32||globalThis.SnowPhoneModelClient?.isolatedSocial||JSON.stringify(state.forum)!==JSON.stringify(forum))
    throw Error('tool_state_conflict');
  const actor=forum.charActors?.['char:'+role];
  const posts=forum.posts.filter(p=>!p.parent&&!p.author.startsWith('char:')&&
    forum.posts.filter(other=>other.id===p.id).length===1).map(({id,author,text})=>({id,author,text}));
  return {role,posts,preferences:actor?.preferences??null,likes:Object.keys(actor?.likes||{}).sort(),
    following:Object.keys(actor?.following||{}).sort(),operations:Object.keys(actor?.operations||{})};
}
async function localWriteSnapshot(role,action,generation=false){
  if(action==='gift'||sensitiveForum.includes(action))return sensitiveTarget(role,action,generation);
  if(['like','follow','configure_feed'].includes(action))return forumWriteTarget(role);
  if(['next','previous'].includes(action))throw Error('tool_permission_denied');
  if(action!=='bubble')return playlistTarget(role);
  const book=sharedBookForRole(role);
  if(!book||deletingBooks.has(book.id))throw Error('tool_state_conflict');
  const row=await useBookStore('readonly',store=>store.get(bookProgressKey(book)));
  return bubbleTarget(role,book,row?.readingState);
}
function bubbleTarget(role,book,progress){
  if(progress?.charId!==role||book.charId!==role||!Array.isArray(progress.discussion)||progress.discussion.length>64)
    throw Error('tool_state_conflict');
  return {role,bookId:book.id,title:appToolText(book.title,60),anchor:progress.anchor,
    discussion:progress.discussion.map(({operation,anchor,answer})=>({operation,anchor,answer}))};
}
function playlistTarget(role){
  if(player.musicInviteRole!==role)throw Error('tool_permission_denied');
  const saved=legacyStore.readState().sharedMusicPlaylists?.[role];
  const tracks=items=>{
    if(!Array.isArray(items)||items.length>50)throw Error('tool_state_conflict');
    return items.map(track=>({id:track.id,title:appToolText(String(track.title||''),60),
      artist:appToolText(String(track.artist||''),60)}));
  };
  return {role,index:player.musicIndex,queue:tracks(musicTracks()),
    playlist:saved?{title:saved.title,tracks:tracks(saved.tracks)}:null};
}
async function verifyLocalTarget(id,name,args,event){
  const action=name==='leave_reading_bubble'?'bubble':name==='give_user_simulated_money'?'gift':args.action;
  const target=JSON.stringify(await localWriteSnapshot(id,action,event.generation));
  if(await taskTextHash(target)!==event.writeDigest)
    throw Error('tool_state_conflict');
  return (progress,book)=>{
    if(action==='gift'||sensitiveForum.includes(action)){
      if(JSON.stringify(sensitiveTarget(id,action,event.generation))!==target)throw Error('tool_state_conflict');
      return;
    }
    if(name==='use_x_forum'){
      if(JSON.stringify(forumWriteTarget(id))!==target)throw Error('tool_state_conflict');
      return;
    }
    if(action==='bubble'&&sharedBookForRole(id)!==book)throw Error('tool_state_conflict');
    if(action!=='bubble'&&JSON.stringify(state.sharedMusicPlaylists?.[id])!==
      JSON.stringify(legacyStore.readState().sharedMusicPlaylists?.[id]))throw Error('tool_state_conflict');
    const current=action==='bubble'?bubbleTarget(id,book,progress):playlistTarget(id);
    if(JSON.stringify(current)!==target)throw Error('tool_state_conflict');
  };
}
function appToolHandlers(id,reference,valid,turnId,forumRead,reading,backgroundValid=valid){
  const listening=chatJobs.get(id)?.listening;
  const playbackRevision=player.musicRequest,invitedRole=player.musicInviteRole,playingAtStart=Boolean(player.musicAudio&&!player.musicAudio.paused&&!player.musicAudio.ended);
  let switched=false;
  const controlMusic=async(args,signal,guard)=>{
    if(listening){
      await listening.permit('manage');
      guard();
    }
    if(hasForegroundTools()&&args.action==='list'&&!privateRoleFlag(role(),'listening.read'))return {status:'unavailable'};
    if(args.action==='next'||args.action==='previous'){
      if(switched||invitedRole!==id||player.musicRequest!==playbackRevision||
        (playingAtStart&&(!player.musicAudio||player.musicAudio.paused||player.musicAudio.ended)))return {status:'unavailable'};
      switched=true;
    }
    if(listening&&!switched){
      const original=guard;
      guard=()=>{original();listening.check('manage');};
      guard.permit=original.permit;
      guard.pageOperation=original.pageOperation;
    }
    return applySharedMusic(id,args,signal,guard);
  };
  const actions=new Map([
    ['leave_reading_bubble',['book.annotate',(args,signal,guard)=>leaveReadingBubble(id,turnId,args,signal,guard,reading)]],
    ['use_x_forum',['forum.use',(args,signal,guard,event)=>applyForumTool(id,turnId,args,signal,guard,reference,event,forumRead)]],
    ['manage_shared_music',['music.control',controlMusic]],
    ['give_user_simulated_money',['wallet.gift',(args,signal,guard)=>giveSimulatedGift(id,turnId,args,signal,guard)]]
  ]);
  const epoch=toolBindingApi.appToolEpoch;
  const check=(permission,signal,background=false)=>{
    signal.throwIfAborted();
    if(legacyStore.currentReading&&['book.annotate','notes.read'].includes(permission)){
      const source=state.messages.find(m=>m.role===id&&m.author==='user'&&m.turnId===turnId&&!m.revoked);
      if(!source||!background&&(document.hidden||route.page!=='chat')||permission==='book.annotate'&&reading?.charId!==id)throw Error('tool_permission_denied');
    }
    if(!(background?backgroundValid():valid())||epoch!==toolBindingApi.appToolEpoch||toolBindingApi.appToolBinding?.bindingId!==reference.bindingId||
      toolBindingApi.appToolBinding.revision!==reference.revision||route.roleId!==id||state.settings.behavior4!==true||
      !(appToolGranted.get(permission)>Date.now()))throw Error('tool_permission_denied');
  };
  const ownerPage=hasForegroundTools();
  if(ownerPage){
    const trailJob=chatJobs.get(id);
    if(trailJob&&canInviteTrail(trailJob.message))actions.set('invite_star_trail',['game.play',async(args,signal,guard)=>{
      guard();
      if(trailJob.trailStrategy||!canInviteTrail(trailJob.message)||!['bold','careful'].includes(args.strategy))throw Error('tool_permission_denied');
      await guard.permit();
      guard();
      trailJob.trailStrategy=args.strategy;
      return {status:'ready'};
    }]);
    const gardenAtStart=sharedGardenVersion(id);
    actions.set('manage_shared_garden',['garden.read',(args,signal,guard)=>
      commitSharedGarden(id,turnId,args,gardenAtStart,guard)]);
    if(listening)actions.set('search_shared_music',['music.control',async(args,signal,guard)=>{
      guard();
      const tracks=await listening.search(args);
      guard();
      return {status:'ok',tracks:tracks.map(({title,artist})=>({title,artist}))};
    }]);
    actions.set('create_signed_note',['notes.read',async(args,signal,guard,event)=>{
      guard();
      const author=state.roles.find(r=>r.id===id);
      const source=state.messages.find(m=>m.role===id&&m.author==='user'&&m.turnId===turnId&&!m.revoked);
      if(!author||!turnId||!source||route.roleId!==id||!globalThis.SnowPhoneModelClient?.accountTools&&(document.hidden||route.page!=='chat'))throw Error('tool_permission_denied');
      const rows=notesEntries(),now=Date.now();
      if(!args?.title?.trim()||!args?.text?.trim()||args.title.length>120||args.text.length>400||
         Object.keys(args).some(k=>!['title','text'].includes(k)))throw Error('invalid_tool_arguments');
      if(rows.some(n=>n.id===turnId||n.authorRole===id&&n.sourceTurn===turnId))throw Error('already_recorded');
      const note={id:turnId,sourceTurn:turnId,sourceOperation:event.operationId,source:'chat',authorRole:id,authorName:name(author),
        title:args.title.trim(),body:args.text.trim(),createdAt:now,updatedAt:now};
      await commitAppToolFields({notes:[note,...rows]},guard);
      return {status:'ok',noteId:note.id,updatedAt:now};
    }]);
    actions.set('place_takeout_order',['takeout.order',(args,signal,guard)=>sendCatalogGift(id,turnId,'takeout',args,guard)]);
    actions.set('place_shopping_order',['shopping.order',(args,signal,guard)=>sendCatalogGift(id,turnId,'shopping',args,guard)]);
    for(const [tool,scope] of Object.entries({
      create_calendar_event:'calendar.read',append_shared_note:'notes.read',tend_shared_plant:'garden.read',
      publish_character_moment:'moments.publish',draft_user_moment:'moments.user.publish',
      draft_user_reply:'moments.user.reply',change_chat_theme:'theme.change'
    }))actions.set(tool,[scope,(args,signal,guard)=>commitPrivateAction(id,tool,args,guard)]);
  }
  if(globalThis.SnowPhoneModelClient?.accountTools){
    const char=state.roles.find(item=>item.id===id);
    for(const kind of ['schedule','diary']){
      if(char?.permissions?.[kind==='schedule'?11:12]!==true)continue;
      actions.set('generate_character_'+kind,['character.schedule.read',async(args,signal,guard,event)=>{
        const inline=event?.inlineGeneration===true;
        if(!args||Object.keys(args).length!==(inline?2:1)||typeof args.day!=='string'||reference.roleRef!==id)
          throw Error('invalid_tool_arguments');
        guard();
        const outcome=await requestCharacterDaily(char,kind,args.day,'mcp',guard,signal,false,new Date(),inline?args:undefined);
        guard();
        return {status:outcome.created?'saved':'unavailable',day:args.day};
      }]);
    }
    registerShopNoteTools(actions,id,turnId);
    registerCoupleReadingTools(actions,id,turnId,reading);
    registerMusicChatTools(actions,id,turnId,listening);
  }
  const reads=[...appToolReads,...(ownerPage?privateReads:[])].filter(([, [permission]])=>appToolGranted.get(permission)>Date.now())
    .map(([name,[permission,read]])=>[name,async(args,signal,event)=>{
      const background=globalThis.SnowPhoneModelClient?.accountTools&&backgroundAppTools.has(name);
      const verify=()=>check(permission,signal,background);
      verify();
      if(!args||typeof args!=='object'||Array.isArray(args)||(!name.includes('events')&&!['inspect_phone_app','read_notes','read_character_diary'].includes(name)&&Object.keys(args).length)){
        throw Error('invalid_tool_arguments');
      }
      const version=pageWrites.saveVersion;
      if(pageWrites.outstandingSaves||pageWrites.pendingStateSave)throw Error('tool_state_conflict');
      legacyStore.requireVersion(version);
      let snapshot=SnowPhoneLegacyStore.parseState(version.raw);
      if(!snapshot?.roles?.some(item=>item.id===id)||snapshot.settings?.behavior4!==true)throw Error('tool_permission_denied');
      const life=globalThis.SnowPhoneModelClient?.isolatedCharacterLife;
      if(life&&name==='read_daily_checkins'){
        const data=await life.read(id,{view:'chat',signal});
        snapshot={...snapshot,habitCheckins:{[localDay()]:data.collections['habit-checkin']?.find(row=>row.id===localDay())?.payload||{}}};
      }else if(life&&['calendar.read','character.schedule.read'].includes(permission)){
        const calendar=permission==='calendar.read';
        const data=await life.read(id,{view:calendar?'calendar':'activity',signal});
        verify();
        legacyStore.requireVersion(version);
        snapshot=calendar?{...snapshot,events:life.projectEvents(data)}:
          {...snapshot,roles:snapshot.roles.map(item=>item.id===id?life.projectRole(item,data):item)};
      }
      const social=globalThis.SnowPhoneModelClient?.isolatedSocial;
      if(social&&permission==='garden.read'){
        const data=await social.toolRead(reference,name,signal,event);
        verify();
        legacyStore.requireVersion(version);
        snapshot={...snapshot,couples:{[id]:data.couples[0]?.payload}};
      }
      const sensitive=legacyStore.requireCurrent&&['read_notes','read_shared_reading_position'].includes(name);
      if(sensitive){await legacyStore.requireCurrent();verify();}
      const result=await read(snapshot,id,args,new Date(),name==='read_notes'?event:reading);
      if(sensitive){
        await modelClient().modelSettings('/app-tools/permissions/current',{method:'POST',body:{reference,tool:name},autoConnect:false,signal});
        await legacyStore.requireCurrent();
      }
      await Promise.resolve();
      legacyStore.requireVersion(version);
      verify();
      return result;
    }]);
  const writes=[...actions].filter(([, [permission]])=>appToolGranted.get(permission)>Date.now())
    .map(([name,[permission,run]])=>[name,async(args,signal,event)=>{
      const background=globalThis.SnowPhoneModelClient?.accountTools&&backgroundAppTools.has(name);
      check(permission,signal,background);
      if(event?.writeDigest&&name==='use_x_forum'&&['publish','reply'].includes(args.action)&&
        Object.keys(args).some(field=>!['action','text','postId'].includes(field)&&!(field==='imageDescription'&&event.generation===true&&event.generated&&Object.hasOwn(event.generated,'image'))))throw Error('invalid_tool_arguments');
      const verify=event?.writeDigest?await verifyLocalTarget(id,name,args,event):undefined;
      check(permission,signal,background);
      const guard=(...target)=>{check(permission,signal,background);verify?.(...target);};
      if(event?.pageReceipt)guard.pageOperation=event.operationId;
      if(verify){
        guard.permit=async()=>{
          const {connectionId,operationId,attemptId,toolCallId,permissionRevision,writeDigest:digest}=event;
          if(event.turnId!==turnId||Date.now()>=event.deadline)throw Error('tool_confirmation_stale');
          const granted=await appToolRequest('/bridge/permit','POST',{connectionId,operationId,turnId,attemptId,
            toolCallId,permissionRevision,digest,reference,args,toolName:name,...(event.generated&&{generated:event.generated})});
          if(granted?.ok!==true||Date.now()>=event.deadline)throw Error('tool_confirmation_stale');
        };
      }
      if(ownerPage&&name==='append_shared_note'){guard.turnId=turnId;guard.operationId=event.operationId;}
      if(ownerPage&&name==='tend_shared_plant')guard.gardenTurn=turnId;
      if(ownerPage&&!guard.permit)guard.permit=async()=>{
        signal.throwIfAborted();
        await modelClient().modelSettings('/app-tools/permissions/current',{method:'POST',body:{reference,tool:name},autoConnect:false,signal});
        signal.throwIfAborted();
        if(Date.now()>=event.deadline)throw Error('tool_confirmation_stale');
      };
      return run(args,signal,guard,event);
    }]);
  return new Map([...reads,...writes]);
}

  return {sensitiveForum,appToolHandlers};
}
