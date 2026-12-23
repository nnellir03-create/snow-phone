function createPhoneClock(localDay) {
  // Time awareness (behavior2). Every field comes from one Date sample so the date, clock,
  // weekday and offset cannot disagree across midnight or a DST boundary.
  const localWeekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  function sampleLocalTime(now=new Date()){
    const pad=value=>String(value).padStart(2,'0');
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    return {localDate:localDay(now),localTime:pad(now.getHours())+':'+pad(now.getMinutes()),
      weekday:localWeekdays[now.getDay()],timeZone:typeof zone==='string'&&zone?zone:undefined,
      utcOffsetMinutes:-now.getTimezoneOffset(),capturedAt:now.toISOString()};
  }
  return {sampleLocalTime};
}
