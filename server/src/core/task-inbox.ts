// Loaded in the account page head. Keep responses in memory only and create UI on first delivery.
export const taskInbox=String.raw`
;(()=>{
  const pending=new Map();
  let ui,away=false,closed=false,sequence=0;
  const tr=(zh,en)=>/^en(?:-|$)/i.test(document.documentElement.lang)?en:zh;
  const unavailable=()=>tr('无法安全显示这项结果，请在原应用中查看。','This result cannot be displayed safely. Check the original app.');
  const unknown=()=>tr('结果未确认。请先核对原应用中的记录，避免重复操作。','The outcome is unknown. Check the original app before trying again.');
  function failure(value){
    const error=value?.error??value,code=typeof error==='string'?error:error?.code;
    if(error?.billing==='unknown'||value?.billing==='unknown')
      return unknown()+' '+tr('费用也待核实。','Billing is also unconfirmed.');
    if(code==='app_tool_permission_denied'||code==='memory_forbidden'||code==='memory_search_disabled')
      return tr('权限已变化，无法读取结果。','Access changed. This result is unavailable.');
    if(code==='tool_state_conflict'||code==='memory_stale')
      return tr('记录已变化，请返回原应用核对。','The record changed. Check the original app.');
    if(code==='tool_failed'||code==='tool_cancelled'||code==='tool_timed_out'||code==='memory_change_unconfirmed')
      return unknown();
    return tr('任务没有返回可确认的结果。','The task returned no confirmed result.');
  }

  // Never join deltas or forward tool events. A terminal frame must be complete.
  function terminal(body){
    const frames=body.replace(/\r\n?/g,'\n').split('\n\n');
    frames.pop();
    for(const frame of frames){
      const lines=frame.split('\n');
      const event=lines.find(line=>line.startsWith('event:'))?.slice(6).trim();
      if(event!=='done'&&event!=='error')continue;
      const data=JSON.parse(lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5)).join('\n'));
      return event==='done'?data:{error:data};
    }
    return {error:{code:'incomplete'}};
  }
  function memory(data){
    const count=data.summary?.count??data.items?.length;
    const lines=[];
    const number=n=>Number.isSafeInteger(n)&&n>=0;
    if(number(count))lines.push(tr('记忆条数','Memories')+' · '+count);
    if(number(data.pending))lines.push(tr('待整理','Pending')+' · '+data.pending);
    if(number(data.summary?.anchors))lines.push(tr('锚点','Anchors')+' · '+data.summary.anchors);
    if(data.state==='done'&&data.job)lines.push(tr('记忆任务已完成。','Memory task completed.'));
    if(data.state==='failed'||data.state==='cancelled')lines.push(unknown());
    return [...lines,tr('请在记忆页核对整理记录。','Review the activity log in Memory.')].join('\n');
  }
  function plain(text,max=responseLimit){
    if(typeof text!=='string'||!text.trim()||text.length>max||/^\s*[\[{]|\x60{3}/.test(text))return '';
    return text;
  }
  const textScenes=new Set(['character-diary','character-schedule','desktop-note','garden-note','moment-reply',
    'moment-update','habit-wake-up','together-invite','voice-call-text','toys-chat','forum-character-post','forum-reply']);
  const previews=new Map([
    ['forum-generate',['论坛帖子','Forum posts']],['phone-sync',['查手机','Phone preview']],
    ['book-discussion',['共读讨论','Book discussion']],['moment-update-with-image',['动态','Moment']],
    ['delivery-shops',['外卖店铺','Delivery shops']],['shopping-recommendation',['购物推荐','Shopping suggestions']]
  ]);
  function price(value,max){
    const cents=typeof value==='number'?Math.round(value*100):0;
    return Number.isSafeInteger(cents)&&cents>0&&cents<=max?'¥'+(cents/100).toFixed(2):'';
  }
  function lines(rows,max,format){
    if(!Array.isArray(rows)||rows.length>max)return '';
    return rows.map(format).filter(Boolean).join('\n\n');
  }
  // Only named scenes may unpack a second layer. Never use the raw JSON as a fallback.
  function language(scene,raw){
    if(textScenes.has(scene))return plain(raw);
    if(!previews.has(scene)||typeof raw!=='string')return '';
    if((scene==='book-discussion'||scene==='moment-update-with-image')&&plain(raw))return raw;
    const text=raw.trim();
    const fence='\x60\x60\x60';
    const fenced=text.startsWith(fence)&&text.endsWith(fence);
    let data;
    try{data=JSON.parse(fenced?text.slice(3,-3).replace(/^json\s*/i,''):text)}catch{return ''}
    if(scene==='book-discussion')return plain(data?.answer??data?.text);
    if(scene==='moment-update-with-image')return plain(data?.text,1000);
    if(scene==='forum-generate')return lines(data?.posts??data,20,row=>{
      const name=plain(row?.name,100),post=plain(row?.text,1000);
      return name&&post&&name+'\n'+post;
    });
    if(scene==='phone-sync'){
      const sections=[['photos','照片','Photos'],['posts','动态','Posts'],['books','书籍','Books'],
        ['history','浏览记录','History'],['chats','会话','Chats'],['notes','备忘录','Notes'],['expenses','支出记录','Expenses']];
      return sections.filter(([key])=>Array.isArray(data?.[key]))
        .map(([key,zh,en])=>tr(zh,en)+' · '+data[key].length).join('\n');
    }
    if(scene==='shopping-recommendation')return lines(data,6,row=>{
      const name=plain(row?.title,50),cost=price(row?.price,10000000);
      return name&&cost&&name+' · '+cost;
    });
    if(scene==='delivery-shops')return lines(data,4,row=>{
      const name=plain(row?.name,24);
      const menu=lines(row?.menu,5,item=>{
        const label=plain(item?.name,24),cost=price(item?.price,50000);
        return label&&cost&&label+' · '+cost;
      });
      return name&&menu&&name+'\n'+menu;
    });
    return '';
  }
  const responseLimit=32*1024*1024;
  function mediaFits(encoded,limit){
    if(typeof encoded!=='string'||!encoded.length||encoded.length%4)return false;
    const padding=encoded.endsWith('==')?2:encoded.endsWith('=')?1:0;
    return encoded.length/4*3-padding<=limit&&/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded);
  }
  function result({path,type,status,body,context}){
    const prefix='/api/v1/b2/';
    const route=typeof path==='string'&&path.startsWith(prefix)?path.slice(prefix.length):'';
    const chat=route==='private-chat',speech=route==='voice/tts',image=route==='image/generate';
    const memories=path==='/api/v1/business/memory/action'||route==='account-organize';
    const scene=route.startsWith('language/')?route.slice(9):'';
    let title;
    if(chat)title=tr('私聊回复','Chat reply');
    else if(speech)title=tr('合成语音','Speech');
    else if(image)title=tr('生成图片','Image');
    else if(memories)title=tr('记忆整理','Memory');
    else if(route==='voice/stt')title=tr('语音转文字','Transcript');
    else if(previews.has(scene))title=tr(...previews.get(scene));
    else title=scene?tr('生成文本','Generated text'):tr('任务结果','Task result');
    if(context?.superseded)return {title,text:tr('已有更新的尝试，请在原应用中核对。','A newer attempt exists. Check the original app.')};
    let data;
    try{
      const mime=type?.split(';')[0].trim().toLowerCase();
      // The gateway measures UTF-8 bytes. A UTF-16 code unit takes at most three.
      if(typeof body!=='string'||body.length>responseLimit||
         body.length>responseLimit/3&&new Blob([body]).size>responseLimit)return {title,text:unavailable()};
      if(mime==='application/json')data=JSON.parse(body);
      else if(mime==='text/event-stream')data=terminal(body);
    }catch{return {title,text:unavailable()}}
    const notice=chat&&window.snowAgentNotice?.(data?.error?.agentState??data?.agentState,{showCompleted:true});
    if(!Number.isInteger(status)||status<200||status>=300||data?.error!=null){
      const billingUnknown=data?.error?.billing==='unknown'||data?.billing==='unknown';
      return {title,text:notice?notice+'\n\n'+tr('私聊回复未完成。','Chat reply incomplete.')+
        (billingUnknown?' '+tr('费用待核实。','Billing is unconfirmed.'):''):failure(data)};
    }
    if(!data||typeof data!=='object')return {title,text:unavailable()};
    if(memories)return {title,text:memory(data)};
    if(chat){
      const {bubbles,chatActions}=data.reply??{};
      const removed=chatActions===undefined?[]:chatActions?.retract;
      if(!Array.isArray(bubbles)||!bubbles.every(v=>typeof v==='string')||
          !Array.isArray(removed)||!removed.every(i=>Number.isInteger(i)&&i>=0&&i<bubbles.length))
        return {title,text:[notice,unavailable()].filter(Boolean).join('\n\n')};
      const retracted=new Set(removed);
      const visible=bubbles.filter((_,i)=>!retracted.has(i));
      return {title,text:[...visible,notice].filter(Boolean).join('\n\n')||tr('没有可显示的回复。','No visible reply.')};
    }
    if(image&&typeof data.image==='string'){
      const prefix=data.image.match(/^data:image\/(?:png|jpeg|webp);base64,/);
      if(prefix&&mediaFits(data.image.slice(prefix[0].length),8*1024*1024))return {title,image:data.image};
    }
    if(speech&&data.mime==='audio/mpeg'&&mediaFits(data.audio,10*1024*1024))
      return {title,audio:'data:audio/mpeg;base64,'+data.audio};
    if(scene)return {title,text:language(scene,data.text)||unavailable()};
    if(route==='voice/stt'||route==='voice/stt/test')return {title,text:plain(data.text)||unavailable()};
    if(route==='probe'||route==='draft-models'||route==='voice/catalog'||route==='image/catalog'){
      const items=data.models??data.items;
      if(Array.isArray(items))return {title,text:tr('已获取 '+items.length+' 项。','Retrieved '+items.length+' items.')};
      if(route==='probe'&&data.localStatus===200)return {title,text:tr('连接测试成功。','Connection test succeeded.')};
    }
    if(route==='account-wake'||route==='sense-contact')return {title,text:plain(data.message?.text)||unavailable()};
    return {title,text:unavailable()};
  }

  function element(tag,text){
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    return el;
  }
  function button(label,action){
    const el=element('button',label);
    el.type='button';
    el.onclick=action;
    return el;
  }
  function mount(){
    const host=element('div');
    host.setAttribute('data-keep-language','');
    const root=host.attachShadow({mode:'open'});
    root.append(element('style',[
      ':host{all:initial;--paper:#fff;--ink:#20232a;--muted:#555e69;--line:#dce0e5;--fill:#eff2f5;--accent:#185746;color-scheme:light dark}',
      '@media(prefers-color-scheme:dark){:host{--paper:#191c20;--ink:#f2f4f5;--muted:#bcc3cd;--line:#394047;--fill:#282e34;--accent:#246453}}',
      '*{box-sizing:border-box}button,dialog{font:500 15px/1.5 system-ui,sans-serif;color:var(--ink)}',
      'button{cursor:pointer;background:var(--fill);border:none;border-radius:13px;padding:10px 14px;min-height:44px}',
      'button:focus-visible{outline:3px solid #649aea;outline-offset:2px}',
      '[data-inbox-open]{position:fixed;right:max(12px,env(safe-area-inset-right));bottom:calc(92px + env(safe-area-inset-bottom));z-index:10000;box-shadow:0 3px 16px #0003;border-radius:24px}',
      '[data-inbox-open],[data-inbox-confirm]{background:var(--accent);color:white;font-weight:650}',
      'dialog{background:var(--paper);border:1px solid var(--line);border-radius:22px;width:min(420px,calc(100vw - 24px));max-height:82dvh;padding:0;box-shadow:0 20px 70px #0004}',
      'dialog[open]{display:flex;flex-direction:column}dialog::backdrop{background:#10172266}',
      // Shared properties cross the shadow boundary. Stay opaque until the phone CSS loads.
      ':host{--tray:255 255 255;--tray-min:.56;--muted:#30353c}',
      '@media(prefers-color-scheme:dark){:host{--tray:25 28 32;--tray-min:.74;--muted:#e3e9ee}}',
      'dialog,[data-inbox-open]{-webkit-backdrop-filter:var(--frost-filter,none);backdrop-filter:var(--frost-filter,none)}',
      'dialog{background:rgb(var(--tray) / max(var(--tray-min),var(--frost-opacity,1)));border-color:transparent;box-shadow:inset 0 1px 1px #fff5,0 6px 22px #10172220}',
      'dialog::backdrop{background:#10172220}dialog button:not([data-inbox-confirm]){background:rgb(var(--tray) / .34)}',
      '[data-inbox-open]{background:rgb(24 87 70 / max(.85,var(--frost-opacity,1)))}',
      'header,footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px}',
      'header{border-bottom:1px solid var(--line)}h2{font:650 18px/1.4 system-ui;margin:0}section{padding:16px;overflow:auto;overscroll-behavior:contain}',
      '[data-inbox-item]{display:flex;justify-content:space-between;width:100%;text-align:left;margin-bottom:8px}',
      'p{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;line-height:1.7}small{display:block;color:var(--muted);margin-top:12px}',
      'img,audio{display:block;max-width:100%;margin:auto;border-radius:12px}img{max-height:50dvh;object-fit:contain}footer:empty{display:none}'
    ].join('')));
    const title=element('h2'),header=element('header'),content=element('section'),footer=element('footer');
    const dialog=element('dialog');
    title.id='title';
    dialog.setAttribute('aria-labelledby','title');
    const close=button('×',()=>dismiss());
    header.append(title,close);
    dialog.append(header,content,footer);
    const toggle=button('',()=>{list();dialog.showModal()});
    toggle.dataset.inboxOpen='';
    root.append(toggle,dialog);
    document.body.append(host);
    let selected;
    function clear(){
      selected=undefined;
      const audio=content.querySelector('audio');
      if(audio){audio.pause();audio.removeAttribute('src');audio.load()}
      content.replaceChildren();
      footer.replaceChildren();
    }
    function dismiss(){
      clear();
      if(dialog.open)dialog.close();
    }
    dialog.oncancel=event=>{event.preventDefault();dismiss()};
    function list(){
      clear();
      title.textContent=tr('待查看结果','Task results');
      close.setAttribute('aria-label',tr('关闭','Close'));
      for(const [id,row] of pending){
        const item=button(row.title,()=>detail(id,row));
        item.dataset.inboxItem='';
        item.append(element('span','#'+row.number+'  ›'));
        content.append(item);
      }
    }
    function detail(id,row){
      clear();
      selected=id;
      title.textContent=row.title;
      if(row.image){
        const img=element('img');
        img.alt=row.title;
        img.src=row.image;
        content.append(img);
      }else if(row.audio){
        const audio=element('audio');
        audio.controls=true;
        audio.preload='none';
        audio.src=row.audio;
        content.append(audio);
      }else content.append(element('p',row.text));
      content.append(element('small',tr('确认仅标记为已查看，不会再次执行任务。','Confirming marks this result as viewed. It will not run the task again.')));
      const back=button(tr('返回','Back'),()=>{list();content.querySelector('button')?.focus()});
      const confirm=button(tr('确认已查看','Mark as viewed'),event=>{
        if(!event.isTrusted||!dialog.open||selected!==id||pending.get(id)!==row)return;
        pending.delete(id);
        row.resolve(true);
        if(!pending.size){dispose();return}
        clear();
        update();
        content.querySelector('button')?.focus();
      });
      confirm.dataset.inboxConfirm='';
      footer.append(back,confirm);
      content.scrollTop=0;
      back.focus();
    }
    function update(){
      toggle.textContent=tr('任务结果','Results')+' · '+pending.size;
      if(dialog.open&&!selected)list();
    }
    return {update,forget(id){if(selected===id)clear();update();},remove(){dismiss();host.remove()}};
  }
  function dispose(){
    ui?.remove();
    ui=undefined;
    for(const item of pending.values())item.resolve(false);
    pending.clear();
  }
  window.addEventListener('pagehide',()=>{away=true;dispose()});
  window.addEventListener('snow-account-closed',()=>{closed=true;dispose()});
  window.addEventListener('snow-account-restored',()=>{away=false});
  window.snowTaskInbox=async(task,signal)=>{
    if(signal?.aborted)return false;
    if(away||closed||!document.body||window.snowAccount?.signal?.aborted||typeof task?.id!=='string'||!task.id)return false;
    const {id}=task;
    const existing=pending.get(id);
    if(existing)return existing.promise;
    let resolve;
    const promise=new Promise(done=>{resolve=done});
    pending.set(id,{...result(task),number:++sequence,promise,resolve});
    signal?.addEventListener('abort',()=>{
      if(pending.get(id)?.promise!==promise)return;
      pending.delete(id);
      resolve(false);
      if(pending.size)ui.forget(id);else dispose();
    },{once:true});
    ui??=mount();
    ui.update();
    return promise;
  };
})();`;
