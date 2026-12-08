// Insert these synthetic inputs only into the intercepted test page. The
// production page keeps its state private to the main script.
export const sceneFixtures = `
globalThis.sceneFixtures={
  async runApps(){
    const char=state.roles.find(role=>role.id==='alpha');
    const note={task:'care',at:Date.now()};
    await createDesktopNote();
    await writeGardenText(char,{species:'lemon',health:80},note);
    await refreshDeliveryShops();
    await syncPhone(char);
    await shopRecommend();
    toys.charId=char.id;
    toys.chat=true;
    await sendToysMessage({elements:{message:{value:'合成玩具对话'}}});
    return [state.desktopNotes[0].text,note.text,state.generatedDeliveryShops.at(-1).name,
      state.inspectedPhones[char.id].content.notes[0].title,shopData().recommendations[char.id][0].title,
      toys.history.at(-1).content];
  },
  async openBook(){
    bookShelf??=[];
    let book=bookShelf.find(entry=>entry.id==='synthetic-book');
    if(!book){
      book={id:'synthetic-book',charId:'alpha',title:'合成书',text:'合成书摘',discussion:[]};
      await useBookStore('readwrite',store=>store.put(book));
      bookShelf.push(book);
    }
    const panel=document.createElement('aside');
    panel.id='bookChat';
    view.append(panel);
    bookPagination={rememberSelection(){},passage:()=>({anchor:1,start:0,end:20,excerpt:'合成书摘'})};
    showBookDiscussion(book);
  },
  async bookSaved(answer){
    const row=await useBookStore('readonly',store=>store.get('progress:synthetic-book'));
    return row?.readingState.discussion.some(item=>item.answer===answer);
  },
  closeBook(){
    document.querySelector('#bookChat').remove();
    bookPagination=null;
  },
  async answerInvitation(){
    const char=state.roles.find(item=>item.id==='alpha');
    const invitation={day:localDay(),kind:'answer',options:[],correctIndex:0};
    state.togetherRoleId=char.id;
    (state.couples??={})[char.id]={invitation};
    await finishTogetherInvitation(char,invitation,{text:'合成邀请回答'});
    return state.messages.findLast(item=>item.kind==='togetherInvite')?.text;
  },
  async generateDailyInvitation(){
    const char=state.roles.find(item=>item.id==='alpha');
    state.togetherRoleId=char.id;
    const now=new Date();
    now.setHours(16,59,0,0);
    const invitation={day:localDay(now),kind:'answer',options:[]};
    (state.couples??={})[char.id]={acceptedAt:now.getTime(),invitation};
    save();
    await refreshDailyInvitation(now.getTime());
    const before=invitation.question;
    now.setHours(17,0,0,0);
    await refreshDailyInvitation(now.getTime());
    await refreshDailyInvitation(now.getTime());
    return [before??null,invitation.question];
  },
  openMoment(){
    state.posts.push({id:'synthetic-moment',text:'合成朋友圈正文',visibility:'public',comments:[]});
    openPage('feed');
  },
  async scheduleDesktopNote(){
    state.desktopNotes=[];
    delete state.desktopNotePlan;
    save();
    const when=new Date();when.setHours(12,0,0,0);
    await refreshPlannedDesktopNote(when.getTime());
    const before=state.desktopNotes.length;
    when.setHours(18,20,0,0);
    await refreshPlannedDesktopNote(when.getTime());
    await refreshPlannedDesktopNote(when.getTime());
    return [before,state.desktopNotes.map(note=>note.text)];
  },
  async refreshPhone(enabled){
    const previous={page,appName,role:inspected.role,section:inspected.section,lastAttempt:inspected.lastAttempt};
    page='app';appName='查手机';inspected.role='alpha';inspected.section='home';inspected.lastAttempt=null;
    inspected.auto[enabled?'add':'delete']('alpha');
    state.messages.push({role:'alpha',author:'user',text:'合成后台刷新变化 '+String(enabled)});
    try{await refreshInspectedPhone();}
    finally{
      page=previous.page;appName=previous.appName;inspected.role=previous.role;
      inspected.section=previous.section;inspected.lastAttempt=previous.lastAttempt;inspected.auto.delete('alpha');
    }
  },
  async openCall(){
    state.settings.voiceModel=[{id:'synthetic-voice',api:location.origin+'/fixture-voice',model:'speech-fixture',voiceId:'test-voice'}];
    state.settings.voiceModelActive='synthetic-voice';
    sessionKeys.set('synthetic-voice','synthetic-speech-key');
    navigator.mediaDevices.getUserMedia=async()=>({getTracks:()=>[{stop(){}}]});
    globalThis.MediaRecorder=class {
      start(){this.state='recording';}
      stop(){
        this.state='inactive';
        this.ondataavailable({data:new Blob(['synthetic'],{type:'audio/webm'})});
        this.onstop();
      }
    };
    await openVoiceCall(state.roles.find(role=>role.id==='alpha'));
  },
  selectText(id){state.settings.textModelActive=id;},
  requestDesktopNote(){return createDesktopNote();},
  async connectionStatuses(){
    const char=state.roles.find(role=>role.id==='alpha');
    await refreshDeliveryShops();
    await shopRecommend();
    await syncPhone(char);
    return [delivery.shopNote,shop.note,inspected.status];
  }
};
`;
