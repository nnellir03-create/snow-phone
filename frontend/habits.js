function createHabits({state,pageWrites,systemLocale,systemText,showTemporaryDialog,route,view,esc,save,localDay,
    accountMode,barPending,habitWidgets,habitIds,habitRing,desktopChar,chatJobs,modelClient,
    requestGlobalText,textResponseLanguage,chatPersona,recentCharText,showIncomingMessage,
    senseSteps,coreModelRequest,voiceAddressText,render,go,uuid,queueTimedCheck}){
let habitDisplayDay=localDay();
const habitModelFields={'habit-water':'waterCups','habit-meals':'mealsLogged','habit-steps':'steps'};
let lastHabitActivity=Date.now(),habitWakeJob=false,contactJobRole;
for(const event of ['pointerdown','keydown']){
  document.addEventListener(event,()=>{lastHabitActivity=Date.now();},{capture:true,passive:true});
}
function habitRecord(day=localDay()){
  return state.habitCheckins?.[day]||{};
}
function habitChatContext(values=habitRecord()){
  const entries=Object.entries(habitModelFields).filter(([key])=>
    (!accountMode||key!=='habit-steps')&&Number.isFinite(values[key])).map(([key,label])=>[label,values[key]]);
  return entries.length?JSON.stringify(Object.fromEntries(entries)):undefined;
}
function habitButton(id){
  const widget=habitWidgets[id],automatic=accountMode&&id==='habit-steps';
  const value=automatic?senseSteps():habitRecord()[id];
  const title=systemText(widget.label);
  const displayed=value==null&&id==='habit-steps'?'—':String(value||0);
  const unit=systemLocale()==='en'?{'杯':'cups','餐':'meals','步':'steps'}[widget.unit]:widget.unit;
  return '<button type="button" class="app habit-widget" data-desktop-app="'+id+'" data-habit="'+id+
    '" aria-label="'+esc(title+' · '+(automatic&&value==null?voiceAddressText('等待同步','Waiting for sync'):displayed+' '+unit))+'"><span class="habit-ring">'+
    habitRing(widget,value||0)+'<strong>'+displayed+'</strong></span></button>';
}
let habitUndo;
function showHabitUndo(target){
  const id=target.dataset.habit;
  if(!accountMode||!id||!target.isConnected||habitUndo?.id!==id||habitUndo.day!==localDay())return;
  view.querySelector('.sense-undo')?.remove();
  const undo=document.createElement('button');
  undo.type='button';undo.className='sense-undo';undo.dataset.action='undoHabit';
  undo.textContent=voiceAddressText('撤销','Undo ')+systemText(habitWidgets[id].label);
  undo.style.left=target.offsetLeft+target.offsetWidth/2+'px';
  if(target.getBoundingClientRect().top<view.getBoundingClientRect().top+46){
    undo.style.bottom='auto';undo.style.top=target.offsetHeight+'px';
  }
  undo.addEventListener('keydown',event=>{
    if(event.key==='Escape'){undo.remove();target.focus({preventScroll:true});}
  });
  target.after(undo);
  undo.focus({preventScroll:true});
}
function undoHabit(){
  const last=habitUndo;
  habitUndo=undefined;
  if(!last||last.day!==localDay())return;
  const {day,id,before,queue,previous}=last;
  const checkins=habitRecord(day),key=habitModelFields[id];
  if(checkins[id]!==((before??0)+1))return;
  // Account storage merges fields, so omission would keep the first check-in on reload.
  checkins[id]=before??0;
  if(queue?.updates[day]?.[key]===((before??0)+1)){
    const pending=queue.updates[day];
    if(previous==null)delete pending[key];else pending[key]=previous;
    if(!Object.keys(pending).length)delete queue.updates[day];
    queue.updatedAt=Date.now();
  }
  save();
}
function recordHabit(id,value){
  const day=localDay(), previous=habitRecord(day);
  if(!habitIds.includes(id)||!Number.isSafeInteger(value)||value<0||value>999999||previous[id]===value)return false;
  (state.habitCheckins??={})[day]={...previous,[id]:value};
  const char=desktopChar();
  if(accountMode&&id!=='habit-steps')habitUndo={id,day,before:previous[id]};
  if(char){
    const queue=(state.habitWakeups??={})[char.id]??={updates:{}};
    if(accountMode&&habitUndo?.id===id){
      habitUndo.queue=queue;
      habitUndo.previous=queue.updates[day]?.[habitModelFields[id]];
    }
    queue.updates[day]={...queue.updates[day],[habitModelFields[id]]:value};
    queue.updatedAt=Date.now();
  }
  const saved=save();
  if(accountMode)void saved.then(ok=>{if(ok)queueTimedCheck();});
  return saved;
}
function pendingHabitWakeup(now,since=0,task){
  if(globalThis.SnowPhoneModelClient?.wakeManaged||!state.settings.toggle0||habitWakeJob)return;
  const char=desktopChar(),queue=char&&state.habitWakeups?.[char.id];
  if(!queue||accountMode&&!char.permissions?.[0])return;
  if(task){
    if(task.role!==char.id||task.habitAt!==queue.updatedAt)return;
  }else{
    const interval=Math.min(1440,Math.max(1,Number(state.settings.interval)||60))*60000;
    if(now-lastHabitActivity<interval||queue.updatedAt+interval<=since||now-queue.updatedAt<interval||
       accountMode&&now-queue.updatedAt-interval>86400000)return;
  }
  const updates=Object.entries(queue.updates);
  const batch=(accountMode?updates.map(([day,{steps,...details}])=>[day,details])
    .filter(([,details])=>Object.keys(details).length):updates).slice(0,14);
  if(!batch.length)return;
  const signature=JSON.stringify([queue.updatedAt,batch]);
  if(queue.attempted!==signature)return {char,queue,batch,signature,stamp:queue.updatedAt};
}
async function senseContact(body,signal,since){
  try{
    return await coreModelRequest('/sense-contact',{method:'POST',body:since?{...body,openedAt:window.snowAccount?.openedAt??since}:body,signal});
  }catch(error){
    // Older strict request schemas cannot select fresh events. Never resend without the boundary.
    if(!since||error.status!==400)throw error;
  }
}
async function flushHabitWakeup(now=Date.now(),since,task){
  const plan=pendingHabitWakeup(now,since,task);
  if(!plan)return;
  const {char,queue,batch,signature,stamp}=plan;
  const sense=accountMode&&char.permissions?.[14]===true,permissions=char.permissions;
  const active=new AbortController();
  const stop=()=>active.abort();
  const signal=accountMode?AbortSignal.any([window.snowAccount.signal,active.signal]):active.signal;
  const stillAllowed=()=>state.settings.toggle0&&state.roles.includes(char)&&state.habitWakeups?.[char.id]===queue&&
    (!accountMode||navigator.onLine&&!signal.aborted&&contactJobRole!==char.id&&
      !barPending.has(char.id)&&!chatJobs.has(char.id)&&desktopChar()===char&&char.permissions===permissions&&
      char.permissions?.[0]===true&&(!sense||char.permissions?.[14]===true)&&queue.updatedAt===stamp&&batch.every(([day,data])=>
      Object.entries(data).every(([key,value])=>queue.updates[day]?.[key]===value)));
  if(!stillAllowed())return;
  if(accountMode)window.addEventListener('offline',stop);
  habitWakeJob=char.id;
  let combinedId,saved=false,failure;
  const previousAttempt=queue.attempted;
  queue.attempted=signature;
  try{
    if(!await save()){queue.attempted=previousAttempt;return;}
    if(!stillAllowed()){
      queue.attempted=previousAttempt;
      await save();
      return;
    }
    // Only a due, saved batch can join an observation. An empty event queue
    // falls through to the ordinary check-in without a second model call.
    const event=sense?await senseContact({role:char.id,zone:Intl.DateTimeFormat().resolvedOptions().timeZone,habitAt:stamp},
      AbortSignal.any([signal,AbortSignal.timeout(45000)]),since):undefined;
    if(!stillAllowed())return;
    if(event?.busy){
      if(queue.attempted===signature){queue.attempted=previousAttempt;await save();}
      return;
    }
    const message=event?.message;
    if(event?.handled){
      if(!message||message.role!==char.id||message.author!=='char'||message.kind!=='proactive'||message.revoked||
        typeof message.id!=='string'||!message.id||typeof message.text!=='string'||!message.text.trim()||
        !Number.isSafeInteger(message.createdAt)||state.messages.some(m=>m.id===message.id))return;
      combinedId=message.id;
    }
    const text=combinedId?message.text.trim():(await requestGlobalText('habit-wake-up',{
      current:{text:'Send one check-in message about the queued habit records.'},
      history:recentCharText(char.id,8),persona:chatPersona(char),
      app:{today:localDay(new Date(now)),habitCheckins:JSON.stringify(batch.map(([date,details])=>({date,...details}))),...textResponseLanguage()}
    },AbortSignal.any([signal,AbortSignal.timeout(35000)]),undefined,{role:char.id,habitAt:stamp})).trim();
    if(!text||!stillAllowed())return;
    const reply={id:combinedId||uuid(),role:char.id,author:'char',kind:'habitCheckin',text,createdAt:combinedId?message.createdAt:Date.now()};
    const remaining={...queue.updates};
    for(const [day,values] of batch){
      const pending=Object.fromEntries(Object.entries(remaining[day]||{}).filter(([key,value])=>values[key]!==value));
      if(Object.keys(pending).length)remaining[day]=pending;else delete remaining[day];
    }
    queue.updates=remaining;
    state.messages.push(reply);
    const source={role:char.id,permissions:sense?[0,14]:[0],habit:true};
    if(!await (accountMode?pageWrites.saveState({source,onSaveError:error=>{failure=error;}}):save())){
      // A check-in made while awaiting the receipt owns its latest value.
      if(queue.updates===remaining)for(const [day,values] of batch)
        remaining[day]={...values,...remaining[day]};
      state.messages=state.messages.filter(message=>message!==reply);
      return;
    }
    saved=true;
    if(combinedId)globalThis.snowAccount?.confirmTurn?.(combinedId);
    lastHabitActivity=Date.now();
    showIncomingMessage(reply);
    if(route.page==='messages'||route.page==='chat'&&route.roleId===char.id)render();
  }catch(error){
    failure=error;
    if(error.message==='timed_event_busy'&&queue.attempted===signature&&stillAllowed()){
      queue.attempted=previousAttempt;
      await save();
    }
  }finally{
    habitWakeJob=false;
    if(accountMode){
      window.removeEventListener('offline',stop);
      if(combinedId)void modelClient().billResult?.(combinedId,saved?'saved':'save_failed',failure);
    }
  }
}
function openHabitSteps(){
  const imported=linkedSteps();
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog habit-steps-sheet';
  const sample=location.origin+location.pathname+'#snow-phone-steps=1234&date='+localDay();
  dialog.innerHTML='<form><h2>今日步数</h2><label class="line">步数<input name="steps" type="number" inputmode="numeric" min="0" max="999999" step="1" required value="'+
    (imported??habitRecord()['habit-steps']??'')+'"></label>'+
    '<details><summary>快捷指令导入格式</summary><p>用今天的日期和步数替换链接里的示例，再用本浏览器打开。</p><p style="overflow-wrap:anywhere">'+esc(sample)+'</p></details>'+
    '<div class="row"><button type="button" class="soft" data-steps-cancel>取消</button><button class="primary">保存</button></div></form>';
  const form=dialog.querySelector('form');
  form.querySelector('[data-steps-cancel]').addEventListener('click',()=>dialog.close());
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const updated=recordHabit('habit-steps',form.elements.steps.valueAsNumber);
    dialog.close();
    if(updated)render();
    if(imported===undefined)return;
    // An earlier quota error can leave the same value pending in this tab.
    const saved=updated?await updated:!pageWrites.pendingStateSave||await save();
    if(saved&&imported===linkedSteps())history.replaceState(history.state,'',location.pathname+location.search);
  });
  showTemporaryDialog(dialog,true);
}
function linkedSteps(){
  if(accountMode)return;
  const values=new URLSearchParams(location.hash.slice(1));
  const count=values.get('snow-phone-steps')??values.get('nellie-steps');
  if(values.get('date')===localDay()&&/^\d{1,6}$/.test(count))return Number(count);
}
function clickHabit(b){
  if(b.dataset.habit){
    const id=b.dataset.habit,value=habitRecord()[id]||0;
    if(id==='habit-steps'){if(accountMode)go('sense');else openHabitSteps();}
    else if((id!=='habit-meals'||value<3)&&recordHabit(id,value+1))render();
    return;
  }
  return false;
}

  return {habitRecord,habitChatContext,habitButton,showHabitUndo,undoHabit,pendingHabitWakeup,
    senseContact,flushHabitWakeup,openHabitSteps,linkedSteps,clickHabit,
    get habitDisplayDay(){return habitDisplayDay;},
    set habitDisplayDay(value){habitDisplayDay=value;},
    get lastHabitActivity(){return lastHabitActivity;},
    get habitWakeJob(){return habitWakeJob;},get contactJobRole(){return contactJobRole;},
    set contactJobRole(value){contactJobRole=value;}};
}
