function createMoments({state,systemLocale,route,discardParent,view,esc,pic,role,name,avatar,backIcon,messages,
    eligibleChatContext,save,saveManualEntry,desktopChar,field,requestGlobalText,textPersona,
    textResponseLanguage,textRequestFailure,characterPersona,generateAppImage,uiIcon,render,
    openPage,uuid,readImage,showMomentPhoto}){
const audiences={public:'公开',private:'私密',partial:'部分可见'};
function canViewMoment(post,roleId){
  if(!roleId||post.author===roleId)return true;
  if(post.visibility==='private')return false;
  return post.visibility!=='partial'||(post.audience||[]).includes(roleId);
}
function composeMoment(){
  const people=state.roles.map(role=>'<label class="audience-choice"><input type="checkbox" name="friend" value="'+esc(role.id)+'">'+esc(name(role))+'</label>').join('');
  return '<form id="postForm" class="moment-composer"><div class="row compose-heading"><button type="button" class="soft" data-action="back">取消</button><h1>发布动态</h1><button class="primary">发表</button></div>'+
    '<textarea name="text" placeholder="这一刻的想法…" aria-label="动态正文" required></textarea>'+
    '<div class="row" style="justify-content:flex-start"><label class="photo-tile" for="momentPhoto">'+uiIcon('image')+'添加图片</label><button type="button" class="soft" data-action="demoMomentPhoto">AI 配图预览</button><span id="momentPhotoPreview"></span></div>'+
    '<input id="momentPhoto" name="photo" type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif">'+
    '<div class="moment-options"><details><summary>所在位置</summary>'+field('位置名称','location')+'</details>'+
    '<details><summary>提醒谁看</summary>'+(people?people.replaceAll('name="friend"','name="mention"'):'<small>通讯录暂无好友</small>')+'</details>'+
    '<details><summary>谁可以看 · <span id="audienceLabel">公开</span></summary><fieldset aria-label="谁可以看">'+
    Object.entries(audiences).map(([key,label])=>'<label class="audience-choice"><input type="radio" name="visibility" value="'+key+'" '+(key==='public'?'checked':'')+'>'+label+'</label>').join('')+
    '</fieldset><fieldset id="momentFriends" hidden><legend>勾选通讯录好友</legend>'+(people||'<small>通讯录暂无好友</small>')+'</fieldset></details></div><p id="error" class="error" role="status"></p></form>';
}
function momentAuthor(id){
  if(id)return state.roles.find(r=>r.id===id)||{name:'Char'};
  const user=state.user;
  return user?.activeCardId?{name:user.name,avatar:user.avatar}:user||{name:'我'};
}
function normalizedComment(comment,index){
  return typeof comment==='string'?{id:'legacy-'+index,text:comment}:comment;
}
function momentComments(post){
  const comments=(post.comments||[]).map(normalizedComment);
  return '<div class="moment-comments"'+(!comments.length&&!post.liked?' hidden':'')+'>'+
    (post.liked?'<div class="moment-likes">'+uiIcon('momentHeart')+esc(name(momentAuthor()))+'</div>':'')+
    (comments.length?'<div class="moment-thread">'+comments.map(comment=>{
      const parent=comments.find(other=>other.id===comment.replyTo);
      return '<button type="button" class="comment-target" data-comment-open="'+esc(post.id)+'" data-reply="'+esc(comment.id)+'"><b>'+
        esc(name(momentAuthor(comment.author)))+'</b>'+(parent?' 回复 <b>'+esc(name(momentAuthor(parent.author)))+'</b>':'')+'：'+esc(comment.text)+'</button>';
    }).join('')+'</div>':'')+'</div>';
}
function momentPost(post){
  if(post.removedAuthor)return '<article class="moments-post"><span></span><div class="post-content"><small>'+
    (systemLocale()==='en'?'Post removed':'原动态已清除')+'</small>'+momentComments(post)+'</div></article>';
  const author=momentAuthor(post.author);
  const date=post.createdAt?new Date(post.createdAt).toLocaleString(systemLocale(),{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
  const id=esc(post.id);
  return '<article class="moments-post" data-moment-id="'+id+'">'+avatar(author)+'<div class="post-content"><b class="moment-name">'+esc(name(author))+'</b>'+
    (post.text?'<p class="post-copy">'+esc(post.text)+'</p>':'')+(post.location?'<small>⌖ '+esc(post.location)+'</small>':'')+(pic(post.photo)?'<img class="photo" alt="动态配图" src="'+pic(post.photo)+'">':'')+
    '<div class="row moment-actions"><small>'+esc(date)+(post.visibility&&post.visibility!=='public'?' · '+audiences[post.visibility]:'')+'</small>'+
    '<div class="moment-icon-actions"><button type="button" class="moment-icon" data-like="'+id+'" aria-label="点赞" aria-pressed="'+Boolean(post.liked)+'">'+uiIcon('momentHeart')+'</button>'+
    '<button type="button" class="moment-icon" data-comment-open="'+id+'" aria-label="评论">'+uiIcon('messages')+'</button>'+
    '<button type="button" class="moment-icon" data-moment-delete="'+id+'" aria-label="动态选项">'+uiIcon('momentMore')+'</button></div></div>'+
    momentComments(post)+
    '<form data-comment="'+id+'" class="comment-form" hidden><input type="hidden" name="replyTo"><input name="comment" aria-label="评论" placeholder="写评论" required>'+
    '<button type="submit" class="moment-icon" aria-label="发送评论">'+uiIcon('searchSubmit')+'</button></form>'+
    '<small class="moment-reply-status" role="status"></small>'+
    '</div></article>';
}
const momentImageJobs=new Set();
const momentRefreshJobs=new Set();
async function addMomentImage(post,description=post.text){
  if(!description||post.photo||momentImageJobs.has(post.id))return;
  momentImageJobs.add(post.id);
  try{
    const photo=await generateAppImage('Create a picture for this fictional social post. Do not add captions or watermarks. Visual description: '+description,AbortSignal.timeout(90000),'moments-image',undefined,{role:post.author,maxEdge:720});
    if(!state.posts.includes(post)||post.photo)return;
    post.photo=photo;
    if(!await save()){
      if(post.photo===photo)delete post.photo;
      throw Error('配图未保存。');
    }
  }finally{momentImageJobs.delete(post.id);}
}
async function requestMomentReply(post,comment,parent){
  const char=[parent?.author,post.author,...(post.mentions||[]),route.roleId,...state.roles.map(item=>item.id)]
    .map(id=>state.roles.find(item=>item.id===id)).find(item=>item&&canViewMoment(post,item.id));
  if(!char)return;
  const current=()=>view.querySelector('[data-moment-id="'+CSS.escape(post.id)+'"]');
  const showStatus=text=>{const status=current()?.querySelector('.moment-reply-status');if(status)status.textContent=text;};
  showStatus('角色正在回复…');
  try{
    const text=await requestGlobalText('moment-reply',{current:{text:comment.text},history:[],
      persona:characterPersona(char),
      app:textPersona({post:post.text,location:post.location,parentComment:parent?.text,...textResponseLanguage()})},AbortSignal.timeout(35000),undefined,{role:char.id});
    if(!state.posts.includes(post)||!post.comments.includes(comment)||!canViewMoment(post,char.id))return;
    const reply={id:uuid(),author:char.id,text:text.trim().slice(0,500),replyTo:comment.id,createdAt:Date.now()};
    post.comments.push(reply);
    if(!await save()){post.comments=post.comments.filter(item=>item!==reply);throw Error('角色回复未保存。');}
    const thread=current()?.querySelector('.moment-comments');
    if(thread)thread.outerHTML=momentComments(post);
    showStatus('');
  }catch(error){showStatus(textRequestFailure(error));}
}
const recentCharText=(id,count)=>messages(id).filter(eligibleChatContext).filter(item=>!item.kind&&typeof item.text==='string'&&item.text.trim())
  .slice(-count).map(item=>({role:item.author==='user'?'user':'assistant',text:item.text.slice(0,1000)}));
async function refreshMoments(button){
  const char=route.page==='charFeed'?role():desktopChar()||state.roles[0];
  const status=view.querySelector('#coverStatus');
  if(!char){status.textContent='请先添加角色。';return;}
  if(button.disabled||momentRefreshJobs.has(char.id))return;
  momentRefreshJobs.add(char.id);
  button.disabled=true;button.setAttribute('aria-busy','true');status.textContent='';
  try{
    // Give each author a text-only turn even if the provider always suggests a picture.
    const recent=state.posts.filter(post=>post.author===char.id).slice(-2);
    const textOnly=state.settings.momentsImages===false||recent.length===2&&recent.every(post=>post.photo);
    const prompt=textOnly?'Write a text-only post for Moments. Leave imageDescription empty.':
      'Write a new post for Moments. Only suggest a picture if it adds something to the story.';
    const raw=await requestGlobalText('moment-update-with-image',{current:{text:prompt},history:[],
      persona:characterPersona(char),
      app:textResponseLanguage()},AbortSignal.timeout(35000),undefined,{role:char.id});
    if(!state.roles.includes(char))return;
    let text=raw,description='';
    try{
      const result=JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi,''));
      if(typeof result?.text!=='string'||!result.text.trim())throw Error('invalid_structured_output');
      text=result.text;
      if(typeof result.imageDescription==='string')description=result.imageDescription.trim().slice(0,1600);
    }catch(error){if(/^\s*(?:\{|```)/.test(raw))throw error;}
    const post={id:uuid(),author:char.id,text:text.trim().slice(0,1000),visibility:'public',comments:[],createdAt:Date.now()};
    if(!textOnly&&description&&state.settings.momentsImages!==false)post.imageDescription=description;
    state.posts.push(post);
    if(!await save()){state.posts=state.posts.filter(item=>item!==post);throw Error('动态未保存。');}
    if(['feed','charFeed'].includes(route.page))render();
    if(post.imageDescription&&state.settings.momentsImages!==false){
      try{
        await addMomentImage(post,post.imageDescription);
        if(['feed','charFeed'].includes(route.page))render();
      }catch(error){
        const currentStatus=view.querySelector('#coverStatus');
        if(currentStatus)currentStatus.textContent='文字动态已保存。配图失败 · '+textRequestFailure(error);
      }
    }
  }catch(error){status.textContent=textRequestFailure(error);}
  finally{momentRefreshJobs.delete(char.id);button.disabled=false;button.removeAttribute('aria-busy');}
}
function feed(){
  const personal=route.page==='charFeed', owner=personal?role():momentAuthor();
  const cover=pic(personal?owner.momentsCover:state.settings.momentsCover);
  const posts=[...state.posts].reverse().filter(p=>!personal||p.author===route.roleId);
  return '<section class="moments"><div class="moments-cover"><button class="cover-target" type="button" data-action="chooseCover" aria-label="更换背景墙">'+
    (cover?'<img src="'+cover+'" alt="">':'<small>点击设置背景墙</small>')+'</button>'+
    '<input type="file" id="momentsCover" accept="image/png,image/jpeg,image/webp,image/gif" hidden>'+
    '<div class="cover-nav"><button type="button" class="soft back-key" data-action="back" aria-label="返回">'+backIcon+'</button><b>朋友圈</b>'+
    '<span class="cover-buttons"><button type="button" class="soft icon-key" data-action="refreshMoments" aria-label="刷新朋友圈">'+uiIcon('refresh')+'</button>'+
    (personal?'':'<button type="button" class="soft icon-key" data-go="composeMoment" aria-label="发布动态">'+uiIcon('camera')+'</button>')+'</span></div>'+
    '<div class="cover-owner"><strong>'+esc(name(owner))+'</strong>'+avatar(owner)+'</div></div>'+
    '<div class="moments-tools"><small id="coverStatus" role="status"></small></div>'+
    (posts.length?posts.map(momentPost).join(''):'<p class="moments-empty muted">暂无动态</p>')+'</section>';
}

function clickLike(b){
  if(b.dataset.like){
    const post=state.posts.find(item=>item.id===b.dataset.like);
    if(!post)return;
    post.liked=!post.liked;
    save();
    b.setAttribute('aria-pressed',String(post.liked));
    b.closest('.moments-post').querySelector('.moment-comments').outerHTML=momentComments(post);
  }
  return false;
}
async function submitMoment(f,data){
    if(f.id==='postForm'){
      if(f.dataset.busy||f.dataset.saving)return;
      f.dataset.busy='true';
      try{
        const message=data.get('text').trim(), visibility=data.get('visibility');
        const allowed=new Set(state.roles.map(r=>r.id));
        const audience=visibility==='partial'?data.getAll('friend').filter(id=>allowed.has(id)):[];
        if(!message)throw Error('请输入动态文字。');
        if(visibility==='partial'&&!audience.length)throw Error('请至少勾选一位可见好友。');
        const photo=f.dataset.demoPhoto||await readImage(data.get('photo'));
        if(!f.isConnected)return;
        const location=data.get('location').trim();
        const post={id:uuid(),text:message,photo,visibility,audience,location,comments:[],createdAt:Date.now()};
        post.mentions=data.getAll('mention').filter(id=>allowed.has(id)&&canViewMoment(post,id));
        if(!await saveManualEntry(f,()=>({posts:[...state.posts,post]})))return;
        discardParent('feed');
        openPage('feed');return;
      }finally{delete f.dataset.busy;}
    }
    if(f.dataset.comment){
      const comment=data.get('comment').trim();
      if(!comment)return;
      const post=state.posts.find(p=>p.id===f.dataset.comment);
      if(!post||f.dataset.busy)return;
      f.dataset.busy='1';
      const submit=f.querySelector('[type=submit]');
      submit.disabled=true;
      const thread=f.closest('.moments-post');
      const comments=post.comments??=[];
      const parent=comments.map(normalizedComment).find(c=>c.id===data.get('replyTo'));
      const entry={id:uuid(),text:comment,replyTo:parent?.id};
      comments.push(entry);
      try{
        if(!await save()){
          post.comments=post.comments.filter(item=>item!==entry);
          thread.querySelector('.moment-reply-status').textContent='评论未保存，请重试。';
          return;
        }
        thread.querySelector('.moment-comments').outerHTML=momentComments(post);
        f.reset();f.hidden=true;
        if(state.posts.includes(post))void requestMomentReply(post,entry,parent);
      }finally{delete f.dataset.busy;submit.disabled=false;}
      return;
    }
}
async function changeMoment(t){
  if(t.name==='visibility'){
    document.querySelector('#audienceLabel').textContent=audiences[t.value];
    document.querySelector('#momentFriends').hidden=t.value!=='partial';
    return;
  }
  if(t.id==='momentPhoto'){
    delete t.form.dataset.demoPhoto;
    const status=document.querySelector('#error');
    try{const photo=await readImage(t.files[0]);if(t.isConnected){showMomentPhoto(photo);status.textContent='';}}
    catch(error){status.textContent=error.message;t.value='';showMomentPhoto('');}
    return;
  }
  if(t.id==='momentsCover'&&t.files[0]){
    const owner=route.page==='charFeed'?role():null;
    const status=document.querySelector('#coverStatus');
    try{
      const image=await readImage(t.files[0]);
      if(image){if(owner)owner.momentsCover=image;else state.settings.momentsCover=image;save();}
      if(t.isConnected)render();
    }catch(error){status.textContent=error.message;t.value='';}
    return;
  }
}

  return {canViewMoment,composeMoment,momentAuthor,normalizedComment,momentComments,recentCharText,
    refreshMoments,feed,clickLike,submitMoment,changeMoment};
}
