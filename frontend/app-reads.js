function createAppReads({phoneDialogs,legacyStore,permissionNames,route,role,name,localDay,calendarMonthEvents,
    habitChatContext,relationshipDate,hasForegroundTools,modelClient,canViewMoment,
    voiceAddressText,notesEntries,sharedBookForRole},linked){
function appToolText(text,max){
  return Array.from(text.trim()).slice(0,max).join('').slice(0,max).replace(/[\uD800-\uDBFF]$/u,'');
}
function appToolLocalDate(date){
  return typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&
    !Number.isNaN(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;
}
function readCalendarForTool(events,id,args,now,upcoming){
  const today=localDay(now);
  const end=new Date(now.getTime());
  const minDate=upcoming?today:args.startDate;
  if(upcoming)end.setDate(end.getDate()+(args.days??7)-1);
  const maxDate=upcoming?localDay(end):args.endDate;
  if(!appToolLocalDate(minDate)||!appToolLocalDate(maxDate)||minDate>maxDate||
    Date.parse(maxDate)-Date.parse(minDate)>30*86400000)throw Error('invalid_tool_arguments');
  const options=upcoming?['days','limit']:['startDate','endDate','limit'];
  const limit=args.limit??(upcoming?3:5);
  if(Object.keys(args).some(key=>!options.includes(key))||
    !Number.isInteger(limit)||limit<1||limit>(upcoming?5:10)||
    (args.days!==undefined&&(!Number.isInteger(args.days)||args.days<1||args.days>14)))throw Error('invalid_tool_arguments');
  const own=(Array.isArray(events)?events:[]).filter(e=>e?.role===id&&e.id!=='anniversary'&&appToolLocalDate(e.date)&&
    typeof e.title==='string'&&e.title.trim());
  const monthOf=date=>+date.slice(0,4)*12+(+date.slice(5,7)-1);
  const first=monthOf(minDate),last=monthOf(maxDate);
  const matches=new Map();
  const localTime=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  for(let month=first;month<=last;month++){
    const label=String(Math.floor(month/12)).padStart(4,'0')+'-'+String(month%12+1).padStart(2,'0');
    for(const event of calendarMonthEvents(own,label)){
      const date=event.date;
      if(date.slice(0,7)!==label||date<minDate||date>maxDate)continue;
      const time=/^([01]\d|2[0-3]):[0-5]\d$/.test(event.time)?event.time:'';
      if(upcoming&&date===today&&time&&time<localTime)continue;
      const title=appToolText(event.title,60);
      if(title)matches.set(JSON.stringify([event.id??null,date,time,title]),{date,time,title});
    }
  }
  const entries=[...matches.values()].sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  let selected=entries.slice(0,limit);
  while(new TextEncoder().encode(JSON.stringify(selected)).length>600)selected=selected.slice(0,-1);
  return {status:selected.length?'ok':'empty',data:{events:selected},truncated:selected.length<entries.length};
}
async function sharedNotesForTurn(snapshot,id,event){
  const scope=event?.noteScope;
  const denied=()=>{throw Error('tool_permission_denied');};
  if(id!=='synthetic-f3-notes'||!Array.isArray(scope)||!scope.length||scope.length>32||
    !Array.isArray(snapshot.notes)||!globalThis.crypto?.subtle)return denied();
  const selected=new Map();
  for(const item of scope){
    if(typeof item?.id!=='string'||!item.id.trim()||item.id==='legacy-note'||selected.has(item.id))return denied();
    selected.set(item.id,null);
  }
  for(const note of snapshot.notes){
    if(!selected.has(note?.id))continue;
    if(selected.get(note.id))return denied();
    selected.set(note.id,note);
  }
  return Promise.all(scope.map(async version=>{
    const note=selected.get(version.id);
    if(!note||!Number.isSafeInteger(note.updatedAt)||note.updatedAt!==version.updatedAt||
      typeof note.title!=='string'||note.title.length>120||typeof note.body!=='string'||note.body.length>20000)return denied();
    const bytes=new TextEncoder().encode(JSON.stringify([note.id,note.updatedAt,note.title,note.body]));
    const hash=await globalThis.crypto.subtle.digest('SHA-256',bytes);
    const digest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
    if(digest!==version.digest)return denied();
    return note;
  }));
}
function privateRoleFlag(char,feature){
  const row=permissionNames.find(([key])=>key===feature);
  return Boolean(row&&char?.permissions?.[row[1]]===true);
}
async function choosePrivateItem(items,label,describe){
  if(!items.length)throw Error('tool_unavailable');
  if(items.length===1)return items[0];
  const answer=await phoneDialogs.prompt(label+'\n'+items.map((item,i)=>(i+1)+'. '+appToolText(describe(item),45)).join('\n'));
  if(answer===null)throw Object.assign(Error('tool_cancelled'),{declined:true});
  if(!answer||!/^\d+$/.test(answer)||!items[Number(answer)-1])throw Error('tool_cancelled');
  return items[Number(answer)-1];
}
async function approvePrivateAction(id,description){
  const actor=role();
  if(!hasForegroundTools()||route.roleId!==id||route.page!=='chat'||!actor)throw Error('tool_cancelled');
  const accepted=await phoneDialogs.confirm(name(actor)+'\n'+description);
  if(route.roleId!==id||route.page!=='chat'||role()!==actor)throw Object.assign(Error('tool_cancelled'),{targetChanged:true});
  if(!accepted)throw Object.assign(Error('tool_cancelled'),{declined:true});
}
function privateNotes(source,id){
  const entries=notesEntries(source);
  const seen=new Set(),duplicates=new Set();
  for(const entry of entries){
    if(seen.has(entry?.id))duplicates.add(entry?.id);
    seen.add(entry?.id);
  }
  return entries.filter(n=>typeof n?.id==='string'&&n.id&&n.id.length<=128&&!duplicates.has(n.id)&&
    (!n.authorRole||n.authorRole===id)&&typeof n.body==='string'&&n.body.trim());
}
async function privateNote(source,id,append){
  const note=await choosePrivateItem(privateNotes(source,id),
    voiceAddressText('选择一条备忘录编号','Choose a note number'),item=>item.title||item.body);
  await approvePrivateAction(id,(append?voiceAddressText('追加到备忘录','Append to note'):voiceAddressText('本次向模型分享备忘录摘录','Share an excerpt with the model this time'))+
    '\n'+appToolText(note.title||note.body,80)+(append?'\n\n'+append:''));
  return note;
}
const privateReads=[
  ['read_daily_checkins',[globalThis.SnowPhoneModelClient?.accountTools?'habits.read':'character.schedule.read',snapshot=>{
    const day=localDay();
    return {day,...JSON.parse(habitChatContext(snapshot.habitCheckins?.[day]||{})||'{}')};
  }]],
  ['read_relationship_date',['calendar.read',async(snapshot,id)=>{
    await approvePrivateAction(id,voiceAddressText('本次读取双方已设置的纪念日？','Read the saved anniversary this time?'));
    return {date:relationshipDate(snapshot,id)||null};
  }]],
  ['read_character_diary',['character.schedule.read',async(snapshot,id,{day})=>{
    await approvePrivateAction(id,voiceAddressText('本次分享角色日记摘录？','Share a character diary excerpt this time?')+' '+day);
    const entry=snapshot.roles.find(item=>item.id===id)?.chatDaily?.diaries?.find(item=>item.day===day);
    return {day,excerpt:entry?.text?appToolText(entry.text,320):null};
  }]],
  ['read_shared_reading_position',['book.annotate',async(_snapshot,id,_args,_now,target)=>{
    const book=target??sharedBookForRole(id);
    if(!book||linked.bookReader.deletingBooks.has(book.id))throw Error('tool_unavailable');
    await approvePrivateAction(id,voiceAddressText('本次读取共读位置？','Read the shared book position this time?')+' '+book.title);
    const chapter=book.chapters?.findLast(item=>item.offset<=book.anchor)?.title;
    return {chapter:chapter?appToolText(chapter,128):null,anchor:book.anchor};
  }]],
  ['read_visible_moments',['moments.publish',async(snapshot,id)=>{
    const excerpts=(snapshot.posts||[]).filter(p=>p.author===id&&canViewMoment(p,id)&&p.text).slice(-3).map(p=>appToolText(p.text,160));
    await approvePrivateAction(id,voiceAddressText('本次分享角色最近的朋友圈摘录？','Share recent character post excerpts this time?')+'\n'+excerpts.join('\n'));
    return {excerpts};
  }]]
];
function validAgreementTitle(text){
  return typeof text==='string'&&text.trim()&&text.length<=80&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text);
}
function calendarSlotValid(date,time){
  if(!appToolLocalDate(date)||typeof time!=='string'||time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return false;
  const local=new Date(date+'T'+(time||'12:00'));
  return localDay(local)===date&&(!time||local.getHours()===Number(time.slice(0,2))&&local.getMinutes()===Number(time.slice(3)));
}
function matchingAgreements(rows,target){
  const own=rows.filter(e=>e.role===target.role);
  return calendarMonthEvents(own,target.date.slice(0,7)).filter(e=>e.date===target.date&&e.time===target.time&&e.title===target.title);
}
async function requireCalendarReceipt(event,removed=false){
  let rows;
  if(legacyStore.readBook){
    const life=modelClient().characterLifeStore({source:'sqlite'});
    rows=life.projectEvents(await life.read(event.role,{view:'calendar'}));
  }else rows=legacyStore.readState().events;
  const saved=rows.filter(e=>e.id===event.id);
  if(removed?saved.length!==0:saved.length!==1||['role','date','time','title','repeat','note'].some(k=>saved[0][k]!==event[k]))
    throw Error('calendar_receipt_missing');
}

  return {appToolText,appToolLocalDate,readCalendarForTool,sharedNotesForTurn,privateRoleFlag,
    choosePrivateItem,approvePrivateAction,privateNotes,privateNote,privateReads,
    validAgreementTitle,calendarSlotValid,matchingAgreements,requireCalendarReceipt};
}
