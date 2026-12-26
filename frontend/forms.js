function createForms({phoneDialogs,view,save,modelPanels,sendTogetherReply,sendToysMessage,submitForum,render,
    submitConfiguration,submitShop,submitJournal,submitPhoneSearch,submitDelivery,
    submitInspected,submitRole,submitChat,submitMoment,submitKeepsake,submitEvent}){
view.addEventListener('submit',async e=>{
  if(e.target.id==='coreGeneralParameters'||e.target.id==='coreModelConnect'||e.target.id==='ownerBudgetForm'||modelPanels.some(panel=>e.target.id===panel.kind+'ModelForm'))return submitConfiguration(e);
  if(['forumCompose','forumProfile'].includes(e.target.id)){e.preventDefault();submitForum(e.target);return;}
  if(e.target.id==='toysChat'){e.preventDefault();sendToysMessage(e.target);return;}
  if(e.target.id==='shopSearch'||e.target.id==='shopCheckout')return submitShop(e);
  if(e.target.dataset.gardenJournal)return submitJournal(e);
  if(e.target.id==='togetherReply'){
    e.preventDefault();
    sendTogetherReply(e.target);
    return;
  }
  if(e.target.id==='inspectSearch')return submitPhoneSearch(e);
  if(e.target.id==='deliverySearch')return submitDelivery(e);
  e.preventDefault();
  const f=e.target, data=new FormData(f);

  if(f.id==='inspectChatCompose'||f.dataset.bookNote)return submitInspected(f,data);
  try{
    if(f.id==='roleForm'||f.id==='roleVoiceForm')return await submitRole(f,data);
    if(f.id==='chatForm')return await submitChat(f,data);
    if(f.id==='postForm'||f.dataset.comment)return await submitMoment(f,data);
    if(f.dataset.keepsakeNote||f.id==='dateForm')return await submitKeepsake(f,data);
    if(f.id==='calendarForm')return await submitEvent(f,data);
    save();
    render();
  }catch(error){const label=document.querySelector('#error');if(label)label.textContent=error.message;else phoneDialogs.alert(error.message);}
});
}
