function createCalendar({phoneDialogs,state,systemLocale,systemText,route,historyStack,esc,name,avatar,heading,
    headingAction,saveState,localDay,relationshipDate,field,readCharacterActivity,
    showChatSource,voiceAddressText,render,go,openPage,uuid}){
let selectedDay=localDay(), visibleMonth=selectedDay.slice(0,7), eventDraft={};
const calendarRepeats=[['never','从不循环'],['monthly','每月循环'],['yearly','每年循环']];
function calendarRepeat(value){
  return calendarRepeats.some(([id])=>id===value)?value:'never';
}
function calendarOccurrence(event,month){
  const repeat=calendarRepeat(event.repeat);
  if(repeat==='never'||month<=event.date.slice(0,7))return null;
  if(repeat==='yearly'&&month.slice(5)!==event.date.slice(5,7))return null;
  const date=month+event.date.slice(7);
  return localDay(new Date(date+'T12:00:00'))===date?{...event,date}:null;
}
function calendarMonthEvents(events,month){
  return [...events,...events.map(event=>calendarOccurrence(event,month)).filter(Boolean)];
}
function calendarEntries(month=visibleMonth,source=state){
  const entries=calendarMonthEvents(source.events||[],month);
  // A legacy global date remains in the backup only. Never infer its owner.
  for(const {id:role} of source.roles||[]){
    const anniversary=relationshipDate(source,role);
    if(!anniversary)continue;
    for(let year=+month.slice(0,4)-1;year<=+month.slice(0,4)+1;year++){
      const date=year+anniversary.slice(4);
      if(date>=anniversary&&localDay(new Date(date+'T12:00:00'))===date)entries.push({id:'anniversary',role,date,title:'纪念日',time:''});
    }
  }
  return entries.sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
}
function upcomingCalendar(role){
  const today=localDay();
  return calendarEntries(today.slice(0,7)).filter(e=>e.date>=today&&(!role||e.role===role));
}
function calendarScreen(){
  const [year,month]=visibleMonth.split('-').map(Number);
  const offset=(new Date(year,month-1,1).getDay()+6)%7;
  const entries=calendarEntries();
  const monthLabel=new Intl.DateTimeFormat(systemLocale(),{year:'numeric',month:'long'}).format(new Date(year,month-1,1));
  const weekdayFormat=new Intl.DateTimeFormat(systemLocale(),{weekday:'short'});
  const weekdays=Array.from({length:7},(_,index)=>weekdayFormat.format(new Date(2026,0,5+index)));
  const days=Array.from({length:new Date(year,month,0).getDate()},(_,i)=>{
    const day=visibleMonth+'-'+String(i+1).padStart(2,'0');
    const scheduled=entries.some(e=>e.date===day);
    return '<button type="button" class="calendar-day'+(scheduled?' has-event':'')+'" data-calendar-day="'+day+'" aria-label="'+day+(scheduled?' · '+systemText('有日程'):'')+'" aria-pressed="'+(day===selectedDay)+'" '+(day===localDay()?'aria-current="date"':'')+'>'+(i+1)+'</button>';
  }).join('');
  const unlocked=selectedDay===localDay()?state.roles.map(char=>{
    const activity=readCharacterActivity(char,new Date());
    return activity?'<p class="event-row" data-keep-language><b>'+esc(name(char))+' · '+voiceAddressText('当前日程','Current activity')+'</b><br>'+esc(activity)+'</p>':'';
  }).join(''):'';
  const rows=entries.filter(e=>e.date===selectedDay).map(e=>'<button class="soft event-row" '+(e.id==='anniversary'?'data-anniversary-role="'+esc(e.role)+'"':'data-calendar-event="'+esc(e.id)+'"')+'><b>'+esc(e.title)+'</b><br><small>'+esc(e.time||'全天')+(e.role?' · '+esc(name(state.roles.find(r=>r.id===e.role))):'')+'</small></button>').join('');
  return headingAction('日历','<button class="soft icon-key heading-end" data-calendar-event="" aria-label="新建日程">＋</button>')+
    '<div class="glass"><div class="row"><button class="primary" data-calendar-month="-1" aria-label="上个月">‹</button><b>'+esc(monthLabel)+'</b><button class="primary" data-calendar-month="1" aria-label="下个月">›</button></div>'+
    '<div class="calendar-grid">'+weekdays.map(d=>'<small>'+esc(d)+'</small>').join('')+'<span></span>'.repeat(offset)+days+'</div></div>'+
    '<div class="glass"><h2>'+selectedDay+'</h2>'+(rows||'<p class="muted">当天暂无安排</p>')+unlocked+'</div>';
}
function calendarPicker(title,key,value,choices){
  const current=choices.find(([id])=>id===value)||choices[0];
  const content=([,label,graphic])=>(graphic||'')+'<span'+(graphic?' data-keep-language':'')+'>'+esc(label)+'</span>';
  return '<div class="settings-list calendar-picker"><details><summary><span>'+title+'</span><output>'+content(current)+'</output></summary>'+
    choices.map(choice=>'<label class="reverse-peek-choice"><input type="radio" name="'+key+'" value="'+esc(choice[0])+'"'+
      (choice===current?' checked':'')+'><span class="calendar-option-content">'+content(choice)+'</span></label>').join('')+'</details></div>';
}
function eventScreen(){
  const e=eventDraft;
  return heading(e.id?'编辑日程':'新建日程')+'<form class="glass" id="calendarForm">'+field('标题','title',e.title)+field('日期','date',e.date,'date')+
    field('时间（留空为全天）','time',e.time,'time')+field('备注','note',e.note,'textarea')+
    calendarPicker('关联 Char','role',e.role,[['','无'],...state.roles.map(r=>[r.id,name(r),avatar(r)])])+
    calendarPicker('循环','repeat',calendarRepeat(e.repeat),calendarRepeats)+
    '<button class="primary">保存日程</button> '+(e.id?'<button type="button" class="soft" data-action="deleteEvent">删除日程</button> ':'')+
    (e.source?'<button type="button" class="soft" data-action="calendarSource">查看原消息</button>':'')+'</form>';
}
function newCalendarEvent(source){
  const messageId=source.id||(source.id=uuid());
  eventDraft={date:localDay(),role:source.role,title:'',note:source.text||'',source:{role:source.role,id:messageId}};
  go('calendarEvent');
}

async function saveManualEntry(form,manualEdit){
  if(form.dataset.saving)return false;
  form.dataset.saving='true';
  const buttons=form.querySelectorAll('button.primary,[data-action=deleteEvent]');
  for(const button of buttons)button.disabled=true;
  const saved=await saveState({manualEdit,onRejected(){
    delete form.dataset.saving;
    for(const button of buttons)button.disabled=false;
  }});
  return saved&&form.isConnected;
}
function saveCalendarChange(form,event){
  const id=event?.id??eventDraft.id;
  return saveManualEntry(form,()=>{
    const events=(state.events||[]).filter(item=>item.id!==id);
    if(event)events.push(event);
    return {events};
  });
}

function clickCalendar(e,b,action){
  if(b.dataset.calendarMonth){
    const [year,month]=visibleMonth.split('-').map(Number);
    visibleMonth=localDay(new Date(year,month-1+Number(b.dataset.calendarMonth),1)).slice(0,7);
    selectedDay=visibleMonth+'-01';render();return;
  }
  if(b.dataset.calendarDay){selectedDay=b.dataset.calendarDay;render();return;}
  if(b.dataset.calendarEvent!==undefined){
    eventDraft={...(state.events||[]).find(e=>e.id===b.dataset.calendarEvent)};
    eventDraft.date ||= selectedDay;
    go('calendarEvent');return;
  }
  if(action==='deleteEvent')return (async()=>{
    if(!b.form.dataset.saving&&await phoneDialogs.confirm(voiceAddressText('删除这条日程？','Delete this event?'))&&
       b.isConnected&&await saveCalendarChange(b.form)){
      historyStack.pop();openPage('app');
    }
  })();
  if(action==='calendarSource'){
    const source=eventDraft.source;
    const matches=state.messages.filter(m=>m.role===source.role&&source.id&&m.id===source.id);
    if(matches.length>1){phoneDialogs.alert(systemLocale()==='en'?'Original unavailable':'原消息不可定位');return;}
    showChatSource(matches[0]);
    return;
  }
  return false;
}
async function submitEvent(f,data){
    if(f.id==='calendarForm'){
      const title=data.get('title').trim(),date=data.get('date');
      if(!title||!date){phoneDialogs.alert('请填写标题和日期。');return;}
      const event={...eventDraft,id:eventDraft.id||uuid(),title,date,time:data.get('time'),note:data.get('note').trim(),
        role:data.get('role'),repeat:calendarRepeat(data.get('repeat'))};
      if(!await saveCalendarChange(f,event))return;
      selectedDay=date;visibleMonth=date.slice(0,7);
      if(historyStack.at(-1)?.appName==='日历'&&historyStack.at(-1)?.page==='app')historyStack.pop();
      route.appName='日历';openPage('app');return;
    }
}
function changePicker(t){
  if(t.matches('.calendar-picker input[type=radio]:checked')){
    const details=t.closest('details');
    details.querySelector('output').replaceChildren(...[...t.parentElement.querySelector('.calendar-option-content').children].map(node=>node.cloneNode(true)));
    return;
  }
}

  return {calendarMonthEvents,calendarEntries,upcomingCalendar,calendarScreen,eventScreen,
    newCalendarEvent,saveManualEntry,clickCalendar,submitEvent,changePicker};
}
