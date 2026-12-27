function createForumPosts({state,name,hasForegroundTools,appToolRequest,requestGlobalText,textRequestFailure,
    chatReplyLanguages,generateAppImage,commitAppToolFields,forumText,forumActive,forum,
    forumView,forumPeople,forumData,saveForum,forumEngagement,forumRanges,forumPreferences,
    redrawForum,worldbookContext,uuid}){
function reportForumRequestFailure(error){
  forum.forumGenerationStatus=forumText('生成失败','Generation failed')+' · '+textRequestFailure(error);
  if(forumActive())redrawForum(true);
}
function forumWorldbookMessages(data,post){
  const posts=new Map(data.posts.map(item=>[item.id,item]));
  const seen=new Set(),recent=[];
  for(let item=post;item&&recent.length<100&&!seen.has(item.id);item=posts.get(item.parent)){
    seen.add(item.id);
    recent.push(item.text||(item.demo?forumText(...item.demo):''));
  }
  return recent.reverse();
}
async function requestForumRecords(prefs,signal,bill){
  const [min,max]=forumRanges.posts[prefs.posts]||forumRanges.posts[0]||[3,3];
  const postCount=min+Math.floor(Math.random()*(max-min+1));
  const [replyMin,replyMax]=forumRanges.comments[prefs.comments]||forumRanges.comments[0]||[0,0];
  const remainingReplies=replyMin+Math.floor(Math.random()*(replyMax-replyMin+1));
  const app={variation:uuid(),postCount:String(postCount),replyCount:String(remainingReplies),countries:JSON.stringify(prefs.countries||[])};
  const responseLanguage=chatReplyLanguages.get(state.settings.language);
  if(responseLanguage)app.responseLanguage=responseLanguage;
  const payload=await requestGlobalText('forum-generate',
    {current:{text:'Generate the requested fictional forum posts.'},history:[],app},signal,undefined,bill);
  const records=JSON.parse(String(payload||'').trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''));
  if(!Array.isArray(records))throw Error('invalid_structured_output');
  return {records,postCount,remainingReplies};
}
function collectForumRecords(data,{records,postCount,remainingReplies}){
    const people=data.people??={};
    const handles=new Set([...Object.values(people),...Object.values(forumPeople),{handle:data.profile?.handle||'you'}].map(person=>person.handle.toLowerCase()));
    let count=0;
    const newPosts=[];
    for(const record of records.slice(0,postCount)){
      const displayName=typeof record?.name==='string'?record.name.trim().slice(0,32):'';
      const text=typeof record?.text==='string'?record.text.trim().slice(0,1000):'';
      if(!displayName||!text)continue;
      const prefix=String(record.handle||'reader').replace(/[^a-zA-Z0-9_]/g,'').slice(0,15).toLowerCase()||'reader';
      let handle=prefix;
      for(let suffix=2;handles.has(handle);suffix++)handle=prefix+'_'+suffix;
      handles.add(handle);
      const id=uuid();
      people[id]={name:displayName,handle,bio:typeof record.bio==='string'?record.bio.trim().slice(0,160):''};
      const post={id:uuid(),author:id,text,engagement:forumEngagement(),translation:typeof record.translation==='string'?record.translation.trim().slice(0,1000):'',at:Date.now()};
      data.posts.unshift(post);newPosts.push({post,comments:record.comments});count++;
    }
    if(!count)throw Error('No posts');
    const authorIds=newPosts.map(({post})=>post.author);
    for(const {post,comments} of newPosts){
      if(!Array.isArray(comments)||authorIds.length<2)continue;
      const otherAuthors=authorIds.filter(id=>id!==post.author);
      for(const comment of comments.slice(0,remainingReplies)){
        if(typeof comment!=='string'||!comment.trim())continue;
        data.posts.unshift({id:uuid(),author:otherAuthors[remainingReplies%otherAuthors.length],parent:post.id,text:comment.trim().slice(0,500),at:Date.now()});
        remainingReplies--;
      }
    }
    return newPosts;
}
async function eligibleForumAuthors(roles){
  if(!hasForegroundTools()||state.settings.behavior4!==true)return [];
  const ids=roles.map(item=>item.id).filter(id=>typeof id==='string'&&id.length>0&&id.length<=128);
  const allowed=new Set();
  for(let i=0;i<ids.length;i+=64){
    const result=await appToolRequest('/permissions/forum-authors','POST',{roles:ids.slice(i,i+64)});
    for(const id of result.roles)allowed.add(id);
  }
  return roles.filter(item=>allowed.has(item.id));
}
async function postFromForumCharacter(){
  const choices=await eligibleForumAuthors(state.roles);
  if(!choices.length)return false;
  const last=state.forum.posts.find(item=>item.author?.startsWith('char:')&&!item.parent)?.author;
  const pool=choices.length>1?choices.filter(item=>'char:'+item.id!==last):choices;
  const char=pool[Math.floor(Math.random()*pool.length)];
  const author='char:'+char.id;
  const persona={};
  for(const [key,value] of Object.entries({name:char.name||name(char),personality:char.personality,
    background:char.bs,nickname:char.nickname,gender:char.gender,foodLikes:char.foodLikes,foodDislikes:char.foodDislikes})){
    if(typeof value!=='string')continue;
    if(value.length<=16000)persona[key]=value;
    else if(key==='personality'||key==='background')persona[key+'Excerpt']=Array.from(value.slice(0,16000)).slice(0,8000).join('');
  }
  const previous=state.forum.posts.find(item=>item.author===author&&!item.parent)?.text;
  const app={variation:uuid(),roleRef:char.id};
  if(typeof previous==='string'&&previous.length<=1000)app.previousPost=previous;
  const language=chatReplyLanguages.get(state.settings.language);
  if(language)app.responseLanguage=language;
  const lore=worldbookContext('forum',char.id,[...Object.values(persona),app.previousPost||''],16000);
  const guard=()=>{
    if(state.settings.behavior4!==true||!state.roles.includes(char))throw Error('tool_permission_denied');
  };
  guard();
  const answer=await requestGlobalText('forum-character-post',{
    current:{text:'Write a new public post about a moment in your own daily life.'},
    history:[],persona,app,...(lore&&{worldbook:lore})},AbortSignal.timeout(30000),undefined,{role:char.id});
  guard();
  const text=typeof answer==='string'?answer.trim():'';
  if(!text||text.length>1000||text===previous)throw Error('invalid_structured_output');
  const post={id:uuid(),author,text,at:Date.now(),engagement:forumEngagement()};
  const next={...state.forum,posts:[post,...state.forum.posts]};
  await commitAppToolFields({forum:next},guard);
  return true;
}
async function generateForumPosts(){
  if(forum.forumGenerating)return;
  const prefs=forumPreferences();
  forum.forumGenerating=true;
  forum.forumGenerationStatus='';
  if(forumActive())redrawForum(true);
  try{
    const forumInitialSave=state.forum?undefined:saveForum();
    const generated=await requestForumRecords(prefs,AbortSignal.timeout(45000));
    if(forumInitialSave&&!await forumInitialSave)throw Error('tool_state_conflict');
    const current=forumData();
    const next={...current,posts:[...current.posts],people:{...current.people}};
    const newPosts=collectForumRecords(next,generated);
    await commitAppToolFields({forum:next},()=>{});
    const character=hasForegroundTools()&&state.roles.length>0;
    if(character)forum.forumGenerationStatus=state.settings.behavior4===true?
      forumText('正在生成角色帖子…','Generating a character post…'):
      forumText('全局 App 功能已关闭，角色未发帖。','App tools are off. No character posted.');
    if(forumActive()&&forumView.screen==='feed')redrawForum();
    if(character&&state.settings.behavior4===true){
      try{
        const posted=await postFromForumCharacter();
        forum.forumGenerationStatus=posted?'':forumText('尚未给角色授权使用 X 论坛。','No character has permission to use X Forum.');
      }catch(error){
        forum.forumGenerationStatus=forumText('角色发帖失败','Character post failed')+' · '+textRequestFailure(error);
      }
      if(forumActive()&&forumView.screen==='feed')redrawForum();
    }
    if(prefs.images&&Math.random()<.4){
      try{
        const post=newPosts[0].post;
        const attachment=await generateAppImage('Create a realistic casual photo appropriate for this fictional social post. No text: '+post.text,AbortSignal.timeout(45000),'forum-image',undefined,{maxEdge:720});
        if(state.forum.posts.some(item=>item.id===post.id)){
          const posts=state.forum.posts.map(item=>item.id===post.id?{...item,image:attachment}:item);
          await commitAppToolFields({forum:{...state.forum,posts}},()=>{});
        }
      }catch{}
    }
  }catch(error){
    reportForumRequestFailure(error);
  }finally{
    forum.forumGenerating=false;
    if(forumActive()&&forumView.screen==='feed')redrawForum(true);
  }
}

  return {reportForumRequestFailure,forumWorldbookMessages,requestForumRecords,collectForumRecords,
    generateForumPosts};
}
