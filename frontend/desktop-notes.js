function createDesktopNotes({legacyStore,removeDesktopPlan,state,route,view,esc,name,save,
    localDay,accountMode,desktopUi,desktopChar,managedTasks,requestGlobalText,
    textResponseLanguage,textRequestFailure,characterPersona,recentCharText,coreModelRequest,
    gardenText,render,uuid}){
function desktopNotePreview(){
  const notes=state.desktopNotes||[];
  const author=notes.length&&desktopChar()?.id;
  const note=notes.find(entry=>entry.roleId===author);
  return '<div data-desktop-note-preview>'+(note?'<p data-keep-language>'+esc(note.text)+'</p><small class="desktop-note-signature" data-keep-language>— '+esc(note.author)+'</small>':
    '<p>'+gardenText('暂时没有留言','No note yet')+'</p>')+'</div>';
}
let desktopPlanBusy=false,desktopPlanRetryAt=0,retryPlan;
function parsePlannedNote(result,minutes){
  const draft=JSON.parse(result.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
  if(typeof draft?.publishAt!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.publishAt)||
    typeof draft.text!=='string'||!draft.text.trim())throw Error('invalid_structured_output');
  const [hours,mins]=draft.publishAt.split(':').map(Number);
  return {minute:Math.max(minutes,hours*60+mins),text:draft.text.trim().slice(0,120)};
}
async function refreshPlannedDesktopNote(now,publication){
  if(desktopPlanBusy||now<desktopPlanRetryAt)return;
  const when=new Date(now),day=publication?.day??localDay(when),char=desktopChar();
  if(!char)return;
  // Never pay to generate a legacy plan after a note was posted today.
  // The server can still allow publication of a different, already written plan.
  const published=(note,plan)=>localDay(new Date(note.createdAt))===day&&
    (!accountMode||plan?.day!==day||!plan.text||note.roleId===plan.roleId&&note.text===plan.text);
  if(state.desktopNotes?.some(note=>published(note,state.desktopNotePlan)))return;
  const minutes=when.getHours()*60+when.getMinutes();
  desktopPlanBusy=true;
  const update=async()=>{
    const stored=legacyStore.readState();
    const notes=stored?.desktopNotes??state.desktopNotes??[];
    let plan=stored?.desktopNotePlan??state.desktopNotePlan;
    if(publication&&(publication.role!==char.id||plan?.roleId!==publication.role||plan.day!==publication.day||
        !plan.text||plan.text!==state.desktopNotePlan?.text||plan.minute!==state.desktopNotePlan.minute))return;
    if(notes.some(note=>published(note,plan)))return;
    const retry=retryPlan&&retryPlan===state.desktopNotePlan&&plan?.day===day&&plan.roleId===char.id&&!plan.text;
    if(plan?.day!==day||retry){
      const config=await coreModelRequest('/settings');
      if(!config.activeId)throw Error('llm_not_configured');
      if(retry)plan=retryPlan;
      else{
        plan={day,roleId:char.id,...(accountMode&&managedTasks&&{generationAttemptId:uuid()})};state.desktopNotePlan=plan;
        if(!await save()){removeDesktopPlan();throw Error('留言计划未保存。');}
      }
      retryPlan=undefined;
      const localTime=[when.getHours(),when.getMinutes()].map(value=>String(value).padStart(2,'0')).join(':');
      const result=await requestGlobalText('desktop-note-plan',{current:{text:'Choose a time and write today’s desktop note.'},
        history:recentCharText(char.id,16),persona:characterPersona(char),
        app:{localTime,...textResponseLanguage()}},AbortSignal.timeout(35000),undefined,{role:char.id,attemptId:plan.generationAttemptId}).catch(error=>{
          if(error.message==='timed_event_busy')retryPlan=plan;
          throw error;
        });
      Object.assign(plan,parsePlannedNote(result,minutes));
      if(!await save())throw Error('留言计划未保存。');
      if(plan.generationAttemptId)window.snowAccount?.confirmTurn?.(plan.generationAttemptId);
      if(route.page==='desktopBoard'&&minutes<plan.minute)render();
    }
    if(!plan.text||!publication&&minutes<plan.minute)return;
    const author=state.roles.find(item=>item.id===plan.roleId);
    if(!author)return;
    const oldNotes=state.desktopNotes;
    state.desktopNotes=[{roleId:author.id,author:name(author),text:plan.text,createdAt:now},...notes].slice(0,30);
    if(!await save()){state.desktopNotes=oldNotes;throw Error('留言未保存。');}
    if(route.page==='desktopBoard')render();
    const preview=view.querySelector('[data-desktop-note-preview]');
    if(preview)preview.outerHTML=desktopNotePreview();
  };
  try{
    if(navigator.locks)await navigator.locks.request('snow-phone-desktop-note:'+day,update);
    else await update();
  }catch(error){desktopPlanRetryAt=now+60000;desktopUi.desktopBoardStatus=textRequestFailure(error);if(route.page==='desktopBoard')render();}
  finally{desktopPlanBusy=false;}
}
  function canPost(id,turnId,notes=state.desktopNotes||[]){
    return accountMode&&desktopChar()?.id===id&&!notes.some(n=>n.sourceTurn===turnId);
  }
  function makeNote(id,turnId,text){
    if(typeof text!=='string'||!text.trim()||text.length>120||!canPost(id,turnId))return;
    return {id:uuid(),roleId:id,author:name(desktopChar()),text:text.trim(),createdAt:Date.now(),sourceTurn:turnId};
  }
  function post(id,turnId,text){
    const note=makeNote(id,turnId,text);
    if(!note)return;
    const before=state.desktopNotes;
    const staged=[note,...before||[]].slice(0,30);
    state.desktopNotes=staged;
    return ()=>{
      if(state.desktopNotes===staged&&staged.length===Math.min(30,(before?.length||0)+1)&&
          staged.every((entry,index)=>entry===(index?before[index-1]:note)))
        state.desktopNotes=before;
      else if(state.desktopNotes?.includes(note))state.desktopNotes=state.desktopNotes.filter(entry=>entry!==note);
    };
  }
  return {canPost,makeNote,post,desktopNotePreview,parsePlannedNote,refreshPlannedDesktopNote,
    get retryPlan(){return retryPlan;}};
}
