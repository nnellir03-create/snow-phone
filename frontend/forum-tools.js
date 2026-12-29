function createForumTools({state,pic,appToolText,generateAppImage,commitAppToolFields,forumText,forumPeople,
    createForumData,forumPerson,forumCountries,deleteForumPost,requestForumRecords,
    collectForumRecords,uuid}){
async function applyForumTool(id,turnId,args,signal,guard,reference,event,forumRead){
  if(forumRead){
    const fields={browse:['tab','query'],inbox:[],thread:['postId'],view_profile:['authorId']};
    if(!Object.hasOwn(fields,forumRead)||args?.action!==forumRead||
      Object.keys(args).some(key=>key!=='action'&&!fields[forumRead].includes(key)))throw Error('tool_permission_denied');
  }
  signal.throwIfAborted();
  if(!state.roles.some(item=>item.id===id))return {status:'unavailable'};
  const social=globalThis.SnowPhoneModelClient?.isolatedSocial;
  const persisted=social?await social.toolRead(reference,'use_x_forum',signal,event):undefined;
  guard();
  const current=persisted?persisted.forum.value:state.forum;
  const currentVersion=JSON.stringify(current);
  const commit=async(data,share)=>{
    if(!social)return commitAppToolFields(share?{forum:data,messages:[...state.messages,share]}:{forum:data},guard);
    guard();
    await social.saveForumTool({operationId:event.operationId,connectionId:event.connectionId,reference,expectedRevision:persisted.forum.revision,value:data,
      ...(share&&{share:{id:share.id,role:id,message:share}})},signal);
  };
  const actor='char:'+id;
  const effects=current?.charActors?.[actor];
  const visible=author=>typeof author==='string'&&(!author.startsWith('char:')||author===actor);
  const source=current?.posts||[];
  const parents=forumRead?new Map(source.map(post=>[post.id,post])):undefined;
  const readable=forumRead?source.filter(post=>visible(post.author)&&(!post.parent||visible(parents.get(post.parent)?.author))):source;
  const describe=post=>({id:post.id,authorId:post.author,text:appToolText(post.demo?forumText(...post.demo):String(post.text||''),55),
    ...(post.poll?{poll:post.poll.options.map(option=>appToolText(option,16)).slice(0,4)}:{})});
  const output=posts=>{
    const selected=posts.slice(0,3).map((post,index)=>{
      const summary=describe(post);
      if(forumRead==='thread'&&index>0)summary.parentId=post.parent;
      if(forumRead==='inbox'){
        summary.parentId=post.parent;
        summary.parentAuthorId=parents.get(post.parent)?.author;
      }
      return summary;
    });
    while(new TextEncoder().encode(JSON.stringify(selected)).length>630)selected.pop();
    return {status:'ok',posts:selected};
  };
  if(args.action==='browse'){
    const query=args.query?.trim().toLowerCase();
    const posts=readable.filter(post=>!post.parent&&(
      args.tab==='own'?post.author===actor:args.tab==='following'?Object.hasOwn(effects?.following||{},post.author)&&effects.following[post.author]:true)&&
      (!query||String(post.demo?forumText(...post.demo):post.text||'').toLowerCase().includes(query)));
    return output(posts);
  }
  if(args.action==='inbox'){
    const owned=new Set(readable.filter(post=>post.author===actor).map(post=>post.id));
    return output(readable.filter(post=>owned.has(post.parent)));
  }
  if(args.action==='view_profile'){
    if(!readable.some(post=>post.author===args.authorId)&&!Object.hasOwn(forumPeople,args.authorId))return {status:'unavailable'};
    if(forumRead&&(!visible(args.authorId)||Object.hasOwn(Object.prototype,args.authorId)))return {status:'unavailable'};
    const person=forumRead&&args.authorId==='self'?current?.profile:forumPerson(args.authorId,current??{});
    if(!person?.name)return {status:'unavailable'};
    const summary=output(readable.filter(post=>post.author===args.authorId));
    const name=appToolText(person.name,30),bio=appToolText(person.bio||'',80);
    while(new TextEncoder().encode(JSON.stringify({summary,name,bio})).length>740&&summary.posts.length)summary.posts.pop();
    return {...summary,name,bio};
  }
  const existing=readable.find(item=>item.id===args.postId);
  if(args.action==='thread'){
    if(!existing)return {status:'unavailable'};
    const result=output([existing,...readable.filter(post=>post.parent===existing.id)]);
    return result.posts.length?result:{status:'unavailable'};
  }
  if(forumRead)throw Error('tool_permission_denied');
  const data=current?structuredClone(current):social?{posts:[],following:[],likes:{},reposts:{}}:createForumData();
  const accounts=data.charActors??={};
  const local=accounts[actor]??={following:{},likes:{},reposts:{},votes:{},operations:{},profile:{}};
  const post=data.posts.find(item=>item.id===args.postId);
  const op=turnId+'|'+JSON.stringify(Object.fromEntries(Object.entries(args).sort(([a],[b])=>a.localeCompare(b))));
  const applied=Object.hasOwn(local.operations,op);
  if(applied)return {status:'already_recorded',...(local.operations[op]?{id:local.operations[op]}:{})};
  let outputId, share;
  switch(args.action){
    case 'refresh':{
      const prefs=local.preferences||current?.preferences||{};
      if(event?.writeDigest&&!event.generated?.post)throw Error('tool_permission_denied');
      const post=event?.writeDigest?event.generated.post:args.post;
      if(event?.inlineGeneration&&(!post||typeof post.text!=='string'||!post.text.trim()||post.text.length>1000||
        typeof post.name!=='string'||!post.name.trim()||post.name.length>32||typeof post.handle!=='string'||
        !/^[a-zA-Z0-9_]{1,15}$/.test(post.handle)||Object.keys(post).length!==3))throw Error('invalid_tool_arguments');
      const generated=post?{records:[post],postCount:1,remainingReplies:0}:await requestForumRecords(prefs,signal,{role:id,source:'mcp'});
      signal.throwIfAborted();
      guard();
      if(!social&&(state.forum!==current||JSON.stringify(state.forum)!==currentVersion))throw Error('tool_state_conflict');
      const added=collectForumRecords(data,generated);
      local.operations[op]='';
      await commit(data);
      return output(added.map(item=>item.post));
    }
    case 'publish':
    case 'reply':{
      if(args.action==='reply'&&!post)return {status:'unavailable'};
      if(args.poll&&new Set(args.poll).size!==args.poll.length)throw Error('invalid_tool_arguments');
      let image=Number.isInteger(args.stickerIndex)?state.settings.stickers?.[args.stickerIndex]:undefined;
      if(args.stickerIndex!==undefined&&!pic(image))return {status:'unavailable'};
      if(event?.writeDigest&&args.imageDescription){
        if(!event.generation||state.settings.charAutoImage!==true||!event.generated||!Object.hasOwn(event.generated,'image'))
          throw Error('tool_permission_denied');
        if(event.generated.image!==null){
          image=event.generated.image;
          if(!pic(image)||image.length>3100)throw Error('tool_result_invalid');
          const decoded=new Image();
          decoded.src=image;
          await decoded.decode();
          guard();
        }
      }else if(!image&&args.imageDescription){
        if(state.settings.charAutoImage!==true)return {status:'unavailable'};
        try{
          image=await generateAppImage(
            'Create an original fictional forum illustration. Do not add text. Visual description: '+args.imageDescription,
            signal,'forum-image',undefined,{role:id,source:'mcp',maxEdge:720});
        }catch{signal.throwIfAborted();}
        guard();
        if(!social&&(state.forum!==current||JSON.stringify(state.forum)!==currentVersion))throw Error('tool_state_conflict');
      }
      const text=args.text?.trim()||'';
      if(!text&&!image&&!args.poll)return {status:'unavailable'};
      outputId=uuid();
      data.posts.unshift({id:outputId,author:actor,text,at:Date.now(),
        ...(image?{image}:{}),...(args.action==='reply'?{parent:post.id}:{}),
        ...(args.poll?{poll:{options:args.poll}}:{}),...(args.location?{location:args.location}:{})});
      break;
    }
    case 'like':
    case 'repost':
      if(!post)return {status:'unavailable'};
      if(args.enabled)local[args.action==='like'?'likes':'reposts'][post.id]=Date.now();
      else delete local[args.action==='like'?'likes':'reposts'][post.id];
      break;
    case 'follow':
      if(args.authorId===actor||!data.posts.some(item=>item.author===args.authorId))return {status:'unavailable'};
      if(args.enabled)local.following[args.authorId]=true;
      else delete local.following[args.authorId];
      break;
    case 'vote':
      if(!post?.poll?.options[args.option]||Object.hasOwn(local.votes,post.id))return {status:'unavailable'};
      local.votes[post.id]=args.option;
      break;
    case 'share':
      if(!post)return {status:'unavailable'};
      outputId=uuid();
      share={id:outputId,role:id,author:'char',forumPostId:post.id,
        text:describe(post).text,photo:post.image,createdAt:Date.now()};
      break;
    case 'delete_own':
      if(post?.author!==actor||data.posts.some(item=>item.parent===post.id))return {status:'unavailable'};
      deleteForumPost(data,post.id);
      break;
    case 'profile':{
      const handle=args.handle?.toLowerCase()||local.profile.handle;
      const otherHandles=[data.profile?.handle||'you',...Object.values(data.people||{}).map(person=>person.handle),
        ...Object.values(forumPeople).map(person=>person.handle),
        ...state.roles.filter(char=>char.id!==id).map(char=>data.charActors?.['char:'+char.id]?.profile?.handle||
          'char_'+String(char.id).replace(/[^a-z0-9]/gi,'').slice(0,12))];
      if(handle&&otherHandles.some(name=>name?.toLowerCase()===handle))return {status:'unavailable'};
      local.profile={name:args.name.trim(),bio:args.bio.trim(),...(handle?{handle}:{})};
      break;
    }
    case 'configure_feed':
      if(args.countries.some(code=>!forumCountries.includes(code)))throw Error('invalid_tool_arguments');
      local.preferences={posts:args.posts,comments:args.comments,countries:[...new Set(args.countries)]};
      break;
    default:return {status:'unavailable'};
  }
  local.operations[op]=outputId??'';
  const operations=Object.keys(local.operations);
  if(operations.length>128)delete local.operations[operations[0]];
  await commit(data,share);
  return {status:'ok',...(outputId?{id:outputId}:{})};
}

  return {applyForumTool};
}
