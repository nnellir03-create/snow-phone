function createDailyWork({legacyStore,state,pageWrites,systemText,route,view,esc,role,modelConversation,
    archiveModelOutput,save,saveState,localDay,openedAt,accountMode,normalizeSchedule,
    parseCharacterSchedule,chatInsights,chatJobs,requestGlobalText,textResponseLanguage,
    characterPersona,refreshChatThread,voiceAddressText,queueTimedCheck},linked){
const dailyCharacterRuns=new Set(),dailyCharacterFailures=new Set();
const dailyUnknown=new Set(),dailyPending=new Map();
// Only local commits count. Loading older history or crossing an old message's timestamp is not a new event.
const dailyChanges=new WeakMap();
function dailyChange(char){
  if(globalThis.snowAccount?.openedAt)queueTimedCheck();
  if(!dailyChanges.has(char))dailyChanges.set(char,{sources:new WeakSet()});
  return dailyChanges.get(char);
}
const dailyZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
function dailyDates(now){
  const normal=new Date(now),oldest=new Date(now);
  if(now.getHours()<20)normal.setDate(normal.getDate()-1);
  oldest.setDate(oldest.getDate()-7);
  return {schedule:localDay(now),diary:localDay(normal),oldest:localDay(oldest)};
}
function dailyMaterial(char,item,now){
  return typeof item.text==='string'&&item.text.trim()&&item.text.length<=16000&&
    (item.author==='user'||item.author==='char')&&(!item.kind||item.kind==='voiceMessage')&&
    (!item.role||item.role===char.id)&&!item.revoked&&(!accountMode||!legacyStore.isHistoryOnly?.(char.id,item.id))&&
    Number.isSafeInteger(item.createdAt)&&item.createdAt<=now.getTime();
}
function dailyHistory(char,kind,day,now){
  return modelConversation(char.id).filter(item=>dailyMaterial(char,item,now)&&
    (kind==='schedule'||localDay(new Date(item.createdAt))===day)).slice(kind==='schedule'?-12:-40);
}
function scheduleClock(now,last){
  const hm=date=>date.toTimeString().slice(0,5);
  return {localTime:hm(now),lastMessageAt:localDay(last)+' '+hm(last)};
}
function hasDailyEntry(char,kind,day){
  const data=char?.chatDaily;
  return kind==='schedule'?data?.schedule?.day>=day&&typeof data.schedule.text==='string'&&Boolean(parseCharacterSchedule(data.schedule.text)):
    data?.diaries?.some(entry=>entry.day===day);
}
function withDailyEntry(char,kind,entry){
  const old=char.chatDaily;
  return kind==='schedule'?{...old,schedule:entry}:{...old,diaries:[...(old?.diaries||[]),entry].sort((a,b)=>a.day.localeCompare(b.day))};
}
function refreshDailyPanel(char,diary=false){
  if(route.page!=='chat'||route.roleId!==char.id)return;
  if(diary)document.querySelector('dialog.character-diary[open]')?.dispatchEvent(new Event('diary-saved'));
  if(chatJobs.has(route.roleId))return;
  const thread=view.querySelector('#thread');
  if(diary&&thread)refreshChatThread(thread);
  refreshChatInsights();
}
function refreshChatInsights(){
  const panel=view.querySelector('#chatInsights');
  if(panel){
    const hidden=panel.hidden;
    panel.outerHTML=chatInsights();
    view.querySelector('#chatInsights').hidden=hidden;
  }
}
function dailyRetryButtons(char){
  const now=new Date(),date=new Date(now);
  if(now.getHours()<20)date.setDate(date.getDate()-1);
  return ['schedule','diary'].map(kind=>{
    const day=localDay(kind==='schedule'?now:date);
    const key=JSON.stringify([char.id,kind,day]);
    if(!dailyUnknown.has(key))return '';
    const label=kind==='schedule'?systemText('日程'):systemText('日记');
    return '<button type="button" class="insight" data-retry-daily="'+esc(key)+'">'+esc(label+' · '+day)+
      voiceAddressText(' · 结果未知，可能已消耗额度。手动重试',' · Result unknown. Usage may apply. Retry manually')+'</button>';
  }).join('');
}
async function refreshCharacterDaily(now=new Date(),manualKey,after,tasks){
  if(globalThis.snowAccount?.signal.aborted||!navigator.onLine||new URLSearchParams(location.search).has('maintenance')||!globalThis.SnowPhoneModelClient)return;
  const client=globalThis.SnowPhoneModelClient;
  const managed=client.dailyManaged||[];
  const dates=dailyDates(now);
  const due=kind=>!after||dates[kind]>after[kind];
  if(managed.some(due)){
    try{
      await client.refreshDaily(client.ownerBudget?'Asia/Hong_Kong':Intl.DateTimeFormat().resolvedOptions().timeZone||'',AbortSignal.timeout(75000));
      await pageWrites.refreshDaily(()=>{
        if(route.page!=='chat'||chatJobs.has(route.roleId))return;
        if(linked.chatHistoryApi.archivedChat?.current())return refreshDailyPanel(role(),true);
        refreshChatInsights();
        const staged=view.querySelector('#thread .chat-staged');
        for(const entry of role()?.chatDaily?.diaries||[]){
          if(/^\d{4}-\d{2}-\d{2}$/.test(entry.day)&&!view.querySelector('[data-open-character-diary="'+entry.day+'"]'))
            staged?.insertAdjacentHTML('beforebegin','<button type="button" class="chat-diary-notice" data-open-character-diary="'+entry.day+'">对方更新了日记</button>');
        }
      });
    }catch{/* Managed generation never falls back to a stale tab. */}
  }
  if(manualKey){
    const [id,kind,day]=JSON.parse(manualKey);
    return requestCharacterDaily(state.roles.find(item=>item.id===id),kind,day,'manual',undefined,undefined,true,now);
  }
  const occupied=id=>tasks&&chatJobs.has(id);
  for(const char of state.roles){
    const change=dailyChanges.get(char);
    for(const kind of ['schedule','diary']){
      if(occupied(char.id))break;
      if(tasks&&dailyPending.size&&dailyPending.has(JSON.stringify([char.id,kind,dates[kind]]))){
        await requestCharacterDaily(char,kind,dates[kind],'pending',undefined,undefined,false,now);
        continue;
      }
      if(tasks?!tasks.some(task=>task.role===char.id&&task.kind===kind&&task.day===dates[kind]):!due(kind)){
        if(!change||dates[kind]!==dates.schedule||hasDailyEntry(char,kind,dates[kind]))continue;
        if(!dailyHistory(char,kind,dates[kind],now).some(item=>change.sources.has(item)||change[kind]?.has(item)))continue;
      }
      await requestCharacterDaily(char,kind,dates[kind],'auto',undefined,undefined,false,now);
    }
  }
  if(!accountMode)return;
  // Only retry a date the role already selected. Never scan old days to invent a request.
  for(const key of dailyPending.keys()){
    const [id,kind,day]=JSON.parse(key);
    if(day!==dates[kind]&&!occupied(id))await requestCharacterDaily(state.roles.find(r=>r.id===id),kind,day,'pending');
  }
  if(client.accountTools&&state.settings.behavior4===true&&state.roles.some(r=>r.permissions?.[12]||r.permissions?.[11])){
    try{
      const since=after?(window.snowAccount?.openedAt??openedAt):undefined;
      for(const {role,kind,day} of await globalThis.snowDailyRetries(since)){
        if(occupied(role))continue;
        await requestCharacterDaily(state.roles.find(r=>r.id===role),kind,day,'mcp');
      }
    }catch{/* An unavailable account must not trigger a local retry. */}
  }
}
const dailyGenAttemptLimit=3;
// Failure state is persisted per role, task and local day so a page refresh cannot
// retry without bound. It never marks the task as done and never fakes a result.
async function recordDailyFailure(attemptKey,error){
  const previous=state.settings.dailyGenAttempts||{};
  const next={...previous,[attemptKey]:{attempts:(Number(previous[attemptKey]?.attempts)||0)+1,
    code:String(error?.message||error?.code||'failed').slice(0,80),at:Date.now()}};
  const keys=Object.keys(next);
  for(const stale of keys.slice(0,Math.max(0,keys.length-120)))delete next[stale];
  state.settings.dailyGenAttempts=next;
  // When the browser cannot persist, the in-memory block still stops retries for this
  // session and the task keeps its not-done state.
  await save();
}
async function requestCharacterDaily(char,kind,day,source,guard,outerSignal,confirmUnknown=false,now=new Date(),inline){
  const client=globalThis.SnowPhoneModelClient;
  const result=(status,created=false)=>({status,day,created});
  if(!client||client.dailyManaged?.includes(kind))return result('disabled');
  const session=globalThis.snowAccount?.signal;
  if(session)outerSignal=outerSignal?AbortSignal.any([session,outerSignal]):session;
  if(!navigator.onLine||new URLSearchParams(location.search).has('maintenance'))return result('offline');
  if(!char||!state.roles.includes(char))return result('disabled');
  const key=JSON.stringify([char.id,kind,day]),pending=dailyPending.get(key);
  if(source==='pending'&&!pending)return result('invalid');
  const origin=pending?.source||source,mcp=origin==='mcp',manual=origin==='manual';
  // A chat entry is already part of a billed answer. Validate it before claiming
  // the day and never substitute a fresh generation when the payload is missing.
  if(inline!==undefined&&(pending||!mcp||source!=='mcp'||!accountMode||typeof inline?.text!=='string'||!inline.text.trim()||
      inline.text.length>1800||kind==='schedule'&&!parseCharacterSchedule(inline.text)))return result('invalid');
  const dates=dailyDates(now);
  const date=new Date(day+'T12:00:00');
  if(!['schedule','diary'].includes(kind)||!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(date.getTime())||localDay(date)!==day||
     (kind==='schedule'?day!==dates.schedule:day>dates.schedule||!manual&&day!==dates.diary&&(!mcp||day>=dates.schedule||day<dates.oldest)))return result('invalid');
  const allowed=()=>state.roles.includes(char)&&(!accountMode||char.permissions?.[kind==='schedule'?11:12]===true)&&
    (!mcp||client.accountTools&&state.settings.behavior4===true)&&!outerSignal?.aborted;
  if(!allowed())return result('disabled');
  const done=()=>hasDailyEntry(char,kind,day)||hasDailyEntry(legacyStore.readState()?.roles?.find(item=>item.id===char.id),kind,day);
  if(hasDailyEntry(char,kind,day)){dailyPending.delete(key);dailyUnknown.delete(key);return result('saved');}
  if(dailyCharacterRuns.has(key))return result('running');
  const attemptKey=char.id+'|'+kind+'|'+day;
  const attempts=Number(state.settings.dailyGenAttempts?.[attemptKey]?.attempts)||0;
  if(!accountMode&&!manual&&(attempts>=dailyGenAttemptLimit||dailyCharacterFailures.has(key)))return result('failed');
  const history=dailyHistory(char,kind,day,now);
  if(!history.length)return result('no_history');
  const timeAware=kind==='schedule'&&state.settings.behavior2===true;
  const stamp=items=>JSON.stringify([timeAware,...items.map(item=>[item.id,item.author,item.createdAt,item.text])]);
  const snapshot=stamp(history);
  if(pending&&pending.snapshot!==snapshot){dailyPending.delete(key);return result('changed');}
  const current=()=>{
    guard?.();
    return allowed()&&!done()&&(!timeAware||state.settings.behavior2===true)&&stamp(dailyHistory(char,kind,day,now))===snapshot;
  };
  const wasUnknown=dailyUnknown.has(key);
  dailyCharacterRuns.add(key);
  const run=async lock=>{
    if(!lock)return result('running');
    if(!navigator.onLine)return result('offline');
    if(done())return result('saved');
    if(!current())return result('disabled');
    const due=new Date(day+'T'+(kind==='schedule'?'00:00':'20:00')).getTime();
    const options={day,zone:dailyZone(),manual,mcp,confirmUnknown};
    let ticket=pending?.ticket;
    const claim=extra=>globalThis.snowClaimDaily(char.id,kind,due,{...options,...extra});
    if(accountMode&&!pending){
      await guard?.permit?.();
      if(!current())return result('disabled');
      const response=await claim({});
      if(!response?.claimed){
        if(response?.status==='unknown')dailyUnknown.add(key);
        else if(response?.status)dailyUnknown.delete(key);
        return result(response?.status||'unavailable');
      }
      ticket=response.token;
      dailyUnknown.delete(key);
    }
    const settle=async status=>!ticket||(await claim({token:ticket,result:status}))?.accepted===true;
    const timeout=AbortSignal.timeout(35000);
    const signal=outerSignal?AbortSignal.any([timeout,outerSignal]):timeout;
    let text,generated=pending?.generated;
    try{
      if(!current()){await settle(inline?'unknown':'failed');return result('changed');}
      text=pending?.entry.text??inline?.text??await requestGlobalText('character-'+kind,{
        current:{text:kind==='schedule'?'Write the character’s schedule for the supplied day.':'Write the character’s diary for the supplied day.'},
        history:history.map(item=>({role:item.author==='user'?'user':'assistant',text:item.text})),
        persona:characterPersona(char),
        app:{day,...textResponseLanguage(),...timeAware&&scheduleClock(now,new Date(history.at(-1).createdAt))}
      },signal,accountMode?result=>{generated={text:result.text,requestId:result.requestId,attemptId:result.attemptId};}:undefined,
      {role:char.id,source:manual?'manual':mcp?'mcp':'automatic'},
      accountMode?{role:char.id,kind,day,time:due,zone:options.zone,token:ticket,mcp,manual}:undefined);
    }catch(error){
      const unknown=!!inline||signal.aborted||error?.billing==='unknown'||[408,504,524].includes(error?.status)||
        /abort|timeout|timed_out|connection|unreachable|incomplete|HTTP 504|network|cancelled/i.test(error?.name+' '+error?.message);
      if(unknown&&accountMode)dailyUnknown.add(key);
      await settle(unknown?'unknown':'failed');
      throw error;
    }
    if(kind==='schedule'&&typeof text==='string')text=normalizeSchedule(text)??'';
    const entry=pending?.entry??{day,text:typeof text==='string'?text.trim().slice(0,1800):'',createdAt:Date.now()};
    if(!entry.text||(kind==='schedule'&&!parseCharacterSchedule(entry.text))){
      void client.billResult?.(generated?.requestId,'invalid');
      await settle('failed');
      throw Error('invalid_provider_output');
    }
    if(!current()){void client.billResult?.(generated?.requestId,'discarded');await settle('unknown');return result('changed');}
    if(accountMode){
      // The private output archive is also a write. Defer it until the authorized
      // diary or schedule is saved, including when the page retries persistence.
      try{await guard?.permit?.();}
      catch{void client.billResult?.(generated?.requestId,'discarded');dailyPending.delete(key);await settle('unknown');return result('disabled');}
      const permissions=pending?.permissions||[...(guard?.source?.permissions||[]),kind==='schedule'?11:12];
      dailyPending.set(key,{ticket,entry,source:origin,snapshot,generated,permissions});
      if(!await settle('check')||!current()){
        void client.billResult?.(generated?.requestId,'discarded');
        dailyPending.delete(key);
        await settle('unknown');
        return result('changed');
      }
      let failure;
      const update={char,kind,entry,current,source:{role:char.id,permissions},onCommit:guard?.onDailyCommit};
      if(!await saveState({dailyUpdate:update,onSaveError:error=>{failure=error;}})){
        guard?.onSaveError?.(failure);
        void client.billResult?.(generated?.requestId,'save_failed',failure);
        return result('unsaved');
      }
    }else{
      const previous=char.chatDaily;
      char.chatDaily=withDailyEntry(char,kind,entry);
      if(!await save()){char.chatDaily=previous;throw Error('角色动态未保存。');}
    }
    dailyPending.delete(key);
    dailyUnknown.delete(key);
    refreshDailyPanel(char,kind==='diary');
    if(!await settle('saved'))return result('unconfirmed');
    if(generated){
      void client.billResult?.(generated.requestId,'saved');
      await archiveModelOutput('character-'+kind,'text',generated.text,generated.requestId,char.id,generated.attemptId);
    }
    return result('saved',true);
  };
  try{
    return navigator.locks?await navigator.locks.request('snow-phone-character-daily:'+key,{ifAvailable:true},run):await run(true);
  }catch(error){
    if(!accountMode){
      dailyCharacterFailures.add(key);
      await recordDailyFailure(attemptKey,error);
    }
    if(error?.message==='context_budget_exceeded')return result('too_long');
    if(['daily_task_invalid','daily_task_changed'].includes(error?.message))return result('changed');
    if(kind==='schedule'&&error?.message==='invalid_provider_output')return result('invalid_schedule');
    return result(dailyUnknown.has(key)?'unknown':'failed');
  }finally{
    dailyCharacterRuns.delete(key);
    if(wasUnknown!==dailyUnknown.has(key))refreshDailyPanel(char);
  }
}

  return {dailyCharacterFailures,dailyUnknown,dailyPending,dailyChange,dailyZone,dailyDates,
    dailyMaterial,dailyHistory,hasDailyEntry,withDailyEntry,dailyRetryButtons,
    refreshCharacterDaily,requestCharacterDaily,refreshChatInsights};
}
