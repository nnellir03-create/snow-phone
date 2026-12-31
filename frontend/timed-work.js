function createTimedWork({syncHearts,collapseHeart,state,pageWrites,systemLocale,route,view,role,localDay,paintClock,accountWork,openedAt,
    openingDate,syncWalletSalary,accountMode,desktopChar,habitsApi,flushHabitWakeup,
    desktopNotesApi,refreshPlannedDesktopNote,currentCharacterSchedule,dailyCharacterFailures,
    dailyDates,refreshCharacterDaily,recoverAccountTask,agentNotice,settingsHub,senseApi,refreshSense,
    coreModelRequest,refreshGarden,refreshGardenNotes,invitationsApi,refreshDailyInvitation,completeDeliveries,
    inspected,phoneActive,phoneNews,updatePeekVisit,updateShopOrders,render,
    checkAccountContact,refreshRecoveredChat}){
function tick(){
  const now=new Date();
  syncWalletSalary(now);
  if((route.page==='home'||route.page==='sense')&&habitsApi.habitDisplayDay!==localDay(now)){render();return;}
  updatePeekVisit();
  if(document.hidden)return;
  paintClock(view,now,systemLocale());
  const visibleSchedule=view.querySelector('[data-current-char-schedule]');
  if(visibleSchedule){
    const text=currentCharacterSchedule(role(),now);
    if(visibleSchedule.textContent!==text)visibleSchedule.textContent=text;
  }
  updateShopOrders(now.getTime());
  view.querySelectorAll('[data-delivery-until]').forEach(label=>{
    const seconds=Math.max(0,Math.ceil((Number(label.dataset.deliveryUntil)-now.getTime())/1000));
    label.textContent='剩余 '+Math.floor(seconds/60)+' 分 '+String(seconds%60).padStart(2,'0')+' 秒';
  });
}

// A timer may settle a deadline crossed by this page. Reading an old record is not a trigger.
const openingDay=localDay(openingDate),openingMinutes=openingDate.getHours()*60+openingDate.getMinutes();
const openingDaily=dailyDates(openingDate);
let away=false,lastPollMinute=Math.floor(openedAt/60000);
function pageEvents(){
  if(away||globalThis.snowAccount?.signal.aborted)return;
  const now=Date.now(),date=new Date(now),today=localDay(date);
  const later=today>openingDay,plan=state.desktopNotePlan;
  completeDeliveries(now);
  refreshGarden(now);
  if(plan&&plan===desktopNotesApi.retryPlan&&plan.day===today&&plan.roleId===desktopChar()?.id||
     !accountMode&&(later||plan?.day===today&&plan.minute>openingMinutes&&date.getHours()*60+date.getMinutes()>=plan.minute))
    void refreshPlannedDesktopNote(now);
  if(!accountMode&&(later||openingMinutes<17*60)||invitationsApi.retryInvitation?.day===today&&invitationsApi.retryInvitation===state.couples?.[state.togetherRoleId]?.invitation)
    void refreshDailyInvitation(now,{automatic:true});
  if(!accountMode)void flushHabitWakeup(now,openedAt);
  else if(lastPollMinute!==Math.floor(now/60000))checkTimedWork();
  tick();
}
function checkTimedWork(){
  if(away||globalThis.snowAccount?.signal.aborted)return;
  lastPollMinute=Math.floor(Date.now()/60000);
  if(accountMode)void pollAccount();
  else void refreshCharacterDaily(new Date(),undefined,openingDaily);
}
// A server-side change may be visible while the page is still reading back its save.
function scheduleAccountContact(since,tasks){
  if(pageWrites.deferContact(globalThis.snowAccount.signal,recheckAccountContact))return;
  return checkAccountContact({scheduled:true,since,tasks});
}
function recheckAccountContact(signal){
  if(!away&&signal===globalThis.snowAccount?.signal&&navigator.onLine)void pollAccount(true);
}
// A slow note must not hold the heartbeat or a private conversation open.
const evaluating=new Map(),priorityWork=new Set();
let lastNotePoll;
function prioritize(work){
  const pending=Promise.resolve(work);
  priorityWork.add(pending);
  const done=()=>priorityWork.delete(pending);
  pending.then(done,done);
}
async function afterContacts(tasks){
  const session=globalThis.snowAccount.signal;
  lastNotePoll=tasks;
  if(priorityWork.size)await Promise.allSettled([...priorityWork]);
  if(lastNotePoll!==tasks||priorityWork.size||away||session.aborted||session!==globalThis.snowAccount.signal)return;
  for(const task of tasks){
    if(task.kind==='desktop-note-evaluate'||task.kind==='garden-note-evaluate')void evaluateNote(task);
  }
}
async function evaluateNote({kind,role,day}){
  const session=globalThis.snowAccount.signal,key=kind+'|'+role;
  if(session.aborted||document.hidden||!navigator.onLine||evaluating.get(key)===session)return;
  evaluating.set(key,session);
  try{
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
    const signal=AbortSignal.any([session,AbortSignal.timeout(45000)]);
    const result=await coreModelRequest('/note-evaluate',{method:'POST',body:{kind,role,day,zone},signal});
    if(!away&&!signal.aborted&&result?.pageHead)await refreshBackgroundContacts?.(result.pageHead,signal);
  }catch{/* The next heartbeat checks the saved result and the server's retry deadline. */}
  finally{if(evaluating.get(key)===session)evaluating.delete(key);}
}
const pollAccount=accountWork(async(clock,signal)=>{
  const activity=habitsApi.lastHabitActivity;
  const result=await coreModelRequest('/timed-work',{method:'POST',signal,
    body:{...clock,desktopRole:desktopChar()?.id,lastHabitActivity:clock.openedAt+Math.max(0,activity-openedAt)}
  });
  if(!away&&!signal.aborted)syncHearts?.(result.hearts);
  if(activity!==habitsApi.lastHabitActivity)result.tasks=result.tasks.filter(task=>task.kind!=='habit-wake-up');
  if(result.pageHead&&!away&&!signal.aborted&&refreshBackgroundContacts)
    await refreshBackgroundContacts(result.pageHead,signal);
  return result;
},(now,day,tasks,since,changed)=>{
  if(away)return;
  const plan=state.desktopNotePlan,desktop=desktopChar()?.id;
  const due=(kind,role)=>tasks.find(task=>task.kind===kind&&task.role===role);
  const publication=plan?.text&&due('desktop-note-plan',plan.roleId);
  if(publication&&publication.day===plan.day)prioritize(refreshPlannedDesktopNote(now,publication));
  if(due('together-invite-generate',state.togetherRoleId))prioritize(refreshDailyInvitation(now,{automatic:true}));
  const habit=due('habit-wake-up',desktop);
  if(habit)prioritize(flushHabitWakeup(now,since,habit));
  // A fresh source can change eligibility, but cannot add a daily call to its own private turn.
  if(!changed||tasks.some(task=>task.kind==='schedule'||task.kind==='diary'))
    void refreshCharacterDaily(new Date(now),undefined,openingDaily,tasks);
  lastNotePoll=tasks;
  if(tasks.some(task=>task.kind==='sense'||task.kind==='idle')){
    const contact=scheduleAccountContact(since,tasks);
    if(!contact)return; // A pending page save will request a fresh list.
    prioritize(contact);
  }
  if(tasks.some(task=>task.kind==='desktop-note-evaluate'||task.kind==='garden-note-evaluate'))void afterContacts(tasks);
});
let timedCheck;
function queueTimedCheck(){
  clearTimeout(timedCheck);
  timedCheck=setTimeout(()=>{if(!away)void pollAccount(true);},250);
}
const refreshBackgroundContacts=accountMode&&pageWrites.bindBackgroundContacts((rows,board,invite,garden)=>{
  if(garden)refreshGardenNotes(garden.role);
  if(invite&&route.page==='app'&&route.appName==='情侣空间'&&view.querySelector('.together-invite,.together-invite-history'))render();
  if(board){
    if(route.page==='desktopBoard')render();
    const preview=view.querySelector('[data-desktop-note-preview]');
    if(preview)preview.outerHTML=desktopNotesApi.desktopNotePreview();
  }
  if(!rows.length)return;
  for(const row of rows)if(row.kind==='proactive')collapseHeart?.(row.role,row.createdAt);
  refreshRecoveredChat(rows.some(m=>m.role===route.roleId)?route.roleId:rows[0].role);
});
function resumePage(){
  if(away)return;
  if(accountMode){
    if(route.page==='wakeRole')view.querySelector('.wake-page')?.dispatchEvent(new Event('wake-resume'));
    if(senseApi.senseData?.paired)void globalThis.snowAccount?.watchSense?.();
    refreshSense(true);
  }
  checkTimedWork();
  pageEvents();
}
let started=false;
function startTimers(){
  if(started)return;
  started=true;
  if(accountMode){
    if(pageWrites.saveVersion){
      window.snowAgentNotice=agentNotice;
      window.snowRecoverTask=recoverAccountTask;
      window.dispatchEvent(new Event('snow-tasks-ready'));
    }
    settingsHub.startPushLinks();
    setInterval(()=>{if(!away)refreshSense();},30000);
    setTimeout(()=>{
      if(away||lastPollMinute!==Math.floor(openedAt/60000))return;
      // A suspended page may deliver both timers together. Let the minute check own that poll.
      if(lastPollMinute!==Math.floor(Date.now()/60000))checkTimedWork();
      else void pollAccount(true);
    },5000);
    window.addEventListener('snow-account-restored',()=>{away=false;resumePage();});
  }else if(openingMinutes>=17*60&&state.togetherRoleId){
    const partner=state.togetherRoleId;
    setTimeout(()=>{
      if(!away&&state.togetherRoleId===partner&&localDay()===openingDay)
        return refreshDailyInvitation(Date.now(),{automatic:true});
    },5000);
  }
  window.addEventListener('pagehide',()=>{away=true;clearTimeout(timedCheck);});
  window.addEventListener('pageshow',event=>{if(event.persisted&&!accountMode){away=false;resumePage();}});
  window.addEventListener('online',()=>{dailyCharacterFailures.clear();resumePage();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)resumePage();});
  if(!accountMode)setInterval(checkTimedWork,60000);
  setInterval(pageEvents,1000);
  setInterval(()=>{
    if(!away&&phoneActive()&&inspected.section==='browser')phoneNews();
  },15000);
}

  return {tick,queueTimedCheck,startTimers,get away(){return away;}};
}
