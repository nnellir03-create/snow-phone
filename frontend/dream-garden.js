/* global createDreamAudio */
function createDreamGarden({plants,scene,view,esc,name,localDay,systemLocale,state,accountMode,legacyStore,
    render,commitAppToolFields,coreModelRequest,modelClient,
    declinesGarden,couplePanel,closePanel}){
  const {ids,flowers,goal,paired}=plants;
  const audio=createDreamAudio();
  const t=(zh,en)=>systemLocale()==='en'?en:zh;
  const title=id=>Object.hasOwn(flowers,id)?t(...flowers[id]):'';
  const when=at=>new Date(at).toLocaleString(systemLocale(),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const labels={
    water:['浇水','Water'],sun:['沐月','Moonlight'],dust:['拂尘','Dust'],prune:['修剪','Prune'],
    seed:['发现花种','Found a seed'],touch:['轻触水母','Touched a jellyfish'],note:['留言','Note'],
    invite:['邀你看水母','Jellyfish invitation'],care:['照料','Care']
  };
  const paths={
    music:'M9 18V6l11-3v13M9 10l11-3M9 18a3.4 2.6-15 1 1-6 0 3.4 2.6-15 1 1 6 0m11-2a3.4 2.6-15 1 1-6 0 3.4 2.6-15 1 1 6 0',
    effects:'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8M19 5q7 7 0 14',
    lock:'M6 10h12v11H6ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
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
    if(!entry.note)return '<p>'+t('水母邀请','Jellyfish invitation')+' · '+when(entry.at)+'</p>';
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
  function journal(garden,char){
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
      t(' 株','')+'</p>'+collection(tiles)+'</div>'+
      '<div class="dg-specimens" hidden>'+(entries.length>1?'<div class="dg-switch">'+arrow('previous',t('上一株','Previous bloom'))+
      '<span aria-live="polite"></span>'+arrow('next',t('下一株','Next bloom'))+'</div>':'')+entries.join('')+'</div>'+
      '<div class="dg-preview" hidden></div>';
  }
  const nightSky='<div class="dg-night" aria-hidden="true"><i></i><i></i></div>';
  function notes(dream,char){
    // The invitation is shown above the journal. Timestamps alone do not identify a visit.
    const recent=dream.recent||[];
    const pending=dream.invite?recent.findIndex(row=>row.at===dream.invite.at&&
      row.actions.includes('invite')&&row.note===dream.invite.note):-1;
    const rows=recent.filter((_,index)=>index!==pending).map(row=>'<p>'+row.actions.map(key=>t(...labels[key==='care'?row.task:key])+
      (key==='seed'?' · '+title(row.seed):'')).join(' / ')+'</p>'+signed(row,char));
    const enabled=dream.enabled===true;
    const settings=accountMode?'<div class="dg-settings"><p>'+t('花园权限允许伴侣每天照料一次，无需唤醒或调用模型。开启自动到访后，桌面伴侣可在打开或刷新网页时来访。同时开启主动唤醒后，还可自行选择时间留便签。文字模型请求可能产生费用。','Garden access allows daily care without wake or model calls. With visits on, your desktop partner can visit when you open or reload the page. With proactive wake also on, they can choose when to leave a note between visits. Text model calls may incur charges.')+'</p>'+
      action('visits',enabled?t('关闭自动到访','Disable visits'):t('开启自动到访','Enable visits'),'',enabled?'dg-muted':'dg-primary')+
      (enabled&&state.coupleDesktopRoleId!==char.id?
        '<p>'+t('请核对桌面伴侣。','Check the desktop partner.')+'</p>':'')+'</div>':'';
    return nightSky+(dream.invite?signed(dream.invite,char)+action('watch',icon('jelly')+t('一起看水母','Watch together'),'','dg-primary'):'')+
      (dream.gift?action('accept',thumb(dream.gift)+t('收下 ','Accept ')+title(dream.gift),dream.gift,'dg-present'):'')+
      (rows.length?'<h3>'+t('最近的到访','Recent visits')+'</h3>'+folio(rows):'')+
      (!dream.recent?.length&&!dream.invite?'<p>'+t('来过的人会在这里留下便签。','Notes from visits will appear here.')+'</p>':'')+
      (dream.watched?.length?'<h3>'+t('一起看过的水母','Jellyfish memories')+'</h3>'+
        folio(dream.watched.slice().reverse().map(row=>signed(row,char)+'<small>'+when(row.watchedAt)+'</small>')):'')+settings;
  }
  const wordmark=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 138" aria-hidden="true" class="dg-wordmark">
<defs><linearGradient id="dg-rose-gold" x1="0" y1="0" x2=".15" y2="1">
<stop stop-color="#fff7ff"/><stop offset=".33" stop-color="#fffefa"/><stop offset=".67" stop-color="#ffebd0"/><stop offset=".91" stop-color="#ffc6ae"/><stop offset="1" stop-color="#f7b7f4"/>
</linearGradient></defs>
<g fill="url(#dg-rose-gold)">
<g transform="translate(13 9) skewX(-7)">
<path d="M3 24H42L48 17L56 27H3ZM24 5L36 8L33 11L32 46L24 50ZM24 26L32 27Q22 46 0 55Q15 43 24 26M33 29Q54 32 49 43Q46 48 42 42Q39 35 33 29"/>
<path d="M55 24H89L95 16L104 27H55ZM69 1L82 5L79 8L78 44L69 49ZM69 26L76 27Q65 43 43 50Q59 39 69 26M79 26Q90 42 108 42L99 51Q87 48 79 26"/>
<path d="M43 43L55 47Q41 65 9 74Q31 60 43 43M42 56H79L85 50L96 60L89 62Q64 95 2 105Q55 89 78 59H39ZM32 67Q58 70 50 81Q46 85 43 78Q38 71 32 67"/>
</g>
<g transform="translate(118 14) skewX(-6)">
<path d="M0 35H23L29 27L37 38H0ZM12 10L24 13L21 17V73L12 76ZM-1 72L36 61L3 82Z"/>
<path d="M55 0Q77 5 67 15Q63 18 61 11ZM32 17H84L91 9L101 20H32ZM44 21Q63 27 53 35Q48 38 47 30ZM78 20L89 24L73 37H69ZM27 35H89L96 28L105 38H27Z"/>
<path fill-rule="evenodd" d="M39 42L49 46H81L87 41L96 48L92 51V72L83 75V71H48V74L39 77ZM48 49V57H83V49ZM48 60V68H83V60Z"/>
<path d="M51 71H61Q59 96 16 104Q48 92 51 71M68 71H77V90Q77 94 81 94H94Q98 94 102 77L103 91Q114 101 94 102H79Q68 102 68 93Z"/>
</g>
<g transform="translate(228 7) skewX(-7)">
<path d="M0 24H89L96 15L106 27H0ZM25 6L38 9L35 12V35L26 39ZM67 4L81 7L78 11L75 33L65 37Z"/>
<path d="M33 36L45 41Q23 71 -3 80Q21 59 33 36M22 61L32 55L31 98Q26 117 7 126Q22 108 22 95Z"/>
<path d="M52 37L65 40L62 44L61 85Q61 90 69 90H88Q96 90 101 67L102 86Q111 92 103 96Q96 100 72 99Q51 100 51 88ZM89 43L99 52Q73 68 36 73Q72 61 89 43"/>
</g>
<g transform="translate(338 14) skewX(-6)">
<path fill-rule="evenodd" d="M3 5L15 10H79L86 3L98 13L93 17L92 96L82 101V91H13V97L3 102ZM13 13V88H82V13Z"/>
<path d="M24 30H59L65 22L74 33H24ZM17 47H64L71 39L80 50H17ZM34 50H43Q42 74 15 82Q33 70 34 50M51 50H60V70Q60 73 63 73H69Q72 73 76 59L77 71Q86 80 69 81H61Q50 81 50 73Z"/>
</g>
</g>
<path fill="#ffe8de" d="M44 127C136 55 259 34 328 58C272 28 136 50 44 127Z"/>
<path fill="#fff" d="M221 30Q223 45 237 47Q223 48 221 65Q219 49 205 47Q219 45 221 30M329 4Q329 15 340 17Q330 18 329 28Q328 19 318 17Q328 15 329 4M6 64L9 71L16 73L9 75L6 82L4 75L0 73L4 71Z"/>
</svg>`;
  const crystal='<i aria-hidden="true" class="dg-crystal"></i>';
  function exchange({balance,cost,choices}){
    const canRedeem=choices.length&&balance>=cost;
    return '<div class="dg-cache"><div>'+crystal+'</div><strong>'+balance+'</strong></div>'+
      '<p>'+t('同一天一起照料，留下 1 枚碎片。<br>每次应邀看水母，也能拾到 1 枚。',
        'Earn one shard per day you both tend a plant, plus one each time you accept a jellyfish invitation.')+'</p>'+
      '<h3 class="dg-mystery">'+t('神秘种子','Mystery seed')+'</h3><p>'+
      (choices.length?t(cost+' 枚碎片，换一颗还没见过的花种。','Spend '+cost+' shards for a random new variety.') :
        t('你们已经找齐所有花种了。','You found every variety.'))+'</p>'+
      '<button type="button" class="dg-primary" data-dream="exchange"'+(canRedeem?'':' disabled')+'>'+
      (canRedeem?'<span class="dg-price">'+crystal+cost+'</span>':'')+
      (!choices.length?t('已集齐','Complete'):canRedeem?t('兑换神秘种子','Get mystery seed'):
        t('还差 '+(cost-balance)+' 枚碎片',(cost-balance)+' more needed'))+'</button>';
  }
  function ledge(dream,char){
    const letter=dream.invite||dream.recent?.[0]||dream.watched?.at(-1);
    const from=t('读便签 · ','Read note from ')+esc(name(char));
    return (letter?'<button type="button" class="dg-letter" data-couple-panel="dream-notes" aria-label="'+from+'"></button>':'')+
      (ids.includes(dream.gift)?'<button type="button" class="dg-gift" data-dream="accept" data-value="'+dream.gift+
        '" aria-label="'+t('收下花种 · ','Accept seed · ')+title(dream.gift)+'"></button>':'');
  }
  const soundButton=(key,label)=>'<button type="button" data-dream="'+key+'" aria-label="'+label+
    '" aria-pressed="'+audio.enabled(key)+'">'+icon(key)+'</button>';
  function screen(space,char){
    const styles=document.getElementById('dreamStyles');
    if(!styles.href)styles.href=styles.dataset.href;
    const garden=space.garden||{},dream=garden.dream||{},plant=dream.active,level=plant?.days.length||0;
    const day=localDay(),today=plants.today(plant,day);
    const shards=plants.shards(dream),shardTitle=t('梦境碎片','Dream shards');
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
      collection(seeds.map(id=>action('plant',thumb(id)+'<span>'+title(id)+'</span>',id)))+
      (accountMode&&dream.enabled===undefined&&state.coupleDesktopRoleId===char.id?
        '<label class="dg-offer"><input type="checkbox" data-dream-offer><span>'+
        t('开启自动到访，允许桌面伴侣在打开或刷新网页时来访。若同时开启主动唤醒，还可自行选择时间留便签。模型调用可能产生费用，可在「便签」关闭到访。',
          'Allow your desktop partner to visit on page load or reload. With proactive wake also on, they can leave notes between visits. Model charges may apply. Disable visits in Notes.')+'</span></label>':'');
    const info=plant?'<div class="dg-sample">'+thumb(plant.species)+'<h3>'+plantTitle+' · '+stage(level)+'</h3></div>'+
      record(plant,char)+'<p>'+t('每天任意一人照料即可长大，七天盛开。两人同日照料会留下双色花纹。错过几天也不会枯萎。','One of you can help it grow each day. Seven days to bloom. Tend together for two-tone petals. Missed days are fine.')+'</p>'+
      (ready?action('archive',icon('move')+t('移入花园','Move to the bank'),'','dg-primary'):''):bag;
    const spray='<span class="dg-spray" aria-hidden="true">'+thumb('forgetmenot')+thumb('pinkrose')+'</span>';
    const returnButton='<button type="button" data-dream="album" aria-label="'+t('返回花册','Back to album')+'" hidden>'+icon('back')+'</button>';
    return '<section class="dream-garden" data-dream-day="'+day+'" aria-label="'+t('梦境花园','Dream garden')+'">'+
      '<canvas aria-hidden="true"></canvas>'+
      action('reload-art',t('重新加载花园画面','Reload garden artwork'),'','dg-glass dg-reload')+
      '<header><button type="button" class="dg-glass" aria-label="'+t('情侣空间','Couple space')+'" data-together-tab="overview">'+orb('back')+'</button>'+
      '<h1>'+t('<span class="dg-title-text">梦境花园</span>'+wordmark,'Dream garden')+'</h1>'+panelButton('journal','book',t('花卉图鉴','Journal'))+'</header>'+
      '<button type="button" class="dg-shards'+(shards.choices.length&&shards.balance>=shards.cost?' can-exchange':'')+
        '" data-couple-panel="dream-shards" aria-label="'+shardTitle+' · '+shards.balance+'">'+
        '<span>'+crystal+shards.balance+'</span></button>'+
      '<div class="dg-sound">'+soundButton('music',t('背景音乐','Music'))+soundButton('effects',t('互动音效','Sound effects'))+'</div>'+
      '<button type="button" data-dream="scenery" class="dg-view" aria-pressed="false" aria-label="'+t('只看风景','Hide controls')+'">'+icon('scenery')+'</button>'+
      '<button type="button" data-dream="jelly" class="dg-jelly'+(dream.invite?' waiting':'')+'" aria-label="'+t('触碰水母','Touch jellyfish')+'"></button>'+
      '<button type="button" data-dream="jelly" class="dg-jelly far" aria-label="'+t('触碰小水母','Touch baby jellyfish')+'"></button>'+
      (dream.invite?'<button type="button" class="dg-invite dg-glass" data-couple-panel="dream-notes"><i aria-hidden="true"></i>'+t('一起看水母','Watch together')+'</button>':'')+
      '<div role="status" class="dg-toast"></div>'+
      '<button type="button" class="dg-pot" aria-label="'+plantTitle+'" '+(plant?'data-dream="tend" aria-expanded="false"':'data-couple-panel="dream-plant"')+'></button>'+
      '<div class="dg-tools" role="group" aria-label="'+t('照料工具','Care tools')+'" hidden><small>'+t('轻点工具，或拖到花盆上','Tap a tool or drag it to the pot')+'</small>'+controls+'</div>'+
      ledge(dream,char)+
      '<footer>'+panelButton('notes','letter',t('便签与到访','Notes and visits'),dream.recent?.length?'has-note':'',t('便签','Notes'))+
      (plant?'<button type="button" class="dg-status" data-couple-panel="dream-plant" aria-label="'+plantTitle+' · '+stage(level)+' · '+level+' / 7 · '+t('共同照料 ','Together ')+paired(plant)+'">'+
        '<span>'+plantTitle+' · '+stage(level)+'</span><span aria-hidden="true" class="dg-dots">'+progress+'</span></button>':
        '<span class="dg-status">'+plantTitle+'</span>')+
      '<button type="button" class="dg-glass dg-call" '+(!plant||move?'data-couple-panel="dream-plant"':'data-dream="tend" aria-expanded="false"')+'>'+
        orb(move?'move':!plant?'seed':'water')+hint+'</button></footer>'+
      '</section>'+couplePanel('dream-plant',plant?t('生长记录','Growth'):t('花种','Seeds'),info,spray)+
      couplePanel('dream-journal',t('花卉图鉴','Journal'),journal(garden,char),returnButton+spray)+
      couplePanel('dream-shards',shardTitle,exchange(shards),spray)+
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
    audio.mount(panel);
    if(!panel)return;
    const space=state.couples[state.togetherRoleId];
    const dream=space.garden?.dream||{};
    activeScene=scene.mount(panel,dream,state.settings.interfaceMotion!==false,showBed);
    panel.addEventListener('click',event=>{
      if(event.target.closest('[data-couple-panel]'))void audio.play('paper');
    });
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
          void audio.play('paper');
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
        t('移栽能解锁新花种，点左上角的水晶也能换神秘种子。也许对方会提前找到它。','Transplant a bloom or tap the crystal to exchange shards for a mystery seed. Your partner might also find it.');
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
  function notify(message,art=''){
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
    if(art)line.insertAdjacentHTML('afterbegin',art);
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
    root.querySelector('canvas').addEventListener('pointerdown',event=>{
      tend(false);
      const y=event.offsetY/event.currentTarget.clientHeight;
      if(y>.39&&y<.766)void audio.play('drop');
    });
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
  function commit(id,space,garden,before,verify,gardenVisit){
    const guard=()=>{
      if(!verify()||state.couples[id]!==space||!space.acceptedAt||JSON.stringify(space.garden)!==before)
        throw Error('tool_state_conflict');
    };
    if(gardenVisit)guard.gardenVisit={...gardenVisit,role:id,before};
    return commitAppToolFields({couples:{...state.couples,[id]:{...space,garden}}},guard);
  }
  async function click(button){
    if(!panel||writing||!button.isConnected)return;
    const actionKey=button.dataset.dream;
    let value=button.dataset.value;
    const id=state.togetherRoleId,space=state.couples[id];
    if(!space?.acceptedAt)return;
    if(actionKey==='music'||actionKey==='effects'){
      const enabled=audio.toggle(actionKey);
      button.setAttribute('aria-pressed',String(enabled));
      if(enabled&&actionKey==='effects')void audio.play('drop');
      return;
    }
    if(actionKey==='exchange'){
      const {choices}=plants.shards(space.garden?.dream);
      value=choices[Math.floor(Math.random()*choices.length)];
    }
    if(actionKey==='reload-art'){render();return;}
    if(actionKey==='scenery'){scenery(!panel.classList.contains('is-quiet'));return;}
    if(['previous','next','album','preview','specimen'].includes(actionKey)){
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
      void audio.play('jelly');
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
        void audio.play(value==='sun'?'glow':value);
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
      if(actionKey==='care')void audio.play(value==='sun'?'glow':value);
      else if(actionKey==='watch')void audio.play('jelly');
      else if(['archive','accept','exchange','plant'].includes(actionKey))void audio.play('glow');
      activeScene?.touch(actionKey==='care'?value:actionKey,actionKey==='care'&&!plants.today(garden.dream.active,day).char);
      if(actionKey==='care'){
        const plant=garden.dream.active,row=plants.today(plant,day);
        panel?.querySelectorAll('.dg-dots i')[plant.days.indexOf(row)]?.classList.add('dg-fresh');
        const gained=row.char&&plants.shards(garden.dream).earned>plants.shards(space.garden?.dream).earned;
        notify(row.char?t('双色花纹','Two-tone petals')+(gained?t(' · 梦境碎片 +1',' · Dream shard +1'):''):
          plant.days.length===goal?t('花开了。','In bloom.'):t('已照料 · 第 '+plant.days.length+' 天','Tended · Day '+plant.days.length),gained?crystal:'');
      }else if(actionKey==='archive'){
        const earned=plants.seeds(garden.dream).find(id=>!plants.seeds(space.garden.dream).includes(id));
        const side=garden.dream.beds.length%2?t('移入左岸','On the left bank'):t('移入右岸','On the right bank');
        notify(side+(earned?t(' · 解锁了',' · Unlocked ')+title(earned):t(' · 轻点池岸查看记录',' · Tap the bank for its story')),earned?thumb(earned):'');
      }
      else if(actionKey==='accept')notify(t('收到了','Unlocked ')+title(value),thumb(value));
      else if(actionKey==='exchange')notify(t('神秘种子 · ','Mystery seed · ')+title(value)+t(' 已收入花种袋',' added to your seed bag'),thumb(value));
      else if(actionKey==='watch')notify(t('一起看水母 · 梦境碎片 +1','Watched together · Dream shard +1'),crystal);
      else if(actionKey==='comment')notify(t('评语已保存','Note saved'));
    }catch{notify(t('未确认保存，请重新打开花园核对。','Save not confirmed. Reopen to check.'));}
    finally{writing=false;}
  }

  // Never advance a saved plant as a side effect of loading the page.
  let nextCare=Date.now()+60000,checking=false,visiting=false;
  async function dailyCare(){
    const signal=globalThis.snowAccount?.signal;
    if(!accountMode||!signal||signal.aborted||document.hidden||!navigator.onLine||writing||checking||visiting||Date.now()<nextCare)return;
    const day=localDay();
    checking=true;
    nextCare=Date.now()+60000;
    try{
      for(const [id,space] of Object.entries(state.couples||{})){
        const plant=space?.garden?.dream?.active;
        if(!space?.acceptedAt||!plant||!state.roles.some(r=>r.id===id))continue;
        const today=plants.today(plant,day);
        if(today?.char||!today&&plant.days.length>=plants.goal)continue;
        try{
          const before=JSON.stringify(space.garden);
          const active=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
          const head=await legacyStore.gardenCareHead(id,active);
          const result=await coreModelRequest('/garden-care',{method:'POST',signal:active,
            body:{role:id,head,zone:Intl.DateTimeFormat().resolvedOptions().timeZone}});
          if(!result?.id||result.role!==id||result.started!==plant.started||result.day!==day)continue;
          const garden=structuredClone(space.garden);
          if(!plants.care(garden,garden.dream.active,'char',result.task,day,result.at))continue;
          garden.dream.lastVisit=result.id;
          await commit(id,space,garden,before,()=>!active.aborted&&day===localDay(),{head,id:result.id,signal:active});
          if(state.togetherRoleId===id&&panel){pendingVisit=true;refreshDay(Date.now());}
        }catch(error){
          // Another partner's changed plant or withdrawn grant is local to that space.
          if(!['garden_target_changed','garden_permission_changed','tool_state_conflict'].includes(error.message))break;
        }
      }
    }finally{checking=false;}
  }
  function refreshNotes(id){
    if(state.togetherRoleId!==id||!panel)return;
    pendingVisit=true;
    const dialog=view.querySelector('[data-couple-dialog=dream-notes][open]');
    if(dialog){
      const char=state.roles.find(item=>item.id===id);
      dialog.querySelector('.couple-section').innerHTML=notes(state.couples[id].garden.dream,char);
      dialog.scrollTop=0;
      dialog.addEventListener('close',()=>refreshDay(Date.now()),{once:true,signal:globalThis.snowAccount.signal});
    }else refreshDay(Date.now());
  }
  function onOpen(){
    const session=globalThis.snowAccount;
    const page=session?.takeGardenPage?.();
    const id=state.coupleDesktopRoleId,space=id&&state.couples?.[id];
    if(!page||!space?.acceptedAt||!space.garden?.dream?.enabled||!modelClient().accountTools)return;
    const char=state.roles.find(item=>item.id===id);
    const signal=session.signal;
    function declined(){
      let remaining=12;
      for(let i=state.messages.length-1;i>=0&&remaining;i--){
        const m=state.messages[i];
        if(m.role!==id||(m.author!=='user'&&m.author!=='char'))continue;
        remaining--;
        if(m.author==='user'&&!m.revoked&&m.kind!=='amber'&&typeof m.text==='string'&&
           declinesGarden(m.text.replace(/(?:[别別]|不[要想])(?:[又再]?忘)/gu,' ')))return true;
      }
      return false;
    }
    const allowed=()=>!signal.aborted&&char&&state.roles.includes(char)&&state.coupleDesktopRoleId===id&&
      state.couples[id]===space&&space.acceptedAt&&space.garden?.dream?.enabled&&
      !declined();
    function launch(){
      if(document.hidden||!navigator.onLine)return;
      document.removeEventListener('visibilitychange',launch);
      window.removeEventListener('online',launch);
      if(allowed()){
        visiting=true;
        void requestVisit().finally(()=>{visiting=false;});
      }
    }
    async function requestVisit(){
      const before=JSON.stringify(space.garden);
      let result;
      try{
        const head=legacyStore.gardenHead();
        const active=AbortSignal.any([signal,AbortSignal.timeout(40000)]);
        result=await coreModelRequest('/garden-visit',{method:'POST',
          body:{role:id,page,head,zone:Intl.DateTimeFormat().resolvedOptions().timeZone},
          signal:active});
        if(!result?.id)return;
        const garden=structuredClone(space.garden);
        if(result.role!==id||!plants.visit(garden,result,localDay()))throw Error('tool_state_conflict');
        await commit(id,space,garden,before,()=>!active.aborted&&allowed()&&result.day===localDay(),{head,id:result.id,signal:active});
      }catch(error){
        if(result?.id)void modelClient().billResult?.(result.id,'save_failed',error);
        return;
      }
      void modelClient().billResult?.(result.id,'saved');
      if(state.togetherRoleId!==id)return;
      if(!panel){
        if(result.actions.includes('invite')&&view.querySelector('[data-together-tab=plant]'))render();
        return;
      }
      if(result.note)refreshNotes(id);
      else{pendingVisit=true;refreshDay(Date.now());}
    }
    if(document.hidden||!navigator.onLine){
      if(!allowed())return;
      document.addEventListener('visibilitychange',launch,{signal});
      window.addEventListener('online',launch,{signal});
    }else launch();
  }
  return {screen,click,inviteIcon,mount,enter:audio.activate,refreshDay,refreshNotes,onOpen,dailyCare};
}
