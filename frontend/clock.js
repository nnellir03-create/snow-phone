function createPhoneClock(localDay) {
  // Time awareness (behavior2). Every field comes from one Date sample so the date, clock,
  // weekday and offset cannot disagree across midnight or a DST boundary.
  const localWeekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const pad=value=>String(value).padStart(2,'0');
  const clockTime=(now=new Date())=>pad(now.getHours())+':'+pad(now.getMinutes());
  function paintClock(view,now,locale){
    const clock=view.querySelector('#clock,[data-inspect-clock]');
    if(!clock)return;
    const time=clockTime(now);
    if(clock.textContent!==time)clock.textContent=time;
    const today=view.querySelector('#today');
    if(!today)return;
    const date=locale==='zh-CN'? (now.getMonth()+1)+'月'+now.getDate()+'日星期'+'日一二三四五六'[now.getDay()]:
      now.toLocaleDateString(locale,{month:'long',day:'numeric',weekday:'long'});
    if(today.textContent!==date)today.textContent=date;
  }
  function sampleLocalTime(now=new Date()){
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    return {localDate:localDay(now),localTime:clockTime(now),
      weekday:localWeekdays[now.getDay()],timeZone:typeof zone==='string'&&zone?zone:undefined,
      utcOffsetMinutes:-now.getTimezoneOffset(),capturedAt:now.toISOString()};
  }
  // Each history page has its own separator and locale. Adjacent messages often share a minute.
  function archiveClock(locale,now=new Date()){
    const clock=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'});
    const yesterday=new Date(now);
    yesterday.setDate(now.getDate()-1);
    const today=localDay(now),priorDay=localDay(yesterday);
    let previous,minute,day,label,short,divider;
    return time=>{
      if(!Number.isFinite(time)||Math.abs(time)>8640000000000000){
        previous=undefined;
        return {label:'',separator:false};
      }
      const current=Math.floor(time/60000);
      let separator=previous===undefined||time-previous>=900000;
      if(current!==minute){
        const date=new Date(time),nextDay=localDay(date);
        separator||=day!==nextDay;
        day=nextDay;
        minute=current;
        label=clock.format(date);
        short=clockTime(date);
        divider=day===today?(locale==='en'?'Today ':'今天 ')+short:
          day===priorDay?(locale==='en'?'Yesterday ':'昨天 ')+short:label;
      }
      previous=time;
      return {label,separator,short,divider};
    };
  }
  // The service owns deadlines. Merge simultaneous resume and timer reads, but
  // never deliver a response to a restored page or a different time zone.
  function accountWork(read,apply){
    let pending,again;
    return async function poll(changed=false){
      const {signal,openedAt}=globalThis.snowAccount;
      if(!openedAt||signal.aborted||!navigator.onLine)return;
      // A regular timer takes precedence over a source-only follow-up.
      if(pending===signal){again=(again??true)&&changed;return;}
      pending=signal;
      again=undefined;
      const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
      try{
        const {now,day,tasks}=await read({zone,openedAt},AbortSignal.any([signal,AbortSignal.timeout(10000)]));
        if(signal.aborted||!navigator.onLine||!Number.isSafeInteger(now)||now<openedAt||
          localDay(new Date(now))!==day||!Array.isArray(tasks)||zone!==(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'))return;
        apply(now,day,tasks.filter(task=>task&&typeof task.role==='string'&&
          (task.day===day||task.kind==='diary'||task.kind==='desktop-note-plan'||task.kind==='desktop-note-evaluate'||task.kind==='garden-note-evaluate')),openedAt,changed);
      }catch{/* A failed read cannot authorize local guesses about account work. */}
      finally{
        if(pending===signal){
          pending=undefined;
          if(again!==undefined&&!signal.aborted)void poll(again);
        }
      }
    };
  }
  return {sampleLocalTime,clockTime,paintClock,archiveClock,accountWork};
}
