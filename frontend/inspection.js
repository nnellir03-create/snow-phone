function createInspection({legacyStore,phoneDialogs,state,systemLocale,systemText,localizeUI,route,view,esc,pic,name,avatar,
    backIcon,heading,messages,eligibleChatContext,save,localDay,peekClock,calendarEntries,
    requestGlobalText,textResponseLanguage,textRequestFailure,characterPersona,worldbookContext,
    generateAppImage,uiIcon,imageAPI,voiceAddressText,deliveryMoney,render,uuid}){
const phoneApps={browser:['浏览器','◎'],feed:['短视频','♪'],chat:['聊天','◌'],photos:['相册','▧'],notes:['备忘录','≡'],books:['书架','▤'],wallet:['钱包','◇']};
const inspected={role:null,section:'pick',thread:null,photo:null,status:'',running:new Set(),images:new Map(),news:[],newsStatus:'',newsAt:0,newsBusy:false};
const phoneText=(value,max=220)=>typeof value==='string'?value.trim().slice(0,max):'';
const phoneList=(value,max,read)=>Array.isArray(value)?value.slice(0,max).map(read).filter(Boolean):[];
const phoneScenes=[
  ['街角咖啡','一杯咖啡和窗边的光','☕',24],['通勤路上','车窗映着傍晚的街道','🚋',6],
  ['午餐时间','桌上的一份家常便当','🍱',32],['书店停留','翻开的书和一张书签','📖',48],
  ['散步回来','街角便利店外的灯','🌆',13]
];
function phoneContext(role){
  const today=localDay();
  const chat=messages(role.id).filter(eligibleChatContext).filter(m=>m.text||pic(m.photo)).slice(-6);
  const events=calendarEntries(today.slice(0,7)).filter(e=>e.id!=='anniversary'&&e.date===today&&(!e.role||e.role===role.id)).slice(0,5);
  const refs=[...events.map((e,i)=>({id:'e'+i,kind:'日程',text:phoneText([e.time,e.title,e.note].filter(Boolean).join(' · '),130),time:e.time})),
    ...chat.map((m,i)=>({id:'m'+i,kind:m.author==='char'?'自己的消息':'与 User 的聊天',text:phoneText(m.text,130)||'聊天里的照片',
      modelText:phoneText(m.text,130)||'Photo shared in chat',photo:pic(m.photo)?m.photo:''}))];
  return {today,refs,persona:{name:name(role),background:phoneText(role.bs,600),personality:phoneText(role.personality,300),
    relation:phoneText(role.relation,240),prompt:phoneText(role.prompt,1400),
    likes:phoneText(role.foodLikes,180),dislikes:phoneText(role.foodDislikes,180)}};
}
function phoneFallback(context){
  const relevant=context.refs.filter(ref=>ref.text);
  const source=i=>relevant[i%relevant.length];
  return {
    history:['附近的咖啡馆','公共交通路线','今天午餐吃什么','附近书店'].map((title,i)=>({title,ref:source(i)?.id})),
    photos:phoneScenes.slice(0,4).map(([title,scene,icon],i)=>({title:i===0&&source(i)?source(i).text.slice(0,24):title,prompt:(source(i)?'线索：'+source(i).text+'。 ':'')+scene,ref:source(i)?.id,icon})),
    posts:phoneScenes.slice(0,3).map(([title,scene],i)=>({caption:source(i)?'今天想到「'+source(i).text.slice(0,30)+'」。':scene,
      photo:i,likes:17+i*12,shares:2+i,comments:[{by:'阿岚',text:['这个光线真好。','有机会一起去。','先收藏这条。'][i]}]})),
    chats:[{contact:'阿岚',relation:'朋友',messages:[{who:'other',text:source(0)?'你刚才提到的事，后来怎么样了？':'今天有空碰个面吗？'},{who:'char',text:source(0)?'我刚在想「'+source(0).text.slice(0,36)+'」，晚一点和你说。':'可以，等我忙完手上的事。'}]},
      {contact:'小宁',relation:'熟人',messages:[{who:'other',text:'上次说的那本书还在我这儿。'},{who:'char',text:'那下回见面的时候带给我吧。'}]}],
    notes:phoneScenes.slice(0,4).map(([title,scene],i)=>({title:i===0&&source(i)?'今天要记的事':title,text:source(i)?'记一下：'+source(i).text:scene})),
    books:[['《小王子》','安托万·德·圣埃克苏佩里',64],['《城南旧事》','林海音',36],['《海边的卡夫卡》','村上春树',22],['《人间草木》','汪曾祺',78]].map(([title,author,progress])=>({title,author,progress})),
    expenses:phoneScenes.map(([title,scene,icon,amount],i)=>({title,amount,ref:source(i)?.id,note:source(i)?'与这条线索相关的支出':scene}))
  };
}
function normalizePhone(raw,fallback){
  const string=(row,key,max)=>phoneText(row?.[key],max);
  const ref=row=>string(row,'ref',10);
  const count=(value,max=999999)=>Number.isSafeInteger(value)?Math.min(Math.max(0,value),max):0;
  const rows={
    history:phoneList(raw?.history,6,row=>string(row,'title')&&{title:string(row,'title'),ref:ref(row)}),
    photos:phoneList(raw?.photos,4,row=>string(row,'title')&&string(row,'prompt',380)&&{title:string(row,'title'),
      caption:string(row,'caption'),prompt:string(row,'prompt',380),ref:ref(row),icon:'▧'}),
    posts:phoneList(raw?.posts,4,row=>string(row,'caption')&&{caption:string(row,'caption'),photo:count(row?.photo,3),likes:count(row?.likes),shares:count(row?.shares),
      imagePrompt:string(row,'imagePrompt',380),
      comments:phoneList(row?.comments,8,c=>string(c,'text')&&{by:string(c,'by',30)||'访客',text:string(c,'text')})}),
    chats:phoneList(raw?.chats,4,row=>{
      const messages=phoneList(row?.messages,12,m=>string(m,'text')&&{who:m?.who==='char'?'char':'other',text:string(m,'text')});
      return string(row,'contact',30)&&messages.length?{contact:string(row,'contact',30),relation:string(row,'relation',30),messages}:null;
    }),
    notes:phoneList(raw?.notes,5,row=>string(row,'title')&&string(row,'text',450)&&{title:string(row,'title'),text:string(row,'text',450)}),
    books:phoneList(raw?.books,5,row=>string(row,'title')&&{title:string(row,'title'),author:string(row,'author',60),
      progress:count(row?.progress,100),annotation:string(row,'annotation',400)}),
    expenses:phoneList(raw?.expenses,5,row=>string(row,'title')&&typeof row?.amount==='number'&&row.amount>0&&row.amount<=1000&&{title:string(row,'title'),amount:Math.round(row.amount*100)/100,ref:ref(row),note:string(row,'note',140)})
  };
  for(const key of ['history','photos','posts','chats','notes','books','expenses']){
    const minimum={notes:3,books:3,expenses:5}[key]||1;
    if(rows[key].length<minimum)rows[key].push(...fallback[key].slice(0,minimum-rows[key].length));
  }
  return rows;
}
const phoneActive=()=>route.page==='app'&&route.appName==='查手机';
function phoneSnapshot(role){
  const context=phoneContext(role);
  const saved=state.inspectedPhones?.[role.id];
  if(saved?.context?.today===context.today&&saved?.content)return saved;
  return {context,content:phoneFallback(context),mode:'demo'};
}
function phoneFingerprint(context){
  return JSON.stringify({today:context.today,persona:context.persona,refs:context.refs.map(({id,kind,text,time})=>({id,kind,text,time}))});
}
async function syncPhone(role,scope='home',withMedia=false){
  if(inspected.running.has(role.id))return;
  inspected.running.add(role.id);
  const context=phoneContext(role);
  const fingerprint=phoneFingerprint(context);
  const kindNames={'日程':'Calendar entry','自己的消息':'Character message','与 User 的聊天':'Conversation with user'};
  const modelContext={...context,refreshScope:scope,refs:context.refs.map(({id,kind,text,time,modelText})=>({id,kind:kindNames[kind],text:modelText??text,time}))};
  inspected.status='';
  const redraw=()=>{if(phoneActive()&&inspected.role===role.id)render();};
  redraw();
  try{
    const answer=await requestGlobalText('phone-sync',{
      current:{text:'Generate fictional phone content.'},history:[],app:{phoneContext:JSON.stringify(modelContext)}
    },AbortSignal.timeout(35000),undefined,{role:role.id});
    if(typeof answer!=='string')throw Error('文字模型没有返回正文。');
    const raw=JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
    if(!raw||!Object.values(raw).some(Array.isArray))throw Error('文字模型没有返回手机内容。');
    const fallback=phoneFallback(context), generated=normalizePhone(raw,fallback);
    const key={photos:'photos',feed:'posts',books:'books'}[scope];
    if(key&&!Array.isArray(raw[key]))throw Error('文字模型没有返回本次刷新所需的内容。');
    if(key==='books'){
      generated.books=generated.books.filter(book=>book.annotation);
      if(!generated.books.length)throw Error('文字模型没有返回带批注的书名。');
    }
    const content=key?{...phoneSnapshot(role).content,[key]:generated[key]}:generated;
    const funds=state.inspectedPhones?.[role.id]?.content?.funds;
    if(funds)content.funds=funds;
    else if(!key&&raw.funds&&['bank','savings','cash'].every(k=>Number.isFinite(raw.funds[k])&&raw.funds[k]>=0&&raw.funds[k]<=1e9)){
      content.funds=Object.fromEntries(['bank','savings','cash'].map(k=>[k,Math.round(raw.funds[k]*100)]));
    }
    const savedContext={...context,refs:context.refs.map(({photo,...ref})=>ref)};
    const snapshot={context:savedContext,content,mode:'model',fingerprint,updated:Date.now()};
    (state.inspectedPhones??={})[role.id]=snapshot;
    if(!await save()){inspected.status='已同步，当前仅保留在此页面。';return;}
    if(withMedia&&scope!=='books'){
      const photos=(!key||key==='photos'?generated.photos:[]).filter(photo=>photo.caption!==undefined);
      const posts=(!key||key==='posts'?generated.posts.slice(0,3):[]).filter(post=>post.imagePrompt);
      const jobs=[...photos.map(row=>({row,field:'image',prompt:'Create a realistic personal album photograph. Visual description: '+row.prompt})),
        ...posts.map(row=>({row,field:'poster',prompt:'Create a portrait-oriented cover still for a fictional short video. Do not add text. Visual description: '+row.imagePrompt}))];
      if(jobs.length){
        const settings=await imageAPI('/settings');
        if(!settings.activeId)return;
        redraw();
        let completed=0;
        for(let offset=0;offset<jobs.length;offset+=2){
          await Promise.all(jobs.slice(offset,offset+2).map(async({row,field,prompt})=>{
            try{
              row[field]=await generateAppImage(prompt,AbortSignal.timeout(90000),
                field==='poster'?'peek-video-cover':'peek-photo',undefined,{role:role.id,expectedRevision:settings.revision,maxEdge:720});
              completed++;
            }catch{}
          }));
          if(state.inspectedPhones?.[role.id]!==snapshot)return;
          redraw();
        }
        const saved=await save();
        inspected.status=saved?(completed===jobs.length?'':'部分配图未生成。'):'配图未保存。';
      }
    }
  }catch(error){
    inspected.status=textRequestFailure(error);
  }finally{inspected.running.delete(role.id);redraw();}
}
async function phoneNews(force=false){
  if(inspected.newsBusy||!force&&Date.now()-inspected.newsAt<300000)return;
  const base='https://hacker-news.firebaseio.com/v0/';
  inspected.newsBusy=true;
  inspected.newsAt=Date.now();
  inspected.newsStatus='正在获取新闻…';
  const redraw=()=>{if(phoneActive()&&inspected.section==='browser')render();};
  redraw();
  const json=async path=>{
    const response=await fetch(base+path,{signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('新闻暂时无法更新。');
    return response.json();
  };
  try{
    const ids=await json('topstories.json');
    const results=await Promise.allSettled(ids.slice(0,12).map(id=>json('item/'+id+'.json')));
    const stories=results.map(result=>result.status==='fulfilled'?result.value:null).filter(item=>item?.type==='story'&&item.title).slice(0,5);
    if(!stories.length)throw Error('新闻暂时无法更新。');
    inspected.news=stories;
    inspected.newsAt=Date.now();
    inspected.newsStatus='';
  }catch{inspected.newsStatus='新闻暂时无法更新，可重试。';}
  finally{inspected.newsBusy=false;redraw();}
}
function phoneButton(label,action,index='',style=''){
  return '<button type="button" data-phone="'+action+'"'+(index===''?'':' data-index="'+index+'"')+(style?' class="'+style+'"':'')+'>'+label+'</button>';
}
function phoneSyncButton(role){
  const syncing=inspected.running.has(role.id);
  return '<button type="button" class="inspect-sync" data-phone="sync" aria-label="'+
    esc(systemText('同步手机内容'))+'" '+(syncing?'aria-busy="true" disabled':'')+'>'+uiIcon('refresh')+'</button>';
}
const phoneSearch=query=>'https://www.google.com/search?q='+encodeURIComponent(query);
const phoneSource=(snapshot,id)=>snapshot.context.refs.find(ref=>ref.id===id);
function phoneSourceLabel(snapshot,id){
  const ref=phoneSource(snapshot,id);
  return ref?'<small>'+esc(ref.kind+' · '+ref.text)+'</small>':'';
}
const phoneImageKey=(id,photo)=>JSON.stringify([id,photo.title,photo.prompt]);
function phoneArt(role,snapshot,photo){
  if(!photo)return '<div class="inspect-art"><span aria-hidden="true">▧</span></div>';
  const ref=phoneSource(snapshot,photo.ref);
  const cached=inspected.images.get(phoneImageKey(role.id,photo));
  const source=pic(cached)?cached:pic(photo.image)?photo.image:ref?.photo;
  return '<div class="inspect-art">'+(pic(source)?'<img loading="lazy" alt="'+esc(photo.title)+'" src="'+pic(source)+'">':'<span aria-label="照片占位" role="img">'+photo.icon+'</span>')+'</div>';
}
function roleAccount(roleId){
  const records=[...(state.shopping?.orders||[]),...Object.values(state.deliveryOrders||{}),...(state.wallet?.ledger||[])]
    .filter(row=>row.roleFunds?.role===roleId).sort((a,b)=>b.createdAt-a.createdAt);
  const content=state.inspectedPhones?.[roleId]?.content;
  const spent=(content?.expenses||[]).reduce((total,row)=>total+Math.round(row.amount*100),0);
  const {bank,savings,cash}=records[0]?.roleFunds||content?.funds||legacyStore?.inspectionSummary?.(roleId)?.funds||{bank:Math.max(0,540000-spent),savings:620000,cash:18000};
  return {records,opening:{role:roleId,bank,savings,cash},balance:records.reduce((v,r)=>v+r.roleFunds.delta,bank)};
}
function rolePosting(id,delta){
  const {balance,opening}=roleAccount(id);
  if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(balance+delta)||balance+delta<0)throw Error('角色模拟银行卡余额不足');
  return {...opening,delta};
}
function phoneWallet(role,snapshot){
  const card=state.inspectCards?.[role.id];
  const account=roleAccount(role.id);
  const balance=account.balance/100, savings=account.opening.savings/100, cash=account.opening.cash/100;
  const postings=account.records.map(r=>'<li><div><b>'+esc(r.shop||r.lines?.[0]?.title||systemText('转账'))+'</b><br><small>'+esc(new Date(r.createdAt).toLocaleString(systemLocale()))+'</small></div><strong>'+(r.roleFunds.delta<0?'−':'+')+deliveryMoney(Math.abs(r.roleFunds.delta)/100)+'</strong></li>').join('');
  const expenses=snapshot.content.expenses.map(row=>'<li><div><b>'+esc(row.title)+'</b><br>'+phoneSourceLabel(snapshot,row.ref)+(row.note?'<p><small>'+esc(row.note)+'</small></p>':'')+'</div><strong>−'+deliveryMoney(row.amount)+'</strong></li>').join('');
  return '<div class="inspect-bank"><small>银行卡 · 青屿生活银行</small><strong>'+esc(name(role))+' · •••• 6048</strong><small>'+(card?'已绑定':'尚未绑定')+'</small></div>'+
    phoneButton(card?'解绑银行卡':'绑定银行卡','bind','','inspect-primary')+
    '<section class="inspect-panel"><h2>总资产</h2><strong>'+deliveryMoney(balance+savings+cash)+'</strong><ul class="inspect-list"><li><span>银行卡余额</span><b>'+deliveryMoney(balance)+'</b></li><li><span>储蓄账户</span><b>'+deliveryMoney(savings)+'</b></li><li><span>钱包零钱</span><b>'+deliveryMoney(cash)+'</b></li></ul></section>'+
    (postings?'<section class="inspect-panel"><h2>'+voiceAddressText('模拟账户流水','Simulated account activity')+'</h2><ul class="inspect-list">'+postings+'</ul></section>':'')+
    '<section class="inspect-panel"><h2>近期 5 笔消费</h2><ul class="inspect-list">'+expenses+'</ul></section>';
}

let reelIndex=0,reelStart=null;
const localReels=new Map();
const reelKey=(role,post)=>JSON.stringify([role.id,post.caption]);
function reelAction(action,label,icon,index='',count='',pressed){
  return '<button type="button" data-phone="'+action+'"'+(index===''?'':' data-index="'+index+'"')+' aria-label="'+esc(systemText(label))+'"'+
    (pressed===undefined?'':' aria-pressed="'+pressed+'"')+'>'+uiIcon(icon)+(count===''?'':'<span class="reel-action-count">'+count+'</span>')+'</button>';
}
function reelScreen(role,snapshot){
  const data=snapshot.content, posts=data.posts.slice(0,3);
  reelIndex=Math.min(reelIndex,Math.max(posts.length-1,0));
  const post=posts[reelIndex];
  const back=phoneButton(backIcon+'<span class="sr-only">返回</span>','back');
  const sync=phoneSyncButton(role);
  if(!post)return '<section class="reel-stage"><div class="reel-top">'+back+'<b>暂无短视频</b>'+sync+'</div></section>';
  const key=reelKey(role,post),video=localReels.get(key);
  const liked=state.inspectLikes?.[role.id]?.[post.caption]===true;
  return '<section class="reel-stage" id="reelStage" tabindex="0" aria-label="短视频，按上下方向键切换">'+
    '<div class="reel-media">'+(video?'<video src="'+esc(video)+'" autoplay muted loop playsinline></video>':
      pic(post.poster)?'<img alt="短视频封面" src="'+pic(post.poster)+'">':phoneArt(role,snapshot,data.photos[post.photo]||data.photos[0]))+'</div><div class="reel-shade"></div>'+
    '<div class="reel-top">'+back+'<b class="reel-counter">'+(reelIndex+1)+' / '+posts.length+'</b>'+sync+'<label class="reel-upload" tabindex="0">选视频<input id="reelFile" type="file" accept="video/*"></label></div>'+
    '<aside class="reel-actions" aria-label="动态操作">'+avatar(role)+
    reelAction('like','点赞','extraHeart',reelIndex,post.likes+Number(liked),liked)+
    reelAction('saveReel','收藏','reelBookmark',reelIndex,'',Boolean(state.reelSaves?.[key]))+
    reelAction('share','转发','reelShare',reelIndex)+
    (video?reelAction('reelSound','声音','reelSound'):'')+(reelIndex>0?reelAction('reelPrev','上一条','reelUp'):'')+
    (reelIndex<posts.length-1?reelAction('reelNext','下一条','reelDown'):'')+'</aside>'+
    '<div class="reel-caption"><small data-peek-status role="status">'+esc(peekDetectionLabel(role))+'</small><b>@'+esc(name(role))+'</b><p>'+esc(post.caption)+'</p><small>'+(video?'':'动态封面演示 · 可选择本机视频')+'</small><p role="status">'+esc(inspected.status||'')+'</p></div></section>';
}
function bookNotes(role,book){
  const key=JSON.stringify([role.id,book.title,book.author]);
  const notes=state.bookNotes?.[key]||[];
  const total=notes.length+Number(Boolean(book.annotation));
  return '<details class="inspect-book-notes"><summary>Char 批注'+(total?' · '+total:'')+'</summary>'+
    (book.annotation?'<div class="book-note" data-keep-language><p><b>'+esc(name(role))+'</b> · '+esc(book.annotation)+'</p></div>':'')+
    notes.map(note=>'<div class="book-note"><small>'+esc(note.kind)+'</small><blockquote>'+esc(note.passage)+'</blockquote><p><b>'+esc(name(role))+'</b> · '+esc(note.text)+'</p></div>').join('')+
    '<form data-book-note="'+esc(key)+'"><label class="line">批注对象<select name="kind"><option>一句话</option><option>一段剧情</option></select></label>'+
    '<label class="line">填入原句或剧情摘要<textarea name="passage" required maxlength="500"></textarea></label><button class="inspect-primary">生成批注</button></form></details>';
}
function inspectedThreadKey(role,thread){
  return JSON.stringify([role.id,thread.contact,thread.relation||'']);
}
function inspectPhoneScreen(){
  const role=state.roles.find(char=>char.id===inspected.role);
  const section=inspected.section;
  if(!role||section==='pick'){
    return '<section class="inspect inspect-launch">'+heading('查手机')+
      '<div class="inspect-launch-center"><button type="button" class="inspect-primary" data-action="peekPicker">打开手机</button></div></section>';
  }
  const snapshot=phoneSnapshot(role), data=snapshot.content;
  const title=phoneApps[section]?systemText(phoneApps[section][0]):name(role)+voiceAddressText(' 的手机','’s phone');
  const sync=['home','photos','books'].includes(section)?phoneSyncButton(role):'';
  const header='<header class="inspect-head">'+phoneButton(backIcon+'<span class="sr-only">返回</span>','back')+'<h1 data-keep-language>'+esc(title)+'</h1>'+sync+'</header>';
  let body;
  if(section==='home'){
    body='<div class="inspect-home"><time class="inspect-clock" data-inspect-clock>'+peekClock()+'</time><small>'+esc(localDay())+'</small></div>'+
      '<nav class="inspect-grid" aria-label="手机应用">'+Object.entries(phoneApps).map(([key,[label,icon]])=>phoneButton('<span class="inspect-icon" aria-hidden="true">'+icon+'</span>'+label,key)).join('')+'</nav>';
  }else if(section==='browser'){
    body='<form class="inspect-panel inspect-search" id="inspectSearch"><input type="search" name="query" aria-label="搜索网页" placeholder="搜索网页" required><button class="inspect-primary">搜索</button></form>'+
      '<section class="inspect-panel"><h2>浏览记录</h2><ul class="inspect-list">'+data.history.map(row=>'<li><div><a target="_blank" rel="noopener noreferrer" href="'+esc(phoneSearch(row.title))+'">'+esc(row.title)+'</a><br>'+phoneSourceLabel(snapshot,row.ref)+'</div></li>').join('')+'</ul></section>'+
      '<section class="inspect-panel"><div class="inspect-row"><h2>实时科技新闻</h2>'+phoneButton('刷新','news')+'</div>'+
      (inspected.newsStatus?'<p role="status">'+esc(inspected.newsStatus)+'</p>':'')+'<ul class="inspect-list">'+inspected.news.map(item=>{
        let href='https://news.ycombinator.com/item?id='+Number(item.id);
        try{const url=new URL(item.url);if(['http:','https:'].includes(url.protocol))href=url.href;}catch{}
        return '<li><a target="_blank" rel="noopener noreferrer" href="'+esc(href)+'">'+esc(item.title)+'</a></li>';
      }).join('')+'</ul><small>来源 · Hacker News</small></section>';
  }else if(section==='feed'){
    return reelScreen(role,snapshot);
  }else if(section==='chat'){
    const thread=data.chats[inspected.thread];
    const contactIcon=contact=>'<span class="inspect-chat-mark" aria-hidden="true">'+esc(Array.from(contact||'友')[0])+'</span>';
    const shellHeader='<div class="inspect-chat-bar">'+phoneButton(backIcon+'<span class="sr-only">返回</span>','back')+
      (thread?contactIcon(thread.contact)+'<div data-keep-language><b>'+esc(thread.contact)+'</b><br><small>'+esc(thread.relation||systemText('联系人'))+'</small></div>':'<h1>聊天</h1>')+'</div>';

    const threadKey=thread?inspectedThreadKey(role,thread):'';
    const threadMessages=thread?[...thread.messages,...(state.inspectSent?.[threadKey]||[])]:[];
    const content=thread?
      '<div class="inspect-conversation" id="inspectChatScroll" aria-label="聊天记录">'+threadMessages.map(message=>'<p class="'+(message.who==='char'?'outgoing':'')+'">'+esc(message.text)+'</p>').join('')+'</div>'+
      '<form id="inspectChatCompose" class="inspect-composer"><label for="inspectMessage">以 '+esc(name(role))+' 的身份发送</label><div class="row"><textarea id="inspectMessage" name="message" rows="1" maxlength="2000" placeholder="输入消息…" required></textarea><button type="submit">发送</button></div></form>':
      data.chats.map((item,i)=>phoneButton(contactIcon(item.contact)+'<span><b>'+esc(item.contact)+'</b><br><small>'+esc(state.inspectSent?.[inspectedThreadKey(role,item)]?.at(-1)?.text||item.messages.at(-1)?.text||'暂无消息')+'</small></span>','thread',i,'inspect-chat-entry')).join('')||'<p class="inspect-chat-empty">暂无会话</p>';
    return '<section class="inspect inspect-chat-shell '+(thread?'inspect-chat-full':'')+'">'+shellHeader+'<small data-peek-status role="status">'+esc(peekDetectionLabel(role))+'</small>'+content+'</section>';
  }else if(section==='photos'){
    body='<div class="inspect-gallery">'+data.photos.map((photo,i)=>'<figure class="inspect-panel">'+phoneArt(role,snapshot,photo)+'<figcaption><b>'+esc(photo.title)+'</b>'+
      (photo.caption?'<p>'+esc(photo.caption)+'</p>':'')+phoneSourceLabel(snapshot,photo.ref)+'</figcaption>'+phoneButton('生成照片','image',i)+'</figure>').join('')+'</div>';
  }else if(section==='notes'){
    body=data.notes.map(note=>'<article class="inspect-panel"><h2>'+esc(note.title)+'</h2><p>'+esc(note.text)+'</p></article>').join('');
  }else if(section==='books'){
    body='<div class="inspect-books">'+data.books.map(book=>'<article class="inspect-panel inspect-book"><h2>'+esc(book.title)+'</h2><small>'+esc(book.author)+'</small><p><progress aria-label="阅读进度" max="100" value="'+book.progress+'"></progress><br><small>'+book.progress+'%</small></p>'+bookNotes(role,book)+'</article>').join('')+'</div>';
  }else{
    body=phoneWallet(role,snapshot);
  }
  return '<section class="inspect">'+header+'<small data-peek-status role="status">'+esc(peekDetectionLabel(role))+'</small>'+(inspected.status?'<p class="inspect-panel inspect-status" role="status">'+esc(inspected.status)+'</p>':'')+body+'</section>';
}

const peekLimit=5*60*1000;
let peekSession=null;
function updatePeekVisit(now=performance.now(),visible=!document.hidden){
  if(!peekSession)return;
  if(peekSession.since!==null)peekSession.elapsed+=now-peekSession.since;
  peekSession.since=visible?now:null;
  if(peekSession.reported||peekSession.elapsed<=peekLimit)return;
  const char=state.roles.find(role=>role.id===peekSession.role);
  if(!char)return;
  peekSession.reported=true;
  const text='Were you looking through my phone just now?';
  state.messages.push({id:uuid(),role:char.id,author:'char',kind:'peekDetected',text,createdAt:Date.now()});
  save();
  const status=view.querySelector('[data-peek-status]');
  if(status)status.textContent=peekDetectionLabel(char);
}
function peekDetectionLabel(char){
  if(peekSession?.role!==char.id||!peekSession.reported)return '';
  return systemLocale()==='en'?name(char)+' noticed you and sent a message.':name(char)+' 发现你了，并发来一条消息。';
}
function openPeekPicker(){
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog together-picker';
  dialog.setAttribute('aria-label',systemText('选择 Char'));
  dialog.innerHTML='<div class="sheet-header"><h2>选择 Char</h2><form method="dialog"><button class="sheet-close" aria-label="关闭">×</button></form></div>'+
    '<div class="inspect-picker-options">'+(state.roles.map(char=>'<button type="button" class="soft" data-peek-role="'+esc(char.id)+'">'+avatar(char)+'<span data-keep-language>'+esc(name(char))+'</span></button>').join('')||'<p>通讯录里还没有角色。</p>')+'</div>';
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('click',event=>{
    const id=event.target.closest('[data-peek-role]')?.dataset.peekRole;
    if(!id||!phoneActive()||!state.roles.some(role=>role.id===id))return;
    inspected.role=id;
    inspected.section='home';
    inspected.thread=null;
    inspected.status='';
    peekSession={role:id,since:document.hidden?null:performance.now(),elapsed:0,reported:false};
    dialog.close();
    render();
  });
  document.body.append(dialog);localizeUI(dialog);phoneDialogs.show(dialog);
}
document.addEventListener('visibilitychange',()=>updatePeekVisit());
function moveReel(direction){
  const control=view.querySelector('[data-phone="reel'+(direction>0?'Next':'Prev')+'"]');
  if(control){inspectPhoneAction(control);view.querySelector('#reelStage')?.focus({preventScroll:true});}
}
view.addEventListener('pointerdown',event=>{
  if(event.target.closest('#reelStage')&&!event.target.closest('button,label'))reelStart=event.clientY;
});
view.addEventListener('pointerup',event=>{
  const start=reelStart;reelStart=null;
  if(start!==null&&event.target.closest('#reelStage')&&Math.abs(start-event.clientY)>45)moveReel(start-event.clientY);
});
view.addEventListener('pointercancel',()=>{reelStart=null;});
view.addEventListener('keydown',event=>{
  if(!event.target.closest('#reelStage')||!['ArrowDown','ArrowUp'].includes(event.key))return;
  event.preventDefault();moveReel(event.key==='ArrowDown'?1:-1);
});
view.addEventListener('change',event=>{
  if(event.target.id!=='reelFile')return;
  const file=event.target.files[0], role=state.roles.find(char=>char.id===inspected.role);
  const post=role&&phoneSnapshot(role).content.posts[reelIndex];
  if(!file||!post)return;
  if(!file.type.startsWith('video/')){inspected.status='请选择视频文件。';render();return;}
  const key=reelKey(role,post),previous=localReels.get(key);
  if(previous)URL.revokeObjectURL(previous);
  localReels.set(key,URL.createObjectURL(file));render();
});
async function inspectPhoneAction(button){
  const action=button.dataset.phone, index=Number(button.dataset.index);
  const role=state.roles.find(char=>char.id===inspected.role);
  if(!role)return;
  const snapshot=phoneSnapshot(role), data=snapshot.content;
  inspected.status='';
  if(action==='back'){
    updatePeekVisit();
    if(inspected.thread!==null)inspected.thread=null;
    else inspected.section=inspected.section==='home'?'pick':'home';
    if(inspected.section==='pick')peekSession=null;
  }else if(Object.hasOwn(phoneApps,action)){
    inspected.section=action;
    if(action==='feed')reelIndex=0;
    inspected.thread=null;
    if(action==='browser')phoneNews();
  }else if(['reelPrev','reelNext'].includes(action)){
    reelIndex=Math.max(0,Math.min(data.posts.slice(0,3).length-1,reelIndex+(action==='reelNext'?1:-1)));
  }else if(action==='reelSound'){
    const video=view.querySelector('#reelStage video');
    if(video)video.muted=!video.muted;
    return;
  }else if(action==='saveReel'&&data.posts[index]){
    const key=reelKey(role,data.posts[index]), saves=state.reelSaves??={};
    saves[key]=!saves[key];save();
  }else if(action==='thread'){
    if(data.chats[index])inspected.thread=index;
  }else if(action==='sync'){
    if(inspected.running.has(role.id))return;
    await syncPhone(role,inspected.section,true);return;
  }else if(action==='news'){
    await phoneNews(true);return;
  }else if(action==='bind'){
    const cards=state.inspectCards??={};
    cards[role.id]=!cards[role.id];
    save();
  }else if(action==='like'&&data.posts[index]){
    const likes=(state.inspectLikes??={})[role.id]??=Object.create(null);
    const caption=data.posts[index].caption;
    Object.defineProperty(likes,caption,{value:likes[caption]!==true,writable:true,configurable:true,enumerable:true});
    save();
  }else if(action==='share'&&data.posts[index]){
    try{await navigator.clipboard.writeText(data.posts[index].caption);inspected.status='已复制动态文字。';}
    catch{inspected.status='无法复制：'+data.posts[index].caption;}
  }else if(action==='image'&&data.photos[index]){
    const photo=data.photos[index], key=phoneImageKey(role.id,photo);
    if(inspected.images.get(key)==='pending')return;
    try{
      inspected.images.set(key,'pending');
      inspected.status='正在生成图片…';
      render();
      inspected.images.set(key,await generateAppImage('Create a realistic casual phone photograph. Image description: '+photo.prompt,undefined,'peek-photo',undefined,{role:role.id}));
      inspected.status='图片已生成。';
    }catch(error){
      inspected.images.delete(key);
      inspected.status=error instanceof TypeError?'生图连接失败，请检查网络及跨域设置。':phoneText(error.message);
    }
  }
  if(phoneActive()&&inspected.role===role.id)render();
}

function submitPhoneSearch(e){
  if(e.target.id==='inspectSearch'){
    e.preventDefault();
    const query=e.target.elements.query.value.trim();
    if(query)window.open(phoneSearch(query),'_blank','noopener,noreferrer');
    return;
  }
}
async function submitInspected(f,data){
  if(f.id==='inspectChatCompose'){
    const text=String(data.get('message')||'').trim();
    const char=state.roles.find(item=>item.id===inspected.role);
    const thread=char&&phoneSnapshot(char).content.chats[inspected.thread];
    if(!text||!thread||!phoneActive()||inspected.section!=='chat')return;
    const key=inspectedThreadKey(char,thread);
    const sent=(state.inspectSent??={})[key]??=[];
    sent.push({who:'char',text,createdAt:Date.now()});
    save();
    render();
    view.querySelector('#inspectMessage')?.focus({preventScroll:true});
    return;
  }
  if(f.dataset.bookNote){
    const passage=String(data.get('passage')||'').trim();
    if(!passage)return;
    const kind=data.get('kind');
    if(f.dataset.busy)return;
    f.dataset.busy='true';
    let text;
    try{
      {
        const char=state.roles.find(item=>item.id===inspected.role);
        if(!char)return;
        const [owner,book]=JSON.parse(f.dataset.bookNote);
        if(owner!==char.id)return;
        const recent=(state.bookNotes?.[f.dataset.bookNote]||[]).slice(-5)
          .filter(note=>typeof note.passage==='string'&&typeof note.text==='string'&&note.passage.length<=16000&&note.text.length<=16000);
        const history=recent.flatMap(note=>[{role:'user',text:note.passage},{role:'assistant',text:note.text}]);
        const worldbook=worldbookContext('book',char.id,[...history.map(m=>m.text),passage],16000);
        text=await requestGlobalText('book-discussion',{current:{text:'Write one brief reading annotation about the supplied passage.'},history,
          persona:characterPersona(char),...(worldbook&&{worldbook}),
          app:{book,excerpt:passage,...textResponseLanguage()}},AbortSignal.timeout(35000),undefined,{role:char.id});
      }
    }catch(error){
      const status=document.createElement('small');status.setAttribute('role','status');status.textContent=textRequestFailure(error);
      f.append(status);return;
    }finally{delete f.dataset.busy;}
    const notes=(state.bookNotes??={})[f.dataset.bookNote]??=[];
    notes.push({kind,passage,text:'批注 · '+text.trim().slice(0,400)});
    save();render();
    view.querySelectorAll('[data-book-note]').forEach(form=>{if(form.dataset.bookNote===f.dataset.bookNote)form.closest('details').open=true;});
    return;
  }
}

function leaveInspection(){
  if(!peekSession)return;
  updatePeekVisit();
  peekSession=null;
  inspected.section='pick';
}

  return {leaveInspection,inspected,phoneText,phoneList,phoneActive,phoneNews,roleAccount,rolePosting,
    inspectPhoneScreen,updatePeekVisit,openPeekPicker,inspectPhoneAction,submitPhoneSearch,
    submitInspected};
}
