function createDesktopNotes({legacyStore,removeDesktopPlan,state,route,view,esc,name,messages,eligibleChatContext,save,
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
async function refreshPlannedDesktopNote(now){
  if(desktopPlanBusy||now<desktopPlanRetryAt)return;
  const when=new Date(now),day=localDay(when),char=desktopChar();
  if(!char)return;
  const published=note=>localDay(new Date(note.createdAt))===day;
  if(state.desktopNotes?.some(published))return;
  const minutes=when.getHours()*60+when.getMinutes();
  desktopPlanBusy=true;
  const update=async()=>{
    const stored=legacyStore.readState();
    const notes=stored?.desktopNotes??state.desktopNotes??[];
    if(notes.some(published))return;
    let plan=stored?.desktopNotePlan??state.desktopNotePlan;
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
    if(!plan.text||minutes<plan.minute)return;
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
async function createDesktopNote(){
  const char=desktopChar();
  if(!char||desktopUi.desktopBoardBusy||accountMode&&!canPost(char.id,uuid()))return;
  desktopUi.desktopBoardBusy=true;desktopUi.desktopBoardStatus='';
  render();
  try{
    const history=messages(char.id).filter(eligibleChatContext).filter(entry=>typeof entry.text==='string'&&entry.text.trim()).slice(-8)
      .map(entry=>({role:entry.author==='user'?'user':'assistant',text:entry.text.slice(0,400)}));
    const content=await requestGlobalText('desktop-note',{
      current:{text:'Write a desktop note.'},history,
      persona:characterPersona(char),app:textResponseLanguage()
    },AbortSignal.timeout(30000),undefined,{role:char.id});
    const text=content.trim().split(/\r?\n/)[0].trim().slice(0,120);
    if(!text)throw Error('文字模型没有返回留言。');
    if(accountMode){
      const undo=post(char.id,uuid(),text);
      if(!undo)return;
      if(!await save()){undo();throw Error('留言未保存。');}
    }else{
      const notes=state.desktopNotes||[];
      state.desktopNotes=[{roleId:char.id,author:name(char),text,createdAt:Date.now()},...notes].slice(0,30);
      save();
    }
    desktopUi.desktopBoardStatus='';
  }catch(error){desktopUi.desktopBoardStatus=error.name==='TimeoutError'?'生成超时，请重试。':textRequestFailure(error);}
  finally{
    desktopUi.desktopBoardBusy=false;
    if(route.page==='desktopBoard')render();
    const preview=view.querySelector('[data-desktop-note-preview]');
    if(preview)preview.outerHTML=desktopNotePreview();
  }
}

  function canPost(id,turnId,notes=state.desktopNotes||[]){
    const day=localDay();
    return accountMode&&desktopChar()?.id===id&&!notes.some(n=>n.sourceTurn===turnId)&&
      notes.filter(n=>localDay(new Date(n.createdAt))===day).length<2;
  }
  function makeNote(id,turnId,text){
    if(typeof text!=='string'||!text.trim()||text.length>120||!canPost(id,turnId))return;
    return {id:uuid(),roleId:id,author:name(desktopChar()),text:text.trim(),createdAt:Date.now(),sourceTurn:turnId};
  }
  function post(id,turnId,text){
    const note=makeNote(id,turnId,text);
    if(!note)return;
    const before=state.desktopNotes;
    state.desktopNotes=[note,...before||[]].slice(0,30);
    return ()=>{state.desktopNotes=before;};
  }
  return {canPost,makeNote,post,createDesktopNote,desktopNotePreview,parsePlannedNote,refreshPlannedDesktopNote,
    get retryPlan(){return retryPlan;}};
}
