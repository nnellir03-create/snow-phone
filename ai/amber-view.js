/* Snow Phone · Amber Afterhours
 * The host owns navigation, authorization, storage and the game engine.
 * Keep only unsubmitted inputs and the current table selection in this view.
 */
(() => {
  'use strict';

  const titles = {
    hall: '游戏', roles: '一起喝一杯', bar: '吧台', recap: '当晚回顾',
    history: '往期酒局', guide: '指南', close: '结束营业', menu: '酒单',
    detail: '点酒', edit: '自定义酒吧', games: '游戏桌',
    dice: '游戏桌', rps: '游戏桌', wheel: '游戏桌', flight: '游戏桌'
  };
  const englishTitles = {
    hall:'Games', roles:'Have a Drink', recap:'Recap', history:'History', guide:'Guide',
    close:'Closing time', menu:'Drinks', detail:'Order', edit:'Customize bar',
    games:'Game table', dice:'Game table', rps:'Game table', wheel:'Game table', flight:'Game table'
  };
  const stages = ['清醒', '浅尝', '微醺', '醉了', '酣醉', '断片'];
  const stock = {bar: 'AMBER', subtitle: 'AFTERHOURS'};
  const esc = s => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const time = (ms, date = false) => {
    const d = new Date(ms);
    if (!Number.isFinite(d.valueOf())) return '';
    const clock = d.toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit',hour12:false});
    return date ? d.toLocaleDateString('zh-CN') + ' ' + clock : clock;
  };
  const power = n => (Number(n) > 0 ? '+' : '') + Number(n || 0).toFixed(1);
  const blocked = vm => vm.busy || vm.pending;
  const disabled = flag => flag ? ' disabled' : '';
  function art(id, image) {
    const src = Number.isInteger(id) && id >= 0 && id < 14 ? id : 0;
    const uploaded = typeof image === 'string' && image.length <= 131072 &&
      /^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(image);
    return `<img class="a-drink${uploaded ? ' uploaded' : ''}" src="${uploaded ? esc(image) : '/ai/amber/spirit-' + src + '.jpg'}" alt="">`;
  }
  function bottle(drink,cfg){
    const entry=cfg?.['drink'+drink.id];
    return art(drink.art,entry?.name===drink.name ? entry.image : undefined);
  }
  function mast(cfg = stock) {
    return `<span class="mast">${esc(cfg.bar)} <i>✧</i> <em>${esc(cfg.subtitle)}</em></span>`;
  }
  function card(message, vm = {}) {
    const event = message?.amberCard || message;
    if (!event?.id) return '';
    const rid = event.roleId ?? vm.role;
    const invite = event.type === 'invite';
    const pending = invite && (!event.status || event.status === 'pending');
    const role = vm.roles?.find(r => r.id === rid);
    const cfg = event.bar ? {bar: event.bar, subtitle: event.subtitle ?? stock.subtitle}
      : rid === vm.role ? vm.data?.config : stock;
    const attrs = `data-role="${esc(rid)}" data-id="${esc(event.id)}"`;
    const text = `<span class="words"><strong>${esc(invite ? (role?.name || '对方') + '邀你喝一杯' : event.title || '吧台记录')}</strong><small>${esc(event.text)}</small></span>`;
    const thumb = event.drink ? `<span class="cup">${bottle(event.drink,vm.data?.config)}</span>` : '';
    const open = `<button class="ticket" type="button" data-amber="open" ${attrs}>${mast(cfg)}
      <span class="info">${thumb}${text}<i aria-hidden="true">›</i></span></button>`;
    let html = open;
    if (event.type === 'end' && Number.isFinite(event.startedAt)) {
      const period = time(event.startedAt,true)+' – '+time(event.at);
      html = `<button class="ticket recap" type="button" data-amber="open" ${attrs}>
        ${mast(cfg)}
        <span class="recap-date">${esc(period)}</span>
        <span class="recap-foot"><span>饮品 ${Number(event.drinks || 0)} 杯 · 互动 ${Number(event.interactions || 0)} 次</span>
        <strong>查看当晚回顾 <i aria-hidden="true">›</i></strong></span>
      </button>`;
    } else if (invite) {
      const reject = event.status === 'declined' || ['expired','withdrawn'].includes(event.status);
      const controls = pending
        ? `<button type="button" data-amber="decline" ${attrs}${disabled(blocked(vm))}>先不了</button>
           <button type="button" data-amber="accept" ${attrs}${disabled(blocked(vm))}>接受邀请</button>`
        : reject ? `<span>${event.status === 'declined' ? '已婉拒' : '邀请已过期'}</span>`
        : `<button type="button" data-amber="open" ${attrs}>${event.status === 'ended' ? '查看当晚回顾' : '已接受 · 查看酒局'} ›</button>`;
      html = `<div class="invitation"><div class="ticket">${mast(cfg)}${text}</div><div class="responses">${controls}</div></div>`;
    }
    return `<div data-keep-language class="amber-message${message.author === 'user' ? ' from-me' : ''}">${html}</div>`;
  }

  // Clear drafts whenever the host changes account or role.
  let local;
  function reset() { local = undefined; }
  function forRole(vm) {
    if (!local || local.roleId !== vm.role) {
      local = {
        roleId:vm.role, edit:{tab:0,scope:'default',idx:0,tone:2,prompt:'truth',gallery:false},
        drafts:{role:{},default:{}}, focus:0, menuTab:0
      };
    }
    const session = vm.data?.active?.id;
    if (local.session !== session) {
      Object.assign(local, {session, draft:'', game:{bet:0,custom:''}});
    }
    return local;
  }

  const titleLine = title => `<div class="a-line">${esc(title)}</div>`;
  const end = () => '<div class="a-end">just us　 ✧　after hours</div>';
  const small = text => `<div class="a-muted">${esc(text)}</div>`;
  const note = text => `<div class="a-note">${esc(text)}</div>`;
  const room = () => '<div class="a-room" role="img" aria-label="暖灯与双人木吧台"></div>';
  const btn = (target,text,css='') => `<button class="a-btn ${css}" type="button" data-amber="page" data-page="${target}">${esc(text)}</button>`;
  const links = items => `<div class="a-links">${items.map(([k,t]) => `<button type="button" data-amber="page" data-page="${k}">${t}</button>`).join('')}</div>`;
  const row = (a,b) => `<div class="a-row a-flex a-full">${a}${b}</div>`;

  // Decorative rules are separate from the content so long menus and chats
  // only lengthen the straight edges, keeping the ornament proportions intact.
  function frame(content, arched) {
    const crown = arched && content.includes('class="a-brand"');
    const corners = `<path d="M.7 13 12.8 .9h294.4L319.3 13"/>
      <path class="duet-fine" d="M3.1 13 13 3.2h294l9.9 9.8"/>`;
    const fan = `<path d="M31 64h16V48l-4 2v6h-8v4h-2zM35 56l12 8M43 56l4-2M35 60v4"/>`;
    const cap = crown ? `<svg class="duet-crown" viewBox="0 0 320 82" preserveAspectRatio="none">
      <path d="M.7 82 12.7 70H52C53 40 100 19 160 19s107 21 108 51h39.3l12 12"/>
      <path class="duet-fine" d="M3.1 82 12.8 72.3h41.6C55 43 100 21.3 160 21.3S265 43 265.6 72.3h41.6l9.7 9.7"/>
      <g class="duet-fan">${fan}<g transform="translate(320 0) scale(-1 1)">${fan}</g></g>
    </svg>
    <svg class="duet-star" viewBox="0 0 50 42">
      <path class="duet-inlay" d="M25 1 29 13 37 9 33 17 48 21 33 25 37 33 29 29 25 41 21 29 13 33 17 25 2 21 17 17 13 9 21 13Z"/>
      <path class="duet-fine" d="M25 1V41M2 21H48M13 9 37 33M37 9 13 33M17 17 25 21 21 13M33 17 25 21 29 13M17 25 25 21 21 29M33 25 25 21 29 29"/>
    </svg>` : `<svg class="duet-cap" viewBox="0 0 320 13" preserveAspectRatio="none">${corners}</svg>`;
    return `<div class="a-frame"><div class="a-screen${crown ? ' arched' : ''}">
      <div class="duet-border" aria-hidden="true">${cap}
        <svg class="duet-foot" viewBox="0 0 320 13" preserveAspectRatio="none">
          <g transform="translate(0 13) scale(1 -1)">${corners}</g>
        </svg>
      </div>${content}</div></div>`;
  }

  function context(vm) {
    const s = forRole(vm);
    const {roles = [], page} = vm;
    const data = vm.data || {};
    const cfg = data.config || stock;
    const roleName = roles.find(r => r.id === vm.role)?.name || '对方';
    const role = esc(roleName);
    const player = esc(vm.userName || '我');
    const drinks = Array.from({length:21},(_,i) => cfg['drink'+i]).filter(Boolean);
    const game = data.game || {};
    const active = !!data.active;
    const flight = game.flight;
    const counting = flight && !flight.expired && !flight.done && !flight.abandoned && flight.expires > Date.now();
    const go = target => target ? vm.navigate(target) : vm.refresh();
    const act = (what,text,css='') => `<button class="a-btn ${css}" type="button" data-amber="${what}"${disabled(vm.busy || (vm.pending && what !== 'order'))}>${esc(text)}</button>`;
    const screens = Object.create(null);
    const ui = Object.create(null);
    const waiting = () => vm.pending ? `<small class="a-chatline" role="status">${role} 正在回应…</small>` : '';
    const invite = data.invite || data.invitations?.find(e => e.status === 'pending');
    const score = () => `<div class="a-status"><span>✦ ${stages[game.stage] || stages[0]}　${Number(game.level || 0).toFixed(1)}</span>
      <progress aria-label="醉意" max="10" value="${Number(game.level || 0)}"></progress>
      <button type="button" data-amber="page" data-page="flight">${counting ? '盲品 · 余 '+Number(flight.left)+' 杯' : '六杯盲品'} ›</button></div>`;
    function label(){
     return `<div class="a-brand"><svg viewBox="0 0 42 42" aria-hidden="true"><path d="M21 1L25 16L34 8L27 18L41 21L27 24L34 34L25 27L21 41L17 27L8 34L15 24L1 21L15 18L8 8L17 16Z M21 1V41 M1 21H41 M8 8L34 34 M8 34L34 8"/></svg><b>${esc(cfg.bar)}</b><small>${esc(cfg.subtitle)}</small></div>`
    }

    const arrow = (name,caption) => `<span class="a-banner"><span><strong>${name}</strong><small>${caption}</small></span><i>›</i></span>`;
    screens.hall = () => `<div class="a-hall"><div class="lib">
      <button type="button" class="game-banner amber" data-amber="page" data-page="roles">${mast(cfg)}${arrow(vm.english?'Have a Drink':'一起喝一杯',vm.english?'Sit at the bar with someone special':'和喜欢的人坐在吧台前')}</button>
      ${vm.star ? `<button type="button" class="game-banner starlight" data-amber="page" data-page="star">${arrow('摘星径','把今晚的星星连起来')}</button>` : ''}
    </div></div>`;
    const avatar = (person,i) => {
      const src = person.avatar;
      if (typeof src === 'string' && /^(?:data:image\/(?:png|jpeg|webp|gif);base64,|blob:|\/(?![\\/]))/.test(src)) {
        return `<img class="a-avatar" loading="lazy" src="${esc(src)}" alt="">`;
      }
      return `<span class="a-avatar ${['','green','rose'][i%3]}">${esc(Array.from(person.name || '✧')[0])}</span>`;
    };
    screens.roles = () => {
      const list = roles.map((person,i) => {
        const selected = vm.role === person.id;
        const live = selected ? active : !!person.active;
        const sub = live ? '酒局进行中' : selected && invite ? '有一张邀请卡' :
          selected && Object.keys(data.overrides || {}).length ? '专属吧台' : selected ? '默认吧台' : '查看设置与往期酒局';
        return `<div class="a-paper a-candidate">
          <button type="button" class="a-identity" aria-pressed="${selected}" data-amber="select" data-role="${esc(person.id)}">
            ${avatar(person,i)}<span><b>${esc(person.name)}</b>${small(sub)}</span>
          </button>
          <button type="button" class="a-btn ${live ? 'alt' : ''}" data-amber="choose" data-role="${esc(person.id)}"${disabled(blocked(vm))}>${live ? '继续' : '邀请'}</button>
        </div>`;
      }).join('');
      return label()+room()+titleLine('今晚和谁喝一杯')+
        (list ? list + (invite ? card(invite,vm) : '') +
         links([['private','查看私聊'],['history','往期酒局'],['edit','自定义']]) : note('先在小手机添加一位角色，再来一起喝一杯。'))+end();
    };
    ui.back = () => page === 'hall' ? go('exit') : vm.back();
    ui.page = b => {
      const target = b.dataset.page;
      if (target === 'private') return vm.privateChat(vm.role);
      if (target === 'edit' && page === 'menu') Object.assign(s.edit,{tab:1,gallery:false});
      if (target === 'edit' && page === 'guide') Object.assign(s.edit,{tab:0,gallery:false});
      if (Object.hasOwn(titles,target) || target === 'star') go(target);
    };
    ui.select = b => vm.navigate('roles',b.dataset.role);
    ui.choose = b => {
      const id = b.dataset.role;
      if (id === vm.role && active) return vm.navigate('bar',id);
      if (id === vm.role && invite?.id) return vm.act({type:'accept',role:id,inviteId:invite.id});
      return vm.act({type:'start',role:id});
    };
    ui.accept = ui.decline = b => vm.act({type:b.dataset.amber,role:b.dataset.role,inviteId:b.dataset.id});

    // The journal owns all new messages. Only older recaps may have separate chat rows.
    function log(events = []) {
      const entries = (vm.messages || []).map(m => ({at:m.createdAt,who:m.author,text:m.text}));
      for (const e of events) {
        if (e.type === 'say' || e.type === 'reply') entries.push({at:e.at,who:e.author,text:e.text});
        else entries.push({at:e.at,who:'event',text:e.status === 'cancelled' ? '点单已取消，未计入醉意。' : e.text,event:e});
      }
      return entries.sort((a,b) => new Date(a.at)-new Date(b.at));
    }
    const line = m => m.event
      ? `<div class="event">${m.event.drink ? `<span class="cup">${bottle(m.event.drink,cfg)}</span>` : '<span>✧</span>'}
        <span><small>${time(m.at)}　✦　${esc(m.event.title || '吧台记录')}</small>${esc(m.text)}</span></div>`
      : `<div class="talk ${m.who === 'user' ? 'player' : ''}"><small>${m.who === 'user' ? player : role}</small><span>${esc(m.text)}</span></div>`;
    screens.bar = () => {
      const rows = log(data.events);
      return label()+room()+titleLine('今晚的记录')+
        `<div class="flow" data-amber-thread role="log" aria-label="本次酒局的聊天" tabindex="0">${rows.map(line).join('')}${waiting()}</div>
         <form data-amber-chat><input data-amber-text maxlength="16000" aria-label="酒局聊天" autocomplete="off" placeholder="和${role}说点什么…" value="${esc(s.draft)}">
          <button type="submit"${disabled(blocked(vm))}>发送</button></form>`+
        score()+row(btn('games','玩游戏','alt big'),btn('menu','✦ 打开酒单','big'))+
        links([['close','结束营业'],['edit','编辑'],['guide','指南']])+end();
    };

    screens.close = () => '<div class="a-title">结束营业</div><div class="a-sub">Last call</div>'+
      titleLine('今晚的吧台')+room()+score()+note('打烊后，微信会收到一张当晚回顾卡。聊天和游戏记录留在吧台，'+roleName+'的醉意仍会随时间消退。')+
      (counting ? `<div class="a-ask">盲品还剩 ${Number(flight.left)} 杯，${time(flight.expires,true)} 前可从新酒局继续。</div>` : '')+
      waiting()+row(btn('bar','再坐一会','alt'),act('closeBar','确认打烊'))+end();
    ui.closeBar = () => vm.act({type:'end'});
    screens.history = () => label()+titleLine('与'+roleName+'的往期酒局')+
      ((data.history || []).map(a => `<button class="a-paper a-history" type="button" data-amber="archive" data-id="${esc(a.id)}">
        <small>已结束　✦　醉意 ${Number(a.levelEnd || 0).toFixed(1)}</small><span>${time(a.startedAt,true)} – ${time(a.endedAt)}</span>
        ${esc(a.events?.[0]?.text)}　›</button>`).join('') || note('还没有结束的酒局。'))+
      links([['roles','选择其他角色'],['hall','回游戏大厅']])+end();
    ui.archive = b => vm.navigate('recap',vm.role,b.dataset.id);
    screens.recap = () => {
      const a = vm.recap;
      if (!a) return note('没有找到这次酒局的回顾。')+btn('history','返回往期酒局');
      const rows = log(a.events);
      return label()+room()+titleLine('与'+roleName+'的酒局')+small(time(a.startedAt,true)+' – '+time(a.endedAt))+
        `<div class="a-journal">${rows.map(m => `<div class="a-entry">
          <small>${time(m.at)}　${m.event ? '✧ '+esc(m.event.title || '吧台') : m.who === 'user' ? player : role}</small>
          <b>${esc(m.text)}</b></div>`).join('')}</div><div class="a-ask">已结束　✧　醉意 ${Number(a.levelStart || 0).toFixed(1)} → ${Number(a.levelEnd || 0).toFixed(1)}</div>`+
        (vm.missingRecap ? act('resend','补发回顾卡到微信','alt') : '')+
        links([['private','查看私聊'],['history','往期酒局']])+end();
    };
    screens.guide = () => label()+titleLine('吧台小册')+
      `<ol class="a-guide"><li><b>入座</b>　从大厅邀请角色，或在私聊里接受邀请。点击角色名字可查看专属设置和往期酒局。</li>
        <li><b>点酒</b>　角色可以拒绝，喝下后才会改变醉意。</li>
        <li><b>游戏</b>　掷骰和猜拳前，先选真心话、大冒险、喝一杯或自定义约定。也可以转动轮盘，或和对方轮流揭开六杯盲品。所有饮酒都在游戏中进行。</li>
        <li><b>聊天</b>　吧台只记录本次酒局里的对话和互动。微信私聊另存。</li>
        <li><b>打烊</b>　微信只收到一张回顾卡，点开就能回看这一晚。醉意随现实时间自然消退。未完成的盲品从第一杯开局起保留 70 分钟。</li></ol>`+
      titleLine('吧台规矩')+note(cfg.rules)+
      row(btn('roles','选择角色','alt'),roles.length ? btn('edit','编辑规矩') : '')+
      small('美术改编自 mamo《和小机喝一杯》截图，采用 CC BY-NC-SA 4.0 许可。')+
      small('https://github.com/mamo0521/drink-with-your-ai')+end();
    screens.menu = () => {
      const groups = [...new Set(drinks.map(d => d.cat))];
      const n = Math.min(s.menuTab,groups.length-1);
      const tabs = groups.map((group,i) => `<button type="button" data-amber="menuTab" data-index="${i}" aria-pressed="${i===n}">${esc(group)}</button>`).join('');
      const cells = drinks.filter(d => d.cat === groups[n]).map(d => `<button type="button" data-amber="detail" data-id="${Number(d.id)}">
        <span class="a-thumb">${art(d.art,d.image)}</span><span class="a-caption"><b>${esc(d.name)}</b><em>${esc(d.en)}</em><small>✦ ${power(d.power)}</small></span></button>`).join('');
      return label()+`<div class="a-tile"><button type="button" data-amber="page" data-page="flight">✧ 六杯盲品</button>
        <button type="button" data-amber="page" data-page="games">游戏桌　›</button></div><div class="a-switch">${tabs}</div>
        <div class="a-subhead">${n===0 ? 'House classics' : 'House creations'}</div><div class="a-menu">${cells}</div>`+
        links([['bar','回到吧台'],['edit','编辑酒单']])+end();
    };
    ui.menuTab = b => { s.menuTab = Number(b.dataset.index); go(); };
    ui.detail = b => { s.focus = Number(b.dataset.id); go('detail'); };
    screens.detail = () => {
      const d = cfg['drink'+s.focus];
      if (!d) return note('请先选择饮品。')+btn('menu','打开酒单');
      return `<div class="a-sub">${esc(d.cat)}</div><div class="a-hero-drink">${art(d.art,d.image)}</div>
        <div class="a-title">${esc(d.name)}</div><div class="a-sub a-break">${esc(d.en)}</div>
        <div class="a-hero-caption"><strong>✦　醉意 ${power(d.power)}</strong><p>${esc(d.desc)}</p></div>`+
        titleLine('为'+roleName+'点酒')+note(game.pending ? '还有一杯正在等待回应。' : '是否喝下，由'+roleName+'决定。')+
        row(btn('menu','再看看','alt'), game.pending ? btn('bar','回到吧台') : act('order','✦ 点这一杯'))+end();
    };
    ui.order = async () => {
      if (await vm.act({type:'serve',id:s.focus}) && local === s && vm.page === page) go('bar');
    };

    mountGames({vm,s,ui,screens,go,game,role,player,waiting,counting});
    const editor = mountEditor({vm,s,ui,screens,go,role,drinks});

    function render() {
      const right = {
        hall:null, roles:['guide','指南'], bar:['private','私聊'], menu:['edit','编辑'],
        edit:active ? ['bar','吧台'] : ['roles','选人'], recap:['history','全部'],
        history:['hall','大厅'], guide:['hall','大厅']
      };
      const next = Object.hasOwn(right,page) ? right[page] : ['bar','吧台'];
      const english = vm.english;
      const heading = page === 'bar' ? (english ? 'At the bar with '+role : '与'+role+'的吧台')
        : english ? englishTitles[page] || englishTitles.roles : titles[page] || titles.roles;
      const action = english && next ? {guide:'Guide',private:'Chat',edit:'Edit',bar:'Bar',roles:'Choose',history:'All',hall:'Games'}[next[0]] : next?.[1];
      const back = english ? 'Back' : '返回';
      const header = `<header><button type="button" data-amber="back" aria-label="${back}">${page==='hall'?'<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"><path d="m15 5-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>':'‹ '+back}</button><span class="a-page-name">${heading}</span>
        ${next ? `<button type="button" data-amber="page" data-page="${next[0]}">${action}</button>` : ''}</header>`;
      const arched = ['bar','menu','roles','guide','recap'].includes(page);
      const needSession = ['bar','menu','detail','close','games','dice','rps','wheel','flight'].includes(page);
      let content = '';
      if (needSession && !active) content = note('暂时没有进行中的酒局。')+btn('roles','选择角色');
      else if (!vm.data && page !== 'hall' && roles.length) content = note('正在准备吧台…');
      else content = (screens[page] || screens.hall)();
      const body = page === 'hall' ? content : frame(content, arched);
      return `<section id="amber-game" data-keep-language data-screen="${esc(page)}" aria-busy="${!!vm.busy}">${header}${body}</section>`;
    }
    return {render,ui,editor};
  }

  // Local vector illustrations. Hidden cup contents stay on the server.
  const svg=(body,box='0 0 100 94')=>'<svg aria-hidden="true" focusable="false" viewBox="'+box+'" xmlns="http://www.w3.org/2000/svg">'+body+'</svg>';
  const spots={1:[[0,0]],2:[[-15,-15],[15,15]],3:[[-15,-15],[0,0],[15,15]],4:[[-15,-15],[15,-15],[-15,15],[15,15]],5:[[-15,-15],[15,-15],[0,0],[-15,15],[15,15]],6:[[-15,-15],[15,-15],[-15,0],[15,0],[-15,15],[15,15]]};
  function die(face,red){
   return '<g transform="translate(50 44) rotate('+(red?15:-13)+')"><rect x="-29" y="-24" width="58" height="58" rx="12" fill="'+(red?'#5c251b':'#cb9c61')+'" stroke="#946039"/><rect x="-29" y="-30" width="58" height="58" rx="12" fill="'+(red?'#9b4030':'#f9e7c8')+'" stroke="'+(red?'#6a271d':'#ba9157')+'"/><rect x="-27" y="-28" width="54" height="52" rx="11" fill="none" stroke="'+(red?'#d49065':'#fffbec')+'" stroke-width="1.2"/><path d="M-26 2V-17Q-26 -27 -15 -27H15L23 -24Q-14 -11 -26 2" fill="#fff7cc" opacity=".14"/>'+spots[face].map(([x,y])=>'<circle cx="'+x+'" cy="'+(y-1)+'" r="4.8" fill="'+(red?'#ffedc2':'#823128')+'" stroke="'+(red?'#edc77d':'#643121')+'"/>').join('')+'</g>';
  }
  const shade='<ellipse cx="50" cy="82" rx="36" ry="5" fill="#8b4f23" opacity=".14"/>';
  const diceIcon=svg(shade+'<g transform="translate(26 12) scale(.76)">'+die(3,true)+'</g><g transform="translate(0 2) scale(.74)">'+die(6,false)+'</g>');
  function hand(i){
   const line=['M31 69Q20 56 20 39Q19 31 26 29Q24 22 30 20Q35 18 38 23Q36 11 44 11Q49 11 50 19Q50 11 57 13Q62 14 63 23Q64 15 70 18Q78 21 77 41Q77 58 67 69Z',
   'M31 68Q20 52 21 38Q20 32 27 30Q24 24 31 22Q37 20 40 30L35 12Q34 5 40 4Q46 3 48 11L55 32L65 8Q68 2 73 4Q79 6 76 14L65 39Q78 44 76 51Q74 61 66 68Z',
   'M32 68Q26 62 18 45L10 30Q7 24 12 22Q17 20 22 27L30 37L24 13Q23 7 28 6Q34 4 36 12L42 31L40 9Q40 2 46 2Q52 2 52 9L54 30L56 11Q57 5 62 6Q68 6 67 13L66 34L73 20Q76 15 80 17Q85 19 83 26L78 48Q76 60 67 68Z'];
   const creases=['M26 29L30 39Q35 45 41 40M38 23L41 36Q44 40 50 36M50 19L52 34Q57 38 63 33L63 23M73 37Q63 33 54 39L42 43Q36 47 41 53Q45 56 56 51L63 50M61 50Q52 54 51 62','M27 30L32 41Q36 45 42 41M40 30L43 38Q47 43 54 37M65 39L54 40Q47 42 48 48Q49 54 63 50Q53 54 52 61','M30 37Q45 42 46 57M41 45Q51 35 62 41M56 52Q65 46 69 47'];
   return svg(shade+'<g stroke="#8b5636" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path fill="#efc793" d="'+line[i]+'"/><path fill="none" stroke="#a36b43" d="'+creases[i]+'"/><path fill="#fff4d7" d="M30 66H69L67 77H33Z"/><path fill="#843627" d="M29 73H70L72 85H28Z"/><circle cx="62" cy="79" r="2.3" fill="#f7db94" stroke="none"/></g>');
  }
  // The settled number always faces the viewer. Rotation changes only the six visible faces.
  function cube(face) {
    const values=[1,2,3,4,5,6];
    const sides=values.map(n=>'<i>'+svg(spots[n].map(([x,y])=>
      '<circle cx="'+x+'" cy="'+y+'" r="4.5"/>').join(''),'-29 -29 58 58')+'</i>').join('');
    return `<div class="gm-die"><div class="gm-cube" data-value="${Number(face)}">${sides}</div></div>`;
  }
  function cup(reveal=false){
   return svg('<ellipse cx="50" cy="85" rx="30" ry="4" fill="#9d5724" opacity=".14"/><path d="M19 20Q26 59 46 61L47 76L30 82Q50 87 70 82L53 76L54 61Q74 59 81 20Z" fill="'+(reveal?'#f4e6c6':'#71332a')+'" stroke="#ae7945" stroke-width="1.6"/><path d="M21 24Q51 32 79 24Q69 60 50 59Q31 60 21 24Z" fill="'+(reveal?'#d8964f':'#924836')+'"/><ellipse cx="50" cy="20" rx="31" ry="8" fill="'+(reveal?'#e4ae5b':'#65271e')+'" stroke="#d7a95d" stroke-width="2"/><path d="M25 24Q32 50 44 55L39 48L32 26Z" fill="#fff8ce" opacity=".29"/><path d="M50 31L52 39L60 42L52 44L50 52L48 44L40 42L48 39Z" fill="#f6d698"/><path d="M29 79Q50 83 71 79M34 10Q54 4 76 13" fill="none" stroke="#d6ad74" stroke-width="1.4"/>');
  }
  function wheel(segment,mini){
   const labels=['真心话','再转一次','唱一句','点首歌','大冒险','讲笑话','换你问','说晚安'];
   let art='<circle cx="140" cy="140" r="134" fill="#752d20" stroke="#bf8c4b" stroke-width="2"/><circle cx="140" cy="140" r="130" fill="none" stroke="#f1d194" stroke-width="1.4"/>';
   labels.forEach((word,i)=>{
    const dark=i%2===0;
    art+='<g transform="rotate('+((i-(segment??-1))*45)+' 140 140)"><path d="M140 140L93.31 27.29A122 122 0 0 1 186.69 27.29Z" fill="'+(dark?'#913b2d':'#fbedd0')+'" stroke="#d3a165"/><circle cx="140" cy="14" r="2.6" fill="#f6d297"/><path fill="'+(dark?'#e6bc77':'#b68040')+'" d="M140 31l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>';
    if(!mini)art+='<text x="140" y="63" text-anchor="middle" font-family="serif" font-size="13" font-weight="600" fill="'+(dark?'#ffefbe':'#762e21')+'">'+word+'</text>';
    art+='</g>';
   });
   art+='<circle cx="140" cy="140" r="49" fill="none" stroke="#d7a65e"/><circle cx="140" cy="140" r="41" fill="#7f3022" stroke="#dfb472" stroke-width="5"/><path d="M140 107L145 135L173 140L145 145L140 173L135 145L107 140L135 135Z" fill="#ffe5a0"/><circle cx="140" cy="140" r="7" stroke="#7d3322" fill="#f8cb73"/>';
   return svg(art,'0 0 280 280');
  }

  function mountGames({vm,s,ui,screens,go,game,role,player,waiting,counting}) {
    const g = s.game;
    const locked = vm.busy || !!game.pending;
    const small = t => `<span class="gm-small">${t}</span>`;
    const rule = t => `<div class="gm-rule">✦　${t}　✦</div>`;
    const room = (name,en,content) => `<div class="gm-room">
      <div><div class="a-title">${name}</div><div class="a-sub">${en}</div></div>
      ${content}${game.pending ? small('正在等这杯酒的回应…') : waiting()}</div>`;
    const row = (a,b) => `<div class="gm-action">${a}${b}</div>`;
    const button = (key,name,val='',alt=false) => `<button type="button" class="a-btn${alt ? ' alt' : ''}" data-amber="${key}" data-gm="${val}"${disabled(locked)}>${name}</button>`;
    const pick = (key,val,name,chosen) => `<button type="button" class="gm-pick" data-amber="${key}" data-gm="${val}" aria-pressed="${chosen}"${disabled(vm.busy)}>${name}</button>`;
    const leave = () => btn('bar','回到吧台','alt');
    const result = type => g.result?.type === type ? g.result : null;
    const play = async action => {
      if (locked) return;
      const session = s.session;
      const card = await vm.act(action);
      if (local !== s || s.session !== session || card?.sessionId !== session || card.type !== action.type) return;
      g.result = card;
      g.confirm = false;
      go();
    };
    screens.games = () => {
      const entries = [
        ['dice','掷骰子','Dice',diceIcon],['rps','猜拳','Hand game',hand(1)],
        ['wheel','幸运轮盘','Lucky wheel',wheel(null,true)],['flight','六杯盲品','Blind flight',cup()]
      ];
      return room('今晚玩什么','Games at the bar',
        `<div class="gm-grid">${entries.map(([key,name,en,image]) =>
          `<button type="button" data-amber="gmChoose" data-gm="${key}" class="gm-entry">
            ${image}<span>${name}<small>${en}</small></span></button>`).join('')}</div>`+
        small('和 '+role+' 一起玩'));
    };
    ui.gmChoose = b => { g.result = null; g.confirm = false; go(b.dataset.gm); };
    const moves = ['rock','scissors','paper'];
    const gestures = ['石头','剪刀','布'];
    const bets = ['truth','dare','drink','custom'];
    function duel(key) {
      const dice = key === 'dice';
      const wrap = body => room(dice ? '掷骰子' : '猜拳',dice ? 'Dice' : 'Rock, paper, scissors',body);
      const round = vm.round?.card.type === key ? vm.round : null;
      const event = round ? (round.phase === 'shown' ? round.card : null) : result(key);
      const moving = !!round && !event;
      const phase = round?.phase || (event ? 'result' : 'ready');
      const seat = (side,name) => {
        const other = side === 'role';
        const choice = event?.[side];
        const won = event?.winner === side;
        const caption = event ? (dice ? Number(choice)+' 点' : gestures[moves.indexOf(choice)])
          : moving ? (dice ? '摇骰中' : '准备出拳') : (other ? '等你准备' : '选择赌注');
        const graphic = dice ? cube(choice || round?.card[side] || (other ? 3 : 5)) :
          '<div class="gm-fist"><div>'+hand(event ? moves.indexOf(choice) : 0)+'</div></div>';
        return `<div class="gm-seat ${other ? 'gm-left' : 'gm-right'}${won ? ' won' : ''}">
          <strong class="gm-seat-name">${name}</strong>
          <div class="gm-object" aria-hidden="true">${graphic}</div>
          <span class="gm-caption">${won ? '✦ ' : ''}${caption}</span>
        </div>`;
      };
      const faceoff = `<div class="gm-faceoff${event && !round ? ' gm-duo' : ''}" data-phase="${phase}" aria-live="polite">
        ${seat('role',role)}<div class="gm-vs"><i>✦</i><em>vs</em><i>✦</i></div>${seat('player',player)}
      </div>`;
      if (event) {
        const winner = event.winner === 'tie' ? '平局' : (event.winner === 'player' ? player : role)+' 赢了';
        return wrap(faceoff+rule(winner)+'<div class="gm-stage gm-payout">'+esc(event.text)+'</div>'+
          row(leave(),button('gmAgain','再玩一局')));
      }
      const choose = dice ? button('gmPlay','一起掷骰子','dice') :
        `<div class="gm-grid gm-three">${gestures.map((label,i) => button('gmPlay',label,moves[i])).join('')}</div>`;
      return wrap(faceoff+rule(moving ? (dice ? '一起摇骰' : '同时出拳') : '选一个赌注')+
        `<div class="gm-grid">${['真心话','大冒险','喝一杯','自定义'].map((name,i) => pick('gmBet',i,name,g.bet === i)).join('')}</div>`+
        (g.bet === 3 ? `<input class="gm-field" data-gm-custom aria-label="自定义赌注" maxlength="240" placeholder="输入你们的约定" value="${esc(g.custom)}"${disabled(locked)}>` : '')+
        choose+small(dice ? '点数大的一方赢，输家兑现约定' : '选好手势后，双方同时亮拳'));
    }
    screens.dice = () => duel('dice');
    screens.rps = () => duel('rps');
    ui.gmBet = b => { g.bet = Number(b.dataset.gm); go(); };
    ui.gmPlay = b => {
      const move = b.dataset.gm;
      const action = {type:move === 'dice' ? 'dice' : 'rps',bet:bets[g.bet]};
      if (action.type === 'rps') action.move = move;
      if (action.bet === 'custom') {
        if (!g.custom.trim()) return vm.toast('先写下这次的约定');
        action.custom = g.custom;
      }
      return play(action);
    };
    ui.gmAgain = () => { g.result = null; go(); };
    screens.wheel = () => {
      const event = result('wheel');
      return room('幸运轮盘','Lucky wheel',
        `<div class="gm-wheel${event ? ' gm-spun' : ''}">${wheel(event?.segment,false)}</div>
         <div class="gm-result">${event ? `<b>✦　${esc(event.title)}　✦</b>${small(esc(event.task))}` : small('转动轮盘，为 '+role+' 抽取一个任务')}</div>`+
        (event ? row(leave(),button('gmSpin','再转一次')) : button('gmSpin','转动轮盘')));
    };
    ui.gmSpin = () => play({type:'wheel'});
    screens.flight = () => {
      const f = game.flight;
      const wrap = body => room('六杯盲品','Blind flight',body);
      const round = vm.round?.card.type === 'reveal' ? vm.round : null;
      const stage = round?.phase;
      const [mine,theirs] = round?.card.picks || [];
      const picks = [...(f?.picks || [])];
      if (mine) picks.push(mine);
      if (stage === 'partner') picks.push(theirs);
      const history = picks.map(p => `<div class="gm-history"><b>${p.by === 'player' ? player : role} · ${Number(p.index)+1} 号杯　${esc(p.name)}</b>${p.task ? small(esc(p.task)) : ''}</div>`).join('');
      if (!counting && !round) {
        const done = !f ? '从开局起保留 70 分钟' : f.abandoned ? '已放弃本轮' : picks.length === 6 ? '六杯已揭完' : '本轮已满 70 分钟';
        return wrap(rule(done)+`<div class="gm-stage">${cup(!!f)}${history}
          ${small(!f ? '三杯白水，两杯普通酒，一杯烈酒。每人三杯，你先揭，'+role+' 再选。你抽到酒就接一个任务。' : picks.length === 6 ? '每人三杯，本轮结束。' : '未揭开的杯子不计入醉意。')}</div>`+
          row(leave(),button('gmNew',f ? '再开一轮' : '开始盲品')));
      }
      const prompt = stage === 'player' ? player+' 揭开了 '+(mine.index+1)+' 号杯' :
        stage === 'choosing' ? '轮到 '+role+' 选杯' :
        stage === 'partner' ? role+' 揭开了 '+(theirs.index+1)+' 号杯' :
        '还剩 '+Number(f.left)+' 杯 · 轮到你了';
      const cells = Array.from({length:6},(_,i) => {
        const past = picks.find(item => item.index === i);
        const choosing = stage === 'choosing' && i === theirs.index;
        const fresh = stage === 'player' && i === mine.index || stage === 'partner' && i === theirs.index;
        const seat = past ? (past.by === 'player' ? player : role) : '';
        const caption = past ? esc(past.name) : choosing ? '选中了' : stage ? '暗杯' : '揭杯';
        return `<button type="button" data-amber="gmOpen" data-gm="${i}" class="gm-cup${choosing ? ' is-choosing' : fresh ? ' is-opening' : ''}"${disabled(locked || past)}
          ${past ? 'data-revealed="'+past.by+'"' : ''} aria-label="${i+1} 号杯，${seat} ${caption}"><small>0${i+1}${past ? ' · '+seat : ''}</small>${cup(!!past)}<span>${caption}</span></button>`;
      }).join('');
      const controls = g.confirm
        ? note('放弃后，剩下的暗杯会被收走。')+row(button('gmConfirm','再想想','',true),button('gmDrop','确认放弃'))
        : row(button('gmConfirm','放弃本轮','',true),btn('bar','回到吧台'));
      return wrap(`<div data-phase="${stage || 'ready'}" aria-live="polite">${rule(prompt)}</div>
        <div class="gm-grid gm-three">${cells}</div><div class="gm-stage">${history || small('选一只暗杯，'+role+' 会接着揭一杯。')}</div>`+
        small(time(f.expires,true)+' 前可回到吧台继续')+controls);
    };
    ui.gmOpen = b => counting ? play({type:'reveal',index:Number(b.dataset.gm)}) : go();
    ui.gmNew = () => play({type:'flight'});
    ui.gmConfirm = () => { g.confirm = !g.confirm; go(); };
    ui.gmDrop = () => play({type:'abandon'});
  }

  // Re-encode on device. Send only the resized JPEG when the user saves the draft.
  async function resizePhoto(file) {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('请选择 PNG、JPEG 或 WebP 图片');
    const source = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      for (const size of [640,480,320,240]) {
        const scale = Math.min(1,size/Math.max(source.width,source.height));
        canvas.width = Math.max(1,Math.round(source.width*scale));
        canvas.height = Math.max(1,Math.round(source.height*scale));
        ctx.fillStyle = '#fffaf0';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(source,0,0,canvas.width,canvas.height);
        const data = canvas.toDataURL('image/jpeg',.85);
        if (data.startsWith('data:image/jpeg;base64,') && data.length <= 131072) return data;
      }
      throw Error('请换一张尺寸更小的图片');
    } finally {
      source.close();
    }
  }

  const banks = {truth:'真心话',dare:'大冒险',flight:'盲品 · 轻',flight2:'盲品 · 中',flight3:'盲品 · 重'};
  const tabs = ['吧台','酒单','醉态','题库'];
  const cuts = ['0 – 1','1 – 3','3 – 5','5 – 7','7 – 9','9 +'];
  const artIds = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,0,2,4,11,12,10,9];
  const fieldLimits = {bar:64,subtitle:64,'@name':64,'@en':96,'@cat':36,'@desc':600};
  function mountEditor({vm,s,ui,screens,go,role,drinks}) {
    const ed = s.edit;
    const {tab,scope,idx,tone,prompt,gallery} = ed;
    const personal = scope === 'role';
    const cfg = (personal ? vm.data?.config : vm.data?.defaults) || {};
    const draft = s.drafts[scope];
    const value = k => draft[k] ?? cfg[k] ?? '';
    const bottle = (i=idx) => ({...cfg['drink'+i],...draft['drink'+i]});
    const current = k => k.startsWith('@') ? bottle()[k.slice(1)] : value(k);
    const heading = name => `<div class="ed-section">${name}</div>`;
    const change = next => { Object.assign(ed,next); go(); };
    function field(label,key,rows=0) {
      const val = esc(current(key));
      const limit = fieldLimits[key] || (Object.hasOwn(banks,key) ? 8192 : 1200);
      const attrs = `data-ed="${key}" maxlength="${limit}"`;
      const input = rows ? `<textarea rows="${rows}" ${attrs}>${val}</textarea>`
        : `<input autocomplete="off" ${attrs} value="${val}">`;
      return `<label class="ed-label">${label}${input}</label>`;
    }
    const cover = () => `<div class="ed-sign"><i aria-hidden="true">✧</i>
      <b data-ed-name>${esc(value('bar'))}</b><em data-ed-sub>${esc(value('subtitle'))}</em></div>`+
      field('吧台名称','bar')+field('副标题','subtitle')+field('吧台规矩','rules',3);
    function list() {
      const item = bottle();
      if (gallery) {
        const galleryItems = drinks.slice(0,14).map((d,i) =>
          `<button type="button" data-amber="edPhoto" data-index="${i}" aria-pressed="${!item.image && item.art === i}">
            <span>${art(i)}</span>${esc(d.name)}</button>`).join('');
        return heading('选择酒图')+
          `<label class="ed-label ed-upload">从相册上传图片<input type="file" data-ed-file accept="image/png,image/jpeg,image/webp"></label>
            <div class="ed-gallery">${galleryItems}</div>
            <div class="ed-actions"><button type="button" class="ed-reset" data-amber="edOriginal">使用原图</button>
              <button type="button" class="a-btn alt" data-amber="edPics">返回配方</button></div>`;
      }
      const options = drinks.map((d,i) =>
        `<option value="${i}" ${i===idx ? 'selected' : ''}>${esc(bottle(i).name || d.name)}</option>`).join('');
      return `<div class="ed-bottle"><button type="button" class="ed-art" data-amber="edPics">
          <span>${art(item.art,item.image)}</span>换图</button>
          <div class="ed-fields"><label class="ed-label">选择饮品<select data-ed-choose="bottle">${options}</select></label></div></div>
        <div class="ed-pair">${field('酒名','@name')}${field('英文名','@en')}</div>
        <div class="ed-pair">${field('分类','@cat')}
          <label class="ed-label">醉意变化<input type="number" step="0.1" min="-10" max="10" inputmode="decimal" data-ed="@power" value="${esc(item.power ?? 0)}"></label>
        </div>${field('饮品介绍','@desc',2)}<p class="ed-info">正数增加醉意，0 为无酒精，负数降低醉意。可填 −10 至 10。</p>`;
    }
    const manner = () => heading('醉意与口吻')+
      `<div class="ed-levels">${stages.map((v,i) => `<button data-amber="edLevel" type="button" data-index="${i}" aria-pressed="${tone===i}">
        ${v}<small>${cuts[i]}</small></button>`).join('')}</div>`+
      field(stages[tone]+'时的说话方式','tone'+tone,4)+
      '<p class="ed-info">可以逐档修改。醒酒后，角色会恢复清醒时的口吻。</p>';
    const questions = () => heading('真心话与任务')+
      `<label class="ed-label">选择题库<select data-ed-choose="prompt">
        ${Object.entries(banks).map(([key,label]) => `<option value="${key}" ${key===prompt ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>`+field(banks[prompt]+'题目 · 每行一题',prompt,6)+
      `<p class="ed-info">至少保留一道普通题。另起一行写「## 亲密」，下方的题目仅在开启后抽取。</p>
        <label class="ed-switch">允许抽到亲密题<input type="checkbox" data-ed="intimate" ${value('intimate') ? 'checked' : ''}></label>`;
    const affected = () => [['bar','subtitle','rules'],['drink'+idx],['tone'+tone],[prompt,'intimate']][tab];
    function status() {
      const changed = Object.keys(draft).length > 0;
      const override = affected().some(k => Object.hasOwn(vm.data?.overrides || {},k));
      return (changed ? '有未保存的修改 · ' : '')+
        (personal ? (override ? '当前为专属设置' : '当前跟随账号默认') : '所有跟随默认设置的角色都会同步');
    }
    screens.edit = () => {
      if (!drinks.length) return note('请先选择角色。')+btn('roles','选择角色');
      const part = [cover,list,manner,questions][tab]();
      const reset = ['吧台','这杯','这档','题库'][tab];
      return `<section class="ed-board" aria-label="吧台编辑器">
        <div class="ed-scope" role="group" aria-label="修改范围">
          <button type="button" data-amber="edScope" data-scope="default" aria-pressed="${!personal}">账号默认</button>
          <button type="button" data-amber="edScope" data-scope="role" aria-pressed="${personal}">仅${role}</button>
        </div>
        <div class="ed-tabs" role="group" aria-label="编辑内容">
          ${tabs.map((label,i) => `<button type="button" data-amber="edTab" data-index="${i}" aria-pressed="${i===tab}">${label}</button>`).join('')}
        </div><div class="ed-fields">${part}</div>
        ${gallery ? '' : `<p class="ed-info" data-ed-status>${esc(status())}</p><div class="ed-actions">
          <button type="button" class="ed-reset" data-amber="edReset"${disabled(vm.busy)}>${reset}恢复默认</button>
          <button type="button" class="a-btn" data-amber="edSave"${disabled(vm.busy)}>保存修改</button></div>`}
      </section>`;
    };
    function put(key,val) {
      if (key.startsWith('@')) {
        const id = 'drink'+idx;
        const name = key.slice(1);
        const changes = {...draft[id]};
        if (val === (cfg[id]?.[name] ?? '')) delete changes[name];
        else changes[name] = val;
        if (Object.keys(changes).length) draft[id] = changes;
        else delete draft[id];
      } else if (val === cfg[key]) delete draft[key];
      else draft[key] = val;
    }
    function input(el) {
      const key = el.dataset.ed;
      const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
      put(key,v);
      const host = el.closest('.ed-board');
      if (key === 'bar' || key === 'subtitle') {
        const name = host.querySelector(key === 'bar' ? '[data-ed-name]' : '[data-ed-sub]');
        if (name) name.textContent = v;
      }
      const info = host.querySelector('[data-ed-status]');
      if (info) info.textContent = status();
    }
    async function choose(el) {
      if (el.dataset.edChoose === 'bottle') return change({idx:Number(el.value)});
      if (el.dataset.edChoose === 'prompt') return change({prompt:el.value});
      const file = el.files?.[0];
      if (!file) return;
      el.disabled = true;
      try {
        const jpeg = await resizePhoto(file);
        if (!el.isConnected || local !== s || idx !== ed.idx || scope !== ed.scope) return;
        put('@image',jpeg);
        change({gallery:false});
        vm.toast('酒图已更换，保存修改后生效');
      } catch (error) {
        if (el.isConnected) {
          el.disabled = false;
          el.value = '';
          vm.toast(error instanceof DOMException ? '图片读取失败，请换一张图片' : error.message);
        }
      }
    }
    ui.edTab = b => change({tab:Number(b.dataset.index),gallery:false});
    ui.edScope = b => change({scope:b.dataset.scope,gallery:false});
    ui.edLevel = b => change({tone:Number(b.dataset.index)});
    ui.edPics = () => change({gallery:!gallery});
    ui.edPhoto = b => { put('@art',Number(b.dataset.index)); put('@image',''); change({gallery:false}); };
    ui.edOriginal = () => { put('@art',artIds[idx]); put('@image',''); change({gallery:false}); };
    async function persist(patch,notice) {
      const snapshot = {...draft};
      if (!await vm.act({type:'configure',scope,patch}) || local !== s) return;
      // Don't erase additional changes typed while the request was pending.
      for (const k of Object.keys(patch)) if (draft[k] === snapshot[k]) delete draft[k];
      go();
      vm.toast(notice);
    }
    ui.edReset = () => persist(Object.fromEntries(affected().map(k => [k,null])),
      personal ? '已跟随账号默认设置' : '已恢复初始设置');
    ui.edSave = () => {
      if (!Object.keys(draft).length) return vm.toast('当前设置已保存');
      const patch = {};
      for (const [key,v] of Object.entries(draft)) {
        if (key === 'bar' && !v.trim()) {
          change({tab:0}); return vm.toast('请填写吧台名称');
        }
        if (Object.hasOwn(banks,key)) {
          const questions = v.split(/\r?\n/).map(q => q.trim()).filter(Boolean);
          if (!questions.length || questions[0] === '## 亲密' || questions.some(q => q.length > 500)) {
            change({tab:3,prompt:key}); return vm.toast('请保留普通题，每道题最多 500 字');
          }
        }
        if (key.startsWith('drink')) {
          const i = Number(key.slice(5));
          const d = bottle(i);
          if (!d.name.trim() || !d.cat.trim() || !Number.isFinite(d.power) || Math.abs(d.power)>10) {
            change({tab:1,idx:i}); return vm.toast('请填写酒名、分类与 −10 至 10 的醉意变化');
          }
          patch[key] = d;
        } else patch[key] = v;
      }
      return persist(patch,personal ? '已保存角色专属设置' : '已保存账号默认设置');
    };
    return {input,choose};
  }

  async function send(form,vm) {
    const s = forRole(vm);
    const original = form.querySelector('[data-amber-text]').value;
    if (!original.trim() || blocked(vm)) return;
    const session = s.session;
    s.draft = '';

    const sent = await vm.send(original);
    if (!sent && local === s && s.session === session && !s.draft) {
      s.draft = original;
      vm.refresh();
    }
  }
  function run(job,vm) {
    Promise.resolve(job).catch(() => vm.toast('操作未能完成，请稍后再试'));
    return true;
  }
  globalThis.SnowAmberView = {
    reset, card,
    render(vm) { return context(vm).render(); },
    click(button,vm) {
      const handler = context(vm).ui[button.dataset.amber];
      if (!handler || button.disabled) return false;
      return run(handler(button),vm);
    },
    input(el,vm) {
      if (el.hasAttribute('data-amber-text')) forRole(vm).draft = el.value;
      else if (el.hasAttribute('data-gm-custom')) forRole(vm).game.custom = el.value;
      else if (el.dataset.ed && el.closest('.ed-board')) context(vm).editor.input(el);
      else return false;
      return true;
    },
    change(el,vm) {
      if (el.dataset.edChoose || el.hasAttribute('data-ed-file')) return run(context(vm).editor.choose(el),vm);
      return false;
    },
    submit(form,vm) {
      return form.hasAttribute('data-amber-chat') && run(send(form,vm),vm);
    }
  };
})();
