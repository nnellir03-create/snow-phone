function createMomentActions({phoneDialogs,state,route,view,pic,name,cachedPictures,save,momentAuthor,normalizedComment,
    momentComments,refreshMoments,render}){
function momentDeleteDialog(id){
  if(document.querySelector('.post-context'))return;
  const post=state.posts.find(p=>p.id===id);
  if(!post)return;
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog post-context';
  dialog.setAttribute('aria-label','删除动态');
  dialog.innerHTML='<div class="sheet-handle" aria-hidden="true"></div><div class="sheet-header"><b>删除这条动态？</b><form method="dialog"><button class="sheet-close" value="cancel" aria-label="关闭">×</button></form></div><p class="muted" style="text-align:center;margin:0 0 16px">该动态的点赞与评论也会删除。</p><form class="row" method="dialog" style="gap:10px"><button class="soft" style="flex:1" value="cancel" autofocus>取消</button><button class="soft post-delete" style="flex:1" value="delete">删除</button></form>';
  dialog.addEventListener('close',async()=>{
    const remove=dialog.returnValue==='delete';
    dialog.remove();
    if(!remove)return;
    const index=state.posts.indexOf(post);
    if(index<0)return;
    state.posts.splice(index,1);
    const persisted=await save();
    if(!persisted)state.posts.splice(index,0,post);
    if(['feed','charFeed'].includes(route.page)){
      render();
      if(!persisted)view.querySelector('#coverStatus').textContent='删除未保存，请重试。';
    }
  });
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function openMomentComment(post,article,target){
  const form=article.querySelector('.comment-form');
  form.elements.replyTo.value=target?.id||'';
  form.elements.comment.placeholder=target?'回复 '+name(momentAuthor(target.author)):'写评论';
  form.hidden=false;
  form.elements.comment.focus();
}
let heldMomentComment;
function showMomentCommentActions(button){
  const post=state.posts.find(item=>item.id===button.dataset.commentOpen);
  const target=post?.comments?.map(normalizedComment).find(comment=>comment.id===button.dataset.reply);
  if(!target)return;
  heldMomentComment={button,until:Date.now()+800};
  if(document.querySelector('.moment-comment-context'))return;
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog moment-comment-context';
  dialog.setAttribute('aria-label','评论操作');
  dialog.innerHTML='<form method="dialog" class="row"><button class="soft post-delete" value="delete">删除</button>'+
    '<button class="soft" value="cancel" autofocus>取消</button></form>';
  dialog.addEventListener('close',async()=>{
    const action=dialog.returnValue;
    dialog.remove();
    if(!state.posts.includes(post))return;
    if(action!=='delete')return;
    const previous=post.comments||[],comments=previous.map(normalizedComment);
    if(!comments.some(comment=>comment.id===target.id))return;
    const remaining=comments.filter(comment=>comment.id!==target.id);
    post.comments=remaining;
    const persisted=await save();
    if(!persisted&&post.comments===remaining)post.comments=previous;
    const current=view.querySelector('[data-moment-id="'+CSS.escape(post.id)+'"]');
    if(!current)return;
    current.querySelector('.moment-comments').outerHTML=momentComments(post);
    if(!persisted)current.querySelector('.moment-reply-status').textContent='评论未删除，请重试。';
  },{once:true});
  document.body.append(dialog);
  phoneDialogs.show(dialog);
}
function showMomentPhoto(src){
  const preview=document.querySelector('#momentPhotoPreview');
  preview.innerHTML=pic(src)?cachedPictures('<img class="moment-thumb" alt="动态配图预览" src="'+pic(src)+'">'):'';
}
function clickMoment(e,b,action){
  if(action==='chooseCover'){document.querySelector('#momentsCover').click();return;}
  if(action==='refreshMoments'){void refreshMoments(b);return;}
  if(action==='demoMomentPhoto'){
    const canvas=document.createElement('canvas');
    canvas.width=360;canvas.height=220;
    const ctx=canvas.getContext('2d'), sky=ctx.createLinearGradient(0,0,0,220);
    sky.addColorStop(0,'#786b99');sky.addColorStop(1,'#f5c49b');
    ctx.fillStyle=sky;ctx.fillRect(0,0,360,220);
    ctx.fillStyle='#ffe5ba';ctx.beginPath();ctx.arc(264,73,30,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#62536f';ctx.beginPath();ctx.moveTo(0,170);ctx.lineTo(112,88);ctx.lineTo(225,178);ctx.lineTo(291,128);ctx.lineTo(360,175);ctx.lineTo(360,220);ctx.lineTo(0,220);ctx.fill();
    const form=document.querySelector('#postForm');
    form.elements.photo.value='';
    form.dataset.demoPhoto=canvas.toDataURL('image/png');
    showMomentPhoto(form.dataset.demoPhoto);
    return;
  }
  if(b.dataset.momentDelete){momentDeleteDialog(b.dataset.momentDelete);return;}
  if(b.dataset.commentOpen){
    if(heldMomentComment?.button===b&&heldMomentComment.until>Date.now()&&e.detail>0)return;
    const post=state.posts.find(p=>p.id===b.dataset.commentOpen);
    if(!post)return;
    const article=b.closest('.moments-post');
    const target=(post.comments||[]).map(normalizedComment).find(c=>c.id===b.dataset.reply);
    openMomentComment(post,article,target);
    return;
  }
  return false;
}

  return {momentDeleteDialog,showMomentCommentActions,showMomentPhoto,clickMoment,
    get heldMomentComment(){return heldMomentComment;},
    set heldMomentComment(value){heldMomentComment=value;}};
}
