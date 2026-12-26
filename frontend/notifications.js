function createNotifications({state,systemLocale,route,pending,view,quoteText,draftQuotes,chatStaged,settingsHub,
    voiceAddressText,recordingApi,chatRecordingDrafts}){
// One local banner per saved turn. Never forward a chat preview to the OS.
let incomingTimer;
function dismissIncoming(){
  clearTimeout(incomingTimer);
  document.querySelector('.incoming-card')?.remove();
}
function chatComposerBusy(){
  const form=view.querySelector('#chatForm');
  return recordingApi.sttRecording||form&&(form.elements.message?.value||chatStaged.get(route.roleId)?.length||
    draftQuotes(route.roleId).length||chatRecordingDrafts.has(form)||pending.has(route.roleId));
}
function showIncomingMessage(message){
  if(message?.author!=='char'||message.revoked||message.voiceCall||document.hidden||
     route.page==='chat'&&route.roleId===message.role||chatComposerBusy()||document.querySelector('dialog[open],.voice-call'))return;
  const char=state.roles.find(item=>item.id===message.role);
  if(char)showMessageCard(char,message);
}
function showMessageCard(char,message){
  dismissIncoming();
  const card=document.createElement('button');
  card.className='incoming-card';
  card.type='button';
  card.setAttribute('aria-live','polite');
  const title=document.createElement('b'),label=document.createElement('span');
  card.setAttribute('data-keep-language','');
  const time=document.createElement('time');
  const at=new Date(Number.isSafeInteger(message?.createdAt)?message.createdAt:Date.now());
  time.dateTime=at.toISOString();
  time.textContent=at.toLocaleTimeString(systemLocale(),{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  title.textContent=char?.name||(char?'Char':'Snow Phone');
  label.textContent=message?quoteText(message):voiceAddressText('这是一条测试消息。','Test message');
  card.append(title,time,label);
  card.onclick=()=>{
    if(char&&state.roles.includes(char)&&!settingsHub.openAlert('chat',char.id))return;
    dismissIncoming();
  };
  view.closest('.phone').append(card);
  incomingTimer=setTimeout(dismissIncoming,4200);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)dismissIncoming();});

  return {dismissIncoming,chatComposerBusy,showIncomingMessage,showMessageCard};
}
