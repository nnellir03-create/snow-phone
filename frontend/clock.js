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
  function archiveClock(locale){
    const clock=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'});
    let previous,minute,day,label;
    return time=>{
      if(!Number.isFinite(time)||Math.abs(time)>8640000000000000){
        previous=undefined;
        return {label:'',separator:false};
      }
      const current=Math.floor(time/60000);
      let separator=!previous||time-previous>=900000;
      if(current!==minute){
        const date=new Date(time),nextDay=localDay(date);
        separator||=day!==nextDay;
        day=nextDay;
        minute=current;
        label=clock.format(date);
      }
      previous=time;
      return {label,separator};
    };
  }
  return {sampleLocalTime,clockTime,paintClock,archiveClock};
}
