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
    back:'M15 5l-7 7 7 7',
    book:'M4 5q0-2 2-2h13v15H6a2 2 0 0 0 0 4h13M4 5v15M8 9q5 1 7-3 0 6-5 6l-2 2',
    letter:'M2 6q0-1 2-1h16q2 0 2 1v12q0 1-2 1H4q-2 0-2-1zM2 6l10 7L22 6M3 18l6-7m6 0 6 7',
    seed:'M10 21Q1 21 3 12q8-1 9 7v2M12 21V11Q11 3 21 3q0 10-9 10',
    water:'M6 9h10v10q0 1-1 1H7q-1 0-1-1ZM6 10a3.5 3.5 0 1 0 0 7M16 12l5-5 1 2-6 8M7 9a4 4 0 0 1 8 0M19 6l4 4',
    sun:'M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11ZM17 3v6m-3-3h6',
    dust:'M3 22 17 7M6 18Q4 2 21 3q0 5-2 8l-5 1 3 2q-4 5-11 4Z',
    prune:'M8.5 9.5 21 20M8.5 15 21 4M9 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM9 17a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
    jelly:'M3 12a9 9 0 0 1 18 0q-3 2-6 0-3 2-6 0-3 2-6 0ZM7 13c1 4-3 4-1 7m5-7c2 3-2 6 0 9m5-9c-2 3 3 5 1 8M7 9q1-2 3-3',
    scenery:'M8 3H5q-2 0-2 2v3m13-5h3q2 0 2 2v3M3 16v3q0 2 2 2h3m8 0h3q2 0 2-2v-3M12 6q0 6-5 6 5 0 5 6 0-6 5-6-5 0-5-6Z',
    lock:'M6 10h12v11H6ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3'
  };
  const icon=key=>'<svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>';
  const inviteIcon=()=>'<i aria-label="'+t('有水母邀请','Jellyfish invitation')+'" class="dream-invited">'+icon('jelly')+'</i>';
  const thumb=id=>{
    const i=ids.indexOf(id);
    return '<i aria-hidden="true" class="dream-thumb" style="background-image:url(frontend/garden/heads'+Math.floor(i/6)+'.webp);background-position:'+
      i%3*50+'% '+(i%6<3?0:100)+'%"></i>';
  };
  const action=(key,text,value='',style='')=>'<button type="button" class="'+style+'" data-dream="'+key+'" data-value="'+value+'">'+text+'</button>';
  const panelButton=(key,art,label,style='')=>'<button type="button" class="dg-glass '+style+'" data-couple-panel="dream-'+key+'" aria-label="'+label+'">'+icon(art)+'</button>';
  const stage=level=>t(...[
    ['种子','Seed'],['萌芽','Sprout'],['新叶','First leaves'],['幼苗','Seedling'],
    ['抽枝','Branching'],['结苞','Budding'],['初绽','First bloom'],['盛开','Full bloom']
  ][level]);
  function signed(entry,char){
    return '<blockquote><p data-keep-language>'+esc(entry.note)+'</p><footer><span data-keep-language>'+esc(name(char))+'</span> · '+when(entry.at)+'</footer></blockquote>';
  }
  // Turn one illustrated page at a time. All pages stay mounted to preserve draft notes.
  function folio(pages){
    if(pages.length<2)return pages[0]||'';
    const turn=(step,label)=>'<button type="button" data-dg-turn="'+step+'" aria-label="'+label+'">'+icon('back')+'</button>';
    return '<div class="dg-folio">'+pages.map((page,i)=>'<div data-dg-page'+(i?' hidden':'')+'>'+page+'</div>').join('')+
      '<div class="dg-turns">'+turn(-1,t('上一页','Previous page'))+'<span aria-live="polite"><b>1</b> / '+pages.length+'</span>'+
      turn(1,t('下一页','Next page'))+'</div></div>';
  }
  function collection(tiles){
    const pages=[];
    for(let i=0;i<tiles.length;i+=9)pages.push('<div class="dg-seeds">'+tiles.slice(i,i+9).join('')+'</div>');
    return folio(pages);
  }
  function record(plant,char){
    const {days}=plant,shared=paired(plant);
    const dots=Array.from({length:goal},(_,i)=>{
      const day=days[i];
      const arc=day?.user&&day.char?' class="dg-together"':'';
      return '<li'+arc+'><button type="button" data-dg-day="'+i+'" aria-pressed="'+(days.length===i+1)+
        '" aria-label="'+t('第 '+(i+1)+' 天','Day '+(i+1))+'"'+(day?'':' disabled')+'><span>'+(i+1)+'</span></button></li>';
    });
    const events=days.map((d,i)=>'<div data-dg-event="'+i+'"'+(i+1===days.length?'':' hidden')+'><time>'+esc(d.day)+'</time>'+
      ['user','char'].filter(who=>d[who]).map(who=>'<span>'+icon(d[who].task)+'<b data-keep-language>'+
        (who==='user'?t('我','Me'):esc(name(char)))+'</b> '+t(...labels[d[who].task])+'</span>').join('')+'</div>');
    return '<div class="dg-track"><p>'+t('播种于 ','Planted ')+when(plant.started)+' · <span>'+t('共同照料 ','Together ')+shared+t(' 天',shared===1?' day':' days')+'</span></p>'+
      '<ol>'+dots.join('')+'</ol><div aria-live="polite">'+events.join('')+'</div></div>';
  }
  function journal(garden,char,old){
    const dream=garden.dream||{},beds=dream.beds||[],seeds=plants.seeds(dream);
    const latest=new Map(beds.map((bed,index)=>[bed.species,index]));
    const entries=beds.map((bed,index)=>{
      const comment=bed.charNote??(latest.get(bed.species)===index?garden.journal?.[bed.species]?.charNote:null);
      const bank=index%2?t('右岸','Right bank'):t('左岸','Left bank');
      return '<article data-dream-bed="'+index+'" hidden><h3>'+title(bed.species)+'</h3>'+
        '<figure class="dg-portrait"><figcaption>'+bank+(paired(bed)?t(' · 双色花纹',' · Two-tone petals'):'')+
        ' · '+when(bed.movedAt)+'</figcaption></figure>'+record(bed,char)+
        folio((bed.notes||[]).slice().reverse().map(row=>signed(row,char)))+
        (comment?'<blockquote data-keep-language>'+esc(comment)+'</blockquote>':'')+
        '<label>'+t('我的评语','My note')+'<textarea rows="2" maxlength="400" data-keep-language>'+esc(bed.user||'')+'</textarea></label>'+
        action('comment',t('保存评语','Save note'),index,'dg-primary')+'</article>';
    });
    const tiles=ids.map(id=>{
      const slot=latest.get(id),locked=!seeds.includes(id);
      const caption=locked?icon('lock')+'<span class="dg-sr">'+t('未解锁','Locked')+'</span>':'';
      const art=thumb(id)+'<span>'+caption+title(id)+'</span>';
      return slot!==undefined?action('specimen',art,slot,'dg-collected'):
        action('preview',art,id,locked?'is-locked':'');
    });
    const arrow=(key,label)=>'<button type="button" data-dream="'+key+'" aria-label="'+label+'">'+icon('back')+'</button>';
    return '<div class="dg-album"><p>'+t('已解锁 ','Unlocked ')+seeds.length+' / '+ids.length+t('　花岸 ',' · On the banks ')+beds.length+
      t(' 株','')+'</p>'+collection(tiles)+(old?action('old',icon('book')+t('旧花园图鉴','Earlier garden')):'')+'</div>'+
      '<div class="dg-specimens" hidden>'+(entries.length>1?'<div class="dg-switch">'+arrow('previous',t('上一株','Previous bloom'))+
      '<span aria-live="polite"></span>'+arrow('next',t('下一株','Next bloom'))+'</div>':'')+entries.join('')+'</div>'+
      '<div class="dg-preview" hidden></div>'+(old?'<section class="dg-old" hidden>'+old+'</section>':'');
  }
  const nightSky='<div class="dg-night" aria-hidden="true"><i></i><i></i></div>';
  function notes(dream,char){
    const rows=(dream.recent||[]).filter(row=>row.at!==dream.invite?.at).map(row=>'<p>'+row.actions.map(key=>t(...labels[key==='care'?row.task:key])+
      (key==='seed'?' · '+title(row.seed):'')).join(' / ')+'</p>'+signed(row,char));
    const enabled=dream.enabled===true;
    const settings=accountMode?'<div class="dg-settings"><p>'+t('每次打开或刷新小手机，邀请桌面角色来照料、找花种或看水母。每次最多调用一次文字模型，需要开启主动唤醒、主动联系、发起 App 功能和共同花园权限。','Invite your desktop partner on each launch or reload. Uses up to one text model request. Requires proactive wake, proactive contact, app actions and shared garden access.')+'</p>'+
      action('visits',enabled?t('关闭自动到访','Disable visits'):t('开启自动到访','Enable visits'),'',enabled?'dg-muted':'dg-primary')+
      (enabled&&(!state.settings.toggle0||!state.settings.behavior4||char.permissions?.[0]!==true||state.coupleDesktopRoleId!==char.id)?
        '<p>'+t('请核对桌面角色和主动联系设置。','Check the desktop partner and wake settings.')+'</p>':'')+'</div>':'';
    return nightSky+(dream.invite?signed(dream.invite,char)+action('watch',icon('jelly')+t('一起看水母','Watch together'),'','dg-primary'):'')+
      (dream.gift?action('accept',thumb(dream.gift)+t('收下 ','Accept ')+title(dream.gift),dream.gift,'dg-present'):'')+
      (rows.length?'<h3>'+t('最近的到访','Recent visits')+'</h3>'+folio(rows):'')+
      (!dream.recent?.length&&!dream.invite?'<p>'+t('来过的人会在这里留下便签。','Notes from visits will appear here.')+'</p>':'')+
      (dream.watched?.length?'<h3>'+t('一起看过的水母','Jellyfish memories')+'</h3>'+
        folio(dream.watched.slice().reverse().map(row=>signed(row,char)+'<small>'+when(row.watchedAt)+'</small>')):'')+settings;
  }
  function screen(space,char,old){
    const styles=document.getElementById('dreamStyles');
    if(!styles.href)styles.href=styles.dataset.href;
    const garden=space.garden||{},dream=garden.dream||{},plant=dream.active,level=plant?.days.length||0;
    const day=localDay(),today=plants.today(plant,day);
    const seeds=plants.seeds(dream);
    const ready=level===goal,canPair=today?.char&&!today.user;
    const move=ready&&!canPair;
    const hint=move?t('移入花园','Move to the bank'):!plant?t('选择花种','Choose a seed'):
      today?.user?t('今天已照料','Tended today'):canPair?t('一起照料','Tend together'):t('照料','Tend');
    const progress=Array.from({length:goal},(_,i)=>{
      const row=plant?.days[i];
      return '<i class="'+(row?(row.user&&row.char?'paired':'lit'):'')+'"></i>';
    }).join('');
    const controls=plants.tools.filter(id=>id!=='prune'||level>=3).map(id=>
      action('care',icon(id)+'<span>'+t(...labels[id])+'</span>',id,'dg-glass')).join('');
    const plantTitle=plant?title(plant.species):t('等待播种','Ready to plant');
    const bag='<p>'+t('每养成一株，就能把它移到池边，解锁下一种花。','Move a bloom to the bank to unlock the next seed.')+'</p>'+
      collection(seeds.map(id=>action('plant',thumb(id)+'<span>'+title(id)+'</span>',id)))+
      (accountMode&&dream.enabled===undefined&&state.coupleDesktopRoleId===char.id?
        '<label class="dg-offer"><input type="checkbox" data-dream-offer><span>'+
        t('打开或刷新小手机时，让桌面角色来访。每次最多调用一次文字模型，需开启角色和花园权限。',
          'Invite the desktop partner on launch or reload. Uses up to one text model request with the required permissions.')+'</span></label>':'');
    const info=plant?'<div class="dg-sample">'+thumb(plant.species)+'<h3>'+plantTitle+' · '+stage(level)+'</h3></div>'+
      record(plant,char)+'<p>'+t('每天任意一人照料即可长大，七天盛开。两人同日照料会留下双色花纹。错过几天也不会枯萎。','One of you can help it grow each day. Seven days to bloom. Tend together for two-tone petals. Missed days are fine.')+'</p>'+
      (ready?action('archive',t('移入花园','Move to the bank'),'','dg-primary'):''):bag;
    const spray='<span class="dg-spray" aria-hidden="true">'+thumb('forgetmenot')+thumb('pinkrose')+'</span>';
    const returnButton='<button type="button" data-dream="album" aria-label="'+t('返回花册','Back to album')+'" hidden>'+icon('back')+'</button>';
    return '<section class="dream-garden" data-dream-day="'+day+'" aria-label="'+t('梦境花园','Dream garden')+'">'+
      '<canvas aria-hidden="true"></canvas>'+
      action('reload-art',t('重新加载花园画面','Reload garden artwork'),'','dg-glass dg-reload')+
      '<header><button type="button" class="dg-glass" aria-label="'+t('情侣空间','Couple space')+'" data-together-tab="overview">'+icon('back')+'</button>'+
      '<h1>'+t('梦境花园','Dream garden')+'</h1>'+panelButton('journal','book',t('花卉图鉴','Journal'))+'</header>'+
      '<button type="button" data-dream="scenery" class="dg-view" aria-pressed="false" aria-label="'+t('只看风景','Hide controls')+'">'+icon('scenery')+'</button>'+
      '<button type="button" data-dream="jelly" class="dg-jelly'+(dream.invite?' waiting':'')+'" aria-label="'+t('触碰水母','Touch jellyfish')+'"></button>'+
      '<button type="button" data-dream="jelly" class="dg-jelly far" aria-label="'+t('触碰小水母','Touch baby jellyfish')+'"></button>'+
      (dream.invite?'<button type="button" class="dg-invite dg-glass" data-couple-panel="dream-notes">'+icon('jelly')+t('一起看水母','Watch together')+'</button>':'')+
      '<div role="status" class="dg-toast"></div>'+
      '<button type="button" class="dg-pot" aria-label="'+plantTitle+'" '+(plant?'data-dream="tend" aria-expanded="false"':'data-couple-panel="dream-plant"')+'></button>'+
      '<div class="dg-tools" role="group" aria-label="'+t('照料工具','Care tools')+'" hidden><small>'+t('轻点工具，或拖到花盆上','Tap a tool or drag it to the pot')+'</small>'+controls+'</div>'+
      (dream.gift?action('accept',thumb(dream.gift)+'<span>'+t('收下花种','Accept seed')+'</span>',dream.gift,'dg-gift dg-glass'):'')+
      '<footer>'+panelButton('notes','letter',t('便签与到访','Notes and visits'),dream.recent?.length?'has-note':'')+
      (plant?'<button type="button" class="dg-status" data-couple-panel="dream-plant" aria-label="'+plantTitle+' · '+stage(level)+' · '+level+' / 7 · '+t('共同照料 ','Together ')+paired(plant)+'">'+
        '<span>'+plantTitle+' · '+stage(level)+'</span><span aria-hidden="true" class="dg-dots">'+progress+'</span></button>':
        '<span class="dg-status">'+plantTitle+'</span>')+
      '<button type="button" class="dg-glass dg-call" '+(!plant||move?'data-couple-panel="dream-plant"':'data-dream="tend" aria-expanded="false"')+'>'+
        hint+'</button></footer>'+
      '</section>'+couplePanel('dream-plant',plant?t('生长记录','Growth'):t('花种','Seeds'),info,spray)+
      couplePanel('dream-journal',t('花卉图鉴','Journal'),journal(garden,char,old),returnButton+spray)+
      couplePanel('dream-notes',t('便签与到访','Notes and visits'),notes(dream,char),spray);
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
    const album=view.querySelector('[data-couple-dialog=dream-journal]');
    album.addEventListener('close',()=>albumPage(album,'album'));
    for(const dialog of view.querySelectorAll('[data-couple-dialog^="dream-"]')){
      // A sideways stroke on the pictures turns a page. Keep vertical scroll
      // and text selection native, and don't plant the seed under a swipe.
      let stroke,turned=false;
      dialog.addEventListener('pointerdown',event=>{
        turned=false;
        const zone=event.target.closest('.dg-folio .dg-seeds,.dg-specimens .dg-portrait');
        stroke=zone&&event.isPrimary&&event.pointerType!=='mouse'?
          {zone,id:event.pointerId,x:event.clientX,y:event.clientY}:null;
      });
      dialog.addEventListener('pointercancel',()=>{stroke=null;});
      dialog.addEventListener('pointerup',event=>{
        if(stroke?.id!==event.pointerId)return;
        const dx=event.clientX-stroke.x,dy=event.clientY-stroke.y;
        const book=stroke.zone.closest('.dg-folio');
        stroke=null;
        if(Math.abs(dx)<46||Math.abs(dx)<1.5*Math.abs(dy))return;
        const arrow=book?book.querySelector('[data-dg-turn="'+(dx<0?1:-1)+'"]'):
          dialog.querySelector(dx<0?'[data-dream=next]':'[data-dream=previous]');
        if(arrow){turned=true;arrow.click();}
      });
      dialog.addEventListener('click',event=>{
        if(turned&&event.detail>0){event.preventDefault();event.stopImmediatePropagation();}
      },true);
      dialog.addEventListener('click',event=>{
        const turn=event.target.closest('[data-dg-turn]');
        if(turn){
          const book=turn.closest('.dg-folio');
          const pages=[...book.querySelectorAll('[data-dg-page]')];
          const next=(pages.findIndex(page=>!page.hidden)+Number(turn.dataset.dgTurn)+pages.length)%pages.length;
          pages.forEach((page,i)=>{page.hidden=i!==next;});
          book.querySelector('.dg-turns b').textContent=String(next+1);
        }
        const day=event.target.closest('[data-dg-day]');
        if(day){
          const track=day.closest('.dg-track');
          for(const item of track.querySelectorAll('[data-dg-day]'))item.setAttribute('aria-pressed',String(item===day));
          for(const item of track.querySelectorAll('[data-dg-event]'))item.hidden=item.dataset.dgEvent!==day.dataset.dgDay;
        }
      });
    }
    bindTools(panel);
    if(quiet)scenery(true);
  }
  function albumPage(dialog,page,id,dream){
    const home=page==='album',back=dialog.querySelector('[data-dream=album]');
    const preview=dialog.querySelector('.dg-preview');
    dialog.querySelector('.dg-album').hidden=!home;
    dialog.querySelector('.dg-specimens').hidden=page!=='specimen';
    dialog.querySelector('.dg-spray').hidden=!home;
    back.hidden=home;
    preview.hidden=page!=='preview';
    const old=dialog.querySelector('.dg-old');
    if(old)old.hidden=page!=='old';
    for(const item of dialog.querySelectorAll('[data-dream-bed]:not([hidden])')){
      item.hidden=true;
      item.querySelector('canvas')?.remove();
    }
    if(page==='specimen'){
      const bed=dialog.querySelector('[data-dream-bed="'+id+'"]');
      bed.hidden=false;
      scene.showPortrait(bed.querySelector('.dg-portrait'),dream.beds[id]);
      const counter=dialog.querySelector('.dg-switch span');
      if(counter)counter.textContent=(Number(id)+1)+' / '+dream.beds.length;
    }
    if(page==='preview'){
      const hint=plants.seeds(dream).includes(id)?
        t('已收进花种袋，开花后就能移到池边。','In your seed bag. Grow it to add it to the banks.'):
        t('每移栽一株，就能解锁新的花种。也许对方会提前找到它。','Each transplant unlocks a new seed. Your partner might find this one sooner.');
      preview.innerHTML='<div class="dg-sample">'+thumb(id)+'<h3>'+title(id)+'</h3></div><p>'+hint+'</p>';
    }
    dialog.scrollTop=0;
    if(home){
      const origin=dialog.querySelector('[data-dg-origin]');
      origin?.removeAttribute('data-dg-origin');
      if(dialog.open)(origin||dialog.querySelector('.dg-album [data-dg-page]:not([hidden]) button')).focus();
    }else if(dialog.open)back.focus({preventScroll:true});
  }
  function showBed(index){
    const dream=state.couples[state.togetherRoleId]?.garden?.dream;
    if(!dream?.beds?.[index])return;
    panel.querySelector('[data-couple-panel=dream-journal]').click();
    albumPage(view.querySelector('[data-couple-dialog=dream-journal]'),'specimen',index,dream);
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
    if(['previous','next','album','old','preview','specimen'].includes(actionKey)){
      const dialog=button.closest('dialog'),dream=space.garden?.dream||{};
      if(button.closest('.dg-album'))button.setAttribute('data-dg-origin','');
      if(actionKey==='previous'||actionKey==='next'){
        const index=Number(dialog.querySelector('[data-dream-bed]:not([hidden])').dataset.dreamBed);
        const count=dream.beds.length;
        albumPage(dialog,'specimen',(index+(actionKey==='next'?1:-1)+count)%count,dream);
        button.focus({preventScroll:true});
      }else albumPage(dialog,actionKey,value,dream);
      return;
    }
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
      bed.user=button.closest('[data-dream-bed]').querySelector('textarea').value.trim().slice(0,400);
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
