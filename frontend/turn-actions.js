function createTurnActions({legacyStore,state,pageWrites,systemText,route,role,localDay,toolBindingApi,appToolGranted,
    appToolText,approvePrivateAction,privateNotes,validAgreementTitle,calendarSlotValid,
    matchingAgreements,requireCalendarReceipt,modelClient,declinesGarden,savedCouple,
    canAskTogether,logAction,watchActions,voiceAddressText,deliveryOrder,deliveryCart,
    roleAccount,commitAppToolFields,shopCatalog,giftMenu,backgroundAppTools,notesEntries}){
function characterCatalog(handlers,actorId){
  const tools=['place_takeout_order','place_shopping_order','give_user_simulated_money'].filter(key=>handlers?.has(key));
  if(!tools.length)return;
  const prices={};
  if(tools.includes('place_shopping_order'))for(const {id,cents} of shopCatalog)prices[id]=cents;
  const meals=[];
  if(tools.includes('place_takeout_order'))for(const [id,[shop,index]] of giftMenu){
    const dish=deliveryCart(shop,{[index]:1});
    prices[id]=Math.round(dish.total*100);
    if(dish.items[0]?.name)meals.push({id,title:dish.items[0].name});
  }
  const balance=actorId&&globalThis.SnowPhoneModelClient?.accountTools?roleAccount(actorId).balance:undefined;
  return {tools,prices,...(Number.isSafeInteger(balance)&&balance>=0&&{characterBalanceCents:balance}),...(tools.includes('place_shopping_order')&&{products:shopCatalog.map(({id,title})=>({id,title}))}),
    ...(meals.length&&{meals})};
}
function privateTurnChoices(char,message,handlers){
  const space=state.couples?.[char.id];
  const result={};
  if(handlers?.has('read_notes')&&privateNotes(state,char.id).length)result.savedNotes=true;
  if(handlers?.has('create_calendar_event'))result.calendar=true;
  if(!space?.acceptedAt||declinesGarden(message.text))return result;
  if(handlers?.has('get_couple_overview'))result.coupleSpace=true;
  if(handlers?.has('comment_garden_harvest')&&!space.garden?.agentTurns?.includes(message.turnId))result.harvestComment=true;
  if(canAskTogether(char,space,message))result.question=true;
  if(char.permissions?.[13]===true&&message.id&&message.author==='user'&&!message.kind&&message.text?.trim()&&!message.revoked&&
    !/不要收藏|别收藏|不要记|别记|do not save|don't save/i.test(message.text)&&!['both','char'].includes(space.keepsakes?.[message.id]?.by))result.keep=true;
  return result;
}
function calendarWriteRequest(text){
  return /日历|日曆|行事[历曆]|日程|calendar/i.test(text)&&/写|記|记|加|存|建|放进|添加|安排|save|create|put|add|schedule/i.test(text)&&
    !/不要|不用|别|取消|do not|don't/i.test(text);
}
function calendarReadOnly(text){
  return /(?:只看|只查|只读|仅查看|仅查询)(?:看|查|询|一下|日历|行程|安排|约定|，|。|$)|(?:不要|不用|不许|别|禁止|无需|请勿)(?:你|再|帮我|给我|去|擅自){0,4}(?:动|写|添加|加到|改|挪|取消|删|记|存|安排)|\bread.only\b|\b(?:do not|don['’]t|never|no need to)\s+(?:add|save|move|change|reschedule|cancel|delete|edit)\b/iu.test(text);
}
async function changeCalendarAgreement(id,draft,job,guard){
  const {target,action}=draft,remove=action==='cancel';
  const match=e=>e.title===target.title&&e.date===target.date&&e.time===target.time;
  const evidence=job.calendarEvidence;
  if(!evidence||!evidence.rows.some(match)||(!remove&&action!=='move')||!validAgreementTitle(target.title))throw Error('calendar_lookup_required');
  const verify=()=>{
    guard();
    if(pageWrites.saveVersion!==evidence.version||route.roleId!==id||route.page!=='chat'||toolBindingApi.appToolBinding!==evidence.reference||
      toolBindingApi.appToolBinding?.roleRef!==id||!(appToolGranted.get('calendar.read')>Date.now()))throw Error('tool_state_conflict');
    legacyStore.requireVersion(evidence.version);
  };
  verify();
  const events=state.events||[];
  const matches=matchingAgreements(events,{...target,role:id});
  const event=matches[0];
  if(matches.length!==1||!event.id||event.id==='anniversary'||event.repeat&&event.repeat!=='never'||
    !events.includes(event)||appToolText(event.title,60)!==event.title||!calendarSlotValid(event.date,event.time))
    throw Error('tool_state_conflict');
  const updated=remove?event:{...event,date:draft.date,time:draft.time};
  if(!remove&&(!calendarSlotValid(updated.date,updated.time)||matchingAgreements(events,updated).length))
    throw Error('invalid_tool_arguments');
  const when=e=>e.date+' '+(e.time||systemText('全天'));
  await approvePrivateAction(id,(remove?voiceAddressText('取消这条日历约定？','Cancel this event?'):
    voiceAddressText('更改这条日历约定的时间？','Reschedule this event?'))+'\n'+event.title+'\n'+when(event)+(remove?'':' → '+when(updated)));
  verify.permit=async()=>modelClient().modelSettings('/app-tools/permissions/current',{method:'POST',autoConnect:false,
    body:{reference:evidence.reference,tool:'create_calendar_event'},signal:job.controller.signal});
  verify();
  await commitAppToolFields({events:remove?events.filter(e=>e!==event):events.map(e=>e===event?updated:e)},verify);
  await requireCalendarReceipt(updated,remove);
  job.calendarSaved=true;
  job.notices.push((remove?voiceAddressText('已取消日历约定','Event cancelled'):voiceAddressText('已改期','Rescheduled'))+
    ' · '+when(updated)+' · '+updated.title);
}
async function applyTurnChoices(char,message,choices,reply,handlers,job,valid){
  const signal=job.controller.signal;
  const guard=()=>{
    signal.throwIfAborted();
    if(!valid()||document.hidden||state.settings.behavior4!==true||role()!==char)throw Error('tool_permission_denied');
  };
  const run=async(tool,args)=>{
    guard();
    const handler=handlers?.get(tool);
    if(!handler||job.attempted.has(tool))return;
    await handler(args,signal,{deadline:Date.now()+55000});
  };
  if(choices.calendar&&reply.calendarDraft&&!calendarReadOnly(message.text)&&!job.attempted.has('create_calendar_event')){
    const {title,date,time,action}=reply.calendarDraft;
    try{
      if(action){
        job.attempted.add('create_calendar_event');
        try{
          await changeCalendarAgreement(char.id,reply.calendarDraft,job,guard);
          logAction(job,'change_agreement','saved');
        }catch(error){
          logAction(job,'change_agreement',error?.message==='tool_cancelled'?'declined':'unknown');
          throw error;
        }
      }else await run('create_calendar_event',{title,date,time,utcOffsetMinutes:-new Date(date+'T'+(time||'12:00')).getTimezoneOffset()});
    }catch(error){
      job.calendarExplained=true;
      job.notices.push(error.message==='tool_cancelled'?voiceAddressText('已放弃本次操作，日历未改动。','Declined. The calendar is unchanged.'):
        voiceAddressText('日历变更未确认，请在日历中核对。','Calendar change not confirmed. Check the calendar.'));
    }
  }
  if(choices.question&&reply.coupleQuestion&&!job.attempted.has('couple_question')){
    const space=state.couples?.[char.id],day=localDay();
    const check=()=>{
      guard();
      if(state.couples?.[char.id]!==space||day!==localDay()||!canAskTogether(char,space,message))throw Error('tool_state_conflict');
    };
    check();
    const invitation={day,kind:reply.coupleQuestionKind==='photo'?'photo':'answer',question:reply.coupleQuestion,
      generationAttempted:true,sourceTurn:message.turnId};
    await commitAppToolFields({couples:{...state.couples,[char.id]:{...space,invitation}}},check);
    const saved=savedCouple(char.id)?.invitation;
    if(saved?.sourceTurn!==message.turnId||saved.kind!==invitation.kind||saved.question!==invitation.question)
      throw Error('tool_state_conflict');
    logAction(job,'couple_question','saved');
    job.notices.push(voiceAddressText('已发来亲密邀请','New question in your couple space'));
  }
  if(choices.keep&&reply.keepMessage===true&&!job.attempted.has('keep_message')){
    const check=()=>{
      guard();
      if(!privateTurnChoices(char,message).keep)throw Error('tool_permission_denied');
    };
    check();
    const space=state.couples[char.id],old=space.keepsakes?.[message.id];
    const item={...old,id:message.id,text:message.text,by:old?.by==='user'?'both':'char'};
    const keepsakes={...space.keepsakes,[message.id]:item};
    await commitAppToolFields({couples:{...state.couples,[char.id]:{...space,keepsakes}}},check);
    logAction(job,'keep_message','saved');
    job.notices.push(voiceAddressText('已加入 Char 的收藏','Saved to Char’s collection'));
  }
}
function prepareTurnHandlers(handlers,job,accountTools){
  if(!handlers)return;
  observeTurnWrites(handlers,job);
  watchActions(handlers,job);
  // Mark the final wrappers so visibility changes do not cancel an authorized background action.
  if(accountTools)for(const [name,handler] of handlers){
    if(backgroundAppTools.has(name))handler.backgroundAppTool=true;
  }
}
function observeTurnWrites(handlers,job){
  for(const name of ['draft_user_moment','draft_user_reply','publish_character_moment','change_chat_theme',
    'create_calendar_event','append_shared_note','read_notes','read_shared_reading_position','edit_signed_note','set_signed_note_star','search_signed_notes',
    'read_character_diary','generate_character_diary','generate_character_schedule',
    'read_relationship_date','read_visible_moments','read_shared_discussion','get_couple_overview']){
    const handler=handlers?.get(name);
    if(!handler)continue;
    handlers.set(name,async(...args)=>{
      if(job.declinedAction)throw Error('tool_cancelled');
      try{return await handler(...args);}
      catch(error){
        if(error?.declined===true)job.declinedAction=name;
        if(error?.message==='theme_receipt_missing')job.unconfirmedTheme=true;
        throw error;
      }
    });
  }
  for(const name of ['place_takeout_order','place_shopping_order','give_user_simulated_money','send_takeout_gift','send_shopping_gift','respond_takeout_proxy']){
    const handler=handlers?.get(name);
    if(!handler)continue;
    handlers.set(name,async(...args)=>{
      const turn=job.message.turnId,role=job.message.role;
      if(route.roleId!==role||document.hidden&&!(globalThis.SnowPhoneModelClient?.accountTools&&backgroundAppTools.has(name)))throw Error('tool_permission_denied');
      if(job.spent||deliveryOrder('gift-'+turn)||state.shopping?.orders?.some(o=>o.id==='gift-'+turn)||
        state.wallet?.ledger?.some(e=>e.id==='transfer:char-gift:'+role+':'+turn))throw Error('already_recorded');
      job.spent=true;
      return handler(...args);
    });
  }
  for(const tool of ['get_calendar_events','get_upcoming_events']){
    const read=handlers?.get(tool);
    if(read)handlers.set(tool,async(args,signal,event)=>{
      const result=await read(args,signal,event);
      // The passive change observer also calls these readers without a tool event.
      if(event?.operationId&&event.toolName===tool&&event.turnId===job.message?.turnId&&
        event.permissionRevision===toolBindingApi.appToolBinding?.revision&&result.status==='ok'&&!result.truncated){
        const last=job.calendarEvidence;
        const rows=last?.version===pageWrites.saveVersion&&last.reference===toolBindingApi.appToolBinding?last.rows:[];
        job.calendarEvidence={version:pageWrites.saveVersion,reference:toolBindingApi.appToolBinding,rows:[...rows,...result.data.events]};
      }
      return result;
    });
  }
  let nextNotePage;
  for(const tool of ['leave_reading_bubble','append_shared_note','read_notes','read_shared_reading_position','read_shared_discussion']){
    const handler=handlers?.get(tool);
    if(!handler)continue;
    handlers.set(tool,async(...args)=>{
      if(job.libraryCancelled)throw Error('tool_cancelled');
      // A continuation must use the cursor issued for this exact, unchanged selection.
      const read=tool==='read_notes'?args[0]:undefined;
      if(job.attempted.has(tool)&&!(read&&nextNotePage&&nextNotePage.version===pageWrites.saveVersion&&
        read.index===nextNotePage.index&&read.query===nextNotePage.query&&read.offset===nextNotePage.offset))
        throw Error('already_recorded');
      if(read)nextNotePage=undefined;
      job.attempted.add(tool);
      let result;
      try{result=await handler(...args);}
      catch(error){
        if(error?.message==='tool_cancelled')job.libraryCancelled=true;
        throw error;
      }
      if(read&&Number.isInteger(read.index)&&result?.notes?.length===1&&Number.isInteger(result.notes[0].nextOffset))
        nextNotePage={version:pageWrites.saveVersion,index:read.index,query:read.query,offset:result.notes[0].nextOffset};
      if(result?.status==='ok'&&tool==='leave_reading_bubble')job.notices.push(voiceAddressText('已留下共读气泡','Reading bubble saved'));
      if(result?.status==='ok'&&tool==='append_shared_note')job.notices.push(voiceAddressText('已追加署名内容','Signed text appended'));
      return result;
    });
  }
  const writeNote=handlers?.get('create_signed_note');
  if(writeNote)handlers.set('create_signed_note',async(...args)=>{
    if(job.attempted.has('create_signed_note'))throw Error('already_recorded');
    job.attempted.add('create_signed_note');
    const result=await writeNote(...args);
    job.noteSaved=result.status==='ok';
    return result;
  });
  for(const tool of ['create_calendar_event']){
    const handler=handlers?.get(tool);
    if(!handler)continue;
    handlers.set(tool,async(args,...rest)=>{
      if(tool==='create_calendar_event'&&calendarReadOnly(job.message?.text))throw Error('tool_permission_denied');
      if(job.attempted.has(tool))throw Error('already_recorded');
      job.attempted.add(tool);
      const result=await handler(args,...rest);
      if(result.status==='ok'){
        if(tool==='create_calendar_event'){
          job.calendarSaved=true;
          job.notices.push(voiceAddressText('已写入日历','Added to calendar')+' · '+args.date+' '+(args.time||systemText('全天'))+' · '+args.title);
        }
      }
      return result;
    });
  }
}
function declinedToolNotice(action){
  if(action==='change_chat_theme')return voiceAddressText('已取消，背景未更改。','Cancelled. The background is unchanged.');
  if(action==='create_calendar_event')return voiceAddressText('已放弃本次操作，日历未改动。','Declined. The calendar is unchanged.');
  if(action==='append_shared_note')return voiceAddressText('已取消，备忘录未更改。','Cancelled. The note is unchanged.');
  if(action.startsWith('read_'))return voiceAddressText('已取消本次读取。','Read cancelled.');
  return voiceAddressText('已取消，草稿未发布。','Cancelled. The draft was not published.');
}
function agentNotice(result,{showCompleted=false}={}){
  if(!result)return '';
  const tr=voiceAddressText;
  const reasons={
    declined:tr('已拒绝本次操作。','Action declined.'),
    execution_failed:tr('操作遇到错误，请先核对记录。','Action error. Check records first.'),
    permission_revoked:tr('权限已变更，请核对角色授权。','Access changed. Check character permissions.'),
    state_changed:tr('目标已变化，请重新查看。','The item changed. Check it again.'),
    argument_conflict:tr('操作条件冲突，请确认要求。','Conflicting options. Check your request.'),
    receipt_missing:tr('结果未确认，请先核对记录。','Result unconfirmed. Check records first.'),
    budget_exhausted:tr('本轮额度已用完，查询可能不完整。','Turn limit reached. Results may be incomplete.'),
    no_match:tr('未找到匹配内容。','No matches found.'),
    already_provided:tr('本轮已提供匹配内容，没有新增结果。','Matching items were already provided this turn. No new results.'),
    page_end:tr('已到最后一页。','End of results.'),
    cancelled:tr('操作已取消。','Action cancelled.')
  };
  const limits={
    memory_count:tr('已达到本轮记忆条数上限。','Memory count limit reached.'),
    memory_budget:tr('已达到记忆读取预算。','Memory lookup budget exhausted.'),
    receipt:tr('工具结果超出大小限制。','Tool result size limit reached.'),
    tool:tr('已达到工具调用次数上限。','Tool call limit reached.'),
    model:tr('已达到模型调用次数上限。','Model request limit reached.'),
    token:tr('已达到本轮 Token 上限。','Token limit reached.')
  };
  const explain=entry=>entry.reason==='budget_exhausted'&&Object.hasOwn(limits,entry.limit)?
    limits[entry.limit]:Object.hasOwn(reasons,entry.reason)?reasons[entry.reason]:'';
  const actions={
    create_signed_note:tr('新建备忘录','Create note'),create_calendar_event:tr('添加日程','Add event'),
    change_chat_theme:tr('更换聊天主题','Change chat theme'),recall_character_memory:tr('查询记忆','Search memories'),
    get_memory_by_title:tr('按标题查询记忆','Find memory by title'),query_memory_links:tr('查询关联记忆','Find related memories'),
    send_shopping_gift:tr('送礼','Send gift'),send_takeout_gift:tr('赠餐','Send meal'),
    browse_shopping:tr('查询商品','Browse products'),browse_takeout:tr('查询菜单','Browse menu')
  };
  const labels={completed:tr('已完成','completed'),pending:tr('待处理','pending'),unknown:tr('结果未确认','unconfirmed'),
    not_sent:tr('未发送','not sent'),denied:tr('未获允许','denied'),failed:tr('失败','failed')};
  const steps=Array.isArray(result.steps)?result.steps:[];
  const lines=[];
  if(result.partial)lines.push(tr('部分完成','Partially completed'));
  const rounds=result.modelRounds;
  if(Array.isArray(rounds)&&rounds.length>1&&rounds.some(status=>status!=='completed')){
    rounds.forEach((status,i)=>{
      const label=tr('第'+(i+1)+'次模型请求','Model request '+(i+1)+' ');
      if(status==='completed')lines.push(label+tr('已完成。','completed.'));
      if(status==='not_sent')lines.push(label+tr('未发送。','was not sent.'));
      if(status==='unknown')lines.push(label+tr('结果未确认，请先核对账单。','has an unconfirmed result. Check usage first.'));
    });
  }else if(result.model==='not_sent')lines.push(tr('模型请求未发送。','Model request not sent.'));
  else if(result.model==='unknown')lines.push(tr('模型请求结果未确认，请先核对账单。','Model result unconfirmed. Check usage first.'));
  for(const [i,step] of steps.entries()){
    if(!step||!Object.hasOwn(labels,step.state))continue;
    const reason=explain(step);
    if(!reason&&(step.state==='completed'||step.state==='pending')&&!((showCompleted||result.partial)&&step.write))continue;
    const status=(step.state==='unknown'&&reason===reasons.receipt_missing)||(step.state==='completed'&&!step.write&&reason)?'':labels[step.state];
    const action=Object.hasOwn(actions,step.tool)?actions[step.tool]:'';
    lines.push(tr('第'+(i+1)+'步','Step '+(i+1))+' '+[action,status,reason].filter(Boolean).join(' · '));
  }
  if(explain(result)&&!steps.some(s=>s?.reason===result.reason&&s?.limit===result.limit))lines.push(explain(result));
  return lines.join(' · ');
}
function turnStatus(job){
  const tracked=name=>job.agentState?.steps?.some?.(s=>s.tool===name&&s.write);
  if((job.noteRequested||job.attempted.has('create_signed_note'))&&!job.noteSaved&&!tracked('create_signed_note')&&!notesEntries().some(n=>n.authorRole===job.message.role&&n.sourceTurn===job.message.turnId)){
    job.notices.push(!job.noteAvailable?voiceAddressText('备忘录未写入，请核对角色的备忘录权限和全局开关。','Note not saved. Check note and global permissions.'):
      job.attempted.has('create_signed_note')?voiceAddressText('备忘录保存未确认，请在备忘录中核对。','Note save not confirmed. Check Notes.'):
      voiceAddressText('本轮模型未调用新建备忘录，未写入。','No note saved. The model did not call the note tool.'));
  }
  if(job.calendarRequested&&!job.calendarSaved&&!tracked('create_calendar_event')&&!job.calendarExplained&&job.declinedAction!=='create_calendar_event')
    job.notices.push(voiceAddressText('日历未写入，请核对日期、事项和角色授权。','No calendar event saved. Check the date, details and access.'));
  return job.notices.join(' · ');
}

  return {characterCatalog,privateTurnChoices,calendarWriteRequest,applyTurnChoices,
    prepareTurnHandlers,declinedToolNotice,turnStatus,agentNotice};
}
