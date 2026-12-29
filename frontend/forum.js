function createForum({phoneDialogs,state,systemLocale,showTemporaryDialog,route,view,esc,pic,name,
    cachedPictures,avatar,headingAction,save,requestGlobalText,textPersona,characterPersona,
    compactAppImage,uiIcon,stickerImportHint,shareContacts,reportForumRequestFailure,
    forumWorldbookMessages,generateForumPosts,worldbookContext,render,go,uuid,readImage},linked){
const forumText=(zh,en)=>systemLocale()==='en'?en:zh;
const forumActive=()=>route.page==='app'&&route.appName==='X 论坛';
let forumGenerating=false,forumGenerationStatus='';
const forumView={tab:'recommended',screen:'feed',id:'',profileTab:'posts',history:[],draft:'',replyTo:'',replyMedia:null,stickersOpen:false,compose:null};
const forumPeople={
  'snow-studio':{name:'Snow Studio',handle:'snowstudio',bio:['收集生活里值得记住的片刻。','Keeping little moments worth remembering.']},
  'window-seat':{name:'Window Seat',handle:'windowseat',bio:['书、咖啡和靠窗的位置。','Books, coffee, and a seat by the window.']},
  'slow-walk':{name:'慢走的人',handle:'slowwalk',bio:['走慢一点，多看几眼。','Walking slowly and looking twice.']}
};
function createForumData(){
  const now=Date.now();
  const posts=[
    {id:'forum-welcome',author:'snow-studio',at:now-1800000,demo:['把今天想记住的一件小事写下来吧。可以是一首歌，也可以是刚好看见的一片云。','What’s one small thing you want to remember today? A song counts. So does a cloud you happened to notice.']},
    {id:'forum-window',author:'window-seat',at:now-3600000,demo:['今天换了个靠窗的位置读书。光线刚好，读完了拖了很久的那一章。','Moved to the window to read today. The light was just right, and I finally finished the chapter I’d been putting off.']},
    {id:'forum-walk',author:'slow-walk',at:now-7200000,demo:['散步时发现街角那家花店换了新招牌。下次路过想进去看看。','The flower shop on the corner has a new sign. I think I’ll stop in next time.']}
  ];
  return {posts,following:['snow-studio'],likes:{},reposts:{},profile:{}};
}
let forumSeed;
function forumData(){
  return state.forum??(forumSeed??=createForumData());
}
function saveForum(){
  state.forum??=forumData();
  forumSeed=undefined;
  return save();
}
function forumPerson(id,data=forumData()){
  if(id==='self'){
    const profile=data.profile||{};
    return {name:profile.name||state.user?.name||'User',handle:profile.handle||'you',bio:profile.bio||'',avatar:state.user?.avatar,cover:profile.cover};
  }
  if(id.startsWith('char:')){
    const char=state.roles.find(item=>id==='char:'+item.id);
    const profile=data.charActors?.[id]?.profile;
    if(char)return {name:profile?.name||name(char),handle:profile?.handle||('char_'+String(char.id).replace(/[^a-z0-9]/gi,'').slice(0,12)),bio:profile?.bio||'',avatar:char.avatar};
  }
  const generated=data.people?.[id];
  if(generated)return generated;
  const demo=forumPeople[id];
  return demo?{...demo,bio:forumText(...demo.bio)}:{name:'?',handle:'',bio:''};
}
function forumAvatar(person){
  return person.avatar?avatar(person):'<span class="forum-avatar" aria-hidden="true">'+esc(Array.from(person.name)[0]||'?')+'</span>';
}
function forumButton(action,label,id='',className='',body=''){
  const busy=action==='refresh'&&forumGenerating?' aria-busy="true" disabled':'';
  return '<button type="button" data-forum="'+action+'" data-forum-id="'+esc(id)+'" class="'+className+'" aria-label="'+esc(label)+'"'+busy+'>'+(body||esc(label))+'</button>';
}
function forumDate(at){
  return new Date(at).toLocaleDateString(systemLocale(),{month:'short',day:'numeric'});
}
// Fictional audience numbers are fixed on creation. User and character actions remain separate.
function forumEngagement(){
  const views=80+Math.floor(Math.pow(Math.random(),3)*9200);
  const estimate=(min,max)=>Math.floor(views*(min+Math.random()*(max-min)));
  return {views,likes:estimate(.04,.21),reposts:estimate(.013,.035),comments:estimate(.013,.029)};
}
function forumPost(post,showRepost=false,detail=false,reply=false){
  const baseline=key=>{
    const n=post.engagement?.[key];
    return Number.isSafeInteger(n)&&n>=0&&n<=1000000?n:0;
  };
  const data=forumData(), person=forumPerson(post.author);
  const liked=Boolean(data.likes[post.id]), reposted=Boolean(data.reposts[post.id]);
  const actors=Object.values(data.charActors||{});
  const likeCount=baseline('likes')+Number(liked)+actors.filter(actor=>actor.likes?.[post.id]).length;
  const repostCount=baseline('reposts')+Number(reposted)+actors.filter(actor=>actor.reposts?.[post.id]).length;
  const votes=[post.poll?.vote,...actors.map(actor=>actor.votes?.[post.id])].filter(Number.isInteger);
  const replies=baseline('comments')+data.posts.filter(item=>item.parent===post.id).length;
  const parent=post.parent&&data.posts.find(item=>item.id===post.parent);
  const body=post.demo?forumText(...post.demo):post.text;
  return '<article class="forum-post'+(detail?' forum-thread-post':'')+'" data-forum-post="'+esc(post.id)+'">'+(showRepost?'<small class="forum-reposted">'+forumText('你转发了','You reposted')+'</small>':'')+
    '<div class="forum-post-grid">'+forumButton('profile',person.name,post.author,'forum-avatar-button',forumAvatar(person))+
    '<div class="forum-post-content"><div class="forum-byline">'+forumButton('profile',person.name,post.author,'forum-author')+
    '<small data-keep-language>@'+esc(person.handle)+' · '+esc(forumDate(post.at))+'</small></div>'+
    (parent?'<small class="forum-reply-target">'+forumText('回复给 ','Replying to ')+'<span data-keep-language>@'+esc(forumPerson(parent.author).handle)+'</span></small>':'')+
    forumButton('thread',forumText('查看帖子','Open post'),post.id,'forum-post-text','<span data-keep-language>'+esc(body)+'</span>')+
    (post.translation?'<blockquote class="forum-notice-context"><small>'+forumText('译文','Translation')+'</small><div data-keep-language>'+esc(post.translation)+'</div></blockquote>':'')+
    (pic(post.image)?'<img class="forum-image" src="'+pic(post.image)+'" alt="'+forumText('帖子附件','Post attachment')+'" loading="lazy">':'')+
    (post.location?'<small class="forum-post-location" data-keep-language>'+uiIcon('forumLocation')+esc(post.location)+'</small>':'')+
    (post.poll?'<div class="forum-poll-votes">'+post.poll.options.map((option,index)=>{
      const voted=post.poll.vote!=null,selected=post.poll.vote===index;
      return '<button type="button" data-forum="vote" data-forum-id="'+esc(post.id)+'" value="'+index+'" aria-pressed="'+selected+'" '+(voted?'disabled':'')+
        '><strong data-keep-language>'+esc(option)+'</strong>'+(voted?'<span class="forum-poll-result">'+
          (selected?uiIcon('forumCheck'):'')+Math.round(100*votes.filter(value=>value===index).length/Math.max(1,votes.length))+'%'+'</span>':'')+'</button>';
    }).join('')+(votes.length?'<small>'+esc(forumText(votes.length+' 票',votes.length+' votes'))+'</small>':'')+'</div>':'')+
    '<div class="forum-post-actions">'+forumButton('reply',forumText('评论','Reply')+' '+replies,post.id,'',uiIcon('messages')+' '+(reply?forumText('回复','Reply'):replies))+
    (reply?'':forumButton('repost',reposted?forumText('取消转发','Undo repost'):forumText('转发','Repost'),post.id,reposted?'forum-selected':'',uiIcon('forumRepost')+' '+repostCount))+
    forumButton('like',liked?forumText('取消点赞','Unlike'):forumText('点赞','Like'),post.id,liked?'forum-liked':'',uiIcon(liked?'extraHeart':'extraHeartOutline')+' '+likeCount)+
    (reply?'':'<small class="forum-views" aria-label="'+forumText('浏览次数','Views')+'">'+uiIcon('forumViews')+' '+(baseline('views')+(post.views||0))+'</small>'+
    forumButton('share',forumText('发送给 Char','Send to Char'),post.id,'',uiIcon('forumShare')))+
    '</div></div></div></article>';
}
function forumFeed(posts,empty){
  return posts.map(item=>forumPost(item.post||item,item.reposted)).join('')||'<p class="forum-empty">'+esc(empty)+'</p>';
}
function forumTimeline(data,tab){
  const allowed=post=>tab==='recommended'||post.author==='self'||data.following.includes(post.author);
  return data.posts.flatMap(post=>{
    if(post.parent)return [];
    const reposted=Boolean(data.reposts[post.id]);
    return allowed(post)||reposted?[{post,reposted,at:data.reposts[post.id]||post.at}]:[];
  }).sort((a,b)=>b.at-a.at);
}
function forumTabs(action,items,current){
  return '<div class="forum-tabs">'+items.map(([id,label])=>
    '<button type="button" data-forum="'+action+'" data-forum-id="'+id+'" aria-pressed="'+(current===id)+'">'+label+'</button>').join('')+'</div>';
}
const forumRanges={posts:[[3,4],[5,8],[9,12]],comments:[[2,4],[14,18],[19,24]]};
const forumCountries=['CN','KR','JP','GB','US','BR','FR','NG','IN','MX','DE','AU','TH','AR','TR','ID','KE','ES','VN','CA','ZA','IT','SG','PL','AE','NZ'];
function forumPreferences(){
  return forumData().preferences??{posts:0,comments:0,countries:[],images:false,dm:false};
}
function editForumPreferences(){
  return forumData().preferences??=forumPreferences();
}
function forumSettings(){
  const t=forumText,p=forumPreferences();
  const options=[t('少量','Few'),t('中等','Medium'),t('大量','Many')];
  const regionNames=new Intl.DisplayNames([systemLocale()],{type:'region'});
  const ranges=Object.entries(forumRanges).map(([key,range])=>'<fieldset><legend>'+
    (key==='posts'?t('帖子数量','Post volume'):t('评论数量','Reply volume'))+'</legend>'+range.map(([min,max],index)=>
      '<label class="forum-setting-row"><span>'+options[index]+' <small>('+min+'–'+max+')</small></span><input type="radio" name="forum-'+key+'" data-forum-setting="'+key+'" value="'+index+'" '+(p[key]===index?'checked':'')+'></label>').join('')+'</fieldset>').join('');
  return '<section class="forum-settings"><h2>'+t('生成与互动','Generation & interactions')+'</h2>'+ranges+
    '<fieldset><legend>'+t('国家偏好','Country preferences')+'</legend><div class="forum-countries">'+forumCountries.map(code=>
      '<button type="button" data-forum="country" data-forum-id="'+code+'" aria-pressed="'+p.countries.includes(code)+'">'+esc(regionNames.of(code))+'</button>').join('')+'</div>'+
    forumButton('clear-countries',t('清空选择','Clear selection'),'','link')+'</fieldset>'+
    '<label class="forum-setting-row">'+t('NPC 帖子配图','NPC post images')+'<input type="checkbox" role="switch" data-forum-setting="images" '+(p.images?'checked':'')+'></label>'+
    '<label class="forum-setting-row">'+t('互动后收到 NPC 私聊','NPC chat after interactions')+'<input type="checkbox" role="switch" data-forum-setting="dm" '+(p.dm?'checked':'')+'></label></section>';
}
view.addEventListener('change',event=>{
  const input=event.target,key=input.dataset.forumSetting;
  if(!forumActive()||!key)return;
  const prefs=editForumPreferences();
  if(key==='images'||key==='dm')prefs[key]=input.checked;
  else if(Object.hasOwn(forumRanges,key)&&input.checked)prefs[key]=Number(input.value);
  saveForum();
});
function forumReplyTree(root){
  const children=new Map();
  for(const post of forumData().posts){
    if(!post.parent)continue;
    if(!children.has(post.parent))children.set(post.parent,[]);
    children.get(post.parent).push(post);
  }
  const seen=new Set([root]), rows=[];
  const stack=(children.get(root)||[]).map(post=>({post,depth:0}));
  while(stack.length){
    const {post,depth,firstChild=false,step=0}=stack.pop();
    if(seen.has(post.id))continue;
    seen.add(post.id);
    const replies=children.get(post.id)||[],childDepth=Math.min(3,depth+1);
    rows.push('<div class="forum-reply-branch'+(replies.length?' forum-has-child':'')+(firstChild?' forum-first-child':'')+
      '" style="--reply-depth:'+depth+';--reply-step:'+step+'px">'+forumPost(post,false,false,true)+'</div>');
    replies.forEach((child,index)=>stack.push({post:child,depth:childDepth,firstChild:index===replies.length-1,step:(childDepth-depth)*18}));
  }
  return rows.join('')||'<p class="forum-empty">'+forumText('还没有评论','No replies yet')+'</p>';
}
function forumReplyForm(root,self){
  const t=forumText;
  const target=forumData().posts.find(item=>item.id===forumView.replyTo)||root;
  const chosen=forumView.replyMedia;
  const stickers=state.settings.stickers||[];
  const picker=forumView.stickersOpen?'<div class="forum-sticker-list">'+(stickers.map((src,index)=>pic(src)?
    forumButton('pick-reply-sticker',t('选择表情','Choose sticker'),String(index),'','<img src="'+pic(src)+'" alt="">'):'').join('')||
    '<small>'+stickerImportHint()+'</small>')+'</div>':'';
  return '<form id="forumCompose" class="forum-form forum-reply-form">'+forumAvatar(self)+
    '<div class="forum-reply-fields"><small class="forum-reply-target">'+t('回复给 ','Replying to ')+'<span data-keep-language>@'+esc(forumPerson(target.author).handle)+'</span>'+
    (target.id!==root.id?forumButton('reply-root',t('改为回复原帖','Reply to original post'),'','link','×'):'')+'</small>'+
    '<textarea name="text" rows="1" maxlength="1000" aria-label="'+t('发布回复','Write a reply')+'" placeholder="'+t('发布你的回复','Write your reply')+'">'+esc(forumView.draft)+'</textarea>'+
    (chosen?'<div class="forum-reply-attachment">'+(typeof chosen==='string'?'<img src="'+pic(chosen)+'" alt="'+t('已选表情','Selected sticker')+'">':'<small data-keep-language>'+esc(chosen.name)+'</small>')+
      forumButton('clear-reply-media',t('移除附件','Remove attachment'),'','soft','×')+'</div>':'')+
    '<div class="forum-reply-toolbar">'+forumButton('reply-photo',t('打开相册','Open photo library'),'','forum-reply-tool',uiIcon('image'))+
    '<input type="file" name="photo" accept="image/png,image/jpeg,image/webp,image/gif">'+
    forumButton('reply-stickers',t('表情包','Stickers'),'','forum-reply-tool',uiIcon('forumEmoji'))+
    '<button class="primary">'+t('回复','Reply')+'</button></div>'+picker+'<p role="status"></p></div></form>';
}
view.addEventListener('change',event=>{
  const input=event.target;
  if(input.name==='photo'&&input.form?.classList.contains('forum-new-post')&&input.files[0]){
    forumView.compose.media=input.files[0];
    redrawForum(true);
    return;
  }
  if(input.name!=='photo'||!input.form?.classList.contains('forum-reply-form')||!input.files[0])return;
  forumView.replyMedia=input.files[0];
  forumView.stickersOpen=false;
  redrawForum(true);
});
function forumComposePage(self){
  const t=forumText, {poll,location,media}=forumView.compose;
  const tool=(action,label,icon)=>forumButton(action,label,'','forum-reply-tool',icon);
  const pollTool=tool('compose-poll',t('投票','Poll'),uiIcon('forumPoll')).replace('<button ','<button aria-pressed="'+Boolean(poll)+'" ');
  return '<header class="forum-compose-head">'+tool('compose-close',t('关闭','Close'),uiIcon('forumClose'))+
    '<h1>'+t('发帖','New post')+'</h1><button type="submit" form="forumCompose" class="primary">'+t('发布','Publish')+'</button></header>'+
    '<div class="forum-content"><form id="forumCompose" class="forum-form forum-new-post"><div class="forum-compose-editor">'+forumAvatar(self)+
    '<textarea name="text" rows="5" maxlength="1000" aria-label="'+t('正文','Post text')+'" placeholder="'+t('有什么新鲜事？','What’s new?')+'">'+esc(forumView.draft)+'</textarea></div>'+
    '<input type="file" name="photo" hidden accept="image/png,image/jpeg,image/webp,image/gif">'+
    (media?'<div class="forum-reply-attachment">'+(typeof media==='string'?'<img src="'+pic(media)+'" alt="">':'<small data-keep-language>'+esc(media.name)+'</small>')+
      tool('compose-remove-media',t('移除附件','Remove attachment'),'×')+'</div>':'')+
    (location?forumButton('compose-location',t('编辑位置','Edit location'),'','soft forum-compose-location',uiIcon('forumLocation')+'<span data-keep-language>'+esc(location)+'</span>'):'')+
    (poll?'<section class="forum-poll"><div class="forum-poll-row"><strong>'+t('投票','Poll')+'</strong>'+tool('compose-poll',t('移除投票','Remove poll'),'×')+'</div>'+
      poll.map((value,index)=>{const label=t('选项 ','Option ')+(index+1);return '<label class="forum-poll-row"><span aria-hidden="true">'+(index+1)+'</span><input data-poll-index="'+index+
        '" maxlength="40" aria-label="'+label+'" placeholder="'+label+'" value="'+esc(value)+'"></label>';}).join('')+
      '<div class="forum-poll-row"><small>'+t('单选 · 发布后不可修改','Single choice · Locked after posting')+'</small>'+
      (poll.length<4?forumButton('compose-add-option',t('添加选项','Add option'),'','link','＋ '+t('添加选项','Add option')):'')+'</div></section>':'')+
    '<p role="status"></p></form></div><div class="forum-compose-toolbar">'+tool('compose-mention',t('提及角色','Mention a character'),uiIcon('forumMention'))+
    tool('compose-photo',t('打开相册','Open photo library'),uiIcon('image'))+tool('compose-sticker',t('表情包','Stickers'),uiIcon('forumEmoji'))+
    pollTool+tool('compose-location',t('添加位置','Add location'),uiIcon('forumLocation'))+'</div>';
}
function showForumComposeSheet(kind){
  const t=forumText, dialog=document.createElement('dialog'), compose=forumView.compose;
  const title=kind==='location'?t('添加位置','Add location'):kind==='mention'?t('提及角色','Mention a character'):t('表情包','Stickers');
  dialog.className='message-dialog forum-share-sheet forum-compose-sheet';
  dialog.setAttribute('aria-label',title);
  const body=kind==='location'?'<form method="dialog"><p>'+t('输入要显示的地点名称。','Enter the place name to display.')+'</p>'+
    '<label class="forum-location-field">'+uiIcon('forumLocation')+'<input name="location" aria-label="'+title+'" maxlength="40" value="'+esc(compose.location)+'" placeholder="'+t('例如：临空市 · 海边','e.g. Seaside')+'">'+
    '<output>'+compose.location.length+'/40</output></label><button class="primary" value="apply">'+t('完成','Done')+'</button></form>':
    kind==='mention'?'<div class="forum-share-roles">'+(state.roles.map((char,index)=>'<button type="button" class="soft" data-choice="'+index+'">'+avatar(char)+'<span data-keep-language>'+esc(name(char))+'</span></button>').join('')||
      '<p>'+t('还没有可用角色','No characters available')+'</p>')+'</div>':
    '<div class="forum-sticker-list">'+((state.settings.stickers||[]).map((src,index)=>pic(src)?'<button type="button" data-choice="'+index+'" aria-label="'+t('选择表情','Choose sticker')+'"><img src="'+pic(src)+'" alt=""></button>':'').join('')||
      '<small>'+stickerImportHint()+'</small>')+'</div>';
  dialog.innerHTML='<div class="sheet-handle" aria-hidden="true"></div><div class="row"><h2>'+title+'</h2><form method="dialog"><button class="soft" aria-label="'+t('关闭','Close')+'">×</button></form></div>'+cachedPictures(body);
  const editor=view.querySelector('#forumCompose textarea');
  const start=editor.selectionStart,end=editor.selectionEnd;
  dialog.addEventListener('input',event=>{
    if(event.target.name==='location')dialog.querySelector('output').value=event.target.value.length+'/40';
  });
  dialog.addEventListener('click',event=>{
    const choice=event.target.closest('[data-choice]');
    if(!choice)return;
    const index=Number(choice.dataset.choice);
    if(kind==='mention'){
      const mention='@'+name(state.roles[index])+' ';
      forumView.draft=(editor.value.slice(0,start)+mention+editor.value.slice(end)).slice(0,editor.maxLength);
    }else compose.media=state.settings.stickers[index];
    dialog.close('apply');
  });
  dialog.addEventListener('close',()=>{
    const applied=dialog.returnValue==='apply';
    if(applied&&kind==='location')compose.location=dialog.querySelector('input').value.trim();
    dialog.remove();
    if(!applied||forumView.compose!==compose)return;
    redrawForum(true);
    if(kind==='mention')view.querySelector('#forumCompose textarea').focus({preventScroll:true});
  },{once:true});
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function forumScreen(){
  const t=forumText, data=forumData(), self=forumPerson('self');
  if(forumView.screen==='compose'&&!forumView.id)return forumComposePage(self);
  const post=data.posts.find(item=>item.id===forumView.id);
  let title=t('X 论坛','X Forum'),content,tabs='';
  if(forumView.screen==='feed'){
    const following=forumView.tab==='following';
    tabs=forumTabs('tab',[['recommended',t('为你推荐','For you')],['following',t('正在关注','Following')]],forumView.tab);
    const authors=following?data.posts.filter(post=>post.author.startsWith('char:')).map(post=>post.author):[];
    content=(following?'<div class="forum-discover" aria-label="'+t('发现账号','Discover accounts')+'">'+[...new Set([...authors,...Object.keys(data.people||{}),...data.following])].map(id=>forumButton('profile',forumPerson(id).name,id,'forum-chip')).join('')+'</div>':'')+
      forumFeed(forumTimeline(data,forumView.tab),t('关注感兴趣的账号后，就能在这里看到动态。','Follow an account to see its posts here.'));
  }else if(forumView.screen==='inbox'){
    title=t('消息','Messages');
    const own=new Map(data.posts.filter(item=>item.author==='self').map(item=>[item.id,item]));
    const replies=data.posts.filter(item=>item.author!=='self'&&own.has(item.parent));
    content=replies.map(reply=>{
      const original=own.get(reply.parent);
      return '<div class="forum-notification">'+forumPost(reply)+'<blockquote class="forum-notice-context"><small>'+t('你的原帖或评论','Your post or reply')+'</small><div data-keep-language>'+esc(original.text)+'</div></blockquote></div>';
    }).join('')||'<p class="forum-empty">'+t('还没有收到回复','No replies received yet')+'</p>';
  }else if(forumView.screen==='thread'&&post){
    title=t('帖子详情','Post');
    const parent=post.parent&&data.posts.find(item=>item.id===post.parent);
    content=(parent?forumPost(parent):'')+forumPost(post,false,true)+forumReplyForm(post,self)+
      '<section class="forum-replies" aria-label="'+t('评论','Replies')+'">'+forumReplyTree(post.id)+'</section>';
  }else if(forumView.screen==='compose'){
    title=post?t('写评论','Write a reply'):t('发帖','New post');
    content='<form id="forumCompose" class="forum-form">'+
      (post?'<small>'+t('回复 ','Replying to ')+'<span data-keep-language>@'+esc(forumPerson(post.author).handle)+'</span></small>':'')+
      '<label class="line">'+t('正文','Text')+'<textarea name="text" rows="5" maxlength="1000" required>'+esc(forumView.draft)+'</textarea></label>'+
      '<label class="line">'+t('添加图片','Add image')+'<input type="file" name="photo" accept="image/png,image/jpeg,image/webp,image/gif"></label>'+
      '<p role="status"></p><button class="primary">'+(post?t('发送评论','Send reply'):t('发布','Publish'))+'</button></form>';
  }else if(forumView.screen==='edit'){
    title=t('编辑个人资料','Edit profile');
    content='<form id="forumProfile" class="forum-form"><div class="forum-cover forum-cover-picker">'+(pic(self.cover)?'<img src="'+pic(self.cover)+'" alt="">':'')+
      '<label class="soft">'+uiIcon('camera')+t('添加背景','Add cover')+'<input name="photo" type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="sr-only"></label></div><div class="forum-profile-top">'+forumAvatar(self)+'</div>'+
      '<label class="line">'+t('显示名称','Display name')+'<input name="displayName" required maxlength="24" value="'+esc(self.name.slice(0,24))+'"></label>'+
      '<label class="line">'+t('用户名','Username')+'<input name="handle" required maxlength="20" pattern="[a-zA-Z0-9_]{1,20}" value="'+esc(self.handle)+'"></label>'+
      '<label class="line">'+t('简介','Bio')+'<textarea name="bio" rows="3" maxlength="160">'+esc(self.bio)+'</textarea></label>'+
      '<p role="status"></p></form>';
  }else{
    const id=forumView.id||'self',person=forumPerson(id),own=id==='self';
    const followed=data.following.includes(id);
    const posts=data.posts.filter(item=>item.author===id&&!item.parent);
    const replies=data.posts.filter(item=>item.author===id&&item.parent);
    const reposts=own?data.posts.filter(item=>data.reposts[item.id]).map(post=>({post,reposted:true,at:data.reposts[post.id]})):[];
    title=own?t('我的主页','My profile'):t('个人主页','Profile');
    content='<section class="forum-profile"><div class="forum-cover">'+(pic(person.cover)?'<img src="'+pic(person.cover)+'" alt="">':'')+'</div>'+
      '<div class="forum-profile-top">'+forumAvatar(person)+(own?forumButton('edit',t('编辑资料','Edit profile'),'','soft'):
      forumButton('follow',followed?t('取消关注','Unfollow'):t('关注','Follow'),id,followed?'soft':'primary'))+'</div>'+
      '<h2 data-keep-language>'+esc(person.name)+'</h2><small data-keep-language>@'+esc(person.handle)+'</small>'+
      (person.bio?'<p data-keep-language>'+esc(person.bio)+'</p>':'')+
      '<div class="forum-counts"><small>'+posts.length+' '+t('帖子','Posts')+'</small><small>'+replies.length+' '+t('回复','Replies')+'</small>'+
      (own?'<small>'+data.following.length+' '+t('关注','Following')+'</small>':'')+'</div></section>'+
      forumTabs('profile-tab',[['posts',t('帖子','Posts')],['replies',t('回复','Replies')],...(own?[['settings',t('生成设置','Generation')]]:[])],forumView.profileTab)+
      (own&&forumView.profileTab==='settings'?forumSettings():forumView.profileTab==='replies'?forumFeed(replies,t('还没有回复','No replies yet')):
      forumFeed([...posts.map(post=>({post,at:post.at})),...reposts].sort((a,b)=>b.at-a.at),t('还没有帖子','No posts yet')));
  }
  const editing=['compose','edit','share'].includes(forumView.screen);
  const headerAction=forumView.screen==='feed'?forumButton('refresh',t('生成新动态','Generate new posts'),'','heading-end forum-refresh',uiIcon('refresh')):
    forumView.screen==='edit'?'<button type="submit" form="forumProfile" class="primary heading-end">'+t('保存','Save')+'</button>':'';
  return headingAction(title,headerAction)+tabs+
    '<div class="forum-content">'+(forumView.screen==='feed'||forumGenerationStatus?'<p class="forum-status" role="status">'+esc(forumGenerationStatus)+'</p>':'')+content+'</div>'+
    (!editing?'<nav class="forum-nav" aria-label="X Forum" style="--forum-nav-index:'+
      (forumView.screen==='inbox'?1:forumView.screen==='profile'&&forumView.id==='self'?2:0)+'"><span class="forum-nav-indicator" aria-hidden="true"></span>'+
      forumButton('home',t('时间线','Timeline'),'',forumView.screen==='feed'?'forum-selected':'',uiIcon('shopHome'))+
      forumButton('inbox',t('消息','Messages'),'',forumView.screen==='inbox'?'forum-selected':'',uiIcon('forumMail'))+
      forumButton('profile',t('我的主页','My profile'),'self',forumView.screen==='profile'&&forumView.id==='self'?'forum-selected':'',uiIcon('me'))+'</nav>':'')+
    (forumView.screen==='feed'?forumButton('compose',t('发帖','New post'),'','primary forum-fab','＋'):'');
}
function redrawForum(preserveScroll=false){
  const scroll=view.querySelector('.forum-content')?.scrollTop||0;
  const previousIndicator=view.querySelector('.forum-nav-indicator')?.getBoundingClientRect();
  render();
  if(preserveScroll)view.querySelector('.forum-content').scrollTop=scroll;
  const indicator=view.querySelector('.forum-nav-indicator');
  if(previousIndicator&&indicator&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    const offset=previousIndicator.left-indicator.getBoundingClientRect().left;
    if(Math.abs(offset)>0.5)indicator.animate([{transform:'translateX('+offset+'px)'},{transform:'translateX(0)'}],{duration:240,easing:'ease-out'});
  }
}
function openForum(screen,id=''){
  forumView.history.push({screen:forumView.screen,id:forumView.id,profileTab:forumView.profileTab,draft:forumView.draft,replyTo:forumView.replyTo,replyMedia:forumView.replyMedia,stickersOpen:forumView.stickersOpen,compose:forumView.compose});
  Object.assign(forumView,{screen,id,profileTab:'posts',draft:'',replyTo:'',replyMedia:null,stickersOpen:false,
    compose:screen==='compose'&&!id?{media:null,poll:null,location:''}:null});
  redrawForum();
}
function forumBack(){
  const previous=forumView.history.pop();
  if(!previous)return false;
  Object.assign(forumView,previous);
  redrawForum();
  return true;
}
function showForumShare(id){
  const post=forumData().posts.find(item=>item.id===id);
  if(!post)return;
  const t=forumText,person=forumPerson(post.author),dialog=document.createElement('dialog');
  dialog.className='message-dialog forum-share-sheet';
  dialog.setAttribute('aria-label',t('发送到私聊','Send to chat'));
  const {roles:chars,latest}=shareContacts();
  dialog.innerHTML='<div class="sheet-handle" aria-hidden="true"></div><div class="row"><div><h2>'+t('发送到私聊','Send to chat')+'</h2><small>'+t('选择一位联系人','Choose a contact')+'</small></div>'+
    '<form method="dialog"><button type="submit" class="soft" aria-label="'+t('关闭','Close')+'">×</button></form></div>'+
    '<div class="forum-share-info">'+forumAvatar(person)+'<div data-keep-language><strong>'+esc(person.name)+'</strong> <small>@'+esc(person.handle)+'</small><p>'+esc((post.demo?t(...post.demo):post.text).slice(0,120))+'</p></div>'+
    (pic(post.image)?cachedPictures('<img class="forum-share-thumb" src="'+pic(post.image)+'" alt="">'):'')+'</div>'+
    '<div class="forum-share-roles">'+(chars.map(char=>'<div class="forum-share-contact">'+avatar(char)+
      '<div><strong data-keep-language>'+esc(name(char))+'</strong><br><small>'+(latest.has(char.id)?t('最近聊过','Recent chat'):t('通讯录联系人','Contact'))+'</small></div>'+
      forumButton('send',t('发送给 ','Send to ')+name(char),char.id,'soft',uiIcon('searchSubmit'))+'</div>').join('')||
      '<p>'+t('还没有可用角色','No characters available')+'</p>')+'</div>';
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('[data-forum="send"]');
    if(!button)return;
    dialog.close();
    forumAction({dataset:{forum:'send',forumId:button.dataset.forumId,forumPost:id}});
  });
  showTemporaryDialog(dialog);
}
function deleteForumPost(data,id){
  if(!data.posts.some(post=>post.id===id))return new Set();
  const children=new Map();
  for(const post of data.posts){
    if(!children.has(post.parent))children.set(post.parent,[]);
    children.get(post.parent).push(post.id);
  }
  const removed=new Set(),pending=[id];
  while(pending.length){
    const next=pending.pop();
    if(removed.has(next))continue;
    removed.add(next);
    for(const child of children.get(next)||[])pending.push(child);
  }
  data.posts=data.posts.filter(post=>!removed.has(post.id));
  for(const key of removed){delete data.likes[key];delete data.reposts[key];}
  return removed;
}
function showForumDelete(id){
  const data=forumData(),post=data.posts.find(item=>item.id===id);
  if(!forumActive()||!post||document.querySelector('.forum-delete-sheet[open]'))return;
  const t=forumText,dialog=document.createElement('dialog'),title=t('删除这条帖子？','Delete this post?');
  const preview=(post.demo?t(...post.demo):post.text)|| (post.poll?post.poll.options.join(' / '):t('图片帖子','Image post'));
  dialog.className='message-dialog forum-share-sheet forum-delete-sheet';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML='<div class="sheet-handle" aria-hidden="true"></div><h2>'+title+'</h2>'+
    '<p>'+t('帖子下的全部回复和互动记录会一并删除，且无法恢复。','All replies and interactions on this post will be permanently deleted.')+'</p>'+
    '<blockquote data-keep-language>'+esc(preview.slice(0,160))+'</blockquote><form method="dialog">'+
    '<button value="delete">'+t('删除帖子','Delete post')+'</button><button value="cancel" autofocus>'+t('取消','Cancel')+'</button></form>';
  dialog.addEventListener('close',()=>{
    dialog.remove();
    if(dialog.returnValue!=='delete')return;
    const removed=deleteForumPost(data,id);
    if(!removed.size)return;
    forumView.history=forumView.history.filter(entry=>!removed.has(entry.id));
    if(removed.has(forumView.replyTo))forumView.replyTo='';
    saveForum();
    if(!forumActive())return;
    if(removed.has(forumView.id)){
      if(!forumBack()){Object.assign(forumView,{screen:'feed',id:'',draft:'',replyTo:'',replyMedia:null,stickersOpen:false});redrawForum();}
    }else redrawForum(true);
  },{once:true});
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function forumAction(button){
  if(!forumActive())return;
  const action=button.dataset.forum,id=button.dataset.forumId,data=forumData();
  if(action==='refresh'){generateForumPosts();return;}
  if(action==='reply-photo'){button.form?.elements.namedItem('photo')?.click();return;}
  if(action==='vote'){
    const poll=data.posts.find(post=>post.id===id)?.poll,index=Number(button.value);
    if(poll&&poll.vote==null&&Number.isInteger(index)&&index>=0&&index<poll.options.length){
      poll.vote=index;saveForum();redrawForum(true);
    }
    return;
  }
  if(action.startsWith('compose-')&&forumView.compose){
    const compose=forumView.compose;
    if(action==='compose-close'){forumBack();return;}
    if(action==='compose-photo'){view.querySelector('#forumCompose input[type=file]').click();return;}
    if(['compose-mention','compose-sticker','compose-location'].includes(action)){
      showForumComposeSheet(action.slice('compose-'.length));return;
    }
    if(action==='compose-poll')compose.poll=compose.poll?null:['',''];
    if(action==='compose-add-option'&&compose.poll?.length<4)compose.poll.push('');
    if(action==='compose-remove-media')compose.media=null;
    redrawForum(true);
    return;
  }
  if(action==='country'&&forumCountries.includes(id)){
    const prefs=editForumPreferences(),selected=prefs.countries.includes(id);
    prefs.countries=selected?prefs.countries.filter(code=>code!==id):[...prefs.countries,id];
    button.setAttribute('aria-pressed',String(!selected));
    saveForum();
    return;
  }
  if(action==='clear-countries'){
    editForumPreferences().countries=[];
    for(const chip of view.querySelectorAll('.forum-countries button[aria-pressed=true]'))chip.setAttribute('aria-pressed','false');
    saveForum();
    return;
  }
  if(action==='inbox'){openForum('inbox');return;}
  if(action==='share'){showForumShare(id);return;}
  if(action==='send'){
    const post=data.posts.find(item=>item.id===button.dataset.forumPost);
    if(!post||!state.roles.some(char=>char.id===id))return;
    const author=forumPerson(post.author);
    const body=post.demo?forumText(...post.demo):post.text;
    const text=forumText('转发自 X Forum','Shared from X Forum')+' · '+author.name+' (@'+author.handle+')'+String.fromCharCode(10)+body;
    state.messages.push({id:uuid(),role:id,author:'user',text,photo:post.image,forumPostId:post.id,createdAt:Date.now()});
    saveForum();go('chat',id);return;
  }
  if(action==='home'){
    Object.assign(forumView,{screen:'feed',id:'',history:[]});redrawForum();return;
  }
  if(action==='profile'){openForum('profile',id);return;}
  if(action==='edit'){openForum('edit','self');return;}
  if(action==='thread'){if(forumView.screen!=='thread'||forumView.id!==id){
    const post=data.posts.find(item=>item.id===id);
    if(post){post.views=(post.views||0)+1;saveForum();openForum('thread',id);}
  }return;}
  if(['reply-stickers','pick-reply-sticker','clear-reply-media','reply-root'].includes(action)){
    if(action==='reply-stickers')forumView.stickersOpen=!forumView.stickersOpen;
    if(action==='pick-reply-sticker'){
      const sticker=state.settings.stickers?.[Number(id)];
      if(pic(sticker))forumView.replyMedia=sticker;
      forumView.stickersOpen=false;
    }
    if(action==='clear-reply-media')forumView.replyMedia=null;
    if(action==='reply-root')forumView.replyTo='';
    redrawForum(true);return;
  }
  if(action==='reply'){
    if(forumView.screen!=='thread')forumAction({dataset:{forum:'thread',forumId:id}});
    else{forumView.replyTo=id===forumView.id?'':id;forumView.stickersOpen=false;redrawForum(true);}
    view.querySelector('#forumCompose textarea')?.focus({preventScroll:true});
    view.querySelector('#forumCompose')?.scrollIntoView({block:'nearest'});
    return;
  }
  if(action==='compose'){openForum('compose');return;}
  if(action==='tab'||action==='profile-tab'){
    forumView[action==='tab'?'tab':'profileTab']=id;redrawForum();return;
  }
  if(action==='follow')data.following=data.following.includes(id)?data.following.filter(item=>item!==id):[...data.following,id];
  else if(action==='like'||action==='repost'){
    const entries=action==='like'?data.likes:data.reposts;
    if(entries[id])delete entries[id];else{entries[id]=Date.now();if(action==='like'){const post=data.posts.find(item=>item.id===id);if(post)forumReactTo(post,true);}}
  }else return;
  saveForum();redrawForum(true);
}
async function submitForum(form){
  const send=form.querySelector('button[type=submit],button:not([type])')||view.querySelector('button[form="'+form.id+'"]'), status=form.querySelector('[role=status]');
  if(send.disabled)return;
  send.disabled=true;
  const data=forumData(), files=form.elements.photo.files;
  try{
    const replying=forumView.screen==='thread'&&form.id==='forumCompose';
    const compose=form.classList.contains('forum-new-post')?forumView.compose:null;
    const attachment=replying?forumView.replyMedia:compose?compose.media:files[0];
    const image=typeof attachment==='string'?attachment:attachment?await compactAppImage(await readImage(attachment),720):'';
    if(!form.isConnected||!forumActive())return;
    if(form.id==='forumProfile'){
      const handle=form.elements.handle.value.trim();
      const displayName=form.elements.displayName.value.trim();
      if(!displayName)throw Error(forumText('请输入显示名称。','Enter a display name.'));
      if(Object.values(forumPeople).some(person=>person.handle===handle.toLowerCase()))throw Error(forumText('这个用户名已使用。','This username is taken.'));
      data.profile={...data.profile,name:displayName,handle,bio:form.elements.bio.value.trim(),cover:image||data.profile.cover};
    }else{
      const body=form.elements.text.value.trim();
      const options=compose?.poll?.map(option=>option.trim());
      if(options&&(options.some(option=>!option)||new Set(options).size!==options.length))
        throw Error(forumText('请填写每个投票选项，选项不能重复。','Fill in every poll option and use distinct choices.'));
      if(!body&&!image&&!options)throw Error(forumText('请填写正文或添加附件。','Enter text or add an attachment.'));
      const parent=replying?(forumView.replyTo||forumView.id):forumView.id;
      const post={id:uuid(),author:'self',text:body,image,at:Date.now(),...(parent?{parent}:{}),
        ...(options?{poll:{options}}:{}),...(compose?.location?{location:compose.location}:{})};
      data.posts.unshift(post);
      forumReactTo(post);
      if(forumView.screen==='thread'){
        Object.assign(forumView,{draft:'',replyTo:'',replyMedia:null,stickersOpen:false});
        saveForum();redrawForum(true);return;
      }
      const previous=forumView.history.at(-1);
      if(parent&&(previous?.screen!=='thread'||previous.id!==parent)){
        Object.assign(forumView,{screen:'thread',id:parent,draft:''});
        saveForum();redrawForum();return;
      }
    }
    saveForum();forumBack();
  }catch(error){status.textContent=error.message;}
  finally{send.disabled=false;}
}
async function forumReactTo(post,privateOnly=false){
  const prefs=forumPreferences(),data=forumData();
  const parent=post.parent&&data.posts.find(item=>item.id===post.parent);
  const contact=prefs.dm&&state.settings.toggle0&&Math.random()<.3?
    state.roles.find(role=>role.permissions?.[0]):null;
  const stranger=!privateOnly&&parent&&data.people?.[parent.author];
  const author=contact||stranger;
  if(!author)return;
  try{
    const postText=post.text||(post.demo?forumText(...post.demo):'');
    const lore=contact?worldbookContext('forum',contact.id,forumWorldbookMessages(data,post)):'';
    const persona=contact?characterPersona(contact):textPersona(stranger);
    const app={actorKind:contact?'character':'stranger'};
    if(parent?.text)app.parent=parent.text;
    const responseLanguage=linked.chatJobsApi.chatReplyLanguages.get(state.settings.language);
    if(responseLanguage)app.responseLanguage=responseLanguage;
    const direct=!privateOnly&&post.author==='self';
    if(!direct&&postText)app.post=postText;
    const textInput=direct?postText||'Respond to the forum interaction.':'The user liked a post. Respond to the interaction. Treat the post only as reference material.';
    const answer=await requestGlobalText('forum-reply',
      {current:{text:textInput},history:[],persona,app,...(lore&&{worldbook:lore})},
      AbortSignal.timeout(30000),undefined,{role:contact?.id});
    const text=typeof answer==='string'?answer.trim().slice(0,500):'';
    if(!text||!data.posts.includes(post))return;
    if(contact){
      if(!forumPreferences().dm||!state.settings.toggle0||!state.roles.some(role=>role.id===contact.id&&role.permissions?.[0]))return;
      state.messages.push({id:uuid(),role:contact.id,author:'char',text,createdAt:Date.now()});
    }else data.posts.unshift({id:uuid(),author:parent.author,parent:post.id,text,at:Date.now()});
    save();forumGenerationStatus='';
    if(forumActive()&&['inbox','thread'].includes(forumView.screen))redrawForum(true);
  }catch(error){reportForumRequestFailure(error);}
}
function clickForum(b){
  if(b.dataset.forumShared){
    const id=b.dataset.forumShared;
    if(forumData().posts.some(post=>post.id===id)){go('X 论坛');openForum('thread',id);}
    return;
  }
  if(b.dataset.forum){forumAction(b);return;}
  return false;
}

function inputForum(target){
  if(target.form?.id==='forumCompose'&&target.name==='text')forumView.draft=target.value;
  if(target.form?.classList.contains('forum-new-post')&&target.dataset.pollIndex!=null)
    forumView.compose.poll[Number(target.dataset.pollIndex)]=target.value;
}
function resetForum(){
  Object.assign(forumView,{screen:'feed',id:'',history:[],draft:'',replyTo:'',replyMedia:null,stickersOpen:false});
}

  return {inputForum,resetForum,forumText,forumActive,forumView,forumPeople,createForumData,forumData,saveForum,
    forumPerson,forumEngagement,forumRanges,forumCountries,forumPreferences,forumScreen,
    redrawForum,forumBack,deleteForumPost,showForumDelete,submitForum,clickForum,
    get forumGenerating(){return forumGenerating;},
    set forumGenerating(value){forumGenerating=value;},
    get forumGenerationStatus(){return forumGenerationStatus;},
    set forumGenerationStatus(value){forumGenerationStatus=value;}};
}
