function createToys({legacyStore,phoneDialogs,state,systemLocale,route,pending,view,esc,role,name,avatar,
    heading,headingAction,pageWrites,save,privateRoleFlag,requestGlobalText,textRequestFailure,
    characterPersona,commitAppToolFields,worldbookContext,render,go,navigateBack,uuid}){
const toysText=(zh,en)=>systemLocale()==='en'?en:zh;
function canOfferToys(char,message){
  return Boolean(globalThis.SnowPhoneModelClient?.ownerBudget&&char&&role()===char&&route.page==='chat'&&!document.hidden&&
    state.settings.behavior4===true&&privateRoleFlag(char,'contact.send')&&!pageWrites.rolePermissionCommit&&
    message?.id&&message.role===char.id&&message.author==='user'&&message.turnId&&!message.revoked&&
    /玩具|\btoys\b/iu.test(message.text)&&state.messages.findLast(m=>m.role===char.id&&m.author==='user')===message);
}
function attachToysInvitation(replies,char,message,selected){
  for(const reply of replies)delete reply.toysInvite;
  if(selected&&replies.length&&canOfferToys(char,message))replies.at(-1).toysInvite=true;
}
function currentToysCard(row,char){
  if(!char||row?.toysInvite!==true||row.role!==char.id||row.author!=='char'||!row.id||!row.attemptId||row.revoked)return false;
  const source=state.messages.findLast(m=>m.role===char.id&&m.author==='user');
  return source?.turnId===row.turnId&&canOfferToys(char,source);
}
function toysInviteCard(row,index){
  if(!currentToysCard(row,role()))return '';
  const choice=(value,label)=>'<button type="button" class="soft" data-toys-card="'+index+'" data-toys-answer="'+value+'">'+label+'</button>';
  return '<div class="event-row"><strong>'+toysText('玩具互动邀请','Toys invitation')+'</strong><small>'+
    toysText('加入仅打开设置，设备需手动连接。','Joining opens setup only. Connect a device manually.')+
    '</small><div class="row">'+choice('joined',toysText('加入','Join'))+choice('declined',toysText('婉拒','Decline'))+'</div></div>';
}
async function answerToysInvitation(button){
  const index=Number(button.dataset.toysCard),decision=button.dataset.toysAnswer;
  const message=state.messages[index],char=role();
  if(button.disabled||!button.isConnected||!['joined','declined'].includes(decision)||!currentToysCard(message,char))return;
  if(pending.has(char.id)||toys.busy||toys.device||toys.chat)return;
  button.disabled=true;
  try{
    const guard=()=>{
      if(!button.isConnected||state.messages[index]!==message||role()!==char||!currentToysCard(message,char)||
         toys.busy||toys.device||toys.chat)throw Error('tool_state_conflict');
    };
    const messages=state.messages.slice();
    messages[index]={...message,toysInvite:decision};
    await commitAppToolFields({messages},guard);
    const saved=legacyStore.readState().messages.find(m=>m.id===message.id);
    if(saved?.toysInvite!==decision||saved.role!==char.id||saved.turnId!==message.turnId)throw Error('tool_state_conflict');
    if(route.page!=='chat'||role()!==char)return;
    if(decision==='declined'||document.hidden||state.settings.behavior4!==true||!privateRoleFlag(char,'contact.send')){
      render();return;
    }
    toys={...newToysSession(char.id),invitationId:message.id};
    go('玩具');
  }catch{
    if(button.isConnected)button.textContent=toysText('请刷新后核对邀请','Reload to check the invitation');
  }finally{button.disabled=false;}
}
async function checkInvitedToys(session){
  if(!session.invitationId)return true;
  let current=true;
  try{await legacyStore.requireCurrent?.();}catch{current=false;}
  if(session!==toys||!toysActive())return false;
  if(current&&role()?.id===session.charId&&privateRoleFlag(role(),'contact.send')&&state.settings.behavior4===true&&
     state.messages.some(m=>m.id===session.invitationId&&m.role===session.charId&&!m.revoked&&m.toysInvite==='joined'))return true;
  session.chat=false;
  navigateBack();
  return false;
}
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&toysActive()&&toys.invitationId)void checkInvitedToys(toys);
});
function newToysSession(charId=''){
  return {charId,rules:'',remember:false,chat:false,history:[],draft:'',protocolDraft:null,protocolStatus:'',device:null,busy:false,pending:null,status:''};
}
let toys=newToysSession();
const toysActive=()=>route.page==='app'&&route.appName==='玩具';
function toysRedraw(){
  if(toysActive())render();
}
function toysConnection(){
  if(toys.busy)return toysText('正在连接…','Connecting…');
  if(toys.device?.gatt?.connected)return toysText('蓝牙已连接','Bluetooth connected')+' · '+(toys.device.name||'BLE');
  return toysText('蓝牙未连接','Bluetooth disconnected');
}
function closeToys(){
  const old=toys;
  toys=newToysSession();
  old.pending?.abort();
  old.device?.gatt?.disconnect();
}
window.addEventListener('pagehide',closeToys);
async function connectToys(){
  const session=toys;
  if(session.busy)return;
  if(!window.isSecureContext||!navigator.bluetooth){
    session.status=toysText('请用安卓 Chrome 打开 HTTPS 页面，并开启蓝牙。','Open the HTTPS page in Android Chrome and turn on Bluetooth.');
    toysRedraw();return;
  }
  session.busy=true;session.status='';
  let device;
  try{
    const choice=navigator.bluetooth.requestDevice({acceptAllDevices:true});
    toysRedraw();
    device=await choice;
    if(toys!==session)return;
    await device.gatt.connect();
    if(toys!==session){device.gatt.disconnect();return;}
    session.device=device;
    session.status=toysText('蓝牙已连接','Bluetooth connected');
    device.addEventListener('gattserverdisconnected',()=>{
      if(toys!==session||session.device!==device)return;
      session.device=null;session.status=toysText('设备已断开，可重新连接。','Device disconnected. You can reconnect.');
      toysRedraw();
    },{once:true});
  }catch(error){
    session.status=error.name==='NotFoundError'?toysText('未选择设备。','No device selected.'):toysText('连接失败，请检查设备电源和蓝牙权限。','Connection failed. Check device power and Bluetooth permissions.');
  }finally{session.busy=false;if(toys===session)toysRedraw();}
}
async function saveToysProtocol(){
  const protocol=state.settings.toysProtocol;
  const address=(toys.protocolDraft??protocol?.url??'').trim();
  const url=URL.canParse(address)?new URL(address):null;
  if(address&&(address.length>2048||!url||!['https:','http:'].includes(url.protocol)||url.username||url.password)){
    toys.protocolStatus=toysText('请输入有效的 HTTP 或 HTTPS 网址。','Enter a valid HTTP or HTTPS URL.');
    return;
  }
  if(address)state.settings.toysProtocol={...protocol,url:address};
  else if(protocol){delete protocol.url;if(!Object.keys(protocol).length)delete state.settings.toysProtocol;}
  toys.protocolDraft=address;
  const persisted=await save();
  toys.protocolStatus=persisted?(address?toysText('协议网址已保存。','Protocol URL saved.'):toysText('协议网址已清空。','Protocol URL cleared.')):
    toysText('协议仅暂存在当前页面。','Protocol kept on this page only.');
}
function showToysCharacters(){
  const t=toysText, session=toys, dialog=document.createElement('dialog');
  const title=t('选择角色','Choose a character');
  dialog.className='message-dialog';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML='<div class="row"><h2>'+title+'</h2><form method="dialog"><button class="soft" aria-label="'+t('关闭','Close')+'">×</button></form></div>'+
    '<div class="toys-character-options">'+(state.roles.map(char=>'<button type="button" class="soft" data-toys-character="'+esc(char.id)+
      '" aria-pressed="'+(char.id===session.charId)+'">'+avatar(char)+'<span data-keep-language>'+esc(name(char))+'</span></button>').join('')||
      '<p>'+t('还没有可选角色。','No characters available.')+'</p>')+'</div>';
  dialog.addEventListener('click',event=>{
    const choice=event.target.closest('[data-toys-character]');
    if(!choice||session!==toys||!state.roles.some(char=>char.id===choice.dataset.toysCharacter))return;
    session.charId=choice.dataset.toysCharacter;
    dialog.close('selected');
  });
  dialog.addEventListener('close',()=>{
    dialog.remove();
    if(dialog.returnValue==='selected'&&session===toys){
      toysRedraw();
      view.querySelector('[data-toys=choose-character]')?.focus({preventScroll:true});
    }
  },{once:true});
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function toysScreen(){
  const t=toysText, char=state.roles.find(r=>r.id===toys.charId);
  const connection='<span class="toys-connection" role="status">'+esc(toysConnection())+'</span>';
  const status='<small role="status">'+esc(toys.status)+'</small>';
  if(toys.chat){
    return headingAction('<span data-keep-language>'+esc(char?name(char):'Char')+'</span>','<button type="button" class="soft heading-end" data-toys="end">'+t('结束','End')+'</button>')+
      '<div class="row toys-info">'+connection+(toys.device?.gatt?.connected?'':'<button class="link" data-toys="connect" '+(toys.busy?'disabled':'')+'>'+t('连接','Connect')+'</button>')+'</div>'+
      '<div class="toys-thread" role="log">'+toys.history.map(m=>'<div class="bubble '+(m.role==='user'?'mine':'')+'" data-keep-language>'+esc(m.content)+'</div>').join('')+
      (toys.pending?'<small>'+t('正在回复…','Replying…')+'</small>':'')+'</div>'+status+
      '<form id="toysChat" class="row composer"><input name="message" maxlength="2000" placeholder="'+t('发消息…','Message…')+'" value="'+esc(toys.draft)+'" required><button class="primary" '+(toys.pending?'disabled':'')+'>'+t('发送','Send')+'</button></form>';
  }
  const protocol=state.settings.toysProtocol;
  return heading(t('玩具','Toys'))+'<section class="toys-setup"><section class="toys-character" aria-label="'+t('关联 Char','Character')+'">'+
    (char?avatar(char)+'<strong data-keep-language>'+esc(name(char))+'</strong>':'')+
    (toys.invitationId?'':'<button type="button" class="primary" data-toys="choose-character">'+(char?t('更换角色','Change character'):t('选择角色','Choose a character'))+'</button>')+'</section>'+
    '<section class="toys-device">'+
    '<label class="line">'+t('Interface 协议网址','Interface protocol URL')+
    '<input type="url" inputmode="url" spellcheck="false" maxlength="2048" data-toys-field="protocol" placeholder="https://" value="'+
    esc(toys.protocolDraft??protocol?.url??'')+'"></label>'+
    '<button type="button" class="soft toys-bubble toys-protocol-save" data-toys="save-protocol">'+t('保存协议','Save protocol')+'</button>'+
    '<small role="status">'+esc(toys.protocolStatus)+'</small><small>'+t('动作适配待接入','Motion adapter pending')+'</small>'+
    '<div class="row"><button class="primary" data-toys="connect" '+(toys.busy||toys.device?.gatt?.connected?'disabled':'')+'>'+t('连接设备','Connect device')+'</button>'+
    '<button class="soft toys-bubble" data-toys="test" '+(!toys.device?.gatt?.connected?'disabled':'')+'>'+t('测试连接','Test connection')+'</button></div>'+status+'</section>'+
    '<label class="line">'+t('本次互动规则','Session preferences')+'<textarea maxlength="1200" rows="3" data-toys-field="rules">'+esc(toys.rules)+'</textarea></label>'+
    '<label class="check"><input type="checkbox" data-toys-field="remember" '+(toys.remember?'checked':'')+'>'+t('将本次聊天写入 Char 记忆','Save this chat to character memory')+'</label>'+
    '<button class="primary" data-toys="start" '+(!char||toys.busy?'disabled':'')+'>'+t('开始聊天','Start chat')+'</button></section>';
}
async function sendToysMessage(form){
  const session=toys, char=state.roles.find(r=>r.id===session.charId);
  const content=form.elements.message.value.trim();
  if(!session.chat||!content||session.pending||!char)return;
  if(session.invitationId&&!await checkInvitedToys(session))return;
  if(session!==toys||session.pending)return;
  function append(role,content){
    session.history.push({role,content});
    if(session.remember){state.messages.push({id:uuid(),role:char.id,author:role==='user'?'user':'char',text:content,remembered:true,createdAt:Date.now()});save();}
  }
  append('user',content);session.draft='';session.status='';
  const controller=session.pending=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),45000);
  toysRedraw();
  try{
    const worldbook=worldbookContext('toys',char.id,session.history.slice(-100).map(message=>message.content));
    const answer=await requestGlobalText('toys-chat',{
      current:{text:content},history:session.history.slice(-30,-1)
        .filter(item=>item.content.length<=16000).map(item=>({role:item.role,text:item.content})),
      persona:characterPersona(char),
      app:session.rules.length<=16000?{interactionPreferences:session.rules}:undefined,
      ...(worldbook&&worldbook.length<=16000&&{worldbook})
    },controller.signal,undefined,{role:char.id});
    if(typeof answer!=='string'||!answer.trim())throw Error('Empty reply');
    if(session===toys&&(!session.invitationId||await checkInvitedToys(session)))append('assistant',answer.trim());
  }catch(error){session.status=textRequestFailure(error);}
  finally{clearTimeout(timeout);session.pending=null;if(toys===session)toysRedraw();}
}
view.addEventListener('input',e=>{
  if(e.target.closest('#toysChat'))toys.draft=e.target.value;
  if(e.target.dataset.toysField==='rules')toys.rules=e.target.value;
  if(e.target.dataset.toysField==='protocol')toys.protocolDraft=e.target.value;
});
view.addEventListener('change',e=>{
  if(e.target.dataset.toysField==='remember')toys.remember=e.target.checked;
});
async function toysAction(action){
  if(toys.invitationId&&action!=='end'&&(action==='choose-character'||!await checkInvitedToys(toys)))return;
  if(action==='choose-character'){showToysCharacters();return;}
  if(action==='save-protocol'){void saveToysProtocol().then(toysRedraw);return;}
  if(action==='connect'){connectToys();return;}
  if(action==='test'){
    toys.status=toys.device?.gatt?.connected?toysText('GATT 连接正常。','GATT connection active.'):toysText('设备已断开。','Device disconnected.');
  }else if(action==='start'&&state.roles.some(r=>r.id===toys.charId)){
    toys.chat=true;toys.status='';
  }else if(action==='end'){navigateBack();return;}
  toysRedraw();
}

async function backToys(){
  if(toys.chat&&!await phoneDialogs.confirm(toysText('结束本次聊天并断开设备？','End this chat and disconnect the device?')))return false;
  closeToys();
  return true;
}

  return {backToys,toysText,canOfferToys,attachToysInvitation,toysInviteCard,answerToysInvitation,toysActive,
    closeToys,toysScreen,sendToysMessage,toysAction,get toys(){return toys;}};
}
