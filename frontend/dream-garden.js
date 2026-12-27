function createDreamGarden({plants,scene,view,esc,name,localDay,systemLocale,state,accountMode,legacyStore,
    render,commitAppToolFields,coreModelRequest,modelClient,appToolGranted,toolBindingApi,
    declinesGarden,couplePanel,closePanel}){
  const {ids,flowers,goal,paired}=plants;
  const t=(zh,en)=>systemLocale()==='en'?en:zh;
  const title=id=>Object.hasOwn(flowers,id)?t(...flowers[id]):'';
  const when=at=>new Date(at).toLocaleString(systemLocale(),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const labels={
    water:['浇水','Water'],sun:['沐月','Moonlight'],dust:['拂尘','Dust'],prune:['修剪','Prune'],
    seed:['发现花种','Found a seed'],touch:['轻触水母','Touched a jellyfish'],note:['留言','Note'],
    invite:['邀你看水母','Jellyfish invitation'],care:['照料','Care']
  };
  const paths={
    back:'M12 4 4 12l8 8M4 12h16',
    scenery:'M8 3H5q-2 0-2 2v3m13-5h3q2 0 2 2v3M3 16v3q0 2 2 2h3m8 0h3q2 0 2-2v-3M12 6q0 6-5 6 5 0 5 6 0-6 5-6-5 0-5-6Z',
    book:'M4 19V5a2 2 0 0 1 2-2h13v14H6a2 2 0 0 0 0 4h14M18 17v4M8 15l5-6M9.5 12.5Q7 8 16 6q0 9-6.5 6.5Z',
    letter:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM3 6l6 5m6 0 6-5M3 18l5-5m8 0 5 5',
    seed:'M12 21v-6Q2 15 3 7q9 0 9 8v-4Q12 3 21 3q0 8-9 8M5 22q7-3 14 0',
    move:'M6 21h12l1-5H5ZM12 16v-6M12 14q7 0 7-4-7 0-7 4Zm0-2q-7 0-7-5 7 0 7 5Z',
    water:'M6 10h10l-.6 9q0 1-1.5 1H8q-1.4 0-1.5-1ZM6 11c-6-2-6 6 .5 6m9-2 5-6 1 2-6.5 8M7 10c0-8 8-8 8 0m4-2 4 4',
    sun:'M21 14A9.4 9.4 0 0 1 10 3a9.4 9.4 0 1 0 11 11Z',
    dust:'M3 22 16 9M6 18Q2 7 21 3q0 5-2 8l-5 1 3 2q-4 5-11 4Z',
    prune:'M9 16Q18 3 21 3L10 15m4-2 2 3m-5-6L3 3q3 0 9 6M9 18a3 3 0 1 0-6 0 3 3 0 0 0 6 0Zm6 0a3 3 0 1 1 6 0 3 3 0 0 1-6 0Z',
    jelly:'M3 12a9 9 0 0 1 18 0q-3 2-6 0-3 2-6 0-3 2-6 0ZM7 13c1 4-3 4-1 7m5-7c2 3-2 6 0 9m5-9c-2 3 3 5 1 8M7 9q1-2 3-3'
  };
  const details={
    move:'M12 10c-7-4-2-9 0-6 2-3 7 2 0 6Z',
    letter:'M12 14c-5.5-3-2-6.5 0-4 2-2.5 5.5 1 0 4Z',
    sun:'M17 2q0 5-4 5 4 0 4 5 0-5 4-5-4 0-4-5Z',
    water:'M11 13q-3 4 0 4 3 0 0-4Z'
  };
  const icon=key=>'<svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/>'+
    (details[key]?'<path class="dg-detail" d="'+details[key]+'"/>':'')+'</svg>';
  const orb=key=>'<span class="dg-orb">'+icon(key)+'</span>';
  const inviteIcon=()=>'<i aria-label="'+t('有水母邀请','Jellyfish invitation')+'" class="dream-invited">'+icon('jelly')+'</i>';
  const thumb=id=>{
    const i=ids.indexOf(id);
    return '<i aria-hidden="true" class="dream-thumb" style="background-image:url(frontend/garden/heads'+Math.floor(i/6)+'.webp);background-position:'+
      i%3*50+'% '+(i%6<3?0:100)+'%"></i>';
  };
  const action=(key,text,value='',style='')=>'<button type="button" class="'+style+'" data-dream="'+key+'" data-value="'+value+'">'+text+'</button>';
  const panelButton=(key,art,label,style='',caption='')=>'<button type="button" class="dg-glass '+style+'" data-couple-panel="dream-'+key+'" aria-label="'+label+'">'+orb(art)+caption+'</button>';
  const stage=level=>t(...[
    ['种子','Seed'],['萌芽','Sprout'],['新叶','First leaves'],['幼苗','Seedling'],
    ['抽枝','Branching'],['结苞','Budding'],['初绽','First bloom'],['盛开','Full bloom']
  ][level]);
  function signed(entry,char){
    return '<blockquote><p data-keep-language>'+esc(entry.note)+'</p><footer><span data-keep-language>'+esc(name(char))+'</span> · '+when(entry.at)+'</footer></blockquote>';
  }
  function record(plant,char){
    const rows=plant.days.map(d=>'<li><time>'+esc(d.day)+'</time><span>'+
      ['user','char'].filter(who=>d[who]).map(who=>'<b data-keep-language>'+(who==='user'?t('我','Me'):esc(name(char)))+'</b> · '+t(...labels[d[who].task])).join('<br>')+'</span></li>');
    return '<p>'+t('播种于 ','Planted ')+when(plant.started)+' · '+t('共同照料 ','Together ')+paired(plant)+' / 7</p>'+
      '<ul>'+rows.join('')+'</ul>';
  }
  function journal(garden,char,old){
    const dream=garden.dream||{},beds=dream.beds||[],seeds=plants.seeds(dream);
    const latest=new Map(beds.map(bed=>[bed.species,bed]));
    const entries=beds.map((bed,index)=>{
      const comment=bed.charNote??(latest.get(bed.species)===bed?garden.journal?.[bed.species]?.charNote:null);
      const bank=index%2?t('右岸','Right bank'):t('左岸','Left bank');
      return '<details data-dream-bed="'+index+'"><summary>'+thumb(bed.species)+title(bed.species)+' · '+when(bed.movedAt)+'</summary>'+
        '<figure class="dg-portrait"><figcaption>'+bank+(paired(bed)?t(' · 双色花纹',' · Two-tone petals'):'')+'</figcaption></figure>'+
        record(bed,char)+(bed.notes||[]).map(row=>signed(row,char)).join('')+
        (comment?'<blockquote data-keep-language>'+esc(comment)+'</blockquote>':'')+
        '<label>'+t('我的评语','My note')+'<textarea rows="2" maxlength="400" data-keep-language>'+esc(bed.user||'')+'</textarea></label>'+
        action('comment',t('保存评语','Save note'),index,'dg-primary')+'</details>';
    }).reverse();
    return '<p>'+t('已解锁 ','Unlocked ')+seeds.length+' / '+ids.length+t('　 移入两岸 ',' · Planted by the pool ')+beds.length+'</p>'+
      '<div class="dg-seeds">'+ids.map(id=>'<span class="'+(seeds.includes(id)?'':'is-locked')+'">'+thumb(id)+title(id)+'</span>').join('')+'</div>'+
      (entries.length?'<h3>'+t('我们的花岸','Our flower banks')+'</h3>'+entries.join(''):'')+
      (old?'<h3>'+t('旧花园图鉴','Earlier garden')+'</h3>'+old:'');
  }
  function notes(dream,char){
    const rows=(dream.recent||[]).filter(row=>row.at!==dream.invite?.at).map(row=>'<div>'+row.actions.map(key=>t(...labels[key==='care'?row.task:key])+
      (key==='seed'?' · '+title(row.seed):'')).join(' / ')+signed(row,char)+'</div>');
    const enabled=dream.enabled===true;
    const settings=accountMode?'<div class="dg-settings"><p>'+t('每次打开或刷新小手机，邀请桌面角色来照料、找花种或看水母。每次最多调用一次文字模型，需要开启主动唤醒、主动联系、发起 App 功能和共同花园权限。','Invite your desktop partner on each launch or reload. Uses up to one text model request. Requires proactive wake, proactive contact, app actions and shared garden access.')+'</p>'+
      action('visits',enabled?t('关闭自动到访','Disable visits'):t('开启自动到访','Enable visits'),'',enabled?'dg-muted':'dg-primary')+
      (enabled&&(!state.settings.toggle0||!state.settings.behavior4||char.permissions?.[0]!==true||state.coupleDesktopRoleId!==char.id)?
        '<p>'+t('请核对桌面角色和主动联系设置。','Check the desktop partner and wake settings.')+'</p>':'')+'</div>':'';
    return (dream.invite?signed(dream.invite,char)+action('watch',t('一起看水母','Watch together'),'','dg-primary'):'')+
      (dream.gift?action('accept',thumb(dream.gift)+t('收下 ','Accept ')+title(dream.gift),dream.gift,'dg-primary'):'')+
      (rows.length?'<h3>'+t('最近的到访','Recent visits')+'</h3>'+rows.shift():'')+settings+rows.join('')+
      (!dream.recent?.length&&!dream.invite?'<p>'+t('来过的人会在这里留下便签。','Notes from visits will appear here.')+'</p>':'')+
      (dream.watched?.length?'<details><summary>'+t('一起看过的水母','Jellyfish memories')+' · '+dream.watched.length+'</summary>'+
        dream.watched.slice().reverse().map(row=>signed(row,char)+'<small>'+when(row.watchedAt)+'</small>').join('')+'</details>':'');
  }
  function screen(space,char,old){
    const styles=document.getElementById('dreamStyles');
    if(!styles.href)styles.href=styles.dataset.href;
    const garden=space.garden||{},dream=garden.dream||{},plant=dream.active,level=plant?.days.length||0;
    const day=localDay(),today=plants.today(plant,day);
    const seeds=plants.seeds(dream);
    const ready=level===goal,canPair=today?.char&&!today.user;
    const move=ready&&!canPair;
    const hint=move?t('移入花园','Transplant'):!plant?t('选择花种','Seeds'):
      today?.user?t('再次照料','Tend again'):canPair?t('一起照料','Together'):t('照料','Tend');
    const progress=Array.from({length:goal},(_,i)=>{
      const row=plant?.days[i];
      return '<i class="'+(row?(row.user&&row.char?'paired':'lit'):'')+'"></i>';
    }).join('');
    const controls=plants.tools.filter(id=>id!=='prune'||level>=3).map(id=>
      action('care',orb(id)+'<span>'+t(...labels[id])+'</span>',id,'dg-glass')).join('');
    const plantTitle=plant?title(plant.species):t('等待播种','Ready to plant');
    const bag='<p>'+t('每养成一株，就能把它移到池边，解锁下一种花。','Move a bloom to the bank to unlock the next seed.')+'</p>'+
      '<div class="dg-seeds">'+seeds.map(id=>action('plant',thumb(id)+title(id),id)).join('')+'</div>'+
      (accountMode&&dream.enabled===undefined&&state.coupleDesktopRoleId===char.id?
        '<label class="dg-offer"><input type="checkbox" data-dream-offer><span>'+
        t('打开或刷新小手机时，让桌面角色来访。每次最多调用一次文字模型，需开启角色和花园权限。',
          'Invite the desktop partner on launch or reload. Uses up to one text model request with the required permissions.')+'</span></label>':'');
    const info=plant?'<h3>'+plantTitle+' · '+stage(level)+'</h3>'+
      '<p>'+t('每天任意一人照料即可长大，七天盛开。两人同日照料会留下双色花纹。错过几天也不会枯萎。','One of you can help it grow each day. Seven days to bloom. Tend together for two-tone petals. Missed days are fine.')+'</p>'+
      record(plant,char)+(ready?action('archive',t('移入花园','Move to the bank'),'','dg-primary'):''):bag;
    return '<section class="dream-garden" data-dream-day="'+day+'" aria-label="'+t('梦境花园','Dream garden')+'">'+
      '<canvas aria-hidden="true"></canvas>'+
      action('reload-art',t('重新加载花园画面','Reload garden artwork'),'','dg-glass dg-reload')+
      '<header><button type="button" class="dg-glass" aria-label="'+t('情侣空间','Couple space')+'" data-together-tab="overview">'+orb('back')+'</button>'+
      '<h1>'+t('梦境花园','Dream garden')+'</h1>'+panelButton('journal','book',t('花卉图鉴','Journal'))+'</header>'+
      '<button type="button" data-dream="scenery" class="dg-view" aria-pressed="false" aria-label="'+t('只看风景','Hide controls')+'">'+icon('scenery')+'</button>'+
      '<button type="button" data-dream="jelly" class="dg-jelly'+(dream.invite?' waiting':'')+'" aria-label="'+t('触碰水母','Touch jellyfish')+'"></button>'+
      '<button type="button" data-dream="jelly" class="dg-jelly far" aria-label="'+t('触碰小水母','Touch baby jellyfish')+'"></button>'+
      (dream.invite?'<button type="button" class="dg-invite dg-glass" data-couple-panel="dream-notes">'+icon('jelly')+t('一起看水母','Watch together')+'</button>':'')+
      '<div role="status" class="dg-toast"></div>'+
      '<button type="button" class="dg-pot" aria-label="'+plantTitle+'" '+(plant?'data-dream="tend" aria-expanded="false"':'data-couple-panel="dream-plant"')+'></button>'+
      '<div class="dg-tools" role="group" aria-label="'+t('照料工具','Care tools')+'" hidden><small>'+t('轻点工具，或拖到花盆上','Tap a tool or drag it to the pot')+'</small>'+controls+'</div>'+
      (dream.gift?action('accept','<span class="dg-orb">'+thumb(dream.gift)+'</span><span>'+t('收下花种','Accept seed')+'</span>',dream.gift,'dg-gift dg-glass'):'')+
      '<footer>'+panelButton('notes','letter',t('便签与到访','Notes and visits'),dream.recent?.length?'has-note':'',t('便签','Notes'))+
      (plant?'<button type="button" class="dg-status" data-couple-panel="dream-plant" aria-label="'+plantTitle+' · '+stage(level)+' · '+level+' / 7 · '+t('共同照料 ','Together ')+paired(plant)+'">'+
        '<span>'+plantTitle+' · '+stage(level)+'</span><span aria-hidden="true" class="dg-dots">'+progress+'</span></button>':
        '<span class="dg-status">'+plantTitle+'</span>')+
      '<button type="button" class="dg-glass dg-call" '+(!plant||move?'data-couple-panel="dream-plant"':'data-dream="tend" aria-expanded="false"')+'>'+
        orb(move?'move':!plant?'seed':'water')+hint+'</button></footer>'+
      '</section>'+couplePanel('dream-plant',plant?t('生长记录','Growth'):t('花种','Seeds'),info)+
      couplePanel('dream-journal',t('花卉图鉴','Journal'),journal(garden,char,old))+
      couplePanel('dream-notes',t('便签与到访','Notes and visits'),notes(dream,char));
  }

  let panel,activeScene,clearMessage,writing=false,pendingVisit=false;
  function mount(){
    const quiet=panel?.classList.contains('is-quiet');
    activeScene?.dispose();
    activeScene=undefined;
    pendingVisit=false;
    clearTimeout(clearMessage);
    panel=view.querySelector('.dream-garden');
    if(!panel)return;
    const space=state.couples[state.togetherRoleId];
    const dream=space.garden?.dream||{};
    activeScene=scene.mount(panel,dream,state.settings.interfaceMotion!==false,showBed);
    view.querySelector('[data-couple-dialog=dream-journal]').addEventListener('toggle',event=>{
      const entry=event.target;
      if(!entry.matches('[data-dream-bed]'))return;
      const picture=entry.querySelector('.dg-portrait');
      if(entry.open){
        entry.scrollIntoView({block:'start',behavior:'instant'});
        scene.showPortrait(picture,dream.beds[Number(entry.dataset.dreamBed)]);
      }else picture.querySelector('canvas')?.remove();
    },true);
    bindTools(panel);
    if(quiet)scenery(true);
  }
  function showBed(index){
    const bed=view.querySelector('[data-dream-bed="'+index+'"]');
    if(!bed)return;
    panel.querySelector('[data-couple-panel=dream-journal]').click();
    if(bed.open)bed.scrollIntoView({block:'start',behavior:'instant'});
    else bed.open=true;
  }
  function refreshDay(at){
    if(writing||view.querySelector('dialog[open]')||panel?.querySelector('.dg-tools:not([hidden])'))return;
    if(pendingVisit||panel&&panel.dataset.dreamDay!==localDay(new Date(at)))render();
  }
  function notify(message){
    if(!panel)return;
    const box=view.querySelector('[data-couple-dialog^="dream-"][open] .couple-section')||panel;
    let line=box.querySelector('.dg-toast');
    if(!line){
      line=document.createElement('p');
      line.className='dg-toast';
      line.setAttribute('role','status');
      box.prepend(line);
    }
    clearTimeout(clearMessage);
    line.textContent=message;
    clearMessage=setTimeout(()=>{line.textContent='';},2900);
  }
  function tend(show){
    panel.querySelector('.dg-tools').hidden=!show;
    for(const button of panel.querySelectorAll('[data-dream=tend]'))button.setAttribute('aria-expanded',String(show));
  }
  function scenery(quiet){
    if(quiet)tend(false);
    panel.classList.toggle('is-quiet',quiet);
    const button=panel.querySelector('.dg-view');
    button.setAttribute('aria-pressed',String(quiet));
    button.setAttribute('aria-label',quiet?t('轻点画面返回','Tap anywhere to return'):t('只看风景','Hide controls'));
    button.focus({preventScroll:true});
  }
  function bindTools(root){
    const tray=root.querySelector('.dg-tools'),pot=root.querySelector('.dg-pot');
    let drag;
    const over=(x,y)=>{
      const r=pot.getBoundingClientRect();
      return x>=r.left-12&&x<=r.right+12&&y>=r.top&&y<=r.bottom+6;
    };
    root.querySelector('canvas').addEventListener('pointerdown',()=>tend(false));
    root.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!tray.hidden){tend(false);pot.focus();}
      if(e.key==='Escape'&&root.classList.contains('is-quiet'))scenery(false);
    });
    tray.addEventListener('pointerdown',e=>{
      const button=e.target.closest('[data-dream=care]');
      if(!button||drag||!e.isPrimary||e.button!==0)return;
      button.setPointerCapture(e.pointerId);
      drag={button,id:e.pointerId,x:e.clientX,y:e.clientY};
    });
    tray.addEventListener('pointermove',e=>{
      if(drag?.id!==e.pointerId)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.moving&&Math.hypot(dx,dy)<8)return;
      drag.moving=true;
      drag.button.classList.add('dragging');
      drag.button.style.transform='translate('+dx+'px,'+dy+'px)';
      pot.classList.toggle('over',over(e.clientX,e.clientY));
      activeScene.drag(drag.button.dataset.value,e.clientX,e.clientY);
    });
    function release(e){
      if(drag?.id!==e.pointerId)return;
      const {button,moving}=drag;
      drag=undefined;
      if(!moving)return;
      button.classList.remove('dragging');
      button.style.removeProperty('transform');
      pot.classList.remove('over');
      activeScene.drag();
      // Captured pointer-up may generate a click even for a cancelled drop.
      const suppress=event=>event.stopPropagation();
      button.addEventListener('click',suppress,{once:true});
      setTimeout(()=>button.removeEventListener('click',suppress),0);
      if(e.type==='pointerup'&&over(e.clientX,e.clientY))void click(button);
    }
    for(const event of ['pointerup','pointercancel','lostpointercapture'])tray.addEventListener(event,release);
  }
  // Compare the actual space, including in-place edits, again under the page's save lock.
  function commit(id,space,garden,before,verify){
    return commitAppToolFields({couples:{...state.couples,[id]:{...space,garden}}},()=>{
      if(!verify()||state.couples[id]!==space||!space.acceptedAt||JSON.stringify(space.garden)!==before)
        throw Error('tool_state_conflict');
    });
  }
  async function click(button){
    if(!panel||writing||!button.isConnected)return;
    const actionKey=button.dataset.dream,value=button.dataset.value;
    const id=state.togetherRoleId,space=state.couples[id];
    if(!space?.acceptedAt||space.garden?.active)return;
    if(actionKey==='reload-art'){render();return;}
    if(actionKey==='scenery'){scenery(!panel.classList.contains('is-quiet'));return;}
    if(actionKey==='tend'){
      const tray=panel.querySelector('.dg-tools'),keyboard=button.matches(':focus-visible');
      tend(tray.hidden);
      if(!tray.hidden&&keyboard)tray.querySelector('button').focus();
      return;
    }
    if(actionKey==='jelly'){
      const far=button.classList.contains('far');
      activeScene.touch('jelly',false,far);
      if(!far&&space.garden?.dream?.invite)panel.querySelector('[data-couple-panel=dream-notes]').click();
      return;
    }
    const day=localDay(),at=Date.now();
    const before=JSON.stringify(space.garden),garden=structuredClone(space.garden||{});
    if(actionKey==='comment'){
      const bed=garden.dream?.beds?.[Number(value)];
      if(!bed)return;
      bed.user=button.closest('details').querySelector('textarea').value.trim().slice(0,400);
    }else if(!plants.act(garden,actionKey,value,day,at)){
      if(actionKey==='care'){
        tend(false);
        activeScene.touch(value);
        notify(t('今天已经照料过，可以随时再来。','Already tended. You can still play.'));
      }
      return;
    }
    if(actionKey==='plant'&&button.closest('dialog')?.querySelector('[data-dream-offer]:checked')&&
       accountMode&&state.coupleDesktopRoleId===id)garden.dream.enabled=true;
    writing=true;
    try{
      await commit(id,space,garden,before,()=>state.togetherRoleId===id&&day===localDay());
      if(!panel||state.togetherRoleId!==id)return;
      if(actionKey!=='visits')closePanel();
      render();
      activeScene?.touch(actionKey==='care'?value:actionKey,actionKey==='care'&&!plants.today(garden.dream.active,day).char);
      if(actionKey==='care'){
        const plant=garden.dream.active,row=plants.today(plant,day);
        panel?.querySelectorAll('.dg-dots i')[plant.days.indexOf(row)]?.classList.add('dg-fresh');
        notify(row.char?t('今天一起照料了，花瓣多了一层双色纹。','Tended together · a new petal marking'):
          plant.days.length===goal?t('花开了。','In bloom.'):t('已照料 · 第 '+plant.days.length+' 天','Tended · Day '+plant.days.length));
      }else if(actionKey==='archive'){
        const earned=plants.seeds(garden.dream).find(id=>!plants.seeds(space.garden.dream).includes(id));
        const side=garden.dream.beds.length%2?t('移入左岸','On the left bank'):t('移入右岸','On the right bank');
        notify(side+(earned?t(' · 解锁了',' · Unlocked ')+title(earned):t(' · 轻点池岸查看记录',' · Tap the bank for its story')));
      }
      else if(actionKey==='accept')notify(t('收到了','Unlocked ')+title(value));
      else if(actionKey==='watch')notify(t('两只水母，碰在一起了。','The jellyfish meet in the moonlight.'));
      else if(actionKey==='comment')notify(t('评语已保存','Note saved'));
    }catch{notify(t('未确认保存，请重新打开花园核对。','Save not confirmed. Reopen to check.'));}
    finally{writing=false;}
  }

  function onOpen(){
    const session=globalThis.snowAccount;
    const page=session?.gardenPage;
    const id=state.coupleDesktopRoleId,space=id&&state.couples?.[id];
    if(!page||!space?.acceptedAt||!space.garden?.dream?.enabled||!modelClient().accountTools)return;
    const char=state.roles.find(item=>item.id===id);
    const signal=session.signal;
    const allowed=()=>!signal.aborted&&state.settings.toggle0===true&&state.settings.behavior4===true&&
      char?.permissions?.[0]===true&&state.roles.includes(char)&&state.coupleDesktopRoleId===id&&
      state.couples[id]===space&&space.garden?.dream?.enabled&&!space.garden.active&&
      (toolBindingApi.appToolBinding?.roleRef!==id||!toolBindingApi.appToolPending&&appToolGranted.get('garden.read')>Date.now())&&
      !state.messages.filter(m=>m.role===id&&(m.author==='user'||m.author==='char')).slice(-12)
        .some(m=>m.author==='user'&&!m.revoked&&m.kind!=='amber'&&typeof m.text==='string'&&
          declinesGarden(m.text.replace(/(?:[别別]|不[要想])(?:[又再]?忘)/gu,' ')));
    if(!allowed())return;
    function launch(){
      if(document.hidden||!navigator.onLine)return;
      document.removeEventListener('visibilitychange',launch);
      window.removeEventListener('online',launch);
      if(allowed())void requestVisit();
    }
    async function requestVisit(){
      const before=JSON.stringify(space.garden);
      let result;
      try{
        await legacyStore.requireCurrent();
        if(!allowed()||JSON.stringify(space.garden)!==before)return;
        result=await coreModelRequest('/garden-visit',{method:'POST',
          body:{role:id,page,zone:Intl.DateTimeFormat().resolvedOptions().timeZone},
          signal:AbortSignal.any([signal,AbortSignal.timeout(40000)])});
        if(!result?.id)return;
        const garden=structuredClone(space.garden);
        if(result.role!==id||!plants.visit(garden,result,localDay()))throw Error('tool_state_conflict');
        await commit(id,space,garden,before,()=>allowed()&&result.day===localDay());
        void modelClient().billResult?.(result.id,'saved');
        if(state.togetherRoleId===id&&(panel||view.querySelector('[data-together-tab=plant]'))){
          pendingVisit=true;
          refreshDay(Date.now());
        }
      }catch{
        if(result?.id)void modelClient().billResult?.(result.id,'save_failed');
      }
    }
    document.addEventListener('visibilitychange',launch,{signal});
    window.addEventListener('online',launch,{signal});
    launch();
  }
  return {screen,click,inviteIcon,mount,refreshDay,onOpen};
}
