// Insert these synthetic inputs only into the intercepted test page. The
// production page keeps its state private to the main script.
export const sceneFixtures = `
globalThis.sceneFixtures={
  async dailyInsights(hour){
    const now=new Date(2035,5,4,hour);
    await refreshCharacterDaily(now);
  },
  // Drives one failing generation pass for a specific day and clears the in-memory
  // block afterwards, so each call behaves like a fresh page load.
  async dailyFailurePass(day){
    const original=probe.requestGlobalText;
    let calls=0;
    probe.requestGlobalText=async()=>{calls+=1;throw new Error('synthetic_daily_failure')};
    try{await refreshCharacterDaily(new Date(day+'T10:00:00'));}
    finally{probe.requestGlobalText=original;dailyCharacterFailures.clear();}
    const schedule=state.roles.find(item=>item.id==='alpha')?.chatDaily?.schedule;
    const attempts=state.settings.dailyGenAttempts?.['alpha|schedule|'+day]?.attempts;
    return {calls,attempts:Number(attempts)||0,done:Boolean(schedule&&schedule.day>=day)};
  },
  delayNextChatWeather(enabled){
    const weather=probe.prepareCharacterWeather;
    const timeEnabled=state.settings.behavior2;
    state.settings.behavior2=enabled;
    let mark,release;
    globalThis.chatWeatherStarted=new Promise(resolve=>{mark=resolve;});
    const waiting=new Promise(resolve=>{release=resolve;});
    globalThis.finishChatWeather=release;
    globalThis.restoreChatTimePreference=()=>{state.settings.behavior2=timeEnabled;};
    probe.prepareCharacterWeather=async(...args)=>{
      probe.prepareCharacterWeather=weather;
      mark();
      await waiting;
      return weather(...args);
    };
  },
  async seedNotesForActivityClock(){
    // The earlier invitation scenario must not schedule a provider call during the 23:59 clock jump.
    state.togetherRoleId=null;
    const dated=[new Date(2035,5,4,0),new Date(2035,5,5,0)];
    state.desktopNotes=[...dated.map(date=>({roleId:'alpha',author:'合成甲',text:'已有留言',createdAt:date.getTime()})),
      ...(state.desktopNotes||[])].slice(0,30);
    if(!await save())throw Error('Could not persist the desktop-note fixture.');
  },
  currentSchedule(hour,minute=0){
    return currentCharacterSchedule(role(),new Date(2035,5,4,hour,minute));
  },
  seedDailyInsights(){
    route.roleId='alpha';
    openPage('chat');
    state.messages.push({role:route.roleId,author:'user',text:'Synthetic diary reference',createdAt:new Date(2035,5,4,12).getTime()});
  },
  async runApps(){
    const char=state.roles.find(role=>role.id==='alpha');
    const note={task:'care',at:Date.now()};
    // The manual button is gone. Keep exercising its language route and verify the board stays untouched.
    const previous=JSON.stringify(state.desktopNotes);
    const desktop=await requestGlobalText('desktop-note',{current:{text:'Write a desktop note.'},
      history:[],persona:characterPersona(char),app:{...textResponseLanguage()}},
      AbortSignal.timeout(30000),undefined,{role:char.id});
    if(JSON.stringify(state.desktopNotes)!==previous)throw Error('Unexpected unscheduled board write');
    const plant={species:'lemon',health:80,note};
    (state.couples??={})[char.id]={garden:{active:plant}};
    // Exercise the historical language scene directly without loading the removed game.
    note.text=await requestGlobalText('garden-note',{current:{text:'Write a note about the supplied garden record.'},
      history:[],persona:characterPersona(char),app:{gardenRecord:JSON.stringify(plant),...textResponseLanguage()}},
      AbortSignal.timeout(30000),undefined,{role:char.id});
    await probe.refreshDeliveryShops();
    await probe.syncPhone(char);
    await probe.shopRecommend();
    probe.toys.charId=char.id;
    probe.toys.chat=true;
    await sendToysMessage({elements:{message:{value:'合成玩具对话'}}});
    return [desktop,note.text,state.generatedDeliveryShops.at(-1).name,
      state.inspectedPhones[char.id].content.notes[0].title,shopData().recommendations[char.id][0].title,
      probe.toys.history.at(-1).content];
  },
  async openBook(){
    probe.bookShelf??=[];
    let book=probe.bookShelf.find(entry=>entry.id==='synthetic-book');
    if(!book){
      book={id:'synthetic-book',charId:'alpha',title:'合成书',text:'合成书摘',discussion:[]};
      await useBookStore('readwrite',store=>store.put(book));
      probe.bookShelf.push(book);
    }
    const panel=document.createElement('aside');
    panel.id='bookChat';
    view.append(panel);
    probe.bookPagination={rememberSelection(){},passage:()=>({anchor:1,start:0,end:20,excerpt:'合成书摘'})};
    probe.bookCurrent=book;
    probe.showBookDiscussion(book);
  },
  async bookSaved(answer){
    const row=await useBookStore('readonly',store=>store.get('progress:synthetic-book'));
    return row?.readingState.discussion.some(item=>item.answer===answer);
  },
  closeBook(){
    document.querySelector('#bookChat').remove();
    probe.bookPagination=null;
    probe.bookCurrent=null;
  },
  async answerInvitation(){
    const char=state.roles.find(item=>item.id==='alpha');
    const invitation={day:localDay(),kind:'answer',options:[],correctIndex:0};
    state.togetherRoleId=char.id;
    (state.couples??={})[char.id]={acceptedAt:Date.now()-60000,invitation};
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
  openInspectedPhone(){
    inspected.role='alpha';
    inspected.section='home';
    route.appName='查手机';
    openPage('app');
  },
  async openCall(){
    navigator.mediaDevices.getUserMedia=async()=>({getTracks:()=>[{stop(){}}]});
    globalThis.AudioContext=class {
      createAnalyser(){
        let sampled=false;
        return {fftSize:32,getFloatTimeDomainData(samples){samples.fill(sampled?0:0.2);sampled=true;}};
      }
      createMediaStreamSource(){return {connect(){}};}
      async resume(){}
      async close(){}
    };
    globalThis.MediaRecorder=class {
      start(){this.state='recording';}
      pause(){this.state='paused';}
      resume(){this.state='recording';}
      stop(){
        this.state='inactive';
        this.ondataavailable({data:new Blob([Uint8Array.of(26,69,223,163,1,2,3)],{type:'audio/webm'})});
        this.onstop();
      }
    };
    go('chat','alpha');
  },
  callTiming(){
    const delays=globalThis.testSpeechDelays=[];
    const original=globalThis.setTimeout;
    globalThis.setTimeout=(fn,delay,...args)=>{
      if(delay>=599000&&delay<=2400000){delays.push(delay);delay=300;}
      return original(fn,delay,...args);
    };
  },
  setCallBackdrop(theme){state.settings.background=theme;},
  async modelOutputArchive(){
    const snapshot=await SnowPhoneSnapshot.capture(legacyStore,'fixture');
    return JSON.parse(snapshot.payload).modelOutputs;
  },
  async habitWakeup(){
    const before=state.messages.length;
    state.settings.toggle0=false;
    state.settings.interval=1;
    probe.lastHabitActivity=Date.now();
    probe.recordHabit('habit-water',1);
    probe.recordHabit('habit-water',2);
    probe.recordHabit('habit-meals',1);
    probe.recordHabit('habit-steps',4321);
    await flushHabitWakeup(Date.now()+120000);
    const whileOff=state.messages.length-before;
    state.settings.toggle0=true;
    await flushHabitWakeup(Date.now());
    const beforeDue=state.messages.length-before;
    await flushHabitWakeup(Date.now()+120000);
    await flushHabitWakeup(Date.now()+120000);
    state.settings.toggle0=false;
    return [whileOff,beforeDue,...state.messages.slice(before).map(message=>message.text)];
  },
  async connectionStatuses(){
    const char=state.roles.find(role=>role.id==='alpha');
    await probe.refreshDeliveryShops();
    await probe.shopRecommend();
    await probe.syncPhone(char);
    return [delivery.shopNote,shop.note,inspected.status];
  }
};
`;
