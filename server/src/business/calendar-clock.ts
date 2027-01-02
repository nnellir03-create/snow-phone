export const dayMs=86400000;

// Resolve local wall times in the subscription's zone, independently of the
// server clock. Skip a spring-forward gap and choose the first repeated minute.
export function calendarClock(zone:string){
  const format=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const local=(at:number)=>{
    const p=Object.fromEntries(format.formatToParts(at).map(part=>[part.type,part.value]));
    return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
  };
  return {
    day:(at:number)=>Date.parse(local(at).slice(0,10)),
    instant(label:string){
      const wall=Date.parse(label+'Z');
      for(const sample of [wall-dayMs,wall+dayMs]){
        const offset=Date.parse(local(sample)+'Z')-sample;
        const at=wall-offset;
        if(local(at)===label)return at;
      }
    }
  };
}
