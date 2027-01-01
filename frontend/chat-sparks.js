function createChatSparks({accountMode,pageWrites,legacyStore,modelClient,route,view,systemLocale,refreshChatThread,
    voiceAddressText:t,showTemporaryDialog,localDay,dailyZone,archiveClock}){
  const levels=[[1,'初燃','First flame'],[7,'暖焰','Warm flame'],[30,'金焰','Golden flame'],
    [60,'绯焰','Crimson flame'],[100,'星焰','Star flame'],[365,'永恒之焰','Eternal flame']];
  const flame='<svg aria-hidden="true" viewBox="0 0 26 28">'+
    '<path fill="var(--spark-edge)" d="M12 1C13 7 4 10 6 17c-1-1-2-3-2-5-6 10 3 15 9 15 7 0 13-5 10-14-1 2-2 3-3 3C22 9 17 4 12 1Z"/>'+
    '<path fill="var(--spark-middle)" d="M14 8c-.7 6-8 8-6 14-1 0-2-1-2-2 0 4 4 7 7 7 6 0 10-6 6-12 0 3-1 3-1 3 0-4-1-7-4-10Z"/>'+
    '<path fill="var(--spark-center)" d="M13 16c0 3-4 4-3 8 1 4 8 3 7-2 0-2-2-4-4-6Z"/></svg>';
  // Only the standalone archive contains the complete local conversation. Use
  // its committed version, never the optimistic message in a pending send.
  const kinds=new Set(['text','voiceMessage','sticker','photo','image','shopGift','virtualLocation','transfer','togetherInvite','musicShare']);
  function localSparks(messages,now,turns){
    const dates=new Map(),day=date=>Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000;
    for(const m of messages){
      if(m.author!=='user'||m.deleted||m.revoked||m.imageSourceId||m.importOrigin||legacyStore?.isHistoryOnly?.(m.role,m.id)||
          m.kind&&!kinds.has(m.kind)||!Number.isSafeInteger(m.createdAt)||m.createdAt<=0||m.createdAt>now.getTime()||
          !(m.text?.trim()||m.photo||m.recording||m.gift||m.musicShare||m.transferCents))continue;
      if(!dates.has(m.role))dates.set(m.role,new Set());
      dates.get(m.role).add(day(new Date(m.createdAt)));
      turns?.set(m.role,{turnId:m.turnId,createdAt:m.createdAt});
    }
    const sparks=new Map(),today=day(now);
    for(const [role,days] of dates){
      let previous=-Infinity,count=0,progress=0;
      for(const current of [...days].sort((a,b)=>a-b)){
        const gap=current-previous;
        if(gap>=8){count=1;progress=0;}
        else if(gap>1)progress=1;
        else if(!progress)count++;
        else if(++progress===3){count+=3;progress=0;}
        previous=current;
      }
      const age=today-previous;
      if(age>=8)continue;
      if(age>1)progress=0;
      sparks.set(role,{role,count,progress,today:age===0,state:age>1?'gray':progress?'recovering':age?'waiting':'lit'});
    }
    return sparks;
  }
  let sparks=new Map(),turns=new Map(),session,version,slot,checkedMinute,checkedVersion,day,zone,zoneClock,request,details,localDate,localZone;
  function localSnapshot(snapshot,now){
    const turns=new Map();
    try{return {sparks:localSparks(JSON.parse(snapshot?.raw??'{}')?.messages??[],now,turns),turns};}
    catch{return {sparks:new Map(),turns:new Map()};}
  }
  function localSparkFact(message,turnId){
    if(accountMode||!turnId||message.author!=='user'||message.revoked)return;
    const now=new Date(),snapshot=pageWrites.saveVersion,role=message.role;
    const saved=snapshot===version&&day===localDay(now)&&zone===dailyZone()?{sparks,turns}:localSnapshot(snapshot,now);
    const turn=saved.turns.get(role),spark=saved.sparks.get(role);
    if(!spark?.today||turn?.turnId!==turnId||turn.createdAt!==message.createdAt||localDay(new Date(turn.createdAt))!==localDay(now))return;
    return JSON.stringify({role,turnId,days:spark.count,state:spark.state,chattedToday:true,
      ...spark.progress&&{rekindlingDays:spark.progress}});
  }
  function describe(s){
    const level=levels.findLastIndex(([days])=>s.count>=days);
    const [threshold,zh,en]=levels[level],next=levels[level+1]?.[0];
    const status=s.state==='recovering'?t('重燃中','Rekindling')+' '+s.progress+'/3 · '+
      (s.today?t('今天已聊','Chatted today'):t('今天待续','Pending today')):
      s.state==='gray'?t('连续聊 3 天可重燃','Chat for 3 days in a row to rekindle'):
      s.today?t('今日已点亮','Lit today'):t('今天待续','Pending today');
    return {threshold,title:t(zh,en)+' · '+s.count+t(' 天',s.count===1?' day':' days'),status,
      next:next?t('距离下一阶段还差 '+(next-s.count)+' 天',(next-s.count)+(next-s.count===1?' day':' days')+' until the next stage'):''};
  }
  function paint(previous){
    for(const node of view.querySelectorAll('[data-chat-spark]')){
      const spark=sparks.get(node.dataset.chatSpark);
      node.hidden=!spark;
      if(!spark){
        node.replaceChildren();
        node.removeAttribute('aria-label');
        for(const key of ['level','state','progress','today'])delete node.dataset[key];
        continue;
      }
      const info=describe(spark);
      Object.assign(node.dataset,{level:info.threshold,state:spark.state,progress:spark.progress,today:spark.today});
      node.setAttribute('aria-label',t('聊天火花','Chat spark')+' · '+info.title+' · '+info.status);
      node.innerHTML=flame+spark.count;
      const before=previous?.get(node.dataset.chatSpark);
      if(before&&before.count<info.threshold&&spark.state==='lit'&&document.body.dataset.snowPhoneMotion==='on'&&
          !matchMedia('(prefers-reduced-motion: reduce)').matches){
        node.animate([{transform:'scale(.88)'},{transform:'scale(1.2)',offset:.38},
          {transform:'scale(.98)',offset:.74},{transform:'scale(1)'}],
          {duration:540,easing:'cubic-bezier(.2,.7,.25,1)'});
      }
    }
    if(details?.open){
      const spark=sparks.get(details.dataset.role);
      if(!spark){details.close();return;}
      const info=describe(spark);
      details.querySelector('strong').textContent=info.title;
      details.querySelector('p').textContent=info.status;
      details.querySelector('small').textContent=info.next;
    }
  }
  view.addEventListener('click',event=>{
    const target=event.target.closest('.chat-header button[data-chat-spark]:not([hidden])');
    if(!target||!sparks.has(target.dataset.chatSpark))return;
    event.stopPropagation();
    const dialog=document.createElement('dialog');
    dialog.className='message-dialog chat-spark-details';
    dialog.dataset.role=target.dataset.chatSpark;
    dialog.setAttribute('aria-label',t('聊天火花','Chat spark'));
    dialog.innerHTML='<div class="sheet-header"><span></span><strong></strong><button type="button" class="sheet-close" aria-label="'+
      t('关闭','Close')+'">×</button></div><p></p><small></small>';
    dialog.querySelector('button').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{if(details===dialog)details=undefined;},{once:true});
    details=dialog;
    showTemporaryDialog(dialog);
    paint();
  });
  function clear(){
    session?.removeEventListener('abort',clear);
    request?.controller.abort();
    request=version=slot=checkedMinute=checkedVersion=day=zone=zoneClock=session=undefined;
    sparks=new Map();
    turns.clear();
    paint();
  }
  const sparkVersion=()=>pageWrites.sparkVersion??pageWrites.saveVersion;
  async function read(ticket,now){
    const {controller}=ticket,{signal}=controller;
    const timeout=setTimeout(()=>controller.abort(),10000);
    try{
      const result=await modelClient().conversationStore({source:'sqlite'}).chatSparks(ticket.zone,signal);
      if(signal.aborted||request!==ticket||session!==globalThis.snowAccount?.signal||
         ticket.version!==sparkVersion()||ticket.zone!==dailyZone())return;
      const format=new Intl.DateTimeFormat('sv-SE',{timeZone:result.zone});
      if(result.day!==format.format(now))return;
      const received=new Map();
      for(const spark of result.sparks){
        if(!Number.isSafeInteger(spark.count)||spark.count<1||!['waiting','gray','lit','recovering'].includes(spark.state)||
            ![0,1,2].includes(spark.progress)||typeof spark.today!=='boolean')continue;
        received.set(spark.role,spark);
      }
      version=ticket.version;
      zone=ticket.zone;
      zoneClock=format;
      day=result.day;
      const previous=sparks;
      sparks=received;
      paint(previous);
    }catch{
      // A failed read cannot acknowledge a new version. Retry on the next
      // visible minute or screen change, never from the truncated desktop.
      if(request===ticket){sparks.clear();paint();}
    }finally{
      clearTimeout(timeout);
      if(request===ticket)request=undefined;
    }
  }
  function syncSparks(now){
    if(route.page!=='chat'&&route.page!=='messages'){
      if(slot&&accountMode)clear();
      slot=undefined;
      return;
    }
    const first=view.querySelector('[data-chat-spark]');
    if(!first)return;
    const current=globalThis.snowAccount?.signal;
    if(session!==current){
      clear();
      session=current;
      session?.addEventListener('abort',clear,{once:true});
    }
    if(current?.aborted)return;
    const mounted=first!==slot,minute=Math.floor(now.getTime()/60000),newMinute=minute!==checkedMinute;
    const source=sparkVersion();
    if(!mounted&&checkedVersion===source&&!newMinute)return;
    slot=first;
    checkedMinute=minute;
    checkedVersion=source;
    const local=localDay(now),deviceZone=dailyZone();
    if(!mounted&&localZone!==deviceZone&&route.page==='chat'){
      // A new time zone can split or merge groups. Refresh only the timeline,
      // keeping the composer and the current distance from the bottom intact.
      const thread=view.querySelector('#thread');
      if(thread)refreshChatThread(thread);
    }else if(localDate!==local&&route.page==='chat'){
      const stamp=archiveClock(systemLocale(),now);
      for(const heading of view.querySelectorAll('.archive-time[data-stamp]'))heading.textContent=stamp(Number(heading.dataset.stamp)).divider;
    }
    localDate=local;
    localZone=deviceZone;
    const today=zoneClock?zoneClock.format(now):local;
    const switched=zone!==deviceZone||day!==today;
    if(switched){sparks.clear();paint();}
    else if(mounted)paint();
    // Other devices can commit a send without changing this page's version.
    if(!switched&&version===checkedVersion&&(!accountMode||!newMinute))return;
    if(!accountMode){
      version=checkedVersion;
      zone=deviceZone;
      day=today;
      const previous=sparks;
      ({sparks,turns}=localSnapshot(version,now));
      paint(previous);
      return;
    }
    if(request&&request.version===checkedVersion&&request.zone===deviceZone&&request.day===today)return;
    request?.controller.abort();
    request={controller:new AbortController(),version:checkedVersion,zone:deviceZone,day:today};
    void read(request,now);
  }
  return {syncSparks,localSparks,localSparkFact};
}
